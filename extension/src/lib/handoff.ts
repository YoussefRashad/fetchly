/**
 * The worker's hand-off handlers (plan 5.2: the message table, X11, X12, X20; section 7; the A3b/A3c boundary of 4.6).
 *
 * - fetchly:handoff {} from any frame's content script: the hand-off is built from sender.tab.url and sender.tab.title
 *   (the message carries no URL), sent with client.call, and the answer goes to frame 0 of the tab as a track or a toast.
 *   Its candidates are the selection read for the clicking frame (A4b, 3.4): sender.frameId, sender.documentId and
 *   sender.tab.url. A missing or malformed documentId, or a failed read, gives [] and never refuses the message (DR12).
 *   A local too_large_local answer to a non-empty selection sends the hand-off once more with [] (Y12).
 * - fetchly:preview { videoId } from a top-level YouTube page in the full build. The worker constructs
 *   the watch address and skips page metadata, stream discovery and cookies.
 * - fetchly:media selects a single browser-observed video in the sending document in Full.
 *   The selector from the DOM is never used directly as a download address.
 * - The menu item fetchly-send: the same, built from the click's link, source and frame fields, plus the browser's
 *   cookies for that link (A5 C5); a local too_large_local answer then sends it once more without them (C7).
 * - fetchly:poll { requestId } from frame 0: one client.call per poll, answered with pending, done or stop; a poll that
 *   only the X20 throttle refuses gets { state: 'wait' } at once, and no call (AM1).
 *
 * An accepted fetchly:handoff is answered once, after frame 0 has answered its track or toast: { shown: true } when
 * frame 0 said exactly that, else nothing (also for a hand-off the X12 throttle dropped). The clicking frame's button
 * comes back at once on { shown: true } (X10, R3).
 * A refused message gets no reply and causes no work. The one exception is a fetchly:poll refused only by X20, which
 * gets { state: 'wait' } and causes no work (AM1-2: the sender rules, the key set and the request id are checked
 * first; a message they refuse never gets a wait). No reply and no tab message holds anything but a request id,
 * an outcome, a message from the app and a toast key: the client keeps every credential to itself.
 * The X12 and X20 throttles live in this closure and reset when the worker restarts (A3-Q21).
 * This module reads the client result by its shape and imports nothing from ./client (E8d).
 */
import { restrictedHost } from './edition';
import { excludedMediaPath, OUTCOMES, REQUEST_ID_RE, type Candidate, type Handoff, type WireCookie } from '../../../src/shared/protocol';
import type { CAND_URL_MAX, Click } from './candidateModel';
import { clickReply, isPreviewId, isPreviewPage, type ToastKey } from './contentModel';
import { buildHandoff, toWireCookies, type HandoffSource, type MenuInfo } from './handoffInput';
import { pick } from './strings';

type MenuContext = 'link' | 'video' | 'audio';
type Listener = (message: unknown, sender: unknown, sendResponse: (reply?: unknown) => void) => boolean;

export interface HandoffDeps {
  runtime: { id: string; onMessage: { addListener(l: Listener): void } };
  contextMenus: {
    removeAll(): Promise<void>;
    create(props: { id: string; title: string; contexts: [MenuContext, ...MenuContext[]]; documentUrlPatterns: string[] }): unknown;
    onClicked: { addListener(l: (info: unknown, tab?: unknown) => void): void };
  };
  tabs: {
    sendMessage(tabId: number, message: unknown, options: { frameId: number; documentId?: string }): Promise<unknown>;
    onUpdated?: { addListener(callback: (tabId: number, change: { status?: string; url?: string }) => void): void };
    onRemoved?: { addListener(callback: (tabId: number) => void): void };
  };
  i18n: { getUILanguage(): string };
  /** Structural: the client's `call`, whose result is read by its shape. */
  client: { call(path: string, body: object): Promise<unknown> };
  nav: { userAgent: string };
  /** Monotonic milliseconds (the throttles). */
  now(): number;
  /** A4b: the tab's candidates for the clicking frame, in selection order (Y16); read for the button only. */
  selectCandidates(tabId: number, click: Click): Promise<Candidate[]>;
  /** A5 C5: the browser's cookie reader; asked once per menu hand-off, with the built link only. */
  storeEdition?: boolean;
  cookies: null | { getAll(details: { url: string }): Promise<unknown> };
}

