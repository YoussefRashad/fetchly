# Critical modules

Fetchly has no money flows. Its critical areas are the browser trust boundary, the user's persisted download list,
the tools it downloads and runs, and the files it hands to the user. Changes in the first area are
**sensitive** (line-by-line owner review before commit); persisted-format changes are **migration-class**.

## 1. Local server, pairing and the signed proof (sensitive)

Files: `src/main/server/{server,routes,handoffRoutes,pairing}.ts`, `src/main/handoff{,Http}.ts`, `src/shared/protocol.ts`,
the pairing and hand-off handlers in `src/main/ipc.ts`, and the extension (below). Local rules: `src/main/server/AGENTS.md`.

Invariants:
- Listens on `127.0.0.1` only; default port 38917, allowed 1024 to 65535. A busy port gives status `portBusy`;
  saving Settings retries.
- Six routes, all `POST`: `/v1/pair` and `/v1/hello` (no token); `/v1/status`, `/v1/unpair`, `/v1/handoff` and
  `/v1/handoff/result` (bearer token). Bodies are checked for their exact key set; limit 64 KiB, and 512 KiB
  (`LARGE_BODY_LIMIT`) for `/v1/handoff`.
- Check order in `handleRequest`: header shape and `Host` = `127.0.0.1:<real port>`; `OPTIONS` refused; path;
  method; origin is a `chrome-extension://` id (and, for token routes, a paired origin); content type and size;
  token; rate limit (300 requests per 60 s per pairing).
- No CORS headers. Responses: `Content-Type`, `Cache-Control: no-store`, `Connection: close`, `Content-Length`.
- Pairing code: 8 characters from a 32-symbol alphabet, 300 s plus 10 s grace, 5 wrong tries close it, at most 4
  pairings. The app shows `<port>-<code>`.
- Token: 32 random bytes, base64url. Stored only as `tokenHash` (SHA-256) and `proofKey` (HMAC-SHA256 keyed by
  the token). Comparisons use `timingSafeEqual` with no early exit; the matched pairing's origin must equal the
  request origin.
- Signed proof: `/v1/hello` answers HMAC-SHA256(`proofKey`, `fetchly-hello-v1\n<pairingId>\n<port>\n<nonce>`), so a
  relay on another port cannot pass. The server stores no nonces and checks no timestamp (see `TODO.md`).
- Changing the port clears every pairing after a confirmation. Entries for another port are ignored at load.
- Pairing writes: memory is authoritative; a failed write is retried on the next change, every 30 s and at quit.
- Not defended, by design and stated in `README.md`: same-user programs reading `pairing.json` or the extension's
  storage; local denial of service.

For the threat model and the planned stored-login route, see the frozen
`docs/superpowers/plans/2026-11-22-phase2-architecture.md`, sections 2 and 3.

### Hand-off (`src/main/handoff.ts`, `src/main/handoffHttp.ts`, `src/main/fallback.ts`, `src/main/server/handoffRoutes.ts`; sensitive)

- One slot: one browser hand-off at a time, from its probe to its add dialog (states `probing`, `ready`, `shown`). A
  second one gets `429 busy` and the window is shown; no queue gives `503 not_ready`. Routes and answers:
  `error-contract.md`.
- `requestId` (the wire) and `handoffId` (IPC) are separate 128-bit random values of 22 base64url characters, and
  neither is shown to the other side. Results are kept by `requestId`, bound to the pairing that made them (another
  pairing reads `404 unknown_request`), for 330 s after `done` on a monotonic clock, at most 64 entries.
- The window has 10 s from `ready` to acknowledge the dialog (`handoffShown`), else `app_unresponsive`; the deadline
  holds by the clock, not by timer delivery. A destroyed window or a crashed renderer ends a `ready` or `shown` slot
  (`windowGone`); a `probing` slot goes on and a window is made at `ready`. A crashed window that is still alive is
  reloaded, not replaced (`src/main/windowRecovery.ts`), because destroying it would end the offer.
- `handoffTake` returns only `{ handoffId, url, probe }` with the resolved URL. `add` with a `handoffId` uses
  `peek` in main for the resolved URL, probe and Referer and the original hand-off's User-Agent, and only
  while the slot is `shown`. A nonempty cookie list from pass 2 sets `oneShotLogin: true` for a lone job.
  Other adds use `false`. An unknown, ended or not-yet-shown id adds nothing. The
  IPC members are `handoffTake`, `handoffShown`, `handoffDeclined`, `handoffClose` and the `onHandoff` event (no
  payload).
