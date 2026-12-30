# Error contract

Fetchly has three error surfaces. Each has one shape; do not invent a fourth.

## 1. Local server (extension-facing)

- Body: `{"error": <token>}` as JSON (`ErrorBody`, `src/shared/protocol.ts`). Tokens are a closed union
  (`ErrorToken`); add a token there before producing it.
- Tokens produced today, by check (`src/main/server/server.ts`, `routes.ts`, `handoffRoutes.ts`):

| Token | Status | When |
|---|---|---|
| `bad_request` | 400 | Duplicated or missing headers, `Transfer-Encoding`, no usable length, a body that is not a JSON object (strict UTF-8, no BOM), or a body with the wrong key set |
| `bad_host` | 403 | `Host` is not `127.0.0.1:<real port>` |
| `preflight_refused` | 403 | Any `OPTIONS` |
| `not_found` | 404 | Unknown path |
| `method_not_allowed` | 405 | Not `POST` |
| `bad_origin` | 403 | Origin is not an extension origin, or not a paired one on token routes |
| `bad_content_type` | 415 | Not `application/json` (optionally `; charset=utf-8`) |
| `too_large` | 413 | Body over the route limit |
| `bad_token` | 401 | Missing or wrong bearer token, or the pairing was removed meanwhile |
| `rate_limited` | 429 | Over 300 requests per 60 s for the pairing |
| `bad_code` | 401 | Wrong pairing code |
| `pairing_closed` | 403 | No live code (none opened, expired, or closed after 5 wrong tries), or 4 pairings already |
| `unknown_pairing` | 404 | `/v1/hello` for an unknown pairing id |
| `unknown_request` | 404 | `/v1/handoff/result` for an id that is unknown, expired (330 s after `done`) or made by another pairing |
| `busy` | 429 | `/v1/handoff` while another hand-off holds the slot (a link is being read, or its dialog is open) |
| `not_ready` | 503 | `/v1/handoff` before the engines have made a queue |

- Declared but not produced yet: `storage_unavailable`, `bad_site` (planned Phase 2 routes).
- A handler that throws gets no answer: the socket is destroyed with zero bytes. Node's own parser errors give a
  bare 400, 408, 413 or 431 with no body.

### Hand-off routes (A3 to A5)

`src/main/server/handoffRoutes.ts`; both are token routes, registered after the A1 routes. A route's own body check
runs after the server's checks and before the slot (`src/main/handoff.ts`) is asked. No error body names a field or
echoes a value.

`POST /v1/handoff` (limit `LARGE_BODY_LIMIT`, 512 KiB). Body: exactly `source`, `url`, `pageTitle`, `referer`,
`userAgent`, `candidates`, `cookies`.

| Answer | When |
|---|---|
| `200 { requestId }` | Accepted; the link is being read. `requestId` is 22 base64url characters |
| `400 bad_request` | A key missing or extra; `source` not `button` or `menu`; `url` empty, over 8192 UTF-16 units, not http(s), with userinfo or a control character; `referer` non-null for `button`, or not reducible (a query or fragment is dropped, not refused); `userAgent` not 1 to 512 printable ASCII characters; `pageTitle` empty, over 512 units or with a control character; invalid `candidates` or `cookies` (below). `null` is accepted for `pageTitle`, `referer` and `userAgent` |
| `429 busy` | The slot is taken; the app window is shown |
| `503 not_ready` | No queue yet |

A menu requires an empty candidate array. A button accepts 0 to 20 objects, each with exactly `url`
(same checks as the hand-off URL), `kind` (`file`, `hls` or `dash`), `referer` (null or reducible, at most
2048 UTF-16 units before and after reduction), `contentType` (null or 1 to 255 printable ASCII characters)
and `size` (null or a nonnegative safe integer). Any violation makes `checkedCandidates` fail. The hand-off
route returns `BAD_REQUEST` and `server.ts` writes `400 { error: 'bad_request' }` via `sendJson`.

A button requires `cookies: null`. A menu accepts null or at most 300 array elements, all passing
`isWireCookie`. An invalid list makes `checkedCookies` return `undefined`, and the route returns the
same `BAD_REQUEST` through `sendJson`. A valid list is filtered for the clicked URL before acceptance.

