/**
 * A small fake page for running extension/src/content.ts as a module (tests/extension/content.test.ts): a DOM tree with a real notion of
 * "connected", closed shadow roots, a window, a chrome runtime, a constructed-sheet class that can be made to fail, the FakeClock's timers
 * and its two clocks (performance.now() is the monotonic one, Date.now() the wall one, which a spec steps on its own), and a manual
 * animation-frame queue. It models only what content.ts touches. Nothing here sleeps.
 *
 * What a fake element can do: createElement, style.setProperty / getPropertyValue / getPropertyPriority, attributes, attachShadow (closed),
 * appendChild / append / remove / removeChild / replaceChildren / contains, firstChild / lastChild / childNodes, parentNode / parentElement,
 * isConnected, getRootNode, ownerDocument (it changes when the element is moved into another document, as in the DOM), event listeners,
 * offsetWidth / offsetHeight (the host's size once it is shown), getBoundingClientRect (a spec sets `rect` on a video). A shadow root also
 * has adoptedStyleSheets and a textContent that only accepts '' (it empties the root). The document also has documentElement, contains,
 * getElementsByTagName, fullscreenElement, createElement and createElementNS. An API outside this list raises a TypeError in the spec: the
 * spec is then telling the implementer to use one of these.
 *
 * A3c fix loop 4 (H2 to H5). Added here:
 *  - a document can be an SVG document (`installPage({ svg: true })`): its createElement makes a GENERIC element, one with no `style` and no
 *    `attachShadow` (as in a standalone SVG document, where createElement('div') makes no HTML element). createElementNS(XHTML, tag) makes the
 *    HTML element, unless `doc.xhtml` says otherwise: 'bare' (it makes a generic element), 'throws' (it throws). Any other namespace makes a
 *    generic element.
 *  - `doc.faults`: attachShadow throws; assigning adoptedStyleSheets throws; style.setProperty(name, value) throws for one named pair (a late
 *    failure after a good mount). The constructed sheet can fail to build as before (`sheets.fail`); `sheets.constructed` counts the
 *    `new CSSStyleSheet()` calls, so a spec can tell a retry from a stop.
 *  - `page.otherDocument()`: a second document (an iframe's) to move an element into; moving adopts the element and what it holds.
 *  - `listenerTotal()` on every target, `snapshotOf(host)` (the host, its root and every element inside it, taken before something discards
 *    them) and `listenersAmong(nodes)`; `live` on a host view: a connected host whose root still holds something.
 */
import { vi } from 'vitest';
import { EXT_ID } from '../fakes/fake-chrome';
import { FakeClock } from './clock';

export const XHTML = 'http://www.w3.org/1999/xhtml';