- The slot calls `createResolver`. A menu probes its link without cookies first. `runPasses` can use the
  link's cookies on a second pass after a login-required reason, an unclassified yt-dlp HTTP 401/403 line,
  or a file-probe error other than `UNREACHABLE`. In the last case it repeats only the file probe.
  The menu has per-probe timeouts. Only the button has an overall resolver deadline. A button tries the page first, then up to three
  candidates within one 100 s budget. Each probe runs under `tools.shared`, so gate waits count. Quit aborts the
  active step and the slot ignores its late result.
- `checkedCandidates` requires an array, empty for a menu and at most 20 for a button. Each element has exactly
  an HTTP(S) `url` (1–8192 units, no userinfo or `CONTROL`), `kind` (`hls`, `dash`, `file`), `referer`
  (null or reducible, 2048 units maximum before and after), `contentType` (null or 1–255 printable ASCII) and
  `size` (null or a nonnegative safe integer). A malformed list fails the whole body's check before the slot.
- Only candidate URLs go through `hostAllowed` before ranking. It checks the parsed host against the IPv4
  and IPv6 ranges in `fallback.ts`, including mapped private IPv4, loopback, link-local and the listed transition
  ranges. It also rejects single-label or empty-label names, localhost and the suffixes `.localhost`, `.local`,
  `.internal` and `.home.arpa` after stripping trailing dots. Rejected hosts are skipped. The resolver
  deduplicates by canonical `href` and uses that same string for the probe, offer and job.
- `src/main/handoffHttp.ts` holds the network rules of a hand-off. For a candidate, and for a menu link whose page is
  public and on another host or port, `mayStart` resolves the link's host before any tool starts. An address that is
  not public ends the probe as `UNREACHABLE`. A failed or slow lookup lets the tool report its own error.
- Every hand-off's file probe goes through `request`, one hop at a time, at most 10 redirects. Each hop's name is
  resolved once, all its addresses are judged, and the socket can use only those. Once a hop was public, every later
  one must be. Three hand-offs may start on an internal address: a `button` one, a link on the page's own host and port,
  and a link on a page whose address is itself internal. A page without a Referer counts as public, and the Store
  extension never sends one. An answer that mixes public and private addresses never counts as internal.
- Two DNS answers are not refused: `198.18.0.0/15`, which VPN and proxy tunnels give for every name (the address
  behind it is then unknown), and NAT64 `64:ff9b::/96`, judged by the IPv4 address inside. Neither is accepted as a
  literal in a URL. Beside a tunnel answer, a private `fc00::/7` one is left out of Fetchly's own request.
- This PC's own addresses, and the IPv6 networks it is on, count as internal even when they are public ones.
- yt-dlp and aria2 make their own requests. Their redirects, manifest variants and later DNS lookups are not checked
  (`TODO.md`). A paired, trusted click can expose the outcome and elapsed time to the page. Candidate response
  bodies and headers stay out of the result.
- Referer and User-Agent are checked at the route (`reduceReferer`, `isUserAgent`), in `parseJob` and again in
  `sendableHeaders` (`src/main/ytdlp/args.ts`, used by `headerArgs` and by `engines/file.ts`), before each becomes one `--add-headers` argv element or an aria2 `referer` / `user-agent` option. A
  Referer never carries a query, a fragment or userinfo, and never holds `"`.

### One-shot cookies (`src/main/logins/`)

- The extension worker reads cookies for the clicked URL. They travel in the loopback request body.
  After the 512 KiB body check, `checkedCookies` accepts null, or for a menu only, up to 300 elements
  passing `isWireCookie`. It passes only `cookiesFor(link, list)` to the slot. The file probe filters
  that set again by host, path and scheme at each redirect, up to 10 redirects.
- The validated hand-off holds the list until `accept` puts it in the live slot. The resolver gets a
  cookie-free hand-off and a getter. Pass 2 can hold the array it read until its probe settles.
  The slot drops its reference at `ready` on pass 1 and at every slot end. The offer sent over IPC
  and the result kept for polling contain no cookie list.
- On Add after pass 2, `onLoneJob` places a frozen copy in the main-process `oneShot` store under
  the new job ID before the queue can start it. The current queue drops entries for completed or
  removed jobs. Paused and failed jobs retain theirs for resume or retry. Quitting releases the store.
  Dropping a reference does not erase a JavaScript string.
