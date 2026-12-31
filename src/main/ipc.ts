import { isChannelId } from '../shared/channel';
import { rendererSnapshot } from './rendererSnapshot';
import { installFailure, InstallVerificationError, MaintenanceBusy } from './binaries';
import type { updateActions } from './updateActions';
import { linkChecks, validToken } from './linkChecks';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_TEXT, type CodeOfKind } from '../shared/errors';
import { isLanguageSetting, isThemeSetting } from '../shared/i18n';
import {
  type AddRequest,
  type AppStatus,
  type BinName,
  type BinStatus,
  DOCK_MODES,
  DOCK_SPEEDS,
  type DockMode,
  type DockState,
  type EngineStatus,
  type EntryReason,
  type ErrorInfo,
  type FolderPreview,
  type GroupVerb,
  type HandoffOffer,
  type JobVerb,
  type PlaylistEntry,
  type ProbeResult,
  type Quality,
  type Result,
  type PairingsView,
  type Settings,
  type UpdateReport,
  type PortableResult,
  type MaintenanceResult,
  type Snapshot,
} from '../shared/types';
import { formatPairingString, isServerPort, type WireCookie } from '../shared/protocol';
import { CONTROL } from '../shared/text';
import { isRunnableFile } from './fileSafety';
import { parseFolderRules, resolveFolder } from './folderRules';
import { writableFolderIdentity } from './folderWrite';
import type { createHandoff } from './handoff';
import type { QueueAdd } from './jobs/queue';
import { normalizeSettings } from './jobs/store';
import type { OneShot } from './logins/oneShot';
import { copyQuality, everyPosition, isAbsoluteDir, isDailyWindow, isLangList, isQuality, isSpeedWindow } from './jobs/validate';
import { AddRefused, folderName, sanitizeFileName } from './naming';
import { InvalidUrl, ProbeError } from './probe';
import { folderIdentity, isFixedDir, isReservedDir, makeDownloadDir, touchesAppData, touchesToolDir } from './reservedDir';
import { isWorkFolder, wouldCreateWorkFolder } from './workFolder';
import { FOUR_PAIRED_TEXT, NOT_LISTENING_TEXT, type PairingStore } from './server/pairing';
import type { RunningServer } from './server/server';
import { MAX_HEIGHTS } from './ytdlp/parse';

/** The part of the queue the window can reach. */
export interface QueueLike {
  /** `onLoneJob`: see Queue.add (A5 C20). */
  add(req: QueueAdd, onLoneJob?: (id: string) => void): void;
  job(id: string, verb: JobVerb): Promise<Result<null>>;
  group(id: string, verb: GroupVerb): Promise<Result<null>>;
  retryFailed(): Promise<Result<null>>;
  /** The user ended the leftover tool processes by hand. */
  confirmStraysGone(): void;
  reservesPath?(path: string): boolean;
  snapshot(): Snapshot;
  setSettings(s: Settings): void;
}

export interface HandlerDeps {
  playback?: { open(id: string): Promise<string | null>; clear(): void };
  mediaTask?: (...args: unknown[]) => Promise<import('../shared/mediaTasks').MediaReply>;
  /** null until the engines started once; kept after an aria2 exit */
  queue(): QueueLike | null;
  /** The engine status from the host and the last save error. */
  status(): AppStatus;
  /** Starts the engines again after an error (the host's retry); never rejects. */
  retryEngines(): Promise<void>;
  reviewRecovery?(): Promise<void>;
  getSettings(): Settings;
  previewTheme?(theme: Settings['theme']): void;
  saveSettings(s: Settings, source?: 'dock'): void;
  dock?: {
    state(): DockState;
    request(mode: DockMode, revision: number): DockState | null;
  };
  validateUrl(raw: string): string;
  probe(url: string, signal?: AbortSignal): Promise<ProbeResult>;
  updates?: ReturnType<typeof updateActions>;
  binaries: {
    status(): Promise<BinStatus[]>;
    ensureAll(onProgress: (name: BinName, pct: number) => void): Promise<void>;
    updateYtDlp(): Promise<string>;
  };
  onInstallProgress(name: BinName, pct: number): void;
  /** starts the engines once the tools are in place (the host's start); never rejects, the outcome is status() */
  afterInstall(): Promise<void>;
  pickFolder(): Promise<string | null>;
  openPath(path: string): Promise<void>;
  /** Asks the user before a downloaded file that can run a program is opened; true = open it. */
  confirmOpenRunnable(fileName: string): Promise<boolean>;
  showItem(path: string): void;
  startupNotice(): Promise<string | null>;
  /** The browser pairings (code, tokens, pairing.json). */
  pairing: PairingStore;
  /** The local server: its state, and a listen on a port (also the retry after portBusy or an error). */
  server: Pick<RunningServer, 'status' | 'ensure'>;
  /** Asks before a port change removes `count` pairings; true = go on. */
  confirmPortChange(count: number): Promise<boolean>;
  /** The browser hand-off slot (A3): the window takes, acknowledges, declines and closes a hand-off; `add` reads it. */
  handoff: Pick<ReturnType<typeof createHandoff>, 'take' | 'shown' | 'declined' | 'close' | 'peek' | 'added'>;
  /** A5 C19: holds a hand-off's one-shot cookies for the job `add` makes from it (main memory only). */
  oneShot: Pick<OneShot, 'hold'>;
  /**
   * Add refuses the cookie folder (`tmp/`) as a download destination.
   */
  reservedDir?: string;
  /**
   * Add checks the destination against this folder, its store paths and the work directories.
   */
  appDataDir?: string;
  getWorkFolder?: () => string;
}