const MENU_ID = 'fetchly-send';
const HANDOFF_PATH = '/v1/handoff';
const RESULT_PATH = '/v1/handoff/result';
/** X12: one hand-off per tab per this many milliseconds. */
const HANDOFF_GAP_MS = 3000;
/** X20: one poll call per tab per this many milliseconds. */
const POLL_GAP_MS = 1000;

type TabMessage = { type: 'fetchly:track'; requestId: string } | { type: 'fetchly:toast'; toast: ToastKey };
type PollReply = { state: 'pending' } | { state: 'done'; outcome: string; message: string } | { state: 'stop'; toast: ToastKey } | { state: 'wait' };
type Incoming = { kind: 'preview'; videoId: string } | { kind: 'handoff' } | { kind: 'poll'; requestId: string }
  | { kind: 'media'; mediaUrl: string };
interface FromTab {
  tabId: number;
  frameId: number;
  url: string;
  title: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactKeys = (v: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const toast = (key: ToastKey): TabMessage => ({ type: 'fetchly:toast', toast: key });

// Keep the worker aligned with the cache limit without loading candidate code in Store.
const MEDIA_SELECTOR_MAX: typeof CAND_URL_MAX = 4096;

// Direct player choices require a DNS name. Keep local names and IP literals out of
// this path even if a page made the browser request one of them as a video.
function eligibleMedia(value: string): boolean {
  if (!isWebUrl(value)) return false;
  const url = new URL(value);
  const host = url.hostname.replace(/\.+$/u, '');
  return !excludedMediaPath(url.pathname) && !url.username && !url.password && host.includes('.') && !host.includes('..') &&
    !host.startsWith('.') && !host.startsWith('[') && !/\.\d+$/u.test(host) &&
    !/(?:^|\.)(?:localhost|local|internal|home\.arpa)$/u.test(host);
}

/** The message table: exact own keys. */
function parseIncoming(m: unknown): Incoming | null {
  if (!isRecord(m)) return null;
  if (hasExactKeys(m, ['type']) && m['type'] === 'fetchly:handoff') return { kind: 'handoff' };
  if (hasExactKeys(m, ['type', 'mediaUrl']) && m['type'] === 'fetchly:media' &&
      typeof m['mediaUrl'] === 'string' && m['mediaUrl'].length <= 8192 &&
      (m['mediaUrl'] === '' || isWebUrl(m['mediaUrl']))) return { kind: 'media', mediaUrl: m['mediaUrl'] };
  if (hasExactKeys(m, ['type', 'videoId']) && m['type'] === 'fetchly:preview' && isPreviewId(m['videoId'])) {
    return { kind: 'preview', videoId: m['videoId'] };
  }
  if (hasExactKeys(m, ['type', 'requestId']) && m['type'] === 'fetchly:poll') {
    const requestId = m['requestId'];
    if (typeof requestId === 'string' && REQUEST_ID_RE.test(requestId)) return { kind: 'poll', requestId };
  }
  return null;
}

function isWebUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const { protocol } = new URL(v);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** N9: this extension's content script in an http(s) tab, with integer tab and frame ids. */
function senderTab(sender: unknown, runtimeId: string): FromTab | null {
  if (!isRecord(sender) || sender['id'] !== runtimeId) return null;
  const tab = sender['tab'];
  const frameId = sender['frameId'];
  if (!isRecord(tab) || !Number.isInteger(tab['id']) || !Number.isInteger(frameId) || !isWebUrl(tab['url'])) return null;
  return { tabId: tab['id'] as number, frameId: frameId as number, url: tab['url'], title: tab['title'] };
}

/** Y12: the client refused locally, before sending, because the body was over its limit. */
const isTooLargeLocal = (result: unknown): boolean => isRecord(result) && result['ok'] === false && result['kind'] === 'too_large_local';

/** The menu click's fields, strings only. */
function menuInfoOf(info: Record<string, unknown>): MenuInfo {
  const str = (k: string): string | undefined => (typeof info[k] === 'string' ? info[k] : undefined);
  return { linkUrl: str('linkUrl'), srcUrl: str('srcUrl'), frameUrl: str('frameUrl'), pageUrl: str('pageUrl') };
}

/** Section 7: the toast of a result that is not ok. Anything not listed is mismatch (N9). */
function toastOf(r: Record<string, unknown>): ToastKey {
  switch (r['kind']) {
    case 'not_paired':
    case 'unpaired':
      return 'pairFirst';
    case 'storage_blocked':
      return 'storageBlocked';
    case 'app_not_running':
      return 'appNotRunning';
    case 'wrong_program':
      return 'wrongProgram';
    case 'stale_proof':
      return 'tryAgain';
    case 'too_large_local':
      return 'badLink';
    case 'wrong_shape':
      return 'mismatch';
    case 'refused':
      return refusedToast(r['status'], r['token']);
    default:
      return 'mismatch';
  }
}

/** Section 7, a refused answer: told apart by status and token together, never by the status alone. */
function refusedToast(status: unknown, token: unknown): ToastKey {
  if (typeof status !== 'number' || !Number.isInteger(status)) return 'mismatch';
  if ((status === 401 && token === 'bad_token') || (status === 403 && token === 'bad_origin')) return 'pairFirst';
  if (status === 429 && token === 'busy') return 'busy';
  if (status === 429 && token === 'rate_limited') return 'rateLimited';
  if (status === 503 && token === 'not_ready') return 'notReady';
  if (status === 404 && token === 'unknown_request') return 'requestLost';
  // Another 5xx, or a 200 that is not JSON.
  if ((status >= 500 && status <= 599) || status === 200) return 'appError';
  return 'mismatch';
}

/** 4.6: a 200 with exactly { requestId } starts tracking; any other answer is a toast. */
function handoffMessage(result: unknown): TabMessage {
  if (!isRecord(result)) return toast('mismatch');
  if (result['ok'] !== true) return toast(toastOf(result));
  const value = result['value'];
  if (isRecord(value) && hasExactKeys(value, ['requestId'])) {
    const requestId = value['requestId'];
    if (typeof requestId === 'string' && REQUEST_ID_RE.test(requestId)) return { type: 'fetchly:track', requestId };
  }
  return toast('mismatch');
}

/** 4.6: pending, or done with one of the eight outcomes and a string message; any other answer is stop with a toast. */
function pollReply(result: unknown): PollReply {
  if (!isRecord(result)) return { state: 'stop', toast: 'mismatch' };
  if (result['ok'] !== true) return { state: 'stop', toast: toastOf(result) };
  const value = result['value'];
  if (isRecord(value) && hasExactKeys(value, ['state']) && value['state'] === 'pending') return { state: 'pending' };
  if (isRecord(value) && hasExactKeys(value, ['state', 'outcome', 'message']) && value['state'] === 'done') {
    const { outcome, message } = value;
    if (typeof outcome === 'string' && (OUTCOMES as readonly string[]).includes(outcome) && typeof message === 'string') return { state: 'done', outcome, message };
  }
  return { state: 'stop', toast: 'mismatch' };
}

/** NB-e: the sizes of the two throttle maps now (a probe for the specs; the service worker ignores it). */
export interface HandoffProbe {
  sizes(): { handoffs: number; polls: number };
}

/** One accepted click. `turn` is the X12 time a media click may still give back: null once it calls the app. */
interface Delivery {
  tabId: number;
  turn: number | null;
}

export function registerHandoff(deps: HandoffDeps): HandoffProbe {
  const { runtime, contextMenus, tabs, i18n, client, nav } = deps;
  /** X12: the time of the last accepted hand-off, per tab. */
  const lastHandoff = new Map<number, number>();
  /** X20: per tab, the start of the last accepted poll and whether its call is still running. */
  const polls = new Map<number, { last: number; inFlight: boolean }>();

  // Menu clicks and iframe senders have no top-frame document ID. Invalidate only pending deliveries: a hand-off
  // already on its way to the app goes on and keeps its tab's turn.
  const pending = new Set<Delivery>();
  function leave(tabId: number): void {
    for (const item of pending) {
      if (item.tabId !== tabId) continue;
      pending.delete(item);
      giveBack(item);
    }
  }
  /** X12: a media click that has made no call returns its tab's turn, once, and never the turn of a later click. */
  function giveBack(item: Delivery): void {
    if (item.turn !== null && lastHandoff.get(item.tabId) === item.turn) lastHandoff.delete(item.tabId);
    item.turn = null;
  }
  tabs.onUpdated?.addListener((tabId, change) => {
    if (change.status === 'loading' || typeof change.url === 'string') leave(tabId);
  });
  tabs.onRemoved?.addListener(leave);

  /**
   * To frame 0 of the tab; resolves with frame 0's answer. A rejection (no content script there, or a dead one) is
   * swallowed (G12) and resolves with undefined.
   */
  function tell(tabId: number, message: TabMessage, click: Click | null): Promise<unknown> {
    try {
      const target = click?.frameId === 0 && typeof click.documentId === 'string' && click.documentId.length > 0 && click.documentId.length <= 64
        ? { frameId: 0, documentId: click.documentId }
        : { frameId: 0 };
      return Promise.resolve(tabs.sendMessage(tabId, message, target)).catch(() => undefined);
    } catch {
      // Nothing to show the result in; the hand-off itself went on.
      return Promise.resolve(undefined);
    }
  }

  /** A4b (3.4): the button's selection; a read that throws or rejects gives [] and the hand-off still runs. */
  function selection(tabId: number, click: Click): Promise<Candidate[]> {
    try {
      return Promise.resolve(deps.selectCandidates(tabId, click)).then(
        (list) => (Array.isArray(list) ? list : []),
        () => [],
      );
    } catch {
      return Promise.resolve([]);
    }
  }

  /**
   * C5, C6: the cookies the browser holds for a menu hand-off's link, as wire cookies. A read that throws or rejects,
   * or an answer that is not a list, gives null (the hand-off goes on without cookies). Never rejects.
   */
  function menuCookies(url: string): Promise<WireCookie[] | null> {
    try {
      if (!deps.cookies) return Promise.resolve(null);
      return Promise.resolve(deps.cookies.getAll({ url })).then(toWireCookies, () => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  /**
   * X12, then (button only) the candidate read, then the call, then one message to frame 0. Resolves with frame 0's
   * answer to that message (R3), or with undefined for a hand-off the throttle dropped (silently: nothing is told).
   * Y12: a too_large_local answer to a non-empty selection is sent once more with []; only the last answer is told.
   * A5 (C5, C7): a menu hand-off reads its link's cookies before the call; a too_large_local answer to a hand-off with
   * cookies is sent once more with `cookies: null`, and that answer is final. A button hand-off always sends null.
   * Never rejects.
   */
  function handOff(tabId: number, source: HandoffSource, click: Click | null, preview = false): Promise<unknown> {
    const now = deps.now();
    const last = lastHandoff.get(tabId);
    if (last !== undefined && now - last < HANDOFF_GAP_MS) return Promise.resolve(undefined);
    const built = buildHandoff(source, nav.userAgent);
    if (!built.ok) return tell(tabId, toast('badLink'), click);
    if (deps.storeEdition && (restrictedHost(built.handoff.url) || (source.source === 'menu' &&
        (restrictedHost(source.info.pageUrl) || restrictedHost(source.info.frameUrl))))) {
      return tell(tabId, toast('badLink'), click);
    }
    // Playback cannot make an excluded source, blob selector or oversized URL eligible.
    if (click?.mediaUrl !== undefined && (click.mediaUrl.length > MEDIA_SELECTOR_MAX || !eligibleMedia(click.mediaUrl))) {
      return tell(tabId, toast('badLink'), click);
    }
    for (const [id, at] of lastHandoff) if (now - at >= HANDOFF_GAP_MS) lastHandoff.delete(id);
    lastHandoff.set(tabId, now);
    const delivery: Delivery = { tabId, turn: click?.mediaUrl === undefined ? null : now };
    pending.add(delivery);
    const deliver = (message: TabMessage) => pending.delete(delivery) ? tell(tabId, message, click) : undefined;
    const picked = preview || deps.storeEdition || click === null ? Promise.resolve<Candidate[]>([]) : selection(tabId, click);
    /** One call; a local too_large_local is sent once more without the candidates (Y12) or without the cookies (C7). */
    const send = (handoff: Handoff): Promise<unknown> =>
      client.call(HANDOFF_PATH, handoff).then((result) => {
        if (!isTooLargeLocal(result)) return result;
        if (handoff.candidates.length > 0) return client.call(HANDOFF_PATH, { ...handoff, candidates: [] });
        if (handoff.cookies !== null) return client.call(HANDOFF_PATH, { ...handoff, cookies: null });
        return result;
      });
    return picked
      .then((candidates) => {
        if (click?.mediaUrl !== undefined) {
          // DOM input is a selector only. Use the browser-observed record for this exact document. A redirected
          // player's record has another address: it is taken only when the selection is that one record.
          const match = candidates.find(item => item.url === click.mediaUrl) ?? (candidates.length === 1 ? candidates[0] : undefined);
          if (!pending.has(delivery) || !match || !eligibleMedia(match.url)) return { ok: false, kind: 'unmatched_media' };
          const target = buildHandoff({ source: 'button', tabUrl: match.url, tabTitle: null }, null);
          if (!target.ok) return { ok: false, kind: 'unmatched_media' };
          delivery.turn = null;
          return send(target.handoff);
        }
        const withList = candidates.length === 0 ? built : buildHandoff(source, nav.userAgent, candidates);
        const handoff = withList.ok ? withList.handoff : built.handoff;
        // C5: a menu hand-off carries the browser's cookies for its own link, read after the build and before the call.
        if (preview || deps.storeEdition) {
          return send({ ...handoff, referer: null, pageTitle: null, userAgent: null, candidates: [], cookies: null });
        }
        if (source.source !== 'menu') return send(handoff);
        return menuCookies(handoff.url).then((cookies) => send({ ...handoff, cookies }));
      })
      .then(
        (result) => {
          if (!isRecord(result) || result['kind'] !== 'unmatched_media') return deliver(handoffMessage(result));
          // No call was made, whether the record is missing or its store failed, and the toast asks for another try.
          giveBack(delivery);
          return deliver(toast('mediaUnavailable'));
        },
        // The real client never rejects; if it did, the catch-all.
        () => deliver(toast('mismatch')),
      );
  }

  /**
   * X20: refused while a call of this tab runs, or within POLL_GAP_MS of the last accepted one. NB-e: an accepted poll
   * first drops every settled entry that is POLL_GAP_MS old or older (such an entry could refuse nothing).
   */
  function acceptPoll(tabId: number): { last: number; inFlight: boolean } | null {
    const now = deps.now();
    const entry = polls.get(tabId);
    if (entry !== undefined && (entry.inFlight || now - entry.last < POLL_GAP_MS)) return null;
    for (const [id, e] of polls) if (!e.inFlight && now - e.last >= POLL_GAP_MS) polls.delete(id);
    const next = { last: now, inFlight: true };
    polls.set(tabId, next);
    return next;
  }

  // 1. The message listener. A2's registerHandlers adds its own; each refuses the other's senders.
  runtime.onMessage.addListener((message, sender, sendResponse) => {
    const incoming = parseIncoming(message);
    if (incoming === null) return false;
    const from = senderTab(sender, runtime.id);
    if (from === null) return false;
    if (incoming.kind !== 'poll') {
      const preview = incoming.kind === 'preview';
      if (preview && (deps.storeEdition || from.frameId !== 0 || !isPreviewPage(from.url) ||
          !isRecord(sender) || !isPreviewPage(sender['url']) || new URL(sender['url']).origin !== new URL(from.url).origin)) return false;
      if (deps.storeEdition && from.frameId !== 0) return false;
      // R3: answered exactly once, after frame 0 has answered: { shown: true } only when frame 0 said exactly that.
      // Nothing of frame 0's answer is forwarded.
      // A4b (DR12): sender.documentId is read here only, on the button path, as given; checked only by the selection and
      // never a reason to refuse. senderTab accepted `sender` as a record.
      const click: Click = { frameId: from.frameId, documentId: (sender as Record<string, unknown>)['documentId'], tabUrl: from.url };
      if (incoming.kind === 'media') {
        if (deps.storeEdition || typeof click.documentId !== 'string' || !click.documentId || click.documentId.length > 64 ||
            from.frameId < 0 || isPreviewPage(from.url)) return false;
        click.mediaUrl = incoming.mediaUrl;
        const frameUrl = (sender as Record<string, unknown>)['url'];
        click.httpsFrame = isWebUrl(frameUrl) && new URL(frameUrl).protocol === 'https:';
      }
      const tabUrl = preview ? 'https://www.youtube.com/watch?v=' + incoming.videoId : from.url;
      void handOff(from.tabId, { source: 'button', tabUrl, tabTitle: preview ? null : from.title }, click, preview).then((answer) => {
        try {
          if (clickReply(answer) === 'shown') sendResponse({ shown: true });
          else sendResponse();
        } catch {
          // The sending frame is gone; nothing else to do.
        }
      });
      // The reply is asynchronous: keep the channel open.
      return true;
    }
    if (from.frameId !== 0) return false;
    const entry = acceptPoll(from.tabId);
    if (entry === null) {
      // AM1-2: refused only by X20. Answered now with { state: 'wait' }: no call, and the tab's X20 entry stays as it is.
      const wait: PollReply = { state: 'wait' };
      try {
        sendResponse(wait);
      } catch {
        // The tab is gone; nothing else to do.
      }
      return false;
    }
    const answer = (reply: PollReply): void => {
      entry.inFlight = false;
      try {
        sendResponse(reply);
      } catch {
        // The tab is gone; nothing else to do.
      }
    };
    client.call(RESULT_PATH, { requestId: incoming.requestId }).then(
      (result) => answer(pollReply(result)),
      () => answer({ state: 'stop', toast: 'mismatch' }),
    );
    // The reply is asynchronous: keep the channel open.
    return true;
  });

  // 2. The menu click listener, before removeAll and before any await (X11, G2): a click that wakes a stopped worker is delivered.
  contextMenus.onClicked.addListener((info, tab) => {
    if (!isRecord(info) || info['menuItemId'] !== MENU_ID) return;
    if (!isRecord(tab) || !Number.isInteger(tab['id'])) return;
    if (deps.storeEdition && restrictedHost(tab['url'])) return;
    // The menu click has no reply channel.
    void handOff(tab['id'] as number, { source: 'menu', info: menuInfoOf(info), tabTitle: tab['title'] }, null);
  });

  // 3. The menu item, made at every worker start: removeAll, then create once it has settled.
  const create = (): void => {
    try {
      contextMenus.create({
        id: MENU_ID,
        title: pick(i18n.getUILanguage()).sendWithFetchly,
        contexts: ['link', 'video', 'audio'],
        documentUrlPatterns: ['http://*/*', 'https://*/*'],
      });
    } catch {
      // The listeners stay; the next worker start makes the item again.
    }
  };
  let removed: Promise<void>;
  try {
    removed = Promise.resolve(contextMenus.removeAll());
  } catch (error) {
    removed = Promise.reject(error);
  }
  // A failed removeAll may have left the old item: creating it again would only fail on the duplicate id.
  removed.then(create, () => undefined);

  return {
    sizes: () => ({ handoffs: lastHandoff.size, polls: polls.size }),
  };
}
