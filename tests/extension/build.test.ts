/**
 * Task 1 and R2-7: the real build. extension/vite.config.mjs is run through vite's JS API into a temporary directory (never into
 * extension/dist), and on a mirrored copy of the sources for the negative cases.
 *
 * REQUIREMENT ON THE CONFIG (flagged in the report): the inline plugin must take the project root and the output directory from the
 * RESOLVED vite config (`configResolved`: `config.root`, `config.build.outDir`), not from `process.cwd()`, `import.meta.url` or a literal
 * `extension/dist`, so that an inline `root` and `build.outDir` redirect it. These specs pass those two options.
 *
 * A3c (T12): X13 and DV7. The build has two passes: extension/vite.config.mjs (pass 1: popup and worker, empties dist) and
 * extension/vite.content.config.mjs (pass 2: content.js, an IIFE, `emptyOutDir: false`). `npm run build:ext` runs both, so every case that
 * needs a complete dist runs both (`runBoth`). Planned flips of existing cases: the real build and the control build run both passes;
 * "the manifest names a file the build did not produce" now fails in the two-pass build (DV7 moved that check to pass 2, so pass 1 alone
 * cannot see content.js); the file list gains content.js; the collision rows gain content.js. New cases: content.js is a classic script
 * (it compiles with vm.Script, which rejects import and export), the pass-2 plugin, and the X21, X10 and X16 source checks on content.ts.
 *
 * REQUIREMENT ON THE PASS-2 CONFIG (the same as for pass 1): it takes its root and output directory from the RESOLVED config, so an inline
 * `root` and `build.outDir` redirect it: its one input is <root>/src/content.ts and its output is <outDir>/content.js. Its plugin is named
 * `fetchly-content-script`; its `generateBundle(options, bundle)` calls `this.error` when the chunk content.js has an import or export
 * statement; its `closeBundle` checks that every file the emitted manifest.json names (default_popup, service_worker and each content
 * script's js) exists in the output directory.
 *
 * Enumerations:
 *  - Files in a good two-pass build (5): manifest.json, popup.html, popup.js, service-worker.js, content.js (plus popup.css and shared
 *    chunks, nothing else but .js/.css/.html/.json); never a .map file.
 *  - Config values (section 2 row): root extension, entryFileNames and chunkFileNames [name].js, assetFileNames [name][extname], minify false,
 *    sourcemap false, modulePreload { polyfill: false }, an emitFile plugin with a closeBundle check.
 *  - R2-7 failures (all of that kind the build can see): an inline <script> body in popup.html; an on*= attribute in popup.html; a manifest
 *    that names a file the build did not produce (default_popup, service_worker).
 *  - Chunk-name collisions (Amendment 1, AM-6): rollup renames a colliding chunk (popup2.js) before closeBundle runs, so no input to a real
 *    build can reach a check there. The check is in the plugin `fetchly-extension-shell` (found in the default export's `plugins`), in its
 *    `generateBundle` hook, which uses only `this.error` and `this.emitFile`. The hook is called directly, after `configResolved`, with
 *    synthetic bundles: two entries plus a shared chunk (passes, emits manifest.json); a chunk popup2.js; a chunk service-worker2.js;
 *    popup.js with isEntry false; popup.js with name 'other'; service-worker.js with isEntry false (each throws).
 *  - Every negative case is the control build plus ONE change, and the control must pass first.
 *
 * A3c fix loop 1, NB-b (CHANGED RULE of the pass-2 plugin): its generateBundle hook also fails (this.error) on a DYNAMIC import expression
 * anywhere in content.js, not only on a static import or export at the start of a line: `import(` (also `import (`, `import` + a block
 * comment + `(`, `import` + newline + `(`) after code on the same line, in an arrow function, after a semicolon, in a template expression, with a
 * variable specifier. A classic script compiles with a dynamic import, so neither the line-start test nor `new Script()` sees it; the
 * emitted file must be self-contained. Not pinned: the characters `import(` inside a string or a comment, and a member named import
 * (`a.import(1)`) [CHANGED in fix loop 2, NB-3: both are now pinned as PASSING, see below]. Must still pass: an identifier that only CONTAINS
 * the word (reimport(1), importData(1), important(1), myimport(1)). `import.meta` (a syntax error in a classic script) keeps failing.
 *
 * A3c fix loop 2 (the CHANGED and NEW contracts of this file):
 *  NB-3 (CHANGED RULE of the pass-2 plugin; it REPLACES the text match of fix loop 1). The generateBundle hook no longer matches TEXT. It parses the
 *     emitted script with `this.parse(code)` (the plugin context of Rollup and Rolldown: these specs supply one backed by vite's parseSync that throws on a
 *     syntax error, and a real build uses the bundler's own) and calls `this.error` when the tree has an ImportExpression (a dynamic import, wherever the tree puts it), an
 *     ImportDeclaration or an Export* node (ExportNamedDeclaration, ExportDefaultDeclaration, ExportAllDeclaration). import.meta keeps failing
 *     (vm.Script rejects it); code that does not parse fails the build too, never passes. So now PINNED AS PASSING: the characters `import(` in a line
 *     comment, a block comment, a quoted string, the raw text of a template literal and a regular expression literal, and a member named import
 *     (`a.import(1)`, also with the dot at the end of the previous line). PINNED AS FAILING: a dynamic import right after an object spread
 *     (`{...a, b: import('x')}`), as or after a spread argument (also with the three dots at the end of the previous line), inside `${}`, after a
 *     comment or a string that holds `import(`, and a static import or any export. Cases of fix loop 1 that CHANGE: none (the 16 NB-b failing
 *     cases and the 6 controls stay as they are); `runHook` also gives the hook's `this` a `parse`, which the hook now needs. A real two-pass build
 *     whose content.ts holds inert `import(` text must build. When this.parse THROWS on code that compiles as a script (the three unparsable
 *     samples are also refused by the script compile, so they cannot tell), the hook fails the build: a parse failure never leaves the tree unchecked.
 *  F2 (CHANGED RULE for content.ts; it SUPERSEDES the R3 rule "ONE unconditional statement, the LAST statement of the listener"). Frame 0 answers
 *     { shown: true } only when it actually showed the toast or started tracking. The worker-message listener (registered by name, three
 *     parameters, as before):
 *       - calls contentModel.ackFor exactly once and binds the result (`const ack = ackFor(handled)`); the argument holds no literal, it is what the
 *         handling returned (the outcome of renderToast(...) or startTracking(...));
 *       - calls the reply function only as `reply(ack)`, and only under a guard that ack is defined (`if (ack !== undefined) reply(ack)`,
 *         `if (ack) reply(ack)`, `ack !== undefined && reply(ack)`, or `if (ack === undefined) return;` before it); no object literal is built in the
 *         listener any more (no `shown:` key);
 *       - computes ack AFTER the work (after every call of startTracking(, renderToast(, toastState.show( and pollLoop.start( in it) and calls
 *         startTracking( and a renderToast( or toastState.show( itself; a message it refuses still returns before anything is answered.
 *     content.ts also defines `function renderToast(view)`, which returns the string 'failed' where ensureToast() gave no host (after the call of
 *     ensureToast) and 'shown' where it showed the toast, and `function startTracking(requestId)`, which calls pollLoop.start( and then returns
 *     'tracking'. The value of renderToast(...) (or of toastState.show(...)) is USED, assigned or returned: `onChange: renderToast` drops it.
 *     The outcome variable handed to ackFor starts as 'failed' (or has no initial value) and is never assigned a literal afterwards, so a render that
 *     did not happen cannot be acknowledged. Where renderToast has a `dead` guard, it returns 'failed' (a dead script shows nothing).
 *     The mutation the old shape let pass: a toast that cannot be rendered (the sheet build or the adoption throws) was still answered { shown: true }.
 *     Superseded cases (each rewritten below): "every call of the reply function has exactly { shown: true } as its argument", "the answer comes
 *     after the toast is shown or the poll loop is started, and never for a message that is refused", "the reply is ONE unconditional statement, the
 *     last one at the top level". The refusal part of the second one (no answer before isWorkerSender and parseWorkerMessage) is kept.
 *  NB-4 (NEW). content.ts keeps the busy state of the button in a contentModel.createClickGate: one call, with setTimer, clearTimer and onBusy.
 *     onButtonClick takes `const token = <gate>.begin()`, returns when it is null, and passes the click's reply to `<gate>.settle(token, ...)`; a
 *     rejection still reaches onSendFailed({ how: 'rejected', ... }), a synchronous throw onSendFailed({ how: 'threw', ... }) (a dead context tears
 *     the script down whatever the click). Nothing else releases the button: no setTimeout that calls the busy setter, the function bound to `onBusy`
 *     is never called by name, `.disabled =` is written in one place only, and renderToast (frame 0's own toast) no longer re-enables the button itself:
 *     the worker's answer to the click, which also reaches frame 0 (R3), does, by the click's token. CHANGED cases: "the click handler maps the reply
 *     with clickReply ..." (the gate classifies the reply now) and the row "a call of clickReply" of the contains list (replaced by createClickGate).
 *  NB-5 (NEW). `mount()`, which builds both hosts, sets by setProperty(name, value, 'important') an explicit width, height, max-width, max-height,
 *     min-width, min-height, margin, padding, border and box-sizing, each with a value that does not size the host (width, height: auto, max-content,
 *     fit-content, min-content, initial, unset; max-width, max-height: none, initial, unset; min-width, min-height: 0, 0px, auto, initial, unset;
 *     margin, padding: 0, 0px, initial, unset; border: 0, 0px, none, 'medium none', initial, unset; box-sizing: content-box, border-box, initial,
 *     unset). Every setProperty call in content.ts has 'important' as its third argument and there is no `.style.x = ` assignment, so a page rule such
 *     as `div { width: 100% }` cannot make the host as large as the viewport (buttonPlace would then hide the button on a qualifying video).
 *
 * A3c fix loop 3 (the CHANGED and NEW contracts of this file; content.test.ts pins the BEHAVIOUR of the same content.ts rules by running it in a
 * fake page, which no source check can: an inverted condition, a cache that is checked but never dropped):
 *  G1, wiring (NEW). content.ts calls createPollLoop exactly once, and the object literal of that call holds `monoNow: <value>` and `wallNow: <value>`, both
 *     written inline (not a name defined elsewhere). ACCEPTED monoNow: `() => performance.now()` (also `window.performance` or `globalThis.performance`, any
 *     spacing) and `performance.now.bind(performance)`. NOT accepted: Date.now in any form, an alias (`monoNow: now`), anything added to the call
 *     (`performance.now() + 0`). ACCEPTED wallNow: an inline value that names Date.now and does not name performance (`() => Date.now()`). The rule is in the
 *     header of contentModel.test.ts (G1): E is measured on monoNow, the 120 000 ms check stays on the wall clock.
 *  G2 (NEW). A detached cached host is not reused. The two functions are found by name, and read with their comments blanked.
 *     ensureToast (cache variable `toastUi`) and ensureButton (cache variable `button`) each:
 *       - read `<cache>.host.isConnected` (`<cache>?.host.isConnected` also accepted), through the cache variable itself: NOT accepted are
 *         `document.contains(...)`, `getRootNode()`, an alias (`const cached = toastUi; cached.host.isConnected`), another variable's host;
 *       - make that read BEFORE the function's first `return` (a check after an early `return toastUi;` is the bug);
 *       - drop the cache with the statement `<cache> = null`, AFTER that read (a helper that does it is not accepted: the statement is in the function; a
 *         check that only returns null would never mount again), and call `mount(` AFTER both the read and the drop.
 *       ACCEPTED shapes: `if (toastUi !== null && !toastUi.host.isConnected) toastUi = null;` ahead of the old early return (with or without braces, or with `?.`);
 *       or `if (toastUi !== null) { if (toastUi.host.isConnected) return toastUi; toastUi = null; }`.
 *     renderToast does not read `toastUi` itself and placeButton does not read `button` itself (they get their host from ensureToast() and ensureButton() only,
 *     so the check cannot be bypassed); placeButton still calls ensureButton(). When mounting again fails renderToast returns 'failed' (the existing F2 check:
 *     `return 'failed'` after the call of ensureToast).
 *     startTracking: calls pollLoop.start( and then reads `pollLoop.running` (after it), and returns the string 'tracking' only from there on and the string
 *     'failed' otherwise: ACCEPTED `return pollLoop.running ? 'tracking' : 'failed';`, `if (!pollLoop.running) return 'failed'; return 'tracking';`, the same
 *     with `if (pollLoop.running) return 'tracking'; return 'failed';`, a variable read from pollLoop.running first, `pollLoop.running === true`. NOT accepted: the
 *     string 'tracking' or 'failed' named before the read, the read through an alias of the loop, and any use of `lastRender` or `renderToast` (the working
 *     toast's outcome must not decide: a track whose loop runs is acknowledged even when its working toast failed).
 *  NB-a (CHANGED). The real-output spec "content.js is a classic script" no longer matches the line-start text /^\s*(import|export)\b/mu; it checks the syntax tree
 *     (moduleNodeOf: the same walk as the pass-2 hook's) next to the vm.Script compile. The real two-pass build case with inert import( text gains a multi-line
 *     template literal whose lines START with `export` and `import`: the build passes, the lines are in the output at the start of a line (the control is not
 *     vacuous), and the tree has no module node. The hook gets seven controls of that kind (a template literal, an indented line, a block comment, a string
 *     continued over lines, a line comment): they all pass. Superseded: the line-start regex assertion of the real-output spec.
 *  NB-b (NEW). closeBundle must not replace the reason generateBundle failed with. FORM, driven with the plugin's own hooks (buildStart if it has one, then
 *     generateBundle, then closeBundle with NO arguments, which Rolldown calls even after a failed generateBundle): the plugin records the failure in its own
 *     state when generateBundle fails (before or by raising this.error, whatever the cause: a static or dynamic import, an export, import.meta, code that does
 *     not parse, a parse step that throws, a second chunk), and closeBundle returns without throwing while that record stands. The record is for ONE build:
 *     it is cleared by buildStart, by the start of the next generateBundle, or by the closeBundle that honoured it (the specs drain closeBundle before and after
 *     each case, so any of the three works); a build that generates fine has its manifest checked again, and a later failing build is quiet again. NOT accepted:
 *     closeBundle that relies on an argument (the specs pass none), a check switched off for good, a manifest check that is removed. The real two-pass build
 *     with a dynamic import in content.ts must fail with a message that names the dynamic import and does not mention the manifest.
 *
 * A3c fix loop 4 (H2 to H5; the CHANGED and NEW contracts of this file; content.test.ts pins the BEHAVIOUR of the same rules, and its header has the
 * full statement of H1 to H5). H1 is not pinned in this loop.
 *  H5, source (SUPERSEDES the R1 host form). The manifest matches standalone SVG documents, where `document.createElement('div')` makes no HTML element
 *     (no style, no attachShadow). The host is made in `mount()` with `document.createElementNS('http://www.w3.org/1999/xhtml', 'div')`: the first
 *     argument is exactly that string literal (any quote; `document.` before the call is optional), the second a string literal that is a plain
 *     lower-case tag with no hyphen and is not `style`. Every attachShadow is called on a variable that is declared with that call, or assigned from it
 *     (`const host = ...`, or `let host: HTMLElement | null = null;` and later `host = ...`, with an `as` cast after the call if wanted), and is never
 *     assigned from createElement (a host made with createElement('div') is NOT accepted any more); `mount()` calls createElementNS and does not call
 *     createElement at all (the host is the only element it makes). The R1 rules that stay: every createElement call takes a no-hyphen string literal (the elements inside the closed root: the
 *     toast's own div and button elements; the case now counts createElement and createElementNS calls together), no fetchly-button, fetchly-toast or
 *     customElements. SUPERSEDED: the R1 case "every attachShadow is called on a variable that was declared with createElement of div", and the
 *     NB-5 case "both hosts are built by mount() ... one createElement('div') there". The R1 case about createElement calls is CHANGED only in what it
 *     counts (both families, at least three calls in all).
 *  H5, renderToast (CHANGED RULE of the F2 case "renderToast reports a render failure"). It required the LAST `return 'failed'` of renderToast to come
 *     after ensureToast( and a `return 'shown'` to come after that one: it forbids the natural shape of "a render that throws gives failed", a try block
 *     that returns 'shown' followed by a catch that returns 'failed'. Now: a `return 'failed'` comes after the call of ensureToast( (the null host), and a
 *     `return 'shown'` comes after the FIRST such return; a later `return 'failed'` (a catch) is allowed. Superseded: the last-failure-return ordering.
 *  H3 (SUPERSEDES the fix loop 3 G2 form of ensureToast and ensureButton). `cacheProblems` now asks, for the cache variable C (`toastUi` in ensureToast,
 *     `button` in ensureButton), for three reads made through the cache variable itself, all BEFORE the function's first `return`:
 *       - `C.host.isConnected` (also `C?.host.isConnected`);
 *       - `C.host.ownerDocument` compared with `document` (`===`, `!==`, `==`, `!=`, either operand order);
 *       - `C.host.parentNode` (or `parentElement`) compared with `C.parent`, the element the host was mounted under, recorded in the cache entry
 *         (either operand order). WHICH PARENT: `document.documentElement` at the mount. NOT accepted: a comparison with `document.documentElement`
 *         itself, a read through an alias or a helper, another variable's host.
 *     Then, as before: the statement `C = null` AFTER all three reads (the drop is in the function, not in a helper; a check that only returns null
 *     would never mount again), and `mount(` after the drop. The discard of H2 (listeners, root, host) is pinned by behaviour only: any call placed
 *     before the drop does it. ACCEPTED shapes: `if (C !== null && !(C.host.isConnected && C.host.ownerDocument === document && C.host.parentNode ===
 *     C.parent)) { discard(C); C = null; }` ahead of the early return; the same as separate `||` terms, with `?.`, or with the operands reversed; or
 *     `if (C !== null) { if (<the three>) return C; discard(C); C = null; }`. SUPERSEDED: the five accepted forms of fix loop 3 (isConnected alone), the
 *     rejected-form rows that expected an accepted `isConnected`-only function (rewritten below), and the two real checks of ensureToast and ensureButton
 *     (same names, now under the new form).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Script } from 'node:vm';
import { RESTRICTED_HOSTS } from '../../extension/src/lib/edition';
import { build, parseSync } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CONFIG = join(ROOT, 'extension', 'vite.config.mjs');
const CONTENT_CONFIG = join(ROOT, 'extension', 'vite.content.config.mjs');
const TMP = mkdtempSync(join(tmpdir(), 'fetchly-a2-build-'));
afterAll(() => {
  // Only the directory this file created.
  rmSync(TMP, { recursive: true, force: true });
});

const BUILD_TIMEOUT = 120_000;
const names = (dir: string): string[] => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => statSync(join(dir, f)).isFile()).map((f) => f.split('\\').join('/')).sort();
const text = (dir: string, f: string): string => readFileSync(join(dir, f), 'utf8');

/**
 * NB-a: the tree check of an emitted script. The same walk as the pass-2 hook's (vite.content.config.mjs): the type of the first syntax-tree node of the
 * kinds that make a script a module or load one at run time (a dynamic import, an import declaration, any export), found by walking every own enumerable
 * value of every object and array; null when there is none. Comments and the text of strings, templates and regular expressions are not nodes, so a
 * template literal whose lines start with `export` or `import` is not a module. The text of a line is never what decides.
 */
