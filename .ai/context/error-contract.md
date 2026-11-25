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

### Hand-off routes (A3)

`src/main/server/handoffRoutes.ts`; both are token routes, registered after the A1 routes. A route's own body check
runs after the server's checks and before the slot (`src/main/handoff.ts`) is asked. No error body names a field or
echoes a value.

`POST /v1/handoff` (limit `LARGE_BODY_LIMIT`, 512 KiB). Body: exactly `source`, `url`, `pageTitle`, `referer`,
`userAgent`, `candidates`, `cookies`.

| Answer | When |
|---|---|
| `200 { requestId }` | Accepted; the link is being read. `requestId` is 22 base64url characters |
| `400 bad_request` | A key missing or extra; `source` not `button` or `menu`; `url` empty, over 8192 UTF-16 units, not http(s), with userinfo or a control character; `referer` non-null for `button`, or not reducible (a query or fragment is dropped, not refused); `userAgent` not 1 to 512 printable ASCII characters; `pageTitle` empty, over 512 units or with a control character; `candidates` not `[]`; `cookies` not `null` (A4 and A5 relax the last two). `null` is accepted for `pageTitle`, `referer` and `userAgent` |
| `429 busy` | The slot is taken; the app window is shown |
| `503 not_ready` | No queue yet |

`POST /v1/handoff/result` (limit 64 KiB). Body: exactly `{ requestId }` (else `400 bad_request`).

| Answer | When |
|---|---|
| `200 { state: 'pending' }` | The slot still exists and has no outcome |
| `200 { state: 'done', outcome, message }` | Final |
| `404 unknown_request` | Unknown id, an id more than 330 s after its `done`, an id made by another pairing, or after an app restart (results live in memory) |

Outcomes the app produces (`OUTCOMES`, `src/shared/protocol.ts`): `opened` (the dialog was shown, not that a job was
added), `app_busy` (the window declined: the app's own add dialog, or the install screen, was showing), `app_unresponsive` (no acknowledgement
within 10 s, the window went away before showing the dialog, or the app quit), `protected`, `login_required`
(`message` is `sign in needed`) and `probe_failed`. `no_video` and `login_expired` are in the list but not produced yet
(A4, A6). `message` is `''` except for `login_required` and `probe_failed`.

The `probe_failed` `message` takes this path (X19): `safeMessage` (`src/main/handoff.ts`) gives the probe's reason
(`ProbeError.reason`) only when `isAppReason` (`src/main/probe.ts`) says it is word for word one of Fetchly's own fixed
texts; anything else gives `could not read the video information` (`UNREADABLE`). The test is `===`, with no trim, case
fold or normalisation, so no tool text leaves the app: yt-dlp's last error line, a host, a video id, a path or a query
all give `UNREADABLE`. The result entry holds the message, the route returns it as `200 { state: 'done', ... }`, and the
server writes that JSON. The fixed texts, and where each comes from:

| Text | Source |
|---|---|
| The reasons of the `RULES` rows: `protected`, `login required`, `unavailable in region`, `private`, `removed`, `disk full`, `cannot write to folder`, `unsupported site` | `RULE_REASONS` (`src/main/ytdlp/parse.ts`, built from `RULES`, so a new row is included); `PROTECTED` and `LOGIN_REQUIRED` name the first two |
| `download failed` | `GENERIC_FAILURE` (`parse.ts`): `classifyError` when no `ERROR:` line has a message |
| `yt-dlp stopped before it could read the link. Try again.`, `could not read the video information`, `timed out reading the link`, `yt-dlp is not installed` | `STOPPED_EARLY`, `UNREADABLE`, `TIMED_OUT`, `NOT_INSTALLED` (`src/main/probe.ts`) |
| `could not reach the server`, `this link is a web page, not a file` | `UNREACHABLE`, `WEB_PAGE` (`probe.ts`): the plain-file request |
| `server answered N`, N from 100 to 999 | `serverAnswered(status)` (`probe.ts`); `isAppReason` accepts exactly `/^server answered [1-9][0-9]{2}$/`. N is the one value chosen outside Fetchly (the status the site sent) |

A tool line that is exactly one of these texts passes, since what reaches the page is then Fetchly's own text.
`unsupported site` is on the list although `probeUrl` never throws it (a link yt-dlp calls unsupported is tried as a
plain file). A thrown value that is not a `ProbeError` also gives `UNREADABLE`. `protected` and `login required` never
pass through `safeMessage`: they become their own outcomes. The checks that came first (a string, at most 300 UTF-16
units, no control or bidi character, no `://`, none of `/ \ ? # & = %`) stay in front of the list as defence in depth.

The app's own add dialog is not filtered: `linkProblem` (`describe`, `src/main/ipc.ts`) still carries the raw
`ProbeError.reason`, tool text included, to the renderer. The guard spec `tests/guards/probeReasons.test.ts` checks each
`new ProbeError(...)` and `killOnce(...)` in the `.ts` files under `src/main/`. Its argument must be one of the nine named
constants (`STOPPED_EARLY`, `UNREADABLE`, `TIMED_OUT`, `NOT_INSTALLED`, `UNREACHABLE`, `WEB_PAGE`, `GENERIC_FAILURE`,
`PROTECTED`, `LOGIN_REQUIRED`), a `serverAnswered(...)` call, a `?:` or `??` whose branches are such forms, or, for
`new ProbeError(...)` only, one of three pinned dynamic sites, each declared once and used once. The other `RULES` texts
reach a `ProbeError` only through `classifyError`'s site. So an
honest mistake fails the test instead of silently falling to `UNREADABLE`. It need not catch deliberate obfuscation
(amendment 4, AM4-4; listed in `TODO.md`). It is not a security boundary; `isAppReason` in `safeMessage` is.

The extension turns these answers into toasts (`extension/src/lib/handoff.ts`, by status and token together, never by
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

A `probe_failed` toast shows `message` under its title only when it is 1 to 300 units with no control or bidi
character; an outcome outside `OUTCOMES` is `mismatch`.

Inside the extension the worker also answers the content script's poll with `pending`, `done`, `stop` or `wait`;
that is not a wire reply. See `critical-modules.md`, section 1.

## 2. IPC (renderer-facing)

- Every handler returns `Result<T>` = `{ ok: true, value }` or `{ ok: false, error: string }`
  (`src/shared/types.ts`). `guarded()` in `src/main/ipc.ts` turns anything thrown into `{ ok: false }`.
- `error` texts are English constants in `ipc.ts` (`BAD_REQUEST`, `statusText`, `describe`). The renderer shows
  them as they are, except job reasons, which `reasonText` translates through `S.reasons` (keyed by the English
  text). A new user-visible error that is not a job reason is therefore not translated: see `TODO.md`.

## 3. In the window

- Persistent banners (`src/renderer/src/banners.ts`): `engine`, `server`, `save`, `cutOff`, in a fixed order, with
  an optional action (`retryEngines`, `confirmStraysGone`). Rendered with `role="alert"`.
- One dismissible message banner (`role="status"`) for the start-up notice and action errors.
- Dialog errors: `<p className="error" role="alert">`.
- Every failed or skipped item carries a reason (`Job.reason`; playlist entries `private`, `removed`,
  `unavailable`), shown as "failed: ..." or "skipped: ...". No silent failures.
