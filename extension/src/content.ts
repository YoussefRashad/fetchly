/**
 * The content script (A3 plan 5.2: X10, X16, X21, X22). DOM glue only: the rules are in lib/contentModel.ts. It runs
 * in every http(s) frame as a classic script (X13, built by vite.content.config.mjs).
 *
 * - Every frame: one button over the largest video that qualifies (X10). A trusted click sends fetchly:handoff {};
 *   the worker builds the hand-off from the tab's own URL and title, so the message carries nothing from the page.
 * - Frame 0 only: the toast (X16) and the poll loop (X15), fed by the worker's toast and track messages.
 * - Styling (X21): the looks come from one constructed sheet per closed shadow root; the hosts' geometry and
 *   visibility are set by CSSOM setProperty. No markup string, no <style> element, no style attribute.
 * - The hosts (H2 to H5): a cached host is reused only where it was mounted; one that is not is discarded (no listener,
 *   an empty root, out of the page) and mounted again. Only a sheet failure is remembered; a mount that fails for any
 *   other reason leaves nothing in the page and is tried again next time.
 * - A dead script (X22: the extension was reloaded, or disabled and enabled, while this page stayed open): the first
 *   failed send tears everything down and nothing is shown.
 *
 * The page can read whatever is shown (a closed root is not a secrecy boundary): only toast texts and the app's
 * filtered probe_failed message are shown, always through textContent.
 */
import { dirOf, resolveLang } from '../../src/shared/i18n';
import {
  ackFor,
  buttonPlace,
  chooseVideo,
  clickAction,
  createClickGate,
  createPollLoop,
  createToastState,
  isWorkerSender,
  parseWorkerMessage,
  type Handled,
  type SendFailure,
  type ToastView,
  type VideoBox,
} from './lib/contentModel';
import { pick } from './lib/strings';

/** X10: mutation scans run at most once per this many milliseconds. */
const SCAN_DELAY_MS = 500;
/** X16: the toast's distance from the top and side of the viewport. */
const TOAST_MARGIN_PX = 16;
const TOP_LAYER = '2147483647';

const BUTTON_CSS = `
:host { all: initial; }
button {
  all: initial;
  box-sizing: border-box;
  display: inline-block;
  padding: 6px 10px;
  border-radius: 6px;
  background: #1a73e8;
  color: #ffffff;
  font: 600 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}
button:hover { background: #1765cc; }
button:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
button:disabled { cursor: default; opacity: 0.8; }
`;

const TOAST_CSS = `
:host { all: initial; }
.box {
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  max-width: 360px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #202124;
  color: #ffffff;
  font: 400 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
}
.text { flex: 1 1 auto; min-width: 0; }
.title { font-weight: 600; }
.detail { margin-top: 4px; opacity: 0.85; overflow-wrap: anywhere; }
.detail[hidden] { display: none; }
.close {
  all: initial;
  flex: 0 0 auto;
  color: #8ab4f8;
  font: 600 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  cursor: pointer;
}
.close:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
`;

const uiLanguage = chrome.i18n.getUILanguage();
const S = pick(uiLanguage);
const lang = resolveLang('system', uiLanguage);
const dir = dirOf(lang);
/** X16: the toast host exists in frame 0 only. */
const isTopFrame = window.top === window;

let dead = false;

interface Mounted {
  host: HTMLElement;
  root: ShadowRoot;
  /** H3: the element the host was mounted under (document.documentElement at the mount). */
  parent: HTMLElement;
}

/**
 * CSSOM on a host, inline and with priority, so that the page's own rules cannot override the properties set here.
 * NB-c: only those properties; others the page may still set (zoom, clip-path, ...) are out of scope (plan X21).
 */
function setHostStyle(host: HTMLElement, name: string, value: string): void {
  host.style.setProperty(name, value, 'important');
}

