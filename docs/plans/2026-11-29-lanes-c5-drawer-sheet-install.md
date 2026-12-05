# Fetchly "Lanes" UI redesign — C5 Settings drawer, Add sheet, install card

- Date: 2026-11-29. Branch: `feat/lanes-redesign`. File: `docs/plans/2026-11-29-lanes-c5-drawer-sheet-install.md`. Revision r3, FROZEN 2026-11-29. Critique: 3 rounds (Opus 5.5 high goldfish swarm; round 3: 0 BLOCKING, 1 NON-BLOCKING applied as a wording fix in section 10). Decisions D-C5-1..7 are PROVISIONAL (orchestrator for the owner). This file is never edited; changes go through amendments.
- Parent: `docs/plans/2026-11-24-lanes-redesign-architecture.md` (r3, frozen): its C5 section, section 8 (e2e hooks), section 9 rows 1, 9, 11, 14, 18, 19, R13 and the risk line on the focus trap bind this plan.
- Previous components, frozen and landed: `…-lanes-c1-foundation.md`, `…-lanes-c2-view-models.md` (+ amendment 1), `…-lanes-c3-shell.md` (+ amendment 1), `…-lanes-c4-rows.md` (+ amendments 1 and 2).
- Also binding since the main merge (61a20c4): `docs/plans/2026-11-24-phase2-a3-handoff.md` section 4.5 rows 6-7 (a pasted probe against a hand-off; a hand-off opens above Settings) and its spec `tests/renderer/handoffStacking.test.ts` (render order, not `z-index`; both dialog roots are exactly `<div className="backdrop" ...>`).
- Class: component plan of a large task. No main-process change, no saved-state change, no migration, so no rollback section. Revert = revert the C5 commit.
- Sources read: the plans above; `src/renderer/src/App.tsx`, `main.tsx`, `components/SettingsDialog.tsx`, `AddDialog.tsx`, `InstallScreen.tsx`, `Rail.tsx`, `UrlBar.tsx`, `LogoMark.tsx`, `GroupRow.tsx`, `Lanes.tsx`, `model/settingsSection.ts`, `model/icons.ts`, `model/laneView.ts`, `styles.css` (at 49708db); `tests/renderer/shellSources.test.ts`, `rowSources.test.ts`, `palette.test.ts`, `handoffStacking.test.ts`, `handoffRemount.test.ts`, `icons.test.ts`, `consumers.test.ts`; `e2e/real/lib.mjs:330-420`, `checks.mjs` lines in architecture section 8; `@types/react` (`RefObject`, `KeyboardEvent`).
- Line numbers are at 49708db.
- Runtime facts this plan relies on, all React semantics rather than engine probes: a `useState` lazy initialiser runs during render, before the commit; a passive effect's cleanup for an unmounted component runs after that commit's DOM mutations (so `inert` removed in the closing commit is already gone); `autoFocus` focuses during the commit. No rule depends on Chromium's behaviour for Esc inside an open `<select>` popup (section 10).

## 1. Context

Owner item 2 (Settings as a drawer from the rail) and item 9 (Add as an end-side sheet, install screen as a card). Settings and Add today are centred modal boxes (`.backdrop` + `.dialog`) with no Esc, no focus trap and no focus return; the install screen is a plain page. C3 left Settings opening from the rail and the port-busy banner (`settingsAt`, `initialSection`). The main merge added the hand-off Add dialog (`handoffId`, `handoffShown`, `handoffClose`) and fixed the stacking rule: Settings renders before AddDialog, so a hand-off paints above Settings.

## 2. Scope

In scope:
- `SettingsDialog`: the drawer layout; a Downloads heading (`data-section="downloads"`); the port field moves under the Browser heading; Esc; focus trap; focus on open; focus return; section icons; Save and Close pinned at the foot; the paired-at time in `S.dateLocale` (merge review N2). Fields, validation and save behaviour unchanged.
- `AddDialog`: the sheet layout with a thumbnail-and-title header; Esc; focus trap; focus on open; focus return. The hand-off logic (`handoffShown` effect, `close()` calling `handoffClose`, `handoffId` on submit) is unchanged.
- `InstallScreen`: a card with the mark and one lane per tool, driven by `onInstallProgress`.
- `App`: `inert` on the rail and the frame while a dialog is open; `inert` on the drawer while the sheet is open.
- `Rail`: one new prop, `inert`.
- `styles.css`: drawer, sheet, scrim colour, install card, enter animations.
- Strings: the Downloads heading and the install lane label, EN and AR.
- New pure helpers in `src/renderer/src/model/dialogFocus.ts` and `model/install.ts`, with specs.
- The two handed-in inputs: the `initialSection` comment (C3 review, `SettingsDialog.tsx:15`) and FN-5 (C4: dialog `z-index` may be added, `.jobs { isolation: isolate }` never removed).

