/**
 * A fake `chrome` for the extension specs. It models only what the lib may touch (A2 plan section 2, A3 plan 5.2):
 *
 *   chrome.runtime.id
 *   chrome.runtime.getURL(path)
 *   chrome.runtime.onMessage      addListener, removeListener, hasListener, and the helper dispatch(msg, sender)
 *   chrome.i18n.getUILanguage()
 *   chrome.tabs.sendMessage(tabId, message, { frameId })              (A3c) records every call; can be made to reject
 *   chrome.contextMenus.removeAll / create / onClicked                (A3c) records the order of calls; menu items outlive a
 *                                                                      worker restart, listeners do not
 *
 * There is **no storage** (DV1, E9): `'storage' in chrome` is false, so any code that reaches for
 * chrome.storage throws in the specs. There is no `scripting`, `webRequest`, `cookies` or `activeTab` either.
 *
 * dispatch(msg, sender) calls the listeners like the browser does: with a sendResponse callback, and a
 * listener that returns true keeps the channel open for an asynchronous reply. When no listener returns true
 * and none replied, the reply promise resolves with undefined (what the sender's callback sees when the port
 * closes). dispatch(msg, sender, { deliver: false }) models a popup that has closed: sendResponse is still
 * called (and counted) but nothing is delivered.
 *
 * A3c growth (planned): with two listeners, `returned` is true when ANY listener returned true (the browser keeps
 * the channel open then), otherwise the first value that is not undefined. With one listener nothing changed.
 * The first sendResponse call is the delivered reply; later ones are counted in `sent` but never delivered.
 *
 * A3c fix loop 1 (R3, R2): chrome.tabs.sendMessage can also ANSWER and can be HELD.
 *   tabs.answerWith   what frame 0 answers: the value the promise resolves with (undefined by default: a frame that does not reply).
 *   tabs.holdSends    while true, sendMessage returns a promise that settles only when the spec resolves or rejects the entry that the
 *                     call added to tabs.held (the call itself is recorded in tabs.sent at once, as before).
 *   tabs.rejectWith   still wins over answerWith: a rejected call never answers.
 */
import type { Trace } from '../extension/clock';

/** A valid extension id: 32 letters a to p. */
export const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';

export type FakeListener = (message: unknown, sender: unknown, sendResponse: (reply?: unknown) => void) => unknown;

export interface Dispatched {
  /** True when any listener returned true; else what the first listener that returned a value returned. */
  returned: unknown;
  /** The first reply that was delivered; undefined when the listener did not keep the channel open. */
  reply: Promise<unknown>;
  /** Every argument sendResponse was called with, delivered or not. */
  sent: unknown[];
}

export interface TabsCall {
  tabId: number;
  message: unknown;
  options: unknown;
  /** JSON.stringify of the message at the time of the call (for secrecy checks). */
  json: string;
}

export type ClickListener = (info: unknown, tab?: unknown) => unknown;

export interface FakeChrome {
  runtime: {
    id: string;
    getURL(path: string): string;
    onMessage: {
      addListener(l: FakeListener): void;
      removeListener(l: FakeListener): void;
      hasListener(l: FakeListener): boolean;
      /** The number of listeners. */
      readonly count: number;
      dispatch(message: unknown, sender: unknown, options?: { deliver?: boolean }): Dispatched;
    };
  };
  i18n: { getUILanguage(): string };
  tabs: {
    /** Resolves with undefined, or rejects with `rejectWith` when that is not undefined. Records the call at once. */
    sendMessage(tabId: number, message: unknown, options?: unknown): Promise<unknown>;
    readonly sent: TabsCall[];
    rejectWith: unknown;
    /** What frame 0 answers (the value sendMessage resolves with). undefined: no reply. Ignored while rejectWith is set. */
    answerWith: unknown;
    /** While true, sendMessage waits in `held` instead of settling by itself. */
    holdSends: boolean;
    /** The calls made while holdSends was true, in order, each with its own way to settle it. */
    readonly held: { tabId: number; message: unknown; resolve(answer?: unknown): void; reject(error: unknown): void }[];
  };
  contextMenus: {
    removeAll(callback?: () => void): Promise<void>;
    /** Returns the id like the real one; an id that exists already counts in `duplicateCreates` and adds nothing. */
    create(props: Record<string, unknown>, callback?: () => void): unknown;
    onClicked: {
      addListener(l: ClickListener): void;
      removeListener(l: ClickListener): void;
      readonly count: number;
      dispatch(info: unknown, tab?: unknown): void;
    };
    /** The items that exist now. They survive restartWorker(). */
    readonly items: Record<string, unknown>[];
    /** 'onClicked.addListener', 'removeAll' and 'create', in the order they were called. */
    readonly calls: string[];
    readonly duplicateCreates: number;
    /** While held, removeAll() returns a promise that settles only on release(). Returns release. */
    holdRemoveAll(): () => void;
    /** When not undefined, removeAll() rejects with it (and removes nothing). */
    removeAllRejectsWith: unknown;
  };
  /** The worker stopped and started again: every listener is gone, the menu items stay. */
  restartWorker(): void;
}

