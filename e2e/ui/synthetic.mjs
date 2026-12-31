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
export function bridge({ language, snapshot, stacked, startup, preferences, schedule }) {
  let settings = {
    language, theme: 'light', downloadDir: 'C:\\Example', askEveryTime: false, maxConcurrent: 2,
    speedLimitKbps: 0, autoResumeOnStart: false, preferMp4Max1080: true,
    folderRules: [], speedWindow: null, startWindow: null,
    defaultQuality: { kind: 'best' }, subtitleLangs: [], serverPort: 38917, ...preferences,
  };
  let changed, handoff, offer = null;
  const statusListeners = new Set();
  const ok = (value = null) => ({ ok: true, value });
  const failure = code => ({ ok: false, code, error: 'Synthetic failure' });
  const rejected = () => new Error('SYNTHETIC_IPC_EXCEPTION');
  let dockChanged, dock = { mode: 'full', revision: 0 };
  const ui = window.fixture = {
    commands: [], probes: [], pending: [], adds: [], outcome: 'ok',
    reads: [], speeds: [], dockRequests: [],
    forceMode(mode) {
      dock = { mode, revision: dock.revision + 1 };
      dockChanged(dock);
    },
    publishStatus(nextSchedule, engine) {
      if (nextSchedule) schedule = nextSchedule;
      for (const cb of statusListeners) cb(engine ? { ...status(), engine } : status());
    },
    publishRecovery(recovery) {
      for (const cb of statusListeners) cb({ ...status(), recovery });
    },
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
    if (kind === 'retryFailed' && ui.outcome === 'holdRetry') {
      return new Promise((resolve, reject) => ui.pending.push({ resolve, reject }));
    }
    if (ui.outcome === 'reject') throw rejected();
    const code = args[1] === 'retry' ? 'toolsStarting' : args[1] === 'pause' ? 'pauseNotConfirmed' : 'cancelNotConfirmed';
    return ui.outcome === 'fail' ? failure(code) : ok();
  };
  let installed = startup !== 'afterInstall';
  const status = () => stacked ? {
    engine: { state: 'error', message: 'Example tool unavailable' },
    server: { state: 'portBusy', port: 38917 }, saveError: 'Example save failure',
  } : { schedule, engine: { state: installed ? 'ready' : 'notInstalled' }, saveError: null, server: { state: 'listening', port: 38917 } };
  const read = (name, value) => async () => {
    const attempt = 1 + ui.reads.filter(read => read === name).length;
    ui.reads.push(name);
    if (attempt === 1 && startup === name) throw rejected();
    if (attempt === 2 && startup === 'afterInstall' && (name === 'status' || name === 'snapshot')) throw rejected();
    return value();
  };
  window.fetchly = {
    getDock: async () => ok(dock),
    onDock: cb => { dockChanged = cb; return () => { dockChanged = undefined; }; },
    setDock: async (mode, revision) => {
      ui.dockRequests.push([mode, revision]);
      if (dock.revision !== revision || ui.refuseDock) return failure('badRequest');
      ui.forceMode(mode);
      return ok(dock);
    },
    setDockSpeed: async speedLimitKbps => {
      ui.speeds.push(speedLimitKbps);
      if (ui.holdSpeed) await new Promise(resolve => { ui.releaseSpeed = resolve; });
      settings = { ...settings, speedLimitKbps };
      if (ui.loseSpeedReply) throw rejected();
      return ok(settings);
    },
    snapshot: read('snapshot', () => installed ? snapshot : { jobs: [], groups: [] }),
    onChanged: cb => { changed = cb; return () => { changed = undefined; }; },
    status: read('status', status),
    onStatus: cb => { statusListeners.add(cb); return () => statusListeners.delete(cb); },
    startupNotice: read('startupNotice', () => startup ? 'Synthetic startup warning' : null),
    getSettings: read('getSettings', () => settings),
    previewTheme: async () => ok(),
    onInstallProgress: cb => { ui.installProgress = cb; return () => { ui.installProgress = undefined; }; },
    installBinaries: async () => {
      if (ui.holdInstall) await new Promise(resolve => { ui.releaseInstall = resolve; });
      installed = true;
      return command('installBinaries')();
    },
    retryEngines: command('retryEngines'),
    confirmStraysGone: command('confirmStraysGone'),
    setSettings: async next => { settings = next; return ok(next); },
    binaries: async () => [],
    pairings: async () => ({ pairings: [], codeOpen: false, unsaved: false }),
    onHandoff: cb => { handoff = cb; return () => { handoff = undefined; }; },
    handoffTake: async () => { const next = offer; offer = null; return next; },
    handoffShown: async () => true,
    handoffClose: async () => true,
    handoffDeclined: async () => true,
    previewProbe: async () => null,
    cancelProbe: async () => ok(),
    probe: url => new Promise((resolve, reject) => {
      ui.probes.push(url);
      ui.pending.push({ resolve, reject });
    }),
    previewFolder: async ({ probe }) => ok({
      dir: settings.downloadDir, ruleIndex: null, matched: null, child: probe.kind === 'playlist' ? probe.title : null,
    }),
    add: async request => {
      ui.adds.push(request);
      if (ui.addFailure === 'reject') throw rejected();
      if (ui.addFailure === 'unexpected') {
        ui.publish({ ...snapshot, jobs: [...snapshot.jobs, { ...snapshot.jobs[0], url: request.url, id: 'accepted' }] });
        return { ok: false, code: 'unexpected', error: 'SYNTHETIC_IPC_EXCEPTION', detail: 'PRIVATE_DETAIL' };
      }
      if (ui.holdAdd) await new Promise(resolve => { ui.releaseAdd = resolve; });
      return ok();
    },
    job: command('job'), group: command('group'), openFile: command('openFile'), openFolder: command('openFolder'),
    retryFailed: command('retryFailed'), reviewRecovery: command('reviewRecovery'),
  };
}

/** An entry in the menu of the only playlist on screen. Opens the menu when it is closed. */
export async function groupAction(page, verb) {
  const more = page.locator('.group-head [data-action=more]');
  if (await more.getAttribute('aria-expanded') !== 'true') await more.press('Enter');
  return page.locator('.group [data-menu-action="' + verb + '"]');
}

/** Runs a tool or a setting from the field, by its name. */
export async function command(page, id, text = id) {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(text);
  await page.locator('.omnibox-results [data-command="' + id + '"]').click();
}

/** Whether Motion or Sound is on, read where the person sees it: in Settings. */
export async function switchedOn(page, id) {
  await page.locator('.rail-settings').click();
  const control = page.locator(id === 'motion' ? '.drawer [data-control=motion]' : '.drawer [data-studio-sound]');
  const on = await control.getAttribute(id === 'motion' ? 'aria-checked' : 'aria-pressed') === 'true';
  await page.keyboard.press('Escape');
  await page.locator('.drawer').waitFor({ state: 'detached' });
  return on;
}
