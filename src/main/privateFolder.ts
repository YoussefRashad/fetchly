import { createHash } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, type BigIntStats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { win32 as path } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { writeAtomic } from './atomicFile';
import { moveStagedFile, supportsStageMove } from './engines/stagePublish';
import { freeName, isStableLeaf, nameConflicts } from './naming';
import { isFixedDir, resolvedDir } from './reservedDir';

/**
 * Unfinished data of one resumable or media job lives in one folder beside its destination, named from the random job
 * ID. The name is the ownership record: no other program creates it by accident, and a missing folder means "start
 * from zero". Final names are only ever created by publishReady, without replacing anything.
 */

/**
 * aria2's file, yt-dlp's plain file, and the stem of everything yt-dlp writes for a media job. aria2 cannot use paths over
 * 259 characters, its `.aria2__temp` file included, so its name is as short as possible.
 */
export const PAYLOAD = 'p';
export const CONTROL = PAYLOAD + '.aria2';
export const PLAIN = 'payload.bin';
export const MEDIA = 'media';

const READY = 'ready.json';
const READY_LIMIT = 1024 * 1024;
const FILES_LIMIT = 1024;
const NAME_TRIES = 10_000;
/** A tool confirms its stop before it closes its files: how often, and how long apart, a locked file is tried again. */
const DROP_TRIES = 5;
const DROP_RETRY_MS = 100;
/** What yt-dlp adds to a name while it writes. */
const WRITING = String.raw`(?:\.part(?:-Frag\d+(?:\.part)?)?)?(?:\.ytdl)?`;
/**
 * Every name that Fetchly, aria2, yt-dlp or its ffmpeg creates in a private folder. Media data and subtitles all start
 * with `media.f` and the ID of the chosen format. Anything else is never deleted, and keeps the folder.
 */
const OWN = new RegExp(
  String.raw`^(?:p(?:\.aria2(?:__temp)?)?|payload\.bin${WRITING}|ready\.json(?:\.tmp)?|` +
  String.raw`media\.f[^\\/:]{1,200}\.(?:unknown_video|[a-z0-9]{1,8})${WRITING})$`, 'iu');
const FOLDER = /^\.fetchly-[a-z0-9_-]{16}$/iu;

/** One finished file: its private name, the final name chosen for it, its size and its modified time (ns). */
export interface ReadyFile { from: string; name: string; bytes: number; modified: string }

/** Whether another job holds this final path. */
export type Reserved = (path: string) => boolean;

export function privateFolder(job: { id: string; dir: string }): string {
  const key = createHash('sha256').update(job.id).digest().subarray(0, 12).toString('base64url');
  return path.join(path.resolve(job.dir), '.fetchly-' + key);
}

/** Whether a path leads into a private folder. Nothing may be saved there: the folder is deleted with its download. */
export function insidePrivateFolder(dir: string): boolean {
  // A junction or a short name can hide the folder.
  return [dir, resolvedDir(dir) ?? ''].some(at => at.split(/[\\/]/u).some(part => FOLDER.test(part)));
}

