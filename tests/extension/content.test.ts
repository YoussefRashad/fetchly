/**
 * A3c fix loop 3: extension/src/content.ts RUN, as a module, in a fake page (tests/extension/fakeDom.ts). New spec file. build.test.ts pins the
 * SOURCE forms of the same rules (the exact accepted forms are in its header); this file pins the BEHAVIOUR, which no source check can: an inverted
 * condition, a cache that is checked but never dropped, a host that is "mounted again" onto the old root.
 *
 * TEST CONTRACT for content.ts (nothing new is exported; the specs import it by path, so its top level runs against the fake globals: document,
 * window, chrome, CSSStyleSheet, ResizeObserver, MutationObserver, getComputedStyle, requestAnimationFrame, setTimeout, performance, Date). The fake
 * models only what the file touches today (see the header of fakeDom.ts for the list). An element API outside it raises a TypeError here, which
 * is a message to the implementer: use `isConnected` (the fake also has `document.contains(node)` and `node.getRootNode()`), not something exotic.
 *
 * G2 (BLOCKING). A page can replace its documentElement during a same-document update. The content script lives on; the hosts it mounted are no
 * longer connected to the document.
 *   - Toast. Before a cached toast host is reused it is checked to be connected to the CURRENT document. A detached one is dropped and the toast is
 *     mounted again, under the current documentElement, with a fresh closed root and a fresh sheet; the text of the message in hand is shown THERE,
 *     and the worker's message is answered { shown: true } only then. A connected cached host is reused as it is (no second host is made).
 *   - When mounting again fails (the sheet cannot be made, or the document has no root element at the moment), renderToast gives 'failed': the
 *     message gets NO answer (the clicking frame's own 5 s timer releases its button), and nothing is shown anywhere, not on the old host either.
 *   - Button. The same on its next placement: a detached cached button host is dropped and a new one is mounted under the current documentElement,
 *     shown and placed; a click on it sends fetchly:handoff. When the new mount fails, no button is shown. A connected one is reused.
 *   - startTracking(requestId) answers 'tracking' only when the poll loop is running after pollLoop.start(...), whatever the working toast did.
 *     An immediate poll send can throw (any synchronous error from runtime.sendMessage is a teardown, X22) and tear the run down inside start(): the
 *     message is then not answered. When the working toast failed but the loop runs, the track IS answered { shown: true } (the loop runs).
 * G1 (BLOCKING), wiring. content.ts passes `monoNow: performance.now()` to createPollLoop and keeps `wallNow: Date.now()`. A step of the wall clock
 * (Date.now), forward or backward, never moves the replacement's first poll away from monotonic settle + 2 000 ms (build.test.ts pins the source form),
 * and a forward Date.now step of 120 000 ms still ends a run at its next gap tick with stillWorking (N16: the wall clock keeps that one job).
 *
 * A3c fix loop 4 (H2 to H5; the CHANGED and NEW contracts of this file). The five blockers of the fresh review (run 4), minus H1, which is NOT pinned
 * here (see the end of this comment). New describes: H2, H3, H4, H5 (at the end of the file). No existing case of this file is superseded: the helpers
 * `toasts` and `buttons` now also require `live` (a connected host whose closed root still holds something), which every host used to be.
 *
 * H2 (BLOCKING). A host that content.ts drops is DEAD. Wherever a cached host (the toast's or the button's) is dropped, that is on a remount (the cache is
 *   found unfit, see H3), and in teardown (also for a host that is detached at that moment), content.ts first:
 *     - removes every listener it attached to the host, to its closed root and to every element inside it (the button's click listener, the toast's close
 *       listener; any other one it adds);
 *     - empties the closed root it holds (`root.replaceChildren()`, a loop of `removeChild`, or `root.textContent = ''`; NOT innerHTML, X21 forbids it);
 *     - removes the host from wherever it is now (`host.remove()`: the old root it was left in, another document, another element).
 *   So a page that kept the old root, or the old host, and puts it back (as the documentElement, or under the current one) restores NOTHING live: the old
 *   button sends nothing, the old toast's close control does not close the current toast, and the page holds at most one live host of each kind (a live
 *   host = connected, with something in its root). After teardown nothing is live either, however the page puts the old host or root back.
 * H3 (BLOCKING). A cached host is reused ONLY when all three hold: `host.isConnected`; `host.ownerDocument === document`; and its parent is the element it
 *   was mounted under. WHICH PARENT: `document.documentElement` at the moment of the mount, recorded in the cache entry as `parent` (the Mounted record
 *   gets a `parent`; the entries `toastUi` and `button` carry it). A host the page moved into another document (it stays connected there), under another
 *   element of this document, or into another element's shadow tree fails one of the three; so does a host that moved into another document TOGETHER
 *   with the root element it was mounted under (its parent is unchanged: only the document check sees it), and one the page moved into the root element
 *   that REPLACED the one it was mounted under (it is connected and in this document, but the recorded parent is the old root). Each is DISCARDED as in H2
 *   (wherever it is) and the toast or the button is mounted again under the current documentElement; the toast message is answered { shown: true } only
 *   for THAT host, or not at all when the new mount fails. A host that the page only re-appended under the same parent is reused as it is (nothing is
 *   discarded).
 * H4 (BLOCKING). A missing `document.documentElement` fails ONE attempt: the next render or placement tries again, and a toast or a button shows once the
 *   root is back. No other failure of mount() is remembered either (an element that cannot hold a shadow root, no style interface, a throw anywhere). Only
 *   a failure that will not change for this document is: the constructed sheet failing to build (replaceSync) or to be adopted (X21). After one, no
 *   further attempt is made for that surface in this document (`new CSSStyleSheet()` is not called again, even when the sheet could be made now). The
 *   flags are per surface: `toastFailed` and `buttonFailed`, or their replacements.
 * H5 (BLOCKING). The manifest matches standalone SVG documents, where createElement('div') makes no HTML element (no style, no attachShadow).
 *   - mount() makes the host with `document.createElementNS('http://www.w3.org/1999/xhtml', 'div')` in every document.
 *     The toast's inner elements, including the close button, also need the XHTML namespace.
 *   - The WHOLE of mount(): host creation, every setHostStyle, attachShadow, the sheet, adoption and the append, sits inside ONE failure boundary: a throw at
 *     any step leaves no host in the document (not even a bare one) and gives null, so nothing is shown; the failure is not remembered unless it is the sheet's.
 *   - startTracking starts the poll loop whatever the working toast did, including when rendering it throws, and answers by the running check (G2).
 *   - A toast-only message whose render throws, at the mount or after it, gives 'failed': no answer, nothing shown, nothing thrown out of the listener. A
 *     final toast rendered by the poll loop (done, stop) never throws into the loop either, so the loop's bookkeeping always completes: a later track
 *     polls again after its 2 000 ms.
 *   Not pinned: whether the browser draws an HTML element under a standalone SVG document's root (a manual row).
 * H1 [RESOLVED by AM1, below] was NOT pinned in loop 4. A new document's content loop does not know the worker's X20 entry for its tab; no way to carry it fit the frozen message
 *   table (a refused poll was "no reply", `track` has exactly one key). The owner decided on 2026-11-25: option (a), a wait reply.
 *
 * A3c amendment 1, AM1 (docs/plans/2026-11-25-phase2-a3-amendment-1.md). The worker answers a poll that its X20 throttle refuses with { state: 'wait' }, which a fresh document's loop gets
 *   after a navigation. contentModel.test.ts pins the loop's rules for it (not a failure, no reset, the next poll 2 000 ms later, the 120 000 ms bound) and handoff.test.ts pins the worker and the
 *   two-loop scenario. THIS file pins what frame 0 shows, in one new describe at the end of the G1 wiring block, "AM1: a track, several wait replies, then done": the working toast stays up
 *   (the same host, still displayed, past the 8 s a final toast lives), nothing else is shown until the done reply, the loop polls again 2 000 ms after each wait, and the acknowledgement
 *   of the track (one { shown: true }, given when the loop started) is unchanged: no later reply is added to it. No existing case of this file is superseded.
 *
 * The fake page grew for this (tests/extension/fakeDom.ts): SVG documents, createElementNS, per-document faults, a second document, adoption on move.
 *
 * Every test builds a fresh page and loads a fresh copy of content.ts (vi.resetModules); every global is unstubbed afterwards.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EN } from '../../extension/src/lib/strings';
import { flush } from './clock';
import { connectedHosts, descendants, installPage, listenersAmong, snapshotOf, type FakeDocument, type FakeElement } from './fakeDom';
import { RID, RID_B } from './fixtures';

const CONTENT = '../../extension/src/content';
type Page = ReturnType<typeof installPage>;
type Booted = Page & { video: FakeElement | null };

/**
 * A page with the fakes installed, and a fresh content.ts run against it. `video` puts a qualifying video in the page first; `svg` makes the document a
 * standalone SVG document (H5).
 */