/** An `add` for a hand-off that is not open and shown any more (A3, plan 10); a reason the window translates. */
const HANDOFF_GONE = 'This link from the browser is no longer open. Send it again from the browser.';

const JOB_VERBS = Object.keys({
  pause: true, resume: true, cancel: true, retry: true, remove: true, removeWithFile: true,
} satisfies Record<JobVerb, true>);
const GROUP_VERBS = Object.keys({ pause: true, resume: true, cancel: true, retry: true } satisfies Record<GroupVerb, true>);
const FOLDER_MODES = Object.keys({ suggested: true, manual: true } satisfies Record<AddRequest['folderChoice']['mode'], true>);

/** A fixed code with its English text. */
const fixed = (code: CodeOfKind<'fixed'>): ErrorInfo => ({ error: ERROR_TEXT[code], code });

/**
 * The engine status as an ErrorInfo: why a handler that needs the queue cannot run, or why a start did not work.
 * An error status passes on its message, and its code and detail when it has them.
 */
function statusText(engine: EngineStatus): ErrorInfo {
  if (engine.state === 'notInstalled') return fixed('toolsNotInstalled');
  if (engine.state === 'error') {
    const info: ErrorInfo = { error: engine.message };
    if (engine.code !== undefined) info.code = engine.code;
    if (engine.detail !== undefined) info.detail = engine.detail;
    return info;
  }
  // 'ready' always comes with a queue, so only 'starting' really reaches this line.
  return fixed('toolsStarting');
}

/** C3: a link that, trimmed, still holds a control character never reaches the queue or a spawn. */
const hasControl = (url: string): boolean => CONTROL.test(url.trim());

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
/** A failed Result: a fixed code, or an ErrorInfo built elsewhere (its code and detail are kept as they are). */
const fail = (why: CodeOfKind<'fixed'> | ErrorInfo): Result<never> => ({ ok: false, ...(typeof why === 'string' ? fixed(why) : why) });

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

interface SourceInput {
  url: string;
  probe?: unknown;
  handoffId?: string | null;
}

/** Reject a malformed hand-off id before consulting the queue or the slot. */
function isSourceInput(req: unknown): req is SourceInput {
  return isObject(req) && !Array.isArray(req) && typeof req.url === 'string' &&
    (req.handoffId == null || typeof req.handoffId === 'string');
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * What was thrown, as an ErrorInfo: a bad link, a reason of the link probe (linkProblem), or anything else (unexpected).
 * linkProblem also carries one reason that is not the probe's: HANDOFF_GONE, returned by `add` (A3).
 */
function describe(e: unknown): ErrorInfo {
  if (e instanceof InvalidUrl) return fixed('invalidLink');
  if (e instanceof ProbeError) return { error: e.reason, code: 'linkProblem' };
  const detail = messageOf(e);
  return { error: ERROR_TEXT.unexpected(detail), code: 'unexpected', detail };
}

/**
 * The refusal of the pairing store as a failure. pairing.ts is not coded (D2.5): its two refusal texts are matched by
 * value; any other text is passed on with no code.
 */
function pairingRefusal(error: string): Result<never> {
  if (error === FOUR_PAIRED_TEXT) return fail('fourPaired');
  if (error === NOT_LISTENING_TEXT) return fail('notListening');
  return { ok: false, error };
}

/** Runs a handler body and turns anything thrown into a Result, so nothing throws across IPC. */
async function guarded<T>(body: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await body();
  } catch (e) {
    return fail(describe(e));
  }
}