`POST /v1/handoff/result` (limit 64 KiB). Body: exactly `{ requestId }` (else `400 bad_request`).

| Answer | When |
|---|---|
| `200 { state: 'pending' }` | The slot still exists and has no outcome |
| `200 { state: 'done', outcome, message }` | Final |
| `404 unknown_request` | Unknown id, an id more than 330 s after its `done`, an id made by another pairing, or after an app restart (results live in memory) |

Outcomes the app produces (`OUTCOMES`, `src/shared/protocol.ts`): `opened` (the dialog was shown, not that a job was
added), `app_busy` (the window declined: the app's own add dialog, or the install screen, was showing), `app_unresponsive` (no acknowledgement
within 10 s, the window went away before showing the dialog, or the app quit), `protected`, `login_required`
(messages below), `no_video` and `probe_failed`. Only `login_expired` is still reserved (A6).
`opened`, `app_busy`, `app_unresponsive` and `protected` carry an empty message.

For `LOGIN_REQUIRED`, `onFailed` in `handoff.ts` uses the message `sign in needed`. When the signed-in
probe returns a playlist, `runPasses` throws `ProbeError(PLAYLIST_SIGN_IN)`. For that reason `onFailed`
uses the exact `PLAYLIST_SIGN_IN` text below. Both go through `end` and `setDone` to the result route,
where `server.ts` writes `200 { state: 'done', outcome: 'login_required', message }` via `sendJson`.
The extension shows the same localised `loginRequired` toast for both.

For a button, the page result wins immediately on success, protection, login required, a tool failure or an
unexpected exception. After an ordinary page probe failure, `fallback.ts` tries up to three ranked candidates.
The first usable candidate wins. The remaining outcomes follow this order.

