# Fetchly Phase 2, Component A5: One-shot cookies

> **For agentic workers:** tests first (tests lane), then the sensitive lane. Workers run only the specs they touch and
> never commit. Any deviation from this plan: stop and report.

**Revision:** r4, FROZEN 2026-11-29 (critique rounds 1 to 3 applied; see the three disposition tables).

**Contract:** `docs/superpowers/plans/2026-11-22-phase2-architecture.md` ("the frozen plan"), `docs/plans/2026-11-24-phase2-a3-handoff.md`
("A3") and its amendments 1 to 5, and A4's frozen plan `docs/plans/2026-11-25-phase2-a4-media-fallback.md` ("A4", on
branch `claude/phase2-a4-108a51`). None is edited. C-numbers mark where this plan is more specific. No `Outcome`, error
token or wire type is added; `Handoff.cookies` and `WireCookie` already exist in `src/shared/protocol.ts`.

**Class:** SENSITIVE (frozen §6). Lanes: tests, then sensitive, then review-sensitive (Codex, the review of record).
**Review rule:** `AGENTS.md` and `src/main/server/AGENTS.md` ask for the owner's line-by-line review of
`src/main/server/**`, `src/shared/protocol.ts` and `extension/src/**`, all of which A5 changes. The owner's standing
decision, relayed by the orchestrator for Phase 2 on 2026-11-29, replaces that review with the Codex review-sensitive
pass; the orchestrator records the deviation in `TODO.md`. The PROVISIONAL items (section 12) are decided by the
orchestrator for the owner.

**Base and A4 dependency.** Planned against `main` at `30b0a2f` plus A4 as committed on `claude/phase2-a4-108a51`
(`8b19181`). A4 is not merged. **Neither the tests lane nor the implementation starts before A4 merges**; A5's branch is
cut from `main` after that merge, and the first task re-checks this table against the merged code before any spec is
written. A5 relies on these A4 symbols, unchanged in meaning (round 1 verified each against `8b19181`):

| A4 symbol | Where | What A5 does with it |
|---|---|---|
| `createResolver(deps)` and its page step (`menu` and `button`) | `src/main/fallback.ts` | Both page calls go through `runPasses` (C11). |
| `ResolverDeps.probe(url, headers, signal, acceptFinalUrl?)` | `fallback.ts` | Gains an optional fifth parameter `signIn?: ProbeSignIn` (C12). The existing three- and four-argument calls are unchanged. |
| `Resolution { url, referer, probe }` | `fallback.ts` | Gains `pass: 1 \| 2` (A4 §5: "A5 adds fields"). |
| `HandoffDeps.resolve(h, signal)`, `Live`, `peek`, `StoredHandoff` | `src/main/handoff.ts` | `resolve` gains a third parameter, the cookie getter (C8). The function `createResolver` returns takes it as an optional third parameter defaulting to `() => null`, so A4's two-argument calls still compile. |
| `toolFailure(e)` | `src/main/probe.ts` | Unchanged; C17 keeps its answer without a marker (DR1). |
| `ProbeOptions.acceptFinalUrl` | `probe.ts` | Honoured by the manual redirect loop (C16). |
| `index.ts` composition of `createResolver` | `src/main/index.ts` | The `probe` dependency maps the fifth parameter to `probeUrl` (C12). |

Any difference at the re-check (name, parameter order, meaning): stop and report; the plan is amended, not worked around.
The re-check also lists, by file and line, every A4 spec whose `resolve` stub or `Resolution`/`peek` shape assertion the
A5 type changes break (section 9, "Specs edited for type changes").

## Critique r3 disposition

Round 3 (the last) was one fresh re-checker (implementation readiness) given every earlier findings file. It found every
round-1 and round-2 BLOCKING item closed except part of K1. A parallel Codex read-only critique stopped on a tool error
before reviewing and is not counted. The orchestrator applied the fixes below and checked them by grep against `main`
(`HandlerDeps` typed literals; `createQueueLifecycle({...})` literals); it froze the plan under the owner's standing
delegation instead of a fourth round.

| Item | Result | Where |
|---|---|---|
| R3-1 (B) `tests/queueLifecycle.test.ts` literals lack the required `retainOneShot` | FIXED | Section 9 "Specs edited for type changes" |
| R3-2 (B) `tests/ipcPairing.test.ts` typed `HandlerDeps` literal lacks `oneShot` | FIXED | Section 9 "Specs edited" and the run list |
| R3-3 C31 guard only checks that the three functions are called | FIXED | C31: each call is its property's initialiser; one shared `oneShot` |
| R3-4 where `tools.shared` wraps the probe | FIXED | C31: around the `probeUrl` dependency |

## Critique r2 disposition

Findings files: `a5-critique/r2-{recheck,codebase-details}.md`. All ten round-1 BLOCKING items were found CLOSED.
Q = re-checker, K = codebase details.

| Item | Result | Where |
|---|---|---|
| Q1 (B) no spec covers the `index.ts` wiring | FIXED | New `src/main/logins/wiring.ts` (C31) with unit rows, plus guard `tests/guards/a5Wiring.test.ts` on `index.ts` |
| K1 (B) specs and fixtures broken by the type changes | FIXED | Optional resolver getter (A4 table); section 9 "Specs edited for type changes" |
| K2 `pass === 2`, `Array.isArray` | FIXED | C9, C19 |
| K3 playlist refusal error and place | FIXED | C19 |
| K4, Q4, Q5 `current`, rebuilt-queue rows | FIXED | C21, section 8, section 9 |
| K5, Q7 media spawn throw | FIXED | C24 |
| Q2 sweep and mkdir failures | FIXED | C29 |
| Q3 pass-2 check order, getter call count | FIXED | C12 |
| Q6 `ctx.extras` null | FIXED | C24 |
| Q8 §6 wording | FIXED | §6 |
| Q9 `cookieRunArgs` exact | FIXED | C19a |
| Q10 `toWireCookies` never throws | FIXED | C6 |
| Q11 `clear()` | FIXED (removed) | C21 |

## Critique r1 disposition

Findings files: `side-session-notes/<orchestrator>/a5-critique/r1-{codebase-details,implementation-readiness,design}.md`.
R = readiness, D = design, K = codebase details.

| Item | Result | Where |
|---|---|---|
| R1 (B) cookie-file API | FIXED | C18: synchronous, `deps` shape, partial-write cleanup, run order; C24 option; T row "stop right after start" |
| R2, K2 (B) file lifetime on `error` and late `close` | FIXED | C18 lifetime rules; T rows |
| R3 (B) probe options | FIXED | C12 `ProbeSignIn`, C16, C17, C18 |
| R4 (B) `safeReason` input | FIXED | C17: same evidence string; fail closed |
| R5, D9 (B) `retain` from an old queue | FIXED | C21: only the current queue |
| R6 (B) frozen acceptance rows | FIXED | Section 9, `fake-ytdlp.mjs` |
| D1 (B) host-only cookies in yt-dlp's jar | FIXED (residual, wording) | C18 note, §6, §11, manual row |
| D2 (B) cookies on ffmpeg's argv | FIXED (mitigation + residual) | C19a, §6, §11, manual row |
| K1 (B) unnamed plumbing | FIXED | Section 3 rows |
| R7, D7 private video / 403 direct file | FIXED | C12 (c), C12 note, DR6, T rows |
| R8, R9, D4 abort, holders | FIXED | C8, C11, C12 |
| R10 `;` and `=` | FIXED | C1 |
| R11, R12, K11 boundary rows, host forms | FIXED | C1, C15, section 9 |
| R13 plain-file end | FIXED | C26, C27 |
| R14, D5 throw text, fail closed | FIXED | C17, C18 |
| R15 tests lane after A4 | FIXED | Header |
| D3 config and cache | FIXED | C19a |
| D6 `-J` leak | FIXED | Section 9 |
| D8 A6 shape | FIXED in part | `pass: 1 \| 2`; `ProbeSignIn.tools`; plain-file guard `origin`. A6's time budget: §5 A5↔A6 note, not built here. |
| D10, K9 row 0b edit | FIXED (dropped) | C14 |
| D11 residuals | FIXED | §6, §11 |
| K3 args before the file | FIXED | C18 args builder |
| K4 extension order | FIXED | C5 |
| K5 superseded A3 specs | FIXED | Section 9 |
| K6 DR5 citations | FIXED | DR5 |
| K7 api-conventions, engine.ts | FIXED | DR3, section 10 |
| K8 review rule | FIXED | Header |
| K10 sync write | FIXED | C18 |

