# Local server protocol and IPC conventions

Fetchly has no hosted API. It has two internal interfaces: the loopback HTTP server the browser extension calls,
and the IPC bridge the window calls. See `.ai/context/error-contract.md` for errors.

The initial `snapshot` and all `fetchly:changed` events use `rendererSnapshot`. Stored browser
`referer` and `userAgent` values are null on this bridge. Only main retains the original header
values for tool requests and persistence. The job URL still supports thumbnail matching.

## Loopback server (protocol 1)

Source of truth: `src/shared/protocol.ts` (constants, formats, error tokens) and `src/main/server/`. Design and
planned routes: the frozen `docs/superpowers/plans/2026-11-22-phase2-architecture.md`, section 3.

- Address: `127.0.0.1:<port>`, default 38917, configurable 1024 to 65535 in Settings.
- Versioning: the path prefix `/v1/` and `PROTOCOL = 1`, returned by `/v1/pair` and `/v1/status`.
- Every request: `POST`, `Content-Type: application/json` (optionally `; charset=utf-8`), a `Content-Length`,
  exactly one `Host` equal to `127.0.0.1:<port>`, and an `Origin` of the form `chrome-extension://<32 letters a-p>`.
  No `Transfer-Encoding`, no duplicated `Host`, `Origin`, `Authorization` or `Content-Type`.
- Auth: `Authorization: Bearer <token>` on token routes; the token is 43 base64url characters.
- Bodies: a JSON object with exactly the documented keys, strict UTF-8, no BOM. Limit 64 KiB
  (`BODY_LIMIT`); `LARGE_BODY_LIMIT` (512 KiB) is used by `/v1/handoff` and reserved for `/v1/logins`.
- Responses: JSON, `Cache-Control: no-store`, `Connection: close`. No CORS headers; `OPTIONS` is refused.
- Rate limit: 300 requests per 60 s per pairing, on token routes.

| Route | Auth | Body | Answer |
|---|---|---|---|
| `/v1/pair` | none | `{ code, label }` | `{ pairingId, token, protocol, appVersion }` |
| `/v1/hello` | none | `{ pairingId, nonce }` | `{ proof }` |
| `/v1/status` | token | `{}` | `{ app: 'fetchly', protocol, appVersion, engine }` |
| `/v1/unpair` | token | `{}` | `{}` |
| `/v1/handoff` | token | `{ source, url, pageTitle, referer, userAgent, candidates, cookies }` | `{ requestId }` |
| `/v1/handoff/result` | token | `{ requestId }` | `{ state: 'pending' }` or `{ state: 'done', outcome, message }` |

A regular `button` sends the tab URL, a null top-level `referer` and an array of 0 to 20 candidates in selection
order. A YouTube preview in the full edition also uses `button`. The worker builds a watch URL from the
selected video ID and sends no page title, Referer, user agent, stream candidates or cookies. A `menu` sends the clicked link or media URL, may include a reduced frame/page Referer and requires
`candidates: []`. A button requires `cookies: null` (even an empty array is invalid). A menu accepts
`null` or an array of 0 to 300 cookies. Every element must pass `isWireCookie` in `src/shared/protocol.ts`.

A wire cookie has exactly eight fields. `name` and `value` use printable ASCII, exclude semicolons and
together contain 1 to 4096 characters. The name also excludes equals signs. `domain` is at most 255
characters, with lowercase ASCII letters, digits, underscores or hyphens in each dot-separated label.
A leading dot is allowed only for a domain cookie. `path` starts with a slash and contains at most 1024
printable ASCII characters including that slash. `hostOnly`, `secure` and `httpOnly` are booleans.
`expires` is null for a session cookie or a nonnegative safe integer in Unix seconds.

`checkedCookies` in `handoffRoutes.ts` rejects the whole hand-off for a malformed list, an invalid
element or a count over 300. The route returns `BAD_REQUEST` and `server.ts` writes
`400 { error: 'bad_request' }` through `sendJson`. For a valid list, `cookiesFor(link, list)` keeps only
cookies matching the hand-off URL's host, path and secure scheme, in order. An empty match is `[]`.
The server enforces the 512 KiB hand-off body limit before these checks.

Each candidate is a JSON object with exactly these keys.

