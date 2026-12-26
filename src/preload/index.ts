import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { MediaReply } from '../shared/mediaTasks';
import type { Result, AppStatus, BinName, DockState, FetchlyApi, Snapshot } from '../shared/types';

function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A));
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const call =
  (name: string) =>
  <T = never>(...args: unknown[]): Promise<T> =>
    ipcRenderer.invoke(`fetchly:${name}`, ...args) as Promise<T>;

// The window gets these functions and nothing else: no Node, no ipcRenderer.
const api: FetchlyApi = {
  async mediaTask(request) {
    const reply = await call('mediaTask')<Result<MediaReply>>(request);
    return reply.ok ? reply.value : { ok: false, code: 'invalid' };
  },
  onMediaProgress: cb => subscribe<[string, number]>('fetchly:mediaProgress', cb),
  dockPlayback: call('dockPlayback'),
  getDock: call('getDock'),
  setDock: call('setDock'),
  onDock: (cb) => subscribe<[DockState]>('fetchly:dock', cb),
  setDockSpeed: call('setDockSpeed'),
  probe: call('probe'),
  previewProbe: call('previewProbe'),
  previewFolder: call('previewFolder'),
  cancelProbe: call('cancelProbe'),
  add: call('add'),
  job: call('job'),
  group: call('group'),
  retryFailed: call('retryFailed'),
  reviewRecovery: call('reviewRecovery'),
  snapshot: call('snapshot'),
  onChanged: (cb) => subscribe<[Snapshot]>('fetchly:changed', cb),
  getSettings: call('getSettings'),
  previewTheme: call('previewTheme'),
  setSettings: call('setSettings'),
  pickFolder: call('pickFolder'),
  openFile: call('openFile'),
  openFolder: call('openFolder'),
  binaries: call('binaries'),
  installBinaries: call('installBinaries'),
  onInstallProgress: (cb) => subscribe<[BinName, number]>('fetchly:installProgress', cb),
  updateYtDlp: call('updateYtDlp'),
  checkUpdates: call('checkUpdates'),
  downloadPortable: call('downloadPortable'),
  updateComponents: call('updateComponents'),
  startupNotice: call('startupNotice'),
  status: call('status'),
  onStatus: (cb) => subscribe<[AppStatus]>('fetchly:status', cb),
  retryEngines: call('retryEngines'),
  confirmStraysGone: call('confirmStraysGone'),
  pairingStart: call('pairingStart'),
  pairingCancel: call('pairingCancel'),
  pairings: call('pairings'),
  unpair: call('unpair'),
  // The event carries no payload: the window takes the hand-off with handoffTake.
  onHandoff: (cb) => subscribe<[]>('fetchly:handoff', () => cb()),
  handoffTake: call('handoffTake'),
  handoffShown: call('handoffShown'),
  handoffDeclined: call('handoffDeclined'),
  handoffClose: call('handoffClose'),
};

contextBridge.exposeInMainWorld('fetchly', api);