async function boot(options: { video?: boolean; top?: boolean; svg?: boolean } = {}): Promise<Booted> {
  const page = installPage({ top: options.top, svg: options.svg });
  const video = options.video === true ? page.addVideo() : null;
  vi.resetModules();
  // The path is a variable on purpose: content.ts needs the DOM types, which the node program of tsc does not have.
  await import(/* @vite-ignore */ CONTENT);
  return { ...page, video };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const toast = (key: string): unknown => ({ type: 'fetchly:toast', toast: key });
const track = (requestId: string): unknown => ({ type: 'fetchly:track', requestId });
const poll = (requestId: string): unknown => ({ type: 'fetchly:poll', requestId });
const SHOWN = [{ shown: true }];

/** The toast hosts that are connected to the document, live (their root holds something) and displayed. */
const toasts = (page: Page) => connectedHosts(page.doc).filter((h) => h.live && h.kind === 'toast' && h.display === 'block');
/** The button hosts that are connected to the document, live and displayed. */
const buttons = (page: Page) => connectedHosts(page.doc).filter((h) => h.live && h.kind === 'button' && h.display === 'block');
/** H2: every host of the document that is connected and live, of any kind and display. */
const live = (doc: FakeDocument) => connectedHosts(doc).filter((h) => h.live);
/** H5: every element of the document that is not the page's own (its root and its videos): what Fetchly left in the page, in any shape. */
const leftovers = (doc: FakeDocument): string[] => descendants(doc).filter((el) => el.tagName !== 'video' && el !== doc.documentElement).map((el) => el.tagName);
/** Runs `fn`, which must not throw, and gives what it returned. */
function quiet<T>(fn: () => T): T {
  let out: T | undefined;
  expect(() => {
    out = fn();
  }).not.toThrow();
  return out as T;
}

// ---------------------------------------------------------------------------------------------
describe('content.ts in a fake page: the harness itself (so that the specs below cannot pass vacuously)', () => {
  it('loads content.ts, and registers the worker listener and the pagehide listener in the top frame only', async () => {
    const top = await boot();
    expect(top.chrome.listeners).toHaveLength(1);
    expect(top.win.listenerCount('pagehide')).toBe(1);
    vi.unstubAllGlobals();
    const frame = await boot({ top: false });
    expect(frame.chrome.listeners).toHaveLength(0);
    expect(frame.win.listenerCount('pagehide')).toBe(1);
  });

  it('shows a toast: one connected host in a closed root, with the title of the message, answered { shown: true }', async () => {
    const page = await boot();
    const answer = page.chrome.deliver(toast('busy'));
    expect(answer.replies).toEqual(SHOWN);
    const hosts = toasts(page);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.title).toBe(EN.busy);
    expect(hosts[0]?.host.parent).toBe(page.doc.documentElement);
  });

  it('explains how to reconnect when the desktop app is closed and clears that hint on the next toast', async () => {
    const page = await boot();
    page.chrome.deliver(toast('appNotRunning'));
    expect(toasts(page)[0]?.detail).toBe(EN.appNotRunningHint);
    page.chrome.deliver(toast('busy'));
    expect(toasts(page)[0]?.detail).toBe('');
  });

  it('the fake knows what connected means: a host under a replaced documentElement is not connected, and neither is what is inside its root', async () => {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    const host = toasts(page)[0]?.host as FakeElement;
    expect(host.isConnected).toBe(true);
    expect(host.shadow?.isConnected).toBe(true);
    page.doc.replaceDocumentElement();
    expect(host.isConnected).toBe(false);
    expect(host.shadow?.isConnected).toBe(false);
    expect(connectedHosts(page.doc)).toEqual([]);
  });

  it('a refused message is not answered and shows nothing: a sender with a tab, and a message that is not a worker message', async () => {
    const page = await boot();
    expect(page.chrome.deliver(toast('busy'), { id: 'x'.repeat(32) }).replies).toEqual([]);
    expect(page.chrome.deliver(toast('busy'), { id: page.chrome.chrome.runtime.id, tab: { id: 1 } }).replies).toEqual([]);
    expect(page.chrome.deliver({ type: 'fetchly:toast', toast: 'nonsense' }).replies).toEqual([]);
    expect(toasts(page)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('G2: the toast host after the page replaced its documentElement (renderToast, ensureToast)', () => {
  it('control: with no replacement, a second toast reuses the one connected host (no second host is made) and is answered', async () => {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    const first = toasts(page)[0]?.host;
    const answer = page.chrome.deliver(toast('tryAgain'));
    expect(answer.replies).toEqual(SHOWN);
    const hosts = connectedHosts(page.doc);
    expect(hosts, 'a connected host was dropped and mounted again').toHaveLength(1);
    expect(hosts[0]?.host).toBe(first);
    expect(hosts[0]?.title).toBe(EN.tryAgain);
  });

  it('the finding: after the page replaced its documentElement the next toast is shown by a NEW host in the current document, and only then answered { shown: true }', async () => {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    const old = toasts(page)[0]?.host as FakeElement;
    page.doc.replaceDocumentElement();
    expect(old.isConnected).toBe(false);
    const answer = page.chrome.deliver(toast('tryAgain'));
    const hosts = toasts(page);
    expect(hosts, 'answered { shown: true } with no toast on screen (the cached host is detached)').toHaveLength(1);
    expect(hosts[0]?.title).toBe(EN.tryAgain);
    expect(hosts[0]?.host).not.toBe(old);
    expect(hosts[0]?.host.parent).toBe(page.doc.documentElement);
    expect(answer.replies).toEqual(SHOWN);
  });

  it('the page replaces its documentElement again and again: every toast is shown by a connected host, one host at a time', async () => {
    const page = await boot();
    for (const key of ['busy', 'tryAgain', 'rateLimited', 'notReady']) {
      page.chrome.deliver(toast('busy'));
      page.doc.replaceDocumentElement();
      const answer = page.chrome.deliver(toast(key));
      const hosts = toasts(page);
      expect(answer.replies, key).toEqual(SHOWN);
      expect(hosts, key).toHaveLength(1);
      expect(hosts[0]?.title, key).toBe(EN[key as keyof typeof EN]);
    }
  });

  it('a track after the replacement: the working toast is shown by a new connected host, the poll goes out, and the track is answered', async () => {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    page.doc.replaceDocumentElement();
    const answer = page.chrome.deliver(track(RID));
    expect(answer.replies).toEqual(SHOWN);
    expect(toasts(page).map((h) => h.title)).toEqual([EN.working]);
    expect(page.chrome.messages()).toEqual([poll(RID)]);
  });

  it.each([
    ['the sheet cannot be made', (page: Page): void => void (page.sheets.fail = true)],
    ['the document has no root element', (page: Page): void => page.doc.removeDocumentElement()],
  ] as [string, (page: Page) => void][])('mounting again fails (%s): the message is NOT answered, and nothing is shown, not on the old host either', async (_n, breakIt) => {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    const old = toasts(page)[0]?.host as FakeElement;
    page.doc.replaceDocumentElement();
    breakIt(page);
    const answer = page.chrome.deliver(toast('tryAgain'));
    expect(answer.replies, 'a toast that could not be shown was answered { shown: true }').toEqual([]);
    expect(toasts(page)).toEqual([]);
    expect(connectedHosts(page.doc)).toEqual([]);
    // The old host is detached; whatever happened to it, it shows the text of the message in hand to nobody.
    expect(old.isConnected).toBe(false);
  });

  it('a track after the replacement, with mounting failing, still starts the poll loop and is answered: the loop runs (the working toast is not what is acknowledged)', async () => {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    page.doc.replaceDocumentElement();
    page.sheets.fail = true;
    const answer = page.chrome.deliver(track(RID));
    expect(page.chrome.messages(), 'the poll loop did not start').toEqual([poll(RID)]);
    expect(answer.replies).toEqual(SHOWN);
    expect(connectedHosts(page.doc)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('G2: the button host after the page replaced its documentElement (ensureButton, placeButton)', () => {
  /** Boots with a video, lets the first frame place the button, and returns the page and the button host. */
  async function placed() {
    const page = await boot({ video: true });
    page.frame();
    const hosts = buttons(page);
    expect(hosts, 'the first placement shows one button').toHaveLength(1);
    return { page, host: hosts[0]?.host as FakeElement };
  }
  const place = (page: Page): void => {
    page.win.fire('resize');
    page.frame();
  };

  it('keeps the anchor over a brief player collapse and cancels the delayed hide on recovery', async () => {
    const { page, host } = await placed();
    const v = page.video!;
    const geometry = v.rect;
    const writes = vi.spyOn(host.style, 'setProperty');
    v.rect = { ...geometry, width: 0, height: 0 };
    place(page);
    expect(host.style.getPropertyValue('display')).toBe('block');
    buttons(page)[0]?.button?.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    page.clock.advance(85);
    v.rect = geometry;
    place(page);
    page.clock.advance(350);
    page.frame();
    expect(writes).not.toHaveBeenCalled();
  });

  it('hides after sustained loss even with repeated layout events, then reuses the same host', async () => {
    const { page, host } = await placed();
    const v = page.video!;
    const geometry = v.rect;
    v.rect = { ...geometry, width: 0, height: 0 };
    place(page);
    page.clock.advance(100);
    place(page);
    expect(host.style.getPropertyValue('display')).toBe('block');
    page.clock.advance(100);
    page.frame();
    expect(host.style.getPropertyValue('display')).toBe('none');
    v.rect = geometry;
    place(page);
    expect(host.style.getPropertyValue('display')).toBe('block');
    expect(buttons(page)[0]?.host).toBe(host);
  });

  it('never delays fullscreen or scroll-away hiding during a player swap', async () => {
    const { page, host } = await placed();
    const v = page.video!;
    const geometry = v.rect;
    v.rect = { ...geometry, width: 0 };
    place(page);
    page.doc.fullscreenElement = v;
    place(page);
    expect(host.style.getPropertyValue('display')).toBe('none');
    page.doc.fullscreenElement = null;
    v.rect = geometry;
    place(page);
    v.rect = { ...geometry, top: -900 };
    place(page);
    expect(host.style.getPropertyValue('display')).toBe('none');
  });

  it.each(['/', '/results', '/feed/subscriptions', '/@channel/videos', '/playlist'])(
    'never overlays a YouTube hover card on %s, even with a player-sized preview',
    async (pathname) => {
      const page = await boot({ video: true });
      page.win.location = { hostname: 'www.youtube.com', pathname };
      page.frame();
      expect(buttons(page)).toHaveLength(0);
      expect(connectedHosts(page.doc)).toHaveLength(0);
    },
  );

  it.each(['/watch', '/shorts/example', '/embed/example', '/live/example', '/clip/example'])(
    'keeps the YouTube player on %s eligible, excluding sidebar previews',
    async (pathname) => {
      const page = await boot({ video: true });
      page.win.location = { hostname: 'm.youtube.com', pathname };
      page.frame();
      expect(buttons(page)).toHaveLength(1);
      const control = buttons(page)[0]!.button!;
      page.video!.preview = true;
      control.fire('click', true);
      expect(page.chrome.messages()).toEqual([]);
      place(page);
      expect(buttons(page)).toHaveLength(0);
    },
  );

  it('rejects stale clicks on SPA navigation and restores the player when returning from a feed', async () => {
    const page = await boot({ video: true });
    page.win.location = { hostname: 'youtube.com', pathname: '/watch' };
    page.frame();
    const control = buttons(page)[0]!.button!;
    page.win.location.pathname = '/';
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    place(page);
    expect(buttons(page)).toHaveLength(0);
    page.win.location.pathname = '/watch';
    place(page);
    expect(buttons(page)[0]?.button).toBe(control);
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
  });

  it('does not apply YouTube feed rules to unrelated hosts with similar names', async () => {
    const page = await boot({ video: true });
    page.win.location = { hostname: 'notyoutube.com', pathname: '/' };
    page.frame();
    expect(buttons(page)).toHaveLength(1);
  });

  async function previewPage(path = '/watch?v=abcde123_-Z&list=ignored', top = true) {
    const page = await boot({ video: true, top });
    Object.assign(page.win.location, { hostname: 'www.youtube.com', pathname: '/results', origin: 'https://www.youtube.com' });
    const card = page.doc.createElement('ytd-video-preview');
    card.rect = page.video!.rect;
    const link = page.doc.createElement('a');
    link.setAttribute('href', path);
    page.doc.documentElement!.appendChild(card);
    card.appendChild(link);
    link.appendChild(page.video!);
    page.frame();
    return { page, card, link };
  }

  it('keeps the mark inside the hover card and sends only its ID after trusted activation', async () => {
    const { page, card } = await previewPage();
    const ui = buttons(page)[0]!;
    expect(ui.host.parent).toBe(card);
    expect(ui.host.style.getPropertyValue('position')).toBe('absolute');
    place(page);
    expect(buttons(page)[0]?.host).toBe(ui.host);
    ui.button!.fire('click', false);
    expect(page.chrome.messages()).toEqual([]);
    ui.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:preview', videoId: 'abcde123_-Z' }]);
  });

  it('handles a delayed preview href without unrelated mutations, clicks or scroll', async () => {
    const page = installPage();
    Object.assign(page.win.location, { hostname: 'www.youtube.com', pathname: '/results', origin: 'https://www.youtube.com' });
    const card = page.doc.createElement('ytd-video-preview');
    const link = page.doc.createElement('a');
    const video = page.addVideo();
    card.rect = video.rect;
    page.doc.documentElement!.appendChild(card);
    card.appendChild(link);
    link.appendChild(video);
    let hrefChanged = () => {};
    vi.stubGlobal('MutationObserver', class {
      constructor(private readonly notify: () => void) {}
      observe(_root: unknown, opts: { subtree?: boolean; attributeFilter?: string[] }) {
        if (opts.subtree && opts.attributeFilter?.includes('href')) hrefChanged = this.notify;
      }
      disconnect() {}
    });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    expect(buttons(page)).toHaveLength(0);
    link.setAttribute('href', '/watch?v=01234567890');
    hrefChanged();
    page.clock.advance(500);
    page.frame();
    expect(buttons(page)).toHaveLength(1);
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:preview', videoId: '01234567890' }]);
  });

  it.each(['removed', 'empty', 'hidden'])('refuses a click before a new frame on a %s player', async mode => {
    const { page } = await placedButton();
    const button = buttons(page)[0]!.button!;
    if (mode === 'removed') page.video!.remove();
    else if (mode === 'empty') page.video!.rect.width = 0;
    else vi.stubGlobal('getComputedStyle', () => ({ visibility: 'hidden' }));
    button.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
  });

  it('selects the visible sidebar preview after the previous video was hidden', async () => {
    const page = installPage();
    Object.assign(page.win.location, { hostname: 'www.youtube.com', pathname: '/watch', origin: 'https://www.youtube.com' });
    const card = page.doc.createElement('ytd-video-preview');
    page.doc.documentElement!.appendChild(card);
    for (const id of ['abcde123_-Z', '01234567890']) {
      const link = page.doc.createElement('a');
      link.setAttribute('href', '/watch?v=' + id);
      const video = page.addVideo();
      card.rect = video.rect;
      if (id === 'abcde123_-Z') video.rect = { ...video.rect, width: 0, height: 0 };
      card.appendChild(link);
      link.appendChild(video);
    }
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:preview', videoId: '01234567890' }]);
  });

  it('rejects an invisible player and overlapping candidates, including DOM changes after placement', async () => {
    const { page, card } = await previewPage();
    const control = buttons(page)[0]!.button!;
    const second = page.doc.createElement('video');
    const link = page.doc.createElement('a');
    link.setAttribute('href', '/watch?v=01234567890');
    second.rect = { ...card.rect };
    link.appendChild(second);
    card.appendChild(link);
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    place(page);
    expect(buttons(page)).toHaveLength(0);
    second.rect.width = 0;
    place(page);
    expect(buttons(page)).toHaveLength(1);
    page.video!.rect = { ...card.rect, height: 0 };
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    place(page);
    expect(buttons(page)).toHaveLength(0);
  });

  it('rechecks a recycled card after a refused click even without a resize', async () => {
    const { page, link } = await previewPage();
    const control = buttons(page)[0]!.button!;
    link.setAttribute('href', '/watch?v=01234567890');
    control.fire('click', true);
    expect(page.chrome.messages()).toHaveLength(0);
    page.frame();
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:preview', videoId: '01234567890' }]);
  });

  it.each(['rtl', 'ltr'])('anchors the logo inside the visible area of a clipped %s card', async direction => {
    const { page, card } = await previewPage();
    vi.stubGlobal('getComputedStyle', () => ({ direction }));
    const rect = { left: direction === 'rtl' ? -220 : 900, top: -200, width: 640, height: 280 };
    page.video!.rect = card.rect = rect;
    place(page);
    const host = buttons(page)[0]!.host;
    const x = rect.left + Number.parseFloat(host.style.getPropertyValue('left'));
    const y = rect.top + Number.parseFloat(host.style.getPropertyValue('top'));
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + host.offsetWidth).toBeLessThanOrEqual(page.win.innerWidth);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y + host.offsetHeight).toBeLessThanOrEqual(80);
  });

  it('keeps the gate busy when YouTube swaps a preview for the main player', async () => {
    const { page, card } = await previewPage();
    const old = buttons(page)[0]!.button!;
    old.fire('click', true);
    page.doc.documentElement!.appendChild(page.video!);
    page.win.location.pathname = '/watch';
    card.remove();
    place(page);
    const fresh = buttons(page)[0]!.button!;
    expect(fresh).not.toBe(old);
    expect(fresh.disabled).toBe(true);
    expect(fresh.getAttribute('aria-busy')).toBe('true');
    expect(fresh.getAttribute('aria-label')).toBe(EN.sending);
    expect((fresh.children[1] as FakeElement).textContent).toBe(EN.compactBusy);
    old.fire('click', true);
    fresh.fire('click', true);
    expect(page.chrome.messages()).toHaveLength(1);
    page.clock.advance(5000);
    expect(fresh.disabled).toBe(false);
    expect(fresh.getAttribute('aria-busy')).toBe('false');
    expect(fresh.getAttribute('aria-label')).toBe(EN.sendWithFetchly);
    expect((fresh.children[1] as FakeElement).textContent).toBe(EN.download);
  });

  it('rejects a recycled preview, a detached card or an embedded frame', async () => {
    const { page, card, link } = await previewPage();
    const control = buttons(page)[0]!.button!;
    link.setAttribute('href', '/watch?v=01234567890');
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    place(page);
    card.remove();
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    expect(buttons((await previewPage('/watch?v=abcde123_-Z', false)).page)).toHaveLength(0);
  });

  it.each(['https://example.org/watch?v=abcde123_-Z', '/watch?v=x', '/watch?v=abcde123_-Z&v=01234567890', '/redirect?v=abcde123_-Z'])(
    'skips ambiguous or invalid previews for %s', async path => {
      expect(buttons((await previewPage(path)).page)).toHaveLength(0);
    },
  );

  it('Compact uses a local logo with a stable accessible name and an expandable label', async () => {
    const { page } = await placed();
    const button = buttons(page)[0]!.button!;
    expect(button.getAttribute('aria-label')).toBe('Download with Fetchly');
    expect((button.children[0] as FakeElement).getAttribute('aria-hidden')).toBe('true');
    expect((button.children[1] as FakeElement).textContent).toBe('Download');
    expect(button.getAttribute('data-tight')).toBe('no');
  });

  it('control: the first placement mounts one button host under the documentElement, shown and placed over the video; a later placement reuses it', async () => {
    const { page, host } = await placed();
    expect(host.parent).toBe(page.doc.documentElement);
    expect(host.style.getPropertyValue('left')).not.toBe('');
    expect(host.style.getPropertyValue('top')).not.toBe('');
    place(page);
    const hosts = connectedHosts(page.doc);
    expect(hosts, 'a connected button host was dropped and mounted again').toHaveLength(1);
    expect(hosts[0]?.host).toBe(host);
  });

  it('the finding: after the page replaced its documentElement the next placement mounts a NEW button host in the current document, shown and placed', async () => {
    const { page, host } = await placed();
    page.doc.replaceDocumentElement(page.video ? [page.video] : []);
    expect(host.isConnected).toBe(false);
    place(page);
    const hosts = buttons(page);
    expect(hosts, 'the placement went to the detached host: no button is on screen').toHaveLength(1);
    const fresh = hosts[0]?.host as FakeElement;
    expect(fresh).not.toBe(host);
    expect(fresh.parent).toBe(page.doc.documentElement);
    expect(fresh.style.getPropertyValue('left')).not.toBe('');
    expect(fresh.style.getPropertyValue('top')).not.toBe('');
  });

  it('a click on the new button sends fetchly:handoff, and the later placements reuse the new host (it is not mounted again each time)', async () => {
    const { page, host } = await placed();
    page.doc.replaceDocumentElement(page.video ? [page.video] : []);
    place(page);
    const fresh = buttons(page)[0];
    expect(fresh?.button).not.toBeNull();
    fresh?.button?.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
    place(page);
    place(page);
    const hosts = connectedHosts(page.doc);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.host).toBe(fresh?.host);
    expect(hosts[0]?.host).not.toBe(host);
  });

  it('keeps a replacement button busy until the pending hand-off is acknowledged', async () => {
    const { page, host } = await placed();
    buttons(page)[0]!.button!.fire('click', true);
    page.doc.replaceDocumentElement([page.video!]);
    place(page);
    const replacement = buttons(page)[0]!;
    expect(replacement.host).not.toBe(host);
    const control = replacement.button!;
    expect(control.disabled).toBe(true);
    expect(control.getAttribute('aria-busy')).toBe('true');
    expect(control.getAttribute('aria-label')).toBe(EN.sending);
    control.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
    page.chrome.sent[0]!.resolve({ shown: true });
    await flush();
    expect(control.disabled).toBe(false);
    expect(control.getAttribute('aria-busy')).toBe('false');
    expect(control.getAttribute('aria-label')).toBe(EN.sendWithFetchly);
  });

  it('mounting the new button fails (the sheet cannot be made): no button is shown anywhere, and nothing throws', async () => {
    const { page, host } = await placed();
    page.doc.replaceDocumentElement(page.video ? [page.video] : []);
    page.sheets.fail = true;
    expect(() => place(page)).not.toThrow();
    expect(connectedHosts(page.doc)).toEqual([]);
    expect(host.isConnected).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
describe('G2: startTracking answers only when the poll loop is running after pollLoop.start (X22: an immediate send can throw)', () => {
  it.each([
    ['an Error', new Error('boom')],
    ['the invalidated-context error', new Error('Extension context invalidated.')],
    ['a value that is not an Error', 'nope'],
  ] as [string, unknown][])('the first poll\'s send throws %s: the run is torn down inside start(), so the track is NOT answered', async (_n, thrown) => {
    const page = await boot();
    page.chrome.state.mode = 'throw';
    page.chrome.state.thrown = thrown;
    const answer = page.chrome.deliver(track(RID));
    expect(answer.replies, 'a track whose loop could not run was answered { shown: true }').toEqual([]);
    expect(page.chrome.messages()).toEqual([]);
  });

  it('the same with the working toast failing too (the sheet cannot be made): still no answer', async () => {
    const page = await boot();
    page.sheets.fail = true;
    page.chrome.state.mode = 'throw';
    page.chrome.state.thrown = new Error('boom');
    expect(page.chrome.deliver(track(RID)).replies).toEqual([]);
  });

  it('control: the loop runs and the working toast shows: answered { shown: true } once, the poll is sent, the working toast is on screen', async () => {
    const page = await boot();
    const answer = page.chrome.deliver(track(RID));
    expect(answer.replies).toEqual(SHOWN);
    expect(page.chrome.messages()).toEqual([poll(RID)]);
    expect(toasts(page).map((h) => h.title)).toEqual([EN.working]);
  });

  it('the loop runs but the working toast could not be shown (the sheet cannot be made): the track is still answered { shown: true }', async () => {
    const page = await boot();
    page.sheets.fail = true;
    const answer = page.chrome.deliver(track(RID));
    expect(answer.replies).toEqual(SHOWN);
    expect(page.chrome.messages()).toEqual([poll(RID)]);
    expect(connectedHosts(page.doc)).toEqual([]);
  });

  it('a replacement track that has to wait for E (the loop is running, nothing is sent yet) is answered { shown: true } too', async () => {
    const page = await boot();
    page.chrome.deliver(track(RID));
    page.clock.advance(50);
    page.chrome.sent[0]?.resolve({ state: 'pending' });
    await flush();
    page.clock.advance(150);
    const answer = page.chrome.deliver(track(RID_B));
    expect(answer.replies).toEqual(SHOWN);
    expect(page.chrome.messages(), 'a replacement before E sends at once').toEqual([poll(RID)]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('G1, wiring: content.ts measures the earliest send time on performance.now(), so a wall-clock step moves no poll', () => {
  it.each([3000, 60_000, -3_600_000])('the wall clock (Date.now) steps by %s ms at the replacement: the replacement\'s first poll goes out exactly at monotonic settle + 2 000 ms', async (step) => {
    const page = await boot();
    page.chrome.deliver(track(RID));
    await flush();
    expect(page.chrome.messages()).toEqual([poll(RID)]);
    page.clock.advance(50);
    page.chrome.sent[0]?.resolve({ state: 'pending' });
    await flush();
    page.clock.advance(150);
    page.clock.skew({ wall: step });
    page.chrome.deliver(track(RID_B));
    await flush();
    expect(page.chrome.messages(), 'sent at once after a wall-clock step: the worker refuses it (X20)').toEqual([poll(RID)]);
    page.clock.advance(1849);
    await flush();
    expect(page.chrome.messages(), 'a poll before monotonic settle + 2 000 ms, 1 ms early').toEqual([poll(RID)]);
    page.clock.advance(1);
    await flush();
    expect(page.chrome.messages()).toEqual([poll(RID), poll(RID_B)]);
  });

  // The other half of the wiring: wallNow stays Date.now. A forward step of 120 000 ms ends the run at its next gap tick (N16); a wallNow that read the
  // monotonic clock would never see the step.
  it('the 120 000 ms check is still the wall clock\'s (N16): a forward Date.now step of 120 000 ms ends the run at its next gap tick with stillWorking, and nothing more is sent', async () => {
    const page = await boot();
    page.chrome.deliver(track(RID));
    await flush();
    page.chrome.sent[0]?.resolve({ state: 'pending' });
    await flush();
    page.clock.skew({ wall: 120_000 });
    page.clock.advance(2000);
    await flush();
    expect(page.chrome.messages()).toEqual([poll(RID)]);
    expect(toasts(page).map((h) => h.title)).toEqual([EN.stillWorking]);
  });

  it('control: with no wall-clock step the same thing happens (the finding\'s own numbers)', async () => {
    const page = await boot();
    page.chrome.deliver(track(RID));
    await flush();
    page.clock.advance(50);
    page.chrome.sent[0]?.resolve({ state: 'pending' });
    await flush();
    page.clock.advance(150);
    page.chrome.deliver(track(RID_B));
    page.clock.advance(1849);
    await flush();
    expect(page.chrome.messages()).toEqual([poll(RID)]);
    page.clock.advance(1);
    await flush();
    expect(page.chrome.messages()).toEqual([poll(RID), poll(RID_B)]);
  });
});

// ---------------------------------------------------------------------------------------------
// A3c amendment 1 (AM1): a navigation can leave the worker's X20 entry of the tab refusing the new document's first polls. The worker answers those with { state: 'wait' }, and frame 0's loop
// polls again 2 000 ms later. The user sees nothing of it: the working toast stays up until the done reply. See the header.
describe('AM1: a track, several wait replies, then done: the working toast stays up, nothing else is shown until done, and the track acknowledgement is unchanged', () => {
  const WAIT = { state: 'wait' };
  const DONE = { state: 'done', outcome: 'opened', message: '' };
  const WAITS = 5;

  it('five wait replies (10 s, longer than a final toast lives), then done: one working toast throughout, the poll 2 000 ms after each wait, then the outcome', async () => {
    const page = await boot();
    const answer = page.chrome.deliver(track(RID));
    expect(answer.replies, 'the track acknowledgement').toEqual(SHOWN);
    await flush();
    expect(page.chrome.messages()).toEqual([poll(RID)]);
    expect(toasts(page).map((h) => h.title)).toEqual([EN.working]);
    const host = toasts(page)[0]?.host as FakeElement;

    for (let i = 0; i < WAITS; i += 1) {
      const label = `after wait ${i + 1}`;
      page.chrome.sent[i]?.resolve(WAIT);
      await flush();
      // Nothing else is shown: the one host is the working toast, the same host, still displayed (a progress toast does not hide by itself).
      expect(connectedHosts(page.doc), label).toHaveLength(1);
      expect(toasts(page).map((h) => h.title), label).toEqual([EN.working]);
      expect(toasts(page)[0]?.host, label).toBe(host);
      expect(page.chrome.messages(), `${label}: no poll yet`).toHaveLength(i + 1);
      page.clock.advance(1999);
      await flush();
      expect(page.chrome.messages(), `${label}: a poll 1 ms early`).toHaveLength(i + 1);
      page.clock.advance(1);
      await flush();
      expect(page.chrome.messages(), `${label}: the next poll`).toHaveLength(i + 2);
    }
    expect(page.chrome.messages()).toEqual(Array.from({ length: WAITS + 1 }, () => poll(RID)));
    // 10 s of waiting: more than the 8 s a final toast lives. The working toast is still up, and still the only one.
    expect(connectedHosts(page.doc)).toHaveLength(1);
    expect(toasts(page).map((h) => h.title)).toEqual([EN.working]);

    page.chrome.sent[WAITS]?.resolve(DONE);
    await flush();
    expect(connectedHosts(page.doc)).toHaveLength(1);
    expect(toasts(page).map((h) => h.title), 'the done reply shows the outcome').toEqual([EN.opened]);
    expect(toasts(page)[0]?.host).toBe(host);
    // The run is over: no more polls, and the acknowledgement of the track was never repeated or added to.
    page.clock.advance(10_000);
    await flush();
    expect(page.chrome.messages()).toHaveLength(WAITS + 1);
    expect(answer.replies).toEqual(SHOWN);
  });
});

// ---------------------------------------------------------------------------------------------
// A3c fix loop 4. Shared by the H2 to H5 describes.

/** Boots with a video, lets the first frame place the button, and gives the page, the button host and a snapshot of it. */
async function placedButton(options: { svg?: boolean } = {}) {
  const page = await boot({ video: true, svg: options.svg });
  page.frame();
  const hosts = buttons(page);
  expect(hosts, 'the first placement shows one button').toHaveLength(1);
  const host = hosts[0]?.host as FakeElement;
  return { page, host, was: snapshotOf(host) };
}

/** A resize and the animation frame it asks for: the button is placed again. */
const placeAgain = (page: Page): void => {
  page.win.fire('resize');
  page.frame();
};

describe('Move the video mark without sending a handoff', () => {
  it.each([false, true])('rejects swapped player geometry until a fresh click (repaint before release: %s)', async repaint => {
    const page = installPage();
    const first = Object.assign(page.addVideo({ left: 10, top: 90, width: 480, height: 320 }),
      { currentSrc: 'https://media.example/a.mp4' });
    const second = Object.assign(page.addVideo({ left: 530, top: 90, width: 480, height: 320 }),
      { currentSrc: 'https://media.example/b.mp4' });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    const stale = buttons(page)[0]!.button!;
    first.rect.left = 530;
    second.rect.left = 10;
    if (repaint) {
      stale.fire('pointerdown', true, point(400, 70));
      placeAgain(page);
      stale.fire('pointerup', true, point(400, 70));
    }
    stale.fire('click', true, point(400, 70));
    expect(page.chrome.messages()).toEqual([]);
    page.frame();
    const left = buttons(page).find(mark => position(mark.host)[0] === '382px')!.button!;
    left.fire('pointerdown', true, point(400, 70));
    left.fire('pointerup', true, point(400, 70));
    left.fire('click', true, point(400, 70));
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:media', mediaUrl: second.currentSrc }]);
  });

  it('rejects a stale single-player click before a sibling is scanned and rebinds the mark', async () => {
    const { page } = await placedButton();
    const first = Object.assign(page.video!, { currentSrc: 'https://media.example/a.mp4' });
    const el = buttons(page)[0]!.button!;
    Object.assign(page.addVideo({ left: 760, top: 100, width: 480, height: 320 }),
      { currentSrc: 'https://media.example/b.mp4' });
    el.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    page.clock.advance(500);
    page.frame();
    expect(buttons(page)).toHaveLength(2);
    el.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:media', mediaUrl: first.currentSrc }]);
  });

  it('does not pick a background player by DOM order even before the next scan', async () => {
    const { page } = await placedButton();
    Object.assign(page.video!, { currentSrc: 'https://media.example/a.mp4' });
    const el = buttons(page)[0]!.button!;
    const other = Object.assign(page.addVideo(), { currentSrc: 'https://media.example/b.mp4' });
    el.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    page.clock.advance(500);
    page.frame();
    expect(buttons(page)).toHaveLength(0);
    other.remove();
    placeAgain(page);
    expect(buttons(page)).toHaveLength(1);
  });

  it('refuses a fully covered player even if the foreground video is one pixel taller', async () => {
    const page = installPage();
    for (const height of [240, 241]) page.addVideo({ left: 20, top: 100, width: 480, height });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    expect(buttons(page)).toHaveLength(0);
  });

  it.each([240, 286])('does not place a mark inside its stacked neighbor at %i', async second => {
    const page = installPage();
    for (const top of [0, second]) page.addVideo({ left: 20, top, width: 480, height: 240 });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    const marks = buttons(page);
    expect(marks).toHaveLength(2);
    expect(position(marks[0]!.host)).not.toEqual(position(marks[1]!.host));
    for (const [i, mark] of marks.entries()) {
      const [x, y] = position(mark.host).map(s => Number.parseInt(s, 10));
      const other = i === 0 ? second : 0;
      expect(x! >= 500 || y! + mark.host.offsetHeight <= other || y! >= other + 240).toBe(true);
    }
  });

  it.each([true, false])('never falls back to the page for an oversized exact target (grid: %s)', async grid => {
    const page = installPage({ top: grid });
    const src = 'https://media.example/a.mp4?'.padEnd(8192, 'a');
    const first = Object.assign(page.addVideo(), { currentSrc: src });
    if (grid) page.addVideo({ left: 760, top: 100, width: 480, height: 320 });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    const initial = grid ? 2 : 1;
    expect(buttons(page)).toHaveLength(initial);
    first.currentSrc += 'a';
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    placeAgain(page);
    expect(buttons(page)).toHaveLength(initial - 1);
    first.currentSrc = src;
    placeAgain(page);
    expect(buttons(page)).toHaveLength(initial);
  });

  it.each([90, 1800])('remembers a covered or offscreen second player at y=%i before its first mark', async top => {
    const page = installPage();
    const first = page.addVideo({ left: 10, top: 90, width: 480, height: 320 });
    const other = Object.assign(page.addVideo({ left: 10, top, width: 480, height: 320 }),
      { currentSrc: 'https://media.example/b.mp4' });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    first.remove();
    other.rect.top = 90;
    placeAgain(page);
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:media', mediaUrl: other.currentSrc }]);
  });

  it('keeps drag coordinates on the same element across overlap and source changes', async () => {
    const page = installPage();
    const first = page.addVideo({ left: 10, top: 90, width: 480, height: 320 });
    const other = page.addVideo({ left: 530, top: 90, width: 480, height: 320 });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    const button = buttons(page)[0]!.button!;
    button.fire('pointerdown', true, point(400, 70));
    button.fire('pointerup', true, point(180, 230));
    page.frame();
    other.rect.left = 10;
    placeAgain(page);
    expect(buttons(page)).toHaveLength(0);
    Object.assign(first, { currentSrc: 'https://media.example/new.mp4' });
    other.rect.left = 530;
    placeAgain(page);
    expect(position(buttons(page)[0]!.host)).toEqual(['162px', '212px']);
  });

  it('binds a grid player to its first real source even if its neighbour has already gone', async () => {
    const page = installPage();
    const first = Object.assign(page.addVideo(), { currentSrc: '' });
    const other = page.addVideo({ left: 760, top: 100, width: 480, height: 320 });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    other.remove();
    placeAgain(page);
    first.currentSrc = 'https://media.example/lazy.mp4';
    placeAgain(page);
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:media', mediaUrl: first.currentSrc }]);
  });

  it.each(['', '#t=9'])('keeps an exact grid choice after a source gap or seek (%s)', async middle => {
    const page = installPage();
    const src = 'https://media.example/first.mp4';
    const first = Object.assign(page.addVideo(), { currentSrc: src + '#t=1' });
    const other = page.addVideo({ left: 760, top: 100, width: 480, height: 320 });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    other.remove();
    first.currentSrc = middle ? src + middle : '';
    placeAgain(page);
    first.currentSrc = src + '#t=9';
    placeAgain(page);
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:media', mediaUrl: src }]);
  });

  it('forgets a previous grid choice when a SPA reuses its only player for another source', async () => {
    const page = installPage();
    const first = Object.assign(page.addVideo(), { currentSrc: 'https://media.example/a.mp4' });
    const other = page.addVideo({ left: 760, top: 100, width: 480, height: 320 });
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    other.remove();
    first.currentSrc = 'blob:https://example.org/new-video';
    placeAgain(page);
    buttons(page)[0]!.button!.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
  });

  it('places independent marks above adjacent players and binds the trusted click to the right source', async () => {
    const page = installPage();
    const players = [10, 530].map((left, i) => Object.assign(
      page.addVideo({ left, top: 90, width: 480, height: 320 }),
      { currentSrc: 'https://media.example/' + i + '.mp4' },
    ));
    vi.resetModules();
    await import(/* @vite-ignore */ CONTENT);
    page.frame();
    const marks = buttons(page);
    expect(marks).toHaveLength(2);
    expect(marks.map(m => position(m.host))).toEqual([['382px', '52px'], ['902px', '52px']]);
    const left = marks[0]!.button!;
    left.fire('pointerdown', true, point(400, 70));
    left.fire('pointerup', true, point(180, 230));
    left.fire('click', true, point(180, 230));
    page.frame();
    expect(position(marks[0]!.host)).toEqual(['162px', '212px']);
    expect(position(marks[1]!.host)).toEqual(['902px', '52px']);
    const right = marks[1]!.button!;
    right.fire('click', false);
    const src = players[1]!.currentSrc;
    players[1]!.currentSrc = 'https://media.example/changed.mp4';
    right.fire('click', true);
    expect(page.chrome.messages()).toEqual([]);
    players[1]!.currentSrc = src;
    right.fire('click', true);
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:media', mediaUrl: src }]);
    players[1]!.remove();
    placeAgain(page);
    expect(buttons(page)).toHaveLength(1);
    expect(buttons(page)[0]!.host).toBe(marks[0]!.host);
    expect(right.listenerCount('click')).toBe(0);
  });
  it('keeps the default mark outside a top-aligned player and moves it back above on scroll', async () => {
    const { page, host } = await placedButton();
    page.video!.rect.top = 0;
    placeAgain(page);
    expect(position(host)).toEqual(['632px', '368px']);
    page.video!.rect.top = 110;
    placeAgain(page);
    expect(position(host)).toEqual(['632px', '72px']);
  });
  const point = (clientX: number, clientY: number, pointerId = 1) =>
    ({ clientX, clientY, pointerId, isPrimary: true, button: 0, detail: 1 });
  const position = (host: FakeElement) => ['left', 'top'].map(key => host.style.getPropertyValue(key));

  it('tracks the initial grab point, constrains the mark and suppresses the release click', async () => {
    const { page, host } = await placedButton();
    const el = buttons(page)[0]!.button!;
    expect(position(host)).toEqual(['632px', '62px']);
    el.fire('pointerdown', true, point(652, 77));
    el.fire('pointermove', true, point(440, 320));
    page.frame();
    expect(position(host)).toEqual(['420px', '305px']);
    el.fire('pointerup', true, point(-22, 900));
    el.fire('click', true, point(-22, 900));
    page.frame();
    expect(position(host)).toEqual(['108px', '422px']);
    expect(page.chrome.messages()).toEqual([]);
    page.video!.rect = { left: -50, top: 70, width: 550, height: 250 };
    placeAgain(page);
    expect(position(host)).toEqual(['8px', '282px']);
    el.fire('pointerdown', true, point(24, 294));
    el.fire('pointerup', true, point(26, 295));
    el.fire('click', true, point(26, 295));
    expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
  });

  it('ignores synthetic moves, non-primary input and other pointers. Cancellation restores the position', async () => {
    const { page, host } = await placedButton();
    const el = buttons(page)[0]!.button!;
    for (const first of [{ button: 2 }, { isPrimary: false }]) {
      el.fire('pointerdown', true, { ...point(650, 84), ...first });
      el.fire('pointermove', true, point(400, 200));
      page.frame();
      expect(position(host)).toEqual(['632px', '62px']);
    }
    el.fire('pointerdown', true, point(650, 84));
    el.fire('pointermove', false, point(300, 200));
    el.fire('pointermove', true, point(400, 200, 2));
    page.frame();
    expect(position(host)).toEqual(['632px', '62px']);
    el.fire('pointermove', true, point(300, 200));
    page.frame();
    expect(position(host)).toEqual(['282px', '178px']);
    el.fire('pointercancel', true, point(300, 200));
    page.frame();
    expect(position(host)).toEqual(['632px', '62px']);
    el.fire('click', true, { detail: 0 });
    expect(page.chrome.messages()).toHaveLength(1);
  });

  it('retains the other axis while a clipped viewport only has room for the mark', async () => {
    const { page, host } = await placedButton();
    const el = buttons(page)[0]!.button!;
    page.win.innerHeight = 142;
    placeAgain(page);
    el.fire('keydown', true, { key: 'ArrowLeft' });
    page.frame();
    page.win.innerHeight = 720;
    placeAgain(page);
    expect(position(host)).toEqual(['620px', '62px']);
    page.win.innerWidth = 214;
    placeAgain(page);
    el.fire('pointerdown', true, point(130, 74));
    el.fire('pointerup', true, point(130, 150));
    page.frame();
    page.win.innerWidth = 1280;
    placeAgain(page);
    expect(position(host)).toEqual(['620px', '138px']);
  });

  it('keeps the mark under a pointer that grabbed the expanded label', async () => {
    const { page, host } = await placedButton();
    const el = buttons(page)[0]!.button!;
    el.fire('pointerdown', true, point(575, 77));
    el.fire('pointermove', true, point(400, 200));
    el.fire('pointerup', true, point(400, 200));
    page.frame();
    expect(position(host)).toEqual(['350px', '185px']);
  });

  it('supports arrow keys, keeps the position on a rescan and resets with Home', async () => {
    const { page, host } = await placedButton();
    const el = buttons(page)[0]!.button!;
    el.fire('keydown', false, { key: 'ArrowDown' });
    el.fire('keydown', true, { key: 'ArrowDown' });
    placeAgain(page);
    expect(position(host)).toEqual(['632px', '74px']);
    el.fire('keydown', true, { key: 'Home' });
    page.frame();
    expect(position(host)).toEqual(['632px', '62px']);
    expect(page.chrome.messages()).toEqual([]);
  });
});

/** The page makes the extension context unusable: the next send throws, as in a page that stayed open across a reload (X22). */
function killContext(page: Page): void {
  page.chrome.state.mode = 'throw';
  page.chrome.state.thrown = new Error('Extension context invalidated.');
}

type Snapshot = ReturnType<typeof snapshotOf>;

/** H2: what "dead" means for a host that was dropped: no listener on it, on its root or inside, an empty root, and out of every parent. */
function expectDead(was: Snapshot, what: string): void {
  expect(listenersAmong(was.all), `${what}: a listener is still attached to the host, its closed root or an element inside it`).toBe(0);
  expect(was.root.children, `${what}: its closed root still holds its content`).toEqual([]);
  expect(was.host.parent, `${what}: the host was left in the page, where the page can find it again`).toBeNull();
}

// ---------------------------------------------------------------------------------------------
describe('H2: a host that content.ts drops is dead (no listener, an empty root, out of the page), so a page cannot make it live again', () => {
  /** The toast is up; the page keeps its root and swaps in a new one: the old toast host is detached, and still cached. */
  async function swappedToast() {
    const page = await boot();
    page.chrome.deliver(toast('busy'));
    const host = toasts(page)[0]?.host as FakeElement;
    const was = snapshotOf(host);
    const close = was.controls.find((c) => c.className === 'close') as FakeElement;
    const oldRoot = page.doc.documentElement as FakeElement;
    page.doc.replaceDocumentElement();
    return { page, host, was, close, oldRoot };
  }

  /** The button is up; the page keeps its root and swaps in a new one, taking the video along: the old button host is detached, and still cached. */
  async function swappedButton() {
    const { page, host, was } = await placedButton();
    const oldRoot = page.doc.documentElement as FakeElement;
    page.doc.replaceDocumentElement(page.video ? [page.video] : []);
    return { page, host, was, oldRoot };
  }

  describe('the toast host', () => {
    it('on a remount: the old host is dead, and the toast is shown, and answered, by the new host', async () => {
      const { page, was, close } = await swappedToast();
      expect(was.controls, 'the premise: the old toast has a close control').toContain(close);
      expect(listenersAmong(was.all), 'the premise: the old toast host has a listener before the remount').toBeGreaterThan(0);
      const answer = page.chrome.deliver(toast('tryAgain'));
      expect(answer.replies).toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.tryAgain]);
      expectDead(was, 'the old toast host');
    });

    it('the page puts the old host back under the current root: nothing of it is live, and its close control does not close the current toast', async () => {
      const { page, host, close } = await swappedToast();
      page.chrome.deliver(toast('tryAgain'));
      (page.doc.documentElement as FakeElement).appendChild(host);
      expect(live(page.doc), 'the old toast host is live again, next to the current one').toHaveLength(1);
      close.fire('click', true);
      expect(toasts(page).map((h) => h.title), 'the old close control closed the current toast').toEqual([EN.tryAgain]);
    });

    it('the page puts the old ROOT back as the documentElement: nothing is live, the next toast is ONE new host, and the old close control cannot close it', async () => {
      const { page, was, close, oldRoot } = await swappedToast();
      page.chrome.deliver(toast('tryAgain'));
      const current = toasts(page)[0]?.host as FakeElement;
      page.doc.setDocumentElement(oldRoot);
      expect(live(page.doc), 'restoring the old root made the old toast live again').toEqual([]);
      close.fire('click', true);
      expect(current.style.getPropertyValue('display'), 'the old close control hid the current toast').toBe('block');
      const answer = page.chrome.deliver(toast('rateLimited'));
      expect(answer.replies).toEqual(SHOWN);
      const hosts = live(page.doc);
      expect(hosts, 'one live toast host').toHaveLength(1);
      expect(hosts[0]?.title).toBe(EN.rateLimited);
      expect(hosts[0]?.host.parent).toBe(oldRoot);
      expect(hosts[0]?.host).not.toBe(current);
      expectDead(was, 'the first toast host');
      expect(current.parent, 'the second toast host (detached when the page swapped the root back) was left in the page').toBeNull();
    });

    it('teardown with the host connected: the host is dead, and the page cannot make it live again', async () => {
      const page = await boot();
      page.chrome.deliver(toast('busy'));
      const host = toasts(page)[0]?.host as FakeElement;
      const was = snapshotOf(host);
      killContext(page);
      expect(page.chrome.deliver(track(RID)).replies, 'a track whose loop was torn down was answered').toEqual([]);
      expect(page.chrome.listeners, 'the script was not torn down').toHaveLength(0);
      expectDead(was, 'the toast host');
      (page.doc.documentElement as FakeElement).appendChild(host);
      expect(live(page.doc), 'the page made the dropped toast host live again').toEqual([]);
    });

    it('teardown while the host is detached and still cached (the page swapped its root): the host is dead, and the old root brings back nothing', async () => {
      const page = await boot();
      page.chrome.deliver(track(RID));
      const host = toasts(page)[0]?.host as FakeElement;
      const was = snapshotOf(host);
      const oldRoot = page.doc.documentElement as FakeElement;
      page.doc.replaceDocumentElement();
      // The next poll throws, with no render in between: the teardown meets a detached cached host.
      killContext(page);
      page.chrome.sent[0]?.resolve({ state: 'pending' });
      await flush();
      page.clock.advance(2000);
      await flush();
      expect(page.chrome.listeners, 'the script was not torn down').toHaveLength(0);
      expectDead(was, 'the detached toast host');
      page.doc.setDocumentElement(oldRoot);
      (page.doc.documentElement as FakeElement).appendChild(host);
      expect(live(page.doc), 'the page made the dropped toast host live again').toEqual([]);
    });
  });

  describe('the button host', () => {
    it('on a remount: the old host is dead, and the new host shows the button', async () => {
      const { page, was } = await swappedButton();
      expect(listenersAmong(was.all), 'the premise: the old button host has a listener before the remount').toBeGreaterThan(0);
      placeAgain(page);
      expect(buttons(page)).toHaveLength(1);
      expectDead(was, 'the old button host');
    });

    it('the page puts the old host back under the current root: nothing of it is live, and the old button sends nothing', async () => {
      const { page, host, was } = await swappedButton();
      placeAgain(page);
      (page.doc.documentElement as FakeElement).appendChild(host);
      expect(live(page.doc), 'the old button host is live again, next to the current one').toHaveLength(1);
      was.controls.find((node) => node.tagName === 'button')!.fire('click', true);
      expect(page.chrome.messages(), 'the old button sent a hand-off').toEqual([]);
      // The control: the current button sends.
      buttons(page)[0]?.button?.fire('click', true);
      expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
    });

    it('the page puts the old ROOT back as the documentElement: nothing is live, the next placement is ONE new host, and the old button sends nothing', async () => {
      const { page, was, oldRoot } = await swappedButton();
      placeAgain(page);
      const current = buttons(page)[0]?.host as FakeElement;
      page.doc.setDocumentElement(oldRoot);
      // swappedButton moved the real player to the replacement root. Restore it as well.
      oldRoot.appendChild(page.video!);
      expect(live(page.doc), 'restoring the old root made the old button live again').toEqual([]);
      was.controls.find((node) => node.tagName === 'button')!.fire('click', true);
      expect(page.chrome.messages(), 'the old button sent a hand-off').toEqual([]);
      placeAgain(page);
      const hosts = live(page.doc);
      expect(hosts, 'one live button host').toHaveLength(1);
      expect(hosts[0]?.kind).toBe('button');
      expect(hosts[0]?.host.parent).toBe(oldRoot);
      expect(hosts[0]?.host).not.toBe(current);
      expectDead(was, 'the first button host');
      expect(current.parent, 'the second button host (detached when the page swapped the root back) was left in the page').toBeNull();
      hosts[0]?.button?.fire('click', true);
      expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
    });

    it('teardown with the host connected (the first click of a dead script): the host is dead, and the page cannot make it live again', async () => {
      const { page, host, was } = await placedButton();
      killContext(page);
      was.controls.find((node) => node.tagName === 'button')!.fire('click', true);
      expect(page.win.listenerCount('pagehide'), 'the script was not torn down').toBe(0);
      expectDead(was, 'the button host');
      (page.doc.documentElement as FakeElement).appendChild(host);
      expect(live(page.doc), 'the page made the dropped button host live again').toEqual([]);
    });
  });

  it('both hosts detached and still cached at teardown (the page swapped its root): both are dead, and neither the old root nor the old hosts bring anything back', async () => {
    const page = await boot({ video: true });
    page.frame();
    page.chrome.deliver(track(RID));
    const button = buttons(page)[0]?.host as FakeElement;
    const toastHost = toasts(page)[0]?.host as FakeElement;
    const wasButton = snapshotOf(button);
    const wasToast = snapshotOf(toastHost);
    const oldRoot = page.doc.documentElement as FakeElement;
    page.doc.replaceDocumentElement(page.video ? [page.video] : []);
    killContext(page);
    page.chrome.sent[0]?.resolve({ state: 'pending' });
    await flush();
    page.clock.advance(2000);
    await flush();
    expect(page.chrome.listeners, 'the script was not torn down').toHaveLength(0);
    expectDead(wasButton, 'the detached button host');
    expectDead(wasToast, 'the detached toast host');
    page.doc.setDocumentElement(oldRoot);
    const root = page.doc.documentElement as FakeElement;
    root.appendChild(button);
    root.appendChild(toastHost);
    expect(live(page.doc), 'the page made a dropped host live again').toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('H3: a cached host is reused only where content.ts put it: connected, owned by this document, under the element it was mounted under', () => {
  /** What a page can do to a host without disconnecting it: each keeps `isConnected` true. Gives the document the host is in now. */
  const MOVES: [string, (page: Booted, host: FakeElement) => FakeDocument][] = [
    [
      "into another document (an iframe's), where it stays connected",
      (page, host) => {
        const other = page.otherDocument();
        (other.documentElement as FakeElement).appendChild(host);
        return other;
      },
    ],
    [
      'into another document together with the root element it was mounted under (its parent is unchanged: only the document check can see it)',
      (page, host) => {
        const root = host.parent as FakeElement;
        page.doc.replaceDocumentElement(page.video ? [page.video] : []);
        const other = page.otherDocument();
        other.setDocumentElement(root);
        return other;
      },
    ],
    [
      'into the root element that replaced the one it was mounted under (the recorded parent is the old root)',
      (page, host) => {
        page.doc.replaceDocumentElement(page.video ? [page.video] : []);
        (page.doc.documentElement as FakeElement).appendChild(host);
        return page.doc;
      },
    ],
    [
      'under another element of this document',
      (page, host) => {
        const body = page.doc.createElement('body');
        (page.doc.documentElement as FakeElement).appendChild(body);
        body.appendChild(host);
        return page.doc;
      },
    ],
    [
      "into the shadow tree of another element of this document",
      (page, host) => {
        const other = page.doc.createElement('div');
        (page.doc.documentElement as FakeElement).appendChild(other);
        other.attachShadow({ mode: 'open' }).appendChild(host);
        return page.doc;
      },
    ],
  ];

  describe('the toast host', () => {
    async function shownToast() {
      const page = await boot();
      page.chrome.deliver(toast('busy'));
      const host = toasts(page)[0]?.host as FakeElement;
      return { page, host, was: snapshotOf(host) };
    }

    it.each(MOVES)('moved %s: the next toast is shown by a NEW host in this document, and only then answered; the moved host is discarded', async (_n, move) => {
      const { page, host, was } = await shownToast();
      const where = move(page, host);
      expect(host.isConnected, 'the premise: the moved host is still connected (isConnected alone cannot see it)').toBe(true);
      const answer = page.chrome.deliver(toast('tryAgain'));
      const hosts = toasts(page);
      expect(hosts, 'answered { shown: true } with no toast in this document: the moved host was reused').toHaveLength(1);
      expect(hosts[0]?.title).toBe(EN.tryAgain);
      expect(hosts[0]?.host).not.toBe(host);
      expect(hosts[0]?.host.parent).toBe(page.doc.documentElement);
      expect(hosts[0]?.host.ownerDocument).toBe(page.doc);
      expect(answer.replies).toEqual(SHOWN);
      expectDead(was, 'the moved toast host');
      expect(live(where).filter((h) => h.host !== hosts[0]?.host), 'a second live toast host').toEqual([]);
    });

    it.each(MOVES)('moved %s, and the new mount fails (the sheet cannot be made): the message is NOT answered, nothing is shown, and the moved host is discarded', async (_n, move) => {
      const { page, host, was } = await shownToast();
      const where = move(page, host);
      page.sheets.fail = true;
      const answer = page.chrome.deliver(toast('tryAgain'));
      expect(answer.replies, 'answered { shown: true } for a toast that is on screen nowhere').toEqual([]);
      expect(toasts(page)).toEqual([]);
      expect(live(page.doc)).toEqual([]);
      expect(live(where)).toEqual([]);
      expectDead(was, 'the moved toast host');
    });

    it('control: a host that the page only re-appended under the same parent is reused as it is (nothing is discarded)', async () => {
      const { page, host, was } = await shownToast();
      (page.doc.documentElement as FakeElement).appendChild(host);
      const before = listenersAmong(was.all);
      expect(before).toBeGreaterThan(0);
      const answer = page.chrome.deliver(toast('tryAgain'));
      expect(answer.replies).toEqual(SHOWN);
      const hosts = toasts(page);
      expect(hosts).toHaveLength(1);
      expect(hosts[0]?.host, 'a host that was in place was mounted again').toBe(host);
      expect(listenersAmong(was.all)).toBe(before);
    });
  });

  describe('the button host', () => {
    it.each(MOVES)('moved %s: the next placement shows the button on a NEW host in this document; the moved host is discarded', async (_n, move) => {
      const { page, host, was } = await placedButton();
      const where = move(page, host);
      expect(host.isConnected, 'the premise: the moved host is still connected (isConnected alone cannot see it)').toBe(true);
      placeAgain(page);
      const hosts = buttons(page);
      expect(hosts, 'no button in this document: the moved host was reused').toHaveLength(1);
      const fresh = hosts[0]?.host as FakeElement;
      expect(fresh).not.toBe(host);
      expect(fresh.parent).toBe(page.doc.documentElement);
      expect(fresh.ownerDocument).toBe(page.doc);
      expect(fresh.style.getPropertyValue('left')).not.toBe('');
      expect(fresh.style.getPropertyValue('top')).not.toBe('');
      expectDead(was, 'the moved button host');
      expect(live(where).filter((h) => h.host !== fresh), 'a second live button host').toEqual([]);
      hosts[0]?.button?.fire('click', true);
      expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
    });

    it.each(MOVES)('moved %s, and the new mount fails (the sheet cannot be made): no button is shown anywhere, and the moved host is discarded', async (_n, move) => {
      const { page, host, was } = await placedButton();
      const where = move(page, host);
      page.sheets.fail = true;
      quiet(() => placeAgain(page));
      expect(live(page.doc)).toEqual([]);
      expect(live(where)).toEqual([]);
      expectDead(was, 'the moved button host');
    });

    it('control: a host that the page only re-appended under the same parent is reused as it is (nothing is discarded)', async () => {
      const { page, host, was } = await placedButton();
      (page.doc.documentElement as FakeElement).appendChild(host);
      const before = listenersAmong(was.all);
      expect(before).toBeGreaterThan(0);
      placeAgain(page);
      const hosts = buttons(page);
      expect(hosts).toHaveLength(1);
      expect(hosts[0]?.host, 'a host that was in place was mounted again').toBe(host);
      expect(listenersAmong(was.all)).toBe(before);
    });
  });
});

// ---------------------------------------------------------------------------------------------
describe('H4: a missing documentElement fails one attempt only; the sheet failing (X21) is the one failure that is remembered', () => {
  /** The page has a root element again (and its video is in it, when the page had one). */
  const rootBack = (page: Booted): void => {
    const root = page.doc.createElement('html');
    page.doc.appendChild(root);
    if (page.video !== null) root.appendChild(page.video);
  };

  describe('no root element, then a root element again', () => {
    it('toast: the first mount finds no root (not answered, nothing shown); once the root is back the next toast is shown and answered', async () => {
      const page = await boot();
      page.doc.removeDocumentElement();
      const first = quiet(() => page.chrome.deliver(toast('busy')));
      expect(first.replies).toEqual([]);
      expect(connectedHosts(page.doc)).toEqual([]);
      rootBack(page);
      const second = page.chrome.deliver(toast('tryAgain'));
      expect(second.replies, 'a missing root was remembered for good: no toast is ever shown again').toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.tryAgain]);
    });

    it('a track while there is no root: the loop runs and is answered; once the root is back the outcome of the run is shown', async () => {
      const page = await boot();
      page.doc.removeDocumentElement();
      const answer = quiet(() => page.chrome.deliver(track(RID)));
      expect(answer.replies).toEqual(SHOWN);
      expect(page.chrome.messages()).toEqual([poll(RID)]);
      expect(connectedHosts(page.doc)).toEqual([]);
      rootBack(page);
      page.chrome.sent[0]?.resolve({ state: 'done', outcome: 'opened', message: '' });
      await flush();
      expect(toasts(page).map((h) => h.title), 'the run reached done and its outcome was never displayed').toEqual([EN.opened]);
    });

    it('toast, remount: the page swaps its root, the next toast finds no root at all (nothing shown), the one after it finds the new root and is shown', async () => {
      const page = await boot();
      page.chrome.deliver(toast('busy'));
      page.doc.replaceDocumentElement();
      page.doc.removeDocumentElement();
      expect(quiet(() => page.chrome.deliver(toast('tryAgain'))).replies).toEqual([]);
      expect(connectedHosts(page.doc)).toEqual([]);
      rootBack(page);
      const answer = page.chrome.deliver(toast('rateLimited'));
      expect(answer.replies).toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.rateLimited]);
    });

    it('button: the first placement finds no root (nothing shown, nothing thrown); once the root is back the next placement shows and places the button', async () => {
      const page = await boot({ video: true });
      page.doc.removeDocumentElement();
      quiet(() => page.frame());
      expect(connectedHosts(page.doc)).toEqual([]);
      rootBack(page);
      placeAgain(page);
      const hosts = buttons(page);
      expect(hosts, 'a missing root was remembered for good: no button is ever shown again').toHaveLength(1);
      expect(hosts[0]?.host.style.getPropertyValue('left')).not.toBe('');
    });

    it('button, remount: the page swaps its root, the next placement finds no root at all, the one after it finds the new root and shows the button', async () => {
      const { page } = await placedButton();
      page.doc.replaceDocumentElement();
      page.doc.removeDocumentElement();
      quiet(() => placeAgain(page));
      expect(connectedHosts(page.doc)).toEqual([]);
      rootBack(page);
      placeAgain(page);
      expect(buttons(page), 'a missing root was remembered for good: no button is shown again').toHaveLength(1);
    });
  });

  describe('the sheet failing to build or to be adopted (X21) is remembered: no further attempt for that surface in this document', () => {
    const FAILURES: [string, (page: Page, on: boolean) => void][] = [
      ['the sheet cannot be built (replaceSync throws)', (page, on) => void (page.sheets.fail = on)],
      ['the sheet cannot be adopted (assigning adoptedStyleSheets throws)', (page, on) => void (page.faults.adoptSheets = on)],
    ];

    it.each(FAILURES)('toast, %s: nothing is shown, and the next toast does not try again even when the sheet could be made now', async (_n, fail) => {
      const page = await boot();
      fail(page, true);
      expect(page.chrome.deliver(toast('busy')).replies).toEqual([]);
      const attempts = page.sheets.constructed;
      expect(attempts, 'the premise: one sheet was tried').toBe(1);
      fail(page, false);
      expect(page.chrome.deliver(toast('tryAgain')).replies, 'the failed sheet was retried').toEqual([]);
      expect(toasts(page)).toEqual([]);
      expect(page.sheets.constructed).toBe(attempts);
    });

    it.each(FAILURES)('toast, %s, and it keeps failing: one attempt in all, however many messages come', async (_n, fail) => {
      const page = await boot();
      fail(page, true);
      for (const key of ['busy', 'tryAgain', 'rateLimited']) expect(page.chrome.deliver(toast(key)).replies, key).toEqual([]);
      expect(page.sheets.constructed, 'the failed sheet is retried on every message').toBe(1);
    });

    it.each(FAILURES)('button, %s: nothing is shown, and the next placement does not try again even when the sheet could be made now', async (_n, fail) => {
      const page = await boot({ video: true });
      fail(page, true);
      page.frame();
      expect(connectedHosts(page.doc)).toEqual([]);
      expect(page.sheets.constructed, 'the premise: one sheet was tried').toBe(1);
      fail(page, false);
      placeAgain(page);
      placeAgain(page);
      expect(connectedHosts(page.doc), 'the failed sheet was retried').toEqual([]);
      expect(page.sheets.constructed).toBe(1);
    });
  });
});

// ---------------------------------------------------------------------------------------------
describe('H5: standalone SVG documents, and one failure boundary around the whole of mount()', () => {
  type Fault = [string, (page: Booted) => void, (page: Booted) => void];
  /** Failures of mount() that may change: none is remembered, and none leaves anything in the page. */
  const FAULTS: Fault[] = [
    [
      'the document has no root element (the append fails)',
      (p) => p.doc.removeDocumentElement(),
      (p) => {
        const root = p.doc.createElement('html');
        p.doc.appendChild(root);
        if (p.video !== null) root.appendChild(p.video);
      },
    ],
    ['createElementNS throws (the host cannot be made)', (p) => void (p.doc.xhtml = 'throws'), (p) => void (p.doc.xhtml = 'ok')],
    ['the host has no style interface (the first setHostStyle throws)', (p) => void (p.doc.xhtml = 'bare'), (p) => void (p.doc.xhtml = 'ok')],
    ['the host cannot hold a shadow root (attachShadow throws)', (p) => void (p.faults.attachShadow = true), (p) => void (p.faults.attachShadow = false)],
  ];

  describe('the one failure boundary: a throw at any step of mount() leaves nothing in the page and shows nothing', () => {
    it.each(FAULTS)('toast, %s: not answered, nothing shown, nothing left in the page, nothing thrown; when it works again the next toast is shown', async (_n, breakIt, fixIt) => {
      const page = await boot();
      breakIt(page);
      const first = quiet(() => page.chrome.deliver(toast('busy')));
      expect(first.replies, 'a toast that could not be shown was answered { shown: true }').toEqual([]);
      expect(leftovers(page.doc), 'a host (or part of one) was left in the page').toEqual([]);
      expect(connectedHosts(page.doc)).toEqual([]);
      fixIt(page);
      const second = page.chrome.deliver(toast('tryAgain'));
      expect(second.replies, 'the failure was remembered').toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.tryAgain]);
    });

    it.each(FAULTS)('track, %s: the loop starts and is answered { shown: true }, the run reaches done with nothing thrown, and the next toast is shown once it works again', async (_n, breakIt, fixIt) => {
      const page = await boot();
      breakIt(page);
      const answer = quiet(() => page.chrome.deliver(track(RID)));
      expect(page.chrome.messages(), 'the poll loop did not start').toEqual([poll(RID)]);
      expect(answer.replies).toEqual(SHOWN);
      expect(leftovers(page.doc)).toEqual([]);
      page.chrome.sent[0]?.resolve({ state: 'done', outcome: 'opened', message: '' });
      await flush();
      expect(leftovers(page.doc), 'the final toast left a host in the page').toEqual([]);
      fixIt(page);
      expect(page.chrome.deliver(toast('tryAgain')).replies, 'the failure was remembered').toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.tryAgain]);
    });

    it.each(FAULTS)('button, %s: nothing shown, nothing left in the page, nothing thrown; when it works again the next placement shows the button', async (_n, breakIt, fixIt) => {
      const page = await boot({ video: true });
      breakIt(page);
      quiet(() => page.frame());
      expect(leftovers(page.doc), 'a host (or part of one) was left in the page').toEqual([]);
      expect(connectedHosts(page.doc)).toEqual([]);
      fixIt(page);
      placeAgain(page);
      expect(buttons(page), 'the failure was remembered').toHaveLength(1);
    });

    // The sheet is made after the host and its closed root: when it fails, the host is not left in the page either.
    const SHEET_FAULTS: [string, (p: Booted) => void][] = [
      ['the sheet cannot be built', (p) => void (p.sheets.fail = true)],
      ['the sheet cannot be adopted', (p) => void (p.faults.adoptSheets = true)],
    ];

    it.each(SHEET_FAULTS)('toast, %s: nothing is left in the page', async (_n, breakIt) => {
      const page = await boot();
      breakIt(page);
      expect(quiet(() => page.chrome.deliver(toast('busy'))).replies).toEqual([]);
      expect(leftovers(page.doc), 'the host of a toast whose sheet failed was left in the page').toEqual([]);
    });

    it.each(SHEET_FAULTS)('button, %s: nothing is left in the page', async (_n, breakIt) => {
      const page = await boot({ video: true });
      breakIt(page);
      quiet(() => page.frame());
      expect(leftovers(page.doc), 'the host of a button whose sheet failed was left in the page').toEqual([]);
    });

    it('a render that throws AFTER the host was mounted (setting display) gives failed: not answered, nothing shown, nothing thrown; later toasts are shown', async () => {
      const page = await boot();
      page.faults.style = { name: 'display', value: 'block' };
      const first = quiet(() => page.chrome.deliver(toast('busy')));
      expect(first.replies).toEqual([]);
      expect(toasts(page)).toEqual([]);
      page.faults.style = null;
      expect(page.chrome.deliver(toast('tryAgain')).replies).toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.tryAgain]);
    });

    it('a track whose working toast throws AFTER the host was mounted: the loop still starts and is answered { shown: true }', async () => {
      const page = await boot();
      page.faults.style = { name: 'display', value: 'block' };
      const answer = quiet(() => page.chrome.deliver(track(RID)));
      expect(page.chrome.messages(), 'the poll loop did not start').toEqual([poll(RID)]);
      expect(answer.replies).toEqual(SHOWN);
      page.faults.style = null;
      page.chrome.sent[0]?.resolve({ state: 'done', outcome: 'opened', message: '' });
      await flush();
      expect(toasts(page).map((h) => h.title)).toEqual([EN.opened]);
    });
  });

  describe('an SVG document: createElement makes no HTML element, so the host comes from createElementNS in the XHTML namespace', () => {
    it('a toast is shown when the XHTML div mounts: one live host in the current document, answered { shown: true }', async () => {
      const page = await boot({ svg: true });
      const answer = quiet(() => page.chrome.deliver(toast('busy')));
      expect(answer.replies).toEqual(SHOWN);
      const hosts = toasts(page);
      expect(hosts, 'no toast in the SVG document: the host was made with createElement').toHaveLength(1);
      expect(hosts[0]?.title).toBe(EN.busy);
      const wrapper = hosts[0]?.host.parent;
      expect(wrapper?.parent).toBe(page.doc.documentElement);
      expect(page.doc.getElementsByTagName('foreignObject')[0]).toBe(wrapper);
      expect(page.doc.getElementsByTagName('foreignObject')[0]?.getAttribute('pointer-events')).toBe('none');
      expect(hosts[0]?.host.style.getPropertyValue('pointer-events')).toBe('auto');
      const { controls } = snapshotOf(hosts[0]!.host);
      // The SVG fake returns generic elements without a style interface for non-XHTML tags.
      for (const control of controls) expect(control.style, control.className).toBeDefined();
      const close = controls.find(control => control.tagName === 'button')!;
      expect(close.type).toBe('button');
      expect(close.textContent).toBe(EN.closeToast);
      close.fire('click', true);
      expect(toasts(page)).toHaveLength(0);
    });

    it.each(['bare', 'throws'] as const)('a toast when the XHTML div does not mount (%s) gives failed: not answered, nothing shown, nothing left, nothing thrown; it shows once the div mounts', async (mode) => {
      const page = await boot({ svg: true });
      page.doc.xhtml = mode;
      const first = quiet(() => page.chrome.deliver(toast('busy')));
      expect(first.replies).toEqual([]);
      expect(leftovers(page.doc)).toEqual([]);
      page.doc.xhtml = 'ok';
      expect(page.chrome.deliver(toast('tryAgain')).replies).toEqual(SHOWN);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.tryAgain]);
    });

    it('a menu-style hand-off (a track that no click preceded): tracking starts, the polls run, and done is reached and shown', async () => {
      const page = await boot({ svg: true });
      const answer = quiet(() => page.chrome.deliver(track(RID)));
      expect(answer.replies).toEqual(SHOWN);
      expect(page.chrome.messages(), 'tracking did not start').toEqual([poll(RID)]);
      expect(toasts(page).map((h) => h.title)).toEqual([EN.working]);
      page.clock.advance(50);
      page.chrome.sent[0]?.resolve({ state: 'pending' });
      await flush();
      page.clock.advance(2000);
      await flush();
      expect(page.chrome.messages(), 'the second poll').toEqual([poll(RID), poll(RID)]);
      page.chrome.sent[1]?.resolve({ state: 'done', outcome: 'opened', message: '' });
      await flush();
      expect(toasts(page).map((h) => h.title)).toEqual([EN.opened]);
      page.clock.advance(20_000);
      await flush();
      expect(page.chrome.messages(), 'a poll after done').toHaveLength(2);
    });

    it.each(['bare', 'throws'] as const)('a track when the XHTML div does not mount (%s): the loop starts and is answered, done is reached, and the loop works again for a later track', async (mode) => {
      const page = await boot({ svg: true });
      page.doc.xhtml = mode;
      const answer = quiet(() => page.chrome.deliver(track(RID)));
      expect(answer.replies, 'a loop that runs was not answered').toEqual(SHOWN);
      expect(page.chrome.messages(), 'the poll loop did not start').toEqual([poll(RID)]);
      expect(leftovers(page.doc)).toEqual([]);
      page.chrome.sent[0]?.resolve({ state: 'done', outcome: 'opened', message: '' });
      await flush();
      expect(leftovers(page.doc)).toEqual([]);
      // The run's bookkeeping completed (a send that never settles would hold the next run back for good): a later track polls after its 2 000 ms.
      quiet(() => page.chrome.deliver(track(RID_B)));
      page.clock.advance(1999);
      await flush();
      expect(page.chrome.messages()).toEqual([poll(RID)]);
      page.clock.advance(1);
      await flush();
      expect(page.chrome.messages(), 'the later track never polled').toEqual([poll(RID), poll(RID_B)]);
    });

    it('the button is shown and placed when the XHTML div mounts', async () => {
      const page = await boot({ svg: true, video: true });
      quiet(() => page.frame());
      const hosts = buttons(page);
      expect(hosts, 'no button in the SVG document').toHaveLength(1);
      expect(hosts[0]?.button?.style).toBeDefined();
      expect(hosts[0]?.host.style.getPropertyValue('left')).not.toBe('');
      hosts[0]?.button?.fire('click', true);
      expect(page.chrome.messages()).toEqual([{ type: 'fetchly:handoff' }]);
    });

    it.each(['bare', 'throws'] as const)('the button when the XHTML div does not mount (%s): nothing shown, nothing left, nothing thrown; it shows once the div mounts', async (mode) => {
      const page = await boot({ svg: true, video: true });
      page.doc.xhtml = mode;
      quiet(() => page.frame());
      expect(leftovers(page.doc)).toEqual([]);
      page.doc.xhtml = 'ok';
      placeAgain(page);
      expect(buttons(page)).toHaveLength(1);
    });
  });
});
