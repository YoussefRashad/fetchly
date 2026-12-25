/**
 * The content script (A3 plan 5.2: X10, X16, X21, X22). DOM glue only: the rules are in lib/contentModel.ts. It runs
 * in every http(s) frame as a classic script (X13, built by vite.content.config.mjs).
 *
 * - Every frame: player controls above visible videos. A trusted click sends fetchly:handoff {} or,
 *   on an eligible top-level YouTube card in the full build, fetchly:preview { videoId };
 *   on media grids fetchly:media selects a browser-observed source from the current document.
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
import { LOGO_SHAPES, strokePath } from '../../src/shared/logo';
import { dirOf, resolveLang } from '../../src/shared/i18n';
import {
  ackFor,
  buttonPlace,
  markBounds, markFraction, markPlace, outsidePlayer,
  type Placement, type MarkBounds,
  chooseVideo,
  clickAction,
  createClickGate,
  createPollLoop,
  createToastState,
  isWorkerSender,
  isPreviewPage,
  isPreviewId,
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
.anchor { display: block; position: relative; width: 44px; height: 44px; }
button {
  all: initial;
  display: flex;
  align-items: center;
  position: absolute;
  top: 0;
  right: 0;
  box-sizing: border-box;
  height: 44px;
  padding: 4px;
  border-radius: 14px;
  border: 1px solid #c9d9ff80;
  background: #08163ef5;
  color: white;
  font: 600 14px/1.3 system-ui, "Segoe UI", sans-serif;
  white-space: nowrap;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  box-shadow: 0 3px 14px #050c2955;
  transition: background-color 140ms ease;
}
button[data-side="left"] { left: 0; right: auto; }
button[data-side="right"]:dir(ltr) svg, button[data-side="left"]:dir(rtl) svg { order: 1; }
svg { display: block; width: 34px; height: 34px; }
span { display: block; overflow: hidden; max-width: 0; opacity: 0;
  transition: max-width 180ms ease, opacity 130ms ease, margin 180ms ease; }
button:is(:hover,:focus-visible,:disabled):not([data-tight="yes"]) span {
  margin-inline: 7px 10px; max-width: 112px; opacity: 1;
}
button:hover { background: #142967; }
button[data-moving="yes"] { cursor: grabbing; }
button[data-moving="yes"] span { display: none; }
button:focus-visible { outline: 3px solid #66ffe0; outline-offset: 2px; }
button:disabled { cursor: progress; border-color: #60e4cf; }
@media (prefers-reduced-motion: reduce) { button, span { transition: none; } }
@media (forced-colors: active) { button { border-color: ButtonText; } svg { forced-color-adjust: none; } }
`;

/** Draw the same mark as the desktop app without loading page resources or parsing markup. */
function videoMark(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('aria-hidden', 'true');
  for (const layer of LOGO_SHAPES) {
    const element = layer.kind === 'stroke' ? document.createElementNS('http://www.w3.org/2000/svg', 'path')
      : layer.kind === 'polygon' ? document.createElementNS('http://www.w3.org/2000/svg', 'polygon')
      : document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    if (layer.kind === 'stroke') {
      element.setAttribute('d', strokePath(layer));
      element.setAttribute('stroke', layer.color);
      element.setAttribute('stroke-width', String(layer.width));
      element.setAttribute('stroke-linecap', layer.cap);
      element.setAttribute('fill', 'none');
    } else {
      element.setAttribute('fill', layer.fill);
      if (layer.kind === 'polygon') element.setAttribute('points', layer.points.join(' '));
      else {
        for (const k of ['x', 'y', 'width', 'height'] as const) element.setAttribute(k, String(layer[k]));
        element.setAttribute('rx', String(layer.radius));
      }
    }
    svg.appendChild(element);
  }
  return svg;
}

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
  /** H3: the immediate mount parent, including the drawing layer for standalone SVG. */
  parent: HTMLElement | SVGForeignObjectElement;
  svgRoot?: Element;
}

function layerIntact(ui: Mounted): boolean {
  return !ui.svgRoot || (ui.parent.parentNode === ui.svgRoot && ui.svgRoot === document.documentElement);
}

function drawingLayer(): SVGForeignObjectElement {
  const layer = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
  layer.setAttribute('width', '100%');
  layer.setAttribute('height', '100%');
  layer.setAttribute('pointer-events', 'none');
  return layer;
}

