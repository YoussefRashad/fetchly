// appText checks with isAppReason from appReason.ts itself (amendment 5, AM5-1), not through probe.ts's re-export. Every
// spec that imports this file loads appReason.ts, which imports nothing from the project; it does not load probe.ts.
import { isAppReason, type AppReason } from '../src/main/appReason';
import type { Job, JobLive, Settings } from '../src/shared/types';

let seq = 0;

export function makeJob(over: Partial<Job> = {}): Job {
  seq += 1;
  return {
    id: `job-${seq}`,
    groupId: null,
    kind: 'media',
    url: 'https://example.com/watch?v=1',
    title: 'Video',
    state: 'queued',
    reason: null,
    quality: { kind: 'best' },
    subtitleLangs: [],
    dir: 'D:\\Dl',
    baseName: 'Video',
    fileName: null,
    index: null,
    bytesDone: 0,
    bytesTotal: null,
    speed: 0,
    eta: null,
    actualHeight: null,
    resumable: true,
    attempts: 0,
    createdAt: seq,
    interrupted: false,
    sourceHeight: null,
    referer: null,
    userAgent: null,
    oneShotLogin: false,
    ...over,
  };
}

/** A live entry with every field "not known" (null); `over` sets the fields a test cares about. */
export function makeLive(over: Partial<JobLive> = {}): JobLive {
  return { stream: null, segments: null, connections: null, ...over };
}

/**
 * The three fields the M1 migration adds to a Job (A3, plan 3.2), at their neutral values. The M1 specs spell
 * them out through makeA3Job, so they do not depend on makeJob carrying them (that is M1-literals).
 */
export const A3_NEUTRAL = { referer: null, userAgent: null, oneShotLogin: false } as const;

/** makeJob with referer, userAgent and oneShotLogin set explicitly; `over` wins. Compiles once Job has the fields. */
export function makeA3Job(over: Partial<Job> = {}): Job {
  return makeJob({ ...A3_NEUTRAL, ...over });
}

/**
 * Amendment 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, section 3): an app text for a spec that builds a
 * `ProbeError` from a literal. Returns `s` itself when `isAppReason(s)`; anything else throws an Error that names the
 * text, so a spec cannot pass a tool line off as an app reason. A tool, attacker or non-string value goes through
 * `toolReason` instead.
 */
export function appText(s: string): AppReason {
  if (isAppReason(s)) return s;
  throw new Error(`appText: ${JSON.stringify(s)} is not an app reason`);
}

export function makeSettings(over: Partial<Settings> = {}): Settings {
  return {
    language: 'system',
    theme: 'system',
    downloadDir: 'D:\\Dl',
    askEveryTime: false,
    folderRules: [],
    speedWindow: null,
    startWindow: null,
    maxConcurrent: 3,
    speedLimitKbps: 0,
    autoResumeOnStart: false,
    preferMp4Max1080: false,
    defaultQuality: { kind: 'best' },
    subtitleLangs: [],
    serverPort: 38917,
    ...over,
  };
}

/** Folder spellings older jobs and settings can hold, shared by the start and IPC specs. */
export const unfixedFolders = [
  ['drive-rooted', '\\Downloads'],
  ['shareless UNC', '\\\\files'],
  ['rewritten part', 'D:\\bad\u0085\\Media'],
  ['extra UNC separator', '///server/share'],
  ['invalid UNC share', '\\\\server\\..'],
  ['device prefix', '\\\\.\\share'],
  ['NUL in a cancelled part', 'D:\\a\0\\..\\Media'],
  ['over the Windows path length', 'D:\\' + 'x'.repeat(32_765)],
  ['aria2 substitution', 'D:\\Media\\${HOME}'],
] as const;
