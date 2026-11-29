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
 * Y5 excludes, and a repeat with a valid recent-set hit while no store write for its tab is pending, cause no store
 * access and no map entry. The hit is looked up before the response headers are read.
 */
import { reduceReferer } from '../../../src/shared/protocol';
import { classify, isActiveLifecycle, isConsideredRequest, isDocumentId, isExcludedPath, isFresh, type ResponseDetails } from './candidateModel';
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
  /**
   * Store writes handed over and not yet completed: per tab (apply, remove) and for every tab (sweep, clear). While one
   * is pending for a tab, a recent-set hit for that tab is not used: the observation goes to the store, so it is applied
   * after the pending write, in listener order (review-1 #1).
   */
  const pendingTabs = new Map<number, number>();
  let pendingAll = 0;

  const keyOf = (tabId: number, documentId: string, url: string): string => JSON.stringify([tabId, documentId, url]);
  const writePending = (tabId: number): boolean => pendingAll > 0 || pendingTabs.has(tabId);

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

  /** Hands one store write over: it counts as pending for `tabId` (null: every tab) until it completes, then settles. */
  function write(tabId: number | null, op: Promise<StoreEffect>, key: string | null): void {
    if (tabId === null) pendingAll += 1;
    else pendingTabs.set(tabId, (pendingTabs.get(tabId) ?? 0) + 1);
    const done = (): void => {
      if (tabId === null) {
        pendingAll -= 1;
        return;
      }
      const left = (pendingTabs.get(tabId) ?? 1) - 1;
      if (left > 0) pendingTabs.set(tabId, left);
      else pendingTabs.delete(tabId);
    };
    const onEffect = settled(key);
    void op.then(
      (effect) => {
        done();
        onEffect(effect);
      },
      done,
    );
  }

  /** Y29: the first statement of every listener; when due, one sweep starts and the recent set is emptied. */
  function sweepIfDue(now: number): void {
    if (lastSweep !== null && now - lastSweep < SWEEP_MS && now >= lastSweep) return;
    lastSweep = now;
    recent.clear();
    write(null, store.sweep(now), null);
  }

  /** Y15 (a), (b): a navigation request at onSendHeaders, any method. */
  function navigation(d: RequestEventDetails, type: 'main_frame' | 'sub_frame', now: number): void {
    if (!isTabId(d.tabId) || !isFrameId(d.frameId) || !isActiveLifecycle(d.documentLifecycle)) return;
    recent.clear();
    const event = d.documentLifecycle === undefined ? { type, frameId: d.frameId } : { type, frameId: d.frameId, documentLifecycle: d.documentLifecycle };
    write(d.tabId, store.apply(d.tabId, event, now), null);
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
    // Y6, Y10: the recent set is looked up by (tab, document, URL) before the response headers are read or the response
    // is classified (review-1 #17). The key is the one a stored observation of this event gets: classify keeps the URL
    // and the document id as given.
    const { tabId, documentId, url } = d;
    if (!isTabId(tabId) || !isDocumentId(documentId) || typeof url !== 'string') return;
    const key = keyOf(tabId, documentId, url);
    const hit = recent.get(key);
    if (hit !== undefined) {
      if (isFresh(hit, now) && !writePending(tabId)) return;
      if (!isFresh(hit, now)) recent.delete(key);
    }
    const seen = typeof d.requestId === 'string' ? (referers.get(d.requestId) ?? null) : null;
    const entry = classify(d, seen);
    if (entry === null) return;
    write(tabId, store.apply(tabId, { type: 'add', entry }, now), keyOf(tabId, entry.documentId, entry.url));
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
    write(tabId, store.apply(tabId, { type: 'address', url: changeInfo.url }, now), null);
  });
  // Y14: the tab closed.
  tabs.onRemoved.addListener((tabId) => {
    sweepIfDue(deps.now());
    if (!isTabId(tabId)) return;
    recent.clear();
    write(tabId, store.remove(tabId), null);
  });
  // Y14: a browser start or an install, update or enable clears every list.
  const clearAll = (): void => {
    recent.clear();
    write(null, store.clear(), null);
  };
  runtime.onStartup.addListener(clearAll);
  runtime.onInstalled.addListener(clearAll);

  // Y29: a sweep at every worker start.
  sweepIfDue(deps.now());
}