export function createFakeChrome(opts: { id?: string; uiLanguage?: string; trace?: Trace } = {}): FakeChrome {
  const id = opts.id ?? EXT_ID;
  let listeners: FakeListener[] = [];
  let clickListeners: ClickListener[] = [];
  const sentToTabs: TabsCall[] = [];
  const items: Record<string, unknown>[] = [];
  const menuCalls: string[] = [];
  let duplicateCreates = 0;
  let held: Promise<void> | null = null;
  const tabs = { rejectWith: undefined as unknown, answerWith: undefined as unknown, holdSends: false };
  const heldSends: { tabId: number; message: unknown; resolve(answer?: unknown): void; reject(error: unknown): void }[] = [];
  const menus = { removeAllRejectsWith: undefined as unknown };
  return {
    runtime: {
      id,
      getURL: (path: string): string => `chrome-extension://${id}/${path.replace(/^\//u, '')}`,
      onMessage: {
        addListener: (l) => {
          listeners.push(l);
        },
        removeListener: (l) => {
          const i = listeners.indexOf(l);
          if (i >= 0) listeners.splice(i, 1);
        },
        hasListener: (l) => listeners.includes(l),
        get count() {
          return listeners.length;
        },
        dispatch(message, sender, options = {}) {
          const deliver = options.deliver ?? true;
          const sent: unknown[] = [];
          let resolveReply: (v: unknown) => void = () => undefined;
          const reply = new Promise<unknown>((resolve) => {
            resolveReply = resolve;
          });
          let replied = false;
          const sendResponse = (r?: unknown): void => {
            sent.push(r);
            opts.trace?.push('reply');
            if (deliver && !replied) {
              replied = true;
              resolveReply(r);
            }
          };
          let returned: unknown;
          for (const l of [...listeners]) {
            const r = l(message, sender, sendResponse);
            if (r === true) returned = true;
            else if (returned === undefined) returned = r;
          }
          if (returned !== true && sent.length === 0) resolveReply(undefined);
          return { returned, reply, sent };
        },
      },
    },
    i18n: { getUILanguage: () => opts.uiLanguage ?? 'en-US' },
    tabs: {
      sendMessage: (tabId, message, options) => {
        let json: string;
        try {
          json = JSON.stringify(message) ?? '';
        } catch {
          json = '';
        }
        sentToTabs.push({ tabId, message, options, json });
        opts.trace?.push('tabs.sendMessage');
        if (tabs.holdSends) {
          return new Promise<unknown>((resolve, reject) => {
            heldSends.push({ tabId, message, resolve: (answer?: unknown) => resolve(answer), reject: (error: unknown) => reject(error) });
          });
        }
        return tabs.rejectWith === undefined ? Promise.resolve(tabs.answerWith) : Promise.reject(tabs.rejectWith);
      },
      sent: sentToTabs,
      get rejectWith() {
        return tabs.rejectWith;
      },
      set rejectWith(v: unknown) {
        tabs.rejectWith = v;
      },
      get answerWith() {
        return tabs.answerWith;
      },
      set answerWith(v: unknown) {
        tabs.answerWith = v;
      },
      get holdSends() {
        return tabs.holdSends;
      },
      set holdSends(v: boolean) {
        tabs.holdSends = v;
      },
      held: heldSends,
    },
    contextMenus: {
      removeAll: (callback) => {
        menuCalls.push('removeAll');
        opts.trace?.push('menus.removeAll');
        const settle = async (): Promise<void> => {
          if (held !== null) await held;
          if (menus.removeAllRejectsWith !== undefined) throw menus.removeAllRejectsWith;
          items.length = 0;
          callback?.();
        };
        return settle();
      },
      create: (props, callback) => {
        menuCalls.push('create');
        opts.trace?.push('menus.create');
        if (items.some((i) => i['id'] === props['id'])) duplicateCreates += 1;
        else items.push({ ...props });
        if (callback) queueMicrotask(callback);
        return props['id'];
      },
      onClicked: {
        addListener: (l) => {
          menuCalls.push('onClicked.addListener');
          opts.trace?.push('menus.onClicked.add');
          clickListeners.push(l);
        },
        removeListener: (l) => {
          const i = clickListeners.indexOf(l);
          if (i >= 0) clickListeners.splice(i, 1);
        },
        get count() {
          return clickListeners.length;
        },
        dispatch: (info, tab) => {
          for (const l of [...clickListeners]) l(info, tab);
        },
      },
      items,
      calls: menuCalls,
      get duplicateCreates() {
        return duplicateCreates;
      },
      holdRemoveAll: () => {
        let release: () => void = () => undefined;
        held = new Promise<void>((resolve) => {
          release = () => {
            held = null;
            resolve();
          };
        });
        return release;
      },
      get removeAllRejectsWith() {
        return menus.removeAllRejectsWith;
      },
      set removeAllRejectsWith(v: unknown) {
        menus.removeAllRejectsWith = v;
      },
    },
    restartWorker: () => {
      listeners = [];
      clickListeners = [];
    },
  };
}