| Key | Accepted value |
|---|---|
| `url` | HTTP(S) string, 1 to 8192 UTF-16 units, no userinfo or characters matched by `CONTROL` |
| `kind` | `file`, `hls` or `dash` |
| `referer` | `null` or an HTTP(S) string accepted by `reduceReferer`, at most 2048 units before and after reduction to origin and path |
| `contentType` | `null` or 1 to 255 printable ASCII characters (space included) |
| `size` | `null` or a nonnegative safe integer in bytes. The extension uses Content-Length for 200 and the total in Content-Range for 206 |

`checkedCandidates` in `handoffRoutes.ts` rejects the whole hand-off on any invalid element. The route returns
`400 { error: 'bad_request' }` through `server.ts` (`sendJson`). The server enforces the 512 KiB body limit
first (`refuse` writes `413 { error: 'too_large' }`). Duplicate URLs and excluded hosts pass shape validation.

A menu probes only the clicked link. It tries without cookies first and can make a second, signed-in pass.
For a button, `createResolver` (`src/main/fallback.ts`) gives the page and up to three
ranked candidates one shared 100 s, including tool-gate waits. The acknowledgement and polling deadlines are
separate. When the resolver ends with `NoVideo`, the slot stores the result and the result route returns
`200 { state: 'done', outcome: 'no_video', message: 'no downloadable video found on this page' }` through
`sendJson`. Outcome precedence and toasts are in `.ai/context/error-contract.md`.

Pairing flow: the user opens a code in **Settings → Browser** (`<port>-<code>`, 5 minutes) and types it into
the extension, which calls `/v1/pair` once and keeps the token. The server proof answered by `/v1/hello` is
`HMAC-SHA256(proofKey, "fetchly-hello-v1\n<pairingId>\n<port>\n<nonce>")` (`helloInput`), where `proofKey` is
`HMAC-SHA256(token, "fetchly-server-proof-v1")` (`PROOF_KEY_LABEL`) and the nonce is 43 base64url characters
chosen by the client. By design (decision D6 in the architecture plan) the extension checks a fresh proof before
it sends the token.

Adding a route: register it in `routes.ts` (paths are unique; `register` throws on a duplicate), add its body
check with exact keys, add any new error token to `ErrorToken`, update this file and `tests/server/`. This is a
sensitive change (`src/main/server/AGENTS.md`). The A3 routes come from `a3Routes` (`src/main/server/handoffRoutes.ts`)
and are registered after the A1 routes in `src/main/index.ts`.

The full edition accepts `fetchly:preview { videoId }` from the top frame only. The tab and sender must
share an allowed HTTPS YouTube origin. The exact 11-character ID is the only input besides the message type.
The store edition rejects this message. Both ordinary clicks and previews share one per-tab throttle.

For media grids and direct embedded videos, Full can send `fetchly:media { mediaUrl }` on a trusted
click. The worker uses the value only to select an exact recent browser observation in the same tab,
frame, document and navigation epoch. A redirected player keeps its first address, so the value can match either
the observed URL or an address the browser saw redirected to it. Redirect associations expire with the observation
or on a change of navigation epoch. A fresh response alone renews only its own URL.
If no record matches an `http` value, the worker tries `https` only when the browser identifies the sending frame
as HTTPS. A match sends the observed URL via the existing handoff route without page metadata, cookies or other
candidates. To keep the viewing page private, this exact selection always sends `referer: null`, even if the
worker observed a Referer during a redirect. Servers that require that header may refuse the download.
An eligible URL missing from the observations
reports `mediaUnavailable` and sends nothing to the desktop. An unsupported selector (including a
blob in a grid), excluded segment, subtitle or key path, excluded host or selector of 4097 to 8192 UTF-16 units returns `badLink` without
reading candidates. For longer HTTP(S) sources the content script
omits the exact-player control. Neither case falls back to the parent page. Store rejects the
media message and retains a single page action.

For ordinary actions a content script sends `fetchly:handoff {}` and `fetchly:poll { requestId }` to the
worker, which answers a poll with `pending`, `done`, `stop` or `wait`; the worker sends `fetchly:track { requestId }`
and `fetchly:toast { toast }` to frame 0 of the tab. Exact keys, senders and limits: `.ai/context/critical-modules.md`,
section 1.

### The extension's side (`extension/src/lib/client.ts`)

