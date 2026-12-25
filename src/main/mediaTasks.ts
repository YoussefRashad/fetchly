import { existsSync, lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { MEDIA_HEIGHTS, type MediaFailure, type MediaReply, type MediaRequest, type PageItem } from '../shared/mediaTasks';
import type { Job, Settings } from '../shared/types';
import { MediaSelectionError } from './pageMedia';
import { validateUrl } from './probe';
import { isAbsoluteDir, isUsableDoneName } from './jobs/validate';
import { folderIdentity, isFixedDir, isReservedDir, makeDownloadDir, touchesAppData, touchesToolDir } from './reservedDir';
import { isWorkFolder, wouldCreateWorkFolder } from './workFolder';
import type { MediaRuntime } from './mediaExport';
import { exportVideo, inspectLocalVideo, inspectRemoteVideo, MediaExportError } from './mediaExport';

export interface MediaTaskDeps {
  ready(): boolean;
  jobs(): Job[];
  settings(): Settings;
  find(url: string, signal: AbortSignal): Promise<{ items: PageItem[]; truncated: boolean }>;
  validate(urls: string[], signal: AbortSignal): Promise<void>;
  canStart(): boolean;
  reserveRemote(): { release(): void; rateKbps(): number } | null;
  runtime: Omit<MediaRuntime, 'signal' | 'onProgress' | 'sourceValid'>;
  shared<T>(run: () => Promise<T>): Promise<T>;
  progress(id: string, percent: number): void;
  pickFolder(): Promise<string | null>;
  reveal(path: string): void;
  userData: string;
  tmpDir: string;
  getWorkFolder(): string;
}

function link(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 8192 || /[\p{Cc}]/u.test(value)) return false;
  try {
    const parsed = new URL(validateUrl(value));
    return value === value.trim() && !parsed.username && !parsed.password;
  } catch { return false; }
}

export function mediaRequest(raw: unknown): MediaRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const exact = (...fields: string[]) => Object.keys(v).length === fields.length + 2 &&
    ['id', 'action', ...fields].every(k => Object.hasOwn(v, k));
  if (typeof v.id !== 'string' || !/^[a-z0-9-]{1,64}$/iu.test(v.id)) return null;
  const job = typeof v.jobId === 'string' && v.jobId.length > 0 && v.jobId.length <= 128;
  let valid: boolean;
  // Narrow only for exhaustiveness. Unknown values still hit the rejecting default.
  const action = v.action as MediaRequest['action'];
  switch (action) {
    case 'find': case 'inspectLink': valid = exact('url') && link(v.url); break;
    case 'inspectLocal': valid = exact('jobId') && job; break;
    case 'review': {
      const a = v.indexes;
      valid = exact('indexes') && Array.isArray(a) && a.length >= 1 && a.length <= 50 &&
        new Set(a).size === a.length && Array.from(a).every(n => Number.isSafeInteger(n) && n >= 0);
      break;
    }
    case 'remote': case 'clip': {
      const { startMs: start, endMs: end } = v;
      valid = typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 &&
        typeof end === 'number' && Number.isSafeInteger(end) && end - start >= 1000 &&
        (v.action === 'remote' ? exact('url', 'startMs', 'endMs') && link(v.url)
          : exact('jobId', 'startMs', 'endMs') && job && end - start <= 300000);
      break;
    }
    case 'convert': valid = exact('jobId', 'height') && job && MEDIA_HEIGHTS.some(h => h === v.height); break;
    case 'cancel': case 'forget': case 'reveal': valid = exact(); break;
    default:
      action satisfies never;
      return null;
  }
  return valid ? raw as MediaRequest : null;
}

const fail = (error: MediaFailure): MediaReply => ({ ok: false, code: error });
const ack: MediaReply = { ok: true, acknowledged: true };