export interface FakeEvent {
  type: string;
  isTrusted: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
type Handler = (event: FakeEvent) => void;

export class FakeTarget {
  private readonly handlers = new Map<string, Handler[]>();
  addEventListener(type: string, handler: Handler): void {
    const list = this.handlers.get(type) ?? [];
    if (!list.includes(handler)) list.push(handler);
    this.handlers.set(type, list);
  }
  removeEventListener(type: string, handler: Handler): void {
    this.handlers.set(
      type,
      (this.handlers.get(type) ?? []).filter((h) => h !== handler),
    );
  }
  listenerCount(type: string): number {
    return (this.handlers.get(type) ?? []).length;
  }
  /** How many listeners of any type are attached to this target now. */
  listenerTotal(): number {
    let total = 0;
    for (const list of this.handlers.values()) total += list.length;
    return total;
  }
  /** Runs the listeners of `type`. A real input event is trusted; what a page dispatches or click()s is not. */
  fire(type: string, isTrusted = true, fields: Record<string, unknown> = {}): FakeEvent {
    const event: FakeEvent = {
      ...fields,
      type,
      isTrusted,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    for (const h of [...(this.handlers.get(type) ?? [])]) h(event);
    return event;
  }
}

/** What a spec can make fail in a document. */
export interface Faults {
  /** attachShadow throws (a host that cannot hold a shadow root). */
  attachShadow: boolean;
  /** Assigning adoptedStyleSheets throws. */
  adoptSheets: boolean;
  /** style.setProperty(name, value) throws for exactly this pair (a failure after a good mount). */
  style: { name: string; value: string } | null;
}

export class FakeStyle {
  private readonly map = new Map<string, { value: string; priority: string }>();
  constructor(private readonly faults: () => Faults) {}
  setProperty(name: string, value: string, priority = ''): void {
    const fail = this.faults().style;
    if (fail !== null && fail.name === name && fail.value === value) throw new TypeError(`setProperty(${name}, ${value}): injected failure`);
    this.map.set(name, { value, priority });
  }
  getPropertyValue(name: string): string {
    return this.map.get(name)?.value ?? '';
  }
  getPropertyPriority(name: string): string {
    return this.map.get(name)?.priority ?? '';
  }
  removeProperty(name: string): string {
    const old = this.getPropertyValue(name);
    this.map.delete(name);
    return old;
  }
}

export class FakeNode extends FakeTarget {
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  /** null for a document. An element's document changes when it is moved into another one (adoption). */
  ownerDocument: FakeDocument | null = null;
  /** The node whose connectedness this one shares: its parent, or the host for a shadow root. */
  protected upwards(): FakeNode | null {
    return this.parent;
  }
  get parentNode(): FakeNode | null {
    return this.parent;
  }
  get parentElement(): FakeElement | null {
    return this.parent instanceof FakeElement ? this.parent : null;
  }
  get firstChild(): FakeNode | null {
    return this.children[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.children[this.children.length - 1] ?? null;
  }
  get childNodes(): FakeNode[] {
    return [...this.children];
  }
  get isConnected(): boolean {
    return this.getRootNode() instanceof FakeDocument;
  }
  getRootNode(): FakeNode {
    const up = this.upwards();
    return up === null ? this : up.getRootNode();
  }
  appendChild<T extends FakeNode>(child: T): T {
    child.parent?.removeChild(child);
    child.parent = this;
    this.children.push(child);
    const doc = this instanceof FakeDocument ? this : this.ownerDocument;
    if (doc !== null) child.adopt(doc);
    return child;
  }
  /** The node and everything under it (its shadow tree too) now belong to `doc`. */
  adopt(doc: FakeDocument): void {
    if (this.ownerDocument === doc) return;
    this.ownerDocument = doc;
    for (const c of this.children) c.adopt(doc);
    if (this instanceof FakeElement && this.shadow !== null) this.shadow.adopt(doc);
  }
  append(...nodes: FakeNode[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  removeChild<T extends FakeNode>(child: T): T {
    if (!this.children.includes(child)) throw new Error('removeChild: the node is not a child of this node');
    this.children = this.children.filter((c) => c !== child);
    child.parent = null;
    return child;
  }
  /** Removes every child, then appends `nodes`. */
  replaceChildren(...nodes: FakeNode[]): void {
    for (const c of [...this.children]) this.removeChild(c);
    this.append(...nodes);
  }
  remove(): void {
    this.parent?.removeChild(this);
  }
  contains(node: FakeNode): boolean {
    for (let n: FakeNode | null = node; n !== null; n = n.upwards()) if (n === this) return true;
    return false;
  }
}

export class FakeShadowRoot extends FakeNode {
  private sheets: unknown[] = [];
  constructor(readonly host: FakeElement) {
    super();
    this.ownerDocument = host.ownerDocument;
  }
  protected override upwards(): FakeNode | null {
    return this.host;
  }
  get adoptedStyleSheets(): unknown[] {
    return this.sheets;
  }
  set adoptedStyleSheets(value: unknown[]) {
    if (this.ownerDocument?.faults.adoptSheets === true) throw new TypeError('adoptedStyleSheets: injected failure');
    this.sheets = value;
  }
  get textContent(): string {
    return '';
  }
  /** As on a DocumentFragment: setting it replaces every child. Only the empty string is modelled (no text nodes). */
  set textContent(value: string) {
    if (value !== '') throw new TypeError('FakeShadowRoot.textContent: only the empty string is modelled');
    this.replaceChildren();
  }
}

export class FakeElement extends FakeNode {
  readonly style: FakeStyle;
  className = '';
  textContent = '';
  hidden = false;
  dir = '';
  lang = '';
  type = '';
  disabled = false;
  preview = false;
  getElementsByTagName(tag: string): FakeElement[] {
    return descendants(this).filter(el => el.tagName === tag);
  }
  closest(selectors: string): FakeElement | null {
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (selectors.split(', ').includes(node.tagName)) return node;
      if (selectors === 'a[href]' && node.tagName === 'a' && node.getAttribute('href')) return node;
    }
    return this.preview && selectors.includes('ytd-video-preview') ? this : null;
  }
  /** A spec sets this on a video. */
  captured: number | null = null;
  setPointerCapture(id: number) { this.captured = id; }
  releasePointerCapture(id: number) { if (id === this.captured) this.captured = null; }
  rect = { left: 0, top: 0, width: 0, height: 0 };
  shadow: FakeShadowRoot | null = null;
  private readonly attributes = new Map<string, string>();
  declare ownerDocument: FakeDocument;
  constructor(
    readonly tagName: string,
    ownerDocument: FakeDocument,
  ) {
    super();
    this.ownerDocument = ownerDocument;
    this.style = new FakeStyle(() => this.ownerDocument.faults);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  attachShadow(init: { mode: string }): FakeShadowRoot {
    if (init.mode !== 'closed' && init.mode !== 'open') throw new TypeError('attachShadow: bad mode');
    if (this.ownerDocument.faults.attachShadow) throw new Error('NotSupportedError: attachShadow (injected failure)');
    if (this.shadow !== null) throw new Error('attachShadow: already has a shadow root');
    this.shadow = new FakeShadowRoot(this);
    return this.shadow;
  }
  get offsetWidth(): number {
    return this.style.getPropertyValue('display') === 'none' ? 0 : 100;
  }
  get offsetHeight(): number {
    return this.style.getPropertyValue('display') === 'none' ? 0 : 30;
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { ...this.rect };
  }
}

/** An element that is not an HTML element (what createElement makes in an SVG or XML document): no `style` and no `attachShadow`, as in the DOM. */
function generic(el: FakeElement): FakeElement {
  Object.defineProperties(el, { style: { value: undefined, configurable: true }, attachShadow: { value: undefined, configurable: true } });
  return el;
}

export class FakeDocument extends FakeNode {
  readonly tagName = '#document';
  fullscreenElement: unknown = null;
  /** An SVG (XML) document: createElement makes generic elements. */
  readonly svg: boolean;
  get contentType(): string { return this.svg ? 'image/svg+xml' : 'text/html'; }
  /** What createElementNS(XHTML, tag) makes: an HTML element, a generic element ('bare'), or nothing (it throws). */
  xhtml: 'ok' | 'bare' | 'throws' = 'ok';
  readonly faults: Faults = { attachShadow: false, adoptSheets: false, style: null };
  constructor(options: { svg?: boolean } = {}) {
    super();
    this.svg = options.svg === true;
  }
  createElement(tag: string): FakeElement {
    const el = new FakeElement(tag.toLowerCase(), this);
    return this.svg ? generic(el) : el;
  }
  createElementNS(namespace: string, tag: string): FakeElement {
    const el = new FakeElement(tag.toLowerCase(), this);
    if (namespace !== XHTML) return generic(el);
    if (this.xhtml === 'throws') throw new Error('createElementNS: injected failure');
    return this.xhtml === 'bare' ? generic(el) : el;
  }
  /** null while the document has no root element. */
  get documentElement(): FakeElement | null {
    return (this.children[0] as FakeElement | undefined) ?? null;
  }
  /** Every connected element of that tag name, in tree order (shadow trees excluded). */
  getElementsByTagName(tag: string): FakeElement[] {
    const found: FakeElement[] = [];
    const walk = (node: FakeNode): void => {
      for (const child of node.children) {
        if (child instanceof FakeElement && child.tagName === tag.toLowerCase()) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  /** A page swaps its root element during a same-document update: the old root and all it holds is disconnected; `keep` moves into the new root. */
  replaceDocumentElement(keep: FakeElement[] = []): FakeElement {
    for (const child of [...this.children]) this.removeChild(child);
    const root = this.createElement(this.svg ? 'svg' : 'html');
    this.appendChild(root);
    for (const el of keep) root.appendChild(el);
    return root;
  }
  /** The document has no root element at all (a page between two roots). */
  removeDocumentElement(): void {
    for (const child of [...this.children]) this.removeChild(child);
  }
  /** The page makes `root` (a new element, or one it kept) the document's only root element. */
  setDocumentElement(root: FakeElement): void {
    this.removeDocumentElement();
    this.appendChild(root);
  }
}

export class FakeWindow extends FakeTarget {
  location = { hostname: 'example.org', pathname: '/' };
  innerWidth = 1280;
  innerHeight = 720;
  /** window.top === window in the top frame. */
  top: unknown = this;
}

export interface Sent {
  message: unknown;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

type Listener = (message: unknown, sender: unknown, sendResponse: (reply?: unknown) => void) => unknown;

/** A chrome with the parts content.ts uses. runtime.sendMessage holds every message until a spec settles it, or throws when `mode` is 'throw'. */
export function makeChrome() {
  const listeners: Listener[] = [];
  const sent: Sent[] = [];
  const state: { mode: 'hold' | 'throw'; thrown: unknown } = { mode: 'hold', thrown: undefined };
  const chrome = {
    i18n: { getUILanguage: (): string => 'en-US' },
    runtime: {
      id: EXT_ID,
      onMessage: {
        addListener(l: Listener): void {
          listeners.push(l);
        },
        removeListener(l: Listener): void {
          const at = listeners.indexOf(l);
          if (at >= 0) listeners.splice(at, 1);
        },
      },
      sendMessage(message: unknown): Promise<unknown> {
        if (state.mode === 'throw') throw state.thrown;
        return new Promise<unknown>((resolve, reject) => {
          sent.push({ message, resolve, reject });
        });
      },
    },
  };
  return {
    chrome,
    listeners,
    sent,
    state,
    /** The messages sent so far, in order. */
    messages: (): unknown[] => sent.map((s) => s.message),
    /** The worker's message to this frame: what every listener answered (sendResponse calls) and returned. */
    deliver(message: unknown, sender: unknown = { id: EXT_ID }): { replies: unknown[]; returned: unknown[] } {
      const replies: unknown[] = [];
      const returned: unknown[] = [];
      for (const l of [...listeners]) returned.push(l(message, sender, (reply?: unknown) => replies.push(reply)));
      return { replies, returned };
    },
  };
}

export interface HostView {
  host: FakeElement;
  kind: 'toast' | 'button';
  display: string;
  title: string;
  detail: string;
  button: FakeElement | null;
  /** The host's closed root still holds something: a host that Fetchly emptied is connected but not live. */
  live: boolean;
}

export const descendants = (node: FakeNode): FakeElement[] => node.children.flatMap((c) => [...(c instanceof FakeElement ? [c] : []), ...descendants(c)]);

/** Every host element (an element with a shadow root) that is connected to the document now, whatever its display. */
export function connectedHosts(doc: FakeDocument): HostView[] {
  return descendants(doc)
    .filter((el) => el.shadow !== null && el.isConnected)
    .map((host) => {
      const shadow = host.shadow as FakeShadowRoot;
      const inside = descendants(shadow);
      const button = inside.find((el) => el.tagName === 'button' && el.className !== 'close') ?? null;
      const title = inside.find((el) => el.className === 'title');
      const detail = inside.find((el) => el.className === 'detail');
      return { host, kind: button === null ? 'toast' : 'button', display: host.style.getPropertyValue('display'), title: title?.textContent ?? '', detail: detail?.textContent ?? '', button, live: shadow.children.length > 0 } as HostView;
    });
}

/** A host, its closed root and every element inside it, taken before something discards them (the nodes stay referenced after the root is emptied). */
export function snapshotOf(host: FakeElement): { host: FakeElement; root: FakeShadowRoot; controls: FakeElement[]; all: FakeNode[] } {
  const root = host.shadow as FakeShadowRoot;
  const controls = descendants(root);
  return { host, root, controls, all: [host, root, ...controls] };
}

/** How many listeners of any type are attached to these nodes in all. */
export const listenersAmong = (nodes: FakeNode[]): number => nodes.reduce((total, n) => total + n.listenerTotal(), 0);

/** The page: every global content.ts reads, installed with vi.stubGlobal. Undo with vi.unstubAllGlobals(). */
export function installPage(options: { top?: boolean; svg?: boolean } = {}) {
  const clock = new FakeClock();
  const doc = new FakeDocument({ svg: options.svg });
  doc.appendChild(doc.createElement(options.svg === true ? 'svg' : 'html'));
  const win = new FakeWindow();
  if (options.top === false) win.top = {};
  const c = makeChrome();
  const sheets = { fail: false, constructed: 0 };
  class FakeSheet {
    constructor() {
      sheets.constructed += 1;
    }
    replaceSync(): void {
      if (sheets.fail) throw new Error('the sheet cannot be made');
    }
  }
  class FakeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  const frames: (() => void)[] = [];
  const RealDate = Date;
  class FakeDate extends RealDate {
    static override now(): number {
      return clock.wallNow();
    }
  }
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('chrome', c.chrome);
  vi.stubGlobal('CSSStyleSheet', FakeSheet);
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.stubGlobal('MutationObserver', FakeObserver);
  vi.stubGlobal('getComputedStyle', () => ({ direction: 'ltr' }));
  vi.stubGlobal('requestAnimationFrame', (fn: () => void): number => frames.push(fn));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('setTimeout', clock.setTimer);
  vi.stubGlobal('clearTimeout', clock.clearTimer);
  vi.stubGlobal('performance', { now: clock.now });
  vi.stubGlobal('Date', FakeDate);
  return {
    clock,
    doc,
    win,
    chrome: c,
    sheets,
    faults: doc.faults,
    /** A second document (an iframe's), HTML, with a root element. Moving a node into it adopts the node. */
    otherDocument(): FakeDocument {
      const other = new FakeDocument();
      other.appendChild(other.createElement('html'));
      return other;
    },
    /** Runs the animation-frame callbacks queued so far (a callback may queue the next frame; it waits for the next call). */
    frame(): void {
      const run = frames.splice(0);
      for (const fn of run) fn();
    },
    /** A video of the page, in the document root. */
    addVideo(rect = { left: 100, top: 100, width: 640, height: 360 }): FakeElement {
      const video = doc.createElement('video');
      video.rect = rect;
      (doc.documentElement as FakeElement).appendChild(video);
      return video;
    },
  };
}