Rules: `extension/AGENTS.md`. Design: the frozen `docs/plans/2026-11-23-phase2-a2-*.md` (pairing) and
`docs/plans/2026-11-2*-phase2-a3-*.md` (hand-off). Only the service worker calls the client; the content script
reaches the app through the worker's `fetchly:handoff`, `fetchly:preview` and `fetchly:poll` messages.

- Pairing: the popup's code is normalized in the service worker before anything is sent
  (`normalizePairingString`, `lib/pairingInput.ts`: trimmed, ASCII letters upper-cased, and after the first `-`
  the letter O read as 0 and I or L as 1), then parsed with the shared `parsePairingString`
  (`src/shared/protocol.ts`). `pair(port, code, label)` calls `/v1/pair` once; the service worker stores the record
  (`lib/messages.ts`).
- Every later call (`call(path, body)`): read the record, send `/v1/hello` with a fresh 32-byte nonce, verify the
  proof with WebCrypto, then send at most one request with the bearer token. A proof older than 5 s on either
  clock, or one checked after a wall clock that went backwards, is not used (`stale_proof`); the request is not
  made.
- Each fetch: `credentials: 'omit'`, `cache: 'no-store'`, `redirect: 'manual'`, `referrerPolicy: 'no-referrer'`,
  aborted after 5 s (headers and body together). At most 64 KiB of a response is read; more counts as not JSON. A
  request body over its path's limit (`BODY_LIMIT`, or `LARGE_BODY_LIMIT` for `/v1/handoff`, set by the worker)
  is `too_large_local` and is not sent.
- A failed `call` or `callWith` is a `CallResult` kind (`pair` returns a `PairResult`), not a throw (only a
  programming error throws a fixed text: a path that may not be requested or a body that is not JSON; `pair` also
  throws on a port that is not a server port): `not_paired`, `storage_blocked`, `app_not_running`, `wrong_program`
  (hello was not a valid proof), `unpaired` (hello answered `unknown_pairing`), `stale_proof`, `too_large_local`,
  `wrong_shape` or `refused` with the status and error token.
- Of the client's methods only `call` deletes the stored record, and only on `401 bad_token` or `403 bad_origin`
  after a right proof. Outside the client, Unpair removes it (`messages.ts`) and a read drops a record of another
  shape (`store.ts`).
- No retry (`client.ts`, E8e): a request is sent at most once. The popup shows the state and the user presses Check
  again. A hand-off POST is never sent again; only its result is read again: frame 0 sends `fetchly:poll` to the
  worker 2 s after each reply, and the worker makes at most one `/v1/handoff/result` call per accepted poll (a
  throttled `wait` makes none). Polling ends at `done`, at a final `stop`, at the fourth recoverable failure in a
  row, at 120 s, at `pagehide`, or when a new `track` replaces the run (`contentModel.ts`). The worker allows one
  hand-off per tab per 3000 ms and one poll call per tab in flight, at most one per 1000 ms (`handoff.ts`).

## IPC (window to main)

- Channel names: `fetchly:<method>`, one per `FetchlyApi` method (`src/shared/types.ts`). Push channels:
  `fetchly:changed`, `fetchly:installProgress`, `fetchly:status`, `fetchly:handoff` (no payload: a hand-off is ready to
  take). The four hand-off invoke members, `handoffTake`, `handoffShown`, `handoffDeclined` and `handoffClose`, return
  raw values (`HandoffOffer | null`, `boolean`), not `Result`, like `snapshot` and `pairings`.
- Most calls return `Promise<Result<T>>` (the exceptions return the raw value); nothing throws across IPC.
- Arguments are `unknown` in main and validated there; the renderer is not trusted.
- A foreground `probe(url, token)` accepts a positive safe integer. Only the
  active window check can supply `previewProbe(token)`, which returns a title
  and thumbnail or null. `cancelProbe(token)` only aborts the matching check.
  The one-argument probe and browser hand-offs do not share this cache. A
  session can keep up to 12 matching YouTube media results for 60 seconds.
  Additional query parameters, fragments and credentials disable this path.
- `previewTheme(theme)` changes the window appearance without a settings write.
  Passing null restores the currently saved theme.
