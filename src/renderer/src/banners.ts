import type { AppStatus, Snapshot } from '../../shared/types';
import { S } from './strings';

/** The FetchlyApi method a banner's button calls. */
export type BannerAction = 'retryEngines' | 'confirmStraysGone';

/** A persistent banner: it shows while its cause lasts and has no close button. */
export interface Banner {
  id: 'engine' | 'server' | 'save' | 'cutOff';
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
 * (port busy or error), save error, cut-off downloads. Each is state, not an event: it goes
 * away only when its cause does. The server banner has no BannerAction; a port-busy banner
 * names what its button opens in `opens`.
 */
export function banners(status: AppStatus, snapshot: Snapshot): Banner[] {
  const out: Banner[] = [];
  if (status.engine.state === 'error') out.push({ id: 'engine', text: status.engine.message, action: 'retryEngines', tone: 'bad', opens: null });
  if (status.server.state === 'portBusy') out.push({ id: 'server', text: S.portBusyBanner(status.server.port), action: null, tone: 'warn', opens: 'settingsBrowser' });
  if (status.server.state === 'error') out.push({ id: 'server', text: status.server.message, action: null, tone: 'warn', opens: null });
  if (status.saveError !== null) out.push({ id: 'save', text: status.saveError, action: null, tone: 'bad', opens: null });
  if (snapshot.jobs.some((j) => j.interrupted)) out.push({ id: 'cutOff', text: S.cutOffBanner, action: 'confirmStraysGone', tone: 'warn', opens: null });
  return out;
}
