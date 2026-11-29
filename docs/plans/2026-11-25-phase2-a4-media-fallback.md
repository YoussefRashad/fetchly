# Fetchly Phase 2, Component A4: Media fallback

> **For agentic workers:** work stage by stage, task by task, tests first. Steps use checkbox (`- [ ]`) syntax. Workers run only the specs they touch and never commit.

**Revision:** r3 (final round), with the critique r3 disposition applied at the freeze. To be frozen at `docs/plans/2026-11-25-phase2-a4-media-fallback.md`.

**Contract:** `docs/superpowers/plans/2026-11-22-phase2-architecture.md` ("the frozen plan"), `docs/plans/2026-11-24-phase2-a3-handoff.md` ("A3"), the A2 plan and its amendments 1 and 2. None is edited. Y-numbers mark where this plan is more specific. No wire type, error token or `Outcome` is added.

**Class (A4-Q15, PROVISIONAL):** the frozen plan says "normal, adversarial read". Most files A4 touches fall under the owner's line-by-line rule anyway (`src/main/server/**`, `src/shared/protocol.ts`, `extension/src/**`). Proposed: SENSITIVE for the whole component, as A3.

**Base:** HEAD `284d9d4` (A3a and A3b). A3c is **not** on this branch.
- Stage A4a (app) is planned against the code at `284d9d4`.
- Stage A4b (extension) is planned against A3's frozen section 5, not against code. It starts only after A3c is committed and merged into this branch. Its first task re-checks every A3c name used here.

**Gates (every stage stop):** all five: `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:ext` (also at A4a: `protocol.ts` is bundled into the extension), `npx vitest run` (full suite under the shared lock, orchestrator only).

**Probes:** PA4-1 to PA4-7 were run on 2026-11-25 (section 9). Nothing in this plan waits for a probe. Items not measured each have a cover and a fallback (section 9.2).

## Critique r1 disposition

| Item | Result | Where | Note |
|---|---|---|---|
| B1 | FIXED | Y16 step 2 | Only `epoch === record.epoch`; an empty current epoch gives `[]`. A repeat of a known URL in a new epoch is refreshed (Y10); the residual this opens is named (r2 G1). |
| B2 | FIXED | Y13 | Full record shape with `pageKey`, `navAt`, `writtenAt`, `deadDocs`; "no record: nothing happens" for every navigation rule; privacy row in section 6. r3: a new record's `pageKey` is `null` (r2 G4). |
| B3 | FIXED | Y15 (a), Y28 | Event named (`onSendHeaders`), exempt from Y1's method and status filter. Entries carry `documentId`; a top-frame click keeps frame-0 entries of `sender.documentId` only (PA4-2, PA4-3). A `main_frame` request does not delete frame-0 entries. |
| B4 | FIXED | Y15 (b), Y28 | `sub_frame` joins the filter; the frame's entries are deleted and their documents become "dead". Residuals named in 3.3. |
| B5 | FIXED | 4.1, section 6, section 10, A4-Q10, A4-Q20 | The four statements are rewritten from PA4-5 and PA4-6. |
| B6 | FIXED | Y29, Y6, section 11 | All records are swept for age at each worker start and at most every 5 minutes while events arrive; the sweep check runs on excluded requests too (r2 G5). |
| 1 | FIXED | T8 (A4a), section 11 | Route docs ship in A4a; `project-tree.md` and `TODO.md` added. |
| 2 | FIXED | DR11 | Drift row for "3 tried". |
| 3 | FIXED | Y20 | "Timed out" is defined by the resolver's own timers, whatever reason comes back. |
| 4 | FIXED | Y20, DR15 | One overall timer at 100 000 ms covers the page step too; timers sit in the resolver, outside `tools.shared`. |
| 5 | FIXED | Y20, T3 | The resolver does not wait for an aborted probe; the T3 case states the fake's timing. |
| 6 | FIXED | A4-Q1, section 5 | Both costs are in the question. |
| 7 | FIXED | Y23 note, T3 | A candidate's `login required` is an ordinary failure. |
| 8 | FIXED | Y23 row 1 | `media` with `heights: []` is usable. |
| 9 | FIXED | Y7, Y24, DR13, A4-Q18 | "Browser sent none" stays none; the tab-URL fallback applies only when the Referer was not seen. |
| 10 | FIXED | Y16 step 5, T10 | A fallback that reduces to `null` sends no Referer. |
| 11 | FIXED | Y17 | All trailing dots stripped and empty labels rejected; ranges and names added; `node:net` `isIP` and `BlockList` used, with the PA4-1 trap stated. |
| 12 | FIXED | Y32 | Measured for `.ts` (excluded by Y5). fMP4 through native playback was not measured: rule Y32, a unit test and manual row M11. |
| 13 | FIXED | Y31, A4-Q19 | Same path with another query replaces the stored URL in place. |
| 14 | FIXED | Y11, section 8 | Stored URL capped at 4096 units, 50 tabs; the bound is stated. |
| 15 | FIXED | Y10 | In-memory recent set. r3: its invalidation rules are complete (r2 G3). |
| 16 | FIXED | Y14, Y28, A4-Q5 | `onInstalled` clears too; `documentId` closes the frame-0 case; tab-id reuse is described in A4-Q5 and 3.3. |
| 17 | FIXED | 3.3 residuals, M12, A4-Q21 | Both residuals named, manual row, owner question. |
| 18 | FIXED | Y9, Y12, T13 | Arithmetic stated; `too_large_local` sends `[]` once. |
| 19 | FIXED | section 2 (`protocol.ts`) | `^[\x20-\x7E]{1,255}$`. |
| 20 | FIXED | T3, T5, T6, T7, T11, T12 | Each named gap has a case; superseded A3 cases are listed by the tests lane. |
| 21 | FIXED | section 11 | Rows M5 to M14. |
| 22 | FIXED | Gates line, stage stops | Five gates at each stop. |
| 23 | FIXED | DR3, section 5 | A5 extends the `resolve` return; it does not replace it. |
| 24 | FIXED | section 12 | "Remove and re-add the unpacked extension". |
| Probe requests | DONE | section 9 | PA4-1 to PA4-7 run. Unmeasured items have covers in 9.2. |

## Critique r2 disposition

| Item | Result | Where | Note |
|---|---|---|---|
| G1 | FIXED (rule chosen, residual named) | Y10, 3.3 row and residual R1, section 11 (TODO.md, README), A4-Q7, T10, M3 | The cross-epoch refresh stays. Dropping it would not close the gap: a previous player's request for a URL **not yet stored** (a rotating address, a variant playlist after a quality switch) is a new entry in the new epoch under either rule, and dropping it would also cost "back to an earlier video". The word "never" is gone. |
| G2 | FIXED | Y15 (c), 3.3 rows "back/forward restore" and "prerender", residual R2, T10, Remaining risks | The slack move is for frame-0 entries only. The rows say what happens without a `main_frame` request, and the late-request residual is named. The prerender part is stated as not measured. |
| G3 | FIXED | Y10 (recent set), Y14, Y29, T12 | Every store change other than "append" and "fill a Referer" empties the set; a hit also needs the stored `firstSeen` to be inside the age rules. T12 has a case per deletion path and an equivalence case. |
| G4 | FIXED | Y13 (transaction sequence), Y30 removed, A4-Q7, T11 | A new record has `pageKey: null`; `tabs.get` is not used anywhere. The sequence is stated; no non-IDB promise is awaited inside a transaction. |
| G5 | FIXED | Y6, Y29, T12 | The sweep-due check is exempt from Y6 and runs first in every listener. T12: a segment at 300 000 ms starts the sweep. |
| G6 | FIXED | DR16, Y23 row 1, A4-Q22 | Drift row and owner question (default: not usable). |
| 1 | FIXED | 3.3 residual R6 | The documents are also marked dead; a live iframe player then yields nothing until a reload. |
| 2 | FIXED | Y23 rows 2 and 5a, DR4, A4-Q4, T3 | Row 2 is `NOT_INSTALLED` only. `STOPPED_EARLY` from a candidate no longer stops the loop; it decides the text only when nothing was usable (row 5a). |
| 3 | FIXED | Y23 notes, T3 | A candidate throw that is not a `ProbeError` is an ordinary failure. |
| 4 | FIXED | Y20, T3 | The overall timer firing during a candidate means "that candidate timed out, the rest not reached", then rows 3 to 6. A candidate whose limit equals the remaining budget has no timer of its own, so two timers never share an instant. |
| 5 | FIXED | Y19, T4 | `acceptFinalUrl` gets `res.url \|\| url`. |
| 6 | FIXED | section 2 (`probe.ts`), Y23, section 5 (A4↔A5) | `fallback.ts` reads tool failures through one function, `toolFailure(e)`, in `probe.ts`. A5 and A6 are asked to keep its answer when `safeReason` rewrites a reason (a typed marker on `ProbeError`). |
| 7 | FIXED | A4-Q1, section 5 (A4↔A5) | A6's page passes share the 100 s. |
| 8 | FIXED | DR18, DR19 | Both point at A4-Q10. |
| 9 | FIXED | 4.1, A4-Q10 | One line, marked **not verified**; the tools' requests are outside the browser either way. |
| 10 | FIXED | A4-Q6, section 10, M10, Y10 | The cost is stated. Y10 now renews an aged entry at its next repeat, so the cost is limited to a manifest that is fetched once. |
| 11 | FIXED | A4-Q19, Y31 | Cost of the default stated. |
| 12 | FIXED | A4-Q18, Y7 | Cost stated. |
| 13 | FIXED | 3.3 row and residual R8, M13 | Residual named. |
| 14 | FIXED | Y29, T12 | `now < lastSweep` is due. |
| 15 | FIXED | T13 | Four names are **added** to the banned list; the rest stay as A3c left them. |
| 16 | FIXED | section 11 | Every manual row has an expected result. |
| 17 | FIXED | Y23 row 1, DR17, A4-Q23, T3 | A `file` result for an `hls` or `dash` candidate is not usable. |

## Critique r3 disposition

Applied by the orchestrator at the freeze, on the decision of the owner's proxy (Fable 5.2); no fourth critique round. Logged for the owner.

| Item | Status | Where | Note |
|---|---|---|---|
| G7 (BLOCKING) | FIXED | Y29, section 6, section 11 part B | The bound is stated from the tab's last request for an address; the tab's address goes with the record. |
| 1 | FIXED | Y31, Y32, section 8, section 10, T10, T12 | An aged match is renewed (Y31) and does not block a file (Y32). |
| 2 | FIXED | Y13 (Order), T11, 9.2 | Changes reach the store in listener order; the start order of transactions is the specification's rule, not measured. |
| 3 | FIXED | Y13 step 5, Y11, T11 | Wrong-shape records are deleted first and count as the drop; keys are read with the values. |
| 4 | FIXED | Section 10 flood row | The cost of a repeat that Y11 drops is stated. |
| 5 | FIXED | A4-Q7, 9.2 | Probe PA4-9 is named; needed only for that alternative. |
| A4-Q10 timing | CHANGED | Remaining risks | The owner's signature moves from "before the freeze" to "before the A4a diff is committed". |

## Drift against the frozen plans (recorded here, not edited there)

