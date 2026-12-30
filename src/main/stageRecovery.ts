import { lstatSync, linkSync, readFileSync, readdirSync, rmdirSync, unlinkSync, type BigIntStats } from 'node:fs';
import { win32 as path } from 'node:path';
import { writeAtomic } from './atomicFile';
import type { StageIdentity } from './engines/file';
import { moveStagedFile, supportsStageMove } from './engines/stagePublish';
import { markFromInternet } from './fileSafety';
import { freeName, isStableLeaf, nameConflicts } from './naming';
import { isFixedDir, touchesAppData, touchesToolDir } from './reservedDir';

interface Item {
  id: string;
  dir: string;
  name: string;
  folder: string;
  payload: string;
  bytes: string | null;
  modified: string | null;
  saved?: string;
}
export interface RecoveryOffer { file: string; target: string; complete: boolean; bytes: string }
type Choice = 'save' | 'discard' | 'later';
const ROW_LIMIT = 2048;
const SIZE_LIMIT = 4 * 1024 * 1024;
const LEAF = 'payload.part';
const failed = () => new Error('Recovery unavailable');
const identity = (s: BigIntStats) => {
  if (!s.dev || !s.ino) throw failed();
  return [s.dev, s.ino, s.birthtimeNs].join('/');
};

function valid(raw: unknown): raw is Item {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  const { id, dir, name, folder, payload, bytes, modified } = record;
  const key = (k: unknown) => typeof k === 'string' && /^[1-9][0-9]*\/[1-9][0-9]*\/-?[0-9]+$/u.test(k);
  const saved = record.saved;
  if (saved !== undefined && (typeof saved !== 'string' || !isStableLeaf(saved) || !bytes || !modified)) return false;
  return Object.keys(record).length === (saved === undefined ? 7 : 8) && typeof id === 'string' && id.length > 0 && id.length <= 256 &&
    typeof name === 'string' && name.length <= 255 && isStableLeaf(name) &&
    typeof dir === 'string' && path.resolve(dir) === dir && isFixedDir(dir) &&
    /^\.fetchly-[A-Za-z0-9_-]{16}$/u.test(path.basename(dir)) && key(folder) && key(payload) &&
    ((bytes === null && modified === null) ||
      (typeof bytes === 'string' && /^[0-9]+$/u.test(bytes) && typeof modified === 'string' && /^-?[0-9]+$/u.test(modified)));
}

