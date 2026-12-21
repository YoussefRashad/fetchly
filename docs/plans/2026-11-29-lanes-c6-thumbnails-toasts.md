# Fetchly "Lanes" UI redesign — C6 Thumbnails and the completion toast

- Date: 2026-11-29. Branch: `feat/lanes-redesign`. Target file: `docs/plans/2026-11-29-lanes-c6-thumbnails-toasts.md`. Revision r2, FROZEN 2026-11-29. Critique: 2 rounds (Opus 5.5 high goldfish swarm; round 2: 0 BLOCKING, 3 NON-BLOCKING applied as wording fixes in 6.6 #6, the property test and sections 12-13). Line numbers are at `e79ae27`; at `3a6ecb0` (C5 amendments 1 and 2) `styles.css` lines after 1245 are 5 lower. This file is never edited; changes go through amendments. Decisions D-C6-1..14 are PROVISIONAL (orchestrator for the owner). What changed from r1 is listed at the end ("Changes from r1").
- Parent: `docs/plans/2026-11-24-lanes-redesign-architecture.md` (r3, frozen): its C6 section (lines 325-346), section 4 (D1-D12 and the provisional table, line 99: only this plan may amend "the toast's document-visible rule" and 7.11's clock, using PV-1), 7.6, 7.7, 7.11, section 8, section 9 rows 14-15, section 10 rows tagged C6, section 11 (B6, Q3, Q4, Q13, R3, R10, R11) and section 12 (the two-detector risk, the waiting-toast risk, the sleep risk), the C11 section (lines 383-402) and 7.12 bind this plan.
- Previous components, frozen: C1 (`…-lanes-c1-foundation.md`), C2 (`…-lanes-c2-view-models.md` + amendment 1), C3 (`…-lanes-c3-shell.md` + amendment 1), C4 (`…-lanes-c4-rows.md` + amendments 1 and 2), C5 (`docs/plans/2026-11-29-lanes-c5-drawer-sheet-install.md`, frozen, implemented and committed at `e79ae27`: C6 is planned against that code).
- BLOCKING inputs handed to this plan: C2 amendment 1 A2 (group cancel over-report) and A6 (thumbnail host check only). Both are settled in 4.4 and 4.8.
- Class: component plan of a large task. No main-process change, no saved-state change, no migration, so no rollback section. Revert = revert the C6 commit. (4.8 records a main-process option for the owner; it is not part of this plan.)
- Line numbers: the files C5 touched (`App.tsx`, `AddDialog.tsx`, `SettingsDialog.tsx`, `InstallScreen.tsx`, `Rail.tsx`, `styles.css`, `strings.ts`, `strings.ar.ts`, and the specs `rowSources`, `shellSources`, `dialogSources`) are read at `e79ae27` (HEAD, "feat(renderer): Lanes C5 Settings drawer, Add sheet and install card"). Every other file cited is unchanged between `3b015e9` and `e79ae27` (`git-safe diff 3b015e9..e79ae27 --stat`), so its numbers hold at both.
- Sources read at `e79ae27` (C5-touched files) or `3b015e9` (unchanged since):
  - plans: the architecture (whole); `probe-pv1.md` (whole); C2 amendment 1 (whole), C2 plan lines 26-40 and 878-900 ("With C6"); C3 plan section 5 (lines 604-653) and "With C6 and C11" (lines 1103-1107); C4 plan "With C6" (lines 1283-1289) and FN-1..FN-6 (lines 1515-1525); C4 amendment 1 lines 50-70; C4 amendment 2 lines 120-144; C1 boundary table (lines 735-760); C5 plan (whole).
  - renderer at `e79ae27`: `App.tsx` (1-249: snapshot state 35, `refresh` 58-60, `model.current` written during render 63-69, `openAdding`/`closeAdding` 75-87, `onChanged(setSnapshot)` 141, `refresh()` 145, visibility effect 156-161, early returns 181-192, `dialogOpen` with its comment 196-198, `key={lang}` 201, frame 204-220, Settings 222-232, AddDialog 234-246); `components/AddDialog.tsx` (1-197: `.probe-thumb` with the `img` 105-106, `submit` 82-97, success branch 95); `components/SettingsDialog.tsx`, `components/InstallScreen.tsx`, `components/Rail.tsx` (C5's `inert` and dialog roots; C6 changes none of them); `strings.ts`, `strings.ar.ts` (no `toast` key yet); `styles.css` (`:focus-visible` 134, `.icon-btn` 155, `.app` 177, `.backdrop` 1077-1084, the four drawer/sheet keyframes 1134-1160, `.probe-head` 1205-1209, `.probe-thumb` 1212-1219, `.probe-thumb img` 1221-1226, `html[data-hidden]` 1323-1328, reduced-motion block 1383-1392).
  - renderer at `3b015e9` (unchanged since): `main.tsx` (StrictMode 15-19); `components/GroupRow.tsx` (react import 1, `act` 27-31, cancel button 71-79); `components/JobList.tsx` 16-30; `components/Icon.tsx` (`aria-hidden` 28); `components/showAllContext.ts`; `model/finished.ts` (1-104; `FinishedEvent` 3-5); `model/thumbnail.ts` (1-50); `model/icons.ts` (23 names); `model/flash.ts`; `model/laneView.ts` 95-124 (`kindIcon` 100-105); `frame.ts` (`isDocumentHidden` 73-76); `index.html` (CSP 5-8).
  - shared: `types.ts` (`Job` 24-73, `Group` 75-81, `ProbeResult` 114-117, `GroupVerb` 139, `Snapshot` 152-156, `Result` 177).
  - preload: `src/preload/index.ts` (whole).
  - main, for A2 and the thumbnail key (unchanged since `3b015e9`): `jobs/queue.ts` 190, 258, 290-302, 350-368, 406-444 (`discard` awaited 412, `this.remove` 421), 597-631, 665-669; `ipc.ts` 227-300 (`linkOf`, `add`), 309-323 (`job`, `group`); `probe.ts` 69-79 (`validateUrl`); `handoff.ts` 145, 266; `shell.ts` 1-35 (tray menu); `index.ts` 205-215; `server/routes.ts` (paths at 59, 73, 85, 94); `server/handoffRoutes.ts` (paths at 46, 78).
  - tests (to learn helpers and the rules C6 must keep green; `rowSources`, `shellSources` and `dialogSources` at `e79ae27`): `tests/renderer/rowSources.test.ts`, `shellSources.test.ts`, `dialogSources.test.ts`, `handoffStacking.test.ts`, `consumers.test.ts`, `icons.test.ts`, `strings.test.ts`, `finished.test.ts`, `thumbnail.test.ts`; `e2e/real/lib.mjs` 222-420.
- Runtime facts this plan relies on: PV-1 (`probe-pv1.md`, Electron 45.4.1 / Chrome 156.0.8078.100, Windows 10.0.26100.8037), findings 1-4; React semantics (a `useState` updater may run twice under StrictMode in development, so no updater in this plan has a side effect; refs survive re-renders; a component above `key={lang}` is not remounted by a language change). One IPC ordering assumption, not probed and the same one today's code makes: messages from main to one window arrive in the order main sent them, so a `snapshot()` reply is never older than an `onChanged` push that main sent before it (4.3). CI runs vitest only, so none of the runtime facts is covered by CI.

## 1. Context

Owner item 6: thumbnails (from Shelf) and an in-app completion toast. Today the Add dialog shows the probe's thumbnail through a bare `<img src>` (`AddDialog.tsx:93`) with no check, and a finish raises only the OS notification from main (`shell.ts`). C2 left `acceptThumbnail`, `rememberThumb`, `thumbFor` and `finishedEvents` ready; 7.11's three functions are C6's to add to `finished.ts` (C2 plan line 32). C3 left one `visibilitychange` effect in `App` for C6 to extend. C5 leaves the Add sheet with a fixed 16:9 `.probe-thumb` box holding today's `<img>`, and makes the rail and frame `inert` while a dialog is open. C11, after C6, stops the OS notification for a finish main announces with `done ≥ 1` while the window is visible and focused, so the toast must be reliable before C11 lands.

## 2. Scope

In scope:
- `Thumb`: the only place a remote image is drawn; fallback tile on a refused URL or a load error; no layout shift.
- The Add sheet: `Thumb` replaces the `img` inside C5's `.probe-thumb` box; a successful media add remembers the thumbnail.
- `Toasts`: the toast region, max 3 visible, 6 s each, paused while the pointer is over a toast, while focus is inside the region, or while a dialog is open; more wait (only for the 3-visible limit); `role="status"`.
- `App`: the one snapshot receive function (both sources), the toast state, the held list, the session thumbnail map, the group-cancel marks, the extended visibility effect, the toast timer.
- 7.11's `LATE_TOAST_MS`, `HeldFinish`, `holdHidden`, `holdWaiting`, `dueOnVisible` in `model/finished.ts`.
- New pure modules: `model/toasts.ts` (toast queue as step functions with explicit time; the receive step; the group-cancel marks), `model/thumbTile.ts` (what a thumbnail box shows), `toastText.ts` (toast words).
- A2: suppress a group toast for a group cancel this window sent. This needs one change in C4's `GroupRow.tsx` (the cancel goes through a context); `JobList`'s props do not change.
- A6: decided (4.8): no request-time enforcement in C6.
- CSP: `data:` leaves `img-src`; the build gate.
- Strings (EN, AR) for the toast; styles and one enter animation.

Out of scope:
- Thumbnails in rows (C4: "Rows show no thumbnail and no toast"; `JobList`'s props unchanged), in the OS notification (Q4), for playlist entries or members (architecture section 3), on disk, or a thumbnail check in `parseProbe` (Q13).
- A toast for a failed or skipped lone job (Q3), or for a playlist with no done member.
- Any main-process, preload, IPC or persisted-state change. Any change to `finishedEvents`, `acceptThumbnail`, `rememberThumb`, `thumbFor` or their specs.
- Any action on a toast other than Dismiss (D-C6-4); clicking a toast does nothing.
- An exit animation for toasts.
- Any `e2e/real` edit, unless `e2e:real` shows a toast covering a target (section 5).

## 3. Files

Created:
- `src/renderer/src/components/Thumb.tsx` (4.1).
- `src/renderer/src/components/Toasts.tsx` (4.7).
- `src/renderer/src/components/groupCancelContext.ts` (4.4).
- `src/renderer/src/model/toasts.ts` (6.2, 6.3).
- `src/renderer/src/model/thumbTile.ts` (6.4).
- `src/renderer/src/toastText.ts` (6.5).
- `tests/renderer/lateToasts.test.ts` (6.1), `toasts.test.ts` (6.2, 6.3), `thumbTile.test.ts` (6.4), `toastText.test.ts` (6.5), `toastSources.test.ts` (6.6).

Modified:
- `src/renderer/src/model/finished.ts`: 7.11's exports appended; `finishedEvents` and `FinishedEvent` unchanged.
- `src/renderer/src/components/AddDialog.tsx`: `Thumb` in the box; prop `onAdded`.
- `src/renderer/src/components/GroupRow.tsx`: the `react` import (line 1) gains `useContext`; one new import, `import { GroupCancelContext } from './groupCancelContext';`; one `useContext` line in the body; the cancel verb in `act` goes through the context (4.4). Nothing else in the file changes. This file is not in the architecture's C6 list; A2 makes it necessary (D-C6-6).
- `src/renderer/src/App.tsx`, `src/renderer/index.html`, `src/renderer/src/styles.css`, `strings.ts`, `strings.ar.ts`.
- `tests/renderer/rowSources.test.ts`: only the superseded cases of section 9.

Imports:
- `model/toasts.ts`: `./finished` (value `finishedEvents`; types `FinishedEvent`, `HeldFinish`) and the type `Snapshot` only.
- `model/thumbTile.ts`: `./thumbnail` (values `acceptThumbnail`, `thumbFor`), types from `./icons`, `./finished`, `../../../shared/types`.
- `model/*.ts` import nothing from `react`, components, `window`, `document` or `performance`.
- `toastText.ts`: `./strings` and types only.
- `Thumb.tsx`: `react`, `./Icon`, the type `IconName`. `Toasts.tsx`: `react` (`Fragment`), `./Thumb`, `./Icon`, `../model/thumbTile`, `../toastText`, `../strings`, types from `../model/toasts`. `groupCancelContext.ts`: `react` and the type `Result`.

Stay green unchanged (checked against the specs at `e79ae27`): `shellSources.test.ts` (App `has` list at line 161; `JobList` props at 203-207; the `visibilitychange` and `data-hidden` checks at 658-666; the order Rail, UrlBar, SummaryStrip, Banners, main at 672-685; one `html[data-hidden]` rule; no `left:`/`right:`), `handoffStacking.test.ts` (render order; one `.backdrop` rule; `z-index` only on plain-class selectors and `.group-members::before` (lines 82-87); the `<AddDialog … />` tag holds `handoffId={adding.handoffId}`), `rowSources.test.ts` (no `.live` in components but `JobList`/`GroupRow` (307-309); the GroupRow needles at 233-237 and 692-694; one `isolation`, one `prefers-reduced-motion`, one `animation-play-state`; every `animation` names an existing keyframes block; `transition` names `transform` or `none` only), `dialogSources.test.ts` (C5; C6 adds no effect to `AddDialog`, keeps the `dialogOpen` text that line 203 matches, and keeps the `frame`/`Rail`/`SettingsDialog`/`AddDialog` attributes and order checked at 201-212), `consumers.test.ts` (no `.error`/`.message` read in a `.tsx`), `icons.test.ts` (no new icon name; C6 uses `film`, `music`, `file`, `stack`, `close`), `palette.test.ts` (no new custom property, no literal colour), `strings.test.ts` (parity, no تحميل, Western digits), `finished.test.ts`, `thumbnail.test.ts`.

## 4. Design

### 4.1 `Thumb`

```tsx
interface Props {
  /** An href acceptThumbnail accepted, or null. */
  src: string | null;
  /** The kind icon of the fallback tile. */
  icon: IconName;
}

export function Thumb({ src, icon }: Props) {
  // The src whose load failed; a new src is tried again.
  const [broken, setBroken] = useState<string | null>(null);
  if (src === null || broken === src) {
    return (
      <span className="thumb-tile">
        <Icon name={icon} size={20} />
      </span>
    );
  }
  return <img className="thumb-img" src={src} referrerPolicy="no-referrer" loading="lazy" decoding="async" alt="" onError={() => setBroken(src)} />;
}
```

- `Thumb` fills its parent; the parent box owns the size (16:9, fixed inline size), so the image, the tile and a failed load all occupy the same box: no layout shift (architecture section 10).
- `src` is always an href `acceptThumbnail` accepted (7.6), never a raw probe string. The callers get it from `model/thumbTile.ts` (6.4).
- `alt=""`: decorative; the title beside it names the item. `referrerPolicy` renders `referrerpolicy="no-referrer"`. No `srcSet`, no `crossOrigin`, no effect, no retry.
- The main process never fetches the image and nothing is written to disk (architecture C6). Chromium's own memory cache is the only cache.

### 4.2 Where thumbnails appear; the session map

- Add sheet: inside C5's `<span className="probe-thumb">` (`AddDialog.tsx:106`; 160px, 16:9, `--track`), C6 replaces the conditional `img` (`probe.kind === 'media' && probe.thumbnail && <img … />`) with `<Thumb src={thumb.src} icon={thumb.icon} />`, where `const thumb = probeThumb(probe);` in the component body (6.4). The box is drawn for every probe kind, as C5 left it; a file shows the `file` tile, a playlist the `stack` tile, a media probe with no or a refused thumbnail the `film` tile.
- Toast: each toast has a `<span className="toast-thumb">` box (64px, 16:9) holding `<Thumb … />` from `eventThumb(event, thumbs)` (6.4). A playlist toast always shows the `stack` tile (no playlist thumbnail exists; architecture section 3).
- Rows: none. `JobList`'s props stay `{ snapshot, filter, onError }`.
- Session map: `const thumbs = useRef<Map<string, string>>(new Map());` in `App`, above the `key={lang}` subtree, so a language change keeps it. It is filled only when a media add succeeds:
  - `AddDialog` gains a required prop `onAdded(): void`. In `submit` (`AddDialog.tsx:82-97`), the success branch `if (res.ok) onClose();` (line 95) becomes `if (res.ok) { onAdded(); onClose(); }`; the error branch is unchanged.
  - `App` passes, after `onClose` on the same `<AddDialog … />` tag: `onAdded={() => rememberThumb(thumbs.current, adding.url, adding.probe.kind === 'media' ? adding.probe.thumbnail : null)}`. `rememberThumb` ignores a value `acceptThumbnail` refuses (null included), keys by URL, makes a re-added URL the newest, and keeps 200 (7.6).
- The key matches `job.url` (the check the C2 plan's note at lines 892-896 left to C6):
  - pasted link: `UrlBar` trims (`UrlBar.tsx:42`) and the dialog's `url` is that string; the `add` handler stores `linkOf(req.url)` = `validateUrl` = `raw.trim()` (`ipc.ts:227-230,259`, `probe.ts:69-78`), so the same string;
  - hand-off: the dialog's `url` is the offer's (`handoff.ts:145`, `slot.url`), and the handler uses the stored `slot.url` (`ipc.ts:257`, `handoff.ts:266`);
  - the queue stores `req.url` as a media job's `url` (`queue.ts:190`).
- A job with no remembered thumbnail (after a restart, a file, playlist members, an evicted entry) gets the tile.

### 4.3 The receive function

Every snapshot reaches `App` through one function, used by both sources.

```ts
const prevSnapshot = useRef<Snapshot>({ jobs: [], groups: [] });
const held = useRef<HeldFinish[]>([]);
const cancelMarks = useRef<ReadonlySet<string>>(new Set());
const toastsRef = useRef<ToastState>(TOASTS_EMPTY);
const [toasts, setToasts] = useState<ToastState>(TOASTS_EMPTY);

/** The one way the toast state changes: the ref is the truth (read by handlers), the state re-renders. */
const updateToasts = useCallback((next: ToastState) => {
  toastsRef.current = next;
  setToasts(next);
}, []);

const receive = useCallback(
  (next: Snapshot) => {
    const seenAt = performance.now();
    const step = receiveStep(prevSnapshot.current, next, cancelMarks.current);
    prevSnapshot.current = next;
    cancelMarks.current = step.marks;
    if (step.events.length > 0) {
      if (isDocumentHidden(document.visibilityState)) held.current = holdHidden(held.current, step.events, seenAt);
      else updateToasts(toastArrive(toastsRef.current, step.events.map((event) => ({ event, seenAt })), seenAt));
    }
    setSnapshot(next);
  },
  [updateToasts],
);

const refresh = useCallback(async () => {
  receive(await window.fetchly.snapshot());
}, [receive]);
```

- The subscription effect becomes `const stopChanged = window.fetchly.onChanged(receive);` with dependencies `[refresh, receive]`. `setSnapshot` is called in `receive` only (once in the file).
- `finishedEvents` runs once per message (inside `receiveStep`), before the state is set, never in a render, an effect or a state updater (architecture C6; section 10 "two snapshots before one render"). `seenAt` is `performance.now()` read on receipt, whatever the visibility (7.11).
- No state updater is used for the toast state: under StrictMode an updater may run twice in development, and the hide path moves entries into a ref. Every toast change computes from `toastsRef.current` and calls `updateToasts`.
- Everything here (`prevSnapshot`, `held`, `cancelMarks`, `toastsRef`/`toasts`, `thumbs`) lives in `App`'s own hooks, declared before the first early return (`App.tsx:181` at `e79ae27`), so a language change (which remounts only the `key={lang}` div) loses none of them.
- Order of messages: `receive` assumes main's messages to one window arrive in send order (the header). The `snapshot` handler reads the queue without an await before it (`ipc.ts:343`), so its reply is at least as new as any push sent before it. If that ever failed, the effect would be an extra toast (a finish diffed twice), never a missed one.
- The first snapshot is diffed against the empty one, which gives no event (7.7), so a restart never toasts old finishes.

### 4.4 Group cancel (C2 amendment 1 A2)

Finding: only this window can send a group cancel.
- The only path into `Queue.group` (`queue.ts:297-302`, which for `cancel` removes a done member through `removeVerb` and cancels the rest with `announce` false, `queue.ts:358-361`) is the IPC handler `group` (`ipc.ts:317-323`); `queue.group(` has no other caller in `src/main`.
- That handler is reached only through the preload's `group: call('group')` (`src/preload/index.ts:22`), whose only caller in the renderer is `GroupRow`'s `act` (`GroupRow.tsx:29`), after `window.confirm(S.confirmCancelGroup(…))` (line 28).
- The tray menu offers Open, Pause all (`pauseAll`), Resume all (`resumeAllPaused`) and Quit only (`shell.ts:19-26`); neither verb cancels.
- The local server's routes are `/v1/pair`, `/v1/hello`, `/v1/status`, `/v1/unpair` (`server/routes.ts:59,73,85,94`) and `/v1/handoff`, `/v1/handoff/result` (`server/handoffRoutes.ts:46,78`); none touches the queue. The other queue uses in `index.ts` (175, 209-211, 325) are `hasQueue`, the tray actions and `shutdown`.
- How the over-report can happen: the per-member verbs run on separate chains (`queue.ts:300`). A done member's `removeVerb` commits without an await, while an unfinished member's `cancelVerb` awaits the engine's `discard` first (`queue.ts:412`), so done rows normally go first and no snapshot shows "only done left". If a done member's chain is still busy with an earlier verb, an unfinished member can be removed first, and a snapshot `[done]` follows `[done, paused]`: `finishedEvents` then reports a group finish that main never announces (C2 A2's regression row).

Rule (D-C6-6): the window marks a playlist when it sends that playlist's group cancel, and drops group events for marked playlists.
- `components/groupCancelContext.ts`:

  ```ts
  /** Sends a group cancel. App's value marks the playlist first (C6 4.4); outside App the call goes out unmarked. */
  export const GroupCancelContext = createContext<(groupId: string) => Promise<Result<null>>>((groupId) => window.fetchly.group(groupId, 'cancel'));
  ```
- `App`:

  ```ts
  const cancelGroup = useCallback(async (groupId: string) => {
    cancelMarks.current = markCancel(cancelMarks.current, groupId);
    try {
      const res = await window.fetchly.group(groupId, 'cancel');
      if (!res.ok) cancelMarks.current = unmarkCancel(cancelMarks.current, groupId);
      return res;
    } catch (err) {
      // The IPC call itself rejected (no reply): nothing is known to be cancelled, so the mark goes; the rejection reaches
      // the caller as it does today.
      cancelMarks.current = unmarkCancel(cancelMarks.current, groupId);
      throw err;
    }
  }, []);
  ```
  and wraps the list: `<ShowAllContext value={showAll}><GroupCancelContext value={cancelGroup}><JobList … /></GroupCancelContext></ShowAllContext>`. `JobList`'s props do not change.
- `GroupRow`: the `react` import becomes `import { Fragment, useContext, useId, useState, type CSSProperties } from 'react';`, the import `import { GroupCancelContext } from './groupCancelContext';` is added after `./Icon`'s, the body gains `const cancelGroup = useContext(GroupCancelContext);` after `const id = useId();`, and in `act`, after the unchanged confirm line: `const res = verb === 'cancel' ? await cancelGroup(group.id) : await window.fetchly.group(group.id, verb);`. `if (!res.ok) onError(res);` is unchanged.
- `receiveStep(prev, next, marks)` (6.3) drops every group event whose `group.id` is marked, then keeps only the marks whose id is still in `next.groups`. A successful group cancel removes every member, so main's `commit` prunes the playlist (`queue.ts:669`) and the next snapshot drops the mark.
- A failed call (a member's discard not confirmed) unmarks at once: that member stays, and its later finish is announced by main and must toast. A snapshot that arrives after the reply in that failure case could give an extra toast; harmless (architecture section 10). A rejected call (the IPC promise rejects, no `Result` at all) also unmarks, in the `catch`, and rethrows, so `GroupRow`'s `act` sees the same rejection it sees today; a mark is never left behind for a playlist that stays.
- Accepted consequence, recorded for C11 (section 13): a member that finishes on its own while the window's group cancel is running is announced by main (done ≥ 1) but its toast is suppressed. With the window focused there is then no notice. The user had just chosen to cancel that playlist, and `cancelVerb` removes that member's row once its discard returns (`queue.ts:421`), so the list matches the request.
- Using main's announcement instead (a new IPC event) was rejected: it is a main/preload change in a component that is not a MAIN CHANGE, and `Finished` carries no URL or job, so the toast could not find its thumbnail.

### 4.5 The toast queue and its timer

The rules live in `model/toasts.ts` as step functions with an explicit `now` (6.2). `App` reads the clock and owns the one timer; `Toasts` only renders and reports pointer, focus and Dismiss.

- At most `TOAST_MAX = 3` toasts are shown; each is shown for `TOAST_MS = 6000` ms of running time. More wait in arrival order and take a slot as one leaves.
- Running time stops while a pause holds. Pauses: `hover` (the pointer is over a toast: the region itself takes no pointer events, so the 8px gap between two toasts is over neither and counting resumes while the pointer crosses it), `focus` (focus is inside the region), `dialog` (Settings or the Add sheet is open). A pause holds every shown toast at once (D-C6-3).
- A finish that arrives while a dialog is open is treated like any other (D-C6-2, following the architecture's C6 text "shown at once if fewer than 3 are on screen, else it waits"): with fewer than 3 shown it takes a slot at once. It then sits under the backdrop (D-C6-1) and is announced, because the region is outside the inert frame (4.7). The `dialog` pause only stops the countdowns, so a toast shown behind a dialog still has its full time when the dialog closes. Waiting happens only for the 3-visible limit, with or without a dialog.
- Accepted loss (third exception, section 13): a toast shown under an open dialog counts as shown, so a hide while it is there removes it and does not hold it (R10), and a finish that waits behind 3 shown toasts that hover, focus or a dialog keep on screen keeps its own `seenAt`, so after more than 30 s any hide drops it on return (`dueOnVisible`).
- Dismiss removes that toast at once and clears `focus` (its button had focus). Focus is not moved after a Dismiss (D-C6-4).
- When no toast is shown, `hover` and `focus` reset to false (the element that held them is gone).
- Timer in `App`:

  ```ts
  useEffect(() => {
    const delay = toastDelay(toasts);
    if (delay === null) return;
    const timer = window.setTimeout(() => updateToasts(toastTick(toastsRef.current, performance.now())), Math.ceil(delay));
    return () => window.clearTimeout(timer);
  }, [toasts, updateToasts]);
  ```
  `toastDelay` is the smallest time left while running, else null; it stays exact and may be fractional (`performance.now()` is fractional). The rounding is done once, here: `setTimeout` gets `Math.ceil(delay)`, because the browser truncates a fractional delay. Even so the timer can fire a little before `performance.now()` shows the toast due (the two clocks are coarse in different ways). Then `toastTick` expires nothing, but every step returns a new state object (6.2), so `toasts` changes, this effect runs again and arms a new timer for what is left (at least 1 ms after the ceil). The queue never stalls on an early timer. Under StrictMode the effect runs, cleans up and runs again: one live timer.
- Pause from a dialog:

  ```ts
  const dialogOpen = settingsAt !== null || adding !== null;
  useEffect(() => {
    updateToasts(toastPause(toastsRef.current, 'dialog', dialogOpen, performance.now()));
  }, [dialogOpen, updateToasts]);
  ```
  C5 defines `dialogOpen` with exactly this text (`App.tsx:198`, after the early returns, with its comment at 196-197; C5 4.5, matched by `dialogSources.test.ts:203`); C6 moves the definition and its comment before the first early return so the effect can read it. There is one `dialogOpen` definition in the file.
- Where the `dialog` flag comes from (CB-6): from this passive effect, and the one-frame gap is accepted. The effect runs after the commit that opens or closes a dialog is painted, so for up to one frame the shown toasts keep counting down under a dialog that is already painted (or stay paused one frame after it closed). Since the flag only pauses countdowns and no longer decides whether a finish takes a slot, the gap costs at most a frame of a toast's 6 s and loses or misplaces nothing. Reading `model.current` (written during render, `App.tsx:63-69`) inside `receive` instead was not chosen: it would add a second writer of the flag; both ways keep the reducer pure, since the flag is always an argument of a step.
- Handlers passed to `Toasts`: `onPause={(reason, on) => updateToasts(toastPause(toastsRef.current, reason, on, performance.now()))}` and `onDismiss={(id) => updateToasts(toastDismiss(toastsRef.current, id, performance.now()))}`.
- The toast state counts down whatever `App` renders (the install screen, or nothing before the status and settings arrive). No finish can happen in those moments in practice (no jobs, or the first milliseconds); accepted (D-C6-14).

### 4.6 Visibility (PV-1; the amendment only this plan may make)

C6 extends the one effect C3 added (C3 section 5 and line 1105). It adds no second `visibilitychange` listener in `App`.

```ts
const onVisibility = useCallback(
  (hidden: boolean, now: number) => {
    if (hidden) {
      const out = toastHide(toastsRef.current);
      held.current = holdWaiting(held.current, out.waiting);
      updateToasts(out.state);
    } else {
      const due = dueOnVisible(held.current, now);
      held.current = [];
      updateToasts(toastArrive(toastsRef.current, due, now));
    }
  },
  [updateToasts],
);

useEffect(() => {
  const apply = () => {
    const hidden = isDocumentHidden(document.visibilityState);
    document.documentElement.toggleAttribute('data-hidden', hidden);
    onVisibility(hidden, performance.now());
  };
  apply();
  document.addEventListener('visibilitychange', apply);
  return () => document.removeEventListener('visibilitychange', apply);
}, [onVisibility]);
```

- "Visible" is `!isDocumentHidden(document.visibilityState)` (C3 line 1106, C4 line 1288), read on receipt in `receive` and in this handler.
- On hidden: shown toasts are removed and not held (R10), including one shown under an open dialog (the third exception, section 13); waiting ones (over the 3-visible limit) move to the held list with their own `seenAt` (`holdWaiting`, R11).
- On visible: held entries seen in the last 30 s go to the queue (`dueOnVisible`), the rest are dropped, and the held list is cleared.
- At mount, `apply()` runs once with the state at that moment: hidden at mount hides an empty queue; visible at mount releases an empty held list. Both do nothing visible. Under StrictMode the effect runs twice; both runs are no-ops.
- A snapshot can arrive after `visibilityState` changed and before this handler runs. Hidden first: `receive` holds the event and the handler then moves the waiting ones, the same result. Visible first: `receive` queues the new event, then the handler queues the older held ones after it. Order slightly off, nothing lost; accepted (D-C6-13).

Amendment of the two provisional rules (architecture section 4, line 99), from PV-1's recorded results:

| Rule as frozen | After C6 |
|---|---|
| The toast's "document visible" rule, PROVISIONAL on PV-1 | Confirmed for hide to tray, minimise and full occlusion (findings 1, 2): each sets `visibilityState` to `hidden` and fires `visibilitychange`. A fully covered window is hidden for the toast, while main sees `isVisible() === true` (finding 2; C11's input). Snapshots keep reaching a hidden page in 0-2 ms (finding 3), so `seenAt` is still "when the window learned of the finish". A partial overlap was not probed: the page stays visible and toasts show as usual. |
| 7.11's clock (`performance.now()` in one window), PROVISIONAL on PV-1 | Confirmed across a hidden period: it keeps advancing (finding 4). Across system sleep it was not probed (finding 5). Both outcomes are acceptable without a probe (D-C6-10): if it pauses during sleep, a finish held just before sleep may toast after waking (an extra toast; architecture section 12 accepts it); if it advances, the held finish is dropped after 30 s like any other. |

No tolerance is added: the only time bound is the owner's 30 s (`LATE_TOAST_MS`, B6), and 7.11 already shows a "future" `seenAt` (negative difference counts as 0). The toast queue's own clock rule (6.2) counts a negative elapsed time as 0 and rejects nothing.

### 4.7 `Toasts`: markup, placement, stacking

Props, exactly (the names `propNames` reads from the `interface Props {` block):

```tsx
interface Props {
  toasts: ToastState;
  /** App's session map (4.2), read only. */
  thumbs: Map<string, string>;
  onPause(reason: 'hover' | 'focus', on: boolean): void;
  onDismiss(id: number): void;
}

export function Toasts({ toasts, thumbs, onPause, onDismiss }: Props) {
  return (
    <div
      className="toasts"
      role="status"
      aria-atomic="false"
      onMouseEnter={() => onPause('hover', true)}
      onMouseLeave={() => onPause('hover', false)}
      onFocus={() => onPause('focus', true)}
      onBlur={() => onPause('focus', false)}
    >
      {toasts.shown.map((toast) => {
        const thumb = eventThumb(toast.entry.event, thumbs);
        const title = toastTitle(toast.entry.event);
        return (
          <div className="toast" key={toast.id}>
            <span className="toast-thumb">
              <Thumb src={thumb.src} icon={thumb.icon} />
            </span>
            <span className="toast-text">
              <strong dir="auto" title={title}>
                {title}
              </strong>
              <span>
                {toastParts(toast.entry.event).map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && ' · '}
                    <bdi>{part}</bdi>
                  </Fragment>
                ))}
              </span>
            </span>
            <button type="button" className="icon-btn" aria-label={S.toast.dismiss} title={S.toast.dismiss} onClick={() => onDismiss(toast.id)}>
              <Icon name="close" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
```

- `role="status"` is on the container, which is always rendered (empty when no toast), so a toast added to it is announced politely (D-C6-11). `role="status"` implies `aria-atomic="true"`, which would make a screen reader read every shown toast again on each change; `aria-atomic="false"` makes it read only the added toast. It is a `div`, never a `p.banner`, so `messageShown` (`lib.mjs:232`, `p.banner[role=status] span`) is not affected.
- React's `onFocus`/`onBlur` bubble (focusin/focusout): moving focus between two Dismiss buttons sends blur then focus, and the pause holds.
- `onMouseEnter`/`onMouseLeave` sit on the container, which has `pointer-events: none` (4.11): the container gets `mouseenter` when the pointer enters one of its toasts and `mouseleave` when it leaves the last one it was over. So the hover pause means "the pointer is over a toast", and crossing the 8px gap between two toasts lets the countdown run for that moment (D-C6-3).
- Place in `App`: inside `<div className="app" key={lang}>`, after the `frame` div and before `{settingsAt && (<SettingsDialog …/>)}`:
  `<Toasts toasts={toasts} thumbs={thumbs.current} onPause={…} onDismiss={…} />`. Why (D-C6-1):
  - Outside the frame, so C5's `inert` on the frame never hides the live region from assistive technology and toasts stay announced while a dialog is open.
  - Before the dialogs, so both `.backdrop` roots (fixed, no `z-index`, later in the DOM) paint over the toasts: a toast never covers the sheet's Download and Close buttons, which sit at the bottom of the end side where toasts are. With the drawer open (it sits on the start side, `margin-inline-end: auto`) the toasts show faded through the veil; with the sheet open they are under its panel. A finish while a dialog is open takes a slot there at once when fewer than 3 are shown (4.5), and is announced. Either way the dialog pause holds every shown toast (4.5), so none runs out while a dialog covers it.
  - After the frame, so they paint over the list: `.jobs` is its own stacking context at level 0 (C4 "With C5"/"With C6"), and a fixed layer later in the DOM paints over it with no `z-index`. No `z-index` is added anywhere; `handoffStacking`'s rules hold (no element between `<SettingsDialog` and `<AddDialog`).
  - The rail is on the start side, the toasts on the end side; they do not meet.
- Because `Toasts` is inside `key={lang}`, a language change remounts it; its content comes from `App`'s state and re-renders in the new language with its remaining time. The timer is `App`'s and is not touched. Two visible effects of the remount, accepted: every shown toast plays `toast-in` again, and each `Thumb`'s `broken` state starts over, so a thumbnail whose load failed is requested once more (the tile shows again after the second error). Manual check 7 records both.
- Toast words: `toastTitle` and `toastParts` (6.5). Each part is a `bdi`, as `JobRow`'s status parts (D3).

### 4.8 A6: request-time enforcement

`acceptThumbnail` refuses non-https, credentials, localhost names and IP literals, by the parsed host name only (7.6, R8). An accepted name can resolve to a private address, and the CDN can redirect.

Decision (D-C6-7, PROVISIONAL): C6 does not enforce at request time. What remains is a single GET for an image, sent by the window only when the Add sheet or a toast shows it, with no referrer (`no-referrer`) and no credentials of the target (the app's session holds no sign-in to any LAN service). The response cannot be read by the page (an `img`, and the CSP allows no script source but `'self'`). A site could make the user's browser send the same request by embedding the same image in its page. Chromium's private-network checks are not relied on.

Options for the owner, with cost:

| # | Option | Covers | Cost |
|---|---|---|---|
| 1 (chosen) | Nothing at request time | Literal hosts only (7.6) | None |
| 2 | Main: `session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*'] }, …)` cancels a request whose `resourceType` is `image` and whose URL fails the host rule, on every redirect hop | Redirects to an IP literal or localhost name. Not a public name that resolves to a private address | About 25 lines in `src/main/index.ts`; the host rule moves from `model/thumbnail.ts` to `src/shared/` so both processes share it (its spec moves with it); one probe (one process, Electron 45.4.1) that `onBeforeRequest` sees each redirect hop of an `<img>`; C6 becomes a MAIN CHANGE; `webRequest` takes one listener per event per session, so this claims that slot for later components |
| 3 | Option 2 plus `dns.lookup` of each hop's host before allowing it | Most private-address names | Option 2's cost plus an async DNS step per image; not sound: Chromium resolves again afterwards (rebinding window), possibly through its own resolver |
| 4 | Main fetches the image (DNS checked, redirects followed by hand) and serves it to the window through a custom protocol | All of the above | Large; contradicts the architecture's C6 rule "the main process never fetches it"; needs an architecture change |

### 4.9 CSP

`index.html`'s CSP becomes exactly `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https:` (architecture section 3, C6). Nothing in `src/` uses a `data:` image (architecture section 2); C1 built with `assetsInlineLimit: 0`, so no asset becomes one. Gate after `npm run build`: no file under `out/renderer` matches the regular expression `url\(\s*["']?data:` or `src=["']data:` (the C1 patterns, widened to optional spaces and either quote so a minifier's choice of quotes cannot hide a `data:` image, and still narrow enough that a library's own strings do not trip it).

### 4.10 Strings

| Key | EN | AR |
|---|---|---|
| `toast.jobDone` | `Download finished` | `اكتمل التنزيل` |
| `toast.groupDone` | `Playlist finished` | `اكتملت قائمة التشغيل` |
| `toast.failed` | `(n: number) => \`${n} failed\`` | `(n: number) => \`فشل ${n}\`` |
| `toast.skipped` | `(n: number) => \`${n} skipped\`` | `(n: number) => \`تم تخطي ${n}\`` |
| `toast.dismiss` | `Dismiss` | `إخفاء` |

- The wording matches main's notification text (`shellStrings.ts`: `jobFinished`, `groupFinished`, `countFailed`, `countSkipped`), so the toast and the notification say the same thing (D-C6-5).
- Arabic uses تنزيل and Western digits; no leaf is the same in both languages, so `SAME_IN_BOTH` does not change. "Dismiss" collides with no e2e button name (section 8 of the architecture: every lookup is `exact: true`).

### 4.11 Style and motion

- `.toasts { position: fixed; inset-block-end: 16px; inset-inline-end: 16px; inline-size: min(360px, 100vw - 32px); display: flex; flex-direction: column; gap: 8px; pointer-events: none; }` (the empty region takes no click; the bottom corner on the end side, so the left in Arabic).
- `.toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; padding-block: 8px; padding-inline: 10px 4px; background: var(--surface); color: var(--ink); border: 1px solid var(--field); border-radius: 8px; animation: toast-in 160ms ease-out; }`. `--field` reaches 3:1 on `--bg` and `--surface` (C1 test), so the card is told apart from the rows it covers without a shadow or a literal colour.
- `.toast-thumb { flex: none; inline-size: 64px; aspect-ratio: 16 / 9; border-radius: 4px; background: var(--track); overflow: hidden; }`.
- `.toast-text { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; }`; `.toast-text strong { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`; `.toast-text span { color: var(--muted); }`.
- `.thumb-img { display: block; inline-size: 100%; block-size: 100%; object-fit: cover; }`; `.thumb-tile { display: grid; place-items: center; inline-size: 100%; block-size: 100%; color: var(--muted); }`. C5's `.probe-thumb img` rule (`styles.css:1221-1226` at `e79ae27`) stays (it matches `.thumb-img` too, with the same values).
- `@keyframes toast-in { from { transform: translateY(8px); opacity: 0; } to { transform: none; opacity: 1; } }`. Vertical, so no RTL variant. Enter only; a toast leaves at once.
- The one reduced-motion block removes the animation; the `html[data-hidden]` rule would pause it, and toasts are removed on hide anyway. No new media block, no `z-index`, no `left`/`right`, weights 400/500/600 only, no literal colour, no new custom property.
- New CSS comments must not contain `prefers-reduced-motion`, `animation-play-state` or `isolation` (raw-file counts in `rowSources`/`shellSources`).

## 5. e2e hooks

No hook of architecture section 8 moves. Toasts add a `div.toasts` with `div.toast` children and a button named "Dismiss"; none matches `li.job`, `.job-name`, `.dialog`, `p.banner`, `header.urlbar` or an e2e button name.

Risk: during `e2e:real`, a toast at the bottom of the end side could cover a row's action button near the bottom of the list for up to 6 s, and Playwright reports the toast as intercepting the click. If the C6 run of `e2e:real` shows this, C6 edits `e2e/real/lib.mjs` in the same change (D7): before a row click, wait until `.toasts .toast` is gone, or click its Dismiss. The rendered list in the e2e checks is short (rows at the top), so this is not expected.

## 6. Pure parts and their acceptance tables

`makeJob` and the group `G = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 }` as in architecture 7.7. `M(id, state)` = `makeJob({ id, groupId: 'g1', index: n, state })`, where `n` is the member's position among the `M` members of the list it is written in, counted from 1 in the order written (in `[M A done, M B paused]`, A has index 1 and B index 2); every row writes a member at the same position in `prev` and `next`, so a member keeps its index across a row. `N(id, state)` (6.3) is the same for group `g2`. `L(id, state)` = `makeJob({ id, state })`. `ev(x)` is any `FinishedEvent`; entries `a … f` are `HeldFinish` values with `seenAt` 100, 200, 300, 400, 500, 600 (each with its own job event).

### 6.1 7.11 in `model/finished.ts` (`tests/renderer/lateToasts.test.ts`)

Exports exactly as 7.11: `LATE_TOAST_MS = 30_000`, `HeldFinish`, `holdHidden(held, events, seenAt, cap = 20)`, `holdWaiting(held, waiting, cap = 20)`, `dueOnVisible(held, now, windowMs = LATE_TOAST_MS)`. Rules as 7.11; each returns a new array and never changes its inputs. One addition (C6): a `cap` that is not an integer ≥ 1 counts as 20 (as C2's OD-4 for `rememberThumb`).

`dueOnVisible` (carried over from 7.11, `windowMs` default):

| `seenAt` | `now` | Shown |
|---|---|---|
| 1000 | 1000 (0 s) | yes |
| 1000 | 30 000 (29 s) | yes |
| 1000 | 31 000 (30 s) | yes |
| 1000 | 31 001 | no |
| 1000 | 32 000 (31 s) | no |
| 1000 | 999 (clock earlier) | yes |
| held `[seen 0, seen 5000]` | 32 000 | only the second |
| held `[]` | any | `[]` |

Every returned entry has the `seenAt` it was held with.

`holdHidden` (`h20` = 20 held entries with `seenAt` 1, 2, …, 20):

| `held` | `events` | `seenAt` | `cap` | Expected |
|---|---|---|---|---|
| `[]` | `[ev1, ev2]` | 700 | default | `[{ev1, 700}, {ev2, 700}]` |
| `h20` | `[ev1]` | 700 | 20 | 20 entries: `h20`'s entries seen 2 … 20, then `{ev1, 700}` |
| `h20` | `[ev1]` | 700 | `0`, `1.5`, `NaN` (each) | the same as the row above (the cap counts as 20) |
| `h` (any) | `[]` | 5 | 20 | a list equal to `h` |

The input arrays are unchanged after every call.

`holdWaiting` (carried over):

| `held` | `waiting` | `cap` | Expected |
|---|---|---|---|
| `[]` | `[a seen 100, b seen 200]` | 20 | `[a seen 100, b seen 200]` |
| `[x seen 50]` | `[a seen 100]` | 20 | `[x seen 50, a seen 100]` |
| `[x seen 50]` | `[a seen 100, b seen 200]` | 2 | `[a seen 100, b seen 200]` |
| `[x seen 50]` | `[]` | 20 | a list equal to `held` |
| `[x seen 50]` | `[a seen 100, b seen 200]` | `0`, `1.5`, `NaN` (each) | `[x seen 50, a seen 100, b seen 200]` (the cap counts as 20) |
| `h20` | `[a seen 100]` | `0` | 20 entries: `h20`'s entries seen 2 … 20, then `a seen 100` |

Round trip (carried over): an entry returned by `dueOnVisible`, passed back through `holdWaiting` and then to `dueOnVisible` with a `now` more than 30 s after its original `seenAt`, is not returned.

### 6.2 The toast queue (`model/toasts.ts`, `tests/renderer/toasts.test.ts`)

```ts
export const TOAST_MS = 6000;
export const TOAST_MAX = 3;
export type ToastPause = 'hover' | 'focus' | 'dialog';
export interface ShownToast { id: number; entry: HeldFinish; /** Running time left, ms. */ left: number }
export interface ToastState {
  shown: readonly ShownToast[];
  waiting: readonly HeldFinish[];
  hover: boolean;
  focus: boolean;
  dialog: boolean;
  /** The clock reading the shown toasts' `left` was settled at, while running; null while not running. */
  since: number | null;
  nextId: number;
}
export const TOASTS_EMPTY: ToastState; // frozen: shown [], waiting [], all pauses false, since null, nextId 1
export function toastArrive(state: ToastState, entries: readonly HeldFinish[], now: number): ToastState;
export function toastTick(state: ToastState, now: number): ToastState;
export function toastPause(state: ToastState, reason: ToastPause, on: boolean, now: number): ToastState;
export function toastDismiss(state: ToastState, id: number, now: number): ToastState;
export function toastHide(state: ToastState): { state: ToastState; waiting: HeldFinish[] };
export function toastDelay(state: ToastState): number | null;
```

Definitions. Running = at least one shown toast, and `hover`, `focus` and `dialog` all false. `now` is always a finite number: every caller passes `performance.now()` (4.3, 4.5, 4.6); a non-finite `now` is outside the contract and not tested. Every step except `toastHide` does, in order:
1. Settle: when `since` is not null and `now > since`, subtract `now − since` from every shown `left` and take `now` as the settled time; otherwise nothing is subtracted and the settled time is `since` (a `now` at or before `since` counts as 0 elapsed).
2. The step's own change: `toastArrive` none yet; `toastPause` sets that flag to `on`; `toastDismiss` removes the toast with that `id` (if any) and sets `focus` false; `toastTick` none.
3. Expire: remove shown toasts with `left ≤ 0`.
4. Reset: when no toast is shown, `hover` and `focus` become false (`dialog` is kept).
5. Promote: move waiting entries in order into free slots (up to 3 shown), each with `id = nextId++` and `left = TOAST_MS`. No pause blocks this, `dialog` included (D-C6-2).
6. `toastArrive` only: each new entry, in order, becomes a shown toast (`id = nextId++`, `left = TOAST_MS`) when fewer than 3 are shown; otherwise it is appended to `waiting`. No pause blocks this, `dialog` included (D-C6-2).
7. `since` = the settled time (or `now` when that is null) when running; null otherwise.

`toastHide(state)` returns `waiting`: the state's waiting entries, unchanged, and `state`: no shown, no waiting, `hover` and `focus` false, `dialog` kept, `since` null, `nextId` kept. `toastDelay(state)`: when running, the smallest shown `left`, at least 0 (exact, not rounded: `App` rounds up, 4.5); otherwise null.

New-object rule (IR-1): every step returns a new state object, never the state it was given, also when no value changes (for example a `toastTick` before any toast is due, or a pause set to the value it already has); `toastHide`'s `state` is a new object too. The `shown` and `waiting` arrays may be shared with the input only when unchanged; neither the input state nor its arrays are ever changed. `App`'s timer relies on this (4.5): an early tick still changes `toasts`, so the effect re-arms.

Toasts are written `id:entry:left`. Rows chain from the state of the row named. In every row the result is a new object (`!==` its input), checked by the test of each row.

| # | From | Step | Expected |
|---|---|---|---|
| A1 | `TOASTS_EMPTY` | arrive `[a]` at 1000 | shown `[1:a:6000]`, waiting `[]`, since 1000, nextId 2; delay 6000 |
| A2 | A1 | tick 6999 | shown `[1:a:1]`, since 6999; delay 1 |
| A3 | A1 | tick 7000 | shown `[]`, since null; delay null |
| A4 | A1 | tick 900 | shown `[1:a:6000]`, since 1000: deep-equal to A1's state and not the same object (`!==`) |
| A5 | `TOASTS_EMPTY` | arrive `[a,b,c,d,e]` at 0 | shown `[1:a:6000, 2:b:6000, 3:c:6000]`, waiting `[d,e]`, since 0, nextId 4 |
| A6 | A5 | tick 6000 | shown `[4:d:6000, 5:e:6000]`, waiting `[]`, since 6000, nextId 6 |
| A7 | A5 | arrive `[]` at 3000 | shown lefts 3000, 3000, 3000; waiting `[d,e]`; since 3000 |
| A8 | A1 | arrive `[b]` at 4000 | shown `[1:a:3000, 2:b:6000]`, since 4000, nextId 3; delay 3000 |
| A9 | A8 | tick 7000 | shown `[2:b:3000]`, since 7000 |
| A10 | `TOASTS_EMPTY` | arrive `[a,b,c,d]` at 0, then tick 6000 | shown `[4:d:6000]`, waiting `[]`, since 6000 |
| A11 | A8 | arrive `[c,d]` at 5000 | shown `[1:a:2000, 2:b:5000, 3:c:6000]`, waiting `[d]`, since 5000, nextId 4; delay 2000 |
| A12 | A1 | tick 4000 (an early timer: nothing due) | shown `[1:a:3000]`, waiting `[]`, since 4000, nextId 2; a new object (`!==` A1's state); delay 3000 |
| B1 | A5 | pause hover on at 2000 | lefts 4000 each, hover true, since null; delay null |
| B2 | B1 | tick 10000 | lefts 4000 each, since null |
| B3 | B2 | pause hover off at 10000 | hover false, since 10000; delay 4000 |
| B4 | B3 | tick 14000 | shown `[4:d:6000, 5:e:6000]`, waiting `[]`, since 14000 |
| B5 | A1 | hover on at 2000; focus on at 3000; hover off at 4000; focus off at 5000 | after the third step: since null, `1:a:5000`; after the fourth: since 5000, `1:a:5000`; delay 5000 |
| B6 | `TOASTS_EMPTY` | pause hover on at 0 | equal to `TOASTS_EMPTY` (hover reset: nothing shown) |
| B7 | `TOASTS_EMPTY` | dialog on at 0; arrive `[a,b]` at 100; dialog off at 5000 | after dialog on: shown `[]`, waiting `[]`, dialog true, since null, nextId 1; after the arrive: shown `[1:a:6000, 2:b:6000]`, waiting `[]`, dialog true, since null, nextId 3, delay null; after dialog off: shown `[1:a:6000, 2:b:6000]`, waiting `[]`, dialog false, since 5000, nextId 3, delay 6000 |
| B8 | A1 | dialog on at 3000; arrive `[b]` at 3500; dialog off at 9000; tick 13000 | after dialog on: `1:a:4000`, since null; after the arrive: shown `[1:a:4000, 2:b:6000]`, waiting `[]`, since null, nextId 3; after dialog off: shown `[1:a:4000, 2:b:6000]`, since 9000, delay 4000; after the tick: shown `[2:b:2000]`, since 13000, delay 2000 |
| B9 | A5 | dialog on at 1000; tick 100000 | lefts 5000 each, waiting `[d,e]`, since null |
| B10 | A1 | hover on at 2000; arrive `[b]` at 3000 | shown `[1:a:5000, 2:b:6000]`, waiting `[]`, hover true, since null, nextId 3; delay null |
| B11 | A1 | hover on at 7000 (exactly 0 left: expiry wins) | shown `[]`, hover false, focus false, since null, nextId 2; delay null |
| B12 | A5 | dialog on at 1000; arrive `[f]` at 2000; dialog off at 3000 | after the arrive: shown `[1:a:5000, 2:b:5000, 3:c:5000]`, waiting `[d,e,f]`, dialog true, since null, nextId 4; after dialog off: the same shown and waiting, dialog false, since 3000; delay 5000 |
| C1 | A5 | dismiss 2 at 1000 | shown `[1:a:5000, 3:c:5000, 4:d:6000]`, waiting `[e]`, since 1000, nextId 5; delay 5000 |
| C2 | A1 | focus on at 2000; dismiss 1 at 3000 | shown `[]`, focus false, hover false, since null |
| C3 | A1 | dismiss 99 at 2000 | shown `[1:a:5000]`, since 2000 |
| C4 | A5 | hover on at 1000; dismiss 1 at 2000 | shown `[2:b:5000, 3:c:5000, 4:d:6000]`, waiting `[e]`, hover true, focus false, since null |
| C5 | A5 | dialog on at 1000; dismiss 2 at 2000 | shown `[1:a:5000, 3:c:5000, 4:d:6000]`, waiting `[e]`, dialog true, focus false, since null, nextId 5; delay null |
| D1 | A5 | hide | waiting `[d seen 400, e seen 500]`; state: shown `[]`, waiting `[]`, pauses false, since null, nextId 4 |
| D2 | B7 after the arrive | hide | waiting `[]` (a and b were shown under the dialog: removed, not held; section 13's third exception); state: dialog true, hover and focus false, shown `[]`, waiting `[]`, since null, nextId 3 |
| D3 | A1 then hover on at 2000 | hide | waiting `[]`; state hover false, nextId 2 |
| D4 | D2's state | dialog off at 6000 | shown `[]`, waiting `[]`, hover, focus and dialog false, since null, nextId 3; delay null |
| D5 | A5 then dialog on at 1000 | hide | waiting `[d seen 400, e seen 500]`; state: dialog true, shown `[]`, waiting `[]`, since null, nextId 4 |
| E1 | `TOASTS_EMPTY` / B1 / B9 / B10 / D2's state | delay | null / null / null / null / null |

Hide and return, with 7.11 (one test): A5, then hide (D1); `held = holdWaiting([], waiting)`; at `now = 30 400`, `dueOnVisible(held, 30400)` gives `[d, e]` (30 000 and 29 900 ms), and `toastArrive(D1's state, that, 30400)` gives shown `[4:d:6000, 5:e:6000]`, since 30400, nextId 6. At `now = 30 401` it gives `[e]` only, shown `[4:e:6000]`.

Inputs are not changed by any step (each test deep-compares the input before and after).

Property test (no new dependency), pinned:
- Generator: one 32-bit linear congruential generator for the whole test, `let x = 198;` (`0xC6`), `next = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0)`, `rand(n) = next() % n`. It is seeded once; the sequences continue the same stream.
- 500 sequences, each starting from `TOASTS_EMPTY` with `now = 0`; 30 steps each.
- Before each step: `now += rand(4001)` (so `now` never decreases).
- The step: `k = rand(20)`; `k` 0-5: `toastArrive(s, entries, now)` with `rand(4)` new entries (0 to 3), each `{ event: { kind: 'job', job: makeJob({ id: 'p' + c++, state: 'done' }) }, seenAt: now }` (`c` counts across the whole test); 6-9: `toastTick(s, now)`; 10-11: `toastPause(s, 'hover', rand(2) === 1, now)`; 12-13: the same with `'focus'`; 14-15: the same with `'dialog'`; 16-18: `toastDismiss(s, rand(s.nextId + 1), now)` (so an absent id, 0 included, also occurs); 19: `toastHide(s)`, continuing with its `state` (its `waiting` is checked against `s.waiting` with deep equality (`toEqual`), not identity (a correct implementation may copy the array), then discarded).
- Before each step the input state is deep-frozen (`Object.freeze` on the state, both arrays and every shown toast), so any change to an input throws (ES modules are strict).
- After every step: (1) the result is not the input object; (2) `shown.length ≤ 3`; (3) when `waiting` is non-empty, `shown.length === 3`; (4) `since !== null` exactly when running; (5) every `left` is in `(0, 6000]`; (6) ids of shown toasts are distinct and below `nextId`, and `nextId` never decreases; (7) `toastDelay` is null exactly when not running, and otherwise equals the smallest `left`; (8) `hover` and `focus` are false when `shown` is empty.

### 6.3 The receive step and the marks (`model/toasts.ts`, same spec)

```ts
export function markCancel(marks: ReadonlySet<string>, groupId: string): ReadonlySet<string>;
export function unmarkCancel(marks: ReadonlySet<string>, groupId: string): ReadonlySet<string>;
export function receiveStep(prev: Snapshot, next: Snapshot, marks: ReadonlySet<string>): { events: FinishedEvent[]; marks: ReadonlySet<string> };
```

- `markCancel` returns a new set with `groupId` added; `unmarkCancel` a new set without it. Neither changes its input.
- `receiveStep`: `events` = `finishedEvents(prev, next)` without the group events whose `group.id` is in `marks` (job events always kept, order kept); `marks` = a new set of the ids in `marks` that are the `id` of some entry of `next.groups`.

| # | `prev` | `next` | `marks` | `events` | new `marks` |
|---|---|---|---|---|---|
| R1 | `[M A done, M B paused]`, groups `[G]` | `[M A done]`, groups `[G]` | `{}` | group g1, done 1, failed 0, skipped 0 | `{}` |
| R2 | as R1 | as R1 | `{g1}` | `[]` | `{g1}` |
| R3 | `[M A done]`, groups `[G]` | `[]`, groups `[]` | `{g1}` | `[]` | `{}` |
| R4 | `[L X downloading, M A done, M B queued]`, `[G]` | `[L X done, M A done, M B queued]`, `[G]` | `{g1}` | job X | `{g1}` |
| R5 | `[M A done, M B downloading]`, `[G]` | `[M A done, M B done]`, `[G]` | `{g1}` | `[]` | `{g1}` |
| R6 | as R5 | as R5 | `{}` | group g1, done 2 | `{}` |
| R7 | g1 `[M A done, M B queued]` and g2 `[N C downloading]`, groups `[G, G2]` | g1 `[M A done, M B done]` and g2 `[N C done]`, groups `[G, G2]` | `{g1}` | group g2 only | `{g1}` |
| R8 | `[]`, `[]` | `[]`, `[]` | `{gone}` | `[]` | `{}` |

(`G2 = { …G, id: 'g2', title: 'Other' }`, `N(id, state)` its member.) `markCancel({}, 'g1')` → `{g1}` and the input is still empty; `markCancel({g1}, 'g1')` → `{g1}`; `unmarkCancel({g1, g2}, 'g1')` → `{g2}`; `unmarkCancel({}, 'g1')` → `{}`.

### 6.4 `model/thumbTile.ts` (`tests/renderer/thumbTile.test.ts`)

```ts
export interface ThumbView { src: string | null; icon: IconName }
export function probeThumb(probe: ProbeResult): ThumbView;
export function eventThumb(event: FinishedEvent, thumbs: Map<string, string>): ThumbView;
```

- `probeThumb`: media → `{ src: acceptThumbnail(probe.thumbnail), icon: 'film' }`; playlist → `{ null, 'stack' }`; file → `{ null, 'file' }`.
- `eventThumb`: group → `{ null, 'stack' }`; job → `src` = `thumbFor(thumbs, job)`, `icon` = `'file'` for a file job, `'music'` for a media job whose quality is audio, else `'film'`.
- Why the icon rule is copied and not shared (CB-3): it repeats the last three branches of C4's `kindIcon` (`laneView.ts:100-105`), but `kindIcon` returns `check` first for a done job, and every toast's job is done, so calling it would always give `check`. Sharing would need a new export or parameter in `laneView.ts`, which is C4 code that C6 does not touch. The copy is three lines in one function and `thumbTile.test.ts` pins it.

| Input | Expected |
|---|---|
| media probe, thumbnail `https://i.ytimg.com/vi/abc/hq.jpg` | src that URL, film |
| media probe, thumbnail `HTTPS://EXAMPLE.com/t.jpg` | src `https://example.com/t.jpg`, film |
| media probe, thumbnail `http://example.com/t.jpg`; `null`; `https://127.0.0.1/t.jpg` | src null, film (each) |
| playlist probe; file probe | null stack; null file |
| job event, media best, url `https://v.example/1`, map `{ that url → https://i.example/1.jpg }` | src `https://i.example/1.jpg`, film |
| job event, media audio m4a, url not in the map | null, music |
| job event, file job (`kind: 'file', quality: null, baseName: null`), url not in the map | null, file |
| group event, map holding `G.url` | null, stack |

### 6.5 `toastText.ts` (`tests/renderer/toastText.test.ts`)

- `toastTitle(event)`: `event.job.title` or `event.group.title`.
- `toastParts(event)`: job → `[S.toast.jobDone]`; group → `[S.toast.groupDone]`, then `S.toast.failed(failed)` when `failed > 0`, then `S.toast.skipped(skipped)` when `skipped > 0`.

| Event (English unless said) | `toastTitle` | `toastParts` |
|---|---|---|
| job, title `Talk` | `Talk` | `['Download finished']` |
| group `Course`, done 2, failed 0, skipped 0 | `Course` | `['Playlist finished']` |
| group, done 1, failed 1, skipped 0 | — | `['Playlist finished', '1 failed']` |
| group, done 1, failed 0, skipped 2 | — | `['Playlist finished', '2 skipped']` |
| group, done 1, failed 1, skipped 2 | — | `['Playlist finished', '1 failed', '2 skipped']` |
| Arabic: job | — | `['اكتمل التنزيل']` |
| Arabic: group, done 1, failed 1, skipped 0 | — | `['اكتملت قائمة التشغيل', 'فشل 1']` |

The spec calls `setLanguage('ar')` and restores `'en'` after each case.

### 6.6 Text checks (`tests/renderer/toastSources.test.ts`; code with comments removed, whitespace runs as one space)

A correct implementation written as section 4 shows cannot fail these. Matching rules (IR-7):
- A needle that contains `(` (a call, or a parameter list) is compared with all whitespace removed from both the needle and the code, because the formatter may break a call over lines. Every order check ("comes before", "after") uses positions in that whitespace-free text, with the whitespace of every needle in it removed too.
- Every other needle, and every regular expression given here, is compared with the normalized text (comments removed, each whitespace run one space).
- "Prop names" are the member names inside the `interface Props {` block, read with the existing `propNames` helper (`shellSources.test.ts:44`, copied into the new spec).
- A CSS "rule whose selector is X" means a rule whose whole selector, trimmed, equals X (not a rule whose selector list contains X).

1. `components/Thumb.tsx`: contains `<img`, `className="thumb-img"`, `referrerPolicy="no-referrer"`, `loading="lazy"`, `decoding="async"`, `alt=""`, `onError=`, `className="thumb-tile"`, `<Icon name={icon}`, `useState`; contains no `useEffect`, `srcSet`, `crossOrigin`, `style=`; `export function Thumb(` with no return-type annotation.
2. `components/AddDialog.tsx`: contains `<Thumb` and `probeThumb(probe)`; contains no `<img`; `className="probe-thumb"` comes before `<Thumb`; contains `if (res.ok) { onAdded(); onClose(); }`.
3. `components/Toasts.tsx`: matches `return \( <div className="toasts" role="status" aria-atomic="false"`; contains `interface Props {`; contains `onMouseEnter=`, `onMouseLeave=`, `onFocus=`, `onBlur=`, `className="toast"`, `className="toast-thumb"`, `<Thumb`, `eventThumb(`, `toastTitle(`, `toastParts(`, `dir="auto"`, `<bdi>`, `aria-label={S.toast.dismiss}`, `<Icon name="close"`, `onDismiss(toast.id)`, `key={toast.id}`; contains no `useEffect`, `setTimeout`, `performance`, `.live`, `style=`; its prop names are exactly `onDismiss, onPause, thumbs, toasts`.
4. `components/groupCancelContext.ts`: contains `createContext`, `export const GroupCancelContext`, `window.fetchly.group(groupId, 'cancel')`.
5. `components/GroupRow.tsx`: contains `useContext(GroupCancelContext)`, `cancelGroup(group.id)`, `window.fetchly.group(group.id, verb)` and `from './groupCancelContext'`; the `react` import names `useContext`; `S.confirmCancelGroup(` comes before `cancelGroup(group.id)`.
6. `App.tsx`:
   - `setSnapshot(` occurs exactly once; `const receive = useCallback(` comes before `receiveStep(prevSnapshot.current, next, cancelMarks.current)`, which comes before `prevSnapshot.current = next`, which comes before `setSnapshot(next)`.
   - contains `window.fetchly.onChanged(receive)` and `receive(await window.fetchly.snapshot())`; contains no `onChanged(setSnapshot)` and no `setSnapshot(await`.
   - `addEventListener('visibilitychange'` and `removeEventListener('visibilitychange'` each occur exactly once.
   - contains `performance.now()`, `holdHidden(held.current, step.events, seenAt)`, `holdWaiting(held.current, out.waiting)`, `dueOnVisible(held.current, now)`, `held.current = []`, `toastHide(toastsRef.current)`, `toastArrive(toastsRef.current`, `toastTick(toastsRef.current, performance.now())`, `toastDelay(toasts)`, `setTimeout(`, `Math.ceil(delay)`, `clearTimeout(`, `toastPause(toastsRef.current, 'dialog', dialogOpen, performance.now())`, `toastDismiss(toastsRef.current`.
   - `cancelMarks.current = markCancel(cancelMarks.current, groupId)` comes before `window.fetchly.group(groupId, 'cancel')`, which comes before the first `unmarkCancel(cancelMarks.current, groupId)`; `cancelMarks.current = unmarkCancel(cancelMarks.current, groupId)` occurs exactly twice; `catch (err) {` comes after `window.fetchly.group(groupId, 'cancel')`, and the second `unmarkCancel(` comes after `catch (err) {` and before `throw err`.
   - contains `<GroupCancelContext value={cancelGroup}>`, `rememberThumb(thumbs.current, adding.url`, `onAdded=`.
   - `<Toasts` occurs once, after `<main` and before `<SettingsDialog`; the normalized text matches `/<\/main> <\/div> (?:\{\} )?<Toasts /` (so `Toasts` is the first thing after the frame closes, outside it; a JSX comment placed before `<Toasts` leaves `{}` after comment stripping, which the optional group allows); its tag holds `toasts={toasts}` and `thumbs={thumbs.current}`.
   - `const dialogOpen = settingsAt !== null || adding !== null` occurs once and comes before `if (status === null`.
   - contains no `setToasts((` (no updater form).
7. `index.html`: the CSP `content` equals `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https:`; the file contains no `data:`.
8. `styles.css`: a rule whose selector is `.toasts` holds `position: fixed`, `inset-block-end: 16px`, `inset-inline-end: 16px`, `pointer-events: none`; a rule whose selector is `.toast` holds `pointer-events: auto`, `border: 1px solid var(--field)` and an `animation` starting `toast-in `; a rule whose selector is `.toast-thumb` holds `aspect-ratio: 16 / 9`; a rule whose selector is `.thumb-img` holds `object-fit: cover`; a `@keyframes toast-in` block exists; no rule whose selector contains `toast` or `thumb` holds `z-index`.
9. `model/toasts.ts`, `model/thumbTile.ts`: no `react`, `window`, `document`, `performance` (comments stripped). `toastText.ts`: imports `./strings`; no `react`.
10. `Thumb.tsx`, `Toasts.tsx`: no `#rrggbb`, `rgb(` or `hsl(` in the raw text.

## 7. Accessibility

- The toast region is a polite live region (`role="status"`, `aria-atomic="false"`, so only the added toast is read), always present, outside the inert frame: a finish is announced even while a dialog is open, when it takes a slot under the dialog (4.5). Each toast's title and parts are text; the thumbnail is decorative (`alt=""`, the tile's icon `aria-hidden`).
- Dismiss is a named icon button (`aria-label` and `title`), reachable by Tab when no dialog is open (the dialogs trap focus, and the toasts are under the scrim). Focus inside the region pauses every toast; focus is not moved after a Dismiss (D-C6-4).
- No information is only in the toast: the row shows the state in words (D1), and the OS notification covers the cases C11 leaves to it.
- Contrast: `--ink` and `--muted` on `--surface` reach 4.5 (C1 test); the card border is `--field` (3:1). Focus ring: the existing `:focus-visible` rule; nothing removes an outline.
- Motion: one 160 ms enter, removed under reduced motion.

## 8. Manual checks (rendered, on the built app; the orchestrator runs them)

1. Add sheet, en and ar: a video with a thumbnail (image in the 16:9 box); a file (file tile); a playlist (stack tile); a media link whose thumbnail URL is http or an IP (film tile); a thumbnail URL that answers 404 (film tile after the error). The box keeps its size in all five; nothing shifts.
2. DevTools Network on the sheet's image request: no `Referer` header; Console: no CSP violation; an injected `<img src="data:…">` is blocked by the CSP.
3. A focused finish of a lone video added in this session: one toast at the bottom of the end side (left in Arabic) with its thumbnail and "Download finished"; it leaves after about 6 s. A file shows the file tile; an audio-only download the music tile; a playlist with one failed and one skipped member "Playlist finished · 1 failed · 1 skipped" with the stack tile.
4. Hover a toast: it and the others stay; leave: they count down again. Tab to Dismiss: they stay while focused; the focus ring is visible on the Dismiss button, in English and in Arabic; Enter dismisses that toast.
5. Five lone downloads finishing within a second while focused: three toasts, the fourth and fifth appear as the first ones leave; nothing overlaps the rail.
6. Settings drawer open during a finish: the new toast appears at once, faded behind the veil; it and any shown before do not count down; after Close they are all there and count down (the new one from its full 6 s). Add sheet open: the same, with the toasts under the sheet. With three toasts shown before the drawer opened (hover them, then open Settings with the keyboard), a further finish waits and shows after Close as a slot frees.
7. Language change (Settings, Save) while a toast is shown: the toast is still there afterwards, in the new language, and then leaves. Expected and accepted (4.7): it plays its enter animation again, and a toast whose thumbnail had failed shows the tile again after a second failed load.
8. Group cancel of a playlist with a done member and unfinished ones (Cancel all, confirm): no toast. Job-level Cancel of the last unfinished member of a playlist with a done member: one playlist toast.
9. Narrow window (720px) and Arabic: the toast column fits (`100vw - 32px`), long titles end in an ellipsis with the full title in the tooltip, no horizontal scroll.
10. Windows "Animation effects" off: the toast appears without motion.
11. Hidden-window checks, run by launching the built app directly with a preload hook (C4 amendment 2, B4: `e2e:real` proves nothing about hidden windows). The hook records, with `performance.now()`, every `visibilitychange` with its state and every `.toast` added or removed (a `MutationObserver` on `.toasts`). Use a small download with a speed limit so it finishes about 10 s after it starts.
    - minimise before the finish, restore 5-25 s after it: one toast; restore 35 s or more after it: none;
    - the same with hide to tray, and with the window fully covered by another app's window;
    - five finishing together while focused, minimise within 2 s, restore within 30 s: the two that had not been shown appear; the three that were on screen do not;
    - hidden at start (launch minimised): a finish while still minimised, then restore within 30 s: one toast.
    Each run records the Windows build and the Electron version.
12. `npm run e2e:real -- all` passes (architecture: after C6), or section 5's risk is handled in the same change.
13. Narrator (Windows screen reader) on: a focused finish is announced once (the toast's title and words), a second finish announces only the new toast (`aria-atomic="false"`), and a finish while the Settings drawer or the Add sheet is open is announced too.
14. Development build (`npm run dev`, React StrictMode): one finish gives exactly one toast, and it leaves after about 6 s (no doubled timer, no doubled toast).

## 9. Superseded tests and gates

Superseded (each edited in the C6 tests lane, nothing else in that file):
- `tests/renderer/rowSources.test.ts` "the drawer, sheet, job and lane @keyframes names occur exactly once each" (lines 1117-1120 at `e79ae27`): the sorted names become `['drawer-in', 'drawer-in-rtl', 'job-flash', 'lane-sheen', 'lane-sheen-rtl', 'lane-zip', 'lane-zip-rtl', 'sheet-in', 'sheet-in-rtl', 'toast-in']` (the test title may name toasts too).
- Same file, "every declaration inside a @keyframes block is transform or opacity" (line 1122, its count at line 1124 at `e79ae27`): `expect(found.length).toBe(9)` becomes `10`; the rule is unchanged.
- No other spec changes expectation. The C3 plan's line 46 ("`App.tsx:36,40` keep passing `setSnapshot` directly") described C3's scope; no test asserts it, and the architecture's C6 section supersedes it.

Gates (orchestrator, serially):
- `npm run typecheck`, `npm run lint`.
- `npm run build`, then the CSP gate (4.9): no file under `out/renderer` matches `url\(\s*["']?data:` or `src=["']data:`.
- The touched specs: `npx vitest run tests/renderer/lateToasts.test.ts tests/renderer/toasts.test.ts tests/renderer/thumbTile.test.ts tests/renderer/toastText.test.ts tests/renderer/toastSources.test.ts tests/renderer/rowSources.test.ts tests/renderer/shellSources.test.ts tests/renderer/dialogSources.test.ts tests/renderer/handoffStacking.test.ts tests/renderer/strings.test.ts tests/renderer/finished.test.ts tests/renderer/thumbnail.test.ts tests/renderer/palette.test.ts tests/renderer/icons.test.ts tests/renderer/consumers.test.ts`.
- The full suite under the shared lock (AGENTS.md), then `npm run e2e:real -- all` under the lock, then the manual checks of section 8.

## 10. Edge cases

| Case | Behaviour |
|---|---|
| Missing, refused (http, IP, localhost, credentials, too long) thumbnail, or a load error | Tile with the kind icon in the same box; no layout shift (architecture section 10). |
| Thumbnail host resolves to a private address, or redirects | Not blocked at request time (4.8, D-C6-7). |
| A job with no remembered thumbnail (restart, file, playlist member, evicted past 200) | Tile. |
| The same URL added twice | One map entry, the newest thumbnail; both jobs' toasts use it. |
| Many jobs finish at once | Three shown, the rest wait in arrival order; a playlist gives one toast. The waiting list has no cap while visible. |
| Two snapshots arrive before one render | Each is diffed in `receive` against the one before it (4.3); no finish skipped. |
| `refresh()` and `onChanged` interleave | In send order (header); a violation could only add a toast. |
| First snapshot after start | Diffed against the empty snapshot: no toast for old finishes. |
| Finish while hidden (minimised, tray, fully covered) | Held with its `seenAt`; toast if shown within 30 s, else none (owner's B6). The OS notification was raised at the finish (C11). |
| Window hidden while toasts are shown and waiting | Shown ones removed, not held (R10); waiting ones held with their own `seenAt` (R11); a second hide does not extend the 30 s. |
| Hidden at mount | `apply()` sets `data-hidden` and hides an empty queue; finishes are held until visible. |
| Snapshot between a visibility flip and its handler | Hidden first: same result. Visible first: the new toast is queued before the older held ones (D-C6-13). |
| Hover or focus held when the last toast leaves | Flags reset when nothing is shown, so the next toast runs. |
| Pointer crossing the 8px gap between two toasts | Over neither toast: counting resumes for that moment (D-C6-3). |
| Focused toast dismissed | `focus` cleared; focus goes where the browser puts it (D-C6-4). |
| A dialog opens with toasts shown | They pause behind the scrim (or under the sheet). A new finish takes a slot at once under the dialog when fewer than 3 are shown, and is announced; with 3 shown it waits. After the dialog closes they all count down from what is left (a toast shown under the dialog from its full 6 s), and waiting ones take slots as they free. |
| A finish while a dialog is open, fewer than 3 shown | Shown at once under the backdrop, announced (the region is outside the inert frame), paused until the dialog closes (D-C6-2). |
| Window hidden while a dialog is open | Shown toasts dropped (R10), including any shown under the dialog (third exception, below); waiting ones (over the 3-visible limit) held with their own `seenAt`. |
| Third exception (accepted; section 13): a toast shown under an open dialog, then the window hidden; or a finish waiting behind 3 shown toasts that hover, focus or a dialog keep on screen, then any hide more than 30 s after that finish | The first is removed on hide and not held (R10); the second is held and dropped on return by `dueOnVisible` (its `seenAt` is over 30 s old), even after a 1 s hide. With the window focused, C11 raises no OS notification for these finishes, so the row is the only notice. Owner question in section 12. |
| A brief one-frame gap after a dialog opens or closes | The `dialog` flag is set by a passive effect (4.5, CB-6): shown toasts may count down for up to one frame under a painted dialog, or stay paused one frame after it closed. Nothing is lost. |
| The toast timer fires a little before the earliest toast is due | `toastTick` expires nothing but returns a new state, so the timer effect re-arms for the rest (4.5, 6.2 new-object rule). `setTimeout` gets `Math.ceil(delay)`. |
| A toast's job is removed (Remove from list, Delete file) while shown | The toast stays until its time ends or Dismiss (D-C6-8): the finish it reports did happen. |
| Clicking a toast | Nothing; only Dismiss acts (D-C6-4). |
| Group cancel sent by this window, a done member left in a snapshot (A2) | Suppressed (4.4); the mark goes when the playlist leaves the snapshot or the call fails. |
| A member finishes on its own during that group cancel | Main announces it (done ≥ 1); the toast is suppressed; with focus there is no notice. Accepted (4.4, section 13). |
| Group cancel that fails | Unmarked; a later real finish of the remaining members toasts. A snapshot after the failed reply could add one extra toast; harmless. |
| Group cancel whose IPC call rejects (no reply) | Unmarked in the `catch`, then the rejection is rethrown to `GroupRow`'s `act`, as today (4.4). No mark is left for a playlist that stays. |
| Cancel confirmation declined | No mark, no call. |
| "Remove from list" on a finished playlist (verb `cancel`) | Marked; no event exists anyway; the mark goes with the playlist. |
| Job-level cancel of the last unfinished member, a done member left | Toast, and main announces the playlist after the cancel (`queue.ts:613-619`). |
| Language change | `App`'s refs and toast state survive; `Toasts` remounts with the same toasts in the new language; the timer is `App`'s. Settings is open during the switch, so no toast has hover or focus. The remount replays `toast-in` and resets each `Thumb`'s failed-load state (4.7; accepted). |
| StrictMode double effects (development) | Subscription: subscribe, unsubscribe, subscribe; `refresh` runs twice and the second snapshot diffs to nothing new. Visibility: two no-op applies at mount. Timer: one live timer. Dialog pause: applied twice, same result. No updater has a side effect. |
| Install screen or nothing rendered | `receive` still runs; toast time still runs (D-C6-14). |
| Sleep | Not probed (PV-1 finding 5). A toast after waking for a finish just before sleep is possible and harmless; accepted (D-C6-10). |
| Clock reading earlier than `since` or `seenAt` | Counted as 0 elapsed; nothing rejected (6.2, 7.11). |
| Partial overlap by another window | Page visible: toasts as usual (not probed). |
| A toast covers a row's actions near the bottom of the list | For up to 6 s, or until Dismiss; e2e risk in section 5. |
| More than 20 finishes held while hidden | The oldest are dropped (7.11 cap 20). |

## 11. Decisions (orchestrator, PROVISIONAL, not confirmed by the owner)

- D-C6-1: Toasts render inside `.app`, after the frame and before the dialogs, with no `z-index`: outside the inert frame (still announced), under the scrim and panels (never covering the sheet's buttons), over the list.
- D-C6-2 (rewritten in r2, following the architecture's C6 text): a finish while a dialog is open is shown at once when fewer than 3 are on screen; it sits under the backdrop (D-C6-1) and is announced, since the region is outside the inert frame. While a dialog is open the toast countdowns are paused, so a toast shown behind a dialog is still there when the dialog closes. Waiting is only for the 3-visible limit, as the architecture says. On a hide, shown toasts are removed and not held, waiting ones are held (unchanged). The remaining loss is section 13's third exception.
- D-C6-3: The pointer over a toast, or focus inside the region, pauses every shown toast. The region itself takes no pointer events, so the 8px gap between toasts does not pause.
- D-C6-4: Each toast has one Dismiss button and no other action; clicking the toast does nothing; focus is not moved after a Dismiss.
- D-C6-5: Toast wording mirrors the OS notification (heading, then failed and skipped counts; no done count); a playlist toast shows the stack tile.
- D-C6-6: A2: the window marks a playlist when it sends that playlist's group cancel (through `GroupCancelContext`, so `JobList`'s props stay) and drops group events for marked playlists; the mark goes when the playlist leaves a snapshot or the call fails. Needs a small `GroupRow.tsx` edit outside the architecture's C6 file list. Accepted consequence: a member finishing on its own during that cancel gets no toast.
- D-C6-7: A6: no request-time enforcement; option 2 of 4.8 is the owner's upgrade path.
- D-C6-8: A toast stays when its job is removed while it is shown.
- D-C6-9: Tile icons: `film` for media (and any media probe), `music` for an audio-quality job, `file` for a file, `stack` for a playlist.
- D-C6-10: Sleep is accepted without a probe.
- D-C6-11: `role="status"` with `aria-atomic="false"` sits on the always-present container, not on each toast, so only an added toast is read.
- D-C6-12: Placement and size: a column 16px from the bottom and end edges, `min(360px, 100vw - 32px)` wide, oldest on top; toast thumbnail box 64px, 16:9; card border `--field`, no shadow.
- D-C6-13: A snapshot between a visibility flip and its handler may queue a new toast before older held ones.
- D-C6-14: Toast time runs whatever `App` renders.

## 12. Open questions for the owner

None blocks freezing; each has a provisional answer above.
- A6 (D-C6-7): keep option 1, or take option 2 (a main change with a probe)?
- A2 (D-C6-6): is "no toast for a member that finishes on its own during a group cancel you started" acceptable? The alternative is main's announcement as the toast source, a main/preload change.
- D-C6-2 and the third exception (section 13; the `dialog` countdown pause is a C6 addition to architecture line 334): r2 follows the architecture's C6 text, so a finish during an open dialog shows at once under the backdrop (announced, paused). Is the remaining loss acceptable: a toast shown under an open dialog and then the window hidden, or a finish waiting behind 3 toasts kept on screen by hover, focus or a dialog and then a hide more than 30 s after it, ends with no toast, and with the window focused C11 raises no OS notification for it? The alternatives are r1's rule (a finish during a dialog waits, which makes the second case reachable with one finish and a long-open dialog) or holding a shown toast on hide (rejected by the architecture's R10).
- Sleep (D-C6-10): accept, or run a PV-2 probe of `performance.now()` across sleep?

## 13. Boundary check

- With C2: `finishedEvents`, `acceptThumbnail`, `rememberThumb`, `thumbFor` are called with C2's meaning and not changed. `finishedEvents` is still a superset of main's `done ≥ 1` announcements (C2 A2); C6 narrows it only by the window's own group cancels. 7.11's exports are added to `finished.ts` as the C2 plan says (line 887). The thumbnail key is confirmed equal to `job.url` (4.2).
- With C3: one `visibilitychange` effect in `App`, extended; `data-hidden` is still set from `isDocumentHidden(document.visibilityState)` at mount and on each change; "visible" = `!isDocumentHidden(document.visibilityState)` (C3 line 1106); the one `html[data-hidden]` rule and the one reduced-motion block are unchanged; `App`'s order Rail, UrlBar, SummaryStrip, Banners, main is unchanged.
- With C4: rows show no thumbnail and no toast; `JobList`'s props stay `{ snapshot, filter, onError }`; toasts paint over the list by DOM order with no `z-index`, and `.jobs { isolation: isolate }` stays once; "hidden" has one meaning for the flash and the toast; the flash (10 s) and the late toast (30 s) differ by owner decision and both count from when the window saw the finish, so FN-6's sentence holds ("on a return between 10 s and 30 s after a finish, the toast shows and the row does not flash"; C4 amendment 1 keeps it true). C6 edits `GroupRow.tsx` only in its `react` import (gains `useContext`), one new import of `GroupCancelContext`, one `useContext` line and `act`; every C4 needle in `rowSources` stays. `kindIcon` is not changed; `thumbTile.ts` copies its non-done branches (6.4).
- With C5: `.probe-thumb` (160px, 16:9) is kept and only its `img` becomes `Thumb`; the sheet's markup order, `useDialogFocus`, the hand-off logic and the `.dialog` hooks are unchanged; `AddDialog` gains `onAdded` and no effect; `dialogOpen` keeps C5's text and meaning and only moves above the early returns with its comment; the rail and frame stay `inert` while a dialog is open, and the toasts are outside both; no `z-index`, no rule naming `backdrop`; the keyframe list grows from C5's nine to ten (section 9).
- With A3 (main): both dialog roots stay `className="backdrop"`; Settings still renders before AddDialog with nothing between them; the `<AddDialog … />` tag still holds `handoffId={adding.handoffId}` and its `onClose` binding; `opened` still means "the add dialog is showing"; a hand-off add remembers its thumbnail under the stored URL, the same string the job gets.
- With C11 (7.7, 7.12): the window toasts every finish main announces with `done ≥ 1` while the window is visible (document not hidden), except:
  1. the architecture's accepted case (a toast still waiting when the window is hidden for more than 30 s, section 12);
  2. D-C6-6's case: a member that finishes on its own while this window's group cancel runs is announced by main but not toasted;
  3. the third exception (r2, D-C6-2), accepted PROVISIONALLY for the owner (section 12): (a) a toast shown under an open dialog (D-C6-1 puts the region under the backdrop), then the window hidden: it counts as shown, so it is removed and not held (R10), and no later toast comes; (b) a finish waiting behind 3 shown toasts that hover, focus or an open dialog keep on screen, then the window hidden more than 30 s after that finish: it is held with its own `seenAt` and dropped on return by `dueOnVisible`, even if the hide lasted 1 s. Unlike case 1, (b) needs no hide within 6 s, and (a) needs only one finish. The three shown toasts themselves were on screen while the user hovered or focused them; they are not part of the loss.
  The `dialog` countdown pause, which makes the dialog form of 3(b) reachable, is itself a C6 addition to architecture line 334 ("paused on hover or focus"); PROVISIONAL with D-C6-2 (section 12).
  Not an exception: a finish while the document is hidden but main sees the window visible and focused cannot occur: PV-1 found a covered window not focused (finding 2), so main raises the notification there.
  In cases 1-3 the window was focused when the finish was announced, so under C11 main raised no OS notification, and the row is the only notice. C11's premise ("a focused finish gets a toast") holds outside these three cases. This corrects the architecture's C11 boundary sentence (line 402: "A focused finish therefore gets a toast, with one accepted exception recorded in section 12"): after C6 there are three, and section 12's risk list gains cases 2 and 3. Both additions are recorded here for the owner; the frozen architecture is not edited. "Visible" differs between the two sides by design: C6 uses the page's `visibilityState`, C11 uses `isVisible()`, `isMinimized()`, `isFocused()`; under occlusion the page is hidden and main sees it unfocused, so the OS notification is raised and the toast is held.

## Changes from r1

Critique round 1: `c6-critique-r1-readiness.md` (IR-1..IR-10) and `c6-critique-r1-codebase.md` (CB-1..CB-8). Decisions on IR-2 and CB-6 are the orchestrator's, PROVISIONAL for the owner.

- Header: revision r2; C5 is implemented at `e79ae27`; line numbers of C5-touched files (`App.tsx`, `AddDialog.tsx`, `SettingsDialog.tsx`, `InstallScreen.tsx`, `Rail.tsx`, `styles.css`, `strings*`) and of the specs C5 edited are re-read at `e79ae27`; the rest hold at both shas. Updated in the header, 3 (stay-green list), 4.2, 4.3, 4.5, 4.11, 9.
- IR-1 (BLOCKING): `setTimeout` gets `Math.ceil(delay)`; `toastDelay` stays exact (4.5). The false claim "never fires before the earliest toast is due" is replaced by the recovery argument. 6.2 states the new-object rule (every step, `toastHide` included, returns a new state object); rows A4 and A12 test it, every row checks `!==`, the property test checks it after every step; 6.6 #6 checks `Math.ceil(delay)`.
- IR-2 (BLOCKING): D-C6-2 rewritten to follow the architecture's C6 text: a finish while a dialog is open is shown at once when fewer than 3 are on screen (under the backdrop, announced); the `dialog` pause only stops countdowns; waiting only for the 3-visible limit; hide unchanged. 6.2 steps 5 and 6 drop the `dialog` condition. Rows recomputed by hand: B7 (all three stages), B8 (after the arrive: b shown, not waiting), D2 (hide now returns `[]`, nextId 3), B9 (unchanged values, waiting now stated); new rows B12, C5, D4, D5; the property invariant "waiting non-empty ⇒ 3 shown or dialog" becomes "⇒ 3 shown". The remaining loss is the third exception in section 13 (with the owner question in 12, a section 10 row, and the C11 boundary sentence corrected to three exceptions). 4.5, 4.6, 4.7, 7 and manual check 6 updated to match.
- IR-3: 6.6 #6 asserts the normalized text contains `</main> </div> <Toasts `.
- IR-4: new rows A11 (arrive 2 with 2 shown), B10 (arrive while hover holds), B11 (pause at exactly 0 left: expiry wins), C5 (dismiss under the dialog pause with waiting entries), D4 (D2 then dialog off); `holdHidden` is now a table with `h20` pinned (the "21 in" row is explicit); `holdWaiting` gains invalid-cap rows.
- IR-5: 6.2 says `now` is always finite (`performance.now()`); "or NaN" dropped.
- IR-6: the property test is pinned: generator, seed 198, 500 × 30 steps, `now` increments, the step mix and each step's arguments, deep-freezing of inputs, eight invariants.
- IR-7: 6.6 matching rules: call needles and every order check compare with all whitespace removed; prop names are read from `interface Props {` (shown in 4.7 and checked in 6.6 #3); "a rule whose selector is X" means the whole selector equals X (6.6 #8).
- IR-8: `M(id, state)`'s index is pinned to the member's position (1, 2, …) in the list as written; `N` likewise for g2.
- IR-9: `cancelGroup` unmarks in a `catch` and rethrows (4.4); section 10 row added; 6.6 #6 checks the two `unmarkCancel` calls and the `catch`/`throw` order.
- IR-10: manual checks 4 (focus ring on Dismiss in en and ar), 13 (Narrator, also under a dialog), 14 (dev StrictMode: one finish, one toast).
- CB-1: `queue.ts:411` → 412 (`discard` awaited), `queue.ts:419-420` → 421 (`this.remove`).
- CB-2: section 3, 4.4 and section 13 say `GroupRow` also changes its `react` import (gains `useContext`) and gains an import of `GroupCancelContext`; 6.6 #5 checks both.
- CB-3: 6.4 keeps the copied icon rule and says why (`kindIcon` returns `check` for a done job; C4 code is not touched).
- CB-4: `aria-atomic="false"` on `.toasts` (4.7, 6.6 #3, D-C6-11, 7).
- CB-5: the hover pause means "over a toast" (4.5, 4.7, D-C6-3, section 10 row).
- CB-6: the `dialog` flag stays set by the passive effect and the one-frame gap is accepted explicitly (4.5, section 10); with IR-2 it only pauses countdowns. Reading `model.current` in `receive` was not chosen; the reducer is pure either way.
- CB-7: the CSP gate matches `url\(\s*["']?data:` and `src=["']data:` (4.9, 9).
- CB-8: 4.7, section 10 and manual check 7 state that a language change replays `toast-in` and resets `Thumb`'s failed-load state.

## Round 2

One fresh re-checker (Opus 5.5 high): IR-1 and IR-2 closed; every changed and new reducer row recomputed and right; 0 BLOCKING, 3 NON-BLOCKING applied before freeze (R2-1 the 6.6 #6 needle allows a comment's `{}`; R2-2 toastHide's waiting compared with toEqual; R2-3 the dialog pause named as a C6 addition to architecture line 334).