| # | Frozen text | This plan | Question |
|---|---|---|---|
| DR1 | §6: A4 touches `probe.ts` and the extension service worker | Adds the files in section 2. | none |
| DR2 | A3 N1: the slot is `probing` for at most 55 s; "55 s plus the 10 s ack is still under the 120 s poll stop" | At most 100 s for a `button` hand-off (Y20). 100 s plus 10 s leaves 10 s. `menu` keeps A3's behaviour. | A4-Q1 |
| DR3 | A3 4.2: slot dependency `probe(url, headers, signal)` returns a `ProbeResult` | Replaced by `resolve(h, signal)`, which returns `{ url, referer, probe }` (Y25). A5 extends this object; it does not replace it. | A4-Q16 |
| DR4 | §3 precedence, A4 row: no usable candidate gives the page reason or `no_video` | Three more results: a candidate cut by a time limit gives `probe_failed` "timed out reading the link"; a missing tool gives `probe_failed` "yt-dlp is not installed"; a tool that stopped during a candidate, with nothing usable, gives `probe_failed` with the fixed "stopped" text (Y23 rows 2, 5, 5a). | A4-Q4 |
| DR5 | §3 `Candidate.size`: "Content-Length" | For a `206` answer it is the total after `/` in `Content-Range` (Y8; PA4-2). | A4-Q17 |
| DR6 | §3 `candidates: Candidate[]` (no order stated) | Array order has a meaning: the extension's order (Y16). | A4-Q17 |
| DR7 | A3 X3: a `button` hand-off on a non-yt-dlp page gives `probe_failed` "this link is a web page, not a file" | From A4 it gives `no_video`, as the frozen §3 row "from A4" says. `menu` keeps A3's text. | A4-Q8 |
| DR8 | A3-Q21 and A2 DV2: no extension storage beyond the pairing record | A second IndexedDB database holds the per-tab candidate lists (Y13). No `storage` permission. | A4-Q5 |
| DR9 | §2 SSRF row: "loopback, private and link-local hosts rejected" | More ranges and names (Y17). | A4-Q9 |
| DR10 | §3: `pageTitle` is "title used when a candidate is downloaded instead of url" | Used for a `media` result only. A `file` result keeps the server's file name (Y26). | A4-Q12 |
| DR11 | §3 precedence: "first usable gives `opened`; all DRM gives `protected`" over the ranked candidates | Only the first 3 ranked candidates are considered (Y21). A usable 4th is never opened; three `protected` and a clean 4th give `protected`. | A4-Q3 |
| DR12 | A3 5.2: the worker's sender rule reads `sender.id`, `sender.tab.id`, `sender.frameId`, `sender.tab.url` | A4 also reads `sender.documentId`, in the button path only. It is never a reason to refuse the message: absent or malformed gives `candidates: []`. | none |
| DR13 | §10 P6: "`Candidate.referer` is nullable. Fallback: it is the tab URL (reduced, D7)"; §3: `referer` is "Referer the browser sent for this URL" | The fallback is applied in the extension, and only when the Referer was **not seen** (Y7). When the browser sent none, `null` is sent and main sends no Referer (Y24). | A4-Q18 |
| DR14 | A3 4.2: `HandoffOffer.url` is the hand-off url | It is the resolved url: a candidate's `href` when one is used. It reaches the renderer through `handoffTake`. | A4-Q20 |
| DR15 | A3: the page probe has no bound while it waits behind `tools.exclusive` | For a `button` hand-off the resolver ends at 100 000 ms whatever the page step is doing (Y20). | A4-Q1 |
| DR16 | §5: "A pass gives a usable result when it yields media, a file, or a playlist that is not from pass 2"; §3 A4 row: "first usable gives `opened`" | For a **candidate**, a `playlist` result is not usable (Y23 row 1). The page probe keeps the frozen definition. | A4-Q22 |
| DR17 | The same definition: "a file" is usable | For a candidate of kind `hls` or `dash`, a `file` result is not usable: it is the manifest's own text, or an error body, saved as a file (Y23 row 1). A `file` candidate keeps the frozen meaning. | A4-Q23 |
| DR18 | §2 SSRF row: the only listed residual is "names that resolve to private addresses" | Two more, measured: a redirect from a public host, and addresses listed in a manifest, reach internal hosts through yt-dlp (4.1, PA4-5). | A4-Q10 |
| DR19 | §7 acceptance, A4 row: "HTML is never saved" | Holds for what the extension collects and for the probe's own answer. Not for a server that answers a video at the probe and HTML at download (section 10, not new), and an HTML page with a `<video>` yields that video (PA4-5). | A4-Q10 |

## 1. Scope

**In**
- Collecting `candidates` in the extension with non-blocking `webRequest`, and sending them with a `button` hand-off.
- `src/main/fallback.ts`: host rule (Q9), ranking, trying candidates, aggregating `protected`.
- `no_video`; the page-reason fallback (`private`, `removed`, `unavailable in region`).
- Relaxing A3-Q7's `candidates: []` check at the route.

**Out**
- Cookies, probe passes 2 and 3, stored logins (A5, A6). A4 sends no cookie anywhere.
- Reading a manifest, a key or a licence. `fallback.ts` never parses media (N38, decision 003).
- `menu` hand-offs: they keep `candidates: []` and A3's behaviour.
- The pasted-link probe: unchanged. `RULES` in `ytdlp/parse.ts`: unchanged.
- Audio-only candidates. Any change to `jobs.json`, `settings.json`, `pairing.json`, `ipc.ts`, the renderer, `store.ts` (A2), the content script, `RunExtras` or the engines.
- The `storage`, `tabs`, `webNavigation`, `alarms`, `webRequestBlocking` and `declarativeNetRequest` permissions. `tabs.get` is not called.
- A filtering proxy for the tools (named as the full fix in A4-Q10; a component of its own).

## 2. Staging and files

| Stage | Content | Rests on | App behaviour after it |
|---|---|---|---|
| A4a | Protocol constants, `fallback.ts`, slot, route, `probe.ts`, `index.ts`, route docs | PA4-1, PA4-5, PA4-6, PA4-7 | The server accepts candidates; no browser sends any. A `button` hand-off on a non-yt-dlp page answers `no_video`. |
| A4b | Collector, store, selection, manifest, user docs | PA4-2, PA4-3, PA4-4; A3c merged | The feature is complete. |

**A4a files**

| File | Change |
|---|---|
| `src/shared/protocol.ts` | `CONTENT_TYPE_MAX` 255; `CANDIDATE_KINDS`; `NO_VIDEO_MESSAGE`; `isContentType(v)`: a string matching `^[\x20-\x7E]{1,255}$`. The `Candidate` and `Handoff` types do not change. |
| `src/main/fallback.ts` (new) | `hostAllowed`, `rankCandidates`, `createResolver`, `NoVideo`. No Electron import; clock, timers and probe injected. Imports `node:net`. |
| `src/main/handoff.ts` | Dependency `resolve` replaces `probe` (DR3); the slot stores the resolved url and referer; `NoVideo` gives `no_video`. |
| `src/main/server/handoffRoutes.ts` | Candidate checks (Y27). |
| `src/main/probe.ts` | Exports `STOPPED_EARLY`, `TIMED_OUT`, `NOT_INSTALLED` and `toolFailure(e: unknown): 'not_installed' \| 'timed_out' \| 'stopped_early' \| null` (a `ProbeError` whose `reason` is one of the three constants; anything else `null`). `ProbeOptions.acceptFinalUrl` (Y19). No other behaviour changes. |
| `src/main/index.ts` | Composes `createResolver` into the slot. The pasted-link `probe` handler is not touched. |
| Tests | `tests/fallback.test.ts` (new); `tests/handoff.test.ts`, `tests/server/handoffRoutes.test.ts`, `tests/server/protocol.test.ts`, `tests/probe.test.ts`, `tests/ytdlp/parse.test.ts`, `tests/ipcHandoff.test.ts`. |
| Docs | Section 11, part A. |