// The renderer holds an operation ID, never a writable path. A session can only reveal its own output.
export function createMediaTasks(deps: MediaTaskDeps) {
  let activity: { id: string; abort: AbortController; done: Promise<MediaReply> } | null = null;
  let found: { id: string; items: PageItem[] } | null = null;
  let checked: { id: string; source: string; identity: string } | null = null;
  let saved: { id: string; path: string; folder: string } | null = null;
  const safe = (dir: string) => /^[a-z]:[\\/]/iu.test(dir) && isAbsoluteDir(dir) && isFixedDir(dir) &&
    !isReservedDir(dir, deps.tmpDir) && !touchesAppData(dir, deps.userData) &&
    !touchesToolDir(dir, join(deps.userData, 'bin')) && !isWorkFolder(dir, deps.userData, undefined, deps.getWorkFolder) &&
    !wouldCreateWorkFolder(dir, deps.userData);
  const local = (jobId: string) => {
    const job = deps.jobs().find(j => j.id === jobId);
    if (!job || job.state !== 'done' || !isUsableDoneName(job.fileName) ||
        !/\.mp4$/iu.test(job.fileName) || !safe(job.dir)) return null;
    return join(job.dir, job.fileName);
  };

  async function execute(req: MediaRequest, signal: AbortSignal): Promise<MediaReply> {
    const { id } = req;
    if (!deps.ready()) return fail('busy');
    if (req.action === 'find') {
      found = null;
      const result = await deps.find(req.url, signal);
      if (signal.aborted) return fail('cancelled');
      found = { id, items: result.items };
      return { ok: true, ...result };
    }
    if (req.action === 'review') {
      if (found?.id !== id) return fail('invalid');
      const items = found.items;
      const links = req.indexes.map(i => items[i]?.url);
      if (!links.every(link)) return fail('invalid');
      if (Buffer.byteLength(links.join('\n')) > 65536) return fail('limit');
      try {
        await deps.validate(links, signal);
      } catch (err) {
        if (signal.aborted) return fail('cancelled');
        if (!(err instanceof MediaSelectionError)) return fail('network');
        return { ok: false, code: 'network', unavailable: err.positions.map(i => req.indexes[i]!) };
      }
      return signal.aborted ? fail('cancelled') : { ok: true, links };
    }
    if (req.action === 'reveal') {
      if (!saved || saved.id !== id || !safe(dirname(saved.path)) ||
          folderIdentity(dirname(saved.path)) !== saved.folder || !lstatSync(saved.path).isFile()) return fail('folder');
      deps.reveal(saved.path);
      return ack;
    }
    if (req.action === 'cancel' || req.action === 'forget') return fail('invalid');
    const runtime: MediaRuntime = { ...deps.runtime, signal, onProgress: pct => {
      if (signal.aborted || !Number.isFinite(pct)) return;
      try {
        deps.progress(id, Math.min(100, Math.max(0, Math.floor(pct))));
      } catch {
        // A window can disappear between checking the signal and sending the event.
      }
    } };
    // Only acquire while fetching bytes. A folder picker must not hold a queue slot.
    async function withSlot(work: () => Promise<MediaReply>): Promise<MediaReply> {
      if (!deps.canStart()) return fail('scheduled');
      const slot = deps.reserveRemote();
      if (!slot) return fail('capacity');
      try {
        runtime.rateKbps = () => slot.rateKbps();
        return await work();
      } finally {
        slot.release();
      }
    }
    return deps.shared(async (): Promise<MediaReply> => {
      signal.throwIfAborted();
      if (!deps.ready()) return fail('busy');
      const input = 'jobId' in req ? local(req.jobId) : null;
      if ('jobId' in req && !input) return fail('sourceChanged');
      const source = 'jobId' in req ? JSON.stringify([req.jobId, input]) : req.url;
      if (req.action === 'inspectLink' || req.action === 'inspectLocal') {
        checked = null;
        const inspect = async (): Promise<MediaReply> => {
          let observed: string | undefined;
          runtime.identify = identity => { observed = identity; };
          const durationMs = req.action === 'inspectLink'
            ? await inspectRemoteVideo(req.url, runtime) : await inspectLocalVideo(input!, runtime);
          signal.throwIfAborted();
          if (!observed) return fail('sourceChanged');
          checked = { id, source, identity: observed };
          return { ok: true, durationMs };
        };
        return req.action === 'inspectLink' ? withSlot(inspect) : inspect();
      }
      if (req.action !== 'convert') {
        const prior = checked;
        if (!prior || prior.id !== id || prior.source !== source) return fail('sourceChanged');
        runtime.identify = identity => {
          if (identity !== prior.identity) throw new MediaExportError('sourceChanged');
        };
      }
      let dir: string;
      if (req.action === 'remote') {
        if (!deps.canStart()) return fail('scheduled');
        const settings = deps.settings();
        const target = settings.askEveryTime ? await deps.pickFolder() : settings.downloadDir;
        signal.throwIfAborted();
        if (!target) return fail('cancelled');
        if (!deps.canStart()) return fail('scheduled');
        if (!safe(target)) return fail('folder');
        // Recursive creation must not turn a queued output into an intermediate directory.
        for (let part = target; !existsSync(part); part = dirname(part)) {
          if (runtime.reservesPath?.(part) || dirname(part) === part) return fail('folder');
        }
        if (makeDownloadDir(target, deps.tmpDir) !== 'made' || !safe(target)) return fail('folder');
        dir = target;
      } else {
        if (!input) return fail('sourceChanged');
        dir = dirname(input);
      }
      const folder = folderIdentity(dir);
      if (!folder) return fail('folder');
      runtime.sourceValid = () => !signal.aborted && safe(dir) && folderIdentity(dir) === folder &&
        (!('jobId' in req) || local(req.jobId) === input);
      const save = async (): Promise<MediaReply> => {
        const { path, bytes, sourceBytes } = await exportVideo(req.action === 'remote'
          ? { kind: 'remote', dir, url: req.url, startMs: req.startMs, endMs: req.endMs }
          : req.action === 'convert' ? { kind: 'convert', path: input!, height: req.height }
          : { kind: 'clip', path: input!, startMs: req.startMs, endMs: req.endMs }, runtime);
        if (!signal.aborted) saved = { id, path, folder };
        return { ok: true, fileName: basename(path), bytes, sourceBytes };
      };
      return req.action === 'remote' ? withSlot(save) : save();
    });
  }

  function run(...args: unknown[]): Promise<MediaReply> {
    const req = args.length === 1 ? mediaRequest(args[0]) : null;
    if (!req) return Promise.resolve(fail('invalid'));
    if (req.action === 'cancel' || req.action === 'forget') {
      if (req.action === 'forget') {
        if (checked?.id === req.id) checked = null;
        if (found?.id === req.id) found = null;
        if (saved?.id === req.id) saved = null;
      }
      if (activity?.id === req.id) activity.abort.abort();
      return Promise.resolve(ack);
    }
    if (activity) return Promise.resolve(fail('busy'));
    const abort = new AbortController();
    const done = execute(req, abort.signal).catch((error: unknown) =>
      fail(abort.signal.aborted ? 'cancelled' : error instanceof MediaExportError ? error.code :
        req.action === 'find' || req.action === 'review' ? 'network' : 'failed')
    ).finally(() => { activity = null; });
    activity = { id: req.id, done, abort };
    return done;
  }

  return {
    run,
    busy: () => !!activity,
    async reset() {
      checked = found = saved = null;
      activity?.abort.abort();
      await activity?.done;
    },
  };
}