const MODULE_NODES = new Set(['ImportExpression', 'ImportDeclaration', 'ExportNamedDeclaration', 'ExportDefaultDeclaration', 'ExportAllDeclaration']);
function moduleNodeOf(program: unknown): string | null {
  const stack: unknown[] = [program];
  const seen = new Set<unknown>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null || seen.has(node)) continue;
    seen.add(node);
    if (!Array.isArray(node) && MODULE_NODES.has((node as { type?: unknown }).type as string)) return (node as { type: string }).type;
    for (const value of Object.values(node)) if (typeof value === 'object' && value !== null) stack.push(value);
  }
  return null;
}

/** The ESTree Program of `code` (vite's parseSync, an Oxc parser, like the bundler's this.parse); throws on a syntax error. */
function programOf(code: string): unknown {
  const result = parseSync('content.js', code);
  if (result.errors.length > 0) throw new Error(`parse failed: ${String(result.errors[0]?.message)}`);
  return result.program;
}

/** Pass 1 of `root` into `outDir`, silent. */
const run = (root: string | undefined, outDir: string): Promise<unknown> =>
  build({ configLoader: 'native', configFile: CONFIG, ...(root ? { root } : {}), logLevel: 'silent', build: { outDir, emptyOutDir: true } });

/** Pass 2 (content.js) into the same `outDir`, which pass 1 made: it must not empty it. */
const run2 = (root: string | undefined, outDir: string): Promise<unknown> =>
  build({ configLoader: 'native', configFile: CONTENT_CONFIG, ...(root ? { root } : {}), logLevel: 'silent', build: { outDir, emptyOutDir: false } });

/** What `npm run build:ext` does: pass 1, then pass 2. Rejects when either does. */
const runBoth = async (root: string | undefined, outDir: string): Promise<void> => {
  await run(root, outDir);
  await run2(root, outDir);
};

/** A mirror of the sources: <mirror>/extension (without dist and node_modules) and <mirror>/src/shared, for the relative imports. */
let mirrorCount = 0;
function mirror(): string {
  mirrorCount += 1;
  const dir = join(TMP, `mirror-${mirrorCount}`);
  mkdirSync(dir, { recursive: true });
  cpSync(join(ROOT, 'extension'), join(dir, 'extension'), {
    recursive: true,
    filter: (src) => !/[\\/](dist|node_modules)([\\/]|$)/u.test(src.slice(join(ROOT, 'extension').length)),
  });
  cpSync(join(ROOT, 'src', 'shared'), join(dir, 'src', 'shared'), { recursive: true });
  return dir;
}

