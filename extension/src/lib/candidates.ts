/**
 * The candidate collector (A4b, docs/plans/2026-11-25-phase2-a4-media-fallback.md, section 3): non-blocking webRequest
 * listeners, tabs.onUpdated and tabs.onRemoved, runtime.onStartup and runtime.onInstalled, over narrow interfaces. It
 * never changes, delays or cancels a request, and no listener returns a value. Collection runs whether or not the
 * browser is paired: nothing leaves the browser before a trusted click (A4-Q14).
 *
 * Module memory, lost when the worker stops: the Referer map (Y7, by requestId, 200 entries; it also holds the address
 * each request started from, which a redirected player still shows), the recent set (Y10,
 * 500 keys) and the time of the last sweep (Y29). The lists themselves are in candidateStore.
 *
 * Y6: the sweep-due check is the first statement of every listener but the two runtime ones. After it, a request Y1 or
 * Y5 excludes, and a repeat with a valid recent-set hit while no store write is pending (for any tab), cause no store
 * access and no map entry. Y1's and Y9's cheap checks run before the recent-set key is built (review-2 D); the hit is
 * looked up before the response headers are read.
 */
import { reduceReferer } from '../../../src/shared/protocol';
import {
  CAND_URL_MAX,
  classify,
  isActiveLifecycle,
  isConsideredRequest,
  isDocumentId,
  isExcludedPath,
  isFresh,
  type ResponseDetails,
  type SentRequest,
} from './candidateModel';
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
  store: Pick<CandidateStore, 'apply' | 'remove' | 'clear' | 'sweep' | 'connectionGeneration'>;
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
/** Y9's character rule (printable ASCII, no space), as candidateModel applies it. */
const PRINTABLE_NO_SPACE = /^[\x21-\x7E]+$/u;

/**
 * Y1 and Y9's cheap checks, before any key is built or header read (review-2 D): a considered type, GET, a tab, an active
 * document with a valid id, status 200 or 206, and a URL within the length cap and the character rule. `classify` still
 * runs every rule; this only rejects early.
 */
function cheaplyEligible(d: RequestEventDetails): boolean {
  if (!isConsideredRequest(d) || (d.statusCode !== 200 && d.statusCode !== 206)) return false;
  const url: unknown = d.url;
  return typeof url === 'string' && url.length <= CAND_URL_MAX && PRINTABLE_NO_SPACE.test(url);
}

/** A request's address as first sent, when it is within the length cap and the character rule; else null. */
const firstUrlOf = (url: unknown): string | null => (typeof url === 'string' && url.length <= CAND_URL_MAX && PRINTABLE_NO_SPACE.test(url) ? url : null);

/** Y7: the browser's Referer, reduced; null when it sent none or it cannot be reduced. */
function refererOf(headers: RequestEventDetails['requestHeaders']): string | null {
  if (!Array.isArray(headers)) return null;
  for (const h of headers) {
    if (typeof h?.name === 'string' && h.name.toLowerCase() === 'referer') return reduceReferer(h.value);
  }
  return null;
}

interface Flight {
  tabId: number;
  frameId: number;
  documentId: string;
  sent: SentRequest | null;
  page?: { samePage: boolean };
}