- Each engine start borrows the job's cookies in `StartContext.extras`. For probes, height checks and
  downloads that use cookies, Fetchly writes one Netscape cookie file per yt-dlp process and passes
  its path in argv. yt-dlp can rewrite its file. Close removes it, with startup and successful stray
  cleanup sweeping leftovers. See `docs/persistence.md`. Cookie values stay out of Fetchly's argv,
  aria2, IPC, job records and logs. A delegated ffmpeg stream can expose them on ffmpeg's own
  command line (R2 in `README.md`).

### Extension (`extension/src/**`; sensitive)

The client side of the same boundary. The worker (`src/service-worker.ts`) holds the token (`src/lib/store.ts`) and
talks to the server through `src/lib/client.ts`; the content script never does. Same review class as the server. Its
own rules: `extension/AGENTS.md`; its side of the protocol: `docs/api-conventions.md`.

- Permissions (`extension/manifest.json`) are `contextMenus`, `cookies` and non-blocking `webRequest`, with host access
  to `http://127.0.0.1/*`, `http://*/*` and `https://*/*`. One content script runs on HTTP(S) in all frames
  at `document_idle`. The manifest spec bans `webRequestBlocking`, `declarativeNetRequest`, `webNavigation`,
  `alarms`, `storage`, `unlimitedStorage`, `tabs`, `activeTab`, `scripting`, `downloads` and `nativeMessaging`.
- Messages have exact key sets, and a refused one causes no work. The worker accepts `fetchly:handoff {}` and
  `fetchly:poll { requestId }` only from this extension's content script (`sender.id`) with an integer tab id and frame
  id and an http(s) `sender.tab.url`; a poll must come from frame 0. The content script accepts `fetchly:toast` and
  `fetchly:track` only from the worker (`sender.id` is the extension and `sender.tab` is undefined), in frame 0. A2's
  popup listener refuses any sender that has a tab, so the two never answer the same message.
- The full build also handles `fetchly:preview { videoId }` from frame 0 on supported HTTPS YouTube origins.
  The preview button lives inside the hovered card and verifies the enclosing link again at click time.
  The worker verifies the sender origin against the tab, checks the exact message keys and the 11-character ID,
  and builds the watch URL itself. It omits cookies, stream candidates, page title, user agent and Referer.
  This flow shares the button gate, per-tab throttle and document-targeted feedback. The store worker refuses it.
- Full also accepts `fetchly:media { mediaUrl }` on trusted video clicks in a grid or a direct media frame.
  The URL is only a selector. The worker requires an exact recent media record in the same tab, document,
  frame and navigation epoch. The value may be the record's address or one that the browser saw redirected to it
  (`firstUrls`, at most 4, latest record first). Redirect associations expire with the observation or navigation
  epoch. An unmatched `http` value is tried as `https` only for an HTTPS frame identified by the browser's
  `sender.url`. Only the record's address is sent, after the same host checks.
  The worker rejects IP literals and local names. A miss sends nothing to the app.
  A full-sized grid player keeps its exact source even if it was covered or offscreen when first seen.
  Ineligible sources and excluded hosts receive the unsupported-link notice before any candidate lookup.
  Selectors above 4096 UTF-16 units cannot match the candidate cache. The worker returns
  `badLink` up to the 8192-unit message limit. Beyond it Full suppresses the exact control.
  The chosen record is sent alone with no page metadata, cookies or other candidates. Store rejects the message.
- The worker builds the hand-off. The standard button sends an empty payload and uses `sender.tab.url`
  and title, with a null top-level Referer. The menu uses the click's `linkUrl ?? srcUrl` and `frameUrl ?? pageUrl`,
  and always sends `candidates: []`. Only the menu calls `chrome.cookies.getAll({ url })`. The worker drops
  partitioned and invalid cookies. A failed read or more than 300 eligible cookies gives `cookies: null`.
  If the client refuses the body locally for size, the worker calls once more with `cookies: null`. The button always
  sends `cookies: null`. A URL that is not http(s), is over 8192 units, or holds a control
  character or userinfo is `badLink`, and nothing is sent. Only a trusted click (`event.isTrusted`) sends.
- The button selects fresh entries in the current navigation epoch. A frame click takes only its document's
  entries. Frame 0 takes its own document first, then other frames, oldest first within each group. Invalid
  `documentId` or a failed read gives an empty list. Each candidate carries the reduced Referer seen by the
  worker, including null if withheld. Only a missed observation falls back to `reduceReferer(tabUrl)`.
