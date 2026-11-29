# Local server protocol and IPC conventions

Fetchly has no hosted API. It has two internal interfaces: the loopback HTTP server the browser extension calls,
and the IPC bridge the window calls. Errors for both: `.ai/context/error-contract.md`.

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

A `button` sends the tab URL, a null top-level `referer` and an array of 0 to 20 candidates in selection
order. A `menu` sends the clicked link or media URL, may include a reduced frame/page Referer and requires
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

Extension messages (not HTTP): a content script sends `fetchly:handoff {}` and `fetchly:poll { requestId }` to the
worker, which answers a poll with `pending`, `done`, `stop` or `wait`; the worker sends `fetchly:track { requestId }`
and `fetchly:toast { toast }` to frame 0 of the tab. Exact keys, senders and limits: `.ai/context/critical-modules.md`,
section 1.

## IPC (window to main)

- Channel names: `fetchly:<method>`, one per `FetchlyApi` method (`src/shared/types.ts`). Push channels:
  `fetchly:changed`, `fetchly:installProgress`, `fetchly:status`, `fetchly:handoff` (no payload: a hand-off is ready to
  take). The four hand-off invoke members, `handoffTake`, `handoffShown`, `handoffDeclined` and `handoffClose`, return
  raw values (`HandoffOffer | null`, `boolean`), not `Result`, like `snapshot` and `pairings`.
- Most calls return `Promise<Result<T>>` (the exceptions return the raw value); nothing throws across IPC.
- Arguments are `unknown` in main and validated there; the renderer is not trusted.
- Pattern for a new channel: `.ai/context/code-patterns.md`, "IPC channel".
