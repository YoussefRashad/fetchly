import type { AppStatus, Snapshot } from '../../shared/types';
import { saveErrorText, statusMessage } from './errors';
import { S } from './strings';

/** The FetchlyApi method a banner's button calls. */
export type BannerAction = 'retryEngines' | 'confirmStraysGone' | 'reviewRecovery';

/** A persistent banner: it shows while its cause lasts and has no close button. */
export interface Banner {
  id: 'engine' | 'server' | 'save' | 'cutOff' | 'recovery';
  text: string;
  action: BannerAction | null;
  tone: BannerTone;
  /** What the banner's extra button opens. Not a BannerAction: it is never called on window.fetchly. */
  opens: BannerOpens | null;
}

export type BannerTone = 'bad' | 'warn';
export type BannerOpens = 'settingsBrowser';

/**
 * The persistent banners for the current state, in this order: engine error, browser server
 * (port busy or error), save error, cut-off downloads, recovery. Each is state, not an event: it goes
 * away only when its cause does. The server banner has no BannerAction; a port-busy banner
 * names what its button opens in `opens`.
 * Texts are in the language in use (statusMessage, saveErrorText).
 */
export function banners(status: AppStatus, snapshot: Snapshot): Banner[] {
  const out: Banner[] = [];
  if (status.engine.state === 'error') out.push({ id: 'engine', text: statusMessage(status.engine), action: 'retryEngines', tone: 'bad', opens: null });
  if (status.server.state === 'portBusy') out.push({ id: 'server', text: S.portBusyBanner(status.server.port), action: null, tone: 'warn', opens: 'settingsBrowser' });
  if (status.server.state === 'error') out.push({ id: 'server', text: statusMessage(status.server), action: null, tone: 'warn', opens: null });
  if (status.saveError !== null) out.push({ id: 'save', text: saveErrorText(status.saveError), action: null, tone: 'bad', opens: null });
  if (snapshot.jobs.some((j) => j.interrupted)) out.push({ id: 'cutOff', text: S.cutOffBanner, action: 'confirmStraysGone', tone: 'warn', opens: null });
  if (status.recovery === 'available') out.push({ id: 'recovery', text: S.recoveryAvailable, action: 'reviewRecovery', tone: 'warn', opens: null });
  if (status.recovery === 'unavailable') out.push({ id: 'recovery', text: S.recoveryUnavailable, action: null, tone: 'warn', opens: null });
  return out;
}