## 1. Scope

**In**
- `cookies` on a `menu` hand-off: read by the extension (`chrome.cookies.getAll({ url })`), checked at the route.
- Probe passes 1 and 2 (frozen §5 passes table); `Resolution.pass`; the pass-2 playlist rule.
- New `src/main/logins/`: `cookiesFor.ts`, `cookieFile.ts`, `safeReason.ts`, `oneShot.ts`, `passes.ts`.
- The cookie file for yt-dlp probes and runs; the file probe's manual redirect loop with a per-hop `Cookie` header.
- `usesYtdlp(job)`, plain-file mode in `MediaEngine`, `plainFileArgs`.
- A5's sign-in step (replaces A3's `noSignIn`), the cookies-gone rule, `oneShotLogin: true` set in `add`.
- The `tmp/` sweep. Two fixed texts in `TEXTS`, with EN and AR strings.

**Out**
- Stored logins, pass 3, `/v1/logins`, `login_expired`, "Use my login for this site" (A6).
- Cookies on `button` hand-offs and on candidates (A4: candidates never get a cookie pass).
- Cookies for aria2 in any form; reading browser cookie databases; any app-side expiry rule (Q13, N42).
- Any change to `jobs.json`, `settings.json` or `pairing.json` shape or version (section 7).
- `ytdlp/parse.ts` and its `RULES` (N40 is answered without editing it: C17).
- The pasted-link probe (no cookies: pass 1 only, exactly as today).

## 2. Drift against the frozen plans (recorded here, not edited there)