- `installBinaries()` requires the current main frame and zero arguments. Setup returns fixed error codes for localized recovery.
- `checkUpdates()`, `downloadPortable()`, `updateComponents()` and `updateYtDlp()`
  require the current window's main frame and zero arguments. Main owns the
  release offer, asset URL, version, checksum and native folder selection.
  The offer state `preview` carries only the version of a newer beta. It grants no download.
  A new check replaces any previous offer. A successful save consumes it.
  Each command returns a typed Result. A concurrent call fails with `updateBusy`.
  Unhandled update errors map to `updateFailed` without forwarding tool diagnostics.
- Only the current window's main frame can call `retryFailed()` and `reviewRecovery()`. Neither accepts arguments.
  Main selects failed jobs for retry. Recovery status is absent, `available` or `unavailable`. When available,
  main opens one native review at a time. Recovery paths and records stay in main.
- Pattern for a new channel: `.ai/context/code-patterns.md`, "IPC channel".

### Local video playback

`fetchly:dockPlayback(jobId | null)` requires the live window's main frame. Main
checks the single argument. A job ID can open a source only in the expanded
Dock. Null revokes the current source, including after a window restore. The
handler uses `Result<string | null>` and returns a fixed failure on rejection.

The renderer passes a job ID. Main looks up a completed video, validates its
local folder, file identity and bounded container metadata, and creates a
temporary `fetchly-video://local/` URL for the video element. Never persist or
log this URL. The HTML media policy permits only this scheme. Its [Electron
protocol registration](https://www.electronjs.org/docs/latest/api/protocol)
enables streaming and leaves CSP bypass, service workers and Fetch API access
disabled. No browser extension permission or loopback server route is involved.

The handler accepts GET and HEAD for that one URL, supports one byte range
per request and disables caching. Reads use a checked file descriptor and
bounded chunks. Revoking the source aborts pending reads. A second selection
supersedes the first. Leaving expanded mode, closing the player, hiding the
window through Close or quitting releases the source.

### Library media operations

`fetchly:mediaTask` uses the normal handler registration and `Result<MediaReply>` envelope. Only the current main frame can send one strictly shaped request. Preload unwraps success and maps a rejected sender to a fixed failure. A renderer supplies an operation ID, a link, selected indexes or a completed job ID. It cannot choose a writable file path or pass encoder flags. Progress is best effort and carries the operation ID and an integer percentage.

One operation runs at a time. Cancel aborts matching work. Forget also clears the matching selection, inspected identity and reveal target. Reset aborts the operation and drops all three. Saving a clip requires the same operation, source and inspected identity. Local identity covers volume, file ID, size and modification and change times. Remote identity covers final URL, size, validator when available and the first 16 KiB. A server without a reliable validator can change later bytes without detection. The identity stays in main-process memory.

Remote inspection and saving each reserve a temporary queue slot after schedule checks. The folder dialog holds no slot. A full queue returns `capacity` without starting another transfer. The relay serializes pacing across concurrent seeks and resamples the current slot allowance during long waits. Success, cancellation and failure release the slot. This is admission and byte pacing, not a wire-level traffic guarantee.

### Destination and clock contracts

`previewFolder({url,probe,handoffId})` returns the saved destination, match, index, confirmation policy and playlist child without filesystem writes. A browser request uses the acknowledged main-process offer. It never consumes the offer or exposes request headers. `add` requires `folderChoice: {mode,confirmed}`. Main validates the current selection, checks the current confirmation policy and recomputes suggestions. Manual overrides still go through the usual reserved-folder and collision checks. New enabled rule targets and matched output directories use a temporary exclusive write test. Filesystem retargeting after the last check remains possible.

The local preview carries an optional `channelId` on media and playlist probes from supported HTTPS YouTube
hosts. Use the top-level channel identity only. The file variant never accepts that field. A valid ID starts
with `UC` followed by 22 ASCII letters, digits, hyphens or underscores. It is an exact, case-sensitive
suggestion key, never authority to create or open a directory. The saved rule order resolves competing
matches. An acknowledged browser offer uses main's stored probe, regardless of the renderer copy.
The renderer writes the ID to the clipboard only on an explicit click. There is no channel lookup request.

`status().schedule` describes the current limit and admission state. Clock updates use the status channel. Save requests may omit the three new fields to preserve current values. An explicit empty list or null clears the corresponding policy.