const ENTRY_REASONS: readonly unknown[] = ['private', 'removed', 'unavailable'] satisfies EntryReason[];

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function acceptsUrl(url: string, validateUrl: (raw: string) => string): boolean {
  try {
    validateUrl(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * One playlist entry as the probe gives it; a placeholder (unavailable) may carry any
 * string url. An available entry's url must be a link without a control character (C3).
 */
function validEntry(e: unknown, validateUrl: (raw: string) => string): e is PlaylistEntry {
  if (!isObject(e)) return false;
  const { index, title, url, unavailable, reason } = e;
  if (!Number.isInteger(index) || (index as number) < 1) return false;
  if (typeof title !== 'string' || typeof url !== 'string' || typeof unavailable !== 'boolean') return false;
  if (unavailable) return ENTRY_REASONS.includes(reason);
  return reason === null && !hasControl(url) && acceptsUrl(url, validateUrl);
}

/**
 * A probe sent back by the window. It may only describe jobs the stored list loads
 * again: a file name exactly as sanitizeFileName gives it, finite counts and heights,
 * whole and unique playlist positions. Lists are checked one position at a time
 * (everyPosition), so a hole fails.
 */
function validProbe(probe: unknown, validateUrl: (raw: string) => string): probe is ProbeResult {
  if (!isObject(probe)) return false;
  if ('channelId' in probe && (probe.kind === 'file' || !isChannelId(probe.channelId))) return false;
  if (probe['kind'] === 'media') {
    const heights = probe['heights'];
    return (
      typeof probe['title'] === 'string' &&
      Array.isArray(heights) &&
      heights.length <= MAX_HEIGHTS &&
      everyPosition(heights, (h) => isFiniteNumber(h) && h > 0)
    );
  }
  if (probe['kind'] === 'file') {
    const { fileName, size, resumable } = probe;
    return (
      typeof fileName === 'string' &&
      fileName === sanitizeFileName(fileName) &&
      (size === null || (isFiniteNumber(size) && size >= 0)) &&
      typeof resumable === 'boolean'
    );
  }
  if (probe['kind'] === 'playlist') {
    const entries = probe['entries'];
    if (typeof probe['title'] !== 'string' || !Array.isArray(entries)) return false;
    if (!everyPosition(entries, (e) => validEntry(e, validateUrl))) return false;
    const positions = new Set<number>();
    for (const e of entries as PlaylistEntry[]) positions.add(e.index);
    return positions.size === entries.length;
  }
  return false;
}

/** Never create a saved rule destination, even when the original drive has disappeared. */
function availableDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export function createHandlers(deps: HandlerDeps) {
  /** The answer of a handler that needs the queue while there is none. */
  const noQueue = (): Result<never> => fail(statusText(deps.status().engine));
  let recoveryBusy = false;
  /** A normal or Dock save is running (it may be waiting for the port-change dialog). */
  let settingsBusy = false;
  // The main-process lock survives a reload of the renderer or a drawer close.
  let updateBusy = false;
  async function runUpdate<T>(run: () => Promise<T | null>): Promise<Result<T>> {
    if (updateBusy) return fail('updateBusy');
    updateBusy = true;
    try {
      const value = await run();
      return value === null ? fail('updateFailed') : ok(value);
    } catch (error) {
      if (error instanceof InstallVerificationError) return fail('installVerification');
      return fail(error instanceof MaintenanceBusy ? 'updateBusy' : 'updateFailed');
    } finally {
      updateBusy = false;
    }
  }
  async function saveExclusively(save: () => Promise<Result<Settings>>): Promise<Result<Settings>> {
    if (settingsBusy) return fail('settingsBusy');
    settingsBusy = true;
    try {
      return await save();
    } finally {
      settingsBusy = false;
    }
  }
  /**
   * The port of the last `ensure` that resolved; the listener is on no other port. It starts as the port the
   * server was started on. getSettings() can already hold a port the listener never moved to, so a port move is
   * decided against this value, not against getSettings() (S15).
   */
  let listenerPort = deps.getSettings().serverPort;

  /** The window's link checked and trimmed; a control character inside it is refused like any bad link (C3). */
  const linkOf = (raw: string): string => {
    if (hasControl(raw)) throw new InvalidUrl();
    return deps.validateUrl(raw);
  };

  /** The same live path guards apply to enabled targets and to every base and playlist child at Add. */
  function unsafeFolder(folder: string): boolean {
    const { reservedDir, appDataDir } = deps;
    if (reservedDir !== undefined && isReservedDir(folder, reservedDir)) return true;
    return appDataDir !== undefined && (
      touchesAppData(folder, appDataDir) ||
      touchesToolDir(folder, join(appDataDir, 'bin')) ||
      isWorkFolder(folder, appDataDir, undefined, deps.getWorkFolder) ||
      wouldCreateWorkFolder(folder, appDataDir)
    );
  }

  /** Preview and Add use the same source. Only a shown hand-off can contribute a stored link or headers. */
  function checkedSource(req: SourceInput) {
    const handoffId = req.handoffId ?? null;
    const stored = handoffId === null ? null : deps.handoff.peek(handoffId);
    if (handoffId !== null && stored === null) return fail({ error: HANDOFF_GONE, code: 'linkProblem' });
    const url = linkOf(stored === null ? req.url : stored.url);
    const probe = stored === null ? req.probe : stored.probe;
    // Also check stored probes: a bad entry link would make the saved list unloadable.
    if (!validProbe(probe, deps.validateUrl)) return fail('badRequest');
    const held: unknown = stored?.oneShotCookies;
    const oneShot = Array.isArray(held) && held.length > 0 ? (held as readonly WireCookie[]) : null;
    if (oneShot !== null && probe.kind === 'playlist') return fail('badRequest');
    return ok({ url, probe, handoffId, stored, oneShot });
  }

  const checks = linkChecks((url, signal) => deps.probe(url, signal));
  return {
    mediaTask: async (...args: unknown[]): Promise<Result<import('../shared/mediaTasks').MediaReply>> => {
      if (!deps.mediaTask) return fail('badRequest');
      try {
        return ok(await deps.mediaTask(...args));
      } catch {
        return fail('badRequest');
      }
    },
    probe: (raw: string, token?: number, ...extra: unknown[]): Promise<Result<ProbeResult>> =>
      guarded(async () => {
        if (typeof raw !== 'string') return fail('invalidLink');
        if (extra.length || (token !== undefined && !validToken(token))) return fail('badRequest');
        const url = linkOf(raw);
        if (token === undefined) return ok(await deps.probe(url));
        const result = await checks.run(url, token);
        return result ? ok(result) : fail('badRequest');
      }),

    previewProbe: async (...args: unknown[]) =>
      args.length === 1 && validToken(args[0]) ? checks.preview(args[0]) : null,

    cancelProbe: async (...args: unknown[]): Promise<Result<null>> => {
      if (args.length !== 1 || !validToken(args[0])) return fail('badRequest');
      checks.cancel(args[0]);
      return ok(null);
    },

    previewFolder: (...args: unknown[]): Promise<Result<FolderPreview>> =>
      guarded(async () => {
        if (args.length !== 1 || !isSourceInput(args[0])) return fail('badRequest');
        const source = checkedSource(args[0]);
        if (!source.ok) return source;
        const { url, probe } = source.value;
        const { folderRules, downloadDir, askEveryTime } = deps.getSettings();
        return ok({ ...resolveFolder(url, probe, folderRules, downloadDir), askEveryTime });
      }),

    add: (req: AddRequest): Promise<Result<null>> =>
      guarded(async () => {
        if (!isSourceInput(req)) return fail('badRequest');
        const queue = deps.queue();
        if (!queue) return noQueue();
        const source = checkedSource(req);
        if (!source.ok) return source;
        const { url, probe, stored, handoffId, oneShot } = source.value;
        if (!isAbsoluteDir(req.dir) || !isFixedDir(req.dir)) return fail('chooseFolder');
        const choice: unknown = req.folderChoice;
        if (!isObject(choice) || Array.isArray(choice) || typeof choice.mode !== 'string' || !FOLDER_MODES.includes(choice.mode) ||
            typeof choice.confirmed !== 'boolean') return fail('badRequest');
        const { askEveryTime, folderRules, downloadDir } = deps.getSettings();
        if (askEveryTime && !choice.confirmed) return fail('chooseFolder');
        let matched = false;
        if (choice.mode !== 'manual') {
          const suggestion = resolveFolder(url, probe, folderRules, downloadDir);
          if (suggestion.dir !== req.dir) return fail('chooseFolder');
          matched = suggestion.ruleIndex !== null;
        }
        // The cookie folder is Fetchly's own: a download there could be swept (review A5-09).
        // A playlist downloads into a folder named after its title: that folder is checked and made too (A5-21).
        const folders = [req.dir];
        if (probe.kind === 'playlist') {
          const child = join(req.dir, folderName(probe.title));
          if (!isFixedDir(child)) return fail('chooseFolder');
          folders.push(child);
        }
        if (folders.some(unsafeFolder)) return fail('chooseFolder');
        if (!isLangList(req.subtitleLangs)) return fail('subtitleLangs');
        let quality: Quality | null = null;
        if (probe.kind !== 'file') {
          if (!isQuality(req.quality)) return fail('badRequest');
          // Rebuilt from its declared fields, so nothing else reaches the next save (C2).
          quality = copyQuality(req.quality);
        }

        let selected: number[] | null = null;
        if (probe.kind === 'playlist') {
          const available = new Set(probe.entries.filter((e) => !e.unavailable).map((e) => e.index));
          const wanted = req.selectedIndexes ?? [...available];
          // One position at a time, so a hole fails instead of being skipped.
          if (!Array.isArray(wanted) || !everyPosition(wanted, (i) => typeof i === 'number' && available.has(i))) return fail('badRequest');
          if (wanted.length === 0) return fail('selectOne');
          selected = wanted;
        }

        // A pending file may have reserved the destination without writing any bytes yet.
        if (folders.some(folder => !existsSync(folder) && queue.reservesPath?.(folder))) return fail('chooseFolder');
        const matchedIdentity = matched ? folderIdentity(req.dir) : null;
        if (matched && (matchedIdentity === null || !availableDirectory(req.dir))) return fail('chooseFolder');
        if (deps.reservedDir === undefined) {
          try {
            if (!matched) mkdirSync(req.dir, { recursive: true });
          } catch {
            return fail('cannotWriteFolder');
          }
        } else {
          // One folder at a time, no link followed, and `dir` checked again once made (A5 re-review, pass 3).
          for (const folder of folders) {
            // A disappearing matched base must not be recreated as a side effect of making its child.
            const existingOnly = !matched ? false : folder === req.dir ? true : 'childOnly';
            const made = makeDownloadDir(folder, deps.reservedDir, undefined, existingOnly);
            if (made === 'cannotWrite') return fail('cannotWriteFolder');
            if (made === 'refused') return fail('chooseFolder');
          }
        }
        const destination = folders.at(-1)!;
        let writableIdentity: string | null = null;
        if (matched) {
          if (folders.some(unsafeFolder) || folderIdentity(req.dir) !== matchedIdentity) return fail('chooseFolder');
          writableIdentity = writableFolderIdentity(destination, unsafeFolder);
          if (writableIdentity === null) return fail('cannotWriteFolder');
        }
        const listings = new Map<string, string[]>();
        for (const folder of folders) {
          try {
            listings.set(folder, readdirSync(folder));
          } catch (error) {
            const uncreatedChild = deps.reservedDir === undefined && probe.kind === 'playlist' && folder !== req.dir;
            if (!uncreatedChild || (error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') return fail('chooseFolder');
            listings.set(folder, []);
          }
        }
        // A junction may have changed while checking the playlist child or reading the listings.
        if (folders.some(unsafeFolder) || (matched && folderIdentity(req.dir) !== matchedIdentity)) return fail('chooseFolder');
        if (matched && folderIdentity(destination) !== writableIdentity) return fail('chooseFolder');
        const queued: QueueAdd = {
          listings,
          url,
          probe,
          quality,
          subtitleLangs: req.subtitleLangs,
          dir: req.dir,
          selectedIndexes: selected,
          // Only main supplies these; nothing the window sends reaches them.
          referer: stored?.referer ?? null,
          userAgent: stored?.userAgent ?? null,
          oneShotLogin: oneShot !== null,
        };
        // A5 C20: the cookies are held under the new job's id before the queue can start it.
        try {
          if (oneShot === null) queue.add(queued);
          else queue.add(queued, (id) => deps.oneShot.hold(id, oneShot));
        } catch (error) {
          if (error instanceof AddRefused) return fail('chooseFolder');
          throw error;
        }
        if (handoffId !== null) deps.handoff.added(handoffId);
        return ok(null);
      }),

    // The four hand-off calls answer raw values (the FetchlyApi signatures); a non-string id is false and asks nothing.
    handoffTake: async (): Promise<HandoffOffer | null> => deps.handoff.take(),
    handoffShown: async (id: string): Promise<boolean> => typeof id === 'string' && deps.handoff.shown(id),
    handoffDeclined: async (id: string): Promise<boolean> => typeof id === 'string' && deps.handoff.declined(id),
    handoffClose: async (id: string): Promise<boolean> => typeof id === 'string' && deps.handoff.close(id),

    job: (id: string, verb: JobVerb): Promise<Result<null>> =>
      guarded(async () => {
        if (typeof id !== 'string' || !JOB_VERBS.includes(verb)) return fail('badRequest');
        const queue = deps.queue();
        if (!queue) return noQueue();
        return queue.job(id, verb);
      }),

    group: (id: string, verb: GroupVerb): Promise<Result<null>> =>
      guarded(async () => {
        if (typeof id !== 'string' || !GROUP_VERBS.includes(verb)) return fail('badRequest');
        const queue = deps.queue();
        if (!queue) return noQueue();
        return queue.group(id, verb);
      }),

    retryFailed: (...args: unknown[]): Promise<Result<null>> =>
      guarded(async () => {
        if (args.length) return fail('badRequest');
        const queue = deps.queue();
        return queue ? queue.retryFailed() : noQueue();
      }),

    reviewRecovery: async (...args: unknown[]): Promise<Result<null>> => {
      if (args.length || recoveryBusy || !deps.reviewRecovery) return fail('badRequest');
      recoveryBusy = true;
      try {
        if (deps.status().recovery !== 'available') return fail('badRequest');
        await deps.reviewRecovery();
        return ok(null);
      } catch {
        // Native errors can contain file paths. Report only a fixed message.
        return fail('badRequest');
      } finally {
        recoveryBusy = false;
      }
    },

    confirmStraysGone: (): Promise<Result<null>> =>
      guarded(async () => {
        const queue = deps.queue();
        if (!queue) return noQueue();
        queue.confirmStraysGone();
        return ok(null);
      }),

    status: async (): Promise<AppStatus> => deps.status(),

    /** Answers by the status after the host's retry: ok only when the engines are ready. */
    retryEngines: (): Promise<Result<null>> =>
      guarded(async () => {
        await deps.retryEngines();
        const { engine } = deps.status();
        return engine.state === 'ready' ? ok(null) : fail(statusText(engine));
      }),

    snapshot: async (): Promise<Snapshot> => rendererSnapshot(deps.queue()?.snapshot() ?? { jobs: [], groups: [] }),

    getSettings: async (): Promise<Settings> => deps.getSettings(),

    previewTheme: (...args: unknown[]): Promise<Result<null>> =>
      guarded(async () => {
        const [theme] = args;
        if (args.length !== 1 || !deps.previewTheme || (theme !== null && !isThemeSetting(theme))) return fail('badRequest');
        deps.previewTheme(theme ?? deps.getSettings().theme);
        return ok(null);
      }),

    dockPlayback: async (...args: unknown[]): Promise<Result<string | null>> => {
      const [id] = args;
      const player = deps.playback;
      if (args.length !== 1 || !player) return fail('badRequest');
      try {
        if (id === null) {
          player.clear();
          return ok(null);
        }
        if (typeof id !== 'string' || !/^[a-z0-9_-]{1,128}$/iu.test(id) ||
            deps.dock?.state().mode !== 'expanded') return fail('badRequest');
        const source = await player.open(id);
        return source ? ok(source) : fail('badRequest');
      } catch {
        return fail('badRequest');
      }
    },

    getDock: async (...args: unknown[]): Promise<Result<DockState>> =>
      args.length === 0 && deps.dock ? ok(deps.dock.state()) : fail('badRequest'),

    setDock: async (...args: unknown[]): Promise<Result<DockState>> => {
      const [mode, revision] = args;
      if (args.length !== 2 || !DOCK_MODES.some(value => value === mode) ||
          typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return fail('badRequest');
      const state = deps.dock?.request(mode as DockMode, revision);
      return state ? ok(state) : fail('badRequest');
    },

    setDockSpeed: async (...args: unknown[]): Promise<Result<Settings>> => {
      const [speedLimitKbps] = args;
      if (args.length !== 1 || typeof speedLimitKbps !== 'number' ||
          !DOCK_SPEEDS.includes(speedLimitKbps)) return fail('badRequest');
      return saveExclusively(async () => {
        let next: Settings;
        try {
          const current = deps.getSettings();
          if (current.speedLimitKbps === speedLimitKbps) return ok(current);
          if (!isAbsoluteDir(current.downloadDir)) return fail('chooseFolder');
          next = { ...current, speedLimitKbps };
          deps.saveSettings(next, 'dock');
        } catch {
          return fail({ code: 'unexpected', error: ERROR_TEXT.unexpected('speed limit was not saved') });
        }
        try {
          deps.queue()?.setSettings(next);
        } catch {
          return { ok: true, value: next, warning: { code: 'savedNotApplied', error: ERROR_TEXT.savedNotApplied('speed limit change failed') } };
        }
        return ok(next);
      });
    },

    /**
     * Saves the settings. A serverPort other than the port of the last `ensure` that resolved (the listener is on
     * no other port) removes every pairing (after a confirmation when there are any, S15): the code is cancelled
     * and the pairings emptied before the save, and the listener moves after it. A port counts as moved only once
     * `ensure` resolved for it, whatever the status; if the save throws, nothing after it runs and retrying that
     * port is still a new port. A queue that throws after the save does not stop the move: the listener still
     * moves, and the answer is ok with the warning `savedNotApplied`. The same port still calls ensure, so saving
     * retries a busy or failed listener. One call at a time.
     */
    setSettings: (s: Settings): Promise<Result<Settings>> =>
      saveExclusively(() =>
        guarded(async () => {
          if (!isObject(s)) return fail('badRequest');
          if (!isLanguageSetting(s.language) || !isThemeSetting(s.theme)) return fail('badRequest');
          if (!isAbsoluteDir(s.downloadDir) || !isFixedDir(s.downloadDir)) return fail('chooseFolder');
          if (!isQuality(s.defaultQuality)) return fail('badRequest');
          if (!isLangList(s.subtitleLangs)) return fail('subtitleLangs');
          // Tested as given, with no Number(...) coercion: "38917" is not a port (S14).
          if (!isServerPort(s.serverPort)) return fail('portInvalid');
          // A partial update reads these fields under the same lock as Dock speed changes.
          // Explicit [] and null clear them; malformed values must not reset them silently.
          const current = deps.getSettings();
          const folderRules = parseFolderRules(Object.hasOwn(s, 'folderRules') ? s.folderRules : current.folderRules);
          const speedWindow = Object.hasOwn(s, 'speedWindow') ? s.speedWindow : current.speedWindow;
          const startWindow = Object.hasOwn(s, 'startWindow') ? s.startWindow : current.startWindow;
          if (!folderRules || (speedWindow !== null && !isSpeedWindow(speedWindow)) ||
              (startWindow !== null && (!isDailyWindow(startWindow) || s.autoResumeOnStart === true))) return fail('badRequest');

          // Unchanged rules may be offline. Match by contents rather than index so reordering remains possible.
          const previous = current.folderRules.filter(rule => rule.enabled);
          const changed = new Set<string>();
          for (const rule of folderRules) {
            if (!rule.enabled) continue;
            const index = previous.findIndex(old => old.kind === rule.kind && old.value === rule.value && old.dir === rule.dir);
            if (index === -1) changed.add(rule.dir);
            else previous.splice(index, 1);
          }
          const unavailable = () => [...changed].some(dir => unsafeFolder(dir) || writableFolderIdentity(dir, unsafeFolder) === null);
          if (unavailable()) return fail('chooseFolder');
          const next = normalizeSettings({
            folderRules,
            speedWindow,
            startWindow,
            language: s.language,
            theme: s.theme,
            downloadDir: s.downloadDir,
            askEveryTime: s.askEveryTime === true,
            maxConcurrent: Number(s.maxConcurrent),
            speedLimitKbps: Number(s.speedLimitKbps),
            autoResumeOnStart: s.autoResumeOnStart === true,
            preferMp4Max1080: s.preferMp4Max1080 === true,
            // Rebuilt from its declared fields, so nothing else reaches settings.json or the queue (C2).
            defaultQuality: copyQuality(s.defaultQuality),
            subtitleLangs: s.subtitleLangs,
            serverPort: s.serverPort,
          });
          if (next.serverPort !== listenerPort) {
            const count = deps.pairing.list().length;
            if (count > 0) {
              if (!(await deps.confirmPortChange(count))) return fail('portChangeDeclined');
              if (unavailable()) return fail('chooseFolder');
            }
            // One synchronous block: the old pairing string dies, the pairings go (written even when the list
            // was already empty, R2-1), then the save. If the save throws, the listener is not moved.
            deps.pairing.cancel();
            deps.pairing.clear();
          }
          deps.saveSettings(next);
          // The settings are saved: a queue that refuses them must not keep the listener on the old port (D3.1).
          let warning: ErrorInfo | null = null;
          try {
            deps.queue()?.setSettings(next);
          } catch (e) {
            const detail = messageOf(e);
            warning = { error: ERROR_TEXT.savedNotApplied(detail), code: 'savedNotApplied', detail };
          }
          // An ensure that rejects (a contract breach) fails the call and drops the warning (D3.6).
          await deps.server.ensure(next.serverPort);
          listenerPort = next.serverPort;
          return warning === null ? ok(next) : { ok: true, value: next, warning };
        }),
      ),

    /** Opens a pairing code; the string carries the port the server really listens on. */
    pairingStart: (): Promise<Result<{ pairingString: string; lifetimeMs: number }>> =>
      guarded(async () => {
        const server = deps.server.status();
        if (server.state !== 'listening') return fail('notListening');
        const opened = deps.pairing.open();
        if (!opened.ok) return pairingRefusal(opened.error);
        return ok({ pairingString: formatPairingString(server.port, opened.value.code), lifetimeMs: opened.value.lifetimeMs });
      }),

    pairingCancel: (): Promise<Result<null>> =>
      guarded(async () => {
        deps.pairing.cancel();
        return ok(null);
      }),

    /** id, label and pairedAt of each pairing; never its origin or key material. */
    pairings: async (): Promise<PairingsView> => deps.pairing.view(),

    /** Revokes at once; a failed write is retried, and the answer says so. */
    unpair: (id: string): Promise<Result<null>> =>
      guarded(async () => {
        if (typeof id !== 'string') return fail('badRequest');
        if (!deps.pairing.unpair(id)) return fail('notPaired');
        if (deps.pairing.view().unsaved) return fail('unpairUnsaved');
        return ok(null);
      }),

    pickFolder: (): Promise<string | null> => deps.pickFolder(),

    // The window only ever names a job; the path is worked out here.
    openFile: (jobId: string): Promise<Result<null>> =>
      guarded(async () => {
        const job = deps.queue()?.snapshot().jobs.find((j) => j.id === jobId);
        if (!job || job.state !== 'done' || job.fileName === null) return fail('notFinished');
        if (!isFixedDir(job.dir)) return fail('folderNotFixed');
        const path = join(job.dir, job.fileName);
        if (!existsSync(path)) return fail('fileGone');
        // A program, shortcut, script or disk image runs only after the user says yes.
        if (isRunnableFile(job.fileName) && !(await deps.confirmOpenRunnable(job.fileName))) return ok(null);
        await deps.openPath(path);
        return ok(null);
      }),

    openFolder: (jobId: string): Promise<Result<null>> =>
      guarded(async () => {
        const job = deps.queue()?.snapshot().jobs.find((j) => j.id === jobId);
        if (!job) return fail('badRequest');
        if (!isFixedDir(job.dir)) return fail('folderNotFixed');
        const file = job.state === 'done' && job.fileName !== null ? join(job.dir, job.fileName) : null;
        if (file !== null && existsSync(file)) {
          deps.showItem(file);
          return ok(null);
        }
        // shell.openPath also executes files. A stored directory may have been replaced.
        try {
          if (!statSync(job.dir).isDirectory()) return fail('folderGone');
        } catch {
          return fail('folderGone');
        }
        await deps.openPath(job.dir);
        return ok(null);
      }),

    binaries: (): Promise<BinStatus[]> => deps.binaries.status(),

    installBinaries: (): Promise<Result<null>> =>
      (async () => {
        try {
          await deps.binaries.ensureAll(deps.onInstallProgress);
        } catch (error) {
          return fail(installFailure(error));
        }
        try {
          await deps.afterInstall();
          const { engine } = deps.status();
          return engine.state === 'error' ? fail('installEngine') : ok(null);
        } catch {
          return fail('installEngine');
        }
      })(),

    checkUpdates: (): Promise<Result<UpdateReport>> =>
      runUpdate(async () => deps.updates?.checkUpdates() ?? null),
    downloadPortable: (): Promise<Result<PortableResult>> =>
      runUpdate(async () => deps.updates?.downloadPortable() ?? null),
    updateComponents: (): Promise<Result<MaintenanceResult>> =>
      runUpdate(async () => deps.updates?.updateComponents() ?? null),
    updateYtDlp: (): Promise<Result<string>> =>
      runUpdate(() => deps.binaries.updateYtDlp()),

    startupNotice: async (): Promise<string | null> => deps.startupNotice(),
  };
}

export type Handlers = ReturnType<typeof createHandlers>;

interface SenderFrame {
  isDestroyed(): boolean;
  readonly detached: boolean;
}

interface SenderWindow {
  isDestroyed(): boolean;
  readonly webContents: {
    isDestroyed(): boolean;
    isCrashed(): boolean;
    readonly mainFrame: SenderFrame;
  };
}

/** Look up the window and main frame at delivery time, including after a reload or replacement. */
export function ipcHandler(name: string, handler: (...args: unknown[]) => unknown, current: () => SenderWindow | null) {
  // Only the current main frame may change the window or control a pending URL preview.
  const noArgCommand = ['installBinaries', 'checkUpdates', 'downloadPortable', 'updateComponents', 'updateYtDlp', 'retryFailed', 'reviewRecovery'].includes(name);
  const windowCommand = name === 'mediaTask' || noArgCommand || /dock/i.test(name) || name === 'previewTheme' || name === 'cancelProbe' ||
    name === 'previewProbe' || name === 'previewFolder';
  return (event: { sender: unknown; senderFrame: SenderFrame | null }, ...args: unknown[]): unknown => {
    if (noArgCommand && args.length) return fail('badRequest');
    if (windowCommand) {
      const rejected = () => name === 'previewProbe' ? null : fail('badRequest');
      try {
        const w = current();
        if (!w || w.isDestroyed()) return rejected();
        const contents = w.webContents;
        const frame = event.senderFrame;
        if (contents !== event.sender || contents.isDestroyed() || contents.isCrashed() ||
            !frame || frame.isDestroyed() || frame.detached || frame !== contents.mainFrame) return rejected();
      } catch {
        return rejected();
      }
    }
    return handler(...args);
  };
}