| # | Frozen text | This plan | Decision |
|---|---|---|---|
| DR1 | §5 `safeReason`: "the reason is a fixed `RULES` output ... or 'download failed (details hidden ...)'" | Only the classifier's text is rewritten. The run's own fixed texts (`STOPPED_EARLY`, `TIMED_OUT`, `NOT_INSTALLED`, `UNREADABLE`, the file probe's texts) are kept: they hold no tool text (C17). So `toolFailure` keeps its answer with no marker (A4 §5 asked for that). | A5-Q1 |
| DR2 | A3 N1 / A4 DR2: a `menu` slot is `probing` at most 55 s | With pass 2, up to 2 × 55 = 110 s; with the 10 s ack, 120 s, the poll stop (Q18). The tab can show "still working" although the dialog opened. | A5-Q2 |
| DR3 | §6 files touched, A5 row | Adds `extension/**`, `ipc.ts`, `handoff.ts` (N41), `fallback.ts`, `server/handoffRoutes.ts`, `shared/protocol.ts`, `extras.ts`, `appReason.ts`, `engines/engine.ts`, the renderer string files, `logins/passes.ts`, `tests/fakes/fake-ytdlp.mjs`, `docs/api-conventions.md`. `ytdlp/parse.ts` is **not** touched (N40, C17). | none |
| DR4 | §3 Cookie scope: the one-shot set is "what the browser would send to the hand-off `url`" | Main enforces it too: the route keeps `cookiesFor(url, cookies)` only (C3). | none |
| DR5 | Frozen §5 "Other shared types": "A5 and A6 do not change the queue for it"; A3 3.4 "Later components": "Neither edits `headersFor`, `composeExtras` or the queue"; A3 "A3↔A5" table: "The queue and `composeExtras` do not change (DV9)" | `Queue.add` gains an optional `onLoneJob(id)` callback (and `QueueLike.add` in `ipc.ts` with it), so the cookies are held before the job can start (C20). `RunExtras`, `extrasFor`, `composeExtras` and `commit` are unchanged. `engineOf`, `retune` and `restartVerb` change by frozen §5 "Engine choice" itself. | A5-Q3 |
| DR6 | §5 passes table, pass 2 "Runs when": "pass 1 was yt-dlp `login required` or its `probeFile` failed with anything but 'could not reach the server'" | A third trigger: pass 1's yt-dlp failed with an `HTTP Error 401` or `403` line (C12 c). yt-dlp's generic extractor reads a direct link itself; a gated file that answers 401 or 403 never reaches `probeFile`, so without it the headline case (a login-gated file) never tries the cookies. | A5-Q8 |

## 3. Files

| File | Change |
|---|---|
| `src/shared/protocol.ts` | `isWireCookie(v)`; `COOKIE_PAIR_MAX` 4096, `COOKIE_DOMAIN_MAX` 255, `COOKIE_PATH_MAX` 1024 (C1). Types unchanged. |
| `src/main/server/handoffRoutes.ts` | `cookies` check and filtering (C2, C3). |
| `src/main/logins/cookiesFor.ts` (new) | `cookiesFor(url, cookies)`, `cookieHeader(cookies)` (C15). Pure. |
| `src/main/logins/cookieFile.ts` (new) | `netscape(cookies)` (pure); `createCookieFiles(dir, deps)` (C18, C29). |
| `src/main/logins/safeReason.ts` (new) | `safeReason(evidence)`, `safeClassify(stderr)` (C17). |
| `src/main/logins/passes.ts` (new) | `runPasses(...)` (C11 to C14). |
| `src/main/logins/oneShot.ts` (new) | `createOneShot()`, `oneShotSignIn(store)` (C21, C22). |
| `src/main/appReason.ts` | Two `TEXTS` keys and their exports (C30). |
| `src/main/probe.ts` | `ProbeError.fromFile`; `ProbeSignIn`; `ProbeOptions.signIn`, `cookieFiles`; `run` takes an args builder and the cookies; the cookie file; the manual redirect loop (C16 to C18). |
| `src/main/ytdlp/args.ts` | `cookieRunArgs(path)` (C19a); `plainFileArgs(o)` (C25); `probeArgs`, `heightProbeArgs` and `DownloadOptions` take an optional cookie path. |
| `src/main/fallback.ts` | Page step through `runPasses`; `ResolverDeps.probe` fifth parameter; `Resolution.pass`; the returned function's third parameter (C11, C12). |
| `src/main/handoff.ts` | `Live.cookies`; `resolve` gets the getter; `StoredHandoff.oneShotCookies`; `PLAYLIST_SIGN_IN` mapping (C8 to C10, C14). |
| `src/main/ipc.ts` | `QueueLike.add(req, onLoneJob?)`; `HandlerDeps.oneShot: Pick<OneShot, 'hold'>`; `add` sets `oneShotLogin` and holds the cookies (C19, C20). |
| `src/main/jobs/queue.ts` | `usesYtdlp` (exported); `engineOf`, `retune`, `restartVerb`; `add(req, onLoneJob?)` (C20, C23). |
| `src/main/engines/engine.ts` | `CookieSource` defined (C22). |
| `src/main/engines/media.ts` | `MediaEngineOptions.cookieFiles`; a cookie file per process; `safeClassify`; plain-file mode (C24 to C28). |
| `src/main/extras.ts` | Exports `SIGN_IN_NOT_KEPT` (text unchanged). `noSignIn` stays (A3's tests). |
| `src/main/queueLifecycle.ts` | `QueueLifecycleDeps.retainOneShot(jobs)`; called from the current queue's `onChanged` only (C21). |
| `src/main/logins/wiring.ts` (new) | `a5Extras`, `resolverProbe`, `killThenSweep` (C31). No Electron import. |
| `src/main/index.ts` | Creates `tmp/`, `cookieFiles` and `oneShot`; `cookieFiles.sweep()` before the server listens; `killStrays: killThenSweep(...)`; `extrasFor: a5Extras(oneShot)`; `ResolverDeps.probe: resolverProbe(...)`; passes `oneShot` to `createHandlers`, `retainOneShot` to `createQueueLifecycle`, `cookieFiles` to `MediaEngine` (C29, C31). |
| `src/renderer/src/strings.ts`, `strings.ar.ts` | `S.reasons` keys for the two new texts (C30). |
| `extension/manifest.json` | `permissions` gains `cookies`. |
| `extension/src/lib/handoffInput.ts` | `toWireCookies(raw)` (C6). `buildHandoff` unchanged (still `cookies: null`). |
| `extension/src/lib/handoff.ts` | The menu path reads the cookies after the build; `too_large_local` fallback (C5, C7). Deps gain `cookies: { getAll(d: { url: string }): Promise<unknown> }`. |
| `extension/src/service-worker.ts` | Passes `chrome.cookies` into the hand-off deps. |
| `tests/fakes/fake-ytdlp.mjs` | Reads the `--cookies` file, records it, rewrites it as yt-dlp does (CRLF, `#HttpOnly_` dropped, P7c); can echo a marker into `-J` and stderr (section 9). |
| Tests, docs | Sections 9 and 10. |

## 4. Design

### 4.1 Wire and route

| # | Rule |
|---|---|
| C1 | **`isWireCookie(v)`** (shared by the extension and the route). True only for a plain object with exactly the eight `WireCookie` keys: `name` matching `^[\x20-\x3A\x3C\x3E-\x7E]*$` (printable ASCII without `;` and `=`) and `value` matching `^[\x20-\x3A\x3C-\x7E]*$` (printable ASCII without `;`), not both empty, `name.length + value.length <= 4096`; `domain` matching `^\.?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$`, at most 255 units (lower case; no `[`, `:` or trailing dot, so IPv6 hosts never get a cookie); `hostOnly`, `secure`, `httpOnly` booleans; `hostOnly: true` only with no leading dot; `path` matching `^/[\x20-\x7E]*$`, at most 1024 units; `expires` `null` or a safe integer `>= 0`. No tab, CR, LF or other control character can pass, so a Netscape line can never be split (C18), and a `Cookie` header can never be made ambiguous (C15). |
| C2 | **Route.** `cookies` is `null`, or, on a `menu` hand-off only, an array of at most `COOKIES_MAX` (300) elements each passing `isWireCookie`. `button` with anything but `null` (`[]` included), a non-array, 301 elements, or one bad element: `400 bad_request`, nothing echoed. The 512 KiB body limit is checked first, as today. |
| C3 | **One-shot set at the route.** The validated hand-off carries `cookiesFor(link, cookies)` (C15), not the raw list: a cookie the browser would not send to the hand-off `url` is dropped without an error. An empty result is `[]`. |
| C4 | Cookie names and values are never logged, echoed, put in a `400` body, a result `message`, a `ProbeError`, an engine event, IPC, `jobs.json`, argv (Fetchly's own) or an aria2 call. |

### 4.2 Extension

| # | Rule |
|---|---|
| C5 | **Collection (menu only).** In `handOff`, after `buildHandoff` returned `ok` and before the hello: `cookies.getAll({ url: built.handoff.url })`. A rejection or a non-array gives `null`. The body sent is `{ ...built.handoff, cookies: toWireCookies(raw) }`. `button` always sends `cookies: null`. No other `chrome.cookies` call exists. |
| C6 | **`toWireCookies(raw)`.** A non-array gives `null`. Each element: dropped when it is not an object or has a `partitionKey` that is not `undefined` (frozen: partitioned cookies are not sent); else mapped to `{ name, value, domain: lower-cased when it is a string (else kept as is, so the check drops it), hostOnly, path, secure, httpOnly, expires: session === true ? null : Math.floor(expirationDate) }` and dropped when that fails `isWireCookie`. More than 300 left: `null` (never a truncated list). Order kept. No input makes it throw (every field is read with a type check first). |
| C7 | **Too large.** If `call` answers `too_large_local` (nothing was sent) for a hand-off whose `cookies` is not `null`, it is sent once more with `cookies: null`; that answer is final. A gated link then ends `login_required` (A5-Q4). |

Consent is the right-click itself (spec: "the right-click is the consent for that one request"). The menu item's text is
unchanged (A5-Q5).

### 4.3 The slot

| # | Rule |
|---|---|
| C8 | **Held at accept.** `Live` gains `cookies: readonly WireCookie[] \| null` from the validated hand-off and `pass: 1 \| 2` (1). The resolver is called as `resolve({ ...h, cookies: null }, signal, () => (live === slot ? slot.cookies : null))`: the hand-off object the resolver keeps holds no cookies, and the getter answers `null` once the slot ended. `Live.cookies` is the only reference `handoff.ts` keeps; the result entries hold none. |
| C9 | **At `ready`.** `pass = resolution.pass === 2 ? 2 : 1`. Unless it is 2, `cookies` is set to `null` at once. |
| C10 | **At every end.** The one shared `end()` sets `cookies` to `null`, so every end event (add, close, declined, probe failure, ack deadline, window gone, quit) drops them. `peek(id)` gains `oneShotCookies`: the cookies when `pass === 2`, else `null`. `HandoffOffer` never holds cookies or `pass`. "Dropped" means no Fetchly reference is kept; JavaScript strings cannot be wiped. The resolver may hold the array it read through the getter until its pass-2 probe settles. |

### 4.4 Passes (frozen §5 passes table, A5 part)

```ts
type ProbeSignIn = { cookies: readonly WireCookie[]; tools: 'chain' | 'fileOnly' };  // A6 adds 'ytdlpOnly'
runPasses(probe: ResolverDeps['probe'], url: string, headers: ProbeHeaders,
          cookies: () => readonly WireCookie[] | null, signal: AbortSignal): Promise<{ probe: ProbeResult; pass: 1 | 2 }>
```

`runPasses` is `async`, and a synchronous throw from `probe` becomes a rejection (as A4's `call()` does). A4's page step,
for both `menu` and `button`, calls it with the getter it was given (`button`'s getter always answers `null`: C2).

| # | Rule |
|---|---|
| C11 | **Pass 1.** `probe(url, headers, signal)`: exactly A4's page call. A result (a playlist included): `{ probe, pass: 1 }`. |
| C12 | **Pass 2**, after a pass-1 rejection `e`, in this order: 1. `signal.aborted`: rethrow `e`. 2. `e` is not a `ProbeError`: rethrow. 3. The trigger: (a) `e.reason === LOGIN_REQUIRED` gives `tools: 'chain'`; (b) `e.fromFile` and `e.reason !== UNREACHABLE` gives `tools: 'fileOnly'`; (c) `!e.fromFile`, `!isAppReason(e.reason)` and `e.reason` matches `/\bHTTP Error 40[13]\b/` (DR6) gives `tools: 'chain'`; none: rethrow. 4. Only now the getter is called, exactly once; `null` or `[]`: rethrow `e`. 5. `probe(url, headers, signal, undefined, { cookies, tools })` with that array. So the getter is called 0 times when no trigger matches and once when pass 2 is attempted. A rethrown `e` is unchanged (A4 rows 0b, 0c, 4 still see it). |
| C13 | **Pass 2 result.** `media` or `file`: `{ probe, pass: 2 }`. A rejection: rethrown unchanged (the last pass run decides). |
| C14 | **Pass 2 playlist** is not usable: `runPasses` rejects with `ProbeError(PLAYLIST_SIGN_IN)`. The slot maps that reason to `login_required` with the same text as `message` (frozen §5); `LOGIN_REQUIRED` keeps "sign in needed". A4's row 0b is **not** edited: a `menu` result never reaches the candidate step, and `button` never has pass 2. |

- **Classification of the headline lines (pinned in specs).** `RULES` is tested in order against the whole evidence, and
  the sign-in row comes before the private row, so YouTube's "Private video. Sign in if you've been granted access"
  classifies `LOGIN_REQUIRED`: pass 2 runs. A gated direct file answering 401 or 403 gives yt-dlp's generic
  "Unable to download webpage: HTTP Error 403" line: trigger (c). A gated file that redirects to an HTML login page
  goes through `unsupported site` to the file probe, which answers `WEB_PAGE`: trigger (b).
- **N30 (A5-Q6, PROVISIONAL): an `unsupported site` page gets no yt-dlp cookie pass**: the file probe was the tool that
  failed, so pass 2 is `fileOnly`. Reason: a gated HTML page with an embedded player is what `--use-extractors generic`
  exists to refuse (P7g), and a second 30 s yt-dlp run costs time inside the 120 s poll.
- **Candidates** are probed by A4's own `call()`, never through `runPasses`; they never get cookies.

### 4.5 Probing with cookies (`probe.ts`)

`ProbeOptions` gains `signIn?: ProbeSignIn` and `cookieFiles?: CookieFiles`. "A probe given cookies" means
`opts.signIn !== undefined` (`runPasses` never passes an empty array). `index.ts` maps `ResolverDeps.probe`'s fifth
parameter to `probeUrl(url, exe, fetch, 30000, { headers, signal, acceptFinalUrl?, signIn, cookieFiles })`; `cookieFiles`
always comes from `index.ts`, never from `ProbeSignIn`.

| # | Rule |
|---|---|
| C15 | **`cookiesFor(url, cookies)`** (pure, ignores `expires`, Q13): the subset, in input order, a browser would send to `url`. `url` must parse as http(s), else `[]`. Host = `new URL(url).hostname`. A host with a trailing dot, or a bracketed IPv6 host, gets `[]`. **Domain:** a `hostOnly` cookie when host equals `domain`; otherwise `d = domain` without its leading dot and host equals `d` or ends with `.` + `d`, except that when `net.isIP(host) === 4` only equality counts. **Path** (RFC 6265 5.1.4): request path = `pathname` (`''` is `/`); the cookie path equals it, or is a prefix of it that ends with `/` or is followed by `/` in it. **Secure** cookies only for `https:`. `cookieHeader(list)`: `name=value` each (just `value` when `name` is empty), joined by `; `; `null` for an empty list. |
| C16 | **File probe with cookies** (frozen "File probe cookie pass", P14b). Used for `tools: 'fileOnly'` (directly; no yt-dlp process, no cookie file) and for both hand-overs of `tools: 'chain'` (`unsupported site`, and generic `direct`), with the same cookies. `redirect: 'manual'`; at most 10 redirects (`301`, `302`, `303`, `307`, `308` with a `Location`); each hop sends `Cookie: cookieHeader(cookiesFor(hopUrl, cookies))` (omitted when `null`) with the same `Range`, `Referer` and `User-Agent`; every hop's body is cancelled; `Location` is resolved against the hop URL and must be http(s) with no userinfo, else `ProbeError(UNREACHABLE, true)`; an 11th redirect is `ProbeError(UNREACHABLE, true)`; `acceptFinalUrl`, when given, is called with the final hop URL (`false`: `ProbeError(UNREACHABLE, true)`). The 20 s limit covers all hops. The file name uses the final hop URL. The status and content-type rules after the last hop are today's. Without cookies the file probe is unchanged (`redirect: 'follow'`). |
| C17 | **Reasons of a probe given cookies.** `ProbeError` gains `readonly fromFile: boolean`, a second constructor parameter defaulting to `false` (amendment 5: a field or parameter, never a subclass); every throw inside the file probe passes `true`. In `probeUrl`, with cookies, the evidence string is built as today; `classifyError(evidence)` decides the `unsupported site` hand-over first, as today; otherwise the throw is `new ProbeError(safeReason(evidence))`, not `toolReason(reason)`. `safeReason(evidence)`: `i = ruleIndex(evidence)`; `r = i === -1 ? SIGN_IN_HIDDEN : (RULE_REASONS[i] ?? SIGN_IN_HIDDEN)`; returns `isAppReason(r) ? r : SIGN_IN_HIDDEN` (fail closed). `safeClassify(stderr)` (engine): `c = classifyError(stderr)`; when `ruleIndex(stderr) !== -1` and `isAppReason(c.reason)`, `c`; else `{ outcome: 'failed', reason: SIGN_IN_HIDDEN, retryable: true }`. Both take exactly the string `classifyError` takes at that site. Since `classifyError` and `ruleIndex` both take the first `RULES` row whose pattern tests true on the same string, a matched rule's reason is the same in both. The run's own app texts are not rewritten (DR1). `ruleIndex` and `RULE_REASONS` are already exported, so `ytdlp/parse.ts` is not edited (N40). The `toolReason` call in `probeUrl` stays the only one under `src/` (amendment 5 guard rule 1). |
| C18 | **Cookie file per yt-dlp process** (frozen "Cookie file" rule, P7c). **Format** `netscape(cookies)`: first line `# Netscape HTTP Cookie File`, then one LF-ended line per cookie, tab-separated: domain (a leading dot added when `hostOnly` is false and there is none; prefixed `#HttpOnly_` when `httpOnly`), `TRUE`/`FALSE` (include subdomains = `!hostOnly`), path, `TRUE`/`FALSE` (secure), expiry (`0` for `null`), name, value. It throws `Error('cookie field not writable')`, a fixed text holding no field value, when any field holds a tab, CR or LF (defence behind C1). **API**, all synchronous: `createCookieFiles(dir, deps: { randomBytes(n: number): Buffer; openSync; writeSync; closeSync; rmSync; readdirSync; lstatSync })` returns `{ write(cookies): string; remove(path): void; sweep(): void }`. `write`: path `join(dir, 'c-' + 32 hex + '.txt')` (16 random bytes), `openSync(path, 'wx')`, the whole text, `closeSync`; a failure after the open closes the descriptor and removes the file (best effort) before it throws; its error text holds no field value. `remove`: idempotent, never throws. **Use in `run`:** `run` takes an args builder `(cookiePath: string \| null) => string[]` and the probe's cookies. Order: the already-aborted check; then, when cookies are given, `write` (a throw, or no `cookieFiles`, rejects with `ProbeError(STOPPED_EARLY)` and spawns nothing); then the spawn with `args(path)`. **Lifetime, every yt-dlp process (probe and engine):** the process gets its own `close` listener that calls `remove(path)` whether or not the run already settled (a `close` after the grace settle removes it too); a synchronous spawn throw, and an `error` while `child.pid === undefined`, remove it at once; an `error` with a pid removes nothing (its `close` does); when no `close` ever comes, the file is left to the sweep (C29). The file is never read back. **Note (D1, not probed):** yt-dlp's jar is Python's `MozillaCookieJar` with the default (domain-liberal) policy, which may send a host-only cookie to subdomains of its host. The include-subdomains column is still written correctly; the residual is in §6. |

### 4.6 Adding the job and holding the cookies

| # | Rule |
|---|---|
| C19 | **`add` in `ipc.ts`.** "One-shot" below means a non-null `handoffId` whose `stored.oneShotCookies` is an array with at least one element (`Array.isArray(...) && length > 0`; `undefined` from an old stub is not one-shot). One-shot with `stored.probe.kind === 'playlist'`: `add` returns `fail('badRequest')`, checked right after the stored probe's existing check (`validProbe`) and so before any folder is made or `queue.add` is called; the slot is kept (frozen: group jobs never carry one-shot cookies; C14 already prevents it). Otherwise one-shot gives `oneShotLogin: true` and `onLoneJob: (id) => deps.oneShot.hold(id, stored.oneShotCookies)`. Every other `add` passes `oneShotLogin: false` and no callback, as today. |
| C20 | **`Queue.add(req, onLoneJob?)`** (and `QueueLike.add` in `ipc.ts`). For a `file` or `media` probe: the new job's id is made, `onLoneJob(id)` is called, then the job is pushed and `commit` runs. Never called for a playlist. A throw from it leaves the queue unchanged and reaches the caller. So the cookies are held before the job can start in that same `commit` (a free slot starts it inside `add`). `QueueAdd` is unchanged. |
| C21 | **`oneShot.ts` store** (frozen Q6). `hold(jobId, cookies)` keeps a frozen copy (replacing an earlier one); `get(jobId)` gives it or `null`; `retain(jobs)` drops every entry whose job is absent from `jobs` or is `done`. No other method. Main memory only, outside `Queue`. In `queueLifecycle`, `current = queue` is the first statement of `wireQueue`; `disposeQueue` sets `current = null` in a `finally` after its shutdown, when `current === queue`. Each wired queue's `onChanged` listener calls `deps.retainOneShot(snapshot.jobs)` only while that queue is `current` (auto-resume inside wiring included), so a closing queue's late snapshot never drops a newer queue's job. In the running app this is a unit-level guard: `EngineHost` disposes a queue only after its wiring failed, before it was handed out, and nothing can be held for a queue that was never handed out (`add` needs one). A `failed` job keeps its cookies (the user may retry). Quit drops them with the process. |
| C22 | **Sign-in step `oneShotSignIn(store)`** replaces `noSignIn` in `index.ts` (A3 DV9): `oneShotLogin: false` gives `null`; `true` with cookies held gives `{ origin: 'oneShot', cookies }`; `true` with none held throws `ExtrasError(SIGN_IN_NOT_KEPT)` (frozen "Cookies gone": failed, no automatic retry, `attempts` unchanged, partial data kept). `CookieSource` becomes `{ readonly origin: 'oneShot'; readonly cookies: readonly WireCookie[] }` (A6 widens the union). A group job with `oneShotLogin: true` (A3-Q16) has none held and fails the same way. |

### 4.7 Engines and queue

| # | Rule |
|---|---|
| C19a | **Every yt-dlp process given cookies** (probe, height check, download, plain file) gets `cookieRunArgs(path)`, which returns exactly `['--cookies', path, '--ignore-config', '--no-cache-dir']`, placed immediately before the header args (and so before `--`). `downloadArgs` alone appends `'--downloader', 'native'` right after it when a cookie path is given; `probeArgs`, `heightProbeArgs` and `plainFileArgs` never add it (D2: yt-dlp hands a cookie stream to ffmpeg with the cookies on ffmpeg's command line; native is preferred so that happens only when yt-dlp falls back, residual in §6). No process given cookies ever has `--verbose`, `--print-traffic`, `--write-pages`, or a `--downloader`/`--external-downloader` naming aria2c. |
| C23 | **`usesYtdlp(job)`** (exported from `queue.ts`): `job.kind === 'media' \|\| (job.kind === 'file' && job.oneShotLogin)`. It replaces the `job.kind` tests in `engineOf`, `retune` (a yt-dlp job restarts through `restartVerb`; only an aria2 job gets `sendLimit`) and `restartVerb`. `claimsIn` and the progress `bytesTotal` rule keep `job.kind`. |
| C24 | **Cookies in `MediaEngine`.** `MediaEngineOptions` gains `cookieFiles?: CookieFiles`. When `ctx.extras !== null && ctx.extras.cookies !== null`, each yt-dlp process of the start (the height check and the download, N36) gets its own file by C18's order and lifetime rules; `write` is synchronous, so `entry.child` is set in the same turn as `start` and a `stop` right after `start` finds the child. A write failure, or no `cookieFiles`, ends the start with `{ outcome: 'failed', reason: GENERIC_FAILURE, retryable: true }` and spawns nothing (A5-Q7). A cookie process's spawn goes through one wrapper that catches a synchronous spawn throw, removes that process's file, and calls `release` with that same event (from `start` and from the height check's `close` alike), so the entry leaves `running`. Spawns without cookies keep today's behaviour. Every classification of such a start uses `safeClassify`. |
| C25 | **Plain-file mode** (`kind: 'file'`). Start guard: `fileName !== null` and `ctx.extras?.cookies?.origin === 'oneShot'`; else today's guard error. No height check, no `probed` event. `plainFileArgs({ url, dir, fileName, cookieFile, rateLimitBytes, headers })`: `--no-playlist --newline --progress --no-warnings --continue --retries 3 --use-extractors generic --fixup never`, `cookieRunArgs(path)` without `--downloader`, `-o <join(dir, fileName), every % as %%>`, today's `--progress-template` and `--print after_move:` values, `--limit-rate` when set, the header args, `--`, url. Never `--no-part`, `-f`, `--merge-output-format`, `--remux-video`, `-x`, `--ffmpeg-location`, subtitles. |
| C26 | **Plain-file end.** Exit 0: `done` with `{ type: 'done', fileName: job.fileName, actualHeight: null }` only when `statSync(join(dir, fileName)).isFile()`; else today's "finished without a file". The printed path is not used in this mode. Non-zero exit: `safeClassify`; a reason `UNSUPPORTED_SITE` becomes `WEB_PAGE` with `retryable: false` (frozen: an HTML answer at run time shows "this link is a web page, not a file"; nothing is saved, P7g). |
| C27 | **Plain-file discard.** `discard` branches on `kind === 'file'` before today's `baseName === null` return: stop, then delete exactly `<fileName>.part` and `<fileName>.ytdl` in `dir`, nothing else. |
| C28 | **Ending.** Unchanged: stop, discard and shutdown use the engine's tree kill (frozen "Ending yt-dlp"). The file engine (aria2) never reads `cookies`; `engineOf` never gives it a `oneShotLogin` job. |

### 4.8 Sweep

| # | Rule |
|---|---|
| C29 | `tmp/` is `join(userData, 'tmp')`, created (recursive) in `main()`; a failure to create it is ignored (later writes then fail closed: C18, C24). `sweep()` deletes every regular file directly in `tmp/` (`lstatSync(...).isFile()`; nothing else writes there), ignoring per-file errors, never recursing, never following a link; it never throws (a missing or unreadable `tmp/` is ignored). It runs in `main()` before the server listens, and inside `tools.exclusive` right after `killStrays` resolves `true`. Safe: cookie probes run under `tools.shared`, and `killStrays` runs only before a queue exists (frozen §5 `tmp/` row; `engineHost.ts`). |

### 4.8a Wiring (`src/main/logins/wiring.ts`)

| # | Rule |
|---|---|
| C31 | So the composition has unit tests, `index.ts` uses three small exported functions and keeps no logic of its own for them. `a5Extras(store)` returns `composeExtras(oneShotSignIn(store))`. `resolverProbe(deps: { probeUrl, exe(): Exe, fetch, cookieFiles })` returns the `ResolverDeps.probe` function: `(url, headers, signal, acceptFinalUrl?, signIn?) => probeUrl(url, deps.exe(), deps.fetch, 30000, { headers, signal, ...(acceptFinalUrl === undefined ? {} : { acceptFinalUrl }), ...(signIn === undefined ? {} : { signIn, cookieFiles: deps.cookieFiles }) })`; `index.ts` wraps the dependency, not the returned function: `probeUrl: (...a) => tools.shared(() => probeUrl(...a))`, as today. `killThenSweep(kill: () => Promise<boolean>, sweep: () => void)` returns a function that awaits `kill()`, calls `sweep()` only when it resolved `true`, and resolves with `kill`'s answer (a rejection passes through and nothing is swept); `index.ts` passes `() => tools.exclusive(killThenSweep(() => killStrays(binDir), cookieFiles.sweep))`. Guard `tests/guards/a5Wiring.test.ts` parses `src/main/index.ts` with `ts.createSourceFile` (as the amendment-5 guard does) and fails when: `noSignIn` is referenced; `a5Extras`, `resolverProbe` or `killThenSweep` is not called, or its call is
not the initialiser of its property (`extrasFor` holds the `a5Extras(...)` call; the `probe` property of
`createResolver`'s argument holds the `resolverProbe(...)` call; `killStrays` holds
`() => tools.exclusive(killThenSweep(...))`); `a5Extras`, `createHandlers({ oneShot })` and `retainOneShot` do not name
the same `oneShot` identifier (one `createOneShot()` call); a `cookieFiles.sweep()` call does not come before the `startServer` call in `main`; `MediaEngine` is constructed without a `cookieFiles` option. |

### 4.9 Fixed texts (amendment 5, section 4)

| # | Rule |
|---|---|
| C30 | `TEXTS` gains `SIGN_IN_HIDDEN: 'download failed (details hidden because a sign-in was used)'` and `PLAYLIST_SIGN_IN: 'playlists behind a sign-in need Use my login for this site'`, exported under the same names from `appReason.ts`; `safeReason.ts`, `passes.ts` and `handoff.ts` import them. Renderer `S.reasons`: EN = the text; AR `فشل التنزيل (التفاصيل مخفية لأنه تم استخدام تسجيل دخول)` and `قوائم التشغيل التي تتطلب تسجيل الدخول تحتاج إلى «استخدام تسجيل الدخول لهذا الموقع»`. `SIGN_IN_NOT_KEPT` stays in `extras.ts` (a job reason, never a probe reason); it already has both strings. Until A6 ships, the playlist text names a control that does not exist yet (frozen text kept; the page shows only the `login_required` toast, whose text does not change). |

## 5. Boundaries

**A3↔A5**

| Value | A3 | A5 |
|---|---|---|
| `extrasFor`, `composeExtras`, `headersFor`, `commit` | A3's | Unchanged; `composeExtras(oneShotSignIn(oneShot))` in `index.ts`. |
| `SignInStep` | `noSignIn` | Replaced, not wrapped. A6 wraps A5's. |
| `Job.oneShotLogin` | Never `true` | `true` only from `add` when pass 2 produced the probe (C19). |
| `cookies` at the route | `null` only | C2, C3. |
| `peek(id)` | `{ url, probe, referer, userAgent }` | Adds `oneShotCookies`. |
| X19 / `safeMessage` | Unchanged | The two new texts are `TEXTS` values, so they pass. |

**A4↔A5** (A4 §5)

| Value | A4 | A5 |
|---|---|---|
| `Resolution` | `{ url, referer, probe }` | Adds `pass`; a candidate result, and every `button` result, has `pass: 1`. |
| Page step | One probe call | `runPasses`; `button` = pass 1 only. |
| `toolFailure` | Compares the three constants | Unchanged and still right for pass 2 (DR1). |
| `acceptFinalUrl` | Candidates only | Honoured by the manual loop (C16); A5 never combines it with cookies. |
| 100 s budget | `button` only | `button` never has pass 2: A5 adds nothing to it. |
| Row 0b | `PROTECTED`, `LOGIN_REQUIRED` | Unchanged (C14). |

**A5↔A6 (what A6 may rely on):** `CookieSource.origin`; `Resolution.pass` (A6 adds 3); `ProbeSignIn.tools` (A6 adds
`'ytdlpOnly'` for pass 3: never `probeFile`, never plain-file mode); `runPasses` is where pass 3 joins, with the same
getter pattern; `safeReason`/`safeClassify` cover every cookie run; `cookieFiles` writes any `WireCookie[]`; the
sign-in step is wrapped, not replaced; plain-file mode accepts only `origin: 'oneShot'`. **Not solved here:** a
`menu` hand-off with passes 2 and 3 can exceed the 120 s poll (DR2); A6 states its own bound.

## 6. Security and privacy

- Cookie values exist only in: the request body in transit; the validated hand-off until the slot copies it; `Live`
  (until the slot ends or `ready` with pass 1); the array the resolver read for pass 2 (until that probe settles);
  `oneShot.ts` (until done, removed or quit); a `StartContext`; one temp file per yt-dlp process. Nowhere else in
  Fetchly's own memory, files, argv or IPC (C4). Outside Fetchly: the yt-dlp process and its rewrite of that file, and
  ffmpeg's command line when yt-dlp hands it a stream (R2).
- A cookie run's reason is an app text (C17), fail closed.
- aria2 never gets a cookie (C23, C28).
- The file probe rebuilds `Cookie` per hop from `cookiesFor` (P14b).
- **Residual R1 (D1, not probed): yt-dlp's jar is domain-liberal.** A host-only cookie may be sent by yt-dlp to a
  subdomain of its host, which a browser would not do. Same registrable site in practice; README line; manual row.
  The frozen §2 residual (a second host with a matching cookie) stays.
- **Residual R2 (D2, not probed): ffmpeg's command line.** When yt-dlp hands a cookie stream to ffmpeg (live HLS or a
  stream the native downloader cannot handle, despite `--downloader native`), yt-dlp passes the cookies on ffmpeg's
  command line, readable by same-user programs and kept by Windows command-line auditing if it is enabled. Same-user
  programs are already not defended (frozen §2). Manual row: record ffmpeg's command line on a cookie run of a live
  stream.
- **Residual R3: login-state oracle.** The toast outcome is page-readable; with cookies, `opened` versus
  `login_required` tells the page whether the user is signed in at the right-clicked link's site.
- **Residual R4: roaming `tmp/`.** `tmp/` is under the roaming profile; a file left by a crash can be copied by roaming
  or backups before the next sweep (as `pairing.json`, frozen §4).
- yt-dlp config files and its cache are not read or written by a cookie run (C19a).

## 7. Persistence and rollback

- No persisted shape or version changes. `oneShotLogin` exists since A3 (`version: 1`). Cookies are never persisted.
- A3-Q18 (PROVISIONAL, default kept): a pre-A3 build drops `oneShotLogin` and would send such a file job through aria2
  with no sign-in; the README says not to go below the A3 release with sign-in jobs in the list. No version bump.
- **Rollback:** revert A5's commits. A `jobs.json` written by A5 may hold `oneShotLogin: true`; A3's build loads it and
  fails such a job at start with the cookies-gone text (`noSignIn`); nothing is lost. A leftover `tmp/` is harmless.

## 8. Edge cases and failure modes

| Case | Behaviour |
|---|---|
| Automatic retry of a cookie job | `commit` → sign-in step → held cookies → a fresh file. |
| Restart with a queued or paused `oneShotLogin` job | Cookies gone: fails at start with `SIGN_IN_NOT_KEPT`; partial kept; a new hand-off makes a new job (Q17). |
| A queue rebuilt after a failed wiring (unit level only: nothing can be held before the first successful wiring) | (i) cookies held for a job survive the dispose and the new `createQueue`, and the successor's start uses them; (ii) a `oneShotLogin` job with nothing held fails cookies-gone in the rebuilt queue (C21, C22). |
| Job removed or done | `retain` drops its cookies on the current queue's next change. |
| Redirect to another host | File probe: per-hop `cookiesFor`. yt-dlp: its jar (R1). |
| Server answers HTML at download time | `WEB_PAGE`, nothing saved (C26). |
| Public link sent with cookies | Pass 1 succeeds: `pass: 1`, `oneShotLogin: false`, aria2 as today; survives a restart. |
| `cookies: []` | No pass 2. |
| Cookie past its `expires` | Written as is; yt-dlp's jar does not send it (P7c). No app rule (N42, Q13). |
| Pass 2 yields a playlist | `login_required` with `PLAYLIST_SIGN_IN` (C14). |
| Pass 2 times out | `TIMED_OUT` (DR1). |
| Quit or slot end during pass 1 | Getter answers `null`, or the signal is aborted: no pass 2 (C12). |
| Cookie file cannot be written | Probe `STOPPED_EARLY`; job `GENERIC_FAILURE`, retryable (A5-Q7). |
| `close` never comes | File left to the sweep. |
| Stop right after start of a cookie job | The child exists (synchronous write); stop kills it; its `close` removes the file. |
| Hand-off body over 512 KiB because of cookies | C7. |
| Plain-file job already finished on disk | yt-dlp `--continue` exits 0; C26 finds the exact name. |
| Rate change while a plain-file job runs | Restarted through `restartVerb` (C23); resumes by `--continue`. |

## 9. Tests (tests lane, before implementation) and acceptance

Runnable (after A4 merged): `npx vitest run tests/logins tests/handoff.test.ts tests/fallback.test.ts
tests/server/handoffRoutes.test.ts tests/server/protocol.test.ts tests/probe.test.ts tests/ytdlp/args.test.ts
tests/engines/media.test.ts tests/engines/file.test.ts tests/jobs/queue.test.ts tests/ipc.test.ts tests/ipcHandoff.test.ts
tests/ipcPairing.test.ts tests/queueLifecycle.test.ts tests/extras.test.ts tests/appReason.test.ts tests/renderer/status.test.ts
tests/renderer/strings.test.ts tests/guards/appReasonBrand.test.ts tests/guards/a5Wiring.test.ts tests/extension`, then all five gates.

| Spec | Cases (frozen §6 A5 acceptance included) |
|---|---|
| `tests/logins/cookiesFor.test.ts` | Each C15 attribute both ways and at its boundary: host-only vs domain; leading dot; a suffix not at a label boundary (`badexample.com`); IPv4 host (`net.isIP`); trailing-dot host; bracketed IPv6 host; path `/a` vs `/ab` vs `/a/` vs `/a/b`; empty path; secure on http and https; unparsable and non-http URL; order kept; no expiry case. `cookieHeader`: empty name, empty list. |
| `tests/logins/cookieFile.test.ts` | `netscape` per field: header line, LF only, `#HttpOnly_`, leading dot added, include-subdomains column, session expiry `0`; tab, CR, LF in each field throw the fixed text (no field value in it). `write`: `wx`, name pattern, a failure after open closes and removes the file and throws; `remove` idempotent, never throws; `sweep` deletes regular files only, no recursion, no link followed, survives a per-file error, and does not throw on a missing or unreadable `tmp/`. |
| `tests/logins/safeReason.test.ts` | Every `RULES` row: `safeReason(t) === classifyError(t).reason`, also for a text with two rule words on different lines; a non-matching text and a tool `ERROR:` line last give `SIGN_IN_HIDDEN`; a marker value never comes back; `safeClassify` outcome and retryable flags; fail closed when a rule reason is not an app reason (stubbed). |
| `tests/logins/passes.test.ts` | Pass 2 after `LOGIN_REQUIRED` (`chain`), after a `fromFile` failure other than `UNREACHABLE` (`fileOnly`), after a yt-dlp `HTTP Error 401`/`403` tool line (`chain`); not after `UNREACHABLE`, `TIMED_OUT`, `STOPPED_EARLY`, `NOT_INSTALLED`, `PROTECTED`, another tool line, a `fromFile` app text equal to a 403 line, a non-`ProbeError` throw; not with a getter answering `null` or `[]`; not when the signal is aborted; a synchronous probe throw becomes a rejection; the getter read once, at pass-2 time; pass-2 playlist gives `PLAYLIST_SIGN_IN`; pass-2 rejection rethrown; `pass` value; getter call count 0 when no trigger matches and 1 when pass 2 is attempted. Pinned lines: YouTube's private-video line (pass 2 runs), generic `HTTP Error 403` (pass 2 runs). |
| `tests/logins/oneShot.test.ts` | hold/get/retain (no `clear` exists); frozen copy; the sign-in step's three cases; group job. |
| `tests/server/handoffRoutes.test.ts`, `protocol.test.ts` | C1 per field and boundary: each key absent, an extra key, each wrong type; name+value 4096 vs 4097; domain 255 vs 256, upper case, `[`, `:`, trailing dot, empty label; `hostOnly: true` with a leading dot (rejected), `hostOnly: false` without a dot (accepted); path 1024 vs 1025, no leading `/`; `expires` -1, 1.5, 2^53, `NaN`, a string; `;` in name and value, `=` in name (rejected), `=` in value (accepted); both empty. C2: 300 vs 301; `button` with `[]` and with one cookie; `menu` with the key absent; a non-array. C3 filtering. Superseded A3 cases (the lane lists each): "non-null `cookies` is `400`". |
| `tests/probe.test.ts` | Cookie args before `--`; file removed after `close`; after a late `close` following the grace settle; at once on a synchronous spawn throw and on an `error` with no pid; an `error` with a pid then `close` removes once; no `close` leaves it; already aborted: no write, no spawn; write failure or no `cookieFiles`: `STOPPED_EARLY`, no spawn; the fake rewrote the file and it is still removed. `safeReason` site only with cookies; `fromFile` on every file-probe throw and on none else. `fileOnly`: no yt-dlp spawn, no file; both `chain` hand-overs send `Cookie`. Manual loop: 10 hops ok, 11th `UNREACHABLE`, per-hop cookies (a hop to another host gets only its own), non-http and userinfo `Location`, relative `Location`, `acceptFinalUrl` on the final hop; the no-cookie path still `redirect: 'follow'`. **Leak:** the fake yt-dlp echoes a marker cookie value into `-J` (`formats[].cookies`, `http_headers.Cookie`) and stderr; the marker is absent from `ProbeResult`, every `ProbeError`, `HandoffOffer`, `peek().probe` and the result `message`. |
| `tests/fallback.test.ts`, `tests/handoff.test.ts` | `menu` with cookies through passes; `button` never runs pass 2; `Resolution.pass`; candidates never get `signIn`; the resolver's `h` has `cookies: null`; the getter answers `null` after every end event; `Live.cookies` dropped at `ready` with pass 1 and at every end event; `peek` gives cookies only with pass 2; `HandoffOffer` and the result entries hold no cookies; `PLAYLIST_SIGN_IN` → `login_required` with that message. |
| `tests/ipc.test.ts`, `tests/ipcHandoff.test.ts`, `tests/jobs/queue.test.ts` | `oneShotLogin: true` only from a pass-2 peek; the cookies are held before the first start (a free slot starts the job inside `add`); a pass-2 peek with a playlist probe is refused and adds nothing and returns `badRequest` before any mkdir or `queue.add`; an `undefined` `oneShotCookies` (old stub) is not one-shot; `onLoneJob` never for a playlist; a throwing callback leaves the queue unchanged; `usesYtdlp` in `engineOf`, `retune` (restart vs `sendLimit`), `restartVerb`; cookies-gone on start, resume, retry, auto-resume and after a rebuilt queue; a public link sent with cookies gets `oneShotLogin: false` and survives a restart. Superseded A3 cases: those asserting `add` always passes `oneShotLogin: false`. |
| `tests/engines/media.test.ts`, `tests/ytdlp/args.test.ts` | A fresh file per process (height check and download), each removed at its `close`, also after the fake rewrote it; no file left after done, failed, discard and stop; stop right after start: no spawn after the stop, no file left; `cookieRunArgs` on every cookie process, `--downloader native` on a cookie media download only, none of the banned flags; plain-file argv holds `--use-extractors generic`, `--fixup never`, exact `-o`, `%%`, and no `--no-part`, `-f`, merge or post-processing arg; plain-file start (guard: `origin` other than `oneShot` refused), stop, discard (`.part`, `.ytdl` only, nothing else), retune restart, already-finished detection, the `done` event shape, `UNSUPPORTED_SITE` → `WEB_PAGE`; `safeClassify` on cookie runs (the fake's tool line and marker never reach an event); a synchronous spawn throw on a cookie process removes its file and releases `GENERIC_FAILURE` retryable; `ctx.extras` `null` writes no file. Superseded A3 case: "never reads cookies" (`media.test.ts`, the throwing proxy) becomes "reads `cookies` only to write the file". `tests/engines/file.test.ts`: aria2 argv and RPC bodies never hold a marker cookie (the existing case stays). |
| `tests/queueLifecycle.test.ts` | `current` is set as the first step of `wireQueue` (retain runs during auto-resume); dispose clears it; `retainOneShot` called on the current queue's changes; an old closing queue's late snapshot (after a new queue added a one-shot job) is ignored. |
| `tests/appReason.test.ts`, `tests/renderer/status.test.ts`, `tests/renderer/strings.test.ts` | The two new exports are app reasons and renderer keys in both languages; the Arabic uses تنزيل and Western digits. |
| `tests/extension/*` | Manifest: `cookies` leaves the banned list. `getAll` only on the menu path, after a successful build, with the built url; `button` always `null`; C6 mapping (a numeric `domain` is dropped and nothing throws, partitioned dropped, session `null`, floor, upper-case domain lowered, invalid dropped, 301 gives `null`, non-array gives `null`); C7 single resend with `cookies: null`; `buildHandoff` unchanged. |
| `tests/logins/wiring.test.ts` | `a5Extras` gives the sign-in step; `resolverProbe` maps with and without `signIn` and `acceptFinalUrl` (no `cookieFiles` key without `signIn`); `killThenSweep` sweeps only when `kill` resolves `true`, resolves with its answer, passes a rejection through without sweeping. |
| `tests/guards/a5Wiring.test.ts` | C31 guard on `src/main/index.ts`, each failure condition shown with an inline source sample. |

**Specs edited for type changes** (the tests lane edits these; the A4 re-check adds A4's own): `tests/handoff.test.ts` peek `toStrictEqual` (about lines 1286, 1292) and STORED `toEqual` (about 1351, 1375, 1405) gain `oneShotCookies`; `tests/ipc.test.ts` `deps()` fixture (about line 120) gains `oneShot`, and the stub peeks (about 2121, 2132, 2330) gain `oneShotCookies: null`; the `tests/ipcHandoff.test.ts` fixture likewise; `tests/ipcPairing.test.ts` `const deps: HandlerDeps` (about line 82)
gains `oneShot: { hold: () => undefined }`; the three `createQueueLifecycle({...})` literals in
`tests/queueLifecycle.test.ts` (about lines 148, 418, 465) gain `retainOneShot: () => undefined`
(`retainOneShot` stays a required field); A4's `resolve` stubs and `Resolution`/peek shape assertions gain `pass`, listed by line at the A4 re-check.

Mutants (tests lane, scratch reference outside the repository), at least: pass 2 after `UNREACHABLE`; trigger (c)
accepting an app text; `cookiesFor` suffix without the dot; path prefix without the `/` boundary; secure ignored; file
not removed on a late `close`; aria2 given cookies; `pass: 2` for a pass-1 result; cookies kept after `ready`; the
getter not nulled at end; `noSignIn` left in `index.ts` (killed by the guard); `killThenSweep` sweeping on `false`; `--no-part` added; `retain` from a non-current queue;
`safeReason` returning the classifier's tool text.

## 10. Docs (living only)

`README.md` (right-click carries the link's cookies for that one download; such links download on one connection;
residuals R1 to R4; downgrade note, section 7); `docs/manual-checklist-phase2.md` (A5 rows: login-gated file answering
403; one redirecting to a login page; a CDN redirect; stop leaves no `yt-dlp`; temp folder empty after each run;
private video by right-click; partitioned-cookie site; R1 subdomain check; R2 ffmpeg command line on a live stream);
`docs/api-conventions.md` (`cookies` rules, `isWireCookie`); `.ai/context/critical-modules.md`;
`.ai/context/error-contract.md` (the two texts); `.ai/context/project-tree.md` (`src/main/logins/`);
`docs/persistence.md` (`tmp/`); `docs/integrations/` (plain-file mode, cookie run flags); `TODO.md` (provisional
decisions, residuals, the review-rule deviation).

## 11. Remaining risks

- DR2: a `menu` hand-off with pass 2 can reach the poll stop.
- R1, R2 rest on upstream behaviour that was not probed here; both are manual rows.
- P7e partial: a redirect to a second host with a matching cookie is a manual row (frozen).
- `chrome.cookies.getAll` partition behaviour is not probed: C6 drops anything with a `partitionKey`.

## 12. Provisional decisions (orchestrator for the owner)

| # | Question | Default (PROVISIONAL) | Alternative |
|---|---|---|---|
| A5-Q1 | DR1: which reasons `safeReason` rewrites | The classifier's text only; the run's own fixed texts kept | Rewrite every reason, plus a typed marker so `toolFailure` still works |
| A5-Q2 | DR2: `menu` `probing` up to 110 s | Accept | Skip pass 2 when pass 1 took more than 45 s |
| A5-Q3 | DR5: holding cookies before the first start | `Queue.add(req, onLoneJob?)` | `QueueAdd` carries the cookies (puts them inside `Queue`) |
| A5-Q4 | Body too large because of cookies | Resend once with `cookies: null` | Refuse with a new toast text |
| A5-Q5 | Menu item text | Unchanged; README explains | A wording that names the sign-in |
| A5-Q6 | N30: `unsupported site` cookie pass | File probe only | A yt-dlp cookie pass too |
| A5-Q7 | Cookie file write failure | Probe `STOPPED_EARLY`; job `GENERIC_FAILURE`, retryable | A new text |
| A5-Q8 | DR6: pass 2 after a yt-dlp `HTTP Error 401`/`403` | Yes (`chain`) | Frozen triggers only; a 401/403 direct file then never uses the cookies |
| A5-Q9 | R1, R2 | Named residuals, manual rows | Probe both first; for R1 a downloader of main's own (frozen Q11 alternative) |
| A3-Q18 | Pre-A3 build with an A5 `jobs.json` | README note | `version: 2` |
