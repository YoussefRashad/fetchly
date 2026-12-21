/**
 * The service worker: wiring only. The real chrome, fetch, crypto, indexedDB, clocks and timers go into the
 * lib (E1). The handlers are registered at the top level, in the first turn of the event loop (MV3): A2's popup
 * handlers, then A3's hand-off handlers and menu item (X11: a menu click that wakes a stopped worker is delivered),
 * then A4b's candidate collector (a webRequest event that wakes a stopped worker is delivered). Collection does not
 * depend on the pairing; the button reads the clicked document's candidates from the same candidate store.
 */
import { STORE_EDITION } from './lib/edition';
import { LARGE_BODY_LIMIT } from '../../src/shared/protocol';
import { registerCandidates } from './lib/candidates';
import { createCandidateStore } from './lib/candidateStore';
import { createClient } from './lib/client';
import { registerHandoff } from './lib/handoff';
import { registerHandlers } from './lib/messages';
import { createStore } from './lib/store';

const setTimer = (fn: () => void, ms: number): unknown => setTimeout(fn, ms);
const clearTimer = (handle: unknown): void => {
  if (typeof handle === 'number') clearTimeout(handle);
};

const store = createStore({ idb: indexedDB, setTimer, clearTimer });
const candidateStore = STORE_EDITION ? null : createCandidateStore({ idb: indexedDB, setTimer, clearTimer });

const client = createClient({
  fetch: (url, init) => fetch(url, init),
  subtle: crypto.subtle,
  getRandomValues: (array) => crypto.getRandomValues(array),
  // E7: a monotonic clock and the wall clock.
  now: () => performance.now(),
  wallNow: () => Date.now(),
  setTimer,
  clearTimer,
  store,
  // E8g: a hand-off may carry up to LARGE_BODY_LIMIT bytes (A4's candidates, A5's cookies).
  limits: { '/v1/handoff': LARGE_BODY_LIMIT },
});

registerHandlers({ runtime: chrome.runtime, client, store, nav: navigator });

registerHandoff({
  runtime: chrome.runtime,
  contextMenus: chrome.contextMenus,
  tabs: chrome.tabs,
  i18n: chrome.i18n,
  client,
  nav: navigator,
  now: () => performance.now(),
  // The age rules count in wall time (section 8).
  selectCandidates: (tabId, click) => candidateStore === null ? Promise.resolve([]) : candidateStore.read(tabId, click, Date.now()),
  storeEdition: STORE_EDITION,
  // A5: read once per menu hand-off, for the clicked link only; nothing else reads cookies.
  cookies: STORE_EDITION ? null : chrome.cookies,
});

if (!STORE_EDITION && candidateStore !== null) registerCandidates({
  webRequest: chrome.webRequest,
  tabs: chrome.tabs,
  runtime: chrome.runtime,
  store: candidateStore,
  now: () => Date.now(),
});