- The worker observes HTTP(S) headers even while unpaired. It keeps per-tab stream addresses (and, for a redirected
  request, the address it started from), which can include
  signed queries, in a second extension-origin IndexedDB, `fetchly-candidates` v1 (`tabs`, keyed by tab ID).
  Limits are 40 entries per tab and 50 tabs. An address-change event can store the tab's origin, path and query, only while the record holds a stream entry.
  A response spanning an address change is eligible only when each intervening transaction confirms the
  same page key. A hash change keeps that key. A retired request cannot supply addresses on later hops.
  Worker suspension preserves the database. Tab close removes the record. Browser startup and install events
  clear the store. Clicks exclude entries aged 30 minutes or stamped more than 5 minutes in the future.
  Sweeps run at worker start and on the next observed event when 5 minutes have elapsed or the clock goes back.
  A sweep removes stale entries and empty records, including the tab address. Repeated requests can renew live
  streams. Idle or closed browsers retain data until cleanup runs.
- Y13 (`candidateStore.ts`): listeners hand over plain values synchronously. One shared open promise creates
  transactions in that order. Each tab update reads, validates, changes and writes in one `readwrite` transaction,
  including any eviction. Requests are issued synchronously or in that transaction's request callbacks, with
  no intervening await, timer or browser API. A click uses one `readonly` get. Invalid records read as empty
  and a subsequent write to that tab or a sweep deletes them; a record under a key that is not a tab ID is
  deleted by a sweep or as the victim at the 50-tab cap. One 3 s deadline covers open and completion. If a timed-out
  write cannot abort, the worker clears its recent-request cache because the commit is uncertain. After a
  forced close the store opens the database again at the next operation.
- Poll protocol (frame 0, then worker, then app): the content loop sends `fetchly:poll { requestId }` at the `track`,
  then 2 s after each reply; it stops at 120 000 ms with `stillWorking` (also when the wall clock jumps forward), and
  tolerates three failed polls in a row (the fourth stops it). The worker makes one `client.call` per accepted poll and
  replies `{ state: 'pending' }`, `{ state: 'done', outcome, message }` or `{ state: 'stop', toast }`.
  `{ state: 'wait' }` (exactly that one key) means the worker's X20 refused the poll and made no call; it changes no
  X20 state. The loop counts it as neither a failure nor a reset and polls again 2 s later. An app reply of
  `200 { state: 'wait' }` is not that: it ends the run as `mismatch`.
- X12: one hand-off per tab per 3000 ms; a second is dropped silently. A media click takes the turn when it is
  accepted and gives it back if it ends before any call to the app: its record is missing, the candidate store cannot
  be read, or the tab navigates first (at once, not when the read ends). An excluded source never takes the turn. From
  the call on the turn is kept, whatever the client answers (`not_paired` and `storage_blocked` included). X20: per
  tab, one poll call in flight and at most one call per 1000 ms. Both live in the worker's memory and reset when it
  restarts (A3-Q21).