/** null only when nothing is there. Any other failure throws: it proves nothing. */
function stat(file: string): BigIntStats | null {
  try {
    return lstatSync(file, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Creates the folder or checks the one of an earlier run. A name that is linked elsewhere is a published file: only
 * this name is removed, so no tool can write into the published one. Throws when the folder cannot be used.
 */
export function openPrivate(dir: string): string[] {
  mkdirSync(path.dirname(dir), { recursive: true });
  if (!stat(dir)) mkdirSync(dir);
  if (!stat(dir)?.isDirectory()) throw new Error('Private folder is not a folder');
  const names = readdirSync(dir);
  const ready = readReady(dir) !== null;
  // A record that cannot be read says nothing about the data beside it.
  if (!ready && names.includes(READY)) startOver(dir);
  return readdirSync(dir).filter(name => {
    if (!OWN.test(name)) return false;
    const file = path.join(dir, name);
    const info = lstatSync(file, { bigint: true });
    if (!info.isFile()) throw new Error('Unexpected entry in a private folder');
    if (ready || info.nlink <= 1n) return true;
    removePrivate(dir, name);
    return false;
  });
}

/** A private file could not be deleted: another program, or a converter that is still running, holds it. */
export class PrivateFileHeld extends Error {}

/** Deletes one private file. Throws PrivateFileHeld when that fails: no tool may start then. */
export function removePrivate(dir: string, name: string): void {
  if (!OWN.test(name)) return;
  try {
    rmSync(path.join(dir, name), { force: true });
  } catch {
    throw new PrivateFileHeld('Private file is in use');
  }
}

/**
 * Deletes everything. The record is replaced by an invalid one first, so a crash on the way starts over again, and is
 * deleted last. Throws as removePrivate does.
 */
export function startOver(dir: string): void {
  const names = readdirSync(dir);
  if (names.includes(READY)) {
    try { writeAtomic(dir, path.join(dir, READY), '{}'); } catch { /* Deleting it last is the next best order. */ }
  }
  for (const name of names) if (name !== READY) removePrivate(dir, name);
  removePrivate(dir, READY);
}

/** Whether only the final names are missing: the data is complete and needs no download, nor a sign-in. */
export function isReady(job: { id: string; dir: string }): boolean {
  try {
    const dir = privateFolder(job);
    return stat(dir)?.isDirectory() === true && readReady(dir) !== null;
  } catch {
    return false;
  }
}

/** Before a folder is deleted for a row that goes: a record that cannot be read now may still prove a complete file. */
export function mayBeReady(job: { id: string; dir: string }): boolean {
  try {
    return readReady(privateFolder(job)) !== null;
  } catch {
    return true;
  }
}

/** The size of a private regular file, or null. */
export function privateSize(dir: string, name: string): number | null {
  try {
    const info = stat(path.join(dir, name));
    return info?.isFile() && info.size <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(info.size) : null;
  } catch {
    return null;
  }
}

function validReady(raw: unknown): raw is { version: 1; files: ReadyFile[] } {
  if (!raw || typeof raw !== 'object') return false;
  const { version, files } = raw as Record<string, unknown>;
  return version === 1 && Array.isArray(files) && files.length > 0 && files.length <= FILES_LIMIT &&
    files.every((file: unknown) => {
      if (!file || typeof file !== 'object') return false;
      const { from, name, bytes, modified } = file as Record<string, unknown>;
      return typeof from === 'string' && isStableLeaf(from) && OWN.test(from) && !from.startsWith(READY) &&
        typeof name === 'string' && name.length <= 255 && isStableLeaf(name) && Number.isSafeInteger(bytes) && Number(bytes) >= 0 &&
        typeof modified === 'string' && /^-?\d{1,20}$/u.test(modified);
    });
}

/** The files a tool proved complete, the main one first. Only this record means "complete". */
export function readReady(dir: string): ReadyFile[] | null {
  const file = path.join(dir, READY);
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile() || info.size > READY_LIMIT) return null;
  const text = readFileSync(file, 'utf8');
  try {
    const raw: unknown = JSON.parse(text);
    return validReady(raw) ? raw.files.map(({ from, name, bytes, modified }) => ({ from, name, bytes, modified })) : null;
  } catch {
    return null;
  }
}

/** Without this record a crash can only cost a second download, so a full disk does not stop the publication. */
function writeReady(dir: string, files: readonly ReadyFile[]): void {
  try {
    writeAtomic(dir, path.join(dir, READY), JSON.stringify({ version: 1, files }));
  } catch { /* openPrivate never lets a tool write into a published file. */ }
}

/** Times are compared to 2 seconds: a move to another file system format, or restoring the time, can round them. */
function unchanged(info: BigIntStats, file: ReadyFile): boolean {
  const drift = info.mtimeNs - BigInt(file.modified);
  return info.isFile() && info.size === BigInt(file.bytes) && drift <= 2_000_000_000n && drift >= -2_000_000_000n;
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev !== 0n && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
}

/** `base` for every file, or the first `base (n)` that is free for all of them. */
function freeStem(parent: string, base: string, rests: readonly string[], reserved: Reserved): string {
  // A control file beside a free name belongs to someone else's download, or to one of an older version.
  const held = (name: string) => [name, name + '.aria2'].some(leaf => stat(path.join(parent, leaf)) !== null) ||
    reserved(path.join(parent, name));
  if (!rests.some(rest => held(base + rest))) return base;
  const disk = readdirSync(parent);
  let tries = 0;
  return freeName(base, '', stem => {
    if (++tries > NAME_TRIES) throw new Error('No free name');
    // The row takes the stem as its base name, which can also hold up another job's name (`Clip (2).zip`).
    return stem === base || reserved(path.join(parent, stem)) || rests.some(rest => !isStableLeaf(stem + rest) || nameConflicts(stem + rest, [], disk) || held(stem + rest));
  });
}

/** The next free name for one file, counting as Fetchly does everywhere. */
export function freeLeaf(parent: string, name: string, reserved: Reserved): string {
  const ext = path.extname(name);
  return freeStem(parent, path.basename(name, ext), [ext], reserved) + ext;
}

/** Whether the data of every file reached the disk: the record must never outlive, in a power cut, what it proves. */
async function flushed(dir: string, files: readonly { from: string }[]): Promise<boolean> {
  try {
    for (const { from } of files) {
      const handle = await open(path.join(dir, from), 'r+');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Records complete private files under `base` plus each rest. The main file comes first. */
export async function markReady(
  dir: string, base: string, files: readonly { from: string; rest: string }[], reserved: Reserved,
): Promise<ReadyFile[]> {
  const durable = await flushed(dir, files);
  let stem = base;
  try {
    stem = freeStem(path.dirname(dir), base, files.map(file => file.rest), reserved);
  } catch { /* The record matters more than the name: publishing looks for a free one again. */ }
  const ready = files.map(({ from, rest }) => {
    const info = stat(path.join(dir, from));
    if (!info?.isFile()) throw new Error('Finished file is missing');
    return { from, name: stem + rest, bytes: Number(info.size), modified: String(info.mtimeNs) };
  });
  if (durable) writeReady(dir, ready);
  return ready;
}

/** The main file has its final name, and at least one subtitle could not get one. */
export class SubtitlesLeft extends Error {
  constructor(readonly main: ReadyFile) {
    super('Subtitles are not published');
  }
}

/**
 * Gives every ready file its final name, or finds that an earlier run did. Never replaces a file: a name taken
 * meanwhile becomes the next free one, for the main file with its subtitles. Returns the main file, or null when its
 * data is gone or changed: then nothing here is known to be complete. Throws SubtitlesLeft after trying every subtitle.
 * A linked file keeps its private name until the queue saved the result: until then it proves which file is ours.
 */
export async function publishReady(dir: string, ready: readonly ReadyFile[], reserved: Reserved): Promise<ReadyFile | null> {
  const parent = path.dirname(dir);
  if (!isFixedDir(parent)) throw new Error('Folder is not fixed');
  const files = ready.map(file => ({ ...file }));
  let left = false;
  for (const [index, file] of files.entries()) {
    const source = path.join(dir, file.from);
    const kept = stat(source);
    const published = stat(path.join(parent, file.name));
    if (kept && published && sameFile(kept, published) && kept.size === BigInt(file.bytes)) {
      // An earlier run linked it, and its result was not saved.
    } else if (kept?.nlink === 1n && unchanged(kept, file)) {
      try {
        await place(dir, file, files, reserved);
      } catch (error) {
        if (index === 0) throw error;
        left = true;
        continue;
      }
    } else if (index > 0) {
      // A subtitle published earlier, or one that is no longer what was recorded.
      continue;
    } else if (!kept && published && unchanged(published, file)) {
      // Moved, on a drive without hard links, before a crash.
    } else {
      return null;
    }
  }
  if (left) throw new SubtitlesLeft(files[0]!);
  return files[0] ?? null;
}

/** Gives the main file's subtitles its new stem. Names already given stay as they are. */
function renameOthers(files: readonly ReadyFile[], before: string, after: string): void {
  const [from, to] = [before, after].map(name => path.basename(name, path.extname(name)));
  for (const other of files.slice(1)) {
    if (other.name.startsWith(from + '.')) other.name = to + other.name.slice(from!.length);
  }
}

async function place(dir: string, file: ReadyFile, files: readonly ReadyFile[], reserved: Reserved): Promise<void> {
  const parent = path.dirname(dir);
  const source = path.join(dir, file.from);
  for (let tries = 0; ; tries += 1) {
    const name = freeLeaf(parent, file.name, reserved);
    if (name !== file.name) {
      if (file === files[0]) renameOthers(files, file.name, name);
      file.name = name;
      // The record names the target before it exists, so a crash cannot hide a publication. Without one, the data may not
      // be on the disk (markReady), so none is written here either.
      if (stat(path.join(dir, READY))) writeReady(dir, files);
    }
    const target = path.join(parent, name);
    try {
      try {
        linkSync(source, target);
      } catch (error) {
        if (!supportsStageMove(error) || stat(target)) throw error;
        await moveStagedFile(source, target, () => privateSize(dir, file.from) === file.bytes);
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'EEXIST' || tries >= 100) throw error;
    }
  }
}

/** Deletes the folder by known names only, never recursively. false: something is locked or not ours. */
function dropOnce(dir: string): boolean {
  try {
    const info = stat(dir);
    if (!info) return true;
    if (!info.isDirectory()) return false;
    for (const name of readdirSync(dir)) {
      if (OWN.test(name) && stat(path.join(dir, name))?.isFile()) rmSync(path.join(dir, name));
    }
    rmdirSync(dir);
    return true;
  } catch {
    return false;
  }
}

/** Only for a job that is stopped, and cancelled, removed or saved as done. The first try is synchronous. */
export async function dropPrivate(dir: string): Promise<void> {
  if (!isFixedDir(path.dirname(dir))) return;
  for (let tries = 1; !dropOnce(dir) && tries < DROP_TRIES; tries += 1) await delay(DROP_RETRY_MS);
}

/** At start: a crash after the last save can leave the folders of downloads that are done. */
export async function dropFinished(jobs: readonly { id: string; dir: string; state: string }[]): Promise<void> {
  for (const job of jobs) {
    if (job.state !== 'done' || !isFixedDir(job.dir)) continue;
    const dir = privateFolder(job);
    if (await lstat(dir).then(() => true, () => false)) await dropPrivate(dir);
  }
}

/** After an attempt that saved nothing. A folder with anything in it stays. */
export function dropEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch { /* It holds resumable data, or it is already gone. */ }
}