/** The sender of a message from the extension's own popup. It has no `tab`. */
export function popupSender(chrome: FakeChrome): { id: string; url: string } {
  return { id: chrome.runtime.id, url: chrome.runtime.getURL('popup.html') };
}

export interface TabSenderOptions {
  tabId?: number;
  frameId?: number;
  /** The tab's url (`sender.tab.url`). */
  url?: string;
  title?: string;
  /** The url of the frame that sent it (`sender.url`); the tab's url by default. */
  frameUrl?: string;
}

/** The sender of a message from a content script: `tab` with id, url and title, and `frameId`. */
export function tabSender(chrome: FakeChrome, o: TabSenderOptions = {}): { id: string; url: string; frameId: number; tab: { id: number; url: string; title: string; index: number; active: boolean } } {
  const url = o.url ?? 'https://www.example.com/watch?v=abc';
  return {
    id: chrome.runtime.id,
    url: o.frameUrl ?? url,
    frameId: o.frameId ?? 0,
    tab: { id: o.tabId ?? 7, url, title: o.title ?? 'Example title', index: 0, active: true },
  };
}

export interface RequestDetails {
  requestId: string;
  url: string;
  method: string;
  type: string;
  tabId: number;
  frameId: number;
  documentId?: string;
  documentLifecycle?: string;
  statusCode?: number;
  requestHeaders?: { name: string; value?: string }[];
  responseHeaders?: { name: string; value?: string }[];
}

function event<Args extends unknown[]>() {
  const registrations: { listener: (...args: Args) => unknown; options: unknown[] }[] = [];
  return {
    registrations,
    addListener(listener: (...args: Args) => unknown, ...options: unknown[]) {
      registrations.push({ listener, options });
    },
    dispatch(...args: Args) {
      return registrations.map((r) => r.listener(...args));
    },
  };
}

export function candidateEvents() {
  return {
    webRequest: {
      onSendHeaders: event<[RequestDetails]>(),
      onHeadersReceived: event<[RequestDetails]>(),
      onCompleted: event<[RequestDetails]>(),
      onErrorOccurred: event<[RequestDetails]>(),
    },
    tabs: { onUpdated: event<[number, { url?: string }]>(), onRemoved: event<[number]>() },
    runtime: { onStartup: event<[]>(), onInstalled: event<[]>() },
  };
}