/**
 * X21: a hidden host with a closed shadow root styled by one constructed sheet; the root holds `content`, and `place`
 * sets the host's own position, if any.
 * H5: the whole of it (the host, its styles, the shadow root, the sheet, the content, `place` and the append) is one
 * failure boundary. The append is the last step, so a throw anywhere leaves nothing in the page and nothing is shown:
 * - 'sheet' when building or adopting the sheet threw (X21): that will not change for this document, the caller
 *   remembers it;
 * - null for any other failure (H4: no root element at the moment, a host with no style interface or no shadow
 *   root, ...): that attempt only, the next render or placement tries again.
 * R1: the host is a plain div. A custom-element name could be registered by the page first, and the page's class
 * could then reach the closed root. H5: it is made in the XHTML namespace, so that a standalone SVG document (which
 * the manifest matches) gets an HTML element too.
 * NB-5: the host's own box is reset too (width, height, max-width, max-height, min-width, min-height, margin, padding,
 * border, box-sizing), so that a page rule such as `div { width: 100% }` cannot make it as large as the viewport: it is
 * as large as its shadow content. NB-c: that covers those ten properties only; a page rule on another property (zoom,
 * clip-path, ...) can still scale or conceal a host, which the plan does not cover.
 */
function mount(css: string, content: Node, place?: (host: HTMLElement) => void): Mounted | 'sheet' | null {
  let sheetStep = false;
  try {
    const host = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    setHostStyle(host, 'display', 'none');
    setHostStyle(host, 'position', 'fixed');
    setHostStyle(host, 'z-index', TOP_LAYER);
    setHostStyle(host, 'width', 'auto');
    setHostStyle(host, 'height', 'auto');
    setHostStyle(host, 'max-width', 'none');
    setHostStyle(host, 'max-height', 'none');
    setHostStyle(host, 'min-width', '0');
    setHostStyle(host, 'min-height', '0');
    setHostStyle(host, 'margin', '0');
    setHostStyle(host, 'padding', '0');
    setHostStyle(host, 'border', 'none');
    setHostStyle(host, 'box-sizing', 'content-box');
    setHostStyle(host, 'transform', 'none');
    setHostStyle(host, 'opacity', '1');
    setHostStyle(host, 'visibility', 'visible');
    host.lang = lang;
    host.dir = dir;
    const root = host.attachShadow({ mode: 'closed' });
    sheetStep = true;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
    sheetStep = false;
    root.appendChild(content);
    place?.(host);
    const parent: HTMLElement | null = document.documentElement;
    if (parent === null) return null;
    parent.appendChild(host);
    return { host, root, parent };
  } catch {
    return sheetStep ? 'sheet' : null;
  }
}

/**
 * H2: a host that content.ts drops is dead, wherever the page has put it: the listener on its control is removed, its
 * closed root is emptied (no markup string, X21) and the host leaves its parent. A page that kept the host, or the
 * root element it was under, and puts it back restores nothing live.
 */
function discard(ui: Mounted, control: HTMLElement, onClick: (event: MouseEvent) => void): void {
  control.removeEventListener('click', onClick);
  ui.root.replaceChildren();
  ui.host.remove();
}

// ---------------------------------------------------------------------------------------------
// The button (X10), in every frame.

type ButtonUi = Mounted & { el: HTMLButtonElement };

let button: ButtonUi | null = null;
/** X21 (H4): the button's sheet could not be built or adopted; nothing is shown in this frame. No other failure is kept. */
let buttonFailed = false;
let videos: HTMLVideoElement[] = [];
const observed = new Set<HTMLVideoElement>();
let scanTimer: ReturnType<typeof setTimeout> | null = null;
let frameRequest: number | null = null;
/** The click gate's one timer, if armed, so that teardown can clear it. */
let clickTimer: ReturnType<typeof setTimeout> | null = null;

function ensureButton(): ButtonUi | null {
  // G2, H3: the cached host is reused only where it was put: connected, in this document, under the element it was
  // mounted under. A page can replace its documentElement, or move the host elsewhere (another document, another
  // element, a shadow tree); such a host is discarded (H2) and the button is mounted again.
  if (button !== null && !(button.host.isConnected && button.host.ownerDocument === document && button.host.parentNode === button.parent)) {
    discard(button, button.el, onButtonClick);
    button = null;
  }
  if (button !== null || buttonFailed) return button;
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = S.sendWithFetchly;
  const mounted = mount(BUTTON_CSS, el);
  // H4: only the sheet's failure is kept; any other failure is this attempt's only.
  if (mounted === 'sheet') buttonFailed = true;
  if (mounted === null || mounted === 'sheet') return null;
  // The listener goes on only once the host is in the page, so a failed mount leaves no live control anywhere.
  el.addEventListener('click', onButtonClick);
  button = { ...mounted, el };
  return button;
}