/**
 * CSSOM on a host, inline and with priority, so that the page's own rules cannot override the properties set here.
 * NB-c: only those properties; others the page may still set (zoom, clip-path, ...) are out of scope (plan X21).
 */
function setHostStyle(host: HTMLElement, name: string, value: string): void {
  if (host.style.getPropertyValue(name) === value && host.style.getPropertyPriority(name) === 'important') return;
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
function mount(css: string, content: Node, place?: (host: HTMLElement) => void, container?: HTMLElement): Mounted | 'sheet' | null {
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
    const parent: HTMLElement | null = container ?? document.documentElement;
    if (parent === null) return null;
    if (!container && document.contentType === 'image/svg+xml') {
      // Standalone SVG never paints a bare HTML child. Let pointer events reach the
      // underlying drawing everywhere except the Fetchly control itself.
      const svgLayer = drawingLayer();
      setHostStyle(host, 'pointer-events', 'auto');
      svgLayer.appendChild(host);
      parent.appendChild(svgLayer);
      return { host, root, parent: svgLayer, svgRoot: parent };
    }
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
  if (ui.svgRoot && !ui.parent.firstChild) ui.parent.remove();
}

// ---------------------------------------------------------------------------------------------
// The button (X10), in every frame.

type ButtonUi = Mounted & { el: HTMLButtonElement; label: HTMLElement };

let buttonFailed = false;
let videos: HTMLVideoElement[] = [];
const PLAYER_SETTLE_MS = 180;
declare const __FETCHLY_STORE__: boolean;
const storeEdition = typeof __FETCHLY_STORE__ !== 'undefined' && __FETCHLY_STORE__;
const marks = new Map<HTMLVideoElement, ReturnType<typeof createMark>>();
const mediaGrid = new WeakMap<HTMLVideoElement, string>();
const observed = new Set<HTMLVideoElement>();
let scanTimer: ReturnType<typeof setTimeout> | null = null;
let frameRequest: number | null = null;
/** The click gate's one timer, if armed, so that teardown can clear it. */
let clickTimer: ReturnType<typeof setTimeout> | null = null;

function showBusy(): void {
  for (const mark of marks.values()) mark.syncButtonState();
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


function selectedMedia(video: HTMLVideoElement): string | null {
  const src = video.currentSrc;
  if (!src || !/^https?:\/\//iu.test(src)) return '';
  if (src.length > 8192) return null;
  return src.split('#', 1)[0] ?? '';
}

// Each video owns its listeners, drag coordinates and pending player swap.
// The throttle and the reply gate still belong to the whole frame.
type MarkKind = 'player' | 'preview';
type Fraction = { x: number; y: number };
type MarkPosition = { player: Fraction | null; preview: Fraction | null; keyboard: Record<MarkKind, boolean> };
// Overlap can temporarily remove the mark. Keep only coordinates keyed by the surviving element.
const placements = new WeakMap<HTMLVideoElement, MarkPosition>();

function createMark(video: HTMLVideoElement) {
  let button: ButtonUi | null = null;
  // Player swaps can briefly leave only a sidebar preview. Hold the old position for one
  // short, non-renewing interval. Never send a handoff from that stale position.
  let activePreview: Preview | null = null;
  let mediaUrl: string | undefined;
  let anchoredVideo: HTMLVideoElement | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function canHoldPosition(): boolean {
    return button !== null && button.host.isConnected && button.host.parentNode === button.parent &&
      button.host.ownerDocument === document && layerIntact(button);
  }

  function cancelSettle(): void {
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
  }

  // Coordinates live only for this document. A preview and a full player have
  // independent placements, so moving one does not put the other over subtitles.
  type Layout = { box: VideoBox; kind: MarkKind; at: Placement; bounds: MarkBounds; keyBounds: MarkBounds; width: number; origin: Fraction };
  const positions: MarkPosition = placements.get(video) ??
    { player: null, preview: null, keyboard: { player: false, preview: false } };
  placements.set(video, positions);
  let layout: Layout | null = null;
  let drag: { id: number; el: HTMLButtonElement; startX: number; startY: number; at: Placement;
    next: Fraction | null } | null = null;
  let suppressRelease = false;

  function cancelDrag(): void {
    const active = drag;
    if (!active) return;
    drag = null;
    suppressRelease = true;
    active.el.setAttribute('data-moving', 'no');
    try { active.el.releasePointerCapture(active.id); } catch { /* Detached or already released. */ }
    scheduleFrame();
  }

  // CSS can reorder equally sized players without firing ResizeObserver. The button is fixed
  // to the viewport, so neither a stale press nor its release can select a different picture.
  function matchesAnchor(box: VideoBox): boolean {
    const old = layout?.box;
    return !!old && old.left === box.left && old.top === box.top &&
      old.width === box.width && old.height === box.height;
  }

  function startDrag(e: PointerEvent): void {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0 || drag || !button || !layout ||
        clickGate.busy || settleTimer !== null || !canHoldPosition()) return;
    e.stopPropagation();
    if (!activePreview && !matchesAnchor(video.getBoundingClientRect())) {
      suppressRelease = true;
      scheduleFrame();
      return;
    }
    suppressRelease = false;
    try { button.el.setPointerCapture(e.pointerId); } catch { return; }
    const { at, width } = layout;
    // If the press landed on the extended text, bring the compact mark under
    // the pointer when that text folds away. Preserve the grab offset on the icon.
    const left = e.clientX < at.left || e.clientX > at.left + width ? e.clientX - width / 2 : at.left;
    drag = { id: e.pointerId, el: button.el, startX: e.clientX, startY: e.clientY, at: { left, top: at.top }, next: null };
  }

  function moveDrag(e: PointerEvent): void {
    if (!e.isTrusted || !drag || drag.id !== e.pointerId || !layout) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!drag.next && Math.hypot(dx, dy) < 5) return;
    drag.next = markFraction(layout.bounds, drag.at.left + dx, drag.at.top + dy, layout.origin);
    drag.el.setAttribute('data-moving', 'yes');
    scheduleFrame();
  }

  function finishDrag(e: PointerEvent): void {
    if (!e.isTrusted || !drag || drag.id !== e.pointerId || !layout) return;
    moveDrag(e);
    if (drag.next) {
      positions[layout.kind] = drag.next;
      positions.keyboard[layout.kind] = false;
    }
    suppressRelease = !!drag.next;
    drag.el.setAttribute('data-moving', 'no');
    drag = null;
    // Native pointerup implicitly releases capture and may still dispatch click.
  }

  function interruptDrag(e: PointerEvent): void {
    if (e.isTrusted && drag?.id === e.pointerId) cancelDrag();
  }

  function moveByKey(e: KeyboardEvent): void {
    if (!e.isTrusted || !layout || drag || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
        e.isComposing || clickGate.busy || settleTimer !== null) return;
    const { at, keyBounds: bounds, kind } = layout;
    const from = positions.keyboard[kind] ? positions[kind] : null;
    const current = from ? markPlace(bounds, from) : at;
    let { left, top } = current;
    switch (e.key) {
      case 'ArrowUp': top -= 12; break;
      case 'ArrowDown': top += 12; break;
      case 'ArrowLeft': left -= 12; break;
      case 'ArrowRight': left += 12; break;
      case 'Home': break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    positions[kind] = e.key === 'Home' ? null : markFraction(bounds, left, top, from ?? layout.origin);
    positions.keyboard[kind] = e.key !== 'Home';
    scheduleFrame();
  }

  function removeMark(ui: ButtonUi): void {
    cancelDrag();
    layout = null;
    ui.el.removeEventListener('pointerdown', startDrag);
    ui.el.removeEventListener('pointermove', moveDrag);
    ui.el.removeEventListener('pointerup', finishDrag);
    ui.el.removeEventListener('pointercancel', interruptDrag);
    ui.el.removeEventListener('lostpointercapture', interruptDrag);
    ui.el.removeEventListener('keydown', moveByKey);
    discard(ui, ui.el, onButtonClick);
  }

  function ensureButton(card?: HTMLElement): ButtonUi | null {
    // G2, H3: the cached host is reused only where it was put: connected, in this document, under the element it was
    // mounted under. A page can replace its documentElement, or move the host elsewhere (another document, another
    // element, a shadow tree); such a host is discarded (H2) and the button is mounted again.
    if (button !== null && !(button.host.isConnected && button.host.ownerDocument === document &&
      button.host.parentNode === button.parent && layerIntact(button) &&
      (button.svgRoot ?? button.parent) === (card ?? document.documentElement))) {
      removeMark(button);
      button = null;
    }
    if (button !== null || buttonFailed) return button;
    // In standalone SVG, create native HTML controls so Tab, activation and disabled work.
    let el: HTMLButtonElement;
    let label: HTMLElement;
    let anchor: HTMLElement;
    try {
      el = document.createElementNS('http://www.w3.org/1999/xhtml', 'button') as HTMLButtonElement;
      label = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      anchor = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    } catch {
      return null;
    }
    el.type = 'button';
    el.setAttribute('aria-label', S.sendWithFetchly);
    label.textContent = S.download;
    el.appendChild(videoMark());
    el.appendChild(label);
    anchor.className = 'anchor';
    anchor.appendChild(el);
    const mounted = mount(BUTTON_CSS, anchor, undefined, card);
    // H4: only the sheet's failure is kept; any other failure is this attempt's only.
    if (mounted === 'sheet') buttonFailed = true;
    if (mounted === null || mounted === 'sheet') return null;
    // The listener goes on only once the host is in the page, so a failed mount leaves no live control anywhere.
    el.setAttribute('aria-description', S.moveMark);
    el.addEventListener('pointerdown', startDrag);
    el.addEventListener('pointermove', moveDrag);
    el.addEventListener('pointerup', finishDrag);
    el.addEventListener('pointercancel', interruptDrag);
    el.addEventListener('lostpointercapture', interruptDrag);
    el.addEventListener('keydown', moveByKey);
    el.addEventListener('click', onButtonClick);
    button = { ...mounted, el, label };
    if (clickGate.busy) syncButtonState();
    return button;
  }

  function hideButton(): void {
    cancelDrag();
    layout = null;
    cancelSettle();
    anchoredVideo = null;
    activePreview = null;
    if (button !== null) setHostStyle(button.host, 'display', 'none');
  }

  /** Reflect the same click gate on the current control, including after a card remount. */
  function syncButtonState(): void {
    if (dead || button === null) return;
    const busy = clickGate.busy;
    button.el.disabled = busy;
    button.label.textContent = busy ? S.compactBusy : S.download;
    button.el.setAttribute('aria-label', busy ? S.sending : S.sendWithFetchly);
    button.el.setAttribute('aria-busy', String(busy));
  }

  function onButtonClick(event: MouseEvent): void {
    // A page's el.click() is untrusted (PA3-1); only real input sends.
    if (!event.isTrusted || dead) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.detail !== 0 && (suppressRelease || drag)) return;
    if (settleTimer !== null || anchoredVideo === null) return;
    if (activePreview) {
      const current = previewOf(anchoredVideo);
      if (!canHoldPosition() || current?.card !== activePreview.card || current.videoId !== activePreview.videoId) {
        scheduleFrame();
        return;
      }
    } else {
      // A SPA can remove or hide the old player before our next animation frame.
      const v = anchoredVideo;
      if (!usesPageTarget()) {
        // A new sibling can appear before the debounced observer runs. Never
        // forward a page-wide click when it now needs an exact media target.
        const state = playerState(Array.from(document.getElementsByTagName('video')));
        if (!state.targets.has(v) || state.targets.get(v) !== mediaUrl) {
          scheduleScan();
          scheduleFrame();
          return;
        }
      }
      if (!matchesAnchor(v.getBoundingClientRect()) ||
          (mediaUrl !== undefined && selectedMedia(v) !== mediaUrl) ||
          !canHoldPosition() || !v.isConnected || v.ownerDocument !== document || document.fullscreenElement ||
          !allowsVideoButton(v) || !playerVisible(v) ||
          chooseVideo([v.getBoundingClientRect()], { width: window.innerWidth, height: window.innerHeight }) === null) {
        scheduleFrame();
        return;
      }
    }
    const click = clickGate.begin();
    // A click while the button is busy (it is disabled then) sends nothing.
    if (click === null) return;
    let sent: Promise<unknown>;
    try {
      sent = Promise.resolve(chrome.runtime.sendMessage(activePreview
        ? { type: 'fetchly:preview', videoId: activePreview.videoId }
        : mediaUrl !== undefined ? { type: 'fetchly:media', mediaUrl }
        : { type: 'fetchly:handoff' }));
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

  function placeButton(video: HTMLVideoElement, box: VideoBox, preview: Preview | null,
    nextMedia: string | undefined, occupied: VideoBox[]): void {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    if (document.fullscreenElement || chooseVideo([box], viewport) === null) {
      const collapsed = box.width <= 0 || box.height <= 0;
      if (collapsed && !document.fullscreenElement && !activePreview && anchoredVideo &&
          allowsVideoButton(video) && canHoldPosition()) {
        cancelDrag();
        settleTimer ??= setTimeout(() => {
          settleTimer = null;
          anchoredVideo = null;
          scheduleFrame();
        }, PLAYER_SETTLE_MS);
        return;
      }
      hideButton();
      return;
    }
    cancelSettle();
    if (nextMedia !== mediaUrl) cancelDrag();
    mediaUrl = nextMedia;
    const b = ensureButton(preview?.card);
    if (b === null) return;
    // Shown before it is measured: a host with display none has no size.
    setHostStyle(b.host, 'display', 'block');
    const size = { width: b.host.offsetWidth, height: b.host.offsetHeight };
    const direction = getComputedStyle(video).direction === 'rtl' ? 'rtl' : 'ltr';
    const corner = buttonPlace(box, viewport, size, direction);
    if (corner === null) {
      hideButton();
      return;
    }
    if (anchoredVideo !== video || activePreview?.videoId !== preview?.videoId) cancelDrag();
    anchoredVideo = video;
    activePreview = preview;
    const kind = preview ? 'preview' : 'player';
    const bounds = markBounds(box, viewport, size);
    const fraction = drag?.next ?? positions[kind];
    const start = preview ? { left: corner.left, top: bounds.top + bounds.travelY / 2 }
      : outsidePlayer(box, viewport, size, corner, occupied);
    // Keyboard travel includes the outside starting point. Pointer placement
    // retains the original in-picture fractions across resizing and clipping.
    const leftEdge = Math.min(start.left, bounds.left), topEdge = Math.min(start.top, bounds.top);
    const keyBounds = {
      left: leftEdge, top: topEdge,
      travelX: Math.max(start.left, bounds.left + bounds.travelX) - leftEdge,
      travelY: Math.max(start.top, bounds.top + bounds.travelY) - topEdge,
    };
    const at = fraction ? markPlace(positions.keyboard[kind] && !drag?.next ? keyBounds : bounds, fraction) : start;
    occupied.push({ ...at, ...size });
    const origin = fraction ?? { x: direction === 'rtl' ? 0 : 1, y: preview ? 0.5 : 0 };
    if (!preview && drag && !drag.next && !matchesAnchor(box)) cancelDrag();
    // Snapshot numeric fields. DOMRect properties need not be enumerable.
    const anchorBox = { left: box.left, top: box.top, width: box.width, height: box.height };
    layout = { box: anchorBox, kind, at, bounds, keyBounds, width: size.width, origin };
    // Expand toward the larger free side so the hover text stays over the video.
    const left = at.left - Math.max(box.left, 0);
    const right = Math.min(viewport.width, box.left + box.width) - at.left - size.width;
    const side = fraction ? (left > right ? 'right' : 'left') : direction === 'rtl' ? 'left' : 'right';
    const tight = preview || Math.max(left, right) + size.width < 182 ? 'yes' : 'no';
    if (b.el.getAttribute('data-side') !== side) b.el.setAttribute('data-side', side);
    if (b.el.getAttribute('data-tight') !== tight) b.el.setAttribute('data-tight', tight);
    if (preview) {
      // A child of the card stays inside YouTube's hover boundary. Keep clear of
      // mute and caption controls at the top, and of the scrubber at the bottom.
      setHostStyle(b.host, 'position', 'absolute');
      setHostStyle(b.host, 'pointer-events', 'auto');
      setHostStyle(b.host, 'top', `${Math.round(at.top - box.top)}px`);
      setHostStyle(b.host, 'left', `${Math.round(at.left - box.left)}px`);
      setHostStyle(b.host, 'right', 'auto');
      return;
    }
    setHostStyle(b.host, 'left', `${Math.round(at.left)}px`);
    setHostStyle(b.host, 'top', `${Math.round(at.top)}px`);
    setHostStyle(b.host, 'right', 'auto');
    setHostStyle(b.host, 'bottom', 'auto');
  }

  function dispose(): void {
    cancelSettle();
    if (button !== null) removeMark(button);
    button = null;
    anchoredVideo = null;
    activePreview = null;
  }

  return { placeButton, dispose, syncButtonState, cancelDrag };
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

interface Preview {
  card: HTMLElement;
  videoId: string;
}


// YouTube may leave a hidden player behind when recycling the card. Only one
// visible player may own the action, including between the last scan and click.
function ownsPreview(card: HTMLElement, video: HTMLVideoElement): boolean {
  const box = card.getBoundingClientRect();
  const right = Math.min(window.innerWidth, box.left + box.width);
  const bottom = Math.min(window.innerHeight, box.top + box.height);
  const left = Math.max(0, box.left);
  const top = Math.max(0, box.top);
  let found = false;
  for (const player of Array.from(card.getElementsByTagName('video'))) {
    const rect = player.getBoundingClientRect();
    if (Math.min(right, rect.left + rect.width) <= Math.max(left, rect.left) ||
        Math.min(bottom, rect.top + rect.height) <= Math.max(top, rect.top)) continue;
    if (!playerVisible(player)) continue;
    if (player !== video) return false;
    found = true;
  }
  return found;
}

// Only accept the link wrapping this player. Never guess from nearby cards or the search URL.
function previewOf(video: HTMLVideoElement): Preview | null {
  if (!isTopFrame || !video.isConnected || !isPreviewPage(window.location.origin)) return null;
  const card = video.closest<HTMLElement>('ytd-video-preview');
  const link = video.closest('a[href]');
  const href = link?.getAttribute('href');
  if (!card || !link || !card.contains(link) || !href || href.length > 8192 || !ownsPreview(card, video)) return null;
  try {
    const url = new URL(href, window.location.origin);
    if (!isPreviewPage(url.href) || url.origin !== window.location.origin || url.pathname !== '/watch') return null;
    const ids = url.searchParams.getAll('v');
    return ids.length === 1 && isPreviewId(ids[0]) ? { card, videoId: ids[0] } : null;
  } catch {
    return null;
  }
}

function playerVisible(player: HTMLVideoElement): boolean {
  if (player.checkVisibility && !player.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const css = getComputedStyle(player);
  return css.visibility !== 'hidden' && css.opacity !== '0';
}

// A floating button steals hover from a thumbnail. Reserve it for normal players.
// Recheck the path on placement and activation because YouTube navigates in place.
function allowsVideoButton(video: HTMLVideoElement): boolean {
  const host = window.location.hostname.replace(/\.+$/u, '');
  if (!/(^|\.)youtube(?:-nocookie)?\.com$/iu.test(host)) return true;
  if (!/^\/(?:watch\/?|(?:shorts|live|embed|clip)\/[^/]+\/?)$/u.test(window.location.pathname)) return false;
  return !video.closest('ytd-video-preview, ytd-moving-thumbnail-renderer, #inline-preview-player, #video-preview, #mouseover-overlay');
}

/** X10: the button moves at most once per animation frame. */
function scheduleFrame(): void {
  if (dead || frameRequest !== null) return;
  frameRequest = requestAnimationFrame(() => {
    frameRequest = null;
    placeMarks();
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

function usesPageTarget(): boolean {
  return storeEdition || /(^|\.)youtube(?:-nocookie)?\.com$/iu.test(window.location.hostname.replace(/\.+$/u, ''));
}

// Compare only visible players. A small crop or a one-pixel layout change
// does not make the player painted underneath safe to select.
function coveredBy(a: VideoBox, b: VideoBox): boolean {
  return a.left >= b.left - 1 && a.top >= b.top - 1 &&
    a.left + a.width <= b.left + b.width + 1 && a.top + a.height <= b.top + b.height + 1;
}

function playerState(players: readonly HTMLVideoElement[]) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const pageTarget = usesPageTarget();
  const previews = players.map(v => allowsVideoButton(v) ? undefined : previewOf(v));
  const boxes = players.map((v, i) => {
    if (!v.isConnected || previews[i] === null || !playerVisible(v)) return { left: 0, top: 0, width: 0, height: 0 };
    return (previews[i]?.card ?? v).getBoundingClientRect();
  });
  const best = pageTarget ? chooseVideo(boxes, viewport) : null;
  // Count full-sized offscreen players too. Scrolling must never turn a specific choice into a page request.
  const grid = !pageTarget && boxes.filter(({ width, height }) =>
    chooseVideo([{ width, height, left: 0, top: 0 }], viewport) !== null).length > 1;
  const targets = new Map<HTMLVideoElement, string | undefined>();
  const visibleBoxes = pageTarget ? [] : boxes.filter(box => chooseVideo([box], viewport) !== null);
  for (const [index, video] of players.entries()) {
    if (!video.isConnected || video.ownerDocument !== document) continue;
    const box = boxes[index]!;
    // Remember the source even when a player has never been visible or exposed.
    // A seek fragment is not part of the network resource used to identify this player.
    const identity = video.currentSrc?.split('#', 1)[0] ?? '';
    const previous = mediaGrid.get(video);
    // An empty currentSrc during loading is not evidence of a new single-player resource.
    if (grid && chooseVideo([{ left: 0, top: 0, width: box.width, height: box.height }], viewport) !== null) {
      mediaGrid.set(video, identity || previous || '');
    } else if (identity && previous !== undefined) {
      if (!previous) mediaGrid.set(video, identity);
      else if (previous !== identity) mediaGrid.delete(video);
    }
    const visible = chooseVideo([box], viewport) !== null;
    if (pageTarget && best !== null && index !== best) continue;
    if (!visible && !marks.has(video)) continue;
    if (visible && visibleBoxes.some(other => other !== box && (coveredBy(box, other) || coveredBy(other, box)))) continue;
    const src = selectedMedia(video);
    const exact = !pageTarget && (mediaGrid.has(video) || (!isTopFrame && src !== ''));
    // An over-limit selector cannot identify this player. Never substitute the parent page.
    if (exact && src === null) continue;
    targets.set(video, exact ? src ?? undefined : undefined);
  }
  return { targets, boxes, previews, visibleBoxes };
}

/** Preserve a stable host per visible player. YouTube and Store use their page-level targets. */
function placeMarks(): void {
  if (dead) return;
  const { targets, boxes, previews, visibleBoxes } = playerState(videos);
  const occupied: VideoBox[] = [...visibleBoxes];
  for (const [index, video] of videos.entries()) {
    if (!targets.has(video)) continue;
    let mark = marks.get(video);
    if (!mark) {
      mark = createMark(video);
      marks.set(video, mark);
    }
    mark.placeButton(video, boxes[index]!, previews[index] ?? null, targets.get(video), occupied);
  }
  for (const [video, mark] of marks) {
    if (targets.has(video)) continue;
    mark.dispose();
    marks.delete(video);
  }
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
  if (toastUi !== null && !(toastUi.host.isConnected && toastUi.host.ownerDocument === document &&
    toastUi.host.parentNode === toastUi.parent && layerIntact(toastUi))) {
    discard(toastUi, toastUi.close, onToastClose);
    toastUi = null;
  }
  if (toastUi !== null || toastFailed) return toastUi;
  // Standalone SVG documents need XHTML inside the shadow root too, especially for keyboard activation.
  const box = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  box.className = 'box';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  const text = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  text.className = 'text';
  const title = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  title.className = 'title';
  const detail = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  detail.className = 'detail';
  // X16: the app's English reason inside a page of either direction.
  detail.dir = 'auto';
  const close = document.createElementNS('http://www.w3.org/1999/xhtml', 'button') as HTMLButtonElement;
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
    const detail = view.key === 'appNotRunning' ? S.appNotRunningHint : view.detail;
    ui.detail.textContent = detail ?? '';
    ui.detail.hidden = detail === null;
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
  for (const mark of marks.values()) mark.cancelDrag();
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
  for (const mark of marks.values()) mark.dispose();
  marks.clear();
  if (toastUi !== null) {
    discard(toastUi, toastUi.close, onToastClose);
    toastUi = null;
  }
  videos = [];
}

// ---------------------------------------------------------------------------------------------
// Start (document_idle).

mutationObserver.observe(document, {
  childList: true, subtree: true,
  // YouTube can reuse a preview card and populate only its destination later.
  ...(isTopFrame && isPreviewPage(window.location.origin) ? { attributes: true, attributeFilter: ['href'] } : {}),
});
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