describe('extension/vite.config.mjs (section 2)', () => {
  let cfg = '';
  beforeAll(() => {
    cfg = readFileSync(CONFIG, 'utf8');
  });
  it('states the section 2 values', () => {
    expect(cfg).toMatch(/root\s*:/u);
    expect(cfg).toMatch(/entryFileNames\s*:\s*['"`]\[name\]\.js['"`]/u);
    expect(cfg).toMatch(/chunkFileNames\s*:\s*['"`]\[name\]\.js['"`]/u);
    expect(cfg).toMatch(/assetFileNames\s*:\s*['"`]\[name\]\[extname\]['"`]/u);
    expect(cfg).toMatch(/minify\s*:\s*false/u);
    expect(cfg).toMatch(/sourcemap\s*:\s*false/u);
    expect(cfg).toMatch(/modulePreload\s*:\s*\{\s*polyfill\s*:\s*false\s*\}/u);
    expect(cfg).toContain('emitFile');
    expect(cfg).toContain('closeBundle');
    expect(cfg).toContain('manifest.json');
  });

  it('has the two inputs: popup.html and src/service-worker.ts', () => {
    expect(cfg).toMatch(/popup\.html/u);
    expect(cfg).toMatch(/src\/service-worker\.ts/u);
  });
});

describe('extension/vite.content.config.mjs (X13, DV7)', () => {
  const cfg = (): string => readFileSync(CONTENT_CONFIG, 'utf8');
  it('is a classic-script build: IIFE format, one input src/content.ts, emptyOutDir false, the plugin fetchly-content-script', () => {
    expect(existsSync(CONTENT_CONFIG)).toBe(true);
    expect(cfg()).toMatch(/\biife\b/u);
    expect(cfg()).toMatch(/src\/content\.ts/u);
    expect(cfg()).toMatch(/emptyOutDir\s*:\s*false/u);
    expect(cfg()).toContain('fetchly-content-script');
    expect(cfg()).toContain('closeBundle');
    expect(cfg()).toContain('manifest.json');
  });

  it('writes content.js with a fixed name and no source map, as pass 1 writes its files', () => {
    expect(cfg()).toMatch(/content\.js|\[name\]\.js/u);
    expect(cfg()).toMatch(/sourcemap\s*:\s*false/u);
  });
});

describe('a real build of the extension (both passes)', () => {
  it('builds the store package with toolbar icons, top-frame UI and no passive or signed-in collection', async () => {
    const outDir = join(TMP, 'store');
    for (const configFile of [CONFIG, CONTENT_CONFIG]) {
      await build({ configFile, mode: 'store', configLoader: 'native', logLevel: 'silent',
        build: { outDir, emptyOutDir: configFile === CONFIG } });
    }
    const manifest = JSON.parse(text(outDir, 'manifest.json'));
    expect(manifest.permissions).toEqual(['contextMenus']);
    expect(manifest.host_permissions).toEqual(['http://127.0.0.1/*']);
    expect(manifest.content_scripts[0].all_frames).toBe(false);
    expect(manifest.content_scripts[0].exclude_matches).toEqual(RESTRICTED_HOSTS.map(host => '*://*.' + host + '/*'));
    const code = text(outDir, 'service-worker.js');
    expect(code).not.toMatch(/chrome\.(cookies|webRequest)|fetchly-candidates|onHeadersReceived/u);
    for (const size of [16, 32, 48, 128]) {
      const data = readFileSync(join(outDir, manifest.icons[size]));
      expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([size, size]);
    }
  }, BUILD_TIMEOUT);

  const out = join(TMP, 'dist');
  beforeAll(async () => {
    await runBoth(undefined, out);
  }, BUILD_TIMEOUT);

  it('holds manifest.json, popup.html, popup.js, service-worker.js and content.js, no source map, and only the expected scripts, styles, markup, manifest and icons', () => {
    const files = names(out);
    for (const f of ['manifest.json', 'popup.html', 'popup.js', 'service-worker.js', 'content.js']) expect(files, f).toContain(f);
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
    expect(files.filter((f) => !/\.(js|css|html|json)$/u.test(f)).sort()).toEqual(
      [16, 32, 48, 128].map((size) => 'icons/icon' + size + '.png').sort(),
    );
    // The two entry names are exact: nothing like popup-3f2a.js.
    expect(files.filter((f) => /^(popup|service-worker)[^/]*\.js$/u.test(f)).sort()).toEqual(['popup.js', 'service-worker.js']);
    expect(files.filter((f) => f.includes('/'))).toEqual([16, 32, 48, 128].map((n) => 'icons/icon' + n + '.png').sort());
  });

  it('emits manifest.json unchanged, byte for byte', () => {
    expect(readFileSync(join(out, 'manifest.json'))).toEqual(readFileSync(join(ROOT, 'extension', 'manifest.json')));
  });

  it('every file the manifest names is in the build, the content scripts\' files included', () => {
    const m = JSON.parse(text(out, 'manifest.json')) as { action: { default_popup: string }; background: { service_worker: string }; content_scripts: { js: string[] }[] };
    expect(existsSync(join(out, m.action.default_popup))).toBe(true);
    expect(existsSync(join(out, m.background.service_worker))).toBe(true);
    expect(m.content_scripts.length).toBeGreaterThan(0);
    for (const s of m.content_scripts) for (const f of s.js) expect(existsSync(join(out, f)), f).toBe(true);
  });

  // NB-a (fix loop 3): CHANGED. The last assertion was the line-start text match /^\s*(import|export)\b/mu, which rejects a preserved multi-line template
  // literal that holds a line starting with `export`. It is the syntax-tree check now, the one the pass-2 hook uses (moduleNodeOf).
  it('content.js is a classic script: it compiles as a script, its syntax tree has no import declaration, no export and no dynamic import (the tree, not a line of text)', () => {
    const code = text(out, 'content.js');
    expect(code.length).toBeGreaterThan(0);
    expect(() => new Script(code, { filename: 'content.js' })).not.toThrow();
    expect(moduleNodeOf(programOf(code))).toBeNull();
  });

  it('content.js is self-contained: it names no other file of the build', () => {
    const code = text(out, 'content.js');
    for (const f of names(out).filter((n) => n.endsWith('.js') && n !== 'content.js')) expect(code, f).not.toContain(`./${f}`);
  });

  it('content.js keeps the token logic out of the page: no proof label, no route, no Authorization, no pairingId', () => {
    const code = text(out, 'content.js');
    for (const s of ['fetchly-server-proof-v1', '/v1/', 'Authorization', 'pairingId', 'indexedDB']) expect(code, s).not.toContain(s);
  });

  it('content.js carries the worker-bound message names, the model\'s poll and the closed shadow root with an adopted sheet (X10, X15, X21)', () => {
    const code = text(out, 'content.js');
    for (const s of ['fetchly:handoff', 'fetchly:poll', 'adoptedStyleSheets', 'isTrusted']) expect(code, s).toContain(s);
    expect(code).toMatch(/mode\s*:\s*["']closed["']/u);
    expect(code).not.toMatch(/createElement\(\s*["'`]style["'`]/iu);
    expect(code).not.toMatch(/setAttribute\(\s*["'`]style["'`]/iu);
    expect(code).not.toMatch(/cssText/u);
  });

  it('is not minified: readable lines, the message names as plain strings', () => {
    for (const f of ['popup.js', 'service-worker.js']) {
      const lines = text(out, f).split('\n');
      expect(lines.length, f).toBeGreaterThan(30);
      expect(Math.max(...lines.map((l) => l.length)), f).toBeLessThan(400);
    }
    expect(text(out, 'service-worker.js')).toContain('fetchly:status');
    expect(text(out, 'popup.js')).toContain('fetchly:');
  });

  it('has no modulepreload polyfill', () => {
    for (const f of names(out).filter((n) => n.endsWith('.js'))) expect(text(out, f), f).not.toContain('relList');
  });

  it('emits a popup.html without an inline script body or an on*= attribute, whose script and stylesheet exist in the build', () => {
    const html = text(out, 'popup.html');
    for (const s of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/giu)) {
      expect(s[1]).toMatch(/\ssrc\s*=/iu);
      expect((s[2] ?? '').trim()).toBe('');
    }
    for (const t of html.matchAll(/<[a-z][a-z0-9-]*\b([^>]*)>/giu)) expect(t[1] ?? '').not.toMatch(/(^|[\s"'/])on[a-z]+\s*=/iu);
    const refs = [...html.matchAll(/\s(?:src|href)\s*=\s*["']([^"']+)["']/giu)].map((r) => (r[1] ?? '').replace(/^\.?\//u, ''));
    expect(refs).toContain('popup.js');
    expect(refs).toContain('icons/icon48.png');
    for (const r of refs) expect(existsSync(join(out, r)), r).toBe(true);
  });

  it('keeps the token logic out of the popup bundle and in the worker bundle', () => {
    const popup = names(out)
      .filter((n) => n.endsWith('.js') && n !== 'service-worker.js')
      .map((n) => text(out, n))
      .join('\n');
    for (const s of ['fetchly-server-proof-v1', '/v1/status', '/v1/hello', 'Authorization']) expect(popup, s).not.toContain(s);
    const worker = text(out, 'service-worker.js');
    for (const s of ['fetchly-server-proof-v1', '/v1/hello']) expect(worker, s).toContain(s);
  });

  it('contains no forbidden token in what it emits', () => {
    for (const f of names(out).filter((n) => n.endsWith('.js'))) {
      const t = text(out, f);
      for (const re of [/innerHTML/u, /outerHTML/u, /insertAdjacentHTML/u, /localStorage/u, /chrome\.storage/u, /onMessageExternal/u, /onConnectExternal/u]) expect(t, `${f} ${re}`).not.toMatch(re);
    }
  });
});

describe('the closeBundle check (R2-7) and the pass-2 checks (DV7): the control passes, and each single change fails the build', () => {
  it('control: an unchanged mirror builds in two passes', async () => {
    const m = mirror();
    await runBoth(join(m, 'extension'), join(m, 'out'));
    for (const f of ['manifest.json', 'popup.html', 'popup.js', 'service-worker.js', 'content.js']) expect(existsSync(join(m, 'out', f)), f).toBe(true);
  }, BUILD_TIMEOUT);

  it('DV7: pass 1 alone builds without content.js (it no longer checks the manifest\'s files, which now include content.js); pass 2 adds it and empties nothing', async () => {
    const m = mirror();
    await run(join(m, 'extension'), join(m, 'out'));
    expect(existsSync(join(m, 'out', 'content.js'))).toBe(false);
    const before = names(join(m, 'out'));
    await run2(join(m, 'extension'), join(m, 'out'));
    const after = names(join(m, 'out'));
    expect(after).toContain('content.js');
    expect(after.filter((f) => f !== 'content.js').sort()).toEqual(before);
  }, BUILD_TIMEOUT);

  const change = (file: string, edit: (t: string) => string): string => {
    const m = mirror();
    const p = join(m, 'extension', file);
    const before = readFileSync(p, 'utf8');
    const after = edit(before);
    expect(after, `the edit of ${file} changed nothing`).not.toBe(before);
    writeFileSync(p, after);
    return m;
  };
  // A3c flip: the whole build (both passes) must fail; which pass catches it is DV7's business (the manifest's files: pass 2).
  const fails = async (m: string): Promise<void> => {
    await expect(runBoth(join(m, 'extension'), join(m, 'out'))).rejects.toThrow();
  };

  it('an inline <script> body in popup.html', async () => {
    await fails(change('popup.html', (t) => t.replace(/<\/body\s*>/iu, '<script>void 0;</script></body>')));
  }, BUILD_TIMEOUT);

  it('an on*= attribute in popup.html', async () => {
    await fails(change('popup.html', (t) => t.replace(/<body\b/iu, '<body onload="void 0"')));
  }, BUILD_TIMEOUT);

  it('an onclick= attribute on a button', async () => {
    await fails(change('popup.html', (t) => t.replace(/<button\b/iu, '<button onclick="void 0"')));
  }, BUILD_TIMEOUT);

  it('a manifest whose default_popup names a file the build does not produce', async () => {
    await fails(change('manifest.json', (t) => t.replace('"popup.html"', '"missing.html"')));
  }, BUILD_TIMEOUT);

  it('a manifest whose service_worker names a file the build does not produce', async () => {
    await fails(change('manifest.json', (t) => t.replace('"service-worker.js"', '"worker-missing.js"')));
  }, BUILD_TIMEOUT);

  it('a manifest whose content script names a file the build does not produce (pass 2)', async () => {
    await fails(change('manifest.json', (t) => t.replace('"content.js"', '"content-missing.js"')));
  }, BUILD_TIMEOUT);

  it('a manifest with a second content script that names a missing file (every entry is checked, not only the first)', async () => {
    await fails(
      change('manifest.json', (t) => t.replace(/("content_scripts"\s*:\s*\[)/u, '$1{ "matches": ["http://*/*"], "js": ["second-missing.js"] }, ')),
    );
  }, BUILD_TIMEOUT);

  // A3c fix loop 2, NB-3: the REAL pass-2 hook, with the bundler's own this.parse, on a real build. The control is not vacuous: the text is
  // kept by the bundle (a string and a template are code of the output), so a text match on `import(` would fail this build.
  // NB-a (fix loop 3): CHANGED and extended. The content.ts below also holds a multi-line template literal with lines that START with `export` and
  // `import`: a preserved literal of that kind is not a module, the build must pass, and the output is judged by the syntax tree (moduleNodeOf), not by
  // a line-start text match (which would reject exactly this output).
  it('NB-3 and NB-a: a real two-pass build whose content.ts holds the text import( in comments, a string and a template literal, and a multi-line template literal with a line that starts with export, still builds', async () => {
    const inert = [
      '',
      "// import('./not-code.js') in a line comment",
      '/* import("./not-code.js") in a block comment */',
      "const inertText = [\"import('./not-code.js')\", 'import(\"./not-code.js\")', `import('./not-code.js') ${String(1)}`];",
      "document.documentElement.setAttribute('data-fetchly-inert', inertText.join(' '));",
      'const inertLines = `',
      'export const notCode = 1;',
      "import notCode from './not-code.js';",
      'export default notCode;',
      '`;',
      "document.documentElement.setAttribute('data-fetchly-inert-lines', inertLines);",
      '',
    ].join('\n');
    const m = change('src/content.ts', (t) => t + inert);
    await runBoth(join(m, 'extension'), join(m, 'out'));
    const code = text(join(m, 'out'), 'content.js');
    expect(code).toMatch(/import\(\s*['"\\]*\.\/not-code\.js/u);
    // The control is not vacuous: the lines are in the output, at the start of a line, where a line-start text match would see them.
    expect(code).toMatch(/^export const notCode = 1;\r?$/mu);
    expect(code).toMatch(/^import notCode from '\.\/not-code\.js';\r?$/mu);
    expect(code).toMatch(/^export default notCode;\r?$/mu);
    expect(moduleNodeOf(programOf(code)), 'the syntax tree has a module node').toBeNull();
    expect(() => new Script(code, { filename: 'content.js' })).not.toThrow();
  }, BUILD_TIMEOUT);

  // NB-b (fix loop 3): the REAL hook through a real build. A dynamic import that survives to content.js fails pass 2 in generateBundle. Rolldown then runs
  // closeBundle anyway, whose manifest check used to throw "the manifest names a file the build did not produce: content.js" and hide the real reason.
  it('NB-b: a real two-pass build with a dynamic import in content.ts fails with the REAL reason (a dynamic import), not with the manifest check that follows it', async () => {
    const m = change('src/content.ts', (t) => `${t}\nconst dynamicName = String(document.title);\nvoid import(dynamicName);\n`);
    const error = await runBoth(join(m, 'extension'), join(m, 'out')).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error, 'the build did not fail').not.toBeNull();
    const message = error instanceof Error ? error.message : String(error);
    expect(message, 'the real reason is gone').toMatch(/dynamic import/iu);
    expect(message, 'closeBundle\'s manifest check replaced the real reason').not.toMatch(/manifest/iu);
  }, BUILD_TIMEOUT);
});

// ---------------------------------------------------------------------------------------------
// X13/DV7: the pass-2 plugin's own check, through its generateBundle hook on synthetic bundles (a real build cannot be made to emit an
// import or export: an IIFE build errors or drops them first), the way AM-6 does it for the collisions of pass 1.

describe('the generateBundle hook of the plugin fetchly-content-script (X13): import or export in content.js fails the build', () => {
  interface ContentPlugin {
    name: string;
    configResolved?(config: { root: string; build: { outDir: string } }): void;
    generateBundle(this: unknown, options: unknown, bundle: Record<string, unknown>): void;
  }
  class BundleError extends Error {}
  let plugin: ContentPlugin | undefined;

  beforeAll(async () => {
    const mod = (await import(pathToFileURL(CONTENT_CONFIG).href)) as { default: { plugins?: unknown[] } };
    const all = (mod.default.plugins ?? []).flat(Infinity) as { name?: string }[];
    plugin = all.find((p) => p?.name === 'fetchly-content-script') as ContentPlugin | undefined;
  });

  const bundleOf = (code: string): Record<string, unknown> => ({ 'content.js': { type: 'chunk', fileName: 'content.js', name: 'content', isEntry: true, code } });
  /** NB-3: every code string the hook handed to this.parse, in order (a spec empties it itself). */
  const parsed: string[] = [];
  /** NB-3: a stand-in for the plugin context's this.parse (Rollup's and Rolldown's): the ESTree Program of the code, and it THROWS on a syntax error. */
  const parse = (input: string): unknown => {
    parsed.push(input);
    const result = parseSync('content.js', input);
    if (result.errors.length > 0) throw new Error(`parse failed: ${String(result.errors[0]?.message)}`);
    return result.program;
  };
  function runHook(code: string, parseWith: (input: string) => unknown = parse): void {
    if (!plugin) throw new Error('the plugin fetchly-content-script is not in the default export\'s plugins');
    plugin.configResolved?.({ root: join(ROOT, 'extension'), build: { outDir: 'dist' } });
    plugin.generateBundle.call({ error: (message: string): never => { throw new BundleError(message); }, emitFile: () => undefined, parse: parseWith }, {}, bundleOf(code));
  }

  const CLASSIC = "(function() {\n  'use strict';\n  var x = 1;\n  document.title = String(x);\n})();\n";

  it('the plugin is found by name and has a generateBundle hook', () => {
    expect(plugin?.name).toBe('fetchly-content-script');
    expect(typeof plugin?.generateBundle).toBe('function');
  });

  it('control: classic IIFE code passes', () => {
    expect(() => runHook(CLASSIC)).not.toThrow();
  });

  it.each([
    ['a static import of a module', "import { a } from './chunk.js';\n(function() {})();\n"],
    ['a bare import', "import './chunk.js';\n(function() {})();\n"],
    ['a default import', "import a from './chunk.js';\n(function() {})();\n"],
    ['an export list', '(function() {})();\nexport { x };\n'],
    ['an empty export', 'export {};\n(function() {})();\n'],
    ['a default export', 'export default 1;\n'],
    ['a named export', 'export const x = 1;\n'],
    ['an import after the code', "(function() {})();\nimport x from './c.js';\n"],
    ['an import indented', "  import x from './c.js';\n(function() {})();\n"],
  ])('%s fails through this.error', (_n, code) => {
    expect(() => runHook(code)).toThrow(BundleError);
    // Every case is the control plus ONE change: the control still passes after a failing run.
    expect(() => runHook(CLASSIC)).not.toThrow();
  });

  // NB-b: a DYNAMIC import is an expression, so it can sit anywhere. A classic script compiles with one, so only the hook can refuse it.
  it.each([
    ['a dynamic import after code on the same line', "(function() { var m = import('./chunk.js'); })();\n"],
    ['a dynamic import at the start of a line', "(function() {\n  import('./chunk.js');\n})();\n"],
    ['a dynamic import with a space before the parenthesis', "(function() { import ('./chunk.js'); })();\n"],
    ['a dynamic import with a comment before the parenthesis', "(function() { import/* x */('./chunk.js'); })();\n"],
    ['a dynamic import with a newline before the parenthesis', "(function() { import\n('./chunk.js'); })();\n"],
    ['a dynamic import after a semicolon', "var a = 1; import('./chunk.js');\n"],
    ['a dynamic import in an arrow function', "(function() { const f = () => import('./chunk.js'); f(); })();\n"],
    ['a dynamic import in a promise chain', "(function() { Promise.resolve().then(() => import('./chunk.js')); })();\n"],
    ['a dynamic import in a template expression', '(function() { var s = `${import(\'./chunk.js\')}`; })();\n'],
    ['a dynamic import with a variable specifier', "(function() { var n = './chunk.js'; import(n); })();\n"],
    ['a dynamic import after a return', "(function() { return import('./chunk.js'); })();\n"],
    ['a dynamic import in a condition', "(function() { if (a) import('./chunk.js'); })();\n"],
    ['a dynamic import as the very last text, with no newline', "(function() {})();import('./chunk.js')"],
    ['a dynamic import in the middle of a minified line', "(function(){var a=1,b=import('./c.js').then(function(){});})();\n"],
    ['a dynamic import with an options argument', "(function() { import('./chunk.js', { with: { type: 'json' } }); })();\n"],
    ['an import.meta (a syntax error in a classic script)', '(function() { var u = import.meta.url; })();\n'],
  ])('NB-b: %s fails through this.error', (_n, code) => {
    expect(() => runHook(code)).toThrow(BundleError);
    expect(() => runHook(CLASSIC)).not.toThrow();
  });

  it.each([
    ['reimport(1)', '(function() { function reimport(x) { return x; } reimport(1); })();\n'],
    ['importData(1)', '(function() { function importData(x) { return x; } importData(1); })();\n'],
    ['important(1)', '(function() { function important(x) { return x; } important(1); })();\n'],
    ['myimport (1) with a space', '(function() { function myimport(x) { return x; } myimport (1); })();\n'],
    ['an identifier named imported', '(function() { var imported = 1; imported += 1; })();\n'],
    ['importScripts-like text in a name', '(function() { function importScriptsLater() {} importScriptsLater(); })();\n'],
  ])('NB-b control: %s is not a dynamic import and passes', (_n, code) => {
    expect(() => runHook(code)).not.toThrow();
  });

  // A3c fix loop 2, NB-3: the hook parses the emitted script (this.parse) and judges the TREE, not the text.
  it('NB-3: the hook parses the emitted code with this.parse, once for the chunk, and hands it the whole code', () => {
    parsed.length = 0;
    runHook(CLASSIC);
    expect(parsed).toEqual([CLASSIC]);
  });

  it.each([
    ['a line comment on its own line', "(function() {\n  // import('./chunk.js')\n  var a = 1;\n})();\n"],
    ['a line comment at the end of a line of code', "(function() { var a = 1; // import('./chunk.js')\n})();\n"],
    ['a block comment', "(function() { /* import('./chunk.js') */ var a = 1; })();\n"],
    ['a block comment over several lines', "(function() {\n  /*\n   * import('./chunk.js')\n   */\n  var a = 1;\n})();\n"],
    ['a double-quoted string', '(function() { var s = "import(\'./chunk.js\')"; })();\n'],
    ['a single-quoted string', "(function() { var s = 'import(\"./chunk.js\")'; })();\n"],
    ['a string that holds import ( with a space', '(function() { var s = "import (x)"; })();\n'],
    ['a template literal\'s raw text', "(function() { var s = `import('./chunk.js')`; })();\n"],
    ['the raw text on both sides of a template expression', "(function() { var s = `import('./a.js') ${1} import('./b.js')`; })();\n"],
    ['a regular expression literal', '(function() { var r = /import\\(/; r.test("a"); })();\n'],
    ['a member named import', '(function() { var a = { import: function(x) { return x; } }; a.import(1); })();\n'],
    ['a member named import with the dot at the end of the previous line', '(function() { var a = { import: function(x) { return x; } }; a.\nimport(1); })();\n'],
    ['a member named import with the dot at the start of the next line', '(function() { var a = { import: function(x) { return x; } }; a\n.import(1); })();\n'],
    ['a property key named import', '(function() { var a = { import: 1 }; a.import = 2; })();\n'],
  ])('NB-3 control: %s holding the text import( is not a dynamic import and passes', (_n, code) => {
    expect(() => runHook(code)).not.toThrow();
  });

  it.each([
    ['right after an object spread', "(function() { var a = {}; var o = {...a, b: import('./chunk.js')}; })();\n"],
    ['right after an object spread, spaced like prettier', "(function() { var a = {}; var o = { ...a, b: import('./chunk.js') }; })();\n"],
    ['as the argument of a spread', "(function() { var o = [...import('./chunk.js')]; })();\n"],
    ['as the argument of an object spread', "(function() { var o = {...import('./chunk.js')}; })();\n"],
    ['as the argument of a spread in a call', "(function() { f(...import('./chunk.js')); })();\n"],
    ['after the three dots of a spread, with a newline between', "(function() { var o = [...\nimport('./chunk.js')]; })();\n"],
    ['after a spread argument in a call', "(function() { f(...[1], import('./chunk.js')); })();\n"],
    ['inside ${} of a template literal', "(function() { var s = `a ${import('./chunk.js')} b`; })();\n"],
    ['inside ${} next to raw text that holds import(', "(function() { var s = `import(x) ${import('./chunk.js')}`; })();\n"],
    ['at the start of a line after a method chain', "(function() { Promise.resolve()\n  .then(() => import('./chunk.js')); })();\n"],
    ['after a regular expression literal', "(function() { var r = /a/; import('./chunk.js'); })();\n"],
    ['after a division', "(function() { var n = 4 / 2; import('./chunk.js'); })();\n"],
    ['after a comment that holds import( text', "(function() { /* import(x) */ import('./chunk.js'); })();\n"],
    ['after a string that holds import( text', "(function() { var s = 'import(x)'; import('./chunk.js'); })();\n"],
    ['after a line comment that holds import( text', "(function() {\n  // import(x)\n  import('./chunk.js');\n})();\n"],
    ['with the member name import before it', '(function() { var a = { import: function(x) { return x; } }; a.import(1); import(\'./chunk.js\'); })();\n'],
    ['a static import', "import { a } from './chunk.js';\n(function() {})();\n"],
    ['a static import next to inert import( text', "// import('x')\nimport './chunk.js';\n(function() {})();\n"],
    ['an export *', "export * from './chunk.js';\n(function() {})();\n"],
    ['an exported function', 'export default function f() {}\n'],
    ['an export list', '(function() {})();\nexport { x };\n'],
  ])('NB-3: %s fails through this.error', (_n, code) => {
    expect(() => runHook(code)).toThrow(BundleError);
    // Every case is the control plus ONE change: the control still passes after a failing run.
    expect(() => runHook(CLASSIC)).not.toThrow();
  });

  it.each([['a stray token', 'var = ;\n'], ['an unclosed function', '(function() {\n'], ['an unterminated string', 'var s = "abc;\n']])(
    'NB-3: code that does not parse (%s) fails the build, it is never waved through',
    (_n, code) => {
      expect(() => runHook(code)).toThrow();
    },
  );

  // The three cases above are also refused by the script compile that the hook keeps for import.meta, so they cannot show that a parse failure
  // is reported by the parse step. Code that compiles as a script and whose this.parse throws can: a swallowed parse failure would leave the tree
  // unchecked, and a dynamic import in it would go through.
  it('NB-3: when this.parse throws on code that compiles as a script, the hook fails the build (a parse failure never leaves the tree unchecked)', () => {
    const refuse = (): never => {
      throw new Error('parse failed');
    };
    expect(() => runHook(CLASSIC, refuse)).toThrow();
    expect(() => runHook("(function() { import('./chunk.js'); })();\n", refuse)).toThrow();
    expect(() => runHook(CLASSIC), 'the control still passes after the failing runs').not.toThrow();
  });

  // NB-a (fix loop 3): a LINE of text that starts with import or export is not a module statement; the tree decides. These pass the hook (they are what a
  // line-start text match would wrongly reject).
  it.each([
    ['a multi-line template literal with a line that starts with export', "(function() {\n  var s = `a\nexport const x = 1;\nb`;\n})();\n"],
    ['a multi-line template literal with a line that starts with import', "(function() {\n  var s = `a\nimport x from './c.js';\nb`;\n})();\n"],
    ['a template literal whose every line starts with export or import', "(function() { var s = `\nexport default 1;\nimport './c.js';\nexport * from './c.js';\n`; })();\n"],
    ['a template literal with an indented line that starts with export', "(function() { var s = `a\n   export const x = 1;\nb`; })();\n"],
    ['a block comment with lines that start with export and import', "(function() {\n/*\nexport default 1;\nimport x from './c.js';\n*/\nvar a = 1; })();\n"],
    ['a string continued over lines whose continuation starts with export', "(function() { var s = 'a\\\nexport const x = 1;'; })();\n"],
    ['a line comment that starts with export', '(function() {\n// export const x = 1;\nvar a = 1; })();\n'],
  ])('NB-a control: %s is not a module statement and passes', (_n, code) => {
    expect(() => runHook(code)).not.toThrow();
    expect(moduleNodeOf(programOf(code)), 'the helper tree check disagrees with the hook').toBeNull();
  });

  describe('the tree check of the specs (NB-a: moduleNodeOf, the same walk as the hook\'s), so that the real-output assertions cannot pass vacuously', () => {
    it.each([
      ['a static import', "import x from './c.js';\n", 'ImportDeclaration'],
      ['a bare import', "import './c.js';\n", 'ImportDeclaration'],
      ['an export list', 'var x = 1;\nexport { x };\n', 'ExportNamedDeclaration'],
      ['a named export', 'export const x = 1;\n', 'ExportNamedDeclaration'],
      ['a default export', 'export default 1;\n', 'ExportDefaultDeclaration'],
      ['an export *', "export * from './c.js';\n", 'ExportAllDeclaration'],
      ['a dynamic import', "(function() { import('./c.js'); })();\n", 'ImportExpression'],
      ['a dynamic import in a template expression', '(function() { var s = `${import(\'./c.js\')}`; })();\n', 'ImportExpression'],
    ])('finds %s', (_n, code, type) => {
      expect(moduleNodeOf(programOf(code))).toBe(type);
    });

    it.each([
      ['classic IIFE code', CLASSIC],
      ['a template literal with lines that start with export and import', "var s = `\nexport const x = 1;\nimport y from './c.js';\n`;\n"],
      ['a comment and a string that hold import(', "// import('x')\nvar s = \"import('x')\";\n"],
      ['a member named import', 'var a = { import: function(x) { return x; } };\na.import(1);\n'],
    ])('finds nothing in %s', (_n, code) => {
      expect(moduleNodeOf(programOf(code))).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------------------------
// NB-b (A3c fix loop 3): closeBundle must not replace the reason generateBundle failed with. Rolldown runs closeBundle even after generateBundle failed;
// its manifest check then threw "the manifest names a file the build did not produce: content.js" (content.js was never written) and hid the real
// reason, for instance a dynamic import.
describe('NB-b: the plugin fetchly-content-script\'s closeBundle after a failed generateBundle (the plugin\'s own hooks, driven the way Rolldown drives them)', () => {
  interface ContentPlugin {
    name: string;
    configResolved?(config: { root: string; build: { outDir: string } }): void;
    buildStart?(this: unknown): void;
    generateBundle(this: unknown, options: unknown, bundle: Record<string, unknown>): void;
    closeBundle?(this: unknown): void;
  }
  class BundleError extends Error {}
  let plugin: ContentPlugin | undefined;
  const CLASSIC = "(function() {\n  'use strict';\n  var x = 1;\n  document.title = String(x);\n})();\n";
  const parse = (input: string): unknown => programOf(input);
  const refuse = (): never => {
    throw new Error('parse failed');
  };
  const self = (parseWith: (input: string) => unknown = parse) => ({
    error: (message: string): never => {
      throw new BundleError(message);
    },
    emitFile: () => undefined,
    parse: parseWith,
  });
  const bundleOf = (code: string): Record<string, unknown> => ({ 'content.js': { type: 'chunk', fileName: 'content.js', name: 'content', isEntry: true, code } });

  beforeAll(async () => {
    const mod = (await import(pathToFileURL(CONTENT_CONFIG).href)) as { default: { plugins?: unknown[] } };
    const all = (mod.default.plugins ?? []).flat(Infinity) as { name?: string }[];
    plugin = all.find((p) => p?.name === 'fetchly-content-script') as ContentPlugin | undefined;
  });

  // The plugin object is shared by every spec of this file: let a closeBundle that is still owed to an earlier failed generateBundle run first (it is what
  // Rolldown does after every build), so that these specs do not depend on how the plugin clears its record.
  const drain = (): void => {
    try {
      plugin?.closeBundle?.call(self());
    } catch {
      // The manifest check of whatever directory the last build used: not what these specs are about.
    }
  };
  beforeEach(drain);
  afterEach(drain);

  /** An output directory with the extension's manifest.json and, when `complete`, every file it names (empty files). */
  function outDir(complete: boolean): string {
    const dir = mkdtempSync(join(TMP, 'close-'));
    const manifest = readFileSync(join(ROOT, 'extension', 'manifest.json'));
    writeFileSync(join(dir, 'manifest.json'), manifest);
    const m = JSON.parse(manifest.toString('utf8')) as { action: { default_popup: string }; background: { service_worker: string }; content_scripts: { js: string[] }[] };
    if (complete) cpSync(join(ROOT, 'extension', 'icons'), join(dir, 'icons'), { recursive: true });
    if (complete) for (const f of [m.action.default_popup, m.background.service_worker, ...m.content_scripts.flatMap((s) => s.js)]) writeFileSync(join(dir, f), '');
    return dir;
  }

  /** One build as Rolldown drives it: buildStart (if the plugin has one), generateBundle, then closeBundle, which runs even when generateBundle failed. */
  function build(bundle: Record<string, unknown>, dir: string, parseWith: (input: string) => unknown = parse): { generate: unknown; close: unknown } {
    if (!plugin) throw new Error('the plugin fetchly-content-script is not in the default export\'s plugins');
    plugin.configResolved?.({ root: join(ROOT, 'extension'), build: { outDir: dir } });
    const ctx = self(parseWith);
    plugin.buildStart?.call(ctx);
    let generate: unknown = null;
    let close: unknown = null;
    try {
      plugin.generateBundle.call(ctx, {}, bundle);
    } catch (error) {
      generate = error;
    }
    try {
      plugin.closeBundle?.call(ctx);
    } catch (error) {
      close = error;
    }
    return { generate, close };
  }

  it('control: a build that generates fine and whose manifest names a file that is missing still fails in closeBundle (the manifest check is not removed)', () => {
    const { generate, close } = build(bundleOf(CLASSIC), outDir(false));
    expect(generate).toBeNull();
    expect(close).toBeInstanceOf(Error);
    expect((close as Error).message).toMatch(/manifest/iu);
  });

  it('control: a build that generates fine and whose manifest names only files that exist passes', () => {
    const { generate, close } = build(bundleOf(CLASSIC), outDir(true));
    expect(generate).toBeNull();
    expect(close).toBeNull();
  });

  it.each([
    ['a dynamic import', bundleOf("(function() { var n = './c.js'; import(n); })();\n"), undefined],
    ['a static import', bundleOf("import x from './c.js';\n(function() {})();\n"), undefined],
    ['an export', bundleOf('export const x = 1;\n(function() {})();\n'), undefined],
    ['an import.meta (it does not compile as a classic script)', bundleOf('(function() { var u = import.meta.url; })();\n'), undefined],
    ['code that does not parse', bundleOf('var = ;\n'), undefined],
    ['a parse step that throws', bundleOf(CLASSIC), refuse],
    ['a second chunk (pass 2 emits only content.js)', { ...bundleOf(CLASSIC), 'other.js': { type: 'chunk', fileName: 'other.js', name: 'other', isEntry: false, code: '' } }, undefined],
  ] as [string, Record<string, unknown>, ((input: string) => unknown) | undefined][])(
    'generateBundle fails on %s: the build\'s error is generateBundle\'s own, and closeBundle adds none (although the manifest names a file that is missing)',
    (_n, bundle, parseWith) => {
      const { generate, close } = build(bundle, outDir(false), parseWith);
      expect(generate, 'generateBundle did not fail').toBeInstanceOf(Error);
      expect(close, 'closeBundle replaced the reason generateBundle failed with').toBeNull();
    },
  );

  it('the reason of a dynamic import is the one that is left: its message names the dynamic import, and closeBundle\'s manifest message is not in its place', () => {
    const { generate, close } = build(bundleOf("(function() { var n = './c.js'; import(n); })();\n"), outDir(false));
    expect((generate as Error).message).toMatch(/dynamic import/iu);
    expect(close).toBeNull();
  });

  // The record is for one build. A plugin that switched its manifest check off for good after one failure would pass the specs above.
  it('the failure is remembered for ONE build: the next build, which generates fine, has its manifest checked again; a later failing build is quiet again', () => {
    const dir = outDir(false);
    const bad = build(bundleOf("(function() { import('./c.js'); })();\n"), dir);
    expect(bad.generate).toBeInstanceOf(Error);
    expect(bad.close).toBeNull();
    const good = build(bundleOf(CLASSIC), dir);
    expect(good.generate).toBeNull();
    expect(good.close, 'a failure of an earlier build switched the manifest check off for good').toBeInstanceOf(Error);
    const bad2 = build(bundleOf("(function() { import('./c.js'); })();\n"), dir);
    expect(bad2.generate).toBeInstanceOf(Error);
    expect(bad2.close, 'the failure of the third build was not remembered').toBeNull();
    const complete = build(bundleOf(CLASSIC), outDir(true));
    expect(complete.generate).toBeNull();
    expect(complete.close).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Amendment 1 (AM-6): the chunk-name collision check, through the plugin's generateBundle hook.

describe('the generateBundle hook of the plugin fetchly-extension-shell (AM-6): chunk-name collisions on synthetic bundles', () => {
  interface ShellPlugin {
    name: string;
    configResolved(config: { root: string; build: { outDir: string } }): void;
    buildStart?(): void;
    generateBundle(this: unknown, options: unknown, bundle: Record<string, unknown>): void;
    closeBundle(): void;
  }
  class BundleError extends Error {}
  let plugin: ShellPlugin | undefined;

  beforeAll(async () => {
    const mod = (await import(pathToFileURL(CONFIG).href)) as { default: { plugins?: unknown[] } };
    const all = (mod.default.plugins ?? []).flat(Infinity) as { name?: string }[];
    plugin = all.find((p) => p?.name === 'fetchly-extension-shell') as ShellPlugin | undefined;
  });

  const entry = (fileName: string, name: string, isEntry = true): Record<string, unknown> => ({ type: 'chunk', fileName, name, isEntry });
  const GOOD: Record<string, unknown> = {
    'popup.js': entry('popup.js', 'popup'),
    'service-worker.js': entry('service-worker.js', 'service-worker'),
    'shared.js': entry('shared.js', 'shared', false),
    'popup.css': { type: 'asset', fileName: 'popup.css' },
  };
  const bundleWith = (extra: Record<string, unknown>): Record<string, unknown> => ({ ...GOOD, ...extra });

  /** Runs the hook with only `this.error` (which throws, like rollup's) and `this.emitFile`; returns what it emitted. */
  function run(bundle: Record<string, unknown>, outDir = 'dist'): { fileName?: unknown; source?: unknown }[] {
    if (!plugin) throw new Error('the plugin fetchly-extension-shell is not in the default export\'s plugins');
    const emitted: { fileName?: unknown; source?: unknown }[] = [];
    plugin.configResolved({ root: join(ROOT, 'extension'), build: { outDir } });
    plugin.buildStart?.();
    plugin.generateBundle.call(
      {
        error: (message: string): never => {
          throw new BundleError(message);
        },
        emitFile: (file: { fileName?: unknown; source?: unknown }): void => {
          emitted.push(file);
        },
      },
      {},
      bundle,
    );
    return emitted;
  }

  it('the plugin is found by its name in the default export\'s plugins, and has the hooks', () => {
    expect(plugin?.name).toBe('fetchly-extension-shell');
    expect(typeof plugin?.configResolved).toBe('function');
    expect(typeof plugin?.generateBundle).toBe('function');
  });

  it('control: two entries plus a shared chunk pass and emit manifest.json (the manifest of the extension folder, unchanged)', () => {
    const emitted = run(GOOD);
    expect(emitted.filter((f) => f.fileName === 'manifest.json')).toHaveLength(1);
    const manifest = emitted.find((f) => f.fileName === 'manifest.json');
    expect(Buffer.from(manifest?.source as Uint8Array)).toEqual(readFileSync(join(ROOT, 'extension', 'manifest.json')));
  });

  it.each([
    ['a chunk popup2.js', bundleWith({ 'popup2.js': entry('popup2.js', 'popup', false) })],
    ['a chunk service-worker2.js', bundleWith({ 'service-worker2.js': entry('service-worker2.js', 'service-worker', false) })],
    ['popup.js with isEntry: false', bundleWith({ 'popup.js': entry('popup.js', 'popup', false) })],
    ['popup.js with name "other"', bundleWith({ 'popup.js': entry('popup.js', 'other') })],
    ['service-worker.js with isEntry: false', bundleWith({ 'service-worker.js': entry('service-worker.js', 'service-worker', false) })],
    // A3c (DV7): the collision list gains content.js, the file pass 2 writes into the same directory.
    ['a chunk content.js that is not an entry (pass 2 owns that name)', bundleWith({ 'content.js': entry('content.js', 'content', false) })],
    ['a chunk content2.js (a renamed collision with pass 2\'s content.js)', bundleWith({ 'content2.js': entry('content2.js', 'content', false) })],
  ] as [string, Record<string, unknown>][])('%s: the hook throws through this.error', (_n, bundle) => {
    expect(() => run(bundle)).toThrow(BundleError);
  });

  it('every case above is the control bundle plus ONE change: the control still passes after each failing run', () => {
    expect(() => run(bundleWith({ 'popup2.js': entry('popup2.js', 'popup', false) }))).toThrow(BundleError);
    expect(() => run(GOOD)).not.toThrow();
  });

  it('preserves the collision error on a clean output directory and checks popup safety again on the next build', () => {
    const outDir = mkdtempSync(join(TMP, 'shell-collision-'));
    const collision = bundleWith({ 'popup2.js': entry('popup2.js', 'popup', false) });
    expect(() => run(collision, outDir)).toThrow(/collides.*popup2\.js/u);
    expect(() => plugin!.closeBundle()).not.toThrow();

    run(GOOD, outDir);
    expect(() => plugin!.closeBundle()).toThrow(/popup\.html/u);
    writeFileSync(join(outDir, 'popup.html'), '<script src="popup.js">unsafe()</script>');
    run(GOOD, outDir);
    expect(() => plugin!.closeBundle()).toThrow(/inline script body/u);
  });
});

// ---------------------------------------------------------------------------------------------
// X21 (and the parts of X10, X15 and X16 that only the DOM glue can show): source checks on extension/src/content.ts. Its behaviour is
// covered by the manual rows of plan section 9 (1, 4, 9, 18, 19, 21, 22); the logic it calls is covered by contentModel.test.ts.
//
// TEST CONTRACT for extension/src/content.ts. It MUST NOT contain: innerHTML, outerHTML, insertAdjacentHTML, cssText, createElement
// with the argument style (single, double or back quote), setAttribute with the argument style (any of the three quotes). It MUST
// contain: adoptedStyleSheets, replaceSync, `new CSSStyleSheet`, attachShadow with mode closed, setProperty (geometry and visibility of
// the hosts: position, top, left, z-index, display), isTrusted (the click), textContent (every text), MutationObserver,
// ResizeObserver, loadedmetadata, requestAnimationFrame, an addEventListener for pagehide, fullscreenElement or a fullscreenchange
// listener, a top-frame test (window.top, window.parent or frameElement: the toast host exists in frame 0 only), the message name
// fetchly:handoff, pick (the language of the toast: dir and lang are set), the value auto (the message
// below a title has dir="auto"), and it MUST use the model rather than restate it, by calling createPollLoop, createToastState,
// chooseVideo, parseWorkerMessage, isWorkerSender and sendFailure or clickAction (an import alone does not count).
//
// A3c fix loop 1: NEW RULES for content.ts (each one is a source check below, on the source with its comments blanked, so that a comment
// cannot satisfy a check; the checks find a function by its NAME and read its body):
//  R1 (BLOCKING). A page can register `fetchly-button` and `fetchly-toast` as custom elements and get its own class, which can reach the
//     closed shadow root. Both hosts are plain `div` elements. So: every createElement call in content.ts has, as its one argument, a
//     string LITERAL that is a plain tag name with no hyphen (a variable or a hyphenated name fails: `createElement(tag)` is not allowed,
//     the check must be able to see the name); every attachShadow call is made on a variable that was declared as
//     `createElement('div')`; no string literal 'fetchly-button' or 'fetchly-toast' is left; no `customElements`.
//  R3 (BLOCKING). Frame 0's listener for the worker's messages is registered BY NAME (`chrome.runtime.onMessage.addListener(name)`), the
//     function takes THREE parameters (message, sender, <sendResponse>), and it answers a toast and a track with exactly
//     `<sendResponse>({ shown: true })` (every call of that parameter has exactly that argument), after it has shown the toast or started the
//     poll loop (the last reply comes after `pollLoop.start(` and after the last `toastState.show(`), and never for a message it refuses
//     (the first reply comes after the calls of `isWorkerSender(` and `parseWorkerMessage(`). The reply is ONE call, an unconditional
//     statement, the LAST statement at the top level of the listener's body (after the `if`/`else` that shows the toast or starts the loop),
//     so that a toast and a track are both answered; replying in each branch is deliberately not accepted, because a source check cannot
//     see a branch that lacks its reply any other way. The clicking frame's handler, the function
//     `onButtonClick`, maps the reply with clickReply(...): 'shown' calls setBusy(false); anything else goes to onSendFailed(...) (the 5 s timer).
//  NB-c. The handlers registered with addEventListener for 'loadedmetadata' and for 'pagehide' are named functions whose first statement
//     is `if (!<event>.isTrusted) return;` (before any scan, schedule, poll-loop or toast call). The metadata handler asks for a scan
//     only through scheduleScan() (no direct scan() call), so a metadata event triggers at most one scan per SCAN_DELAY_MS (`const
//     SCAN_DELAY_MS = 500`): scheduleScan returns at once when scanTimer !== null and arms setTimeout(..., SCAN_DELAY_MS) otherwise; the
//     MutationObserver callback goes through scheduleScan too; and scan() has no other caller than scheduleScan's timer and the
//     start-up scan.
//  NB-d. placeButton calls buttonPlace(box, viewport, { width: offsetWidth, height: offsetHeight }, direction) (contentModel.test.ts), reads
//     both offsetWidth and offsetHeight of the host, passes the video's computed direction (the word rtl appears), and hides the button
//     (hideButton) when buttonPlace gives null: hideButton is called at least twice in placeButton (no video, no room).

/** The source with every comment blanked (`code`), and with the content of every string blanked too (`skeleton`); same length, same indexes. */
function blankSource(src: string): { code: string; skeleton: string } {
  const code: string[] = [];
  const skeleton: string[] = [];
  const keep = (ch: string, sk: string): void => {
    code.push(ch);
    skeleton.push(sk);
  };
  const blank = (ch: string): string => (ch === '\n' || ch === '\r' ? ch : ' ');
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') {
        keep(blank(src[i] as string), blank(src[i] as string));
        i += 1;
      }
      continue;
    }
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      for (; i < stop; i += 1) keep(blank(src[i] as string), blank(src[i] as string));
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      keep(c, c);
      i += 1;
      while (i < src.length && src[i] !== c) {
        const ch = src[i] as string;
        keep(ch, blank(ch));
        i += 1;
        if (ch === '\\' && i < src.length) {
          keep(src[i] as string, blank(src[i] as string));
          i += 1;
        }
      }
      if (i < src.length) {
        keep(c, c);
        i += 1;
      }
      continue;
    }
    keep(c, c);
    i += 1;
  }
  return { code: code.join(''), skeleton: skeleton.join('') };
}

/** The index of the bracket that closes the one at `open`, in a skeleton (no brackets hide in strings or comments). */
function closeOf(skeleton: string, open: number, a: string, b: string): number {
  let depth = 0;
  for (let i = open; i < skeleton.length; i += 1) {
    if (skeleton[i] === a) depth += 1;
    else if (skeleton[i] === b) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * The `{` that opens the body of a function whose parameter list closes at `close`: the first `{` outside parentheses and brackets, so that a return type
 * such as `(Mounted & { el: HTMLButtonElement }) | null` (G2: ensureButton) does not pass for the body. -1 when a `;` or `}` comes first (an expression body).
 */
function bodyBrace(skeleton: string, close: number): number {
  let depth = 0;
  for (let i = close + 1; i < skeleton.length; i += 1) {
    const c = skeleton[i];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (depth === 0 && c === '{') return i;
    else if (depth === 0 && (c === ';' || c === '}')) return -1;
  }
  return -1;
}

/** A function found by name: `function name(...)` or `const name = (...) =>`, with a block body. null when it is not there. */
function functionOf(src: { code: string; skeleton: string }, name: string): { params: string; body: string } | null {
  const re = new RegExp(`function\\s+${name}\\s*\\(|(?:const|let|var)\\s+${name}\\s*(?::[^=;]*)?=\\s*(?:async\\s*)?(?:function\\s*)?\\(`, 'u');
  const m = re.exec(src.skeleton);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const close = closeOf(src.skeleton, open, '(', ')');
  if (close < 0) return null;
  const brace = bodyBrace(src.skeleton, close);
  if (brace < 0) return null;
  const end = closeOf(src.skeleton, brace, '{', '}');
  if (end < 0) return null;
  return { params: src.code.slice(open + 1, close), body: src.code.slice(brace + 1, end) };
}

/** Splits a parameter list at its top-level commas. */
function splitParams(params: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < params.length; i += 1) {
    const c = params[i] as string;
    if (c === '=' && params[i + 1] === '>') {
      cur += '=>';
      i += 1;
      continue;
    }
    if ('([{<'.includes(c)) depth += 1;
    if (')]}>'.includes(c)) depth -= 1;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

/**
 * F2: what is wrong with how a worker-message listener acknowledges (an empty list when it has the form of the contract in the header). `fn` is the
 * listener: its parameter list and its body, comments blanked. The checks: ackFor( exactly once, bound to a variable, its argument no literal, it
 * comes after the work (startTracking(, renderToast(, toastState.show(, pollLoop.start( ), the listener calls startTracking( and a renderToast( or
 * toastState.show(, and the reply function is called only as reply(<that variable>), each call under a guard that the variable is defined.
 */
function ackProblems(fn: { params: string; body: string }): string[] {
  const problems: string[] = [];
  const reply = /^(\w+)/u.exec(splitParams(fn.params)[2] ?? '')?.[1] ?? '';
  if (reply === '') return ['the listener has no third parameter: the reply function'];
  const inner = blankSource(fn.body);
  const acks = [...inner.skeleton.matchAll(/\backFor\s*\(/gu)];
  if (acks.length !== 1) return [`ackFor( is called ${acks.length} times in the listener, it must be exactly once`];
  const at = (acks[0] as RegExpMatchArray).index as number;
  const open = inner.skeleton.indexOf('(', at);
  const close = closeOf(inner.skeleton, open, '(', ')');
  if (close < 0) return ['ackFor( is not closed'];
  const argCode = inner.code.slice(open + 1, close).trim();
  const argSkeleton = inner.skeleton.slice(open + 1, close);
  const bound = /(?:const|let)\s+(\w+)\s*(?::[^=;]+)?=\s*$/u.exec(inner.skeleton.slice(0, at));
  if (!bound) problems.push('the result of ackFor( is not bound (const ack = ackFor(handled))');
  const ack = bound?.[1] ?? '';
  if (argCode === '' || /['"`]/u.test(argSkeleton) || /\b(?:true|false|null|undefined)\b/u.test(argSkeleton) || /^\d/u.test(argCode)) {
    problems.push(`the argument of ackFor( is a constant or missing (${argCode}): it must be what the handling returned`);
  }
  // The outcome variable is fail-closed: declared with the default 'failed' (or none), and never assigned a literal afterwards.
  if (/^[A-Za-z_$][\w$]*$/u.test(argCode)) {
    const declared = new RegExp(`(?:let|const|var)\\s+${argCode}\\s*(?::[^=;]+)?=\\s*(['"\`])(\\w*)\\1`, 'u').exec(inner.code);
    if (declared && declared[2] !== 'failed') problems.push(`the outcome ${argCode} starts as '${declared[2] ?? ''}', not 'failed'`);
    if (new RegExp(`(?<!\\b(?:let|const|var)\\s+)(?<![\\w$.])${argCode}\\s*=\\s*['"\`]`, 'u').test(inner.skeleton)) problems.push(`the outcome ${argCode} is assigned a literal`);
  }
  for (const m of inner.skeleton.matchAll(/\b(?:startTracking|renderToast|pollLoop\.start|toastState\.show)\s*\(/gu)) {
    if ((m.index as number) > at) problems.push(`ackFor( comes before ${m[0]}`);
  }
  if (!/\bstartTracking\s*\(/u.test(inner.skeleton)) problems.push('the listener does not call startTracking(');
  if (!/\b(?:renderToast|toastState\.show)\s*\(/u.test(inner.skeleton)) problems.push('the listener calls neither renderToast( nor toastState.show(');
  const calls = [...inner.skeleton.matchAll(new RegExp(`\\b${reply}\\s*\\(`, 'gu'))];
  if (calls.length === 0) problems.push('the reply function is never called');
  for (const c of calls) {
    const callAt = c.index as number;
    const cOpen = inner.skeleton.indexOf('(', callAt);
    const cClose = closeOf(inner.skeleton, cOpen, '(', ')');
    const callArg = inner.code.slice(cOpen + 1, cClose).trim();
    if (ack === '' || callArg !== ack) {
      problems.push(`the reply function is called with ${callArg}, not with the result of ackFor (${ack === '' ? 'unbound' : ack})`);
      continue;
    }
    if (callAt < close) {
      problems.push('the reply comes before ackFor');
      continue;
    }
    const before = inner.code.slice(close + 1, callAt);
    const direct = new RegExp(`if\\s*\\(\\s*(?:${ack}(?:\\s*(?:!==|!=)\\s*(?:undefined|null))?|!\\s*\\(\\s*${ack}\\s*(?:===|==)\\s*undefined\\s*\\))\\s*\\)\\s*\\{?\\s*$`, 'u');
    const conjunction = new RegExp(`${ack}\\s*(?:!==|!=)\\s*undefined\\s*&&\\s*$`, 'u');
    const early = new RegExp(`if\\s*\\(\\s*${ack}\\s*(?:===|==)\\s*undefined\\s*\\)\\s*(?:return\\b[^;]*;|\\{\\s*return\\b[^;]*;\\s*\\})`, 'u');
    const level = before.split('{').length - before.split('}').length;
    if (!(direct.test(before) || conjunction.test(before) || (early.test(before) && level === 0))) problems.push('the reply is not under a guard that the acknowledgement is defined');
  }
  return problems;
}

/**
 * G2 and H3: what is wrong with how an ensure function guards its cached host (an empty list when it has the form of the contract in the header). `fn` is
 * `ensureToast` (cache `toastUi`) or `ensureButton` (cache `button`): its body, comments blanked. The form: the function makes three reads through the
 * cache variable, all BEFORE its first `return`: `<cache>.host.isConnected`; `<cache>.host.ownerDocument` compared with `document`; and
 * `<cache>.host.parentNode` (or `parentElement`) compared with `<cache>.parent` (`?.` accepted everywhere, either operand order). Then it drops the cache
 * with the statement `<cache> = null` after the three reads, and `mount(` is called after the drop.
 */
function cacheProblems(fn: { params: string; body: string }, cache: string): string[] {
  const problems: string[] = [];
  const inner = blankSource(fn.body).skeleton;
  const dot = '\\s*(?:\\?\\.|\\.)\\s*';
  const host = `(?<![\\w$.])${cache}${dot}host${dot}`;
  const compare = '\\s*(?:===|!==|==|!=)\\s*';
  const read = new RegExp(`${host}isConnected\\b`, 'u').exec(inner);
  const owner = new RegExp(`${host}ownerDocument${compare}(?<![\\w$.])document\\b|(?<![\\w$.])document${compare}${host}ownerDocument\\b`, 'u').exec(inner);
  const parent = new RegExp(`${host}(?:parentNode|parentElement)${compare}(?<![\\w$.])${cache}${dot}parent\\b|(?<![\\w$.])${cache}${dot}parent${compare}${host}(?:parentNode|parentElement)\\b`, 'u').exec(inner);
  const drop = new RegExp(`(?<![\\w$.])${cache}\\s*=\\s*null\\b`, 'u').exec(inner);
  const mounts = inner.search(/(?<![\w$.])mount\s*\(/u);
  const firstReturn = inner.search(/\breturn\b/u);
  const checks: [string, RegExpExecArray | null][] = [
    [`${cache}.host.isConnected`, read],
    [`${cache}.host.ownerDocument compared with document`, owner],
    [`${cache}.host.parentNode compared with ${cache}.parent`, parent],
  ];
  for (const [name, hit] of checks) {
    if (hit === null) problems.push(`${name} is never read: a cached host that is not where it was put would be reused`);
    else if (firstReturn >= 0 && firstReturn < hit.index) problems.push(`a return comes before the ${name} check: a cached host that is not where it was put can be returned`);
  }
  if (drop === null) problems.push(`the cache is never dropped (the statement \`${cache} = null\`)`);
  const lastRead = Math.max(-1, ...checks.map(([, hit]) => hit?.index ?? -1));
  if (drop !== null && lastRead >= 0 && drop.index < lastRead) problems.push('the cache is dropped before all three checks are read');
  if (mounts < 0) problems.push('mount( is never called: a dropped host is never mounted again');
  if (mounts >= 0 && lastRead >= 0 && mounts < lastRead) problems.push('mount( comes before the checks');
  if (mounts >= 0 && drop !== null && mounts < drop.index) problems.push('mount( comes before the cache is dropped');
  return problems;
}

/**
 * G2: what is wrong with how `startTracking` decides its answer (an empty list when it has the form of the contract in the header). `fn.body`, comments
 * blanked. The form: `pollLoop.start(` is called; `pollLoop.running` is read after it; the string 'failed' and the string 'tracking' are both returned
 * after that read, and 'tracking' is not named anywhere before it; the working toast's outcome (`lastRender`, `renderToast`) takes no part.
 */
function trackingProblems(fn: { params: string; body: string }): string[] {
  const problems: string[] = [];
  const inner = blankSource(fn.body);
  const start = inner.skeleton.search(/\bpollLoop\s*\.\s*start\s*\(/u);
  const running = inner.skeleton.search(/\bpollLoop\s*\.\s*running\b/u);
  const literal = (word: string): number[] => [...inner.code.matchAll(new RegExp(`['"\`]${word}['"\`]`, 'gu'))].map((m) => m.index as number);
  const tracking = literal('tracking');
  const failed = literal('failed');
  if (start < 0) problems.push('pollLoop.start( is never called');
  if (running < 0) problems.push('pollLoop.running is never read: a loop that tore itself down inside start() would be acknowledged');
  if (start >= 0 && running >= 0 && running < start) problems.push('pollLoop.running is read before pollLoop.start(');
  if (tracking.length === 0) problems.push("the string 'tracking' is never returned");
  if (failed.length === 0) problems.push("the string 'failed' is never returned: a loop that is not running cannot be told apart");
  if (running >= 0 && tracking.some((at) => at < running)) problems.push("'tracking' is named before pollLoop.running is read");
  if (running >= 0 && failed.some((at) => at < running)) problems.push("'failed' is named before pollLoop.running is read");
  if (/\b(?:lastRender|renderToast)\b/u.test(inner.skeleton)) problems.push("the working toast's outcome takes part: a track whose loop runs is acknowledged whatever the toast did");
  return problems;
}

/**
 * G1: what is wrong with how content.ts wires the loop's clocks (an empty list when it has the form of the contract in the header). `code` is the
 * source with comments blanked. The form: ONE createPollLoop(...) call whose object literal has `monoNow: <value>` with the value written inline and
 * being performance.now() (`() => performance.now()`, with `window.` or `globalThis.` allowed, or `performance.now.bind(performance)`), and
 * `wallNow: <value>` naming Date.now and not performance.
 */
function clockProblems(src: { code: string; skeleton: string }): string[] {
  const problems: string[] = [];
  const calls = [...src.skeleton.matchAll(/\bcreatePollLoop\s*\(/gu)];
  if (calls.length !== 1) return [`createPollLoop( is called ${calls.length} times, it must be exactly once`];
  const open = src.skeleton.indexOf('(', (calls[0] as RegExpMatchArray).index as number);
  const close = closeOf(src.skeleton, open, '(', ')');
  if (close < 0) return ['createPollLoop( is not closed'];
  const args = src.code.slice(open + 1, close);
  const value = (key: string): string | undefined => new RegExp(`(?<![\\w$])${key}\\s*:\\s*([^,]+?)\\s*(?:,|\\}|$)`, 'u').exec(args)?.[1]?.replace(/\s+/gu, ' ');
  const mono = value('monoNow');
  const wall = value('wallNow');
  const perf = '(?:(?:window|globalThis)\\.)?performance';
  if (mono === undefined) problems.push('createPollLoop gets no `monoNow: <value>` written inline');
  else if (!new RegExp(`^(?:\\(\\s*\\)\\s*=>\\s*${perf}\\.now\\(\\s*\\)|${perf}\\.now\\.bind\\(\\s*${perf}\\s*\\))$`, 'u').test(mono)) problems.push(`monoNow is \`${mono}\`, it must be performance.now()`);
  if (wall === undefined) problems.push('createPollLoop gets no `wallNow: <value>` written inline');
  else if (!/\bDate\s*\.\s*now\b/u.test(wall) || /performance/u.test(wall)) problems.push(`wallNow is \`${wall}\`, it must be Date.now()`);
  return problems;
}

/**
 * NB-5: the CSS (property, value) pairs, as lower-case strings, that content.ts writes for a host: every pair of string literals in the function `mount`
 * and in the module-level tables its body names (`'width', 'auto'`, `'width': 'auto'`, `width: 'auto'`, `maxWidth: 'none'`), so a loop over a table counts.
 */
function hostStyles(src: { code: string; skeleton: string }): Map<string, string[]> {
  const mount = functionOf(src, 'mount');
  if (!mount) throw new Error('extension/src/content.ts has no function named mount with a block body (the checks find it by name)');
  const scopes = [mount.body];
  for (const decl of src.skeleton.matchAll(/(?:const|let|var)\s+(\w+)\s*(?::[^=;]+)?=\s*([[{])/gu)) {
    const name = decl[1] as string;
    if (!new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'u').test(mount.body)) continue;
    const open = (decl.index as number) + decl[0].length - 1;
    const close = closeOf(src.skeleton, open, decl[2] as string, decl[2] === '[' ? ']' : '}');
    if (close > open) scopes.push(src.code.slice(open, close + 1));
  }
  const pairs = new Map<string, string[]>();
  const add = (property: string, value: string): void => {
    const key = property.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`);
    pairs.set(key, [...(pairs.get(key) ?? []), value.trim().toLowerCase()]);
  };
  for (const scope of scopes) {
    for (const m of scope.matchAll(/(['"`])([a-z][a-z-]*)\1\s*[,:]\s*(['"`])([^'"`]*)\3/gu)) add(m[2] as string, m[4] as string);
    for (const m of scope.matchAll(/(?<![\w'"`-])([a-z][a-zA-Z]*)\s*:\s*(['"`])([^'"`]*)\2/gu)) add(m[1] as string, m[3] as string);
  }
  return pairs;
}

describe('extension/src/content.ts: X21 and the glue\'s source checks', () => {
  const FILE = 'extension/src/content.ts';
  const source = (): string => readFileSync(join(ROOT, FILE), 'utf8');

  // X21, as the plan words it, with the back quote added to each quote check (content.ts has no reason to use it either).
  const FORBIDDEN: [string, RegExp][] = [
    ['innerHTML', /innerHTML/u],
    ['outerHTML', /outerHTML/u],
    ['insertAdjacentHTML', /insertAdjacentHTML/u],
    ['cssText', /cssText/u],
    ["createElement('style')", /createElement\(\s*['"`]style['"`]/iu],
    ["setAttribute('style'", /setAttribute\(\s*['"`]style['"`]/iu],
  ];

  it('the file exists', () => {
    expect(existsSync(join(ROOT, FILE))).toBe(true);
  });

  it.each(FORBIDDEN)('holds no %s (X21: no markup string, no <style> element, no style attribute, no cssText)', (_n, re) => {
    expect(source()).not.toMatch(re);
  });

  it('the forbidden-token patterns catch what they are meant to catch, with either quote, and only that', () => {
    const hit = (token: string, t: string): boolean => FORBIDDEN.find(([n]) => n === token)?.[1].test(t) ?? false;
    for (const t of ["document.createElement('style')", 'document.createElement("style")', 'document.createElement( "style" )', 'document.createElement(`style`)', "createElement('STYLE')"]) expect(hit("createElement('style')", t), t).toBe(true);
    for (const t of ['document.createElement("div")', "document.createElement('stylesheet')", "const style = document.createElement('span')"]) expect(hit("createElement('style')", t), t).toBe(false);
    for (const t of ["el.setAttribute('style', 'x')", 'el.setAttribute("style","x")', 'el.setAttribute( `style`, x)']) expect(hit("setAttribute('style'", t), t).toBe(true);
    for (const t of ["el.setAttribute('class', 'x')", "el.setAttribute('dir', 'auto')", 'el.setAttribute("styles", 1)']) expect(hit("setAttribute('style'", t), t).toBe(false);
    expect(hit('cssText', 'host.style.cssText = "a"')).toBe(true);
    expect(hit('innerHTML', 'el.innerHTML = x')).toBe(true);
  });

  it.each([
    ['adoptedStyleSheets (the looks of each host: one constructed sheet per closed root)', /adoptedStyleSheets/u],
    ['replaceSync (the sheet is filled without a markup string)', /replaceSync/u],
    ['new CSSStyleSheet', /new\s+CSSStyleSheet\b/u],
    ['attachShadow with mode closed', /attachShadow\(\s*\{\s*mode\s*:\s*['"]closed['"]/u],
    ['setProperty (the geometry and visibility of the two hosts, by CSSOM)', /\.setProperty\(/u],
    ['position', /['"]position['"]/u],
    ['top', /['"]top['"]/u],
    ['left', /['"]left['"]/u],
    ['z-index', /['"]z-index['"]/u],
    ['display', /['"]display['"]/u],
    ['isTrusted (the click handler)', /\bisTrusted\b/u],
    ['textContent (every text)', /\btextContent\b/u],
    ['MutationObserver (late videos)', /\bMutationObserver\b/u],
    ['ResizeObserver (enlarged videos)', /\bResizeObserver\b/u],
    ['loadedmetadata (a capturing listener)', /loadedmetadata/u],
    ['requestAnimationFrame (moves at most once per frame)', /requestAnimationFrame/u],
    ['a pagehide listener (stops the poll loop)', /addEventListener\(\s*['"`]pagehide['"`]/u],
    ['fullscreenElement or a fullscreenchange listener (the button hides in fullscreen)', /\bfullscreenElement\b|['"`]fullscreenchange['"`]/u],
    ['the message name fetchly:handoff', /['"`]fetchly:handoff['"`]/u],
    ['pick (the language of the toast)', /\bpick\s*\(/u],
    ['auto (dir="auto" for the message below a title)', /['"]auto['"]/u],
    ['a top-frame test: window.top, window.parent or frameElement (the toast host lives in frame 0 only, X16)', /\bwindow\.top\b|\bwindow\.parent\b|\bframeElement\b/u],
    ['a call of createPollLoop (the loop lives in the model)', /\bcreatePollLoop\s*\(/u],
    ['a call of createToastState (the toast state lives in the model)', /\bcreateToastState\s*\(/u],
    ['a call of chooseVideo (the video choice lives in the model)', /\bchooseVideo\s*\(/u],
    ['a call of parseWorkerMessage (messages from the worker are parsed by the model)', /\bparseWorkerMessage\s*\(/u],
    ['a call of isWorkerSender (their sender is checked by the model)', /\bisWorkerSender\s*\(/u],
    ['a call of sendFailure or clickAction (a failed click is classified by the model)', /\b(sendFailure|clickAction)\s*\(/u],
  ] as [string, RegExp][])('contains %s', (_n, re) => {
    expect(source()).toMatch(re);
  });

  it('sets lang and dir on the toast host from pick(): both attributes are written (X16)', () => {
    const t = source();
    expect(t).toMatch(/\.lang\s*=|setAttribute\(\s*['"]lang['"]/u);
    expect(t).toMatch(/\.dir\s*=|setAttribute\(\s*['"]dir['"]/u);
  });

  it('builds no markup from a string and parses none: no DOMParser, createContextualFragment, document.write or srcdoc', () => {
    for (const re of [/DOMParser/u, /createContextualFragment/u, /document\.write/u, /srcdoc/u, /\.html\s*=/u, /\beval\s*\(/u, /new\s+Function\b/u]) expect(source(), String(re)).not.toMatch(re);
  });

  // ---- A3c fix loop 1. The helpers above read the source with its comments blanked.
  const parsed = (): { code: string; skeleton: string } => blankSource(source());
  const need = (name: string): { params: string; body: string } => {
    const fn = functionOf(parsed(), name);
    if (!fn) throw new Error(`extension/src/content.ts has no function named ${name} with a block body (the checks find it by name)`);
    return fn;
  };

  describe('the source reader itself (so that the checks below cannot pass vacuously)', () => {
    const sample = [
      '// function ghost() { return 1; }',
      "const note = 'function ghost2() { }'; /* function ghost3() { } */",
      'function real(a: number, b: Record<string, unknown>, c: (x?: unknown) => void): void {',
      "  const s = '}'; // }",
      '  if (a) { c({ shown: true }); }',
      '}',
      'const arrow = (e: Event): void => {',
      '  if (!e.isTrusted) return;',
      '};',
      'const expr = (): void => other();',
    ].join('\n');

    it('finds a function declaration and an arrow function by name, reads the body through braces that hide in strings and comments', () => {
      const p = blankSource(sample);
      const real = functionOf(p, 'real');
      expect(real?.body).toContain('c({ shown: true })');
      expect(real?.body).not.toContain('ghost');
      expect(splitParams(real?.params ?? '')).toEqual(['a: number', 'b: Record<string, unknown>', 'c: (x?: unknown) => void']);
      expect(functionOf(p, 'arrow')?.body).toContain('if (!e.isTrusted) return;');
      expect(functionOf(p, 'arrow') && splitParams(functionOf(p, 'arrow')?.params ?? '')).toEqual(['e: Event']);
    });

    it('does not find a function that only a comment or a string names, nor an expression-bodied arrow', () => {
      const p = blankSource(sample);
      expect(functionOf(p, 'ghost')).toBeNull();
      expect(functionOf(p, 'ghost2')).toBeNull();
      expect(functionOf(p, 'ghost3')).toBeNull();
      expect(functionOf(p, 'expr')).toBeNull();
      expect(functionOf(p, 'missing')).toBeNull();
    });

    // G2 (fix loop 3): NEW. ensureButton's return type is `(Mounted & { el: HTMLButtonElement }) | null`, whose braces must not pass for the body.
    it('reads the body of a function whose return type holds braces of its own inside parentheses, and still refuses an expression body', () => {
      const p = blankSource('function ensure(): (Mounted & { el: HTMLButtonElement }) | null {\n  if (a) return b;\n  return null;\n}\nconst expr = (): ({ a: 1 }) => other();\n');
      expect(functionOf(p, 'ensure')?.body).toContain('if (a) return b;');
      expect(functionOf(p, 'ensure')?.body).not.toContain('HTMLButtonElement');
      expect(functionOf(p, 'expr')).toBeNull();
    });

    it('a comment can not satisfy a check: its text is blanked in `code`', () => {
      const p = blankSource('// createElement(tag)\nconst a = 1; /* attachShadow */');
      expect(p.code).not.toContain('createElement');
      expect(p.code).not.toContain('attachShadow');
    });
  });

  describe('R1 and H5: the two hosts are plain div elements, made in the XHTML namespace, that a page cannot register as custom elements', () => {
    // H5: CHANGED only in what it counts. The createElement calls (the elements inside the closed root) keep every R1 rule; createElementNS calls are counted with
    // them for the minimum, because the host is not made by createElement any more. The `div` case is now about both families too.
    it('every createElement call takes a string literal that is a plain tag name with no hyphen; there are several in all, and a call with a variable fails', () => {
      const code = parsed().code;
      const calls = [...code.matchAll(/\bcreateElement\s*\(\s*([^)]*?)\s*\)/gu)].map((m) => m[1] ?? '');
      const spaced = [...code.matchAll(/\bcreateElementNS\s*\(\s*[^,)]*,\s*([^)]*?)\s*\)/gu)].map((m) => m[1] ?? '');
      expect(calls.length + spaced.length, 'content.ts creates its host, button, box, text, title, detail and close elements').toBeGreaterThanOrEqual(3);
      for (const arg of calls) expect(arg, `createElement(${arg})`).toMatch(/^(['"`])[a-z][a-z0-9]*\1$/u);
      for (const arg of calls) expect(arg, `createElement(${arg})`).not.toContain('-');
      expect([...calls, ...spaced].some((a) => /^(['"`])div\1$/u.test(a))).toBe(true);
    });

    // H5 (NEW). The host: createElementNS with the XHTML namespace literal and a plain tag.
    it('apart from four fixed logo SVG tags and the standalone SVG wrapper every createElementNS call has the XHTML namespace as a string literal and a plain lower-case tag with no hyphen, and it is never style; there is at least one', () => {
      const code = parsed().code;
      const calls = [...code.matchAll(/\bcreateElementNS\s*\(\s*([^)]*?)\s*\)/gu)].map((m) => splitParams(m[1] ?? ''));
      expect(calls.length, 'mount() makes the host with createElementNS').toBeGreaterThanOrEqual(1);
      for (const args of calls) {
        expect(args.length, `createElementNS(${args.join(', ')})`).toBe(2);
        if (args[0] === "'http://www.w3.org/2000/svg'") {
          expect(args[1]).toMatch(/^'(svg|rect|path|polygon|foreignObject)'$/u);
          continue;
        }
        expect(args[0], `createElementNS(${args.join(', ')}): the namespace`).toMatch(/^(['"`])http:\/\/www\.w3\.org\/1999\/xhtml\1$/u);
        expect(args[1], `createElementNS(${args.join(', ')}): the tag`).toMatch(/^(['"`])[a-z][a-z0-9]*\1$/u);
        expect(args[1], `createElementNS(${args.join(', ')}): a style element`).not.toMatch(/^(['"`])style\1$/iu);
      }
    });

    // H5: SUPERSEDES the R1 case "every attachShadow is called on a variable that was declared with createElement of div" (a host made by createElement is
    // exactly what a standalone SVG document breaks).
    it('every attachShadow is called on a variable that was declared with, or assigned from, createElementNS of the XHTML namespace and div (a createElement host is not accepted)', () => {
      const code = parsed().code;
      const receivers = [...code.matchAll(/\b(\w+)\s*\.attachShadow\s*\(/gu)].map((m) => m[1] as string);
      expect(receivers.length, 'mount() attaches the shadow root of each host').toBeGreaterThanOrEqual(1);
      for (const host of receivers) {
        // `const host = createElementNS(...)`, or `let host: HTMLElement | null = null;` followed by `host = createElementNS(...)` (an `as` cast after the call is fine).
        const made = new RegExp(`(?:(?:const|let|var)\\s+)?(?<![\\w$.])${host}\\s*(?::[^=;]*)?=\\s*(?:document\\.)?createElementNS\\s*\\(\\s*(['"\`])http://www\\.w3\\.org/1999/xhtml\\1\\s*,\\s*(['"\`])div\\2\\s*\\)`, 'u');
        expect(code, `${host} is not made with createElementNS('http://www.w3.org/1999/xhtml', 'div') before attachShadow`).toMatch(made);
        expect(code, `${host} is also made by createElement: a standalone SVG document breaks that host`).not.toMatch(new RegExp(`(?<![\\w$.])${host}\\s*(?::[^=;]*)?=\\s*(?:document\\.)?createElement\\s*\\(`, 'u'));
      }
    });

    it('mount() makes its host with createElementNS and no createElement call of its own: the host is the one element it makes', () => {
      const mount = need('mount').body;
      expect(mount).toMatch(/\bcreateElementNS\s*\(/u);
      expect(mount, 'mount() calls createElement: the host would be made without a namespace').not.toMatch(/\bcreateElement\s*\(/u);
    });

    it('names no custom element: no fetchly-button, no fetchly-toast, no customElements', () => {
      const code = parsed().code;
      expect(code).not.toMatch(/['"`]fetchly-(button|toast)['"`]/u);
      expect(code).not.toMatch(/\bcustomElements\b/u);
      expect(code).not.toMatch(/\bfetchly-(button|toast)\b/u);
    });

    it('the closed shadow root and the host styling are as before (a div host changes nothing else)', () => {
      const code = parsed().code;
      expect(code).toMatch(/attachShadow\(\s*\{\s*mode\s*:\s*['"]closed['"]/u);
      expect(code).toMatch(/\.setProperty\(/u);
    });
  });

  describe('R3: frame 0 answers a toast and a track with { shown: true }; the clicked frame maps that reply', () => {
    const listener = (): { name: string; fn: { params: string; body: string } } => {
      const m = /chrome\.runtime\.onMessage\.addListener\(\s*(\w+)\s*\)/u.exec(parsed().code);
      if (!m) throw new Error('content.ts must register the worker-message listener by name: chrome.runtime.onMessage.addListener(name)');
      return { name: m[1] as string, fn: need(m[1] as string) };
    };

    it('the listener takes three parameters: the message, the sender and the reply function', () => {
      const { fn } = listener();
      expect(splitParams(fn.params).length).toBe(3);
    });

    // F2 (fix loop 2): the three cases that stood here are SUPERSEDED, see the header and the F2 block below:
    //  - "every call of the reply function has exactly { shown: true } as its argument" (the reply is now `reply(ack)`, ack from ackFor),
    //  - "the answer comes after the toast is shown or the poll loop is started, and never for a message that is refused" (split: the refusal
    //    part is kept right here, the "after the work" part is in the F2 checker: ackFor comes after startTracking(, renderToast(, ...),
    //  - "the reply is ONE unconditional statement, the last one" (it let a failed render be acknowledged; replaced by the guarded form).
    it('a message it refuses is never answered: isWorkerSender( and parseWorkerMessage( are called, and return, before the acknowledgement is computed', () => {
      const { fn } = listener();
      const ack = fn.body.search(/\backFor\s*\(/u);
      expect(ack, 'the listener does not call ackFor(').toBeGreaterThanOrEqual(0);
      for (const guard of ['isWorkerSender(', 'parseWorkerMessage(']) {
        const g = fn.body.indexOf(guard);
        expect(g, `${guard} is called in the listener`).toBeGreaterThanOrEqual(0);
        expect(ack, `the acknowledgement is computed before ${guard}`).toBeGreaterThan(g);
        expect(fn.body.slice(g, g + 250), `${guard} is not followed by a return for the refused message`).toMatch(/\breturn\b/u);
      }
    });

    it('the listener is still removed at teardown by the same name, and registered only in the top frame', () => {
      const { name } = listener();
      const code = parsed().code;
      expect(code).toMatch(new RegExp(`removeListener\\(\\s*${name}\\s*\\)`, 'u'));
      expect(code).toMatch(new RegExp(`if\\s*\\(\\s*isTopFrame\\s*\\)\\s*chrome\\.runtime\\.onMessage\\.addListener\\(\\s*${name}\\s*\\)`, 'u'));
    });

    // NB-4 (fix loop 2): CHANGED. It used to require clickReply(...), setBusy(false) and onSendFailed in onButtonClick; the click's reply is
    // classified by the click gate (contentModel.createClickGate.settle) now, so the handler no longer maps it itself. What stays: the click
    // still sends fetchly:handoff, still goes through the trusted-event guard, and a failed send still reaches onSendFailed.
    it('the click handler still sends fetchly:handoff behind the trusted-event guard, and a failed send still reaches onSendFailed', () => {
      const click = need('onButtonClick');
      expect(click.body, 'the click still sends fetchly:handoff').toMatch(/['"`]fetchly:handoff['"`]/u);
      expect(click.body, 'the click still goes through the trusted-event guard').toMatch(/\bisTrusted\b/u);
      expect(click.body).toMatch(/\bonSendFailed\s*\(/u);
    });

    // NB-4 (fix loop 2): CHANGED. The row "a call of clickReply" is replaced by createClickGate (the model's gate classifies the reply with clickReply).
    it.each([
      ['a call of createClickGate (the busy state of the button lives in the model)', /\bcreateClickGate\s*\(/u],
      ['a call of buttonPlace (the placement lives in the model)', /\bbuttonPlace\s*\(/u],
    ] as [string, RegExp][])('contains %s', (_n, re) => {
      expect(parsed().code).toMatch(re);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // A3c fix loop 2, F2 (BLOCKING): frame 0 acknowledges only what it actually did.
  describe('F2: the acknowledgement is computed from the outcome (contentModel.ackFor) and sent only when it is defined', () => {
    const listener = (): { name: string; fn: { params: string; body: string } } => {
      const m = /chrome\.runtime\.onMessage\.addListener\(\s*(\w+)\s*\)/u.exec(parsed().code);
      if (!m) throw new Error('content.ts must register the worker-message listener by name: chrome.runtime.onMessage.addListener(name)');
      return { name: m[1] as string, fn: need(m[1] as string) };
    };

    describe('the checker itself (so that the checks below cannot pass vacuously)', () => {
      const HEAD =
        'function onMsg(message: unknown, sender: Sender, sendResponse: (reply?: unknown) => void): void {\n' +
        '  if (dead || !isWorkerSender(sender, chrome.runtime.id)) return;\n' +
        '  const m = parseWorkerMessage(message);\n' +
        '  if (m === null) return;\n';
      const WORK = "  const handled = m.type === 'track' ? startTracking(m.requestId) : renderToast({ key: m.toast, detail: null, final: true });\n";
      const sample = (tail: string, work: string = WORK): string => `${HEAD}${work}${tail}}\n`;
      const problems = (src: string): string[] => {
        const fn = functionOf(blankSource(src), 'onMsg');
        if (!fn) throw new Error('the sample has no function onMsg');
        return ackProblems(fn);
      };

      it.each([
        ['an if with no braces', '  const ack = ackFor(handled);\n  if (ack !== undefined) sendResponse(ack);\n'],
        ['an if with braces', '  const ack = ackFor(handled);\n  if (ack !== undefined) {\n    sendResponse(ack);\n  }\n'],
        ['a truthy test', '  const ack = ackFor(handled);\n  if (ack) sendResponse(ack);\n'],
        ['an early return before the reply', '  const ack = ackFor(handled);\n  if (ack === undefined) return;\n  sendResponse(ack);\n'],
        ['an early return in braces', '  const ack = ackFor(handled);\n  if (ack === undefined) {\n    return;\n  }\n  sendResponse(ack);\n'],
        ['a conjunction', '  const ack = ackFor(handled);\n  ack !== undefined && sendResponse(ack);\n'],
        ['a typed binding', '  const ack: { shown: true } | undefined = ackFor(handled);\n  if (ack !== undefined) sendResponse(ack);\n'],
      ])('accepts the form: %s', (_n, tail) => {
        expect(problems(sample(tail))).toEqual([]);
      });

      it('accepts a toast shown through toastState and an outcome kept in a variable', () => {
        const work =
          "  let handled: Handled = 'failed';\n  if (m.type === 'track') handled = startTracking(m.requestId);\n  else {\n    toastState.show({ key: m.toast, detail: null, final: true });\n    handled = rendered;\n  }\n";
        expect(problems(sample('  const ack = ackFor(handled);\n  if (ack !== undefined) sendResponse(ack);\n', work))).toEqual([]);
      });

      it.each([
        ['the old unconditional { shown: true } (a failed render is acknowledged)', '  sendResponse({ shown: true });\n', /ackFor\( is called 0 times/u],
        ['a reply that is not under a guard', '  const ack = ackFor(handled);\n  sendResponse(ack);\n', /not under a guard/u],
        ['a reply under the wrong guard (answers when undefined)', '  const ack = ackFor(handled);\n  if (ack === undefined) sendResponse(ack);\n', /not under a guard/u],
        ['a guard that closed before the reply', '  const ack = ackFor(handled);\n  if (ack !== undefined) { track(); }\n  sendResponse(ack);\n', /not under a guard/u],
        ['a constant outcome', "  const ack = ackFor('shown');\n  if (ack !== undefined) sendResponse(ack);\n", /constant/u],
        ['a constant outcome in a conditional', "  const ack = ackFor(m.type === 'track' ? 'tracking' : 'shown');\n  if (ack !== undefined) sendResponse(ack);\n", /constant/u],
        ['a reply with a made-up object', '  const ack = ackFor(handled);\n  if (ack !== undefined) sendResponse({ shown: true });\n', /not with the result of ackFor/u],
        ['a result that is not bound', '  sendResponse(ackFor(handled));\n', /not bound/u],
        ['two ackFor calls', '  const a = ackFor(handled);\n  const ack = ackFor(handled);\n  if (ack !== undefined) sendResponse(ack);\n', /called 2 times/u],
        ['a reply before the acknowledgement is computed', '  if (ack !== undefined) sendResponse(ack);\n  const ack = ackFor(handled);\n', /reply comes before ackFor|not under a guard/u],
      ])('rejects %s', (_n, tail, why) => {
        const found = problems(sample(tail));
        expect(found.length, 'the checker found nothing wrong').toBeGreaterThan(0);
        expect(found.join(' | ')).toMatch(why);
      });

      it('rejects an outcome that a branch sets to a literal, or that starts as anything but failed: a failed render would be acknowledged', () => {
        const ack = '  const ack = ackFor(handled);\n  if (ack !== undefined) sendResponse(ack);\n';
        const branch = (assign: string, init = "'failed'"): string =>
          `  let handled: Handled = ${init};\n  if (m.type === 'track') handled = startTracking(m.requestId);\n  else {\n    toastState.show({ key: m.toast, detail: null, final: true });\n    ${assign}\n  }\n`;
        expect(problems(sample(ack, branch("handled = 'shown';"))).join(' | ')).toMatch(/assigned a literal/u);
        expect(problems(sample(ack, branch('handled = rendered;', "'shown'"))).join(' | ')).toMatch(/starts as 'shown'/u);
        expect(problems(sample(ack, branch('handled = rendered;'))), 'the control: default failed, assigned from a variable').toEqual([]);
      });

      it('rejects an acknowledgement computed before the work, and a listener that never starts tracking', () => {
        const early = `${HEAD}  const ack = ackFor(handled);\n${WORK}  if (ack !== undefined) sendResponse(ack);\n}\n`;
        expect(problems(early).join(' | ')).toMatch(/comes before/u);
        const noTrack = sample('  const ack = ackFor(handled);\n  if (ack !== undefined) sendResponse(ack);\n', "  const handled = renderToast({ key: m.toast, detail: null, final: true });\n");
        expect(problems(noTrack).join(' | ')).toMatch(/does not call startTracking\(/u);
      });
    });

    it('ackFor is imported from the model', () => {
      expect(parsed().code).toMatch(/import\s*\{[^}]*\backFor\b[^}]*\}\s*from\s*['"]\.\/lib\/contentModel['"]/u);
    });

    it('the listener acknowledges through ackFor: computed after the work from what it returned, and sent only when defined (F2)', () => {
      const { fn } = listener();
      expect(ackProblems(fn)).toEqual([]);
    });

    // H5: CHANGED RULE (the last-failure-return ordering is superseded). It used to take the LAST `return 'failed'` and ask a `return 'shown'` after it, which
    // forbids `try { ...; return 'shown'; } catch { return 'failed'; }`, the natural shape of "a render that throws gives failed". Now: a `return 'failed'`
    // after the call of ensureToast( (the null host), and a `return 'shown'` after the FIRST such return; a later `return 'failed'` (a catch) is allowed.
    it('renderToast reports a render failure: it returns the string failed where ensureToast() gave no host (after that call), and shown where it showed the toast', () => {
      const fn = need('renderToast');
      const ensure = fn.body.indexOf('ensureToast(');
      expect(ensure, 'renderToast no longer calls ensureToast(').toBeGreaterThanOrEqual(0);
      // The FIRST failure return after the call: an earlier one (a dead script) is allowed, but one must follow the call of ensureToast.
      const failures = [...fn.body.matchAll(/\breturn\s+['"`]failed['"`]/gu)].map((m) => m.index as number).filter((at) => at > ensure);
      expect(failures.length, "renderToast has no `return 'failed'` after ensureToast() for a toast host that could not be built").toBeGreaterThan(0);
      const failed = Math.min(...failures);
      const shown = [...fn.body.matchAll(/\breturn\s+['"`]shown['"`]/gu)].map((m) => m.index as number);
      expect(Math.max(-1, ...shown), "renderToast has no `return 'shown'` after the failure return").toBeGreaterThan(failed);
    });

    it('a dead script shows nothing, so its render is never reported as shown: where renderToast has a `dead` guard, the guard returns failed', () => {
      const fn = need('renderToast');
      const guard = /\bif\s*\(\s*dead\s*\)\s*(?:\{\s*)?return\b([^;]*);/u.exec(fn.body);
      if (guard !== null) expect((guard[1] ?? '').trim(), 'the dead-script guard of renderToast must return the string failed').toMatch(/^['"`]failed['"`]$/u);
    });

    // G2 (fix loop 3): CHANGED. It wanted a literal `return 'tracking'` after the loop starts; the accepted forms now include `return pollLoop.running ?
    // 'tracking' : 'failed'`, so it asks only that the string 'tracking' is named after pollLoop.start( (the G2 block pins when it may be returned).
    it('startTracking starts the poll loop and then reports tracking', () => {
      const fn = need('startTracking');
      const start = fn.body.indexOf('pollLoop.start(');
      expect(start, 'startTracking does not start the poll loop').toBeGreaterThanOrEqual(0);
      expect(fn.body.search(/['"`]tracking['"`]/u), "startTracking names no 'tracking' after the loop starts").toBeGreaterThan(start);
    });

    it('the value of renderToast(...) (or of toastState.show(...)) is used, assigned or returned: `onChange: renderToast` would drop it', () => {
      const code = parsed().code;
      expect(code).toMatch(/(?:=(?!=)|\breturn\b)\s*(?:renderToast|toastState\.show)\s*\(/u);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // A3c fix loop 3, G2 (BLOCKING) and G1 (wiring): a cached host that the page detached is not reused; startTracking answers only when the loop runs; the
  // loop gets the monotonic clock. The BEHAVIOUR is pinned in content.test.ts (content.ts run in a fake page); these are the exact accepted forms.
  describe('G2 and G1: the cached hosts are checked to be connected, startTracking checks the loop runs, the loop gets performance.now()', () => {
    const fnOf = (src: string, name: string): { params: string; body: string } => {
      const fn = functionOf(blankSource(src), name);
      if (!fn) throw new Error(`the sample has no function ${name}`);
      return fn;
    };

    describe('the checkers themselves (so that the checks below cannot pass vacuously)', () => {
      const ensure = (cache: string, guard: string, mount = 'TOAST_CSS'): string =>
        `function ensureX(): unknown {\n${guard}\n  const mounted = mount(${mount});\n  if (mounted === null) return null;\n  ${cache} = { ...mounted };\n  return ${cache};\n}\n`;
      // H3: the five accepted forms of fix loop 3 (isConnected alone) are SUPERSEDED by these, which hold the three reads of the new form.
      const forms = (c: string): [string, string][] => [
        [
          'an if with braces and a discard call, before the early return',
          `  if (${c} !== null && !(${c}.host.isConnected && ${c}.host.ownerDocument === document && ${c}.host.parentNode === ${c}.parent)) {\n    discard(${c});\n    ${c} = null;\n  }\n  if (${c} !== null || failed) return ${c};`,
        ],
        [
          'separate terms joined by ||, no braces',
          `  if (${c} !== null && (!${c}.host.isConnected || ${c}.host.ownerDocument !== document || ${c}.host.parentNode !== ${c}.parent)) ${c} = null;\n  if (${c} !== null || failed) return ${c};`,
        ],
        [
          'optional chaining, parentElement',
          `  if (${c} !== null && (${c}?.host.isConnected !== true || ${c}?.host.ownerDocument !== document || ${c}?.host.parentElement !== ${c}?.parent)) ${c} = null;\n  if (${c} !== null || failed) return ${c};`,
        ],
        [
          'operands reversed, == and !=',
          `  if (${c} !== null && (!${c}.host.isConnected || document != ${c}.host.ownerDocument || ${c}.parent != ${c}.host.parentNode)) ${c} = null;\n  if (${c} !== null || failed) return ${c};`,
        ],
        [
          'a nested check that returns the host that is in place and drops the other',
          `  if (${c} !== null) {\n    if (${c}.host.isConnected && ${c}.host.ownerDocument === document && ${c}.host.parentNode === ${c}.parent) return ${c};\n    discard(${c});\n    ${c} = null;\n  }\n  if (failed) return null;`,
        ],
        [
          'a negated test with the drop and a comment that names a return',
          `  // return the cache?\n  if (!${c}?.host.isConnected || ${c}?.host.ownerDocument !== document || ${c}?.host.parentNode !== ${c}?.parent) ${c} = null;\n  if (${c} !== null || failed) return ${c};`,
        ],
      ];

      it.each([...forms('toastUi').map(([n, g]): [string, string, string] => [n, 'toastUi', g]), ...forms('button').map(([n, g]): [string, string, string] => [`${n} (the button)`, 'button', g])])(
        'accepts the form: %s',
        (_n, cache, guard) => {
          expect(cacheProblems(fnOf(ensure(cache, guard), 'ensureX'), cache)).toEqual([]);
        },
      );

      const ALL = 'toastUi.host.isConnected && toastUi.host.ownerDocument === document && toastUi.host.parentNode === toastUi.parent';
      it.each([
        ['the form of fix loop 2 (no check at all)', '  if (toastUi !== null || failed) return toastUi;', /isConnected is never read/u],
        ['the form of fix loop 3 (isConnected alone: a host moved into another document passes)', '  if (toastUi !== null && !toastUi.host.isConnected) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /ownerDocument compared with document is never read/u],
        ['isConnected and ownerDocument, no parent check (a host moved under another element passes)', '  if (toastUi !== null && (!toastUi.host.isConnected || toastUi.host.ownerDocument !== document)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /parentNode compared with toastUi\.parent is never read/u],
        ['isConnected and the parent, no ownerDocument check', '  if (toastUi !== null && (!toastUi.host.isConnected || toastUi.host.parentNode !== toastUi.parent)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /ownerDocument compared with document is never read/u],
        ['ownerDocument and the parent, no isConnected check', '  if (toastUi !== null && (toastUi.host.ownerDocument !== document || toastUi.host.parentNode !== toastUi.parent)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /isConnected is never read/u],
        ['ownerDocument compared with something that is not document', '  if (toastUi !== null && (!toastUi.host.isConnected || toastUi.host.ownerDocument !== other || toastUi.host.parentNode !== toastUi.parent)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /ownerDocument compared with document is never read/u],
        ['the parent compared with document.documentElement instead of the recorded parent', '  if (toastUi !== null && (!toastUi.host.isConnected || toastUi.host.ownerDocument !== document || toastUi.host.parentNode !== document.documentElement)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /parentNode compared with toastUi\.parent is never read/u],
        ['the parent read but never compared', '  if (toastUi !== null && (!toastUi.host.isConnected || toastUi.host.ownerDocument !== document || toastUi.host.parentNode === null)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /parentNode compared with toastUi\.parent is never read/u],
        ['the checks after the early return', `  if (toastUi !== null || failed) return toastUi;\n  if (toastUi !== null && !(${ALL})) toastUi = null;`, /return comes before/u],
        ['only the last check after the early return', `  if (toastUi !== null && (!toastUi.host.isConnected || toastUi.host.ownerDocument !== document)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;\n  if (toastUi?.host.parentNode !== toastUi?.parent) toastUi = null;`, /a return comes before the toastUi\.host\.parentNode/u],
        ['a check that returns null instead of dropping the cache (it would never mount again)', `  if (toastUi !== null && !(${ALL})) return null;\n  if (toastUi !== null || failed) return toastUi;`, /never dropped/u],
        ['document.contains instead of isConnected', '  if (toastUi !== null && (!document.contains(toastUi.host) || toastUi.host.ownerDocument !== document || toastUi.host.parentNode !== toastUi.parent)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /isConnected is never read/u],
        ['an alias of the cache (the checks do not read the cache variable)', `  const cached = toastUi;\n  if (cached !== null && !(cached.host.isConnected && cached.host.ownerDocument === document && cached.host.parentNode === cached.parent)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;`, /never read/u],
        ['a drop before the reads', `  toastUi = null;\n  if (toastUi !== null && !(${ALL})) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;`, /dropped before/u],
        ["the reads of another variable's host", '  if (other !== null && !(other.host.isConnected && other.host.ownerDocument === document && other.host.parentNode === other.parent)) toastUi = null;\n  if (toastUi !== null || failed) return toastUi;', /never read/u],
      ])('rejects %s', (_n, guard, why) => {
        const found = cacheProblems(fnOf(ensure('toastUi', guard), 'ensureX'), 'toastUi');
        expect(found.length, 'the checker found nothing wrong').toBeGreaterThan(0);
        expect(found.join(' | ')).toMatch(why);
      });

      it('rejects a function that never mounts again', () => {
        const src = `function ensureX(): unknown {\n  if (toastUi !== null && !(${ALL})) toastUi = null;\n  return toastUi;\n}\n`;
        expect(cacheProblems(fnOf(src, 'ensureX'), 'toastUi').join(' | ')).toMatch(/mount\( is never called/u);
      });

      const tracking = (tail: string): string => `function startX(requestId: string): Handled {\n  toastState.show({ key: 'working', detail: null, final: false });\n  pollLoop.start(requestId);\n${tail}\n}\n`;
      it.each([
        ['a conditional expression', "  return pollLoop.running ? 'tracking' : 'failed';"],
        ['an early return of failed', "  if (!pollLoop.running) return 'failed';\n  return 'tracking';"],
        ['an early return of tracking', "  if (pollLoop.running) return 'tracking';\n  return 'failed';"],
        ['the value read into a variable', "  const running = pollLoop.running;\n  return running ? 'tracking' : 'failed';"],
        ['a comparison with true', "  return pollLoop.running === true ? 'tracking' : 'failed';"],
        ['braces', "  if (!pollLoop.running) {\n    return 'failed';\n  }\n  return 'tracking';"],
      ])('accepts startTracking: %s', (_n, tail) => {
        expect(trackingProblems(fnOf(tracking(tail), 'startX'))).toEqual([]);
      });

      it.each([
        ['the form of fix loop 2 (always tracking)', "  return 'tracking';", /never read/u],
        ['the working toast\'s outcome decides', "  return lastRender === 'failed' ? 'failed' : 'tracking';", /outcome takes part|never read/u],
        ['tracking when the loop runs, nothing else', "  if (pollLoop.running) return 'tracking';\n  return undefined as never;", /never returned: a loop/u],
        ['tracking named before the loop is read', "  if (requestId === '') return 'tracking';\n  return pollLoop.running ? 'tracking' : 'failed';", /named before/u],
        ['the outcome of the working toast mixed in', "  return pollLoop.running && lastRender === 'shown' ? 'tracking' : 'failed';", /outcome takes part/u],
        ['running read through an alias of the loop', "  const loop = pollLoop;\n  return loop.running ? 'tracking' : 'failed';", /never read/u],
      ])('rejects startTracking: %s', (_n, tail, why) => {
        const found = trackingProblems(fnOf(tracking(tail), 'startX'));
        expect(found.length, 'the checker found nothing wrong').toBeGreaterThan(0);
        expect(found.join(' | ')).toMatch(why);
      });

      it('rejects a startTracking that reads the loop before it starts it', () => {
        const src = "function startX(requestId: string): Handled {\n  const was = pollLoop.running;\n  pollLoop.start(requestId);\n  return was ? 'tracking' : 'failed';\n}\n";
        expect(trackingProblems(fnOf(src, 'startX')).join(' | ')).toMatch(/before pollLoop\.start/u);
      });

      const wiring = (mono: string, wall = '() => Date.now()'): string =>
        `const pollLoop = createPollLoop({\n  send: (message) => chrome.runtime.sendMessage(message),\n  setTimer: (fn, ms) => setTimeout(fn, ms),\n  monoNow: ${mono},\n  wallNow: ${wall},\n  onFinal: (view) => toastState.show(view),\n});\n`;
      it.each([
        ['an arrow function', '() => performance.now()'],
        ['an arrow function with spaces', '( ) =>  performance.now( )'],
        ['window.performance', '() => window.performance.now()'],
        ['globalThis.performance', '() => globalThis.performance.now()'],
        ['bind', 'performance.now.bind(performance)'],
      ])('accepts monoNow as %s', (_n, mono) => {
        expect(clockProblems(blankSource(wiring(mono)))).toEqual([]);
      });

      it.each([
        ['Date.now (the finding: the same clock as the wall clock)', '() => Date.now()', undefined, /monoNow is/u],
        ['Date.now itself', 'Date.now', undefined, /monoNow is/u],
        ['a time from another source', '() => Date.now() - start', undefined, /monoNow is/u],
        ['performance.now plus an offset', '() => performance.now() + 0', undefined, /monoNow is/u],
        ['a name defined elsewhere (not written inline)', 'now', undefined, /monoNow is/u],
        ['a wall clock that is performance.now', '() => performance.now()', '() => performance.now()', /wallNow is/u],
        ['a wall clock that is not Date.now', '() => performance.now()', '() => 0', /wallNow is/u],
      ])('rejects %s', (_n, mono, wall, why) => {
        const found = clockProblems(blankSource(wall === undefined ? wiring(mono) : wiring(mono, wall)));
        expect(found.length, 'the checker found nothing wrong').toBeGreaterThan(0);
        expect(found.join(' | ')).toMatch(why);
      });

      it('rejects a createPollLoop with no monoNow, one with no wallNow, and a second call', () => {
        const none = 'const pollLoop = createPollLoop({\n  send: send,\n  wallNow: () => Date.now(),\n});\n';
        expect(clockProblems(blankSource(none)).join(' | ')).toMatch(/no `monoNow/u);
        const noWall = 'const pollLoop = createPollLoop({\n  monoNow: () => performance.now(),\n});\n';
        expect(clockProblems(blankSource(noWall)).join(' | ')).toMatch(/no `wallNow/u);
        expect(clockProblems(blankSource(`${wiring('() => performance.now()')}${wiring('() => performance.now()')}`)).join(' | ')).toMatch(/2 times/u);
      });
    });

    it('createPollLoop gets monoNow: performance.now() and keeps wallNow: Date.now() (G1: E is measured on a monotonic clock)', () => {
      expect(clockProblems(parsed())).toEqual([]);
    });

    // H3: CHANGED. Same names as in fix loop 3; the form is now the three-read form (isConnected, ownerDocument === document, parent === the recorded parent).
    it('ensureToast reuses the cached toast host only when it is connected, owned by this document and under the element it was mounted under, drops the cache otherwise, and mounts again (G2, H3)', () => {
      expect(cacheProblems(need('ensureToast'), 'toastUi')).toEqual([]);
    });

    it('ensureButton does the same for the cached button host, so the next placement recovers (G2, H3)', () => {
      expect(cacheProblems(need('ensureButton'), 'button')).toEqual([]);
    });

    it('renderToast gets its host only from ensureToast() and placeButton only from ensureButton(): neither reads the cache variable itself (it would bypass the check)', () => {
      expect(need('renderToast').body).not.toMatch(/(?<![\w$.])toastUi\b/u);
      expect(need('placeButton').body).not.toMatch(/(?<![\w$.])button\b/u);
      expect(need('placeButton').body).toMatch(/\bensureButton\s*\(/u);
    });

    it('startTracking answers tracking only when pollLoop.running is true after pollLoop.start(...), and failed otherwise, whatever the working toast did (G2)', () => {
      expect(trackingProblems(need('startTracking'))).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // A3c fix loop 2, NB-4: the busy state of the button belongs to one click.
  describe('NB-4: the busy state of the button is the click gate\'s (createClickGate), by click token', () => {
    const gateArgs = (): string => {
      const { code, skeleton } = parsed();
      const calls = [...skeleton.matchAll(/\bcreateClickGate\s*\(/gu)];
      expect(calls.length, 'content.ts must call createClickGate exactly once').toBe(1);
      const open = skeleton.indexOf('(', (calls[0] as RegExpMatchArray).index as number);
      const close = closeOf(skeleton, open, '(', ')');
      expect(close).toBeGreaterThan(open);
      return code.slice(open + 1, close);
    };

    it('createClickGate is imported from the model and called once, with setTimer, clearTimer and onBusy', () => {
      expect(parsed().code).toMatch(/import\s*\{[^}]*\bcreateClickGate\b[^}]*\}\s*from\s*['"]\.\/lib\/contentModel['"]/u);
      const args = gateArgs();
      for (const key of ['setTimer', 'clearTimer', 'onBusy']) expect(args, `createClickGate gets no ${key}`).toMatch(new RegExp(`\\b${key}\\b`, 'u'));
    });

    it('onButtonClick starts the click with const token = <gate>.begin(), sends only when there is a token, and hands the reply to <gate>.settle(token, ...)', () => {
      const click = need('onButtonClick');
      const m = /(?:const|let)\s+(\w+)\s*(?::[^=;]+)?=\s*(\w+)\s*\.\s*begin\s*\(\s*\)/u.exec(click.body);
      expect(m, 'onButtonClick must start the click with `const token = <gate>.begin()`').not.toBeNull();
      const token = m?.[1] ?? '';
      const gate = m?.[2] ?? '';
      expect(parsed().code, `${gate} is not the result of createClickGate(...)`).toMatch(new RegExp(`(?:const|let)\\s+${gate}\\b[^=;]*=\\s*createClickGate\\s*\\(`, 'u'));
      expect(click.body, 'a click while busy (no token) must return before anything is sent').toMatch(new RegExp(`if\\s*\\(\\s*${token}\\s*(?:===|==)\\s*null\\s*\\)\\s*(?:return\\b|\\{\\s*return\\b)`, 'u'));
      const settle = click.body.search(new RegExp(`\\b${gate}\\s*\\.\\s*settle\\s*\\(\\s*${token}\\s*,`, 'u'));
      expect(settle, `the reply is not handed to ${gate}.settle(${token}, ...)`).toBeGreaterThanOrEqual(0);
      const begin = click.body.search(/\.\s*begin\s*\(/u);
      const send = click.body.indexOf('sendMessage(');
      expect(send, 'the click sends fetchly:handoff').toBeGreaterThan(begin);
      expect(settle, 'the reply is settled before it is sent').toBeGreaterThan(send);
    });

    it('a failed send still tears a dead script down, whichever click it was: the rejection and the synchronous throw reach onSendFailed', () => {
      const click = need('onButtonClick');
      expect(click.body).toMatch(/how\s*:\s*['"`]rejected['"`]/u);
      expect(click.body).toMatch(/how\s*:\s*['"`]threw['"`]/u);
    });

    it('nothing else releases the button: no setTimeout that calls the busy setter, the function bound to onBusy is never called by name, .disabled is written in one place', () => {
      const code = parsed().code;
      expect(code, 'a timer of its own that re-enables the button').not.toMatch(/\bsetTimeout\s*\(\s*(?:\([^)]*\)\s*=>|function\s*\([^)]*\)\s*)?[^,;]*\bsetBusy\s*\(/u);
      const args = gateArgs();
      const named = /\bonBusy\s*:\s*(\w+)\s*(?:[,}]|$)/u.exec(args)?.[1] ?? (/\bonBusy\s*[,}]|\bonBusy\s*$/u.test(args) ? 'onBusy' : undefined);
      if (named !== undefined) {
        const calls = [...code.matchAll(new RegExp(`(?<!function\\s+)(?<![\\w$.])${named}\\s*\\(`, 'gu'))];
        expect(calls.length, `${named} is called by name: only the gate may change the button's busy state`).toBe(0);
      }
      expect([...code.matchAll(/\.disabled\s*=(?!=)/gu)].length, '.disabled is written in more than one place').toBe(1);
    });

    it('renderToast (frame 0\'s own toast) does not re-enable the button itself: the answer to the click does, by its token', () => {
      const fn = need('renderToast');
      expect(fn.body).not.toMatch(/\.disabled\b/u);
      expect(fn.body).not.toMatch(/\bsetBusy\s*\(/u);
      expect(fn.body).not.toMatch(/\.(?:settle|expire|begin)\s*\(/u);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // A3c fix loop 2, NB-5: a page rule cannot size the plain div host.
  describe('NB-5: mount() gives both hosts an explicit geometry by setProperty(..., important), so a page rule such as div { width: 100% } cannot size them', () => {
    const SIZE = ['auto', 'max-content', 'fit-content', 'min-content', 'initial', 'unset'];
    const NONE = ['none', 'initial', 'unset'];
    const MIN = ['0', '0px', 'auto', 'initial', 'unset'];
    const ZERO = ['0', '0px', 'initial', 'unset'];
    const BORDER = ['0', '0px', 'none', 'medium none', 'initial', 'unset'];
    const BOX = ['content-box', 'border-box', 'initial', 'unset'];
    const REQUIRED: [string, string[]][] = [
      ['width', SIZE],
      ['height', SIZE],
      ['max-width', NONE],
      ['max-height', NONE],
      ['min-width', MIN],
      ['min-height', MIN],
      ['margin', ZERO],
      ['padding', ZERO],
      ['border', BORDER],
      ['box-sizing', BOX],
    ];

    describe('the reader itself', () => {
      const SAMPLE = [
        'function mount(css: string) {',
        "  const host = document.createElement('div');",
        "  setHostStyle(host, 'width', 'auto');",
        "  setHostStyle(host, 'max-width', 'none'); // 'height', '100%' in a comment",
        '  for (const [k, v] of RESET) setHostStyle(host, k, v);',
        '}',
        "const RESET = [['min-width', '0'], ['padding', '0']];",
        "const OTHER = [['height', '100%']];",
        "const KEYED = { maxHeight: 'none' };",
      ].join('\n');

      it('reads the pairs of mount() and of the tables it names, and nothing else (not a comment, not a table mount() does not use)', () => {
        const styles = hostStyles(blankSource(SAMPLE));
        expect(styles.get('width')).toEqual(['auto']);
        expect(styles.get('max-width')).toEqual(['none']);
        expect(styles.get('min-width')).toEqual(['0']);
        expect(styles.get('padding')).toEqual(['0']);
        expect(styles.get('height')).toBeUndefined();
        expect(styles.get('max-height')).toBeUndefined();
      });

      it('reads an object table too, with a camelCase key', () => {
        const styles = hostStyles(blankSource(SAMPLE.replace('for (const [k, v] of RESET)', 'for (const [k, v] of Object.entries(KEYED))')));
        expect(styles.get('max-height')).toEqual(['none']);
      });
    });

    it.each(REQUIRED)('mount() sets %s, to a value that does not size the host', (prop, accepted) => {
      const values = hostStyles(parsed()).get(prop) ?? [];
      expect(values.length, `mount() does not set ${prop}: a page rule can size the host`).toBeGreaterThanOrEqual(1);
      for (const v of values) expect(accepted, `${prop}: ${v} would size the host (or is not a plain value)`).toContain(v);
    });

    it('every setProperty call in content.ts has the priority important as its third argument, and no style property is assigned directly', () => {
      const { code, skeleton } = parsed();
      const calls = [...skeleton.matchAll(/\.setProperty\s*\(/gu)];
      expect(calls.length).toBeGreaterThanOrEqual(1);
      for (const c of calls) {
        const open = skeleton.indexOf('(', c.index as number);
        const close = closeOf(skeleton, open, '(', ')');
        const args = splitParams(code.slice(open + 1, close));
        expect(args.length, `setProperty(${args.join(', ')}) has no priority`).toBe(3);
        expect(args[2], 'a page rule with !important beats a setProperty without it').toMatch(/^['"`]important['"`]$/u);
      }
      expect(code, 'a direct style assignment has no priority').not.toMatch(/\.style\s*\.\s*[A-Za-z-]+\s*=(?!=)/u);
      expect(code).not.toMatch(/\.style\s*\[[^\]]*\]\s*=(?!=)/u);
    });

    it('both hosts are built by mount(): it is called for the button and for the toast, and no host is made by hand', () => {
      const code = parsed().code;
      const calls = [...code.matchAll(/(?<![\w$.])(?<!function\s+)mount\s*\(/gu)];
      expect(calls.length, 'mount() is called once for each of the two hosts').toBeGreaterThanOrEqual(2);
      // H5: SUPERSEDED (it was `createElement('div')` in mount()). Both hosts are plain div elements made inside mount(), in the XHTML namespace; the other div
      // elements are the toast's own, made with createElement.
      expect(need('mount').body).toMatch(/createElementNS\(\s*['"`]http:\/\/www\.w3\.org\/1999\/xhtml['"`]\s*,\s*['"`]div['"`]\s*\)/u);
    });
  });

  describe('NB-c: synthetic loadedmetadata and pagehide events are ignored, and metadata scans are coalesced like mutation scans', () => {
    const handlerFor = (event: string): { name: string; fn: { params: string; body: string } } => {
      const m = new RegExp(`addEventListener\\(\\s*['"\`]${event}['"\`]\\s*,\\s*(\\w+)\\s*[,)]`, 'u').exec(parsed().code);
      if (!m) throw new Error(`content.ts must add its ${event} listener as a NAMED function: addEventListener('${event}', name ...)`);
      return { name: m[1] as string, fn: need(m[1] as string) };
    };
    const guardOf = (fn: { params: string; body: string }): RegExpExecArray => {
      const param = /^(\w+)/u.exec(splitParams(fn.params)[0] ?? '')?.[1] ?? '';
      expect(param, 'the handler takes the event as its first parameter').not.toBe('');
      const g = new RegExp(`if\\s*\\(\\s*!\\s*${param}\\.isTrusted\\s*\\)\\s*(?:return\\b|\\{\\s*return\\b)`, 'u').exec(fn.body);
      expect(g, `the handler must start with: if (!${param}.isTrusted) return;`).not.toBeNull();
      return g as RegExpExecArray;
    };

    it('the loadedmetadata handler ignores an event that is not trusted, before it scans, schedules or places anything', () => {
      const { fn } = handlerFor('loadedmetadata');
      const g = guardOf(fn);
      for (const call of ['scan(', 'scheduleScan(', 'scheduleFrame(', 'placeButton(']) {
        const at = fn.body.indexOf(call);
        if (at >= 0) expect(g.index, `the guard must come before ${call}`).toBeLessThan(at);
      }
    });

    it('the pagehide handler ignores an event that is not trusted, before it stops the loop or closes the toast', () => {
      const { fn } = handlerFor('pagehide');
      const g = guardOf(fn);
      for (const call of ['pollLoop.', 'toastState.', 'teardown(']) {
        const at = fn.body.indexOf(call);
        expect(at, `the pagehide handler uses ${call}`).toBeGreaterThanOrEqual(call === 'teardown(' ? -1 : 0);
        if (at >= 0) expect(g.index, `the guard must come before ${call}`).toBeLessThan(at);
      }
    });

    it('the metadata handler asks for a scan only through scheduleScan: at most one scan per 500 ms, as for mutations', () => {
      const { fn } = handlerFor('loadedmetadata');
      expect(fn.body).toMatch(/\bscheduleScan\s*\(/u);
      expect(fn.body, 'a direct scan() call in the metadata handler is a scan per event').not.toMatch(/(?<![\w$.])scan\s*\(/u);
    });

    it('scheduleScan coalesces: SCAN_DELAY_MS is 500, it returns while a timer is armed, and it arms setTimeout with that delay', () => {
      const code = parsed().code;
      expect(code).toMatch(/const\s+SCAN_DELAY_MS\s*=\s*500\b/u);
      const sched = need('scheduleScan');
      expect(sched.body).toMatch(/if\s*\([^)]*\bscanTimer\s*!==\s*null[^)]*\)\s*return\b/u);
      expect(sched.body).toMatch(/\bsetTimeout\s*\([\s\S]*\bSCAN_DELAY_MS\b/u);
    });

    it('the MutationObserver callback goes through scheduleScan, and scan() has no other caller than scheduleScan\'s timer and the start-up scan', () => {
      const code = parsed().code;
      expect(code).toMatch(/new\s+MutationObserver\(\s*(?:\(\s*\)\s*=>\s*)?scheduleScan\b/u);
      const direct = [...code.matchAll(/(?<![\w$.])(?<!function\s+)scan\s*\(/gu)];
      expect(direct.length, 'direct scan() calls: the timer of scheduleScan and the one at start-up').toBeLessThanOrEqual(2);
      const sched = need('scheduleScan');
      expect(sched.body).toMatch(/(?<![\w$.])scan\s*\(/u);
    });
  });

  describe('NB-d: the button is placed by the model and hidden when the visible part cannot hold it', () => {
    it('placeButton calls buttonPlace with the measured width and height of the host and the video\'s direction', () => {
      const place = need('placeButton');
      expect(place.body).toMatch(/\bbuttonPlace\s*\(/u);
      expect(place.body).toMatch(/\boffsetWidth\b/u);
      expect(place.body).toMatch(/\boffsetHeight\b/u);
      expect(place.body).toMatch(/['"`]rtl['"`]/u);
      expect(place.body).toMatch(/\bchooseVideo\s*\(/u);
    });

    it('placeButton hides the button both when no video qualifies and when buttonPlace gives null', () => {
      const place = need('placeButton');
      expect([...place.body.matchAll(/\bhideButton\s*\(/gu)].length).toBeGreaterThanOrEqual(2);
      expect(place.body).toMatch(/===\s*null|!==\s*null|\?\?/u);
    });

    it('the placement arithmetic of the old version is gone from the glue: no subtraction of the button width from the visible right edge in content.ts', () => {
      const code = parsed().code;
      expect(code).not.toMatch(/visibleRight\s*-\s*INSET_PX\s*-\s*width/u);
    });
  });
});

describe('A4b collector boundaries (section 6)', () => {
  it.each(['candidateModel', 'candidateStore', 'candidates'])('%s contains none of the seven DRM markers', (name) => {
    const source = readFileSync(join(ROOT, 'extension', 'src', 'lib', name + '.ts'), 'utf8');
    expect(source).not.toMatch(/EXT-X-KEY|KEYFORMAT|SAMPLE-AES|ContentProtection|widevine|playready|fairplay/iu);
  });
  it('candidate persistence does not import the pairing store', () => {
    const source = readFileSync(join(ROOT, 'extension/src/lib/candidateStore.ts'), 'utf8');
    expect(source).not.toMatch(/(?:from\s*|import\s*(?:\(\s*)?)['"]\.\/store(?:\.ts)?['"]/u);
  });
  it('the collector has no tabs.get dependency', () => {
    const source = readFileSync(join(ROOT, 'extension/src/lib/candidates.ts'), 'utf8');
    expect(source).not.toMatch(/\btabs\s*(?:\??\.\s*get\b|\[\s*['"]get['"]\s*\])/u);
  });
});