function hideButton(): void {
  if (button !== null) setHostStyle(button.host, 'display', 'none');
}

/** X10: the button shows the gate's busy state. Only the click gate calls this. */
function showBusy(busy: boolean): void {
  if (dead || button === null) return;
  button.el.disabled = busy;
  button.el.textContent = busy ? S.sending : S.sendWithFetchly;
  // The label's width changed: place the button again so it stays inside the video's corner.
  scheduleFrame();
}

/**
 * X10 (NB-4): disabled after a click until the worker passes on frame 0's { shown: true } for THAT click, or 5 s pass.
 * The busy state belongs to the click, so a late reply of an earlier click cannot release a newer one.
 */
const clickGate = createClickGate({
  setTimer: (fn, ms) => {
    const handle = setTimeout(() => {
      clickTimer = null;
      fn();
    }, ms);
    clickTimer = handle;
    return handle;
  },
  clearTimer: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
    if (handle === clickTimer) clickTimer = null;
  },
  onBusy: showBusy,
});

/** X22: a dead script removes itself; any other failure waits for the button to come back. */
function onSendFailed(failure: SendFailure): void {
  if (clickAction(failure) === 'remove') teardown();
}

function onButtonClick(event: MouseEvent): void {
  // A page's el.click() is untrusted (PA3-1); only real input sends.
  if (!event.isTrusted || dead) return;
  event.preventDefault();
  event.stopPropagation();
  const click = clickGate.begin();
  // A click while the button is busy (it is disabled then) sends nothing.
  if (click === null) return;
  let sent: Promise<unknown>;
  try {
    sent = Promise.resolve(chrome.runtime.sendMessage({ type: 'fetchly:handoff' }));
  } catch (error) {
    onSendFailed({ how: 'threw', error });
    return;
  }
  sent.then(
    // R3: { shown: true } means frame 0 showed the toast, so this click's button comes back at once (also in a sub-frame).
    // Anything else is a reply of nothing (X22): the button comes back by the click's own 5 s timer.
    (reply: unknown) => clickGate.settle(click, reply),
    (error: unknown) => onSendFailed({ how: 'rejected', error }),
  );
}

/** The videos of this document, and a size watch on each (enlarged videos). */
function scan(): void {
  videos = Array.from(document.getElementsByTagName('video'));
  for (const v of observed) {
    if (!v.isConnected) {
      resizeObserver.unobserve(v);
      observed.delete(v);
    }
  }
  for (const v of videos) {
    if (!observed.has(v)) {
      resizeObserver.observe(v);
      observed.add(v);
    }
  }
}

/** X10: the button moves at most once per animation frame. */
function scheduleFrame(): void {
  if (dead || frameRequest !== null) return;
  frameRequest = requestAnimationFrame(() => {
    frameRequest = null;
    placeButton();
  });
}

/** X10: mutation scans are debounced: at most one per SCAN_DELAY_MS, also on a page that never stops changing. */
function scheduleScan(): void {
  if (dead || scanTimer !== null) return;
  scanTimer = setTimeout(() => {
    scanTimer = null;
    if (dead) return;
    scan();
    scheduleFrame();
  }, SCAN_DELAY_MS);
}

/**
 * Puts the button 8 px inside the chosen video's top corner at the inline end, in the part that is in view
 * (buttonPlace); hidden when no video qualifies or when that part cannot hold the button (NB-d).
 */