- Content script (`src/content.ts`, rules in `src/lib/contentModel.ts`):
  - The button and the toast are plain `div` hosts made with `createElementNS` in the XHTML namespace, each with a
    closed shadow root. A custom-element name is never used, because a page could register it first.
  - Looks come from one constructed `CSSStyleSheet` per root (`replaceSync`, `adoptedStyleSheets`). A host's position,
    visibility and ten box properties (width, height, max and min sizes, margin, padding, border, box-sizing) are set
    by CSSOM `setProperty` with `important`; other properties a page may still set (zoom, clip-path) are out of scope.
    No `<style>` element, no `setAttribute('style', …)`, no `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `cssText`; text goes
    in through `textContent` only (`tests/extension/build.test.ts` checks the source).
  - If the sheet cannot be built or adopted, nothing is shown there and that is remembered; any other mount failure
    leaves nothing in the page and is tried again on the next render.
  - A cached host is reused only while it is connected, owned by this document and under the element it was mounted
    under; otherwise it is discarded (its listener removed, its root emptied, the host removed) and mounted again.
  - Teardown: when the extension context is dead (`runtime.sendMessage` throws, or rejects with "Extension context
    invalidated"), the script removes both hosts, disconnects its observers, removes every listener and timer, stops
    the poll loop and shows nothing.
  - `content.js` is a classic script (build pass 2, `vite.content.config.mjs`) with no import, export or dynamic
    import; its source holds none of `fetchly-server-proof-v1`, `/v1/`, `Authorization`, `pairingId` or `indexedDB`
    (`tests/extension/build.test.ts`), and it makes no `fetch` or `crypto` call. The word `token` does occur: it names
    the click token (`contentModel.ts`). There is no `console.` call in `extension/src`.
  - A page can read what a toast shows (a closed root is not a secrecy boundary): only fixed toast texts and the app's
    `probe_failed` message are shown. That message is one of Fetchly's own fixed reason texts (`isAppReason`,
    `src/main/appReason.ts`) or `could not read the video information`, so the page receives only Fetchly's texts (a tool
    line passes only when it is word for word one of them, and then it is that text); the one value chosen outside Fetchly is the
    status number in `server answered N` (amendment 3, AM3-5). The texts are one `as const` table in `appReason.ts`,
    typed with the branded `AppReason`; `ProbeError` accepts only an `AppReason` or a `ToolReason`, and
    `tests/guards/appReasonBrand.test.ts` (with `tests/types/appReason.types.ts`) keeps a new reason source visible in
    review (amendment 5). Neither is a security boundary and neither catches the accepted limits in `TODO.md`; the
    barrier is `isAppReason` in `safeMessage` (`src/main/handoff.ts`).

## 2. Persisted state (migration-class)

Files: `src/main/jobs/{store,validate}.ts`, `src/main/atomicFile.ts`, `src/main/server/pairing.ts`. Local rules:
`src/main/jobs/AGENTS.md`. Details: `docs/persistence.md`.

Invariants: atomic writes; strict validation from known keys; an invalid file is set aside as
`<name>.corrupt-<ms>` with a notice, never silently dropped; a job running at a crash loads as paused and
`interrupted`; `save()` never throws.

## 3. Tool downloads and process supervision

Files: `src/main/binaries.ts`, `src/main/strays.ts`, `src/main/toolGate.ts`, `src/main/engines/*`,
`src/main/engineHost.ts`, `src/main/workFolder.ts`. Details: `docs/integrations/`.

Invariants:
- Tools come only from their GitHub release pages and are SHA-256 checked before extraction (aria2 against the
  pinned `ARIA2_ZIP_SHA256`; an empty value refuses the install). Installs are serialized.
- Fetchly resolves PowerShell and taskkill under the inherited drive-rooted `SystemRoot`. It avoids
  launching either by name. A missing or invalid root prevents stray cleanup and uses direct child kill
  for termination. Every yt-dlp launch disables plugins and uses a verified work directory. An identity
  mismatch fails that launch and retires its path for the rest of the run.
- Pause counts only after the process has really stopped (`taskkill /T /F` for yt-dlp and ffmpeg); otherwise the
  user sees that the pause was not confirmed. If yt-dlp ended but one of its processes may not have, the job is cut off.
- At start, leftover yt-dlp, ffmpeg and aria2c processes running from `%APPDATA%\fetchly\bin` are ended. If that
  check cannot run, the app still starts and resume stays refused for cut-off jobs until the user confirms.
  Restored queued jobs are included because a probing save may have failed before a crash.
  A resumed or retried writer cannot start while its last durable state is still paused or failed.
- aria2's RPC listens locally with a per-run secret; torrents, metalinks, DHT and peer exchange are off.

## 4. Files handed to the user

Files: `src/main/privateFolder.ts`, `src/main/oldPartials.ts`, `src/main/engines/stagePublish.ts`, `src/main/fileSafety.ts`,
`src/main/ownedLeaf.ts`. Unfinished data lives in a private folder per job, and a final name is only ever created without
replacing anything. Only a valid `ready.json` proves completion; no tool may start while it is valid, and no tool may write to
a private name that has a second link. Any change to these rules needs the crash specs in `tests/privateFolder.test.ts`. The queue checks again on Remove with File. Links and short aliases alone cannot establish
ownership. The engine checks precede the separate best-effort attempt to write a `Zone.Identifier`
stream (zone 3, host URL without credentials) before the job is shown as done. Opening a runnable type (the `RUNNABLE` list: programs, scripts,
shortcuts, disk images) asks first.

## 5. Window

File: `src/main/index.ts`, `src/renderer/index.html`. `sandbox: true`, `contextIsolation: true`,
`nodeIntegration: false`; new windows denied (http(s) links open externally); navigation prevented; a CSP meta
tag with `script-src 'self'`. Do not loosen any of these. A window whose renderer crashed is reloaded when a hand-off
needs it (`src/main/windowRecovery.ts`), not replaced.

## Logging and redaction

There is no logger. The only log line is the server's handler-failure line (route path and a sanitized error
name). Error reasons shown to the user are capped at 200 characters. Never log tokens, codes, cookies, URLs with
credentials or full tool output.