**A4b files** (names of A3c files are from A3's frozen 5.1)

| File | Change |
|---|---|
| `extension/manifest.json` | `permissions` gains `webRequest`. |
| `extension/src/lib/candidateModel.ts` (new) | Pure: classify, exclude, record changes, select, order, age rules. |
| `extension/src/lib/candidateStore.ts` (new) | IndexedDB database `fetchly-candidates`. Does not import or change `store.ts`. |
| `extension/src/lib/candidates.ts` (new) | Listener wiring over narrow interfaces: `webRequest`, `tabs.onUpdated`, `tabs.onRemoved`, `runtime.onStartup`, `runtime.onInstalled`. |
| `extension/src/lib/handoff.ts`, `handoffInput.ts` (A3c) | The button path asks for the tab's selection with `sender.frameId` and `sender.documentId`; `build` takes `candidates`. |
| `extension/src/service-worker.ts` | Registers the listeners at the top level, in the first turn. |
| Tests | `tests/extension/{candidateModel,candidateStore,candidates}.test.ts` (new); `tests/extension/{manifest,handoff,handoffInput,build,strings}.test.ts`, `tests/fakes/fake-chrome.ts`, `tests/extension/fakeIdb.ts`. |
| Docs | Section 11, part B. |

Unchanged: `ipc.ts` (the M2 hunk), `jobs/validate.ts`, `Queue.add`, the renderer, `extras.ts`, `ytdlp/args.ts`, `ytdlp/parse.ts`, the engines, `content.ts`, `contentModel.ts`, `lib/strings.ts`, `lib/{client,store,messages}.ts`.

## 3. Stage A4b design: what the extension collects

### 3.1 What is a candidate

Listeners, all non-blocking, filter `{ urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'other', 'main_frame', 'sub_frame'] }`:
- `onSendHeaders` with `['requestHeaders', 'extraHeaders']`: reads `Referer`; handles `main_frame` and `sub_frame` (Y15).
- `onHeadersReceived` with `['responseHeaders']`: reads `Content-Type`, `Content-Length`, `Content-Range`.
- `onCompleted` and `onErrorOccurred`: forget the request's Referer.

`main_frame` and `sub_frame` requests are navigation signals only; they are never candidates.

| # | Rule |
|---|---|
| Y1 | **Considered requests** (types `media`, `xmlhttprequest`, `other`). Method `GET`; `tabId >= 0`; status `200` or `206`; `documentLifecycle` absent or `active`; `details.documentId` a string of 1 to 64 characters. Everything else is ignored (Y6). PA4-2: `fetch` and XHR both arrive as `xmlhttprequest`; a dedicated Worker's requests are attributed to the tab; the page's own service worker's arrive with `tabId -1` and are ignored. PA4-3: Chrome marked the last request of a left document `cached`, which Y1 ignores. |
| Y2 | **`hls`.** Content type (lower case, parameters cut) is `application/vnd.apple.mpegurl`, `application/x-mpegurl`, `audio/mpegurl` or `audio/x-mpegurl`; or the URL path ends in `.m3u8`. Any of the three types (PA4-2: native HLS playback requests its manifest as `media`). |
| Y3 | **`dash`.** Content type `application/dash+xml`, or the path ends in `.mpd`. Any of the three types. |
| Y4 | **`file`.** Request type `media` only (PA4-2: `<video src>` gives `media`, `206`, `Content-Range`). Content type starts with `video/`; or it is absent or `application/octet-stream` and the path ends in `.mp4`, `.m4v`, `.webm`, `.mkv` or `.mov`. |
| Y5 | **Never a candidate (segments and MSE).** Path ending `.ts`, `.m4s`, `.m4f`, `.cmfv`, `.cmfa`, `.aac`, `.vtt`, `.key`; content type `video/mp2t`, `video/iso.segment`, `text/html`, or any `audio/` type not in Y2; any `video/*` answer to an `xmlhttprequest` or `other` request (MSE traffic). Checked before Y2 to Y4. PA4-2: native HLS segments are `media` with `video/mp2t`, so this rule drops them. |
| Y32 | **Native playback of fMP4 segments (not measured).** A `file` candidate is not stored when the record already holds an `hls` or `dash` entry with the same `documentId` and epoch that is inside the age rules (section 8). Files seen before the manifest stay. Cover: T10 case and manual row M11. Cost: a second, unrelated `<video src>` that loads after a manifest player in the same document is not collected; ranking would place it after the manifest anyway. |
| Y6 | **Segment floods.** A request that Y1 or Y5 excludes, and a repeat with a valid hit in the recent set (Y10), cause no store access and no allocation beyond the check. **One exception:** the sweep-due check of Y29 is the first statement of every listener and runs for every event, excluded ones included. It is one comparison; the sweep it may start (at most once per 5 minutes) is the only store access an excluded request can cause. |
| Y7 | **Referer.** For a request whose path Y5 does not exclude, `onSendHeaders` keeps `{ referer: reduceReferer(value) or null }` in a module map by `requestId`: at most 200 entries, oldest dropped first, removed at `onCompleted` or `onErrorOccurred`. PA4-2: one `requestId` covers every redirect hop, so the map holds the last hop's value. `onHeadersReceived` reads it. Found: `refererSeen: true` and that value (`null` when the browser sent no Referer). Not found (the worker restarted in between, or the map overflowed): `refererSeen: false`, `referer: null`. Only the reduced value is ever held (D7). The map holds an entry for every such request of every tab, so in a busy browser the cap can drop a manifest's entry before its answer arrives (cost in A4-Q18). |
| Y8 | **`contentType`, `size`.** `contentType` is the header value, trimmed, when `isContentType`; else `null`. `size`: for `206`, the total after `/` in `Content-Range` when it is digits; for `200`, `Content-Length` when it is digits; not a safe integer, or absent: `null` (DR5). |
| Y9 | **URL.** `details.url` of the hop that answered `200` or `206`, kept whole, when it matches `^[\x21-\x7E]+$`, has at most `CAND_URL_MAX` 4096 units, is http(s) and has no userinfo. Otherwise no candidate. (The wire still allows 8192; the lower cap bounds storage and the body, Y11 and Y12.) |
| Y10 | **Repeats.** Per tab, by the exact URL string; `stored` is the tab's entry with that URL. **(a)** `stored` has the same `documentId` and epoch and is inside the age rules (section 8): nothing is written, except that `referer` is filled once when `stored.refererSeen` is `false` and the repeat's is `true`. **(b)** `stored` has another `documentId`, or an older epoch, or is outside the age rules: it is **refreshed**: `documentId`, `frameId`, `epoch` (the record's current one), `firstSeen` (now), referer fields, `contentType`, `size`. The refresh across epochs is deliberate (it makes "back to an earlier video" work, and it renews a live playlist's entry after 30 minutes); its cost is residual R1 in 3.3. **Recent set** (module memory, a cache only): at most 500 keys (`tabId`, `documentId`, URL), each with the stored entry's `firstSeen`, oldest dropped first. A key is added only after a transaction for it completed and left that entry stored with that `documentId`, the record's current epoch and `refererSeen: true`. A hit is **valid** only while the kept `firstSeen` is inside the age rules; an invalid hit is removed and the request goes to the store. The whole set is emptied: at every Y15 event, `tabs.onRemoved`, `runtime.onStartup` and `runtime.onInstalled` (any tab, before the store call); when a sweep starts; and when any transaction completes having done anything other than append a new entry or fill a Referer (a Y10 refresh, a Y31 replacement, a Y11 eviction, the 51st-tab drop, a wrong-shape delete, a sweep that removed something). **Property (T12):** for events delivered one after another, each after the previous one's transaction completed, the store's content is the same with the set and with the set emptied before every event. |
| Y31 | **Same path, other query (rotating signed URLs).** A new `hls` or `dash` URL whose origin and path equal a stored entry of the same kind, `documentId` and epoch replaces that entry's URL, referer fields, `contentType` and `size`; `firstSeen` and the position stay while that stored entry is inside the age rules (section 8); when it is outside them, `firstSeen` is also set to now, as in a Y10 (b) refresh. So a playlist whose address changes at each refresh keeps one entry with the newest address. Cost (A4-Q19): a master and its variant, or two videos, that share a path and differ only by query fold into one entry holding the newest address. |
| Y11 | **Caps.** At most `TAB_ENTRIES_MAX` 40 entries per tab and `TABS_MAX` 50 tabs. A full tab: the oldest entry with `epoch < record.epoch` is dropped; if none, the oldest frame-0 entry with `firstSeen < navAt` and another `documentId` than the incoming request's; if none, the **new** entry is dropped, so a flood cannot push out the first manifest. A 51st tab drops the record with the smallest `writtenAt` (wrong-shape records go first and count as the drop: Y13 step 5). **Bound:** an entry is at most about 6 500 units (4096 + 2048 + 255 + ids), a record about 260 000 units, the database about 13 million units (about 26 MB as UTF-16) with 50 hostile tabs; an ordinary record is under 10 KB. |
| Y12 | **What is sent.** At most `CANDIDATES_MAX` 20: the first 20 of the selection order (Y16). **Body size:** 20 × (4096 × 2 + 2048 + 255 × 2 + about 100) is about 217 000 bytes with every `"` and `\` escaped, plus the hand-off's own fields (8192 × 2 + 512 × 3 + 512 × 2 + about 120), about 236 000 bytes in all, under the 524 288 limit. If `call` still answers `too_large_local` (nothing was sent) and the list is not empty, the hand-off is sent once with `candidates: []`. |

### 3.2 Where the list lives

| # | Rule |
|---|---|
| Y13 | **Store.** IndexedDB database `fetchly-candidates`, one object store, key `tabId`. Value, exactly: `{ v: 1, epoch, epochAt, pageKey, navAt, writtenAt, deadDocs, entries }`. `epoch`: integer from 0. `epochAt`, `navAt`, `writtenAt`: `Date.now()` values (`navAt` is 0 until a navigation). `pageKey`: `string` or `null` (Y15). `deadDocs`: at most 32 document ids, oldest dropped first. An entry is exactly `{ url, kind, referer, refererSeen, contentType, size, frameId, documentId, epoch, firstSeen }`. **A new record** (made only by a candidate) is `{ v: 1, epoch: 0, epochAt: now, pageKey: null, navAt: 0, writtenAt: now, deadDocs: [], entries: [entry] }`. **Transaction sequence, every change:** 1. everything the change needs is a plain value before the transaction opens (`now`, the event's fields, the Referer map's answer); 2. one `readwrite` transaction; 3. `get(tabId)`; 4. in that request's `onsuccess`, synchronously: the shape check (a wrong shape is treated as "no record" and the record is deleted), the pure `candidateModel` function, then `put`, `delete` or nothing, issued in that same callback; 5. a new record when `count()` answers 50: `getAllKeys()` and `getAll()` (same key order; a value does not hold its key), then the deletes and the `put`: every wrong-shape record among them is deleted and that counts as the drop; only when there is none, the record with the smallest `writtenAt` (ties: the smallest `tabId`) is deleted; each issued from a request handler of the same transaction; 6. the caller awaits only the transaction's own `complete`, `abort` or `error`, under the 3000 ms deadline. **No `await`, promise callback, `chrome.*` call or timer sits between step 2 and the last request**, so the transaction cannot commit early. **Order:** changes reach the store in the order their listeners ran. The store keeps one shared open promise for the database; each listener hands its change to the store synchronously, and the store creates the transactions in that hand-over order, waiting for nothing but that open promise. IndexedDB starts `readwrite` transactions on one object store in creation order (the specification's rule; not measured: 9.2). PA4-4 measured this get-then-put shape in both browsers (50 overlapping: 13 ms; data survives a worker stop; a `webRequest` event wakes a stopped worker). **A click read** is one `readonly` transaction with one `get`; it deletes nothing (a wrong shape gives `[]` and is left to the next write or sweep). The 3000 ms deadline pattern of A2's store is copied, not shared. A failed write drops that change and nothing else; a failed read at a click gives `candidates: []`. The hand-off is never blocked by this store. A record whose stored shape is wrong is deleted, never repaired. |
| Y14 | **Cleanup events.** `tabs.onRemoved`: that tab's record is deleted (PA4-3: fires with host access only). `runtime.onStartup` and `runtime.onInstalled`: the whole database is cleared. Each empties the recent set first. Neither is relied on: PA4-4 could not measure `onStartup`. What holds without them is Y28 and Y29. |
| Y29 | **Age sweep.** A sweep is **due** when none has started since the worker started, when `now - lastSweep >= SWEEP_MS` (300 000 ms), or when `now < lastSweep` (the clock stepped back). The check runs at module start and as the first statement of every listener (every `webRequest` event of every filtered type, excluded requests included; `tabs.onUpdated`; `tabs.onRemoved`). When due: `lastSweep = now` at once (so a burst starts one sweep), the recent set is emptied, and one `readwrite` transaction walks all records with a cursor (at most 50), drops entries outside the age rules (section 8), and deletes a record that has no entry left or a wrong shape. A failed sweep changes nothing and is not retried before the next due time. Every click read applies the same age rules as a filter. **Guarantee:** while the browser runs with the extension enabled and any tab makes a request of the filtered types (segments count), an entry is deleted within 35 minutes of its `firstSeen`. Only a request sets `firstSeen` again (a Y10 (b) refresh, a Y31 replacement of an aged entry), so a stored address is deleted within 35 minutes of the tab's last request for it, and an address the tab keeps requesting stays stored. A record, with its `pageKey`, is deleted with its last entry. With no such event, or with the browser closed, entries stay on disk until the next one. |
| Y30 | (removed in r3) A new record's `pageKey` is `null` (Y13); `tabs.get` is not used. Cost in A4-Q7. |

**What a worker stop loses.** The Referer map (Y7; the entry then has `refererSeen: false`), the recent set (Y10; the next repeat of each URL costs one transaction, and behaviour is the same), and `lastSweep` (a sweep runs at the next start). The lists are in the database. A3's throttles still reset as A3 says.

### 3.3 Per-tab and per-document scoping

| # | Rule |
|---|---|
| Y28 | **Document tag.** Every entry holds `details.documentId`. PA4-2: at a content-script message, `sender.documentId` equals the `documentId` of that document's requests. PA4-3: a navigated top frame and an iframe after a `src` switch carry a new id, and the old document's late requests still carry the old one. A candidate whose `documentId` is in `deadDocs` is not stored. |
| Y15 | **Navigation signals.** None creates a record: with no record for the tab, nothing is read beyond the lookup and nothing is written. Each is one transaction as in Y13. **(a)** `main_frame` at `onSendHeaders`, any method, `documentLifecycle` absent or `active`: `navAt = now`; every entry with `frameId !== 0` is deleted and its `documentId` added to `deadDocs`. Frame-0 entries stay (a `204` or an attachment answer does not navigate) and Y16 filters them by document. **(b)** `sub_frame` at `onSendHeaders`, any method: the entries of that `frameId` are deleted and their `documentId`s added to `deadDocs` (PA4-3: the frame keeps its `frameId`). **(c)** `tabs.onUpdated` with `changeInfo.url` (PA4-3: delivered for navigation, `pushState`, `replaceState` and hash changes, with host access only): `key` is origin + path + query of the new URL when it is http(s) and at most 4096 units, else `null`. When `record.pageKey`, or `key`, is `null`, or they differ: `epoch += 1`, `epochAt = now`, `pageKey = key`, and **frame-0** entries first seen less than `NAV_SLACK_MS` (3000 ms) before `epochAt` move to the new epoch. Entries of other frames never move. Equal keys (a hash-only change): nothing. **When (a) does not run before (c):** Chrome's back/forward-cache restore (PA4-3: no `main_frame` request) and, by (a)'s own lifecycle filter, the activation of a prerendered page (not measured). The left page's sub-frame entries are then not deleted and its documents are not dead; they stay in the older epoch, which Y16 never selects. What is left open is residual R2. |
| Y16 | **Selection at a click** (pure, `candidateModel.select(record, { frameId, documentId, tabUrl }, now)`): 1. drop entries outside the age rules; 2. keep entries with `epoch === record.epoch` (none: `[]`); 3. a click in a sub-frame keeps entries whose `documentId` equals the sender's (none: `[]`); a click in the top frame keeps frame-0 entries whose `documentId` equals the sender's, then all entries with `frameId !== 0`; 4. each group ordered by `firstSeen`, oldest first, ties by insertion; 5. the first 20, mapped to the five wire fields with `referer = refererSeen ? referer : reduceReferer(tabUrl)` (which may be `null`). A sender without a valid `documentId`: `[]`. |

| Case | Behaviour |
|---|---|
| Candidate seen in a sub-frame, click in the top frame | Sent, after frame 0's own. |
| Click in a sub-frame (A3 sends the tab URL) | That frame document's candidates only; none gives `[]` and the page probe decides. |
| Tab navigated between the request and the click | Frame-0 entries of the old document do not match `sender.documentId`; its sub-frame entries were deleted by Y15 (a). |
| Old document still fetching after an ordinary navigation started (PA4-3) | Frame 0: stored, not selected (other `documentId`). Sub-frame: refused through `deadDocs` when that document had an entry (else R3). |
| iframe player switches episode by `src` | Y15 (b): the old episode's entries go; its late requests are refused. Manual row M9. |
| Single-page site, next video | Y15 (c): a new epoch. Before anything is requested after the address change, the list is `[]`. A request made after the change is stored in the new epoch **whichever player made it** (R1). |
| Single-page site, back to an earlier video | The repeat refreshes the stored entry into the current epoch (Y10 (b)). |
| Back/forward-cache restore (PA4-3: Chrome sends no `main_frame` request, only `tabs.onUpdated`; Edge sent one) | Chrome: only (c) runs. The restored page's own entries are in an older epoch: `[]` until its player requests again (then Y10 refreshes). The left page's frame-0 entries never match the sender's document, and its sub-frame entries stay in the older epoch. Requests the left page's sub-frames still make after the address event are stored in the new epoch (R2). Edge: an ordinary navigation. |
| Prerender (not measured) | Requests with `documentLifecycle: 'prerender'` are neither collected nor treated as navigation. After activation the list holds only what the page requested since; the left page is in the same position as in the Chrome restore row (R2). Manual row M5. |
| Tab navigated between the click and the accept | The candidates were read at the click, for the document that was clicked; A3-Q19 covers the toast. |
| `tabId -1` (the page's own service worker; PA4-2) | Ignored. A player that fetches only that way yields no candidate. README says so. |
| Tab id reused after a browser restart, `onStartup` not delivered | Frame-0 entries of the old session never match a new document's id. Its sub-frame entries are deleted by the new tab's first `main_frame` request, or put in an older epoch by its first address event, **when the worker sees one of them**. If it sees neither: R8. Entries age out by Y29. |

**Named residuals (TODO.md)**
- **R1 (previous video on a single-page site).** After an address change, a player of the previous video that is still requesting (a live playlist refresh, a dynamic MPD, a late teardown, a mini-player) puts its manifest in the new epoch, by a refresh (Y10 (b)) or as a new entry. It can be offered first, with the new page's title (Y26). No request field tells the two players apart: the document is the same.
- **R2 (no `main_frame` request).** After a Chrome back/forward-cache restore or a prerender activation, sub-frame documents of the page that was left are not marked dead. A request one of them still makes after the address event is stored in the new epoch, and a top-frame click on the shown page offers it after frame 0's own. PA4-3 saw such late requests only for a few fetches around `pagehide`.
- **R3.** A sub-frame document that had stored no candidate before its frame, or the tab, navigated can store one in its last moments; a top-frame click on the new page then offers it after frame 0's own.
- **R4.** An iframe nested inside a navigated iframe keeps its entries until the tab navigates.
- **R5.** A back/forward-cache restore of a page whose player sits in an iframe: if the restored frame keeps its `documentId` (not measured) and that id is in `deadDocs`, the frame yields no candidate until the page is reloaded. Manual row M6.
- **R6.** A `main_frame` or `sub_frame` request whose answer does not navigate (`204`, an attachment download) deletes the live page's sub-frame entries **and marks their documents dead**: a live iframe player then yields no candidate until the page is reloaded.
- **R7 (address changes while playing, A4-Q7).** A page that rewrites its query with `replaceState` while playing starts a new epoch each time; frame-0 candidates older than 3 s, and every sub-frame candidate, are not offered, and the button answers `no_video` until the player requests again. Because a new record has no `pageKey`, the **first** address event after a tab's first candidate does this even when only the hash changed.
- **R8.** A reused tab id whose first `main_frame` request and first address event the worker did not see (it started later during browser launch): sub-frame entries of the previous session that are under 30 minutes old can be offered by a top-frame click. Manual row M13.
- **R9.** Feed pages and preroll ads: the selection is per document, oldest first, so the first video or an ad manifest can be offered before the clicked one (A4-Q21, manual row M12).

### 3.4 Building the hand-off (replaces A3 X12's `candidates: []` for `button` only)

- `button`: `candidates = select(...)` with the sender's `frameId`, `documentId` and `tab.url`. `menu`: `[]`, unchanged.
- **What A4 needs from A3c:** the worker's `fetchly:handoff` handler has the `sender` object at the point where the `Handoff` is built (A3 5.2 gives it `sender`). Nothing else. If A3c's code does not pass `sender` that far, T9 reports it before any spec is written.
- The extension applies no host rule and no ranking: main is the one authority for both.
- Collection runs whether or not the browser is paired; nothing leaves the browser before a trusted click (A4-Q14).

## 4. Stage A4a design: what the app does with them

### 4.1 Host rule (Q9)

`hostAllowed(raw: string): string | null` returns the parser's `href`, or `null`.

| # | Rule |
|---|---|
| Y17 | **Rejected.** Unparsable; not http(s); userinfo. Then on `new URL(raw).hostname` (PA4-1, Node 24.14.1 and Electron 45.4.1 identical: decimal, hex, octal, short, percent-encoded and full-width IPv4 forms all become dotted decimal; IPv4 loses a trailing dot; IPv6 keeps its brackets; a mapped address is serialised as hex groups, `[::ffff:7f00:1]`; names are lower-cased and keep trailing dots). **Bracketed host:** brackets removed; `net.isIP` must give 6; rejected when the IPv4 list or the IPv6 list matches it as `ipv6`. **`net.isIP` gives 4:** rejected when the IPv4 list matches. **Name:** all trailing dots removed; rejected when empty, when any label is empty, when it is `localhost` or ends in `.localhost`, `.local`, `.internal` or `.home.arpa`, or when it has no dot. |
| Y17a | **IPv4 list** (`net.BlockList`, family `ipv4`): `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4`. PA4-1: these rules also match the IPv4-mapped forms; they do not match IPv4-compatible or NAT64 forms. |
| Y17b | **IPv6 list** (a second `BlockList`, checked only with IPv6 addresses): `::/96` (unspecified, loopback and IPv4-compatible), `64:ff9b::/96` (NAT64), `2002::/16` (6to4), `fe80::/10`, `fc00::/7`, `fec0::/10`, `ff00::/8`. **Trap (PA4-1):** `::ffff:0:0/96` is never added to any list, because it makes every IPv4 address match. The two lists are separate objects so an IPv4 address is never checked against an IPv6 subnet. The behaviour of these IPv6 subnets was not probed; T1 pins each one on both sides in CI (Node 22 and 24). |
| Y18 | **One string downstream.** The URL probed, shown and stored is the returned `href`, never the raw text. PA4-1: `a.example\@127.0.0.1` parses to host `a.example` with `href` `http://a.example/@127.0.0.1/`. PA4-7: for 10 `href` forms yt-dlp 2026.10.26 and aria2c 1.37.0 connected to exactly the host the parser reports, 20 of 20. Other forms are not measured; the rule is the same string for all three readers. |
| Y19 | **Redirects, file path.** For a candidate, `probeFile` gets `acceptFinalUrl: (u) => hostAllowed(u) !== null`, called with `res.url \|\| url` (the same expression the code already uses for the file name; an injected fetch gives `''`). `false` gives `ProbeError('could not reach the server')`, so no job is made. PA4-6: `res.url` is the final URL after 0, 1 and 3 hops, and **the redirect target has already received the request**. This check prevents a job, not a request. |

**What the rule does and does not stop (measured; the owner signs this, A4-Q10).**
- It stops a candidate whose own address is a rejected host: no request is made for it.
- It does **not** stop yt-dlp, which runs first on every candidate. PA4-5: yt-dlp followed a `302` to `127.0.0.1` and the target got the requests; given a master playlist it requested the variant listed on another loopback port during the probe. So a page can make the user's PC send `GET` requests, with yt-dlp's headers and the hand-off's Referer and User-Agent, to any host, port and path it names, on loopback and on the local network, through a redirect from a public host or through a manifest it serves. Several requests per candidate, up to 3 candidates per click (DR18).
- A public name can resolve to a private address (frozen §2). Transition prefixes not in Y17b are not decoded.
- At download time the tools repeat this for a job the user added (aria2's redirect handling was not measured).
- **Not verified here:** current Chrome is believed to ask the user before a public page reaches the local network. Whether or not it does, the tools' requests are made outside the browser, so no browser check applies to them.
- **What limits it:** a paired extension; a real (`isTrusted`) click on the Fetchly button on that page; one hand-off per tab per 3 s (X12); one slot.
- **What comes back to the page:** the outcome, through the toast (A3 X16 treats it as page-readable), and how long it took. That is one coarse answer per click about an address the user's PC can reach: `opened` means "that address served something yt-dlp or the file probe accepts". No response body, status or header leaves the app.
- **What reaches the window:** the resolved candidate URL, in `HandoffOffer.url` through `handoffTake` (DR14, A4-Q20).

**Where it runs.** Only in `fallback.ts`, before ranking. Not at the route: a candidate on a private host is dropped, not a `400` (a user on a LAN video page must still get the page probe). The hand-off `url` itself has no host rule, as in A3.

### 4.2 Ranking

| # | Rule |
|---|---|
| Y21 | `rankCandidates(list)`: 1. drop those `hostAllowed` rejects; 2. de-duplicate by `href`, first kept; 3. stable sort: `hls` and `dash` (equal) before `file`; among `file`, larger `size` first, `null` last; all ties keep wire order; 4. the first `CANDIDATES_TRIED_MAX` (3) are the **considered** set (DR11). |

Why: a manifest is the whole video with every quality, while a page that also loads `.mp4` files usually loads ads or previews; among files the largest is the likeliest main video; wire order puts an HLS master before its variant playlists.

### 4.3 Resolver, time budget and aggregation

```ts
createResolver(deps: {
  probe(url: string, headers: ProbeHeaders, signal: AbortSignal, acceptFinalUrl?: (u: string) => boolean): Promise<ProbeResult>;
  now(): number;                                   // monotonic
  setTimer(fn: () => void, ms: number): unknown; clearTimer(h: unknown): void;
}): (h: ValidHandoff, signal: AbortSignal) => Promise<{ url: string; referer: string | null; probe: ProbeResult }>;
class NoVideo extends Error {}
```

| # | Rule |
|---|---|
| Y20 | **Budget (`button` only).** `t0 = now()` at the call. Every timer below is the resolver's own; `deps.probe` runs under `tools.shared` in `index.ts`, so waiting behind `tools.exclusive` counts against the budget. **Overall:** one timer at `BUDGET_MS` 100 000. Fired **during the page step:** the resolver aborts the step and rejects at once with `ProbeError(TIMED_OUT)` (DR15). Fired **during a candidate:** that candidate is timed out and every later one is not reached; the running probe is aborted and Y23 rows 3 to 6 are applied at once. **Page step:** as in A3 (30 s yt-dlp, 5 s kill grace, 20 s file request). **Candidates:** one at a time, in rank order. Before each: `avail = BUDGET_MS - (now() - t0)`. `avail < 5 000`: this and all later candidates are **not reached**. Else its limit is `min(20 000, avail)` ms; it gets a timer of its own only when `avail > 20 000`, otherwise the overall timer is its limit, so no two timers share an instant. A candidate is **timed out** exactly when its limit passes before its probe settles; the resolver then aborts it and moves on at once. A result or error delivered after that is ignored, whatever it is. The resolver never waits for an aborted probe: an aborted yt-dlp ends in the background within the 5 s kill grace, so two tool processes can overlap for that long. `resolve` always settles at or before 100 000 ms. |
| Y22 | **Which hand-offs.** `menu`: the page result is final, exactly A3's X3; no budget timer, candidates never read. `button`: the table below, also with `candidates: []` (it then ends in rows 4 to 6). |
| Y23 | **Outcome, first match wins.** |

| Order | Condition | Result |
|---|---|---|
| 0a | Page probe usable (frozen §5 definition, unchanged) | resolved with the page url, `h.referer`, the probe (A3) |
| 0b | Page reason `protected` or `login required` | thrown unchanged; candidates not tried |
| 0c | Page error with `toolFailure(e) !== null` (`NOT_INSTALLED`, `TIMED_OUT`, `STOPPED_EARLY`), or a throw that is not a `ProbeError` | thrown unchanged; candidates not tried |
| 1 | A considered candidate gives a **usable** result: `media` with any `heights`, `[]` included (PA4-5: a bare media playlist lists no height), for any candidate kind; or `file` for a candidate of kind `file`. **Not usable:** a `playlist` (DR16); a `file` result for an `hls` or `dash` candidate (DR17). A result that is not usable is an ordinary failure. | resolved with that candidate (Y24, Y26); later ones not tried |
| 2 | A candidate that was not timed out fails with `toolFailure(e) === 'not_installed'`, the outer signal not aborted | `ProbeError(NOT_INSTALLED)`; the loop stops |
| 3 | The considered set is not empty and every member failed with reason `protected` | `ProbeError('protected')` |
| 4 | The page reason is `private`, `removed` or `unavailable in region` | `ProbeError` with the page reason |
| 5 | A considered candidate timed out or was not reached | `ProbeError(TIMED_OUT)` (DR4) |
| 5a | A considered candidate that was not timed out failed with `toolFailure(e) === 'stopped_early'` | `ProbeError(STOPPED_EARLY)` (DR4) |
| 6 | Otherwise | `NoVideo` |

- **`STOPPED_EARLY` from a candidate does not stop the loop.** `probeUrl` gives it for any non-zero exit without an `ERROR:` line, so page-fed input that crashes yt-dlp must not hide a usable later candidate. It is remembered and decides the text only when nothing was usable (row 5a). A page can so turn its own `no_video` into the fixed "yt-dlp stopped…" text; never into a download.
- **A candidate throw that is not a `ProbeError`** is an ordinary failure: the loop goes on and the throw has no effect on rows 2 to 6. (For the page step it is row 0c, as in A3.)
- **DRM (N38).** A candidate is `protected` only when its probe threw `ProbeError` with reason `protected`, which is `RULES` in `ytdlp/parse.ts`. `fallback.ts` holds no DRM test of its own. Some DRM plus some other failure is not `protected` (frozen: "every candidate"); it falls to rows 4 to 6 (A4-Q11).
- **A candidate's `login required`, `private`, `removed`, region, or any other reason** is an ordinary failure. It never becomes `login_required`: the frozen "blocked" rows are about the page's probe passes, and candidates have none.
- **Page-chosen classification (PA4-5).** yt-dlp writes the candidate URL's file stem, decoded, into its error line, and the whole URL for an unsupported page. `RULES` reads that line. So a page can name a failing candidate so that it is classified `protected` (`drm-video`) or `login required` (`…cookies…`, `log in`). **Rule:** `login required` from a candidate has no effect (above). `protected` from a candidate counts, as N38 requires, so a page can turn its own `no_video` into `protected` by naming every considered candidate that way. The effect is a refusal text about the page's own content, never a download. An honest site whose failing URLs contain the word `drm` gets the same wrong text. Recorded as a residual (A4-Q11 holds the alternative). The page's own address has had the same effect on the page probe since A3; A4 does not change it.
- A candidate's own reason (`server answered 404`, a tool line) is never put in a message. Rows 2, 5 and 5a use the three fixed app texts.
- The outer `signal` (quit) aborts the running step; the slot ignores the late result, as in A3.

### 4.4 When a candidate is used

| # | Rule |
|---|---|
| Y24 | **Headers.** Probe and job use `referer = candidate.referer` (`null`: no Referer is sent) and `userAgent = h.userAgent`. Main adds no fallback of its own (DR13). |
| Y26 | **Result.** `url` is the candidate's `href`. A `media` probe gets `title = h.pageTitle` when it is not `null` (PA4-5: a bare manifest's own title is its file stem; a live playlist's is `live <date> <time>`). A `file` probe is kept as `probeFile` gave it (DR10). |
| Y25 | **Slot.** `accept` calls `deps.resolve(h, signal)`. At `ready` the slot stores the resolved `url` and `referer`; `offer = { handoffId, url, probe }` and `peek(id)` return those. `NoVideo` ends the slot as `no_video` with `NO_VIDEO_MESSAGE`. Every other mapping is A3's X3 and X19, unchanged. |

- **Renderer and `add`.** No source change. The dialog gets the offer; `add` reads `peek`, so the job's `url`, `referer`, `userAgent` and probe are the candidate's. The window sees the resolved URL (DR14) and never a referer or a User-Agent.
- **Job.** `oneShotLogin: false`. A `media` job runs through yt-dlp, a `file` job through aria2, each with the two headers by A3's `headersFor`.
- **Kinds measured (PA4-5).** A direct `.mp4` comes back from yt-dlp as `generic` with `direct: true`, so `probeUrl` hands it to `probeFile` (2.6 s plus 10 ms). Manifests take 1.6 to 3.1 s. A live playlist is a usable `media` result; `ProbeResult` has no live flag, so the job records until the stream ends or the user stops it, as a pasted live link does today.
- **Pasted link.** `handlers.probe` in `index.ts` still calls `probeUrl` directly; `fallback.ts` is reachable only from the slot.

### 4.5 Messages and toast

| Outcome | `message` | Toast (A3 X16, unchanged) |
|---|---|---|
| `no_video` | exactly `no downloadable video found on this page` | `noVideo`; the message is not shown |
| `protected` | `''` | `protectedLink` |
| `probe_failed`, page reason | `private`, `removed` or `unavailable in region`, through X19 unchanged | `probeFailed` and the message below it |
| `probe_failed`, rows 2, 5, 5a and the overall timer in the page step | the fixed probe text (`NOT_INSTALLED`, `TIMED_OUT`, `STOPPED_EARLY`), through X19 unchanged | the same |

### 4.6 The route

| # | Rule |
|---|---|
| Y27 | `candidates` must be an array. `menu`: length 0. `button`: length 0 to 20. Each element is a plain object with exactly the keys `url`, `kind`, `referer`, `contentType`, `size`. The accepted list is passed to the slot with each `referer` reduced. |

| Field | Accepted | `400 bad_request` |
|---|---|---|
| `candidates` | as Y27 | a non-array; 21 elements; `menu` with 1 element; an element that is `null`, an array or a string; a key absent; an extra key |
| `url` | a string of 1 to 8192 units, no `CONTROL`, parses as http(s), no userinfo | 8193 units; empty; `ftp:`; `blob:`; userinfo; a control character; a non-string |
| `kind` | `'file'`, `'hls'`, `'dash'` | anything else |
| `referer` | `null`; or a string of at most 2048 units whose `reduceReferer` is not `null`, stored reduced | 2049 units; a value whose reduction is `null`; a non-string |
| `contentType` | `null`, or `isContentType` | empty; 256 characters; a control or non-ASCII character; a non-string |
| `size` | `null`, or a safe integer `>= 0` | `-1`; `1.5`; `2^53`; a numeric string |

Not a `400`: a host the rule rejects, and a repeated URL (both handled in `fallback.ts`). A body over 512 KiB is `413 too_large` at check-order step 4, before the shape check, as today; only a sender other than the extension can build one from legal fields (non-ASCII URLs). A `button` hand-off's own `referer` stays `null`-only, and `cookies` stays `null`-only (A5 relaxes it).

### 4.7 Engines and A5

- A candidate job needs nothing new from `RunExtras`, `extrasFor`, `headersFor`, `composeExtras` or the queue.
- **r4-adv-1 residual.** A page can have a subdomain of a logged-in site offered as a candidate. A4 sends it no cookie. Once A6 exists, its login match may attach that site's stored login to the yt-dlp run of the candidate job; cookies then go only where the browser would send them (yt-dlp's jar matches per request).

## 5. Boundaries

**A3↔A4**

| Value | A3 side | A4 side |
|---|---|---|
| `Handoff`, `Candidate` wire types | Defined in `protocol.ts`; A3 accepts only `[]` | Unchanged types. Field rules Y27. Array order DR6; `size` DR5; `referer` DR13. |
| `CANDIDATES_MAX` 20 | Declared | The most sent (Y12) and the most accepted (Y27). 21 is a `400`. |
| `OUTCOMES` | 8 values; the extension has a text for each | Unchanged. A4 is the first producer of `no_video`. |
| X3 mapping | `ProbeError` reasons to outcomes | Unchanged, plus `NoVideo` to `no_video`. |
| X19 filter | Applied to every `probe_failed` message | Unchanged. Every text A4 produces is a fixed app text or a `RULES` word and passes it. |
| "Usable result" | Frozen §5: media, a file, or a playlist not from pass 2 | The page step keeps it. A candidate's is narrower (DR16, DR17). |
| `peek(id)` and what the slot stores | `{ url, probe, referer, userAgent }` of the hand-off | The same shape; `url`, `referer` and `probe` are the **resolved** ones. `add` is unchanged. |
| `HandoffOffer.url` | The hand-off url | The resolved url (DR14). The renderer sends it back in `add`, where main ignores it. |
| `ProbeHeaders` | `{ referer, userAgent }` for the page | Per candidate: Y24. |
| Slot's longest `probing` | 55 s (N1) | 100 s for `button` (DR2, DR15). |
| 120 s poll stop | 55 + 10 under 120 | 100 + 10 leaves 10 s. A poll `call` may take up to 18 s (A2), so a result that became `done` after 102 s or more can be missed and the tab shows `stillWorking`; the app's dialog is open by then. Another tab gets `busy` for up to 110 s instead of 65 s (A4-Q1). |
| Sender fields | `id`, `tab.id`, `frameId`, `tab.url` | Also `documentId`, read only, never a refusal (DR12). |
| Extension strings and toast mapping | 45 keys; all 8 outcomes have a text | **A4 adds no extension string** and no app string. |
| X12 (A3c) | `candidates: []` always | `button` sends the selection; `menu` still `[]`. |
| `button` on a non-yt-dlp page | `probe_failed`, "this link is a web page, not a file" | `no_video` (DR7). |
| Job `url` / `referer` / `userAgent` / title | From the hand-off | Y24, Y26. `referer` still satisfies `reduceReferer`; `parseJob` is unchanged. |

**A4↔A5 (and A6)**

| Value | A4 side | A5 / A6 side |
|---|---|---|
| `RunExtras`, `extrasFor`, `headersFor`, `SignInStep` | Not touched | As A3 section 7. |
| `Job.oneShotLogin` on a candidate job | Always `false`: `button` carries no cookies | A5 sets `true` only for `menu` pass 2; the two never meet. |
| `cookies` | `null`-only at the route, as A3 | A5 relaxes its own check. |
| `resolve(h, signal)` return | `{ url, referer, probe }` | A5 **adds** fields (which pass produced the result, for `oneShotLogin`); it keeps these three with the same meaning. |
| `resolve` steps | Owns "page probe, then candidates" | A5 and A6 put passes 2 and 3 inside the page-probe step. A "blocked" last pass throws `login required`, so candidates are not tried (frozen row 3). |
| The 100 s deadline | Counted from the accept; the overall timer also ends the page step | Two page passes can take up to 110 s on their own (2 × (30 + 5 + 20)). A6 must state a page-step bound that fits inside the 100 s and leaves time for candidates, or accept that the overall timer ends the hand-off with "timed out" and no candidate is tried (A4-Q1). |
| `probeFile` redirects | `redirect: 'follow'` plus `acceptFinalUrl` | A5's manual redirect loop for the cookie pass must keep calling `acceptFinalUrl`. Candidates never get a cookie pass. |
| Login match for candidate jobs | None in A4 | A6, at run time, by the job url's host (r4-adv-1 above). |
| Tool failures: `toolFailure(e)` in `probe.ts` | The only way `fallback.ts` recognises `NOT_INSTALLED`, `TIMED_OUT` and `STOPPED_EARLY` (rows 0c, 2, 5a). In A4 it compares `e.reason` with the three exported constants. | Frozen §5 `safeReason` rewrites **every** reason of a pass given a cookie file, and A6's pass 3 runs on `button`. A5 and A6 must keep `toolFailure`'s answer for such a pass, by a typed marker on `ProbeError` that `safeReason` preserves and `toolFailure` reads, changed in that one function. If they do not, row 0c misses a timed-out page pass and candidates run after it; the 100 s bound and every outcome rule still hold. |

## 6. Security and privacy

| Rule | How |
|---|---|
| Nothing logged | No `console.` in `extension/src` (A2's source scan covers the new files). `fallback.ts` has no log call. The server's one log line is unchanged. |
| Candidate URLs in the app | Held in the slot while it lives. The chosen one goes to the window in `HandoffOffer.url` (DR14) and is persisted as the `Job.url` of a job the user added, exactly what a pasted link stores. Never in a result body or a message. |
| Candidate URLs in the browser | In the extension's own IndexedDB (no content script can read it, P10b), bounded by Y11 and removed by Y14 and Y29. They can hold signed query tokens. `incognito` is `not_allowed`. |
| Page address in the browser | `pageKey` (origin, path and query of the tab's address, at most 4096 units) is stored per tab from the first address event after the tab's first candidate, and deleted with the tab's record: when its last entry is removed (Y29), the tab closes or the database is cleared (Y14). |
| Referer | Reduced in the extension before it is held (Y7), again at the route, and `parseJob` requires it. A Referer the browser withheld is not replaced (Y24). When the Referer was not seen, the reduced tab address is sent to the candidate's host (A4-Q18). |
| Page-fed data is hostile | The page controls every candidate field and every answer its servers give. Route: exact keys, caps, no `CONTROL`. `fallback.ts`: `hostAllowed`, `href` only. Child processes: one argv element per value, `--` before the URL, no shell (unchanged `probeArgs`). |
| Requests to internal hosts | **Not prevented** for redirects, manifest contents and DNS: section 4.1 states what was measured (DR18). The host rule stops direct addresses only. |
| What the page learns | The outcome and its timing, once per trusted click (4.1). No candidate reason, status, header or body is in any message (Y23). |
| HTML answers | PA4-5: an HTML page without a video gives "Unsupported URL", then `probeFile` refuses `text/html`; not usable. An HTML page with `<video>` gives a usable `media` result (extractor `html5`): the job is the embedded video, not the page. The extension never collects a `text/html` answer (Y5), but a hostile page chooses what its server answers to the tools (DR19). |
| DRM (decision 003) | No manifest, key or licence is read. A spec scans `src/main/fallback.ts` and the three new extension files for `EXT-X-KEY`, `KEYFORMAT`, `SAMPLE-AES`, `ContentProtection`, `widevine`, `playready`, `fairplay` (any case): none. |
| Permissions | `webRequest` only, non-blocking. No request is changed, delayed or cancelled. |
| `RULES` reads page-chosen text | 4.3: a refusal text can be chosen by the page or caused by an honest URL holding `drm`. Never a download. Not changed here. |

**Owner's line-by-line review:** `src/shared/protocol.ts`, `src/main/server/handoffRoutes.ts`, every file under `extension/src/**` (new and changed) and `extension/manifest.json`. Proposed in addition (A4-Q15): `src/main/fallback.ts`, `src/main/handoff.ts`, `src/main/probe.ts`.

## 7. Strings

None new, in the extension or the app, in English or Arabic.
- `no_video` and `protected` use A3's `noVideo` and `protectedLink` (Arabic already uses تنزيل).
- `probe_failed` messages are existing English app texts, shown as sent (A3-Q9).
- The 45-key count in `tests/extension/strings.test.ts` does not change; T13 asserts that.

## 8. Tolerances (all PROVISIONAL, none 0)

| Rule | Default | Boundary |
|---|---|---|
| Slot `probing`, `button` (A4-Q1) | 100 000 ms from accept, monotonic | settles at or before it |
| One candidate (A4-Q2) | `min(20 000, avail)` ms | 19 999 ms: running; 20 000 ms: timed out |
| Least time worth starting a candidate | `avail >= 5 000` ms | 4 999: not reached; 5 000: started |
| Candidates tried (A4-Q3) | 3 | the 4th is never probed |
| Candidate age: older is "stale" (A4-Q6) | `now - firstSeen < 1 800 000` ms (30 min), wall clock | 1 799 999 kept; 1 800 000 dropped |
| Candidate from the "future" (the clock stepped back) (A4-Q6) | kept while `firstSeen - now <= 300 000` ms (5 min) | 300 000 kept; 300 001 dropped |
| Address-change slack, frame-0 entries (A4-Q7) | 3 000 ms before `epochAt` | 2 999 moves to the new epoch; 3 000 stays |
| Sweep interval (A4-Q6) | 300 000 ms; also due when `now < lastSweep` | 299 999: no sweep; 300 000: sweep; `-1`: sweep |
| Entries per tab / tabs / dead documents / Referer map / recent set | 40 / 50 / 32 / 200 / 500 | one more follows Y11, Y13, Y7, Y10 |
| Stored candidate URL | 4096 units | 4096 kept; 4097 not a candidate |
| `CONTENT_TYPE_MAX` | 255 characters | 255 passes; 256 fails |

The age rules are the only rules here that reject stale or future data; the recent set's validity check, Y10 (b), Y31 and Y32 use the same two values.

## 9. Probes

### 9.1 Measured (2026-11-25, Windows 11 Pro 10.0.26100, one process per case)

Runtimes: Node 24.14.1; Electron 45.4.1 real main process (Node 24.22.3); Chrome 158.0.8127.38 and Edge 158.0.4370.33, headless over CDP, extension loaded with `Extensions.loadUnpacked`, each case its own profile; yt-dlp 2026.10.26; aria2c 1.37.0. **Node 22 was not probed**; CI runs the unit tests on 22 and 24.

| Probe | Result | Rules |
|---|---|---|
| PA4-1 | Node and Electron identical. Numeric IPv4 forms become dotted decimal; `0` is `0.0.0.0`; `foo.0x7f`, `1.2.3.08`, a zone id and an over-range number are parse errors. IPv6 keeps brackets; mapped addresses are hex groups; IPv4-compatible is `[::7f00:1]`. Names: lower-cased, soft hyphen and tab removed, trailing dots kept. The backslash-at form has host `a.example`. `isIP` gives 4 or 6 for every numeric form. `BlockList`: IPv4 rules match mapped forms, not compatible or NAT64 forms; `::ffff:0:0/96` makes every IPv4 address match. | Y17, Y17a, Y17b, Y18 |
| PA4-2 (frozen P6) | Both browsers. `Referer` is in `onSendHeaders` (origin only under the default cross-origin policy); response headers are in `onHeadersReceived`; one `requestId` across redirect hops. `<video src>`: `media`, `206`, `Content-Range`. XHR and `fetch`: `xmlhttprequest`. Dedicated Worker: attributed to the tab. Page's service worker: `tabId -1`. iframe: `sub_frame`, then requests with a non-zero `frameId`. Native HLS: manifest and `.ts` segments are `media` with `206`. A cache hit fires both header events. `documentLifecycle` was `active` on all. `details.documentId` is on every sub-resource request and equals `sender.documentId` (4 of 4). | Y1 to Y9, Y28, Y16 |
| PA4-3 | `tabs.onUpdated` gives `changeInfo.url` for navigation, `pushState`, `replaceState` and hash changes, and `tabs.onRemoved` fires, with host access only. Navigation and reload give a `main_frame` request before `tabs.onUpdated`. Chrome's back/forward restore gives no `main_frame` request (Edge gives one). The old document's interval and `pagehide` fetches arrive after the new `main_frame` request and after `tabs.onUpdated`, with the old `documentId`. An iframe `src` switch keeps the `frameId` and changes the `documentId`. Prerender was not measured. | Y14, Y15, Y28 |
| PA4-4 | 50 overlapping readwrite transactions (get then put) on a second database: 13 ms (Chrome), 12 ms (Edge). Data survives a worker stop. A `webRequest` event wakes a stopped worker. | Y13, Y29 |
| PA4-5 | Times 1.4 to 5.0 s; direct file through `probeFile`; bare manifests usable with the file stem as title; HTML with `<video>` usable (`html5`); live playlist usable; redirect to loopback followed; loopback variant requested; file stem echoed into the error line. | Y20, Y23, Y26, 4.1 |
| PA4-6 | Node and Electron identical: `res.url` is the final URL after 0, 1 and 3 hops; the target received the request first. | Y19 |
| PA4-7 | yt-dlp and aria2c sent exactly the WHATWG host for 10 `href` forms, 20 of 20. | Y18 |

### 9.2 Not measured: cover and fallback

| Item | Cover | What holds if the assumption is wrong |
|---|---|---|
| `runtime.onStartup`; `onInstalled` on disable and enable | T12 (both clear the database); manual rows M13, M14 | Nothing rests on them: Y28 and Y15 stop a wrong frame-0 selection, Y29 removes old entries; R8 is what is left. |
| Prerender and its activation (including "no `main_frame` request at activation") | T10 pins Y1 and Y15 (a) (`prerender` ignored); manual row M5 | If activation does send an `active` `main_frame` request, it is an ordinary navigation and R2 does not apply to it. |
| Tab discard and restore, session restore, `tabs.onReplaced` | Manual row M13 | A record without its tab ages out (Y29); frame-0 entries never match another document. |
| fMP4 segments through native playback | T10 (Y32); manual row M11 | Without Y32 they would fill the list as `file` entries; with it they are not stored. |
| A flood of 500 requests a second | T12: an excluded request makes no store call and no map entry, apart from a due sweep; manual row M11 | Y6 keeps the work to header checks and one comparison. |
| Start order of overlapping `readwrite` transactions | T11 (the fake starts them in creation order; a Y15 (b) delete, then an add) | The IndexedDB specification states creation order. If a browser differed, a navigation's delete could remove the new document's first candidate and mark that document dead: no candidate from it until the page is reloaded (as R6). |
| `tabs.get(tabId).url` | (removed in r3) Not used: Y30 is removed. Needed only for A4-Q7's "read the tab address" alternative: probe **PA4-9** first. | n/a |
| `documentId` of a dedicated Worker's requests equal to its page's | Manual row M7 | Not equal: those players give no candidate from frame 0; the page probe decides. |
| `documentId` after a back/forward-cache restore | Manual row M6 | R5. |
| `onCompleted` or `onErrorOccurred` after every request | T12: the 200 cap | The cap bounds the map. |
| `BlockList` with the IPv6 subnets of Y17b; everything on Node 22 | T1 in CI on Node 22 and 24 | A failing case fails CI before any release. |
| `href` forms beyond PA4-7's ten | T1: the return value is always the `href` | Same string for the rule and the tools. |
| aria2's redirects at download time | Named in 4.1 | Residual. |
| Chrome's own local-network permission prompt | Named in 4.1 as not verified | No rule rests on it. |
| Real DRM manifests | Frozen P7b (done); manual row M4 | N38. |
| `--use-extractors generic` | Not needed by any rule here. If the owner picks that alternative in A4-Q10, one probe is needed first: **PA4-8**, yt-dlp 2026.10.26 with `-J --flat-playlist --no-warnings --use-extractors generic -- <url>` on the PA4-5 cases (does `html5` still answer; are redirects and variants still followed; does a site URL fall to `generic`). | The default does not use it. |

## 10. Edge cases and failure modes

| Case | Behaviour |
|---|---|
| Candidate seen in a sub-frame | 3.3. |
| Segment flood | Y5, Y6: no write, no growth; the sweep check still runs. A flood of distinct manifest URLs: Y11 keeps the first 40; Y31 folds one path's rotating addresses into one entry. A URL that Y11 drops as the new entry never enters the recent set, so each repeat of it costs one transaction: bounded by the request rate, and PA4-4 measured 50 overlapping ones at 13 ms. T12 asserts "no store call" only for excluded requests and valid recent-set hits, not for this case. |
| Tab navigated between request and click | 3.3: the old document's entries are not selected. |
| Previous video's player still requesting on a single-page site | R1: its manifest can be offered, with the new page's title. |
| A film paused or playing for more than 30 minutes, manifest fetched once | The entry is stale: `[]`, so `no_video` on a non-yt-dlp site until the page is reloaded or the player requests the manifest again (A4-Q6). A live playlist is renewed at its next refresh (Y10 (b); Y31 when its address rotates). |
| `private` page, no usable candidate | Row 4: `probe_failed` with `private`. |
| Page `protected` | Row 0b: `protected`; no candidate is probed. |
| Two DRM candidates and one failing ad file | Not all DRM: rows 4 to 6 (A4-Q11). |
| Failing candidates all named `drm-…` by the page | Row 3: `protected` (4.3 residual). |
| Failing candidate named `…cookies…` | Ordinary failure; never `login_required`. |
| AES-128 HLS; SAMPLE-AES without `KEYFORMAT` | yt-dlp reads them (P7b); the candidate is usable. |
| Candidate answers HTML without a video | Not usable; no job. |
| Candidate answers HTML with a `<video>` | Usable: the job is that embedded video (PA4-5). |
| An `hls` or `dash` candidate that yt-dlp cannot read and the file probe accepts (`200`, not HTML) | Not usable (DR17): no job of a few bytes of manifest or error text. |
| A candidate whose probe gives a `playlist` | Not usable (DR16). |
| Candidate answers a video at the probe and HTML at download | **Residual, not new:** aria2 saves what the server sends, as for any file job today (DR19). |
| Candidate on `127.0.0.1`, `192.168.x`, `[::1]`, `[::ffff:7f00:1]`, decimal or hex forms, `localhost..` | Dropped by Y17 before any request. |
| Public candidate redirecting to loopback, or a manifest listing loopback variants | **The requests are sent** (PA4-5, PA4-6). File path: Y19 then refuses the result. yt-dlp path: the result is used if yt-dlp accepts it (4.1, A4-Q10). |
| Live playlist | Usable; the job records until the stream ends or the user stops it. |
| Signed candidate URL expired by the click or by a later resume | The probe or the job fails with the server's status; the user sends the page again. No re-resolution. |
| 21 candidates on the wire; a `menu` with one | `400`; the extension shows `mismatch` (A3 section 7). |
| Page probe took 55 s | Candidates get 20 s, 20 s and 5 s; the overall timer ends the third at 100 s, and rows 3 to 6 decide (`private` page: `private`; otherwise "timed out"). |
| Page probe waiting behind the stray cleanup for 100 s | The overall timer: `probe_failed`, "timed out reading the link". |
| yt-dlp removed during a candidate | Row 2. |
| yt-dlp killed or crashed during a candidate | The next candidate is tried; with nothing usable, row 5a (after rows 3 to 5). |
| Quit during a candidate | The signal aborts it; the slot ends as A3 says. |
| Worker stopped for minutes, then a click | The list is read from the database; entries past 30 min are dropped. |
| Browser restarted | `onStartup` clears if delivered; otherwise 3.3's last row and R8. |
| Store unreadable at a click; sender without `documentId` | `candidates: []`; the hand-off still runs. |
| Extension disabled and enabled | `onInstalled` clears if delivered. The open page's content script is dead (A3 G1); after a reload its document is new, so old entries are not selected. |
| Same manifest requested by two frames | One entry, refreshed to the later requester (Y10). |
| Clock stepped back | A sweep is due at the next event (Y29); entries stamped more than 5 minutes ahead are dropped. |
| Offline user, `button` on a page | Page reason "could not reach the server" is an "other failure": `no_video`. Follows the frozen row. |

## 11. Docs (living only)

**Part A, with stage A4a (the route changes here)**
- `docs/api-conventions.md`: the `candidates` field rules, the `button`/`menu` difference, `no_video`, the 100 s bound.
- `.ai/context/error-contract.md`: `no_video`; the fixed `probe_failed` texts of rows 2, 5 and 5a.
- `.ai/context/critical-modules.md`: the route's candidate checks; the host rule and what it does not stop (4.1).
- `docs/integrations/yt-dlp.md`: candidate probes, their limits, which results count as usable for a candidate, the measured redirect and variant behaviour, the file-stem echo.
- `.ai/context/project-tree.md`: `src/main/fallback.ts`.
- `TODO.md`: the residuals of 4.1 and 4.3; the request to A5 and A6 about `toolFailure` and the shared 100 s.

**Part B, with stage A4b**
- `README.md`, "The extension": the `webRequest` permission and why; what is kept, in these terms: addresses of video streams and the tab's address, per tab, in the extension's own storage; removed when the tab closes; a stream address is removed within about 35 minutes of the tab's last request for it, and the tab's address is removed with the tab's last stored stream address, while the browser is in use; an address the page keeps requesting (a live stream) stays stored for as long as it does; after the browser is closed they stay on disk until it next runs. The button now works on other sites; protected video is refused; addresses that point directly at this PC or the local network are skipped, but a server can still redirect the download tools there; players that fetch through the page's own service worker are not seen; on a site that changes videos without loading a new page, check the title and address in the dialog, because the previous video can be offered.
- `.ai/context/critical-modules.md`: the extension's second database, its transaction rule (Y13) and its lifetime.
- `.ai/context/project-tree.md`: the three extension modules.
- `TODO.md`: residuals R1 to R9 of 3.3.
- `docs/manual-checklist-phase2.md`, new section "A4":

| Row | Check | Expected |
|---|---|---|
| M1 | Button on a non-yt-dlp HLS site; on a DASH site; on a page with a plain `<video src>`. | The dialog opens with that video each time. |
| M2 | A page with no video. A private video on a yt-dlp site. | `no_video` toast. The "private" text. |
| M3 | A single-page site: play video 1, move to video 2, click before and after it starts. | Before: `no_video`, or video 1 if its player is still loading (R1; note which). After: video 2; note if video 1 is offered instead. |
| M4 | A DRM site. | `protected` toast. |
| M5 | A site that prerenders its next page (speculation rules): open it, click before and after its player starts. | Before: `no_video`. After: that page's video. Never the previous page's top-frame video; note any other result (R2). |
| M6 | Back and forward on a page with a top-frame player, and on one with an iframe player (Chrome and Edge). | Top-frame player: `no_video` until the player loads again in Chrome, the video in Edge once it plays. iframe player: note whether the video is offered or `no_video` until a reload (R5). Never the page that was left. |
| M7 | A player that fetches from a dedicated Worker; one that fetches through its service worker. | Worker: the video is offered (if not, note it: 9.2). Service worker: `no_video`. |
| M8 | A video in an iframe: click in the frame and in the top page. | The frame's video both times. |
| M9 | An iframe player, switch episode, click. | The new episode. |
| M10 | Leave a paused video for 2 minutes, then click; and for 40 minutes, then click. | 2 minutes: the video. 40 minutes: `no_video` for a film whose manifest was fetched once, until a reload; a live stream is still offered. |
| M11 | Native HLS (`<video src=….m3u8>`), with `.ts` and with fMP4 segments, played for 10 minutes. | One manifest entry is sent; the browser stays smooth. |
| M12 | A feed page with several videos; a page with a preroll ad. | No fixed result: by rule the first video requested in that document, or the ad's manifest. Note which is offered (R9, A4-Q21). |
| M13 | Restart the browser with "continue where you left off", reopen the tab, click before playing; discard a tab and return to it. | `no_video` or the page's own reason; never a video of the previous session (if one is offered, note it: R8). A discarded tab behaves as a freshly loaded page. |
| M14 | Disable and enable the extension, reload the page, click. | As a freshly loaded page. |

- Never edited: `docs/plans/**`, `docs/superpowers/**`.

## 12. Rollback

- **Code.** Revert A4b, then A4a. Reverting only A4b leaves a server that accepts candidates no browser sends. Reverting A4a too restores A3's `candidates: []` check and A3's "web page" text for the button.
- **Order matters.** An A4b extension against an A3 app gets `400` for any non-empty list and shows `mismatch`. Reload the unpacked extension after a revert.
- **Persisted files.** `jobs.json`, `settings.json` and `pairing.json` do not change shape or version. **No migration-class change.** A job made from a candidate is an ordinary job and loads in any A3 build.
- **Extension storage.** A reverted build no longer reads the database `fetchly-candidates`; its records, signed addresses included, stay in the browser profile. To delete them, remove the unpacked extension and add it again (this also removes the pairing; pair again). The A2 pairing database is otherwise not touched.

## 13. Tasks

Each task: write the failing specs, run (FAIL), implement, run (PASS), then `npm run typecheck` and `npm run lint`.

### Stage A4a

- [ ] **T1 tests (`tests/fallback.test.ts`, host rule):** every input of PA4-1's table with its expected `hostname`, `href` and verdict; every range edge of Y17a on both sides (`9.255.255.255` / `10.0.0.0`, `100.63.255.255` / `100.64.0.0` / `100.127.255.255` / `100.128.0.0`, `172.15` / `172.16` / `172.31` / `172.32`, `169.253` / `169.254`, `192.0.0.255` / `192.0.1.0`, `198.17.255.255` / `198.18.0.0` / `198.19.255.255` / `198.20.0.0`, `223.255.255.255` / `224.0.0.0`, `255.255.255.255`); each Y17b subnet on both sides, with `[::7f00:1]`, `[64:ff9b::7f00:1]`, `[2002:7f00:1::]`, `[fec0::1]`; mapped private (`[::ffff:a00:1]`) rejected and mapped public (`[::ffff:808:808]`) allowed; **the trap:** `8.8.8.8` and `198.17.0.1` are allowed; `localhost`, `localhost.`, `localhost..`, `a..example`, `x.local`, `x.internal`, `x.home.arpa`, a single label; userinfo; `a.example` and `a.example.` pass; the return value is the `href`; the backslash form gives host `a.example`.
- [ ] **T2 tests (ranking):** Y21 step by step; `hls` and `dash` keep wire order; file sizes with `null` last; ties; a repeated `href`; only 3 considered; an empty list.
- [ ] **T3 tests (resolver; injected clock, timers and probe):**
  - Every frozen precedence row, and every row of Y23 with its order (2 before 3, 3 before 4, 4 before 5, 5 before 5a, 5a before 6).
  - `private`, `removed`, `unavailable in region` pages with no usable candidate keep their reason; with a usable candidate they open it.
  - Page `protected` and `login required`: the probe is called once. Page `NOT_INSTALLED`, `TIMED_OUT`, `STOPPED_EARLY` and a plain throw: thrown unchanged, the probe is called once.
  - All `protected`: one, two and three candidates. Mixed: not `protected`. A fourth candidate that would be usable is never probed (DR11).
  - A candidate failing with `login required`, alone and with others: never thrown as `login required`; ends in rows 4 to 6.
  - **Usable (row 1), each combination:** `media` with heights and with `heights: []` for `file`, `hls` and `dash` candidates (usable); `file` for a `file` candidate (usable); `file` for an `hls` and for a `dash` candidate (not usable, the next candidate is tried); `playlist` for each kind (not usable); "this link is a web page, not a file" (not usable; alone it ends `NoVideo`).
  - **Row 2:** `NOT_INSTALLED` from a candidate that was not timed out stops the loop; a later usable candidate is not probed.
  - **Row 5a:** `STOPPED_EARLY` from the first candidate, the second usable: resolved with the second. `STOPPED_EARLY` from one and ordinary failures from the rest: `ProbeError(STOPPED_EARLY)`. With a `private` page: `private`. With another candidate timed out: `TIMED_OUT`.
  - **A candidate throw that is not a `ProbeError`:** the loop goes on; alone it ends `NoVideo`; before a usable candidate, that candidate is opened.
  - The probe is called with the `href`, never the raw text (Y18), and with `acceptFinalUrl` for candidates only.
  - **Budget.** The fake probe never settles on its own and rejects with `STOPPED_EARLY` 5 000 ms after its signal aborts. Cases: a candidate is timed out at 20 000 ms and not at 19 999; the next candidate starts at that same instant; the late `STOPPED_EARLY` of a timed-out candidate triggers neither row 2 nor row 5a; `avail` 5 000 starts and 4 999 does not; after a 55 000 ms page the limits are 20 000, 20 000 and 5 000, exactly **one** timer is pending for the third candidate, and the promise rejects at 100 000 with `TIMED_OUT`, or with `private` when the page reason was `private`; a page step that never settles rejects with `TIMED_OUT` at 100 000 and its signal is aborted; a usable result delivered after its candidate timed out is ignored; `menu` has no timer.
  - Y24: the candidate's referer when set; `null` sends no Referer (no tab-URL fallback in main); the User-Agent.
  - Y26: `media` takes `pageTitle`; `pageTitle: null` keeps the tool's title; `file` keeps `fileName`.
  - `menu`: candidates are never read, the page error is thrown unchanged, "web page" text included.
  - The outer signal aborts the running candidate.
  - Source scan of section 6 (DRM words absent), and `fallback.ts` names none of the three reason texts as string literals (it uses `toolFailure` and the exported constants).
- [ ] **T4 tests (`tests/probe.test.ts`, `tests/ytdlp/parse.test.ts`):** `acceptFinalUrl` returning `false` rejects with "could not reach the server"; it is called with `res.url`, and with the request url when the fetch gives `url: ''`; absent, nothing changes. The three exported constants keep their texts. `toolFailure`: each constant in a `ProbeError` gives its value; `protected`, `UNREADABLE`, another text, a plain `Error` and a non-error give `null`. `classifyError` gives `protected` for yt-dlp's "This video is DRM protected" line. Pinned as today's stated behaviour, with PA4-5's exact lines: `ERROR: [generic] drm-video: Unable to download webpage: HTTP Error 404` gives `protected`; the `use-cookies-to-log-in` and `log in` lines give `login required`; the `private-video` line does not give `private`.
- [ ] **Run:** `npx vitest run tests/fallback.test.ts tests/probe.test.ts tests/ytdlp/parse.test.ts`
- [ ] **T5 tests (`tests/handoff.test.ts`):** the injection becomes `resolve`; the report lists every A3 case whose injection or assertion changed. New: the offer and `peek` hold the resolved url, referer and probe; `NoVideo` gives `no_video` with the exact frozen message; a plain throw still gives `UNREADABLE`; for every Y23 row, the result `message` holds no candidate URL and no candidate host; the three fixed texts pass X19.
- [ ] **T6 tests (`tests/server/handoffRoutes.test.ts`, `tests/server/protocol.test.ts`):** Y27's table row by row, each boundary on both sides; 20 pass and 21 fail; `menu` with one; a private-host candidate is a `200`; a referer with a query reaches the slot reduced; `isContentType` at 255 and 256 and with `\x1F`, `\x7F` and a non-ASCII character; no error body holds a request value. The report lists the superseded A3 case (a non-empty `candidates` on a `button` hand-off was a `400`).
- [ ] **T7 tests (`tests/ipcHandoff.test.ts`, additions only, no source edit in `ipc.ts`):** with a slot resolved to a candidate, `add` gives the queue the candidate url, its referer, the User-Agent and `oneShotLogin: false`; a candidate job with a 512-unit `pageTitle` holding bidi characters and an 8192-unit `href` goes through the real `Queue.add` and loads again through the real `parseJob` (a refusal there is a deviation: stop and report); the pasted-link `probe` handler never calls the resolver.
- [ ] **Run:** `npx vitest run tests/handoff.test.ts tests/server tests/ipcHandoff.test.ts`
- [ ] **T8:** docs, section 11 part A.
- [ ] **Stop:** all five gates, then the A4a diff for the owner's review.

### Stage A4b (after A3c is merged)

- [ ] **T9:** re-read A3c's `lib/handoff.ts`, `handoffInput.ts`, `manifest.test.ts` and the fake chrome; report any name that differs from A3's frozen section 5, the banned-permission list as A3c left it, and whether the button handler has `sender` where the `Handoff` is built (3.4), before writing a spec.
- [ ] **T10 tests (`candidateModel.test.ts`):**
  - Y1 to Y5 as a table: each content type, each extension, each request type, `200`, `206`, `304`, `POST`, `tabId -1`, `prerender`, `cached`, `documentId` absent, empty and 65 characters. Y5 wins over Y2. Native HLS rows from PA4-2.
  - Y32: a `file` after a manifest of the same document and epoch is not stored; before it, or from another document, it is; a manifest at 1 800 000 ms of age does not block it, and at 1 799 999 it does.
  - Y8 for both statuses and bad numbers. Y9: 4096 and 4097 units, a non-ASCII character, userinfo.
  - Y10: (a) same document and epoch inside the age rules writes nothing; `refererSeen` false then true fills once. (b) another document refreshes; an older epoch refreshes into the current epoch with a new `firstSeen`, **and a top-frame click then selects it** (R1 pinned as the stated behaviour); a URL never stored, arriving after an epoch change with the same `documentId`, is stored in the current epoch; a stored entry at 1 800 000 ms of age is refreshed and at 1 799 999 is not.
  - Y31: same path with another query replaces in place and keeps `firstSeen` when the stored entry is 1 799 999 ms old; at 1 800 000 it replaces and sets `firstSeen` to now, and a click then selects it; another kind, document or epoch does not.
  - Y15: (a) deletes sub-frame entries, fills `deadDocs`, keeps frame-0 entries, sets `navAt`, for `GET` and `POST`, and ignores `prerender`; (b) only that frame; (c) equal keys nothing, differing keys a new epoch, `null` on either side a new epoch (**a new record's `pageKey` is `null`, so its first address event, hash-only included, starts a new epoch; the second hash-only event does nothing**), the slack at 2 999 and 3 000 ms for a frame-0 entry, a URL of 4097 units gives `null`. **(c) without a preceding (a) (G2):** a sub-frame entry first seen 1 ms before `epochAt` stays in the old epoch and is not selected; a frame-0 entry at the same time moves; `deadDocs` is unchanged; a new sub-frame URL arriving afterwards is stored in the new epoch and a top-frame click selects it after frame 0's own (R2 pinned). No record: each of (a), (b), (c) returns "no change".
  - `deadDocs`: a candidate of a dead document is refused; the 33rd id drops the oldest.
  - Y16: old epoch has entries and the current one is empty gives `[]`; a top-frame click keeps only the sender's frame-0 document, then sub-frames; a sub-frame click with and without own entries; no `documentId` gives `[]`; order; 20 of 25; the Referer mapping for `refererSeen` true with a value, true with `null`, false with a reducible tab URL, false with a tab URL over 2048 units or holding `"` (`null`).
  - Y11 eviction order, each of the three steps. Every tolerance of section 8 on both sides.
- [ ] **T11 tests (`candidateStore.test.ts`, `fakeIdb`):**
  - **Transaction sequence (Y13):** each change (add, fill, refresh, replace, each Y15 event, delete, clear) uses exactly one transaction, counted on the fake; a new record at 50 tabs reads, drops the smallest `writtenAt` and writes in that one transaction; with a wrong-shape record among the 50, that one is deleted instead and no valid record is dropped; a Y15 (b) delete and then an add for the same tab, handed over in the same turn before the database has opened, leave the added entry stored and its document not dead (the fake starts `readwrite` transactions in creation order); a click read uses one `readonly` transaction and writes nothing, also for a wrong-shape record. A self-test shows the fake commits a transaction once its last request is done and no new one was issued from that handler, and rejects a request issued after an awaited non-IDB promise; a store call written that way fails the spec.
  - Two overlapping adds keep both.
  - The exact record and entry key sets; a new record is exactly Y13's (`pageKey: null`, `epoch: 0`, `navAt: 0`, `deadDocs: []`); a record with a missing key, an extra key or a wrong type is deleted by the next write and by the sweep.
  - The sweep drops aged entries in every record and deletes an emptied record; aged entries are filtered on a click read and stay stored.
  - Clear and delete; each operation reports whether it did anything other than append or fill (what the recent set needs, Y10).
  - A failed open or write answers without throwing; the 3000 ms deadline.
- [ ] **T12 tests (`candidates.test.ts`, fake chrome):**
  - Listeners are added synchronously at module start with the exact filter and extra-info lists; the narrow interfaces name no `tabs.get`; no listener returns a value.
  - A segment causes no store call and no map entry. **A segment at 300 000 ms after the last sweep starts the sweep (G5), and at 299 999 does not; with the clock stepped back by 1 ms it does.** A burst of events at the due time starts one sweep. A sweep at module start.
  - **Recent set (G3):** a repeat with a valid hit causes no store call; a key is added only after its transaction completed; a hit whose `firstSeen` is 1 800 000 ms old goes to the store. After each of these, the next repeat of a remembered URL goes to the store again: a Y15 (a), (b) and (c) event, a sweep that removed an entry, a Y11 eviction, the 51st-tab drop, `onRemoved`, `onStartup`, `onInstalled`, a wrong-shape delete, a Y31 replacement, a Y10 refresh. A live playlist repeated every 5 s across 36 minutes with the worker alive is selectable at the end (the entry is renewed, never lost for good); the same with a new query at every repeat (Y31). **Equivalence:** a scripted sequence covering every path above leaves the same store content with the set and with the set emptied before every event.
  - Referer correlation by `requestId` across two hops, the 200 cap, removal at `onCompleted` and `onErrorOccurred`, a fresh module giving `refererSeen: false`.
  - `main_frame` and `sub_frame` wiring; `tabs.onUpdated` wiring (with and without `changeInfo.url`); `onRemoved`; `onStartup` and `onInstalled` clear.
- [ ] **T13 flips (`handoff.test.ts`, `handoffInput.test.ts`, `manifest.test.ts`, `build.test.ts`, `strings.test.ts`):** `button` sends the selection made with the sender's `frameId`, `documentId` and `tab.url`, and `menu` sends `[]`; a store failure sends `[]`; `too_large_local` with a non-empty list sends once more with `[]`, and with an empty list does what A3c does; the largest body the extension can build (20 entries at every cap, every character needing an escape, a 512-unit non-ASCII title) is under 524 288 bytes; `permissions` is exactly `["contextMenus", "webRequest"]`; in the banned-permission pattern `webRequest` **leaves**, `webRequestBlocking`, `declarativeNetRequest`, `webNavigation` and `alarms` are **added** (none is on the list at `284d9d4`; the pattern matches whole quoted names, so `"webRequestBlocking"` needs its own entry), and every other name A3c left on it stays (at `284d9d4`: `storage`, `unlimitedStorage`, `cookies`, `tabs`, `activeTab`, `scripting`, `downloads`, `nativeMessaging`; T9 reports A3c's actual list); still 45 strings. The report lists the superseded A3c cases.
- [ ] **Run:** `npx vitest run tests/extension`; `npm run build:ext`
- [ ] **T14:** docs, section 11 part B.
- [ ] **Stop:** all five gates, then the A4b diff for the owner's review.

## 14. Acceptance

Runnable for the component: `npx vitest run tests/fallback.test.ts tests/handoff.test.ts tests/probe.test.ts tests/ytdlp/parse.test.ts tests/server tests/ipcHandoff.test.ts tests/extension`

| Frozen A4 criterion | Proof |
|---|---|
| Every precedence row | T3 |
| A `private` page with no usable candidate keeps its reason | T3 |
| DRM markers give `protected` | T4 (`RULES` on yt-dlp's line), T3 (aggregation); P7b; M4 |
| AES-128 HLS does not | T3 (a usable result opens), T4; P7b |
| SAMPLE-AES without `KEYFORMAT` downloads (N38) | T3 with the source scan (no DRM test in `fallback.ts`), T4; P7b |
| Host rule on decimal, hex, IPv6 and userinfo forms | T1; PA4-1 |
| HTML is never saved | T3 (a "web page" candidate makes no offer; a manifest candidate that ends as a file makes none), T10 (`text/html` is never collected). An HTML answer with a `<video>` yields that video, not the page (PA4-5). The download-time residual is DR19. |
| Frozen edge cases | Sub-frame: T10, T13, M8, M9. Segment floods: T10, T12, M11. Navigation: T10, T12, M3, M6. |

## Open owner questions (each with the proposed default)

| # | Question | Default | Alternative |
|---|---|---|---|
| A4-Q1 | Longest `probing` for a `button` hand-off, ended by an overall timer that also cuts the page step (DR2, DR15). Costs: 10 s margin under the 120 s poll stop while one poll call may take 18 s; other tabs get `busy` for up to 110 s; A6's page passes (up to 110 s on their own) must share these 100 s. | 100 s | 85 s (two candidates after a slow page instead of three) |
| A4-Q2 | Time for one candidate (PA4-5 measured 1.4 to 5.0 s locally) | 20 s | 15 s or 30 s, inside Q1 |
| A4-Q3 | Candidates tried (DR11) | 3 | up to 20, cut only by time |
| A4-Q4 | Results the frozen row does not list (DR4): a candidate cut by time; yt-dlp missing; yt-dlp stopped or crashed on a candidate with nothing usable (a page can cause the last one with input that crashes the tool). | `probe_failed` with the fixed text for each ("timed out…", "not installed", "stopped… Try again"); a stopped candidate does not end the loop | `no_video` for all three, as the frozen row reads; or a stopped tool ends the loop at once (a page-fed crash then hides a usable later candidate) |
| A4-Q5 | Candidate lists in a second IndexedDB database (DR8). Without `onStartup`, a reused tab id is covered by the document tag and the first navigation event the worker sees, not by a clear (R8). | Yes | Module memory only; a list is lost about 30 s after the last request |
| A4-Q6 | Candidate age and sweep. Cost of the default: age counts from the first request, so a film whose manifest is fetched once is no longer offered 30 minutes after it started, and the button answers `no_video` until a reload. | Stale at 30 min; a future stamp tolerated up to 5 min; sweep every 5 min | 2 h (signed addresses stay on disk longer and are more often expired when used) or 10 min; sweep every 1 min |
| A4-Q7 | Single-page sites. Costs of the default: (1) a page that rewrites its query while playing loses its candidates (R7); (2) only top-frame candidates get the 3 s slack, so an iframe player's candidates seen before an address change are not offered after it; (3) a new record has no stored address, so the first address change after a tab's first candidate starts a new epoch even when only the hash changed; (4) a previous video's player that is still requesting is offered on the next video's page (R1). | Epochs by `tabs.onUpdated`, comparing origin, path and query; 3 s slack for frame 0; a repeat from an older epoch is refreshed into the current one | Compare origin and path only (query-keyed sites then mix videos); read the tab address when a record is made, in a second transaction that re-checks (removes cost 3; `tabs.get` with host access only is not measured, so one probe is needed first if the owner picks this: **PA4-9**, `tabs.get(tabId).url` called from the worker with host access only and no `tabs` permission, Chrome 158 and Edge 158, one process per browser); never refresh across epochs (going back to an earlier video then gives `no_video`, and R1 stays for addresses not yet stored); or the content script reports address changes (touches A3c) |
| A4-Q8 | `button` on a page with no video (DR7) | `no_video`; `menu` keeps "web page, not a file" | Keep A3's text when no candidate was sent |
| A4-Q9 | Host rule ranges and names (DR9) | Y17, Y17a, Y17b | Only the frozen three classes |
| A4-Q10 | **Requests to internal hosts (4.1, measured; DR18, DR19).** Not verified: Chrome's own local-network prompt; the tools' requests are outside the browser either way. | **Accept the residual:** host rule on the candidate's own address and on the file probe's final URL; trusted click, 3 s throttle, 3 candidates. Cost: a page can aim the tools' `GET`s at internal addresses and read one coarse outcome per click. | (a) `--use-extractors generic` for candidate probes and their jobs: keeps site extractors away from page-fed URLs; does **not** stop redirects or variants; needs probe PA4-8, a second argument list and a `RunExtras` change (out of this scope). (b) Manual redirects with a per-hop host check in `probeFile` (at most 10 hops), with `file`-kind candidates skipping yt-dlp: closes the file path's probe requests; yt-dlp candidates and aria2 at download stay open. (c) A filtering loopback proxy for yt-dlp and aria2 (PA4-7 shows both honour a proxy): closes redirects, variants and DNS; a new sensitive component, planned separately. (d) Ship A4 without candidates from other origins than the page: not proposed, it removes most of the feature. |
| A4-Q11 | Aggregating `protected`, given that a page can choose the word (PA4-5) | Every considered candidate `protected` gives `protected`; mixed gives rows 4 to 6; the page-chosen refusal is accepted | `protected` when at least one is DRM and none is usable; or narrow the `RULES` DRM pattern to yt-dlp's sentence (changes pasted links too; a separate change) |
| A4-Q12 | Name of a `file` candidate job (DR10) | The server's file name | Page title plus the file's extension |
| A4-Q13 | Audio-only candidates | Not collected | Collect `audio/*` files |
| A4-Q14 | Collecting while not paired | Yes; nothing leaves the browser | Collect only when a pairing record exists (one store read per worker start) |
| A4-Q15 | Review class | SENSITIVE, whole component | Line-by-line only for the files AGENTS.md names |
| A4-Q16 | Slot dependency `resolve` replaces `probe` (DR3) | Yes | Keep `probe` and add a second dependency for the fallback |
| A4-Q17 | Wire meanings: array order and `size` on `206` (DR5, DR6) | As written | Extension sends in ranked order; `size` only from `Content-Length` |
| A4-Q18 | Referer (DR13). Cost of the default: the Referer map holds every non-segment request of every tab, so in a busy browser its 200 cap can drop a manifest's entry; the fallback then sends the tab's origin and path where the browser sent the origin only (PA4-2). | The browser's value; none when the browser sent none; the reduced tab address only when the Referer was not seen | Always fall back to the tab address; never fall back (some servers then refuse the tools); or fall back to the tab's origin only |
| A4-Q19 | Same path, other query (Y31). Cost of the default: a master and its variant, or two videos, that differ only by query become one entry with the newest address. | The newest address replaces the stored one | Keep both (rotating live addresses then fill the list with expired ones) |
| A4-Q20 | The window receives the resolved candidate URL (DR14) | Yes: the dialog shows what will be downloaded | The offer keeps the page URL; the candidate URL stays in main |
| A4-Q21 | Which video on a feed page, and preroll ads | Oldest first (a master before its variants) | Newest burst first: entries first seen within 10 s of the newest, oldest first within it |
| A4-Q22 | A candidate whose probe gives a `playlist` (DR16; the frozen definition counts a playlist as usable) | Not usable: the button means "this video", and a page-fed list would put page-chosen addresses in the dialog, each read later by yt-dlp with no host rule | Usable, as for a pasted link: the dialog shows the list |
| A4-Q23 | An `hls` or `dash` candidate whose probe ends as a `file` (DR17) | Not usable: the file would be the manifest's text or an error body. Cost: a real video file served at a path ending `.m3u8` or `.mpd` is not offered. | Usable, as the frozen definition reads |

## Remaining risks

- **Internal requests (A4-Q10).** The largest open item. The measured behaviour of yt-dlp makes the host rule a filter on direct addresses only; the default is PROVISIONAL at the freeze; the owner signs 4.1 as written or picks an alternative before the A4a diff is committed (queued with the line-by-line review at the A4a stop).
- **Another video than the one on screen.** Four named ways: a previous player still requesting on a single-page site (R1); late sub-frame requests after a Chrome restore or a prerender activation (R2, R3); a reused tab id the worker did not see navigate (R8); feed pages and preroll ads (R9). In each the dialog shows the title and address before anything is added; in R1 the title is the new page's.
- **Unmeasured browser behaviour** (9.2): `onStartup`, prerender, tab discard, `documentId` across a back/forward restore and for Worker requests. Frame-0 candidates always fail towards `[]` (the document tag); the sub-frame exceptions are R2, R3, R5 and R8.
- **`no_video` on a page that has a video:** query-rewriting pages and the first hash change (R7), a film older than 30 minutes (A4-Q6), a paused player after a restore, a live iframe player after an answer that did not navigate (R6).
- **Page-chosen refusal texts** (A4-Q11, A4-Q4): `protected` or "yt-dlp stopped" instead of `no_video`; never a download.
- **Time:** a slow page probe leaves little for candidates; `stillWorking` can show although the dialog opened (A4-Q1). A6 must fit its passes inside the same 100 s.
- **A5 and A6 must keep `toolFailure`'s answer** when `safeReason` rewrites a reason (section 5); until they do, nothing in A4 is affected.
- **A3c is not on this branch.** A4b is written against A3's frozen section 5; T9 reports any difference, including the banned-permission list, before specs are written.
- **Node 22** is covered by CI unit tests only.