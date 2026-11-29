/**
 * The candidate collector (A4b, docs/plans/2026-11-25-phase2-a4-media-fallback.md, section 3): non-blocking webRequest
 * listeners, tabs.onUpdated and tabs.onRemoved, runtime.onStartup and runtime.onInstalled, over narrow interfaces. It
 * never changes, delays or cancels a request, and no listener returns a value. Collection runs whether or not the
 * browser is paired: nothing leaves the browser before a trusted click (A4-Q14).
 *
 * Module memory, lost when the worker stops: the Referer map (Y7, by requestId, 200 entries), the recent set (Y10,
 * 500 keys) and the time of the last sweep (Y29). The lists themselves are in candidateStore.
 *
 * Y6: the sweep-due check is the first statement of every listener but the two runtime ones. After it, a request Y1 or
 * Y5 excludes, and a repeat with a valid recent-set hit, cause no store access and no map entry.
 */
import { reduceReferer } from '../../../src/shared/protocol';
import { classify, isActiveLifecycle, isConsideredRequest, isExcludedPath, isFresh, type ResponseDetails } from './candidateModel';
import type { CandidateStore, StoreEffect } from './candidateStore';

/** What the listeners read of a webRequest event. */
export interface RequestEventDetails extends ResponseDetails {
  requestId: string;
  requestHeaders?: { name: string; value?: string }[];
}

/** Section 3.1: the request types the listeners filter on. */
type FilteredType = 'media' | 'xmlhttprequest' | 'other' | 'main_frame' | 'sub_frame';
interface RequestFilter {
  urls: string[];
  types: FilteredType[];
}

/**
 * One webRequest event: only its addListener, with the extra-info names it is given (none: X is never). The callback
 * returns undefined: the listeners are non-blocking and never answer a request.
 */
export interface WebRequestEvent<X extends string = never> {
  addListener(callback: (details: RequestEventDetails) => undefined, filter: RequestFilter, extraInfoSpec?: X[]): void;
}

export interface CandidateDeps {
  webRequest: {
    onSendHeaders: WebRequestEvent<'requestHeaders' | 'extraHeaders'>;
    onHeadersReceived: WebRequestEvent<'responseHeaders'>;
    onCompleted: WebRequestEvent;
    onErrorOccurred: WebRequestEvent;
  };
  tabs: {
    onUpdated: { addListener(callback: (tabId: number, changeInfo: { url?: string }) => void): void };
    onRemoved: { addListener(callback: (tabId: number) => void): void };
  };
  runtime: { onStartup: { addListener(callback: () => void): void }; onInstalled: { addListener(callback: () => void): void } };
  store: Pick<CandidateStore, 'apply' | 'remove' | 'clear' | 'sweep'>;
  /** Wall-clock milliseconds (the age rules count in wall time). */
  now(): number;
}

/** Section 3.1: the one filter of every webRequest listener. */
const FILTER: RequestFilter = { urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'other', 'main_frame', 'sub_frame'] };
/** Y7: the most Referer entries kept. */
const REFERER_MAP_MAX = 200;
/** Y10: the most recent-set keys kept. */
const RECENT_MAX = 500;
/** Y29: a sweep is due this long after the last one started (ms). */
const SWEEP_MS = 300_000;

const isTabId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isFrameId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Y7: the browser's Referer, reduced; null when it sent none or it cannot be reduced. */
function refererOf(headers: RequestEventDetails['requestHeaders']): string | null {
  if (!Array.isArray(headers)) return null;
  for (const h of headers) {
    if (typeof h?.name === 'string' && h.name.toLowerCase() === 'referer') return reduceReferer(h.value);
  }
  return null;
}

