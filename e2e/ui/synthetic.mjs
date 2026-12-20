/* global window */
const dir = 'C:\\Example';
const createdAt = 1700000000000;
export const group = { id: 'playlist', title: 'Example list', dir, createdAt, url: 'https://example.invalid/list' };

export function job(id, state, overrides = {}) {
  return {
    id, state, kind: 'media', title: id, groupId: null, url: 'https://example.invalid/' + id,
    quality: { kind: 'best' }, subtitleLangs: [], dir, baseName: id, index: null,
    fileName: state === 'done' ? id + '.mp4' : null, createdAt, reason: state === 'skipped' ? 'private' : null,
    bytesDone: 0, bytesTotal: null, speed: 0, eta: null, actualHeight: null, resumable: true, attempts: 0,
    interrupted: false, sourceHeight: null, referer: null, userAgent: null, oneShotLogin: false,
    ...overrides,
  };
}

export function snapshot(jobs = []) {
  return { jobs, groups: jobs.some(j => j.groupId === group.id) ? [group] : [] };
}

// Runs in a new page before the production bundle. Only synthetic values cross this boundary.
export function bridge({ language, snapshot, stacked }) {
  let settings = {
    language, theme: 'light', downloadDir: 'C:\\Example', askEveryTime: true, maxConcurrent: 2,
    speedLimitKbps: 0, autoResumeOnStart: false, preferMp4Max1080: true,
    defaultQuality: { kind: 'best' }, subtitleLangs: [], serverPort: 38917,
  };
  let changed, handoff, offer = null;
  const ok = (value = null) => ({ ok: true, value });
  const failure = code => ({ ok: false, code, error: 'Synthetic failure' });
  const rejected = () => new Error('SYNTHETIC_IPC_EXCEPTION');
  const ui = window.fixture = {
    commands: [], probes: [], pending: [], adds: [], outcome: 'ok',
    publish(next) {
      snapshot = next;
      changed(next);
    },
    offer(next) {
      offer = next;
      handoff();
    },
    settle(outcome, value) {
      const { resolve, reject } = ui.pending.shift();
      if (outcome === 'reject') reject(rejected());
      else resolve(outcome === 'fail' ? failure('invalidLink') : ok(value));
    },
  };
  const command = kind => async (...args) => {
    ui.commands.push([kind, ...args]);
    if (ui.outcome === 'reject') throw rejected();
    const code = args[1] === 'retry' ? 'toolsStarting' : args[1] === 'pause' ? 'pauseNotConfirmed' : 'cancelNotConfirmed';
    return ui.outcome === 'fail' ? failure(code) : ok();
  };
  window.fetchly = {
    snapshot: async () => snapshot,
    onChanged: cb => { changed = cb; return () => { changed = undefined; }; },
    status: async () => stacked ? {
      engine: { state: 'error', message: 'Example tool unavailable' },
      server: { state: 'portBusy', port: 38917 }, saveError: 'Example save failure',
    } : ({ engine: { state: 'ready' }, saveError: null, server: { state: 'listening', port: 38917 } }),
    onStatus: () => () => {},
    startupNotice: async () => null,
    getSettings: async () => settings,
    setSettings: async next => { settings = next; return ok(next); },
    binaries: async () => [],
    pairings: async () => ({ pairings: [], codeOpen: false, unsaved: false }),
    onHandoff: cb => { handoff = cb; return () => { handoff = undefined; }; },
    handoffTake: async () => { const next = offer; offer = null; return next; },
    handoffShown: async () => true,
    handoffClose: async () => true,
    handoffDeclined: async () => true,
    probe: url => new Promise((resolve, reject) => {
      ui.probes.push(url);
      ui.pending.push({ resolve, reject });
    }),
    add: async request => { ui.adds.push(request); return ok(); },
    job: command('job'), group: command('group'), openFile: command('openFile'), openFolder: command('openFolder'),
  };
}