| Condition | Outcome and exact message |
|---|---|
| A candidate reports the missing tool before its deadline (Y23 row 2, stop immediately) | `probe_failed` · `yt-dlp is not installed` |
| Every considered candidate reports protection, with at least one considered | `protected` · empty string |
| Page reason is `private`, `removed` or `unavailable in region` | `probe_failed` · the same page reason |
| A considered candidate exceeded its deadline or had too little budget to start (row 5) | `probe_failed` · `timed out reading the link` (also the page's 100 s deadline) |
| A candidate reported an early stop before its deadline (row 5a) | `probe_failed` · `yt-dlp stopped before it could read the link. Try again.` |
| Otherwise, including an ordinary page failure with an empty selection | `no_video` · `no downloadable video found on this page` |

`onFailed` in `handoff.ts` maps `NoVideo` to `NO_VIDEO_MESSAGE`, maps protection directly and sends the
three fixed tool reasons through `safeMessage`. `setDone` stores the outcome and message. The result route
reads that entry and `server.ts` writes it as JSON with status 200. For `no_video`, the content script
uses the localised `noVideo` toast. Only `probe_failed` shows the returned message below its title.

The `probe_failed` `message` takes this path (X19): `safeMessage` (`src/main/handoff.ts`) gives the probe's reason
(`ProbeError.reason`) only when `isAppReason` (`src/main/appReason.ts`, re-exported by `src/main/probe.ts`) says it is
word for word one of Fetchly's own fixed
texts; anything else gives `could not read the video information` (`UNREADABLE`). The test is `===`, with no trim, case
fold or normalisation, so the page receives only one of Fetchly's own texts: a tool line passes only when it is word for
word one of them, and then it is that text; any other yt-dlp error line, a host, a video id, a path or a query gives
`UNREADABLE`. The result entry holds the message, the route returns it as `200 { state: 'done', ... }`, and the
server writes that JSON. Every fixed text is a value of one `as const` table, `TEXTS` in `src/main/appReason.ts`, under
its own key (`PRIVATE` is a key, `private` its value), and is exported from there under that key's name; `probe.ts` and
`ytdlp/parse.ts` re-export the names below with the same values. The fixed texts, and where each is used:

| Text | Source |
|---|---|
| The reasons of the `RULES` rows: `protected`, `login required`, `unavailable in region`, `private`, `removed`, `disk full`, `cannot write to folder`, `unsupported site` | `PROTECTED`, `LOGIN_REQUIRED`, `REGION_BLOCKED`, `PRIVATE`, `REMOVED`, `DISK_FULL`, `CANNOT_WRITE`, `UNSUPPORTED_SITE` (`appReason.ts`), one per row of `RULES` (`src/main/ytdlp/parse.ts`); `RULE_REASONS` is built from `RULES`. `parse.ts` re-exports the first two |
| `download failed (details hidden because a sign-in was used)` | `SIGN_IN_HIDDEN` in `appReason.ts`. For a cookie run, `safeReason` (probe) and `safeClassify` (engine) use it when no classifier rule supplies an allowed app text. A menu probe reaches `probe_failed` through `safeMessage`. The engine emits a retryable failure with this reason. |
| `playlists behind a sign-in need Use my login for this site` | `PLAYLIST_SIGN_IN` in `appReason.ts`. A pass-2 playlist produces the `login_required` result described above. |
| `download failed` | `GENERIC_FAILURE` (`appReason.ts`, re-exported by `parse.ts`): `classifyError` when no `ERROR:` line has a message |
| `yt-dlp stopped before it could read the link. Try again.`, `could not read the video information`, `timed out reading the link`, `yt-dlp is not installed` | `STOPPED_EARLY`, `UNREADABLE`, `TIMED_OUT`, `NOT_INSTALLED` (`appReason.ts`, re-exported by `src/main/probe.ts`) |
| `could not reach the server`, `this link is a web page, not a file` | `UNREACHABLE`, `WEB_PAGE` (`appReason.ts`, re-exported by `probe.ts`): the plain-file request. `UNREACHABLE` is also a hand-off link refused before any tool starts because its address is not public. `menu` can return `WEB_PAGE` through `safeMessage`. For `button`, HTML on the page step goes through fallback and an ordinary miss ends as `no_video` |
| `server answered N`, N from 100 to 999 | `serverAnswered(status)` (`appReason.ts`, re-exported by `probe.ts`); `isAppReason` accepts exactly `/^server answered [1-9][0-9]{2}$/`. N is the one value chosen outside Fetchly (the status the site sent) |

A tool line that is exactly one of these texts passes, since what reaches the page is then Fetchly's own text.
`unsupported site` is on the list although `probeUrl` never throws it (a link yt-dlp calls unsupported is tried as a
plain file). An unexpected page-step exception gives `UNREADABLE`. An unexpected candidate exception is an ordinary miss. Page protection and login have their own outcomes. A candidate login reason is an ordinary miss, and candidate protection requires the entire considered set to report it. The checks that came first (a string, at most 300 UTF-16
units, no control or bidi character, no `://`, none of `/ \ ? # & = %`) stay in front of the list as defence in depth.

The app's own add dialog is not filtered: `linkProblem` (`describe`, `src/main/ipc.ts`) still carries the raw
`ProbeError.reason`, tool text included, to the renderer.

How a new reason stays visible (amendment 5). `isAppReason` accepts the values of `TEXTS` (a set built once from that
literal when `appReason.ts` loads; nothing adds to it) and the `server answered N` pattern. The exported texts are typed
`AppReason`, a branded `string`. `ProbeError`'s constructor (`probe.ts`) takes only an `AppReason` or a `ToolReason`,
and its `reason` is a `readonly` `string`. `toolReason(text)` marks a text that may be a tool's own line; it is an
identity at run time, and its one use under `src/` is `classifyError`'s site in `probeUrl`. So `npm run typecheck`
rejects a `ProbeError` (or, inside the probe's `run`, a `killOnce`) built from a literal, a template or any plain
`string`. The reason column of `RULES` (`src/main/ytdlp/parse.ts`) is typed `AppReason`, so a plain string or a tool
text there does not compile either. `tsc` does not reject every wrong reason there: a `serverAnswered(...)` result is
also an `AppReason` and compiles, and for a number outside 100 to 999 it is not an accepted text. The run-time checks in
`tests/appReason.test.ts` (every `RULE_REASONS` entry satisfies `isAppReason`) catch that (`TODO.md`, A3 non-blocking
follow-ups). `tests/types/appReason.types.ts` pins the forms that can be written from outside. The guard spec `tests/guards/appReasonBrand.test.ts` checks what `tsc` cannot,
in every `.ts` and `.tsx` file under `src/`: `toolReason` is imported and called once, only in `probe.ts`; no `as` or
angle-bracket assertion and no type predicate names `AppReason` or `ToolReason` outside `appReason.ts`; no class
extends `ProbeError`; the accepted set is built only from `TEXTS`. So an honest mistake fails a gate instead of
silently falling to `UNREADABLE`. Neither `tsc` nor the guard catches the accepted limits listed in `TODO.md`
(amendment 5, AM5-6). Neither is a security boundary; `isAppReason` in `safeMessage` is.

The extension turns these answers into toasts (`extension/src/lib/handoff.ts` and `contentModel.ts`, by status and token together, never by
the status alone):

| Answer | Toast key |
|---|---|
| `401 bad_token`, `403 bad_origin`; client results `not_paired`, `unpaired` | `pairFirst` |
| `429 busy` / `429 rate_limited` | `busy` / `rateLimited` |
| `503 not_ready` / `404 unknown_request` | `notReady` / `requestLost` |
| Another `5xx`, or a `200` that is not JSON | `appError` |
| Client results `storage_blocked`, `app_not_running`, `wrong_program`, `stale_proof`, `too_large_local` | `storageBlocked`, `appNotRunning`, `wrongProgram`, `tryAgain`, `badLink` |
| `wrong_shape`, and anything not listed (`400`, `403 bad_host`, `404 not_found`, `405`, `413`, `415`, status 0) | `mismatch` |
| `done` outcomes `opened`, `app_busy`, `app_unresponsive`, `no_video`, `protected`, `login_required`, `login_expired`, `probe_failed` | `opened`, `appBusy`, `appUnresponsive`, `noVideo`, `protectedLink`, `loginRequired`, `loginExpired`, `probeFailed` |

For a button with candidates, a local `too_large_local` means the client sent nothing. The worker calls once
with an empty candidate list. For a menu with a cookie array, the worker calls once with `cookies: null`.
`runPasses` then uses the cookie-free probe result. For example, a file probe ending in `WEB_PAGE` reaches
`probe_failed` through `onFailed` and `safeMessage`, even for a gated link. An HTTP 413 from the app is final.

A `probe_failed` toast shows `message` under its title only when it is 1 to 300 units with no control or bidi
character; an outcome outside `OUTCOMES` is `mismatch`.

Inside the extension the worker also answers the content script's poll with `pending`, `done`, `stop` or `wait`;
that is not a wire reply. See `critical-modules.md`, section 1.

## 2. IPC (renderer-facing)

- A handler that reports a failure as an error returns `Result<T>` = `{ ok: true, value, warning? }` or `{ ok:
  false } & ErrorInfo` (`src/shared/types.ts`). The others answer raw values (`ipc.ts`): `status`, `snapshot`,
  `getSettings`, `pairings`, `binaries`, `pickFolder` and `startupNotice` (`null` for a cancelled pick or no
  notice), and the four hand-off calls (`handoffTake` a `HandoffOffer` or `null`; `handoffShown`, `handoffDeclined`
  and `handoffClose` a boolean; a stale hand-off id is a raw `false`). `ErrorInfo` is `{ error, code?, detail? }`:
  `error` is the English text, `code` an `ErrorCode`, and `detail` usually holds the raw OS or tool message.
  The deletion preflight refusal below supplies its own localized detail.
  `guarded()` in `src/main/ipc.ts` turns anything thrown into `{ ok: false }` (`describe`: `invalidLink`,
  `linkProblem` with the probe reason, else `unexpected` with the message as detail). Text without a code is still
  possible for some engine and pairing failures. An engine
  error status may carry none, and an unknown pairing-store refusal would be passed on as it is (`pairingRefusal`;
  `open()` has only the two refusals it maps today).
- Setup returns localized fixed codes for verification, space, write access, engine startup or a general setup failure. The update commands use `updateBusy`, `updateFailed` and `installVerification`. The renderer does not display native tool diagnostics for these commands.
- Codes live in `src/shared/errors.ts`: `ERROR_CODES` gives each code a kind (`fixed`, `detail`, `port`,
  `reason`) and `ERROR_TEXT` the English text of every code that is not a `reason` (a `reason` code's `error` is
  the reason token), from which main builds those failures. Engine and server error statuses carry the same
  `code` (with `detail` or `port`).
- Add and Settings save (`src/main/ipc.ts`) return `fail('chooseFolder')` for an unfixed destination, with
  English text `Choose a download folder`. Add checks both the selected folder and any derived playlist folder.
  A failed destination listing or a name allocation lookup error also returns `chooseFolder` before insertion.
  Only an intentionally uncreated playlist child can use an empty listing on `ENOENT`.
- Add also returns `chooseFolder` for destinations in the installer tree or of uncertain identity.
  A stored job pointing there fails before launch with the existing folder reason. Remove with File
  returns `folderNotFixed` and keeps the row. The Open Folder fallback requires a directory on disk.
  A missing, unreadable or non-directory target returns `folderGone` without opening a shell path.
- Remove with File keeps the row on `deleteFailed`. For a non-regular exact entry the detail is
  `The selected item is not a regular file`. The window translates the whole refusal in Arabic.
  Actual listing, lookup and removal errors retain their OS message, isolated in Arabic. An absent file
  (`ENOENT`), a short alias alone or a different case-only file clears only the row.
- For an unfixed stored folder, `openFolder` in `ipc.ts` returns `fail('folderNotFixed')` in any job state.
  `openFile` checks for a done job with a file name first (`notFinished` otherwise). Remove with File checks
  the folder only when deleting a done job's named file. `Queue.removeVerb` returns the failure through the
  `job` IPC handler and keeps the row. All three refusals return `{ ok: false, code: 'folderNotFixed',
  error: "Fetchly cannot use this download's folder" }`. The fixed code displays as `يتعذّر على Fetchly استخدام مجلد هذا التنزيل` in Arabic.
- The window turns them into text in one place, `src/renderer/src/errors.ts` (`errorText`, `statusMessage`,
  `noticeText`), through `S.errors` in English and Arabic; `reason` codes go through `S.reasons`. A code the
  window does not know, or one missing its detail or port, shows the text as it came (English, inside one isolate
  in Arabic).
  `tests/renderer/consumers.test.ts` checks that neither a `.tsx` file under `src/renderer/src` nor `banners.ts`
  reads `.error` or `.message`; another `.ts` helper is not scanned.
- A new user-visible error: add a code and its kind to `ERROR_CODES`, its English text to `ERROR_TEXT` (no
  `ERROR_TEXT` entry for a `reason` code), and its Arabic text to `S.errors` in `strings.ar.ts`. The bare save error of the download list keeps its
  `SAVE_FAILED_PREFIX` and is split by `saveErrorText`.

## 3. In the window

- Persistent banners (`src/renderer/src/banners.ts`): `engine`, `server`, `save`, `cutOff`, in a fixed order, with
  an optional action (`retryEngines`, `confirmStraysGone`). Rendered with `role="alert"`.
- One dismissible message banner (`role="status"`) for the start-up notice and action errors.
- Dialog errors: `<p className="error" role="alert">`.
- Every failed or skipped item carries a reason (`Job.reason`; playlist entries `private`, `removed`,
  `unavailable`), shown as "failed: ..." or "skipped: ...". No silent failures.
- Before sign-in, `composeExtras` (`src/main/extras.ts`) throws `ExtrasError(FOLDER_NOT_FIXED)` for an unfixed folder.
  The queue writes `Fetchly cannot use this download's folder; add the link again and choose a folder` to `Job.reason`.
  `queueLifecycle.ts` sends the failed job in `fetchly:changed`. The window's `reasonText` uses `S.reasons` to show
  `يتعذّر على Fetchly استخدام مجلد هذا التنزيل؛ أضف الرابط مرة أخرى واختر مجلدًا` in Arabic.