export function registerCandidates(deps: CandidateDeps): void {
  const { webRequest, tabs, runtime, store } = deps;
  /** Y7: requestId -> the reduced Referer of its last hop; oldest first. */
  const referers = new Map<string, { referer: string | null }>();
  /** Y10: key (tab, document, URL) -> the stored entry's firstSeen; oldest first. A cache only. */
  const recent = new Map<string, number>();
  /** Y29: when the last sweep started; null until the first. */
  let lastSweep: number | null = null;

  const keyOf = (tabId: number, documentId: string, url: string): string => JSON.stringify([tabId, documentId, url]);

  /** Y10: what a completed transaction tells the recent set. */
  function settled(key: string | null): (effect: StoreEffect) => void {
    return (effect) => {
      if (effect.invalidate) recent.clear();
      if (key !== null && effect.recent !== null) {
        recent.delete(key);
        recent.set(key, effect.recent);
        for (const old of recent.keys()) {
          if (recent.size <= RECENT_MAX) break;
          recent.delete(old);
        }
      }
    };
  }
  const ignore = (): void => undefined;

  /** Y29: the first statement of every listener; when due, one sweep starts and the recent set is emptied. */
  function sweepIfDue(now: number): void {
    if (lastSweep !== null && now - lastSweep < SWEEP_MS && now >= lastSweep) return;
    lastSweep = now;
    recent.clear();
    void store.sweep(now).then(settled(null), ignore);
  }

  /** Y15 (a), (b): a navigation request at onSendHeaders, any method. */
  function navigation(d: RequestEventDetails, type: 'main_frame' | 'sub_frame', now: number): void {
    if (!isTabId(d.tabId) || !isFrameId(d.frameId) || !isActiveLifecycle(d.documentLifecycle)) return;
    recent.clear();
    const event = d.documentLifecycle === undefined ? { type, frameId: d.frameId } : { type, frameId: d.frameId, documentLifecycle: d.documentLifecycle };
    void store.apply(d.tabId, event, now).then(settled(null), ignore);
  }

  function onSendHeaders(d: RequestEventDetails): undefined {
    const now = deps.now();
    sweepIfDue(now);
    if (!isObject(d)) return;
    if (d.type === 'main_frame' || d.type === 'sub_frame') {
      navigation(d, d.type, now);
      return;
    }
    // Y6, Y7: only a considered request whose path Y5 does not exclude gets a map entry.
    if (!isConsideredRequest(d) || typeof d.requestId !== 'string' || isExcludedPath(d.url)) return;
    referers.delete(d.requestId);
    referers.set(d.requestId, { referer: refererOf(d.requestHeaders) });
    for (const old of referers.keys()) {
      if (referers.size <= REFERER_MAP_MAX) break;
      referers.delete(old);
    }
  }

  function onHeadersReceived(d: RequestEventDetails): undefined {
    const now = deps.now();
    sweepIfDue(now);
    if (!isObject(d)) return;
    const seen = typeof d.requestId === 'string' ? (referers.get(d.requestId) ?? null) : null;
    const entry = classify(d, seen);
    if (entry === null) return;
    const key = keyOf(d.tabId, entry.documentId, entry.url);
    const hit = recent.get(key);
    if (hit !== undefined) {
      if (isFresh(hit, now)) return;
      recent.delete(key);
    }
    void store.apply(d.tabId, { type: 'add', entry }, now).then(settled(key), ignore);
  }

  /** Y7: the request is over; its Referer is forgotten. */
  function onFinished(d: RequestEventDetails): undefined {
    sweepIfDue(deps.now());
    if (isObject(d) && typeof d.requestId === 'string') referers.delete(d.requestId);
  }

  webRequest.onSendHeaders.addListener(onSendHeaders, FILTER, ['requestHeaders', 'extraHeaders']);
  webRequest.onHeadersReceived.addListener(onHeadersReceived, FILTER, ['responseHeaders']);
  webRequest.onCompleted.addListener(onFinished, FILTER);
  webRequest.onErrorOccurred.addListener(onFinished, FILTER);

  // Y15 (c): the tab's address changed (navigation, pushState, replaceState, hash).
  tabs.onUpdated.addListener((tabId, changeInfo) => {
    const now = deps.now();
    sweepIfDue(now);
    if (!isTabId(tabId) || !isObject(changeInfo) || typeof changeInfo.url !== 'string') return;
    recent.clear();
    void store.apply(tabId, { type: 'address', url: changeInfo.url }, now).then(settled(null), ignore);
  });
  // Y14: the tab closed.
  tabs.onRemoved.addListener((tabId) => {
    sweepIfDue(deps.now());
    if (!isTabId(tabId)) return;
    recent.clear();
    void store.remove(tabId).then(settled(null), ignore);
  });
  // Y14: a browser start or an install, update or enable clears every list.
  const clearAll = (): void => {
    recent.clear();
    void store.clear().then(settled(null), ignore);
  };
  runtime.onStartup.addListener(clearAll);
  runtime.onInstalled.addListener(clearAll);

  // Y29: a sweep at every worker start.
  sweepIfDue(deps.now());
}