Out of scope:
- The thumbnail element: today's `<img src>` stays; C6 replaces it with `Thumb` (architecture C5/C6 boundary).
- Any change to settings fields, their validation, `setSettings`, `settingsOutcome`, pairing, `updateYtDlp`, `installBinaries`, `onInstallProgress`, the hand-off model or IPC.
- Any `e2e/real` edit (no hook moves; section 5).
- An exit animation on any `.dialog` node (R13), and any animation on `.backdrop` (its opacity would fade the panel too).
- A "verified" install stage (the events carry none).
- Closing a dialog by a click on the scrim (decision D-C5-3).
- Exporting or changing anything in `model/laneView.ts` (its `clampScale` is not reused, so C4's file is untouched).

## 3. Files

Created:
- `src/renderer/src/model/dialogFocus.ts`: `isCloseKey`, `trapStep`, `pickReturnTarget`, `FOCUSABLE` (section 6.1).
- `src/renderer/src/model/install.ts`: `installFill`, `installPercent` (section 6.2).
- `src/renderer/src/components/useDialogFocus.ts`: one hook used by both dialogs (section 4.4).
- `tests/renderer/dialogFocus.test.ts`, `tests/renderer/install.test.ts`, `tests/renderer/dialogSources.test.ts`.

Modified:
- `components/SettingsDialog.tsx`, `AddDialog.tsx`, `InstallScreen.tsx`, `Rail.tsx`, `App.tsx`, `styles.css`, `strings.ts`, `strings.ar.ts`.
- `tests/renderer/shellSources.test.ts` and `rowSources.test.ts`: only the superseded cases of section 9.

Imports: `model/*.ts` import nothing from components, `react` or `window`; `useDialogFocus.ts` imports `react` and `../model/dialogFocus` only.

Stay green unchanged (checked): `tests/renderer/icons.test.ts:233-245` (only requires the files to exist and bans nine glyphs), `consumers.test.ts:80-103` (bans `.error`/`.message` reads outside `errors.ts`), `palette.test.ts` (no custom property is added, section 4.1), `handoffStacking.test.ts`, `handoffRemount.test.ts`.

## 4. Design

### 4.1 Shared rules for both dialogs

- Root: unchanged, `<div className="backdrop" role="dialog" aria-modal="true" aria-label={…}>`, with exactly that static class string (A3 stacking spec rule 2). It gains, after the class: `ref={root}`, `tabIndex={-1}` (so a click on the scrim or on plain panel text focuses the root and Esc still reaches its handler), `onKeyDown={onKeyDown}`, and for Settings `inert={inert}`.
- Panel: the child keeps `className="dialog"` plus one modifier: `"dialog drawer"` (Settings), `"dialog sheet"` (Add). `.dialog` is present only while the dialog is open and leaves the DOM in the commit that closes it, as today. No exit animation.
- Layout inside the panel, in this order: `<h2 tabIndex={-1}>` title; `<div className="dialog-body">` (the only scrolling element) holding every field; then, outside the body, `p.error` (when set) and `.dialog-actions`. So a failed Save or Download shows its error next to the buttons whatever the scroll position. The `.dialog-actions` buttons keep their names and order (Close, then the primary).
- CSS for the layout: `.dialog.drawer, .dialog.sheet { overflow: hidden; max-height: none; block-size: 100%; border-radius: 0; border: 0; }`, placed in the file before the `.dialog.drawer` and `.dialog.sheet` rules of 4.2/4.3 (same specificity, so their `border-inline-*` wins) (the base `.dialog` keeps `overflow-y: auto`, `max-height: 100%`, `padding: 18px`, `gap: 12px` for nothing else, since no other `.dialog` remains); `.dialog-body { flex: 1; min-block-size: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }`.
- Stacking: render order only. App renders `SettingsDialog` before `AddDialog` as siblings (unchanged since the merge), both roots are `position: fixed` through the one `.backdrop` rule, so the sheet paints above the drawer, and both paint above the list (which comes before them in the DOM). No `z-index` is added anywhere; FN-5's permission is not used. `.jobs { isolation: isolate }` stays, once.
- Scrim: `.backdrop` background becomes `color-mix(in srgb, var(--chrome) 62%, transparent)`, replacing the literal `rgb(0 0 0 / 45%)` (C1 left it to C5). It is a light veil in light mode and a dark one in dark mode, from an existing token, so no custom property is added (`palette.test.ts:254-281` require exactly the 17 palette properties as `#RRGGBB`) and no literal colour. The list stays visible, faded. Two open dialogs stack two veils; accepted.
- The `.backdrop` rule changes to an edge layout shared by both panels: `display: flex; align-items: stretch; padding: 0;` (no `justify-content`). Each panel places itself with an automatic margin (4.2, 4.3). No other rule may name `backdrop` (A3 stacking spec rule 3). `position: fixed; inset: 0` stay.

### 4.2 Settings drawer

- Panel `.dialog.drawer`: `inline-size: min(470px, 100vw - 56px)`; `margin-inline-end: auto` (inline start, the rail's side, covering the rail); `border-inline-end: 1px solid var(--line)`. At the 706px viewport minimum it is 470px.
- Headings, in the order of `SETTINGS_SECTIONS` (`appearance, downloads, browser, tools`), each `<h3 data-section="<id>" tabIndex={-1}>` with an `<Icon name=…/>` before the text: `palette`, `download`, `globe`, `wrench`. `Icon` is already `aria-hidden`, so the heading's name stays its text.
- Field grouping (only order and headings change):
  - Appearance: language, theme (as today).
  - Downloads (new heading, text `S.downloadsSection`): download folder + Browse, ask every time, max concurrent, speed limit, default quality, default subtitles, prefer MP4, auto-resume.
  - Browser: the server port field (moved here from above the panel), then `BrowserPanel`'s content. `BrowserPanel` no longer renders the `<h3>`; `SettingsDialog` renders it, right before the port field.
  - Tools: as today.
- The pairing code's inline `fontFamily: 'monospace'` stays (C1 left it to C5: kept).
- The paired-at time (`SettingsDialog.tsx:139`, `new Date(p.pairedAt).toLocaleString()`) becomes `toLocaleString(S.dateLocale)`, so Arabic shows Western digits whatever the host locale (merge review N2; `S.dateLocale` is `en-GB` / `ar-EG-u-nu-latn`, as `format.ts:77,83` use).
- `initialSection`: behaviour as C3 4.7 and C3 amendment A3, on mount only; the heading is looked up through the existing panel ref `dialog` (`SettingsDialog.tsx:167`) and now scrolls inside `.dialog-body`. With the Downloads heading, `'downloads'` scrolls and focuses like the others. The Props JSDoc (line 15) becomes: "On mount only: the section whose heading is scrolled into view (as near the top as the scroll range allows) and focused. null or absent: none." The effect comment loses "(downloads, until it has one)".

### 4.3 Add sheet

- Panel `.dialog.sheet`: `inline-size: min(560px, 100vw - 56px)`; `margin-inline-start: auto` (inline end); `border-inline-start: 1px solid var(--line)`.
- Header `.probe-head` (first in `.dialog-body`): a fixed 16:9 box `<span className="probe-thumb">` (`flex: none; inline-size: 160px; aspect-ratio: 16 / 9; border-radius: 6px; background: var(--track); overflow: hidden`) holding today's `<img src alt="">` when `probe.kind === 'media' && probe.thumbnail`, else empty; then the title `<strong dir="auto" title={title}>`, at most two lines (rule `.probe-head strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }`). The rules `.probe-head { align-items: center }` and `.probe-head img { width: 120px }` (`styles.css:1125-1134`) are replaced: `.probe-head { display: flex; gap: 12px; align-items: start; }`, `.probe-thumb img { inline-size: 100%; block-size: 100%; object-fit: cover; display: block; }`. The box is drawn for every probe kind, so the header height does not depend on the image. C6 swaps the `img` for `Thumb` inside the same box.
- Everything else keeps its markup and order inside `.dialog-body`: the first `select` in `.dialog` is quality; `fieldset.entries` with `legend`, `li`, `span.num`, checkboxes (disabled for unavailable entries); the folder row.

### 4.4 Esc, focus trap, focus on open, focus return (`useDialogFocus`)

Signature: `useDialogFocus(root: RefObject<HTMLDivElement | null>, onClose: () => void, fallbacks: readonly string[]): (e: ReactKeyboardEvent<HTMLDivElement>) => void`. `root` is the ref on the `backdrop` root element (4.1). Each dialog calls it once, at the top of its body (before any effect it declares).

1. Opener, read during render, inline in the initialiser (no helper): `const [opener] = useState<HTMLElement | null>(() => { const el = document.activeElement; return el instanceof HTMLElement && el !== document.body ? el : null; })`. This runs before the commit that mounts the dialog and sets `inert`, so it sees the control that opened it (the rail button, the banner button, the link field or Add button, or an element of the drawer for a sheet over it). Under `StrictMode` (`main.tsx:15`) the initialiser may run twice in development, both times before the commit, with the same answer.
2. Focus on open: one `useEffect(() => { … }, [])`: if `document.activeElement` is not inside `root.current`, focus the panel's `h2` with `{ preventScroll: true }`. Because Settings' `initialSection` effect may run before or after it (both are in `SettingsDialog`, in declaration order), the result is the same either way: if this effect runs first it focuses the `h2` and the `initialSection` effect then moves focus to the heading; if it runs second it sees focus inside the root and does nothing.
3. `onKeyDown(e)`:
   - `isCloseKey(e.nativeEvent)` true (section 6.1; the native event, because React's `KeyboardEvent` has no `isComposing`): `e.preventDefault()`, then `onClose()`. Settings passes its `onClose`; Add passes its own `close()`, so Esc on a hand-off sheet calls `handoffClose` exactly as the Close button does. Esc while an Add submit is running behaves exactly as Close does today (the button is not disabled while busy).
   - `e.key === 'Tab'` with no Ctrl, Alt or Meta: list the elements of `root.current.querySelectorAll<HTMLElement>(FOCUSABLE)` (document order; this exact form); compute the position of `document.activeElement` (section 6.1: `before` = how many listed elements precede it in document order, `listed` = whether it is one of them; `null` when it is not inside the root); `trapStep(position, list.length, e.shiftKey)` gives an index or `null`. When not null: `e.preventDefault()`, then focus `list[index]`. Otherwise the browser's own Tab order applies.
   - The handler is on the root, so a key in the sheet never reaches the drawer (siblings, not nested).
4. Focus return: the same mount effect returns a cleanup (a passive effect: it runs after the closing commit's DOM mutations, so an `inert` removed in that commit is already gone). It builds `[opener, ...fallbacks.map((s) => document.querySelector<HTMLElement>(s))]`, describes each as `{ connected: el.isConnected, inert: el.closest('[inert]') !== null, disabled: el.matches(':disabled') }` (or `null`), and focuses the element at `pickReturnTarget(…)` (section 6.1). When it returns -1, nothing is focused.

Fallbacks:
- Settings: `['nav.rail .rail-settings']`. Covers Save with a language change: App's `key={lang}` subtree remounts in the same commit that closes the drawer, so the recorded opener is detached; the new tree's rail button is found by class. The new `UrlBar` focuses its field through `autoFocus` during that commit; the drawer's passive cleanup runs later and moves focus to the rail button, which is the stated result.
- Add: `['.dialog.drawer h2', 'header.urlbar input']`. A sheet opened over the drawer returns into the drawer (its opener is an element of the drawer). After a pasted link the opener is the link field (Enter) or the Add button, which is disabled once the field is cleared, so the return skips it and lands on the link field.

### 4.5 `App` and `Rail`: what is inert

- `const dialogOpen = settingsAt !== null || adding !== null;`
- `Rail`'s and `SettingsDialog`'s new prop is `inert: boolean` (required; App always passes it).
- `<Rail … inert={dialogOpen} />` and `<div className="frame" inert={dialogOpen}>`. Rail forwards it to `<nav className="rail" … inert={inert}>`. With this, a click on the scrim followed by Tab cannot reach the list, the strip, the banners or the rail.
- `<SettingsDialog … inert={adding !== null} />`, forwarded to its root `backdrop` div. While the sheet is open, the drawer cannot take focus.
- `shortcutEnabled` stays `adding === null && settingsAt === null` (C3), equal to `!dialogOpen`.
- `inert` is a boolean prop in React 19's types (renders `inert=""` or removes it).

### 4.6 Install card

- `main.install` stays (e2e). Inside: `<div className="install-card">` with `<LogoMark size={40} />`, `h1`, `p`, the tool list, `p.error`, the button.
- Each `li` (from `S.installTools`): `<span><strong>{name}</strong> — {what}</span>` (one grid row; `li strong` still matches); then, only once a progress event for that tool has arrived (`progress[name] !== undefined`, as today's `span.pct`):
  - a lane `<span className="lane-track" role="progressbar" aria-label={S.installProgress(name)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={installPercent(progress[name])}>` with `<i className="lane-fill" style={{ '--f': installFill(progress[name]) } as CSSProperties} />` (C4's lane classes, element and cast, as `Lanes.tsx:10,20` and `GroupRow.tsx:90`; the value from the percent itself, not from the fraction, so 57 stays 57);
  - `<span className="pct"> {progress[name]}%</span>` exactly as today.
  Before Install is pressed no lane is drawn, so no indeterminate progress bar is announced.
- Button texts and `p.error` unchanged (`Install`, `Installing…`, retry text).
- Card style: `.install-card { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 24px; display: flex; flex-direction: column; gap: 12px; }`; `.install { max-width: 560px; margin: 0 auto; padding: 48px 20px; }` (today's rule keeps its role); `.install li { display: grid; gap: 4px; padding: 4px 0; }` so the lane sits on its own line under the name.

### 4.7 Motion

- `.dialog.drawer`: `animation: drawer-in 180ms ease-out` (from `transform: translateX(-16px); opacity: 0` to none and 1); `[dir='rtl'] .dialog.drawer { animation-name: drawer-in-rtl }` (`translateX(16px)`). `.dialog.sheet`: `sheet-in` (`translateX(16px)`), `[dir='rtl']` `sheet-in-rtl` (`translateX(-16px)`). Keyframes hold only `transform` and `opacity` (`rowSources.test.ts:1121-1130`).
- Enter only. The existing single reduced-motion block and the hidden-document pause rule cover them; no new media block.
- No `left`/`right` properties (C3's ban); `translateX` is a transform value.
- New CSS comments must not contain the words counted in the raw file: `prefers-reduced-motion`, `animation-play-state`, `isolation` (`rowSources.test.ts:977,1109,1114`, `shellSources.test.ts:245`).

### 4.8 Strings

| Key | EN | AR |
|---|---|---|
| `downloadsSection` | `Downloads` | `التنزيلات` |
| `installProgress` | `(name: string) => \`${name} download progress\`` | `(name: string) => \`تقدم تنزيل ${name}\`` |

No other key changes. Arabic uses تنزيل and Western digits (strings tests).

## 5. e2e hooks kept (architecture section 8)

Kept as they are: `main.install` with `li strong`, `li .pct`, `p.error`, button Install; `.dialog` present while open and gone in the closing commit; the first `.dialog select` is quality; `.dialog .dialog-actions button.primary`; `.dialog fieldset.entries` with `legend`, `li`, `span.num`, `input[type=checkbox]`, `input[type=checkbox]:disabled`; `.dialog ul.tools li`; `.dialog p.note`; `.dialog label` containing "Speed limit" with its `input`; `nav.rail button[aria-label=Settings]`; the English button names. `e2e/real` is not edited.

## 6. Pure parts and their acceptance tables

### 6.1 `model/dialogFocus.ts`

- `isCloseKey(e: { key: string; isComposing: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean` — true exactly when `key === 'Escape'`, not composing, and no modifier is held. (A DOM `KeyboardEvent` satisfies the type.)

| Input (fields not named are false) | Result |
|---|---|
| `key: 'Escape'` | true |
| `key: 'Escape', isComposing: true` | false |
| `key: 'Escape'` with `ctrlKey` / `altKey` / `metaKey` / `shiftKey` | false (each) |
| `key: 'Esc'`, `'escape'`, `'Enter'`, `''` | false |

- `TabPosition = { before: number; listed: boolean }`. `trapStep(position: TabPosition | null, count: number, backwards: boolean): number | null` — the index Tab must move focus to by hand, else `null` (the browser's order applies). `position` null means focus is outside the root.
  - `count` ≤ 0 or not an integer: null.
  - `position` null: forward 0, backward `count - 1`.
  - `before` not an integer, negative, or greater than `count`, or `listed` with `before` equal to `count`: treated as `position` null.
  - Forward: the next listed index is `before + 1` when `listed`, else `before`; when that equals `count`, return 0; otherwise null.
  - Backward: the previous listed index is `before - 1`; when it is below 0, return `count - 1`; otherwise null.

| position, count, backwards | Result | Case |
|---|---|---|
| any, 0, any | null | nothing focusable |
| null, 3, false / true | 0 / 2 | focus outside the root |
| `{0, true}`, 3, true | 2 | Shift+Tab on the first |
| `{2, true}`, 3, false | 0 | Tab on the last |
| `{1, true}`, 3, false / true | null / null | middle |
| `{0, true}`, 1, false / true | 0 / 0 | the only one |
| `{0, false}`, 3, false / true | null / 2 | on the root or the `h2` (before every listed element) |
| `{2, false}`, 5, false / true | null / null | on a section `h3` in the middle |
| `{5, false}`, 5, false / true | 0 / null | on unlisted text after the last |
| `{-1, true}`, 3, false / true | 0 / 2 | invalid position, as null |
| `{4, false}`, 3, false / true | 0 / 2 | invalid position, as null |
| `{1.5, true}`, 3, false / true | 0 / 2 | invalid position, as null |
| `{3, true}`, 3, false | as null → 0 | listed at `count` is impossible |

- `pickReturnTarget(candidates: ReadonlyArray<{ connected: boolean; inert: boolean; disabled: boolean } | null>): number` — the index of the first candidate that is non-null, connected, not inert and not disabled; -1 when none.

| Candidates | Result |
|---|---|
| `[]` | -1 |
| `[null, ok]` | 1 |
| `[detached, ok]` | 1 |
| `[inert, detached, ok]` | 2 |
| `[disabled, ok]` | 1 |
| `[ok, ok]` | 0 |
| `[inert, null]` | -1 |

- `FOCUSABLE` (exported string): `'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])'`. So the root, the `h2` and the `h3`s (all `tabIndex={-1}`) are never listed. Spec: the string equals that text, and its comma parts each end in `:not([tabindex="-1"])`.

### 6.2 `model/install.ts`

- `installFill(pct: number | undefined): number` = `Math.min(1, Math.max(0, pct / 100))` for a finite `pct`, else 0.

| Input | Result |
|---|---|
| `undefined`, `NaN`, `Infinity`, `-Infinity` | 0 |
| `-5` | 0 |
| `0`, `37`, `100` | 0, 0.37 (exactly `37 / 100`), 1 |
| `140` | 1 |

- `installPercent(pct: number | undefined): number` = `Math.floor(Math.min(100, Math.max(0, pct)))` for a finite `pct`, else 0. The `aria-valuenow` of an install lane.

| Input | Result |
|---|---|
| `undefined`, `NaN`, `Infinity`, `-Infinity` | 0 |
| `-5` | 0 |
| `0`, `57`, `58`, `100` | 0, 57, 58, 100 |
| `57.9` | 57 |
| `140` | 100 |

### 6.3 Text checks (`tests/renderer/dialogSources.test.ts`, code with comments removed, whitespace runs as one space)

1. Both dialog roots match `return (\s*<div className="backdrop"\s` exactly once (as the A3 spec); each root tag holds `tabIndex={-1}`, `onKeyDown=` and `ref=`; the panels are `className="dialog drawer"` / `className="dialog sheet"`; each panel has an `<h2` with `tabIndex={-1}` and a `<div className="dialog-body">` element. The body's end is found by counting `<div` against `</div>` from the `dialog-body` tag (neither file has a self-closing `div`); in the dialog component, `className="dialog-actions"` and the dialog's own `className="error"` both come after that end. (In `SettingsDialog.tsx` the dialog component is the text from `export function SettingsDialog(`; `BrowserPanel`'s own `p.error` above it stays inside the body.)
2. `SettingsDialog.tsx` has four `<h3` with `data-section` and `tabIndex={-1}`, whose `data-section` values appear in the order of `SETTINGS_SECTIONS`; between each `data-section=` and the next `</h3>` there is `<Icon name="…"`, with `palette`, `download`, `globe`, `wrench` in that order.
3. `BrowserPanel`'s function body contains no `<h3`; `set('serverPort'` comes after `data-section="browser"` and before `<BrowserPanel`.
4. `SettingsDialog.tsx` calls `useDialogFocus(` with `onClose` and `'nav.rail .rail-settings'`; `AddDialog.tsx` calls it with `close` (and not `onClose`) and `'.dialog.drawer h2'`, `'header.urlbar input'`; in each file the `useDialogFocus(` call comes before the first `useEffect(` of the dialog component (in `SettingsDialog.tsx`, the first after `export function SettingsDialog(`; `BrowserPanel`'s effects above it do not count).
5. `useDialogFocus.ts`: `useState` with an arrow initialiser whose body contains `document.activeElement` (inline, as 4.4 rule 1); exactly one `useEffect(` whose dependency list is `[]` and whose body returns a cleanup that calls `pickReturnTarget(`; no `useLayoutEffect`; `isCloseKey(e.nativeEvent)`; `preventDefault()` between `isCloseKey(` and `onClose(`, and between `trapStep(` and the next `.focus(`; `querySelectorAll<HTMLElement>(FOCUSABLE)`; `closest('[inert]')`; `isConnected`.
6. `App.tsx`: `inert={dialogOpen}` on `<Rail` and on the `frame` div; `dialogOpen` defined as `settingsAt !== null || adding !== null`; `<SettingsDialog` has `inert={adding !== null}`; `SettingsDialog` still before `AddDialog`.
7. `Rail.tsx`: the `<nav className="rail"` tag carries `inert={inert}`.
8. `InstallScreen.tsx`: `main className="install"`, `install-card`, `<LogoMark`, `lane-track`, `role="progressbar"`, `installFill(`, `aria-valuenow={installPercent(`, `as CSSProperties`, `className="pct"`, `<strong>`.
9. `styles.css`: a rule for `.dialog.drawer` holds `min(470px, 100vw - 56px)` and `margin-inline-end: auto`; for `.dialog.sheet`, `min(560px, 100vw - 56px)` and `margin-inline-start: auto`; `.dialog-body` holds `overflow-y: auto` and `min-block-size: 0`; `.backdrop` holds `color-mix(in srgb, var(--chrome)` and `padding: 0`; no `rgb(0 0 0 / 45%)` remains; no `z-index` in a rule whose selector holds `.dialog`, `.drawer`, `.sheet` or `.backdrop`; `isolation` appears once; exactly one `prefers-reduced-motion`; no `animation` property on a rule whose selector holds `.backdrop`.
10. `SettingsDialog.tsx` has `toLocaleString(S.dateLocale)` and no `toLocaleString()` with empty parentheses.
11. Strings: `downloadsSection` and `installProgress` exist in EN and AR (the parity test already enforces it).

## 7. Accessibility

- Each dialog keeps `role="dialog"`, `aria-modal="true"`, `aria-label`. Focus moves into it on open (its `h2`, or the section heading). Tab and Shift+Tab stay inside. Esc closes while focus is anywhere in the dialog, including after a click on the scrim (the root takes focus). Focus returns to the opener or the fallback.
- The background is `inert` (rail, frame; and the drawer under the sheet): not focusable, not clickable, hidden from assistive technology.
- Section icons and the install mark are decorative (`aria-hidden`). The install lanes are named `progressbar`s with a value, drawn only once progress exists.
- Focus rings: no new rule removes an outline. The root's `tabIndex={-1}` focus shows no ring only if the existing `:focus-visible` rules do not match a mouse-focused element (Chromium does not set `:focus-visible` on a mouse click on a non-input); nothing is added for it.
- Contrast: no text on `--chrome` (the panels are `--surface`); the veil is decoration.

## 8. Manual checks for C5 (rendered; the orchestrator runs them on the built app)

1. Rail Settings and an Add sheet at viewports 1400, 1120, 900, 899, 760 and 706, en and ar: the drawer comes from the rail's side (right in Arabic), the sheet from the other side, each fits (drawer 470px, sheet 560px or `100vw - 56px`), the list visible and faded behind, Save/Download and Close at the foot with a long body scrolled.
2. Port-busy banner "Open settings": drawer open with the Browser heading visible and focused; Close returns focus to the banner button.
3. Keyboard: Tab and Shift+Tab cycle inside the drawer and inside the sheet, including from the Browser heading after "Open settings" (Tab reaches the port field next); Esc closes each; focus returns to the rail button, to the banner button, to the link field after a pasted link (Enter and Add-button paths), into the drawer after a sheet over it.
4. Click on the scrim, then Esc: the dialog closes. Click on plain panel text, then Tab: focus stays in the dialog.
5. Save with a language change: the drawer closes, the window switches language, focus is on the rail's Settings button.
6. Extension hand-off while the drawer is open (architecture check 19): the sheet shows above the drawer and has focus; Close returns focus into the drawer.
7. Add sheet with a thumbnail, with none (file, playlist), and with a broken image URL: the 16:9 box holds its size in all three.
8. First run (scratch profile): the card, no lanes before Install, three lanes moving with their percents, error and Retry.
9. Animation effects off: nothing slides.
10. Arabic with a paired browser: the paired-at time has Western digits.
11. `npm run e2e:real -- all` passes (no hook moved).

## 9. Superseded tests and gates

Superseded (each edited in the C5 tests lane, nothing else in those files):
- `shellSources.test.ts` "components/SettingsDialog.tsx … every heading, the mount effect": `it.each(['appearance','browser','tools'])` gains `'downloads'`; "has a heading for every settings section but downloads, which has none until C5" becomes "has a heading for every settings section"; "has exactly three h3 headings …" becomes four; the prop list gains `inert` (`['inert','initialSection','onClose','onNotice','onSaved','settings']`).
- `shellSources.test.ts` "components/Rail.tsx … takes exactly filter, counts, onFilter and onOpenSettings" gains `inert`.
- `rowSources.test.ts` "styles.css, motion (6.9, D4)": "the @keyframes names are exactly …" becomes the nine names `drawer-in, drawer-in-rtl, job-flash, lane-sheen, lane-sheen-rtl, lane-zip, lane-zip-rtl, sheet-in, sheet-in-rtl`; "every declaration inside a @keyframes block is transform or opacity" keeps its rule with `found.length` 9.
- `rowSources.test.ts` 6.9 "no rule whose selector contains .backdrop or .dialog holds z-index": not superseded (C5 adds none; FN-5 not used). The tests lane confirms it still passes.

Gates (orchestrator): `npm run typecheck`, `npm run lint`, `npm run build`, the touched specs, the full suite under the lock, then `npm run e2e:real -- all` under the lock (architecture: after C5), and the manual checks of section 8.

## 10. Edge cases

| Case | Behaviour |
|---|---|
| Esc while a `<select>` popup is open | The popup may take the key; a second Esc closes the dialog. Either outcome is acceptable; no rule depends on it. |
| Esc during IME composition | Ignored (`isComposing` of the native event). |
| Esc on a hand-off sheet | `close()`: `handoffClose(handoffId)` then `onClose()`, as the Close button. |
| `handoffShown` answers false and closes the sheet | Unmount cleanup returns focus by the same rule. |
| A hand-off replaces an open hand-off sheet (new `key`) | The new sheet's opener is read during its render, while the old sheet still holds focus; that element is detached once the old sheet unmounts, so at the new sheet's close the return falls back (drawer `h2` if the drawer is open, else the link field). The old sheet's cleanup runs while the drawer and frame are still inert (the new sheet is open), finds nothing usable and does nothing; the new sheet's mount effect then focuses its `h2`. Accepted (D-C5-5). |
| Save resolves after a hand-off sheet opened over the drawer | The drawer closes under the sheet (its cleanup finds the rail and frame inert while the sheet is open and does nothing). The sheet's opener (in the drawer) is then detached; at the sheet's close the return falls back to the link field. With a language change both dialogs' subtree remounts: the sheet remounts too (it is inside `key={lang}`), its new opener is read during render (likely `null` or the new link field) and the fallback applies at its close. |
| Settings Save with a language change | Subtree remount; opener detached; `UrlBar`'s `autoFocus` runs in the commit; the drawer's passive cleanup then focuses the new `nav.rail .rail-settings`. |
| Settings Save that fails | Drawer stays open; `p.error` shows next to the buttons; focus unchanged. |
| A dialog opens while the window is hidden | Enter animation paused by the hidden-document rule, plays on show. Accepted. |
| Install progress for a name not in `S.installTools` | Not drawn (as today). |
| Install progress value out of range | Lane clamps (`installFill`); the percent text shows the value as sent, as today. |
| `initialSection` names a section whose heading is missing | Nothing (C3 rule); all four now exist. |
| StrictMode double effects in development | The mount effect runs, cleans up and runs again. The simulated cleanup runs while the rail and frame (and the drawer, for a sheet) are still inert, so `pickReturnTarget` usually returns -1 and nothing is focused; focus stays where the first run put it (the `h2`, or the section heading), and the second run sees it inside the root and does nothing. Development only; the built app runs each once. |
| Window narrower than 470 + 56 | Not reachable (viewport minimum 706). |

## 11. Decisions (orchestrator, PROVISIONAL, not confirmed by the owner)

- D-C5-1: Focus on open goes to the panel's `h2` (title announced), unless `initialSection` focused a heading.
- D-C5-2: Add sheet width `min(560px, 100vw - 56px)`; thumbnail box 160px, 16:9.
- D-C5-3: A click on the scrim does not close a dialog (a half-filled form is not lost); it focuses the dialog root.
- D-C5-4: Port field moves under the Browser heading.
- D-C5-5: A replaced or re-parented sheet hands focus to the fallback, not to its first opener.
- D-C5-6: The veil is `color-mix(in srgb, var(--chrome) 62%, transparent)`, no new token; no backdrop animation.
- D-C5-7: The install lanes appear only once their tool reports progress.

## 12. Boundary check

- With C3: `settingsAt` and its two openers kept; `initialSection` kept, `'downloads'` now works; `data-section` + `tabIndex={-1}` kept and the fourth added; the opener is read from `document.activeElement` when the drawer opens (C3 12 "C5's reading"; read during render so `inert` cannot have moved it); `shortcutEnabled` unchanged; the 56px in the panel widths matches the icon rail.
- With C4: no `z-index` added; `.jobs { isolation: isolate }` kept once; `.lane-track`/`.lane-fill`/`--f` reused for install lanes as C4 12 allows (no contract); `laneView.ts` untouched; four keyframes added beside C4's five, and C4's keyframe-name assertion superseded accordingly.
- With A3 (main): both roots stay `className="backdrop"` (attributes added after it); Settings before AddDialog; no rule names `backdrop` but `.backdrop`; AddDialog's `handoffShown` effect, `close()`, `handoffId` on submit and `key` unchanged; `opened` still means "the add dialog is showing".
- With C6: the `img` stays inside `.probe-thumb`; C6 replaces only the `img` with `Thumb` and keeps the box.

## Changes from r1

Round 1: codebase-details 6 BLOCKING / 6 NON-BLOCKING; implementation-readiness 6 BLOCKING / 9 NON-BLOCKING (findings: `.superpowers/design/c5-critique-r1-codebase.md`, `c5-critique-r1-readiness.md`).
- Opener read during render, not in the mount effect; the false "child effects run first" sentence removed; hook call before the first effect (CB-5, IR-1, IR-2).
- Root gets `tabIndex={-1}` so Esc works after a scrim click (IR-3, CB-11).
- `trapStep` takes a position (`before`, `listed`) so a focused middle heading keeps the browser's order (IR-4); `FOCUSABLE` excludes `tabindex="-1"` on every part (IR-11).
- `isCloseKey(e.nativeEvent)` (CB-6, IR-5).
- No `--scrim` custom property (palette spec); veil from `--chrome` with `color-mix` (CB-1).
- Keyframe-name assertion superseded, nine names; `scrim-in` dropped (CB-2, IR-15).
- `as CSSProperties` cast; `RefObject<HTMLDivElement | null>`; root ref named (CB-3, CB-4, IR-7).
- `.dialog-body` and panel CSS given; `p.error` outside the scroller; `.probe-head` rules replaced; line-clamp complete (CB-7, CB-8, IR-8, IR-9).
- Install: own `installFill` (`pct / 100`), floor, `span.lane-track`, lanes only after the first event (CB-9, IR-12).
- Raw-file word counts noted (CB-10); disabled checkbox hook listed (CB-12); text-check anchors made exact (IR-10); icons/consumers specs checked green (IR-6); edge rows and widths added (IR-13, IR-14); `disabled` added to `pickReturnTarget`.

## Changes from r2

Round 2 (one fresh re-checker, Opus 5.5 high): every round-1 BLOCKING closed; 4 BLOCKING / 6 NON-BLOCKING new (`.superpowers/design/c5-critique-r2.md`).
- 6.3 #4 scoped to the dialog component (BrowserPanel's effects come first in the file) (R2-1).
- Opener initialiser written inline, as 6.3 #5 reads it (R2-2).
- `querySelectorAll<HTMLElement>(FOCUSABLE)` prescribed and checked in that form (R2-3).
- `installPercent` added (6.2) for `aria-valuenow`, so 57 stays 57 (R2-4).
- 6.3 #1 says how the body end is found and checks `p.error` outside it; trapStep invalid rows written out; `inert: boolean` required; install name and description in one span; shared panel rule placed first; line-clamp selector named; StrictMode row corrected (R2-5..R2-10).

## Round 3

One fresh re-checker (Opus 5.5 high): R2-1..R2-4 closed; installPercent, installFill and all 13 trapStep rows recomputed and right; 0 BLOCKING, 1 NON-BLOCKING (StrictMode row wording, applied before freeze).