function lookup(file: string) {
  try { return lstatSync(file, { bigint: true }); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
}

/** The stage log is independent of jobs.json. A removed job can still have a recoverable file. */
export function stageRecovery(data: string, tell: () => void, reserved: (path: string) => boolean = () => false) {
  const log = path.join(data, 'stages.json');
  /** The window can be gone. That must never undo or hide a change already saved. */
  const notify = () => { try { tell(); } catch { /* The next status push shows it. */ } };
  const entries = new Map<string, Item>();
  const active = new Set<string>();
  /** The log could not be read at start. It is never written over. */
  let unavailable = false;
  let enabled = false;
  let reviewing = false;
  try {
    const file = lookup(log);
    if (file) {
      if (!file.isFile() || file.size > SIZE_LIMIT) throw failed();
      const raw = JSON.parse(readFileSync(log, 'utf8')) as { version?: unknown; items?: unknown };
      if (raw.version !== 1 || !Array.isArray(raw.items) || raw.items.length > ROW_LIMIT) throw failed();
      for (const row of raw.items) {
        if (!valid(row) || entries.has(row.dir)) throw failed();
        entries.set(row.dir, row);
      }
    }
  } catch { unavailable = true; }

  function flush() {
    try {
      const json = JSON.stringify({ version: 1, items: [...entries.values()] });
      if (entries.size > ROW_LIMIT || Buffer.byteLength(json) > SIZE_LIMIT) throw failed();
      const temp = lookup(log + '.tmp');
      if (temp && (!temp.isFile() || temp.nlink !== 1n)) throw failed();
      writeAtomic(data, log, json);
    } catch {
      // The entries stay in memory, so the next write saves this change too.
      throw failed();
    }
  }

  function allowed(dir: string) {
    return !touchesAppData(path.dirname(dir), data) && !touchesAppData(dir, data) && !touchesToolDir(dir, path.join(data, 'bin'));
  }

  function inspect(row: Item) {
    if (!allowed(row.dir)) throw failed();
    const dir = lookup(row.dir);
    if (!dir) {
      if (!lookup(path.dirname(row.dir))?.isDirectory()) throw failed();
      return null;
    }
    if (!dir.isDirectory() || identity(dir) !== row.folder) throw failed();
    const payload = lookup(path.join(row.dir, LEAF));
    if (!payload) return null;
    if (!payload.isFile() || identity(payload) !== row.payload) throw failed();
    return payload;
  }

  function change(id: string, stage: StageIdentity, state: 'started' | 'recover' | 'complete' | 'released', name?: string) {
    const dir = stage.dir;
    if (unavailable) {
      if (state === 'started') throw failed();
      return;
    }
    const previous = entries.get(dir);
    if (state === 'started') {
      if ([...entries.values()].some(e => e.id === id)) throw new Error('review saved files');
      if (previous || !name) throw failed();
      const row = { id, dir, name, folder: identity(stage.directory), payload: identity(stage.payload), bytes: null, modified: null };
      if (!valid(row) || !inspect(row)) throw failed();
      entries.set(dir, row);
      active.add(dir);
      try { flush(); } catch (error) { active.delete(dir); entries.delete(dir); notify(); throw error; }
      // The first entry already changes the status while recovery is off.
      if (!enabled) notify();
      return;
    }
    if (!previous || previous.id !== id || previous.folder !== identity(stage.directory) || previous.payload !== identity(stage.payload)) return;
    active.delete(dir);
    if (state === 'released') entries.delete(dir);
    if (state === 'complete') {
      try {
        const file = inspect(previous);
        if (file) entries.set(dir, { ...previous, bytes: String(file.size), modified: String(file.mtimeNs) });
      } catch { /* Preserve as unconfirmed. */ }
    }
    try { flush(); } finally { notify(); }
  }

  function ready(cleared: boolean) {
    enabled = cleared;
    if (!cleared || unavailable) return;
    let changed = false;
    for (const [dir, row] of entries) {
      if (active.has(dir)) continue;
      try {
        if (!inspect(row)) { entries.delete(dir); changed = true; }
      } catch { /* A temporarily disconnected drive can return. */ }
    }
    if (changed) try { flush(); } catch { /* Surface a warning. */ }
  }

  function status() {
    if (unavailable || (!enabled && entries.size)) return 'unavailable' as const;
    if ([...entries.keys()].some(dir => !active.has(dir))) return 'available' as const;
    return undefined;
  }

  async function review(ask: (entry: RecoveryOffer) => Promise<Choice>, id?: string) {
    if (reviewing || !enabled || unavailable) return;
    reviewing = true;
    let errors = false;
    try {
      for (const row of [...entries.values()]) {
        if (id !== undefined && row.id !== id) continue;
        const dir = row.dir;
        if (unavailable || !enabled || active.has(dir) || entries.get(dir) !== row) continue;
        try {
          const original = inspect(row);
          if (!original) { entries.delete(dir); flush(); continue; }
          const file = path.join(dir, LEAF);
          const parent = path.dirname(dir);
          const matches = row.bytes === String(original.size) && row.modified === String(original.mtimeNs);
          // A previously published hard link may still have its private name after a sharing violation.
          // If the user moved or edited a recovered copy, ask again as partial, never assume completion.
          const complete = !row.saved && matches;
          if (original.nlink > 1n && (!row.saved || matches)) {
            const saved = lookup(path.join(parent, row.saved ?? row.name));
            if (saved?.isFile() && saved.nlink > 1n && identity(saved) === row.payload) {
              if (!row.saved && !lookup(path.join(parent, row.name) + ':Zone.Identifier')) {
                markFromInternet(path.join(parent, row.name), 'about:internet');
              }
              if ((inspect(row)?.nlink ?? 0n) < 2n) throw failed();
              unlinkSync(file);
              try { rmdirSync(dir); } catch { /* Keep unknown children. */ }
              entries.delete(dir);
              flush();
              continue;
            }
          }
          const ext = complete ? path.extname(row.name) : '.part';
          const base = complete ? path.basename(row.name, ext) : row.name;
          const disk = readdirSync(parent);
          let attempts = 0;
          const name = freeName(base + ' (recovered)', ext.slice(1), n => {
            if (++attempts > 10000) throw failed();
            return nameConflicts(n, [], disk) || reserved(path.join(parent, n));
          });
          const target = path.join(parent, name);
          const decision = await ask({ file, target, complete, bytes: String(original.size) });
          if (decision !== 'discard' && decision !== 'save') continue;
          const stillOwned = () => {
            if (!enabled || unavailable || active.has(dir) || entries.get(dir) !== row) return false;
            const current = inspect(row);
            return current?.size === original.size && current.mtimeNs === original.mtimeNs;
          };
          if (!stillOwned()) throw failed();
          let moved = false;
          if (decision === 'save') {
            const safe = () => stillOwned() && isStableLeaf(name) && !reserved(target) && !nameConflicts(name, [], readdirSync(parent));
            if (!safe()) throw failed();
            try { linkSync(file, target); }
            catch (error) {
              if (!supportsStageMove(error)) throw error;
              await moveStagedFile(file, target, safe);
              moved = true;
            }
            const saved = lookup(target);
            if (!saved?.isFile() || saved.size !== original.size || saved.mtimeNs !== original.mtimeNs ||
                (!moved && identity(saved) !== row.payload)) throw failed();
            // NTFS can change the shared mtime when the zone stream is written.
            markFromInternet(target, 'about:internet');
            if (!moved) {
              const kept = inspect(row);
              const alias = lookup(target);
              if (!kept || kept.size !== original.size || kept.nlink < 2n || !alias?.isFile() ||
                  identity(alias) !== row.payload) throw failed();
              entries.set(dir, { ...row, saved: name, bytes: String(kept.size), modified: String(kept.mtimeNs) });
              flush();
              unlinkSync(file);
            }
          } else {
            unlinkSync(file);
          }
          // A sidecar found after a crash has no recorded identity. Leave it alone.
          try {
            if (identity(lstatSync(dir, { bigint: true })) === row.folder) rmdirSync(dir);
          } catch { /* Never remove unrelated children. */ }
          entries.delete(dir);
          flush();
        } catch { errors = true; }
      }
    } finally { reviewing = false; notify(); }
    if (errors) throw failed();
  }
  return { change, status, ready, review };
}