export function registerCandidates(deps: CandidateDeps): void {
  const { webRequest, tabs, runtime, store } = deps;
  /** Y7: requestId -> the reduced Referer of its last hop and the address of its first; oldest first. */
  const referers = new Map<string, Flight>();
  function flightFor(d: RequestEventDetails): Flight | undefined {
    const f = typeof d.requestId === 'string' ? referers.get(d.requestId) : undefined;
    return f && f.tabId === d.tabId && f.frameId === d.frameId && f.documentId === d.documentId ? f : undefined;
  }
  function retire(tabId?: number, frameId?: number): void {
    for (const f of referers.values()) {
      if ((tabId === undefined || tabId === f.tabId) && (frameId === undefined || frameId === f.frameId)) f.sent = null;
    }
  }
  /** Y10: key (tab, document, URL, first address when redirected) -> the stored entry's firstSeen; oldest first. A cache only. */
  const recent = new Map<string, number>();
  /** Y29: when the last sweep started; null until the first. */
  let lastSweep: number | null = null;
  /**
   * Store writes handed over and not yet completed, for any tab. While one is pending, no recent-set hit is used: the
   * observation goes to the store, so it is applied after the pending write, in listener order (review-1 #1). Any tab:
   * an add for another tab can evict this tab's record (Y11, review-2 A).
   */
  let pending = 0;
  /** The store's connection generation the recent set was filled under (review-2 B). */
  let generation = store.connectionGeneration;

  const keyOf = (tabId: number, documentId: string, url: string, firstUrl: string | null): string =>
    JSON.stringify([tabId, documentId, url, firstUrl]);

  /**
   * Y10: what a completed transaction tells the recent set. A write handed over under an older connection generation
   * than the current one is not cached: the data behind that connection may be gone (review-2 B).
   */
  function settled(key: string | null, handedOver: number): (effect: StoreEffect) => void {
    return (effect) => {
      if (effect.invalidate) recent.clear();
      if (key !== null && effect.recent !== null && store.connectionGeneration === handedOver) {
        recent.delete(key);
        recent.set(key, effect.recent);
        for (const old of recent.keys()) {
          if (recent.size <= RECENT_MAX) break;
          recent.delete(old);
        }
      }
    };
  }

  /** Hands one store write over: it counts as pending until it completes, then settles. */
  function write(op: Promise<StoreEffect>, key: string | null): void {
    pending += 1;
    const done = (): void => {
      pending -= 1;
    };
    const onEffect = settled(key, store.connectionGeneration);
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
    write(store.sweep(now), null);
  }

  /** Y15 (a), (b): a navigation request at onSendHeaders, any method. */
  function navigation(d: RequestEventDetails, type: 'main_frame' | 'sub_frame', now: number): void {
    if (!isTabId(d.tabId) || !isFrameId(d.frameId) || !isActiveLifecycle(d.documentLifecycle)) return;
    retire(d.tabId, type === 'sub_frame' ? d.frameId : undefined);
    recent.clear();
    const event = d.documentLifecycle === undefined ? { type, frameId: d.frameId } : { type, frameId: d.frameId, documentLifecycle: d.documentLifecycle };
    write(store.apply(d.tabId, event, now), null);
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
    if (!isConsideredRequest(d) || !isDocumentId(d.documentId) || typeof d.requestId !== 'string' || isExcludedPath(d.url)) return;
    // A redirect sends the same request again: the first hop's address is kept, the Referer is the last hop's. Only a
    // media element shows its first address, so a script's polling with changing addresses adds no writes.
    const flight = flightFor(d);
    const earlier = flight?.sent;
    // A retired request id stays in the bounded map until completion. A later hop cannot become a new first address.
    if (earlier === null) return;
    const firstUrl = d.type !== 'media' ? null : earlier === undefined ? firstUrlOf(d.url) : (earlier.firstUrl ?? null);
    const sent = { referer: refererOf(d.requestHeaders), firstUrl };
    if (flight) flight.sent = sent;
    referers.delete(d.requestId);
    referers.set(d.requestId, flight ?? { tabId: d.tabId, frameId: d.frameId, documentId: d.documentId, sent });
    for (const old of referers.keys()) {
      if (referers.size <= REFERER_MAP_MAX) break;
      referers.delete(old);
    }
  }

  function onHeadersReceived(d: RequestEventDetails): undefined {
    const now = deps.now();
    sweepIfDue(now);
    if (!isObject(d)) return;
    // Y1, Y9: the cheap rejections come before any key is built or header read (review-2 D).
    if (!cheaplyEligible(d)) return;
    const { tabId, documentId, url } = d;
    if (!isTabId(tabId) || !isDocumentId(documentId)) return;
    // Y5, Y6: a segment, subtitle or key path is rejected before any key is built or header read (review-3 #1).
    if (isExcludedPath(url)) return;
    // Review-2 B: the connection was lost or replaced since the recent set was filled; its entries may be gone.
    if (store.connectionGeneration !== generation) {
      generation = store.connectionGeneration;
      recent.clear();
    }
    // Y6, Y10: the recent set is looked up by (tab, document, URL, first address) before the response headers are read or the response
    // is classified (review-1 #17). The key is the one a stored observation of this event gets: classify keeps the URL
    // and the document id as given.
    const flight = flightFor(d);
    if (flight?.sent === null) return;
    // A successful media response has ended this redirect chain. Keep its page check for the queued
    // write only, so the next observation cannot borrow an earlier request's first address.
    if (flight) referers.delete(d.requestId);
    const seen = flight?.sent ?? null;
    const firstUrl = seen?.firstUrl ?? null;
    const key = keyOf(tabId, documentId, url, firstUrl === url ? null : firstUrl);
    const hit = recent.get(key);
    if (hit !== undefined) {
      if (isFresh(hit, now) && pending === 0) return;
      if (!isFresh(hit, now)) recent.delete(key);
    }
    const entry = classify(d, seen);
    if (entry === null) return;
    write(store.apply(tabId, { type: 'add', entry }, now, flight?.page), key);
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
    // Only the store knows the previous page key after a worker restart. Mark requests synchronously,
    // then let ordered transactions release them on a confirmed same-page update (including a hash).
    // Each response captures the check in force at dispatch, so later updates cannot block an earlier write.
    const affected = [...referers.values()].filter(f => f.tabId === tabId && f.sent !== null).map(f => {
      const previous = f.page;
      const page = { samePage: false };
      f.page = page;
      return { f, previous, page };
    });
    const update = store.apply(tabId, { type: 'address', url: changeInfo.url }, now);
    const settle = (effect?: StoreEffect) => {
      for (const { f, previous, page } of affected) {
        if (effect?.samePage && previous?.samePage !== false) page.samePage = true;
        else f.sent = null;
      }
    };
    void update.then(settle, () => settle());
    write(update, null);
  });
  // Y14: the tab closed.
  tabs.onRemoved.addListener((tabId) => {
    sweepIfDue(deps.now());
    if (!isTabId(tabId)) return;
    retire(tabId);
    recent.clear();
    write(store.remove(tabId), null);
  });
  // Y14: a browser start or an install, update or enable clears every list.
  const clearAll = (): void => {
    retire();
    recent.clear();
    write(store.clear(), null);
  };
  runtime.onStartup.addListener(clearAll);
  runtime.onInstalled.addListener(clearAll);

  // Y29: a sweep at every worker start.
  sweepIfDue(deps.now());
}