function placeButton(): void {
  if (dead) return;
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const boxes: VideoBox[] = videos.map((v) => {
    const r = v.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  // Hidden in fullscreen.
  const index = document.fullscreenElement ? null : chooseVideo(boxes, viewport);
  const video = index === null ? undefined : videos[index];
  const box = index === null ? undefined : boxes[index];
  if (video === undefined || box === undefined) {
    hideButton();
    return;
  }
  const b = ensureButton();
  if (b === null) return;
  // Shown before it is measured: a host with display none has no size.
  setHostStyle(b.host, 'display', 'block');
  const size = { width: b.host.offsetWidth, height: b.host.offsetHeight };
  const direction = getComputedStyle(video).direction === 'rtl' ? 'rtl' : 'ltr';
  const at = buttonPlace(box, viewport, size, direction);
  if (at === null) {
    hideButton();
    return;
  }
  setHostStyle(b.host, 'left', `${Math.round(at.left)}px`);
  setHostStyle(b.host, 'top', `${Math.round(at.top)}px`);
  setHostStyle(b.host, 'right', 'auto');
  setHostStyle(b.host, 'bottom', 'auto');
}

const resizeObserver = new ResizeObserver(() => scheduleFrame());
const mutationObserver = new MutationObserver(() => scheduleScan());
const onViewportChange = (): void => scheduleFrame();

/** NB-c: a page's synthetic event is ignored; a real one asks for a scan, coalesced like mutation scans. */
function onMetadata(event: Event): void {
  if (!event.isTrusted) return;
  scheduleScan();
}

// ---------------------------------------------------------------------------------------------
// The toast and the poll loop (X15, X16), in frame 0 only.

type ToastUi = Mounted & { title: HTMLElement; detail: HTMLElement; close: HTMLButtonElement };

let toastUi: ToastUi | null = null;
/** X21 (H4): the toast's sheet could not be built or adopted; no toast is shown in this document. No other failure is kept. */
let toastFailed = false;

function ensureToast(): ToastUi | null {
  // G2, H3: the cached host is reused only where it was put: connected, in this document, under the element it was
  // mounted under. A page can replace its documentElement, or move the host elsewhere (another document, another
  // element, a shadow tree); such a host is discarded (H2) and the toast is mounted again.
  if (toastUi !== null && !(toastUi.host.isConnected && toastUi.host.ownerDocument === document && toastUi.host.parentNode === toastUi.parent)) {
    discard(toastUi, toastUi.close, onToastClose);
    toastUi = null;
  }
  if (toastUi !== null || toastFailed) return toastUi;
  const box = document.createElement('div');
  box.className = 'box';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  const text = document.createElement('div');
  text.className = 'text';
  const title = document.createElement('div');
  title.className = 'title';
  const detail = document.createElement('div');
  detail.className = 'detail';
  // X16: the app's English reason inside a page of either direction.
  detail.dir = 'auto';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = S.closeToast;
  text.append(title, detail);
  box.append(text, close);
  const mounted = mount(TOAST_CSS, box, (host) => {
    setHostStyle(host, 'top', `${TOAST_MARGIN_PX}px`);
    setHostStyle(host, dir === 'rtl' ? 'left' : 'right', `${TOAST_MARGIN_PX}px`);
    setHostStyle(host, dir === 'rtl' ? 'right' : 'left', 'auto');
  });
  // H4: only the sheet's failure is kept; any other failure is this attempt's only.
  if (mounted === 'sheet') toastFailed = true;
  if (mounted === null || mounted === 'sheet') return null;
  // The listener goes on only once the host is in the page, so a failed mount leaves no live control anywhere.
  close.addEventListener('click', onToastClose);
  toastUi = { ...mounted, title, detail, close };
  return toastUi;
}

/**
 * Shows `view` in the toast host. F2: 'failed' when nothing could be shown (the host or its sheet could not be made, X21,
 * or the script is dead), else 'shown'. H5: a render that throws is 'failed' too, and nothing is thrown to the caller (the
 * poll loop's final toast, or the worker's message). The button is not released here: the worker's answer to the click
 * does that (NB-4).
 */
function renderToast(view: ToastView): Handled {
  if (dead) return 'failed';
  try {
    const ui = ensureToast();
    if (ui === null) return 'failed';
    ui.title.textContent = S[view.key];
    ui.detail.textContent = view.detail ?? '';
    ui.detail.hidden = view.detail === null;
    setHostStyle(ui.host, 'display', 'block');
    return 'shown';
  } catch {
    return 'failed';
  }
}

/** H5: like renderToast, it never throws into the toast state's timer or the poll loop. */
function hideToast(): void {
  if (dead || toastUi === null) return;
  try {
    setHostStyle(toastUi.host, 'display', 'none');
  } catch {
    // Nothing more can be done for this host; the next render checks it again.
  }
}

/** F2: what the latest render of the toast state did; toastState.show() renders at once, so it is read right after. */
let lastRender: Handled = 'failed';

function onToastChange(view: ToastView | null): void {
  if (view === null) hideToast();
  else lastRender = renderToast(view);
}

const toastState = createToastState({
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  onChange: onToastChange,
});

const pollLoop = createPollLoop({
  send: (message) => chrome.runtime.sendMessage(message),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  wallNow: () => Date.now(),
  monoNow: () => performance.now(),
  onFinal: (view) => toastState.show(view),
  onTeardown: () => teardown(),
});

function onToastClose(event: MouseEvent): void {
  if (event.isTrusted) toastState.close();
}

/**
 * A track: the working toast, then the poll loop (X15). G2: answered from whether the loop runs after start(), whatever
 * the toast did; an immediate send that throws tears the run down inside start() (X22), and that is not acknowledged.
 * H5: the loop starts whatever the working toast does, also when showing it throws.
 */
function startTracking(requestId: string): Handled {
  try {
    toastState.show({ key: 'working', detail: null, final: false });
  } catch {
    // The working toast is not what is acknowledged: the loop below decides.
  }
  pollLoop.start(requestId);
  return pollLoop.running ? 'tracking' : 'failed';
}

/**
 * The worker's messages to frame 0: a toast, or a request id to poll. R3 and F2: answered { shown: true } (ackFor) only
 * when the toast is on screen or the loop started; the worker passes that on to the clicking frame, whose button comes
 * back at once. A toast that could not be shown, and a refused message, get no answer (the button's 5 s timer).
 */
function onWorkerMessage(message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (reply?: unknown) => void): void {
  if (dead || !isWorkerSender(sender, chrome.runtime.id)) return;
  const m = parseWorkerMessage(message);
  if (m === null) return;
  // No default: the compiler proves that every branch sets the outcome from what it did, never from a literal.
  let handled: Handled;
  if (m.type === 'track') {
    handled = startTracking(m.requestId);
  } else {
    toastState.show({ key: m.toast, detail: null, final: true });
    handled = lastRender;
  }
  const ack = ackFor(handled);
  if (ack !== undefined) sendResponse(ack);
}

/** X15: leaving the page stops polling; nothing resumes from the back/forward cache. NB-c: a page's synthetic event is ignored. */
function onPageHide(event: Event): void {
  if (!event.isTrusted) return;
  pollLoop.pagehide();
  toastState.close();
}

// ---------------------------------------------------------------------------------------------
// X22: teardown, in any frame.

/** Both hosts removed, both observers disconnected, every listener and timer removed, the poll loop stopped. */
function teardown(): void {
  if (dead) return;
  dead = true;
  mutationObserver.disconnect();
  resizeObserver.disconnect();
  observed.clear();
  window.removeEventListener('scroll', onViewportChange, true);
  window.removeEventListener('resize', onViewportChange);
  document.removeEventListener('fullscreenchange', onViewportChange);
  document.removeEventListener('loadedmetadata', onMetadata, true);
  window.removeEventListener('pagehide', onPageHide);
  if (scanTimer !== null) clearTimeout(scanTimer);
  if (clickTimer !== null) clearTimeout(clickTimer);
  if (frameRequest !== null) cancelAnimationFrame(frameRequest);
  scanTimer = null;
  clickTimer = null;
  frameRequest = null;
  pollLoop.pagehide();
  // Clears the hide timer; renderToast draws nothing now.
  toastState.close();
  try {
    chrome.runtime.onMessage.removeListener(onWorkerMessage);
  } catch {
    // The extension context is gone; its listeners went with it.
  }
  // H2: both cached hosts are discarded wherever they are now, detached ones included.
  if (button !== null) {
    discard(button, button.el, onButtonClick);
    button = null;
  }
  if (toastUi !== null) {
    discard(toastUi, toastUi.close, onToastClose);
    toastUi = null;
  }
  videos = [];
}

// ---------------------------------------------------------------------------------------------
// Start (document_idle).

mutationObserver.observe(document, { childList: true, subtree: true });
// Scrolls of inner containers do not bubble; the capturing listener sees them too.
window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
window.addEventListener('resize', onViewportChange, { passive: true });
document.addEventListener('fullscreenchange', onViewportChange);
// Media events do not bubble: a capturing listener on the document hears every video's.
document.addEventListener('loadedmetadata', onMetadata, true);
window.addEventListener('pagehide', onPageHide);
if (isTopFrame) chrome.runtime.onMessage.addListener(onWorkerMessage);
scan();
scheduleFrame();
