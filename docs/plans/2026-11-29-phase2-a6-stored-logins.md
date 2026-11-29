# Fetchly Phase 2, Component A6: Stored logins

> **For agentic workers:** tests first (tests lane), then the sensitive lane. Workers run only the specs they touch and
> never commit. Any deviation from this plan: stop and report.

**Revision:** r-final FROZEN 2026-11-29 (critique rounds 1 to 3 applied; see the disposition tables).

**Contract:** `docs/superpowers/plans/2026-11-22-phase2-architecture.md` ("the frozen plan"), A3
(`docs/plans/2026-11-24-phase2-a3-handoff.md`) with amendments 1 to 5, A4 (`docs/plans/2026-11-25-phase2-a4-media-fallback.md`,
on `claude/phase2-a4-108a51`) and A5 (`docs/plans/2026-11-29-phase2-a5-one-shot-cookies.md`, "A5"). None is edited.
E-numbers mark where this plan is more specific. No `Outcome` and no wire error token is added: `storage_unavailable`,
`bad_site`, `login_expired` and `LARGE_BODY_LIMIT` already exist in `src/shared/protocol.ts`; the path `/v1/logins`
appears there only in comments and is added as a route here.

**Class:** SENSITIVE (frozen §6). Lanes: tests, then sensitive, then review-sensitive (Codex, the review of record).
**Review rule:** `AGENTS.md` and `src/main/server/AGENTS.md` ask for the owner's line-by-line review of
`src/main/server/**`, `src/shared/protocol.ts` and `extension/src/**`, and `docs/persistence.md` asks it for a new
persisted file. The owner's standing decision for Phase 2 (relayed 2026-11-29) replaces that review with the Codex
review-sensitive pass; the orchestrator records the deviation in `TODO.md`. PROVISIONAL items (section 12) are decided
by the orchestrator for the owner, except where section 12 says "owner amendment".

**Base and dependencies.** Planned against `main` at `30b0a2f` plus A5's frozen plan (`59496de`) and A4 as committed on
`claude/phase2-a4-108a51`. Neither A4 nor A5 is merged or implemented. **A6's tests lane and implementation start only
after A5 is merged** (A5 itself waits for A4). A6's branch is cut from `main` after that merge. Its first task re-checks
the table below against the merged A5 code, by file and line, and lists every A5 spec that A6 breaks: type changes
(`CookieSource`, `Resolution.pass`, `HandlerDeps`), behaviour and source-scan specs (A5 C5 "no other `chrome.cookies`
call exists", the extension case "`getAll` only on the menu path", the A5 wiring guard). Any difference in name,
parameter order or meaning: stop and report (the plan is amended, not worked around).

| A5 symbol | Where (A5 plan) | What A6 does with it |
|---|---|---|
| `runPasses(probe, url, headers, cookies, signal)` | `src/main/logins/passes.ts` (C11 to C14) | Gains an optional sixth parameter `stored` (E14); pass 3 joins after passes 1 and 2. C11 to C13 unchanged; C14 changes only when a stored login matches (E15). |
| `ProbeSignIn = { cookies; tools: 'chain' \| 'fileOnly' }` | `probe.ts` (4.4) | `tools` gains `'ytdlpOnly'` (E18). |
| `ProbeOptions.signIn`, `cookieFiles`; the cookie file per process; `safeReason` site | `probe.ts` (C16 to C18) | Unchanged for `chain`/`fileOnly`; `probeUrl` gains the `ytdlpOnly` branch (E18). |
| `ProbeError.fromFile` | `probe.ts` (C17) | Read by the pass-3 trigger (E15). |
| `Resolution.pass: 1 \| 2`; "every `button` result has `pass: 1`" | `fallback.ts` (A4↔A5) | Becomes `1 \| 2 \| 3`; a `button` page result may be `pass: 3` (E17). |
| `ResolverDeps.probe(url, headers, signal, acceptFinalUrl?, signIn?)` | `fallback.ts` (C12) | Unchanged. `ResolverDeps` gains an optional `storedLogin` (E17). |
| `handoff.ts` C9 `pass = resolution.pass === 2 ? 2 : 1`; `onFailed`; `PLAYLIST_SIGN_IN` mapping | `handoff.ts` (C8 to C10, C14) | C9 unchanged (pass 3 maps to 1, so one-shot cookies drop at `ready`); `onFailed` maps `LOGIN_EXPIRED` (E19). |
| `CookieSource = { origin: 'oneShot'; cookies }` | `engines/engine.ts` (C22) | Widened with `{ origin: 'stored'; site; cookies }` (E21). |
| `oneShotSignIn(store)` | `logins/oneShot.ts` (C22) | Wrapped, not replaced, by `storedSignIn` (E20). |
| `a5Extras`, `resolverProbe`, `killThenSweep`; guard `tests/guards/a5Wiring.test.ts` | `logins/wiring.ts` (C31) | `a5Extras` stays exported with its unit row but is no longer called from `index.ts`; `a6Extras` takes its place. `resolverProbe` stays the one call in `createResolver`'s argument; `pastedProbe` calls `resolverProbe` itself, inside `wiring.ts` (E22). The A5 guard is edited and an A6 guard added (E24). |
| `safeReason`, `safeClassify`, `SIGN_IN_HIDDEN` | `logins/safeReason.ts`, `appReason.ts` (C17, C30) | Unchanged; they cover every stored-login run. |
| `cookieRunArgs`, `MediaEngineOptions.cookieFiles`, one file per yt-dlp process | `ytdlp/args.ts`, `engines/media.ts` (C18, C19a, C24) | Unchanged; a stored source writes its file the same way. |
| Plain-file guard `ctx.extras?.cookies?.origin === 'oneShot'` | `engines/media.ts` (C25) | Unchanged: a stored source never reaches plain-file mode (E20). |
| `isWireCookie`, `COOKIE_PAIR_MAX`, `COOKIE_DOMAIN_MAX`, `COOKIE_PATH_MAX` (and `COOKIES_MAX`, already on `main`) | `shared/protocol.ts` (C1) | Reused by `/v1/logins` (E2) and the decrypted entry (E11). |
| `toWireCookies(raw)` | `extension/src/lib/handoffInput.ts` (C6) | Its per-element mapping is extracted as `toWireCookie(el)`; `toWireCookies` keeps its behaviour (E7). |
| `PLAYLIST_SIGN_IN` text "... need Use my login for this site" | `appReason.ts` (C30) | The control it names now exists (the popup button, E8). |

A4 symbols used: `toolFailure(e)` (unchanged; it compares only `NOT_INSTALLED`, `TIMED_OUT`, `STOPPED_EARLY`), the
`button` budget `BUDGET_MS` (unchanged, E17), Y23 row 0b (`fallback.ts`, the line that tests `PROTECTED` and
`LOGIN_REQUIRED`; it gains `LOGIN_EXPIRED`, DR4).

## Critique r1 disposition

Findings files: `.superpowers/sdd/a6/r1-{design,implementation-readiness,codebase-details}.md` (git-ignored).
D = design, R = readiness, K = codebase details. Every BLOCKING item is fixed.

| Item | Result | Where |
|---|---|---|
| D1, K11 (B) removal on bad plaintext widens frozen rule | FIXED | E11 split; DR2 records it; a bad cookie inside an entry is dropped, not the entry |
| K1 (B), D2 time bounds | FIXED | E17: only yt-dlp passes precede pass 3; DR5, A6-Q6 and A6-Q7's alternative removed |
| K2 (B) `chrome.tabs` in the popup | FIXED | E6, E8: the worker queries the active tab; the popup names no `chrome.tabs` |
| K3 (B) shared chunk from `protocol.ts` in the popup | FIXED | E8: the popup imports nothing new; `readReply` checks `site` with a local pattern |
| K4, R2 (B) extension deps and broken specs | FIXED | E6 deps types (optional); section 9 "Specs edited" rewritten |
| K5, R3 (B) save reply table and `paired` | FIXED | E6 ordered algorithm |
| R4 (B) popup and worker interfaces | FIXED | E8 |
| R5 (B) Arabic texts | FIXED | E8, E12, §4.3 notice, E26 |
| R6 (B) store and loader signatures | FIXED | §4.3 types, E9a |
| R7, K6 (B), D8 wiring unguarded | FIXED | E22, E24 (`storedLoginOf`, `pastedProbe`, `loginNotices`, guard rules) |
| R1 (B), K7 pass-3 cookie argument | FIXED | E15 `login` variable; mutant |
| D3, R12 N33 signal; `Local State` dependency | FIXED (residual) | E11 note, §6 R7, §11, manual row; removals listed in Settings (E25, E26) |
| D4 tab race, site not shown | FIXED | E6, E8: confirm step showing the site; the worker re-checks it |
| D5 existence oracle, SameSite | FIXED | §6 R8, R9 |
| D6 R5 examples | FIXED | §6 R5 |
| D7 delete promise | FIXED | §6, §10, set-aside notice text |
| D9, K4 manifest limits pin | FIXED | Section 9 |
| D10 sender rule, budget | FIXED | E6 |
| D11 full-store text | FIXED | E8 `loginStorage` text |
| D12 owner-only alternatives | FIXED | Section 12 |
| D13, R17 docs | FIXED | Section 10 |
| R8, K16 200 body | FIXED | E6 |
| R9 no throw | FIXED | E9a |
| R10 save round-trips | FIXED | E10 |
| R11 failed rename | FIXED | §4.3 read-only start |
| R13 both classifications | FIXED | E21 |
| R14 date formatter | FIXED | E26 |
| R15 leak test | FIXED | Section 9 |
| R16 `electronSealer` guard | FIXED | E24 guard |
| R18 `fake-chrome.ts` | FIXED | Section 9: specs inject stubs |
| R19 handoff-level acceptance | FIXED | Section 9 |
| R20, K8, K9, K10, K12, K17, K19 wording and types | FIXED | Header, A5 table, E2, §4.3, E22 |
| K13 specs list corrections | FIXED | Section 9 (`status.test.ts` uses `>= 15`, so it does not break) |
| K14 wider re-check | FIXED | Header |
| K15 quit order | FIXED | E24 |
| K18 `UNSUPPORTED_SITE` consequences | FIXED | E18, A6-Q12 |
| K20 reuse | FIXED | E2 (`hasExactKeys` exported from `routes.ts`), E9 (`pairing.ts` retry), §4.3 (`pairing.ts` parse structure) |

## Critique r2 disposition

Findings file: `.superpowers/sdd/a6/r2-implementation-readiness.md` (all 14 round-1 BLOCKING items confirmed closed).

| Item | Result | Where |
|---|---|---|
| N1 (B) replies after an await took `paired` from the first read (A2 AM-2) | FIXED | E6: every reply after step 1 goes through the final read |
| N2 (B) budget over 30 s | FIXED (r3: M1) | E6: `tabs.query` 1 s, both `getAll` in parallel under one 1 s deadline; AM-1-style row, 28 s |
| N3 (B) no timer source for the deadlines | FIXED | E6: optional `setTimer`/`clearTimer` deps, global fallback, specs inject them |
| N4 (B) function-valued popup strings break `view.test.ts` and `strings.test.ts` | FIXED | E8: every `Strings` value stays a plain string with `{site}`/`{count}` placeholders; `viewOf` fills them through `fsi`; `viewOf` defined for missing fields; section 9 lists the spec edits |
| N5 `removedLogins`, `loginsAside`, placement | FIXED | E24 |
| N6 `savedAt` above the Date range | FIXED | §4.3, E10: cap 8 640 000 000 000 000 |
| N7 site minimum 3 vs 4 | FIXED | E8: 3 |
| N8 DR2(b) widened the frozen rule | FIXED | DR2, E11: bad plaintext is treated as a decrypt error (same retry, same `available()` condition) |
| N9 isolation rule | FIXED | E8 |
| N10 A5 guard changes two conditions | FIXED | E24 |

## Critique r3 disposition

Findings file: `.superpowers/sdd/a6/r3-codebase-details.md` (N1, N3, N4 confirmed closed). Round 3 was the last round;
its items were mechanical and fixed by the plan author.

| Item | Result | Where |
|---|---|---|
| M1 (B) worst case left out `client.call`'s own read | FIXED | E6: `getAll` deadline 1 s, row 28 s with a 2 s margin |
| M2 (B) `View.login` and `paired` | FIXED | E8: both non-null values require `reply.paired` |
| M3 `strings.test.ts:86` pin | FIXED | Section 9 |
| M4 `statusRow` returns a `Reply` | FIXED | E6 step 11 |
| M5 timer names | FIXED | Section 3, E6, E24 |

## 1. Scope

**In**
- `POST /v1/logins` (`{ site, cookies }` → `{ site, savedAt, count }`), its checks and its two own errors.
- `src/main/logins/store.ts`: the per-site store on a `Sealer` interface, `logins.json`, startup verification, the
  login match.
- Probe pass 3 (frozen §5 passes table) for every probe: `menu`, `button` and the pasted link.
- The stored-login sign-in step for yt-dlp media jobs at run time (login match), `login expired`.
- `login unreadable` (startup and run time), the startup notice, the Settings list with Delete, the IPC calls `logins`
  and `deleteLogin`.
- The popup's "Use my login for this site" button, its confirm step and the collection (`getAll({ url })` plus
  `getAll({ domain: site })`).

**Out**
- Login listing or deletion over HTTP (frozen §1); stored logins for file jobs, aria2, `probeFile` or plain-file mode.
- Reading browser cookie databases; any app-side expiry or age rule (frozen Q4, Q13; open question A6-Q11).
- A public-suffix list (frozen Q8); a login tied to a pairing (Unpair and a port change keep logins).
- Any change to `jobs.json`, `settings.json` or `pairing.json` (section 7).
- `ytdlp/parse.ts` and its `RULES` (unchanged, as in A5).

## 2. Drift against the frozen plans (recorded here, not edited there)

| # | Frozen text | This plan | Decision |
|---|---|---|---|
| DR1 | §5 `login expired` row names the outcome, not a reason text | A fixed text `LOGIN_EXPIRED: 'login expired'` in `TEXTS` (amendment 5 §4): the pass-3 rejection, the job reason, the `login_expired` message. | none |
| DR2 | §5 `logins.json` row: "An entry is removed only on a decrypt error while `isEncryptionAvailable()` is true" | (a) A decrypt error removes only when an immediate second attempt also fails and `available()` is true after it (N33): narrower than the frozen rule. (b) "Decrypt error" also covers a blob whose decrypted text is not the JSON array `save` sealed (an integrity failure): same retry, same `available()` condition. A single element failing `isWireCookie` is dropped from the read, not the entry (E11). | A6-Q1 |
| DR3 | §6 files touched, A6 row (`SettingsDialog.tsx`, `ipc.ts`, `index.ts`, `engines/media.ts`, `probe.ts`; N41 adds `extension/**`) | Also `shared/protocol.ts`, `shared/types.ts`, `shared/errors.ts`, `preload/index.ts`, `appReason.ts`, `fallback.ts`, `handoff.ts`, `engines/engine.ts`, `logins/passes.ts`, `logins/wiring.ts`, `server/routes.ts` (export `hasExactKeys`), `shellStrings.ts`, the renderer string files, the new `server/loginRoutes.ts`, `logins/store.ts`, `logins/storedSignIn.ts`, `logins/electronSealer.ts`, the A5 guard and a new A6 guard. `ytdlp/parse.ts` is not touched. | none |
| DR4 | A4 §5: "A 'blocked' last pass throws `login required`, so candidates are not tried"; Y23 row 0b lists `protected` and `login required` | A blocked pass 3 throws `LOGIN_EXPIRED`; row 0b in `fallback.ts` gains it, so a `button` hand-off with an expired login tries no candidate (frozen precedence row "Blocked"). | none |
| DR5 | §3 `site` collection | The route also keeps only cookies in the site's scope (E3), as A5 DR4 does for the one-shot set. | none |
| DR6 | A5 §1 Out: "The pasted-link probe (no cookies: pass 1 only)" | Frozen §5 ("every probe, handed off or pasted"): the pasted probe runs pass 3 when a login matches (E22). | none |
| DR7 | §3 Popup states; spec "Use my login" as one action | A confirm step names the site before anything is read or sent (E8). | A6-Q15 |

## 3. Files

| File | Change |
|---|---|
| `src/shared/protocol.ts` | `SITE_MAX` 253; `siteOf(url)`, `isSite(v)`, `inSite(cookie, site)` (E1, E4); `LoginRequest`, `LoginSaved` types; `LOGINS_PATH = '/v1/logins'`. Imported by main and the worker only (never the popup). |
| `src/shared/types.ts` | `LoginInfo`, `LoginsView`; `FetchlyApi.logins()`, `FetchlyApi.deleteLogin(site)` (E25). |
| `src/shared/errors.ts` | Fixed codes `loginGone`, `loginDeleteUnsaved` with EN texts (E25). |
| `src/preload/index.ts` | `logins`, `deleteLogin`. |
| `src/main/server/routes.ts` | Exports its `hasExactKeys` (no behaviour change). |
| `src/main/server/loginRoutes.ts` (new) | `a6Routes(env: { logins: Pick<LoginStore, 'save'> }): Route[]`: `POST /v1/logins` (E2 to E5). |
| `src/main/logins/store.ts` (new) | `Sealer`, `LoginStoreDeps`, `createLoginStore`, `loadLoginsFile`, `saveLoginsFile` (§4.3). |
| `src/main/logins/electronSealer.ts` (new) | `electronSealer: Sealer` over `safeStorage`. The only file under `src/main` that imports `safeStorage` (guard, E24). |
| `src/main/logins/storedSignIn.ts` (new) | `storedSignIn(logins, inner)` (E20). |
| `src/main/logins/passes.ts` | Pass 3 (E14 to E16). |
| `src/main/logins/wiring.ts` | `a6Extras`, `storedLoginOf`, `pastedProbe`, `loginNotices` (E22, E24). |
| `src/main/appReason.ts` | `TEXTS.LOGIN_EXPIRED` and its export (E23). |
| `src/main/probe.ts` | `ProbeSignIn.tools` gains `'ytdlpOnly'`; `probeUrl` gains its branch (E18). |
| `src/main/fallback.ts` | `ResolverDeps.storedLogin?`; the page step passes it to `runPasses`; `Resolution.pass` `1 \| 2 \| 3`; row 0b gains `LOGIN_EXPIRED` (E17, DR4). |
| `src/main/handoff.ts` | `onFailed`: `LOGIN_EXPIRED` → `login_expired` (E19). |
| `src/main/engines/engine.ts` | `CookieSource` union (E21). |
| `src/main/engines/media.ts` | `LOGIN_REQUIRED` → `LOGIN_EXPIRED` for a stored source (E21). |
| `src/main/ipc.ts` | `HandlerDeps.logins: Pick<LoginStore, 'view' \| 'remove'>`; handlers `logins`, `deleteLogin` (E25). |
| `src/main/index.ts` | Load, verify, route, extras, resolver, pasted probe, notice, flush at quit (E24). |
| `src/main/shellStrings.ts` | `loginsNotice(aside)`, `loginsRemovedNotice(sites)`, EN and AR (E12). |
| `src/renderer/src/components/SettingsDialog.tsx` | "Saved sign-ins" list in the Browser panel (E26). |
| `src/renderer/src/strings.ts`, `strings.ar.ts` | `S.reasons['login expired']`; Settings texts; the two error codes in Arabic. |
| `extension/src/lib/handoffInput.ts` | Exports `toWireCookie(el)` (E7). |
| `extension/src/lib/loginInput.ts` (new) | `collectLogin(site, byUrl, byDomain)` (E7). |
| `extension/src/lib/view.ts` | `PopupMessage` `fetchly:saveLogin { site }`; six states; `Reply.site?`, `Reply.count?`; `View.login` (E8). |
| `extension/src/lib/messages.ts` | `HandlerDeps.tabs?`, `HandlerDeps.cookies?`; the `saveLogin` handler, gated (E6). |
| `extension/src/lib/popupModel.ts`, `extension/src/popup.ts`, `extension/popup.html` | `STATES` additions; `saveLogin(site)`; the button (E8). |
| `extension/src/lib/strings.ts` | EN and AR texts (E8). |
| `extension/src/service-worker.ts` | Passes `tabs: { query: (q) => chrome.tabs.query(q) }`, `cookies: { getAll: (d) => chrome.cookies.getAll(d) }` and its existing `setTimer`/`clearTimer` wrappers to `registerHandlers`; client `limits` gains `[LOGINS_PATH]: LARGE_BODY_LIMIT`. |
| `tests/errorTable.ts` | The two codes. |
| Tests, docs | Sections 9 and 10. |

## 4. Design

### 4.1 Site and route

| # | Rule |
|---|---|
| E1 | **`siteOf(url)`** (shared; never throws): `null` unless `url` is a string that parses as http(s) with no userinfo. `h = hostname` (already lower case and punycode). `null` when `h` ends with `.`, starts with `[` (IPv6), or its last label is all digits (WHATWG writes every IPv4 form as dotted decimal). One leading `www.` is removed. Returns the result when `isSite(result)`, else `null`. **`isSite(v)`**: a string of at most `SITE_MAX` (253) units matching `^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63})+$` (at least two labels), whose last label is not all digits and which does not start with `www.`. |
| E2 | **Route `POST /v1/logins`** (`path: LOGINS_PATH`, auth `token`, `bodyLimit: LARGE_BODY_LIMIT`), registered after the A3 routes. The server's check order runs first, unchanged. In the handler, in this order: `hasExactKeys(body, ['site', 'cookies'])` (the export of `routes.ts`), else `400 bad_request`; `cookies` an array of at most `COOKIES_MAX` elements each passing `isWireCookie`, else `400 bad_request`; `isSite(site)`, else `400 bad_site`; the scope filter (E3); `pairing === null`: `400 bad_request` (as A3); then `save` (E5). Nothing is echoed. |
| E3 | **Scope.** Each cookie is kept only when `inSite(cookie, site)`; others are dropped without an error. Kept set empty: `400 bad_request`, nothing changes. |
| E4 | **`inSite(c, site)`**: `d` = `c.domain` without its leading dot. True when `d === site`, `d` ends with `.` + `site` (a subdomain's cookie), or `site` ends with `.` + `d` and `d` holds a dot (a parent domain's cookie, from `getAll({ url })`). |
| E5 | **Save.** `logins.save(site, kept)` (E10). `{ ok: true, info }`: `200 { site: info.site, savedAt: info.savedAt, count: info.count }`. `{ ok: false }` (sealer unavailable, seal threw, store full, read-only start, a size limit): `503 storage_unavailable`, nothing written, nothing removed, no earlier login of that site changed. Cookie names and values are never logged, echoed or put in an error body (A5 C4). |

### 4.2 Extension

| # | Rule |
|---|---|
| E6 | **Message `fetchly:saveLogin { site }`** (exactly the keys `type` and `site`; `site` is `null` or a string passing `isSite`; anything else is refused as A2 refuses a malformed popup message). Accepted only from this extension's popup by A2's full rule (`fromPopup`: `sender.id === runtime.id`, `sender.url === runtime.getURL('popup.html')`, no `sender.tab`). New optional deps: `tabs?: { query(q: { active: true; lastFocusedWindow: true }): Promise<unknown> }`, `cookies?: { getAll(d: { url: string } \| { domain: string }): Promise<unknown> }`, `setTimer?: (fn: () => void, ms: number) => unknown` and `clearTimer?: (handle: unknown) => void` (all optional, so the existing `registerHandlers({...})` literals compile; an absent `tabs` or `cookies` counts as a failed call; absent timers fall back to `globalThis.setTimeout`/`clearTimeout`; `service-worker.ts` passes its existing `setTimer`/`clearTimer` wrappers, as it does for the client, and the specs inject fake timers). Deadlines (a timeout counts as a failed call, the late answer is ignored): `tabs.query` 1 000 ms; the two `getAll` calls run together under one 1 000 ms deadline. **Order** (all inside A2's AM-5 `gated`, so a pair, unpair or save already running answers `operationRunning`; a save never changes `gen`). Every reply after step 1 is built by the final read (AM-2: nothing is awaited between that read and the reply): `withFinalRead(state, extra?: { site?: string; count?: number })`, A2's function gaining the optional `extra` merged into the reply; its read failing gives `blocked()`, its read `null` gives `held = null` and `{ state: 'notPaired', paired: false }`; otherwise `{ state, paired: true, ...extra }`. 1. `rec = store.read()`: failed → `blocked()`; `null` → `held = null`, `{ state: 'notPaired', paired: false }` at once, with no `tabs` or `cookies` call. 2. `tabs.query(...)`: the first element's `url` if it is a string; a failed call, an empty or non-array answer, or no string `url`: `withFinalRead('loginBadTab')`. 3. `s = siteOf(url)`: `null`, or a non-null `site` with `s !== site`: `withFinalRead('loginBadTab')`. 4. `site === null`: `withFinalRead('loginConfirm', { site: s })`; nothing is read from `cookies`. 5. `getAll({ url })` and `getAll({ domain: s })` together (a failed call counts as `[]`); `collectLogin(s, a, b)` (E7): `none` → `withFinalRead('loginNoCookies')`, `tooMany` → `withFinalRead('loginTooMany')`. 6. `r = client.call(LOGINS_PATH, { site: s, cookies })`. 7. `r` is `storage_blocked` → `blocked()`. 8. `not_paired` → `withFinalRead('checking')` (the popup then asks for the status; nothing was saved). 9. `isRemoval(r)` → `held = null`, then `withFinalRead('notPaired')` (A2's removal row; a non-null final read gives `paired: true`). 10. `refused` `503 storage_unavailable` → `withFinalRead('loginStorage')`; `refused` `400 bad_site` → `withFinalRead('loginBadTab')`; `too_large_local` → `withFinalRead('loginTooMany')`. 11. Other failures: `withFinalRead(statusRow(r).state)` (the same rows a status gives). 12. `ok`: a body with exactly the keys `site`, `savedAt`, `count`, `site === s`, `savedAt` a safe integer `>= 0`, `count` an integer 1 to 300: `withFinalRead('loginSaved', { site: s, count })`; else `withFinalRead('mismatch')`. **Worst case, AM-1 style** (save message): read 4, `tabs.query` 1, `getAll` 1, call 18 (`client.call`'s own read 4, hello 5, request 5, removeIf 4; AM-1's Status row less its final read), final read 4 = **28 s**; confirm message: read 4, `tabs.query` 1, final read 4 = 9 s. Both under the popup's 30 s (`popupModel.ts` `GIVE_UP_MS`): the save message keeps a 2 s margin and carries AM2-2's condition on the proof computation as the status does. |
| E7 | **`collectLogin(site, byUrl, byDomain)`** (pure, never throws; `extension/src/lib/loginInput.ts`): each list that is not an array counts as `[]`; each element goes through `toWireCookie` (A5 C6's element mapping, now exported from `handoffInput.ts`: `null` for a partitioned or invalid cookie); `null`s and cookies failing `inSite(c, site)` are dropped; duplicates (same `domain`, `path` and `name`) keep the first, `byUrl` first. Result: `{ ok: false, why: 'none' }` when empty, `{ ok: false, why: 'tooMany' }` above `COOKIES_MAX` (never truncated), else `{ ok: true, cookies }`. |
| E8 | **Popup.** `View` gains `login: 'offer' \| 'confirm' \| null`, and both non-null values require `reply.paired` (with `paired: false` every state, `loginConfirm` and `loginSaved` included, gives `login: null`; the worker never sends those two unpaired, but `viewOf` is total): `'confirm'` when `reply.state === 'loginConfirm'` and `reply.site` is set; `'offer'` when the state is `connected`, `loginSaved`, `loginNoCookies`, `loginTooMany`, `loginStorage` or `loginBadTab`; else `null`. One button `#save-login`, hidden when `login === null`, labelled `t.loginOffer` or `t.loginConfirmButton`. `PopupModel.saveLogin(): void`: when the current reply is `loginConfirm` with a `site`, it requests `{ type: 'fetchly:saveLogin', site }`; otherwise `{ type: 'fetchly:saveLogin', site: null }`. `popupModel.ts` `STATES` gains the six states. `Reply` (view.ts and the test fixture) gains `site?: string` and `count?: number`. `readReply` keeps `site` only when it is a string of 3 to 253 units matching `^[a-z0-9_.-]+$` (a local check, the same minimum as `isSite`: the popup imports nothing from `src/shared/protocol.ts`, so no shared chunk carries worker strings) and `count` only when an integer 1 to 300; a `loginSaved` without both, or a `loginConfirm` without `site`, becomes `{ state: 'mismatch', paired }`. **Every `Strings` value stays a plain string** (no functions, no isolate marks in the table): `loginConfirm`, `loginHint` and `loginSaved` hold the placeholders `{site}` and `{count}`. `viewOf` fills them with `fill(text, { site, count })`, which inserts `fsi(site)` and `fsi(String(count))` (`fsi` from `src/shared/i18n`, already imported by `strings.ts`; isolation in both languages, Western digits). `viewOf` for `loginConfirm` with `site`: title `fill(t.loginConfirm)`, hint `fill(t.loginHint)`, `login: 'confirm'`; for `loginSaved` with `site` and `count`: title `fill(t.loginSaved)`, hint `''`, `login` by the rule above; either of them missing a field: exactly the `mismatch` view (title `t.mismatch`, its hint) with `login: null`. Every other state keeps `title = t[reply.state]`; the four other new states have hint `''`. The popup source names no `chrome.tabs` and no `chrome.cookies`. Texts (key: EN / AR): `loginOffer`: "Use my login for this site" / "استخدم تسجيل دخولي لهذا الموقع"; `loginConfirmButton`: "Save sign-in" / "حفظ تسجيل الدخول"; `loginConfirm`: "Save your sign-in for {site}?" / "حفظ تسجيل دخولك لموقع {site}؟"; `loginHint`: "Fetchly keeps it encrypted on this PC and uses it for downloads from {site} and its subdomains until you delete it in Settings." / "يحتفظ به Fetchly مشفّرًا على هذا الكمبيوتر ويستخدمه لتنزيلات {site} ونطاقاته الفرعية إلى أن تحذفه من الإعدادات."; `loginSaved`: "Saved the sign-in for {site} ({count} cookies)" / "حُفظ تسجيل الدخول لموقع {site} ({count} من ملفات تعريف الارتباط)"; `loginNoCookies`: "No sign-in for this site was found in this browser. Sign in first." / "لم يُعثر على تسجيل دخول لهذا الموقع في هذا المتصفح. سجّل الدخول أولًا."; `loginTooMany`: "This site's sign-in is too large to save" / "تسجيل الدخول لهذا الموقع أكبر من أن يُحفظ"; `loginStorage`: "Fetchly cannot store this sign-in right now, or 64 sign-ins are already saved (delete one in Settings)" / "لا يستطيع Fetchly حفظ تسجيل الدخول هذا الآن، أو أن 64 تسجيل دخول محفوظة بالفعل (احذف واحدًا من الإعدادات)"; `loginBadTab`: "Open the site's page in this window, then try again" / "افتح صفحة الموقع في هذه النافذة ثم حاول مرة أخرى". The manifest is unchanged (A5 added `cookies`; `tabs` stays banned: `tab.url` is readable through the http(s) host permissions, manual row). |

### 4.3 Store (`src/main/logins/store.ts`)

```ts
interface Sealer { available(): boolean; seal(plain: string): Buffer; open(blob: Buffer): string }
interface LoginEntry { site: string; savedAt: number; count: number; blob: string }   // blob: base64 of seal()
interface LoginsFile { version: 1; logins: LoginEntry[] }
interface LoginStoreDeps {
  sealer: Sealer; wallNow(): number; save(file: LoginsFile): void;
  setTimer(fn: () => void, ms: number): unknown; clearTimer(handle: unknown): void;
}
interface LoginStore {
  save(site: string, cookies: readonly WireCookie[]): { ok: true; info: LoginInfo } | { ok: false };
  remove(site: string): boolean;
  match(url: string): { site: string; cookies: readonly WireCookie[] } | null;
  verify(): string[];          // sites removed as unreadable (startup)
  view(): LoginsView;
  flush(): void;
  stopRetry(): void;
}
createLoginStore(deps: LoginStoreDeps, initial: { entries: LoginEntry[]; readOnly: boolean }): LoginStore
loadLoginsFile(dir: string): { entries: LoginEntry[]; readOnly: boolean; notice: string | null; aside?: string | null }
saveLoginsFile(dir: string, file: LoginsFile): void   // writeAtomic to <dir>/logins.json; may throw
```

| # | Rule |
|---|---|
| E9 | **Memory and disk.** Memory holds entries (blobs, never plaintext) and is authoritative; every change writes the whole file through `deps.save`. A failed write sets `unsaved` and is retried on the next change, every 30 s and at `flush`, mirroring `pairing.ts` (`armRetry`, `clearRetry`, S11); `stopRetry` stops the timer, and `flush` still writes after it. At most `MAX_LOGINS` 64 entries (A6-Q4). |
| E9a | **No throw.** `save`, `remove`, `match`, `verify`, `view`, `flush` and `stopRetry` never throw. A throw from `sealer.available()` counts as `false`; from `seal` as a failed save; from `open` as a decrypt error; from `deps.save` as a failed write. |
| E10 | **`save(site, cookies)`**: `{ ok: false }` and no change when: read-only start; `available()` is false; `!isSite(site)`; `cookies.length` outside 1 to 300; `site` is new and 64 entries exist; `seal(JSON.stringify(cookies))` throws; or the base64 blob is over 1 048 576 units. Otherwise the entry for `site` is replaced (same position) or appended, with `savedAt = Math.min(SAVED_AT_MAX, Math.max(0, Math.floor(deps.wallNow())))` (display only; `SAVED_AT_MAX` = 8 640 000 000 000 000, the largest valid `Date`) and `count = cookies.length`, then written (a failed write still answers `ok: true`; `view().unsaved` tells). So every state `save` produces loads back through `loadLoginsFile`. The plaintext string is not kept. |
| E11 | **Reading a blob** (inside the store, for `match` and `verify`). An *attempt* is: base64 decode, `open`, `JSON.parse`, and an `Array.isArray` check; it fails when any step throws or the result is not an array (DR2 b: a decrypt error). (1) When an attempt fails: `available()` false keeps the entry; else a second attempt is made at once; it failing with `available()` still true removes the entry, else the entry is kept (or, if the second attempt succeeds, used). A failed read gives `null`. (2) Elements failing `isWireCookie` are dropped from the read (the entry and its `count` stay); none left: the read gives `null` and the entry stays (not a decrypt error; the user can delete it). A removed entry is written as one change and its site appended to the session's `removed` list (E25). The error is never logged, shown or kept. **Note (N33, not probed):** on Windows `available()` is true for the whole run after `ready` (P3), so it cannot tell a transient failure from a permanent one; `safeStorage` keys come from the app's `Local State` file under the profile, so losing that file makes every blob fail and every login is removed (residual R7, manual row). |
| E12 | **`verify()`** runs once in `main()`, after `ready` (P3) and before the server listens and before the window is shown: every entry is read once (E11) and the plaintext dropped at once. Removals are written once, after the loop. It returns the removed sites in file order. Notices (`shellStrings`): `loginsRemovedNotice(sites: readonly string[]): string`, one sentence per site joined by `' '`: EN "The saved sign-in for {site} could not be read and was removed." / AR "تعذّرت قراءة تسجيل الدخول المحفوظ لموقع {fsi(site)}، فحُذف." (token `login unreadable`). |
| E13 | **`match(url)`** (frozen "Login match"): host = `new URL(url).hostname` (unparsable, non-http(s), trailing dot or `[`: `null`); the entries whose `site` equals host or is a suffix of it after a `.`; the longest wins; its blob is read (E11); a `null` read gives `null` (no shorter site is tried). Nothing else reads a blob. |

**`logins.json`.** `loadLoginsFile(dir)` never throws; it follows `loadPairingFile`'s structure (`isPlainObject`,
`parseEntry`, `parseFile`). Missing: `{ entries: [], readOnly: false, notice: null }`. Valid: `version === 1`; `logins` an
array of at most 64; each entry an object with `site` (`isSite`), `savedAt` (integer 0 to `SAVED_AT_MAX`, so `addedTitle` never
throws; a future value is accepted, display only), `count` (integer 1 to 300), `blob` (a string of 4 to 1 048 576 units matching
`^[A-Za-z0-9+/]+={0,2}$` with length divisible by 4); sites unique. Unknown keys, at the top level and in an entry, are
ignored (entries are rebuilt from known keys, as `pairing.json` and `jobs.json`). Any rule failing, or an unreadable
file: renamed to `logins.json.corrupt-<ms>`; `{ entries: [], readOnly: false, notice, aside }`. If the rename fails:
`{ entries: [], readOnly: true, notice, aside: null }`: the store refuses every `save` until restart, so the intact file
is never overwritten. Notice (`shellStrings.loginsNotice(aside: string | null)`): EN `aside` set: "The saved sign-ins
could not be read and were set aside as {aside}. That copy still holds them, sealed; delete it to remove them. Save your
sign-ins again from the browser." / `null`: "The saved sign-ins could not be read. Fetchly will not save sign-ins until
it restarts." AR set: "تعذّرت قراءة تسجيلات الدخول المحفوظة، فنُقلت جانبًا باسم {fsi(aside)}. ما زالت تلك النسخة تحتفظ بها
مشفّرة؛ احذفها لإزالتها. احفظ تسجيلات دخولك من جديد من المتصفح." / `null`: "تعذّرت قراءة تسجيلات الدخول المحفوظة. لن يحفظ
Fetchly تسجيلات الدخول حتى يُعاد تشغيله."

### 4.4 Pass 3

```ts
runPasses(probe, url, headers, cookies: () => readonly WireCookie[] | null, signal,
          stored: (url: string) => readonly WireCookie[] | null = () => null): Promise<{ probe: ProbeResult; pass: 1 | 2 | 3 }>
```

| # | Rule |
|---|---|
| E14 | **Where.** `runPasses` keeps A5's steps. Pass 3 is tried at exactly three points: after any pass-1 rejection for which pass 2 was not attempted (A5 C12 steps 1 to 4 rethrew); after a pass-2 rejection; after a pass-2 playlist. |
| E15 | **Trigger and call.** On a rejection `e` of the previous pass, in this order: `signal.aborted`: rethrow `e`; `e` is not a `ProbeError`, or `e.fromFile`, or `e.reason !== LOGIN_REQUIRED`: rethrow `e`. After a pass-2 playlist: `signal.aborted` gives `ProbeError(PLAYLIST_SIGN_IN)`. Then `const login = stored(url)`, called exactly once; `login === null \|\| login.length === 0`: rethrow `e` (after a playlist: `ProbeError(PLAYLIST_SIGN_IN)`, as A5 C14). Else `probe(url, headers, signal, undefined, { cookies: login, tools: 'ytdlpOnly' })`. The one-shot getter is never called for pass 3. A yt-dlp `HTTP Error 401`/`403` line (A5 trigger c) does not trigger pass 3 (frozen trigger: `login required` only). A throw from `stored` becomes the rejection of `runPasses` (it is `async`). |
| E16 | **Result.** `media` or `playlist`: `{ probe, pass: 3 }` (a pass-3 playlist is usable; its items run with the stored login by login match, E20). `file` cannot come (E18). A rejection whose reason is `LOGIN_REQUIRED`: `ProbeError(LOGIN_EXPIRED)` (frozen "Blocked" with a stored login). Any other rejection: rethrown unchanged (the last pass run decides; `TIMED_OUT`, `STOPPED_EARLY`, `NOT_INSTALLED` keep `toolFailure`'s answer, A5 DR1). |
| E17 | **Resolver and time.** `ResolverDeps.storedLogin?: (url: string) => readonly WireCookie[] \| null` (absent: `() => null`, so A4's and A5's specs compile). The page step, `menu` and `button`, passes it as `runPasses`' sixth argument; candidates never get it. `Resolution.pass` is `1 \| 2 \| 3`; a candidate result keeps `pass: 1`; a `button` page result may be `pass: 3`. **Bound (the page-step bound A4 §5 asks for):** pass 3 runs only after a yt-dlp `login required` (`fromFile` false) or a pass-2 playlist, so every pass before it was one yt-dlp process that ended with a classification, not `TIMED_OUT`: at most 35 s each (30 s plus the 5 s kill grace, a safe upper bound). `menu`: at most 35 + 35 + 35 = 105 s, plus the 10 s ack: inside A5's 110 s (A5 DR2) and the 120 s poll stop; A6 does not lengthen the `menu` bound. `button` (no pass 2): page step at most 70 s, so candidates keep at least 30 s of A4's 100 s; A4's overall timer still ends the page step and gives `TIMED_OUT` (A6-Q7). Row 0b in `fallback.ts` gains `e.reason === LOGIN_EXPIRED` (DR4). |
| E18 | **`tools: 'ytdlpOnly'`** in `probeUrl`: the yt-dlp process with its cookie file (A5 C18, C19a), reasons through `safeReason` (A5 C17). The two hand-over cases never call the file probe: `unsupported site` and a generic `direct` answer each throw `ProbeError(UNSUPPORTED_SITE)` (A6-Q12). `fromFile` stays `false`. Consequences: on `button` that rejection is not row 0b or 0c, so A4's candidates are tried; a direct file that only works with the login is not offered (stored logins never serve file jobs, frozen §1). |
| E19 | **Slot.** `onFailed`: `e.reason === LOGIN_EXPIRED` ends the slot `login_expired` with `message` = `LOGIN_EXPIRED` (checked before the `probe_failed` fallthrough). C9 is unchanged: `resolution.pass === 3` gives `pass = 1`, so `Live.cookies` drops at `ready` and `oneShotLogin` stays `false` (frozen "Passes 1 and 3 never set it"). The stored cookies are never held by the slot: only `runPasses` reads them, for one probe. |

### 4.5 Runs

| # | Rule |
|---|---|
| E20 | **`storedSignIn(logins: Pick<LoginStore, 'match'>, inner: SignInStep): SignInStep`**: `c = inner(job)` (A5's `oneShotSignIn`; its throw passes through); `c !== null`: `c`. `job.oneShotLogin`: `null` (not reached: `inner` gave cookies or threw). `job.kind !== 'media'`: `null` (no stored login for file jobs, aria2 or plain-file mode). Else `m = logins.match(job.url)`: `null` gives `null`; else `{ origin: 'stored', site: m.site, cookies: m.cookies }`. Every start, retry, auto-retry and resume calls it, so a login saved, replaced or deleted while a job runs applies from that job's next start; the running process keeps the file it got (A6-Q14). |
| E21 | **`CookieSource`** = `{ readonly origin: 'oneShot'; readonly cookies: readonly WireCookie[] } \| { readonly origin: 'stored'; readonly site: string; readonly cookies: readonly WireCookie[] }`. `MediaEngine` writes the file for either (A5 C24). Every `safeClassify` result of a start whose `ctx.extras.cookies.origin === 'stored'`, from the height check's `close` and from the download's `close` alike, whose reason is `LOGIN_REQUIRED`, becomes `{ outcome: 'failed', reason: LOGIN_EXPIRED, retryable: false }`. A one-shot run and aria2 code 24 keep `login required` (frozen). `site` is never put in an event, a reason or a log. |
| E22 | **Wiring functions** (`src/main/logins/wiring.ts`, no Electron import): `a6Extras(oneShot, logins)` = `composeExtras(storedSignIn(logins, oneShotSignIn(oneShot)))`. `storedLoginOf(logins: Pick<LoginStore, 'match'>)` = `(url) => logins.match(url)?.cookies ?? null`. `pastedProbe(deps: { probeUrl; exe(): Exe; fetch; cookieFiles; storedLogin: (url: string) => readonly WireCookie[] \| null }): (url: string) => Promise<ProbeResult>` = `(url) => runPasses(resolverProbe(deps), url, { referer: null, userAgent: null }, () => null, new AbortController().signal, deps.storedLogin).then((r) => r.probe)`. Its pass 1 calls `probeUrl(url, exe, fetch, 30000, { headers: { referer: null, userAgent: null }, signal })`, the same argv as today's `probeUrl(url, exe)` (pinned by a spec). `loginNotices(t: Pick<ShellStrings, 'loginsNotice' \| 'loginsRemovedNotice'>, aside: string \| null \| undefined, removed: readonly string[]): string[]`: `[]`, plus `t.loginsNotice(aside)` when `aside !== undefined`, plus `t.loginsRemovedNotice(removed)` when `removed.length > 0`. |

### 4.6 Texts, IPC, Settings and wiring

| # | Rule |
|---|---|
| E23 | `TEXTS.LOGIN_EXPIRED: 'login expired'`, exported as `LOGIN_EXPIRED` from `appReason.ts`; `passes.ts`, `handoff.ts`, `fallback.ts` and `media.ts` import it. Renderer `S.reasons['login expired']`: EN `login expired`, AR `انتهت صلاحية تسجيل الدخول المحفوظ`. |
| E24 | **`index.ts`.** Placed after `serverDeps` and the pairing load (`loadedPairings`, about lines 103-113) and before `createQueueLifecycle` (about line 135, whose `extrasFor` is evaluated at once): `const loadedLogins = loadLoginsFile(userData)`; `let loginsAside: string \| null \| undefined = loadedLogins.aside` (`undefined` when the file loaded or was missing); `const logins = createLoginStore({ sealer: electronSealer, wallNow: Date.now, save: (f) => saveLoginsFile(userData, f), setTimer: serverDeps.setTimer, clearTimer: serverDeps.clearTimer }, loadedLogins)`; `let removedLogins: readonly string[] = logins.verify()`, before `startServer`; when the file was not read (rename failed) `loadLoginsFile` returns `aside: null`, so the notice still shows; `for (const route of a6Routes({ logins })) register(route)` after the `a3Routes` loop; `extrasFor: a6Extras(oneShot, logins)`; `createResolver`'s argument gains `storedLogin: storedLoginOf(logins)`; `HandlerDeps.probe: pastedProbe({ probeUrl: (...a) => tools.shared(() => probeUrl(...a)), exe, fetch, cookieFiles, storedLogin: storedLoginOf(logins) })`; `HandlerDeps.logins: logins`; `startupNotice` appends `...loginNotices(t, loginsAside, removedLogins)` after the jobs and pairing parts, then sets `loginsAside = undefined` and `removedLogins = []` (as `pairingAside`). A module-level `flushLogins: (() => void) \| null` is set in `main()` to `() => { logins.flush(); logins.stopRetry(); }`; `before-quit` calls `flushLogins?.()` right after `flushPairings?.()` (so after `stopServer?.()`: no save can land after the last write). **Guards:** the A5 guard `tests/guards/a5Wiring.test.ts` changes two conditions: (1) "`extrasFor` holds an `a5Extras(...)` call" becomes "`extrasFor` holds an `a6Extras(...)` call"; (2) the same-`oneShot` check names `a6Extras`' first argument (was `a5Extras`') with `createHandlers({ oneShot })` and `retainOneShot`. Its other rules are unchanged; the A5 re-check confirms the list by line. New `tests/guards/a6Wiring.test.ts` (same `ts.createSourceFile` method) fails when: `logins.verify()` is not called, or not before `startServer`; the `a6Routes(...)` registration is missing or comes before the `a3Routes` loop; the `storedLogin` property of `createResolver`'s argument does not hold a `storedLoginOf(...)` call; the `probe` property of `createHandlers`' argument does not hold a `pastedProbe(...)` call, or its `logins` property is missing; `a6Extras`, `storedLoginOf` (both calls), `a6Routes` and `createHandlers` do not name the same `logins` identifier (one `createLoginStore` call); `before-quit` does not call `flushLogins?.()` after `stopServer?.()`; `startupNotice` does not call `loginNotices`; and, over `src/main/**`, any file other than `logins/electronSealer.ts` names `safeStorage`, or `electronSealer.ts` calls a `safeStorage` member other than `isEncryptionAvailable`, `encryptString` and `decryptString`. |
| E25 | **IPC.** `LoginInfo = { site: string; savedAt: number; count: number }`; `LoginsView = { logins: LoginInfo[] (file order); unsaved: boolean; available: boolean; removed: string[] }` (`removed`: sites removed as unreadable since start, at startup or run time, in order). Never a blob or a cookie. `logins(): Promise<LoginsView>`. `deleteLogin(site: string): Promise<Result<null>>`: non-string gives `fail('badRequest')`; unknown site `fail('loginGone')`; removed but `unsaved` gives `fail('loginDeleteUnsaved')`; else `ok(null)`. Codes (EN / AR): `loginGone` "This saved sign-in no longer exists" / "تسجيل الدخول المحفوظ هذا لم يعد موجودًا"; `loginDeleteUnsaved` "Deleted, but the change is not saved yet; Fetchly keeps trying" / "حُذف، لكن التغيير لم يُحفظ بعد؛ يواصل Fetchly المحاولة". |
| E26 | **Settings.** Under the paired browsers, a "Saved sign-ins" heading and list: each row the site, the saved date through `addedTitle(savedAt)` (`src/renderer/src/format.ts`, `S.dateLocale`; Western digits as the job list), `S.loginCount(count)`, and a Delete button (no confirmation, like Unpair). Texts (EN / AR): `loginsTitle` "Saved sign-ins" / "تسجيلات الدخول المحفوظة"; `loginCount(n)` "{n} cookies" / "{n} من ملفات تعريف الارتباط"; `deleteLogin` "Delete" / "حذف"; `noLogins` "No sign-in is saved. On a site, open the Fetchly button in the browser toolbar and choose Use my login for this site." / "لا يوجد تسجيل دخول محفوظ. افتح زر Fetchly في شريط أدوات المتصفح على أحد المواقع واختر «استخدم تسجيل دخولي لهذا الموقع»."; `loginsUnavailable` (when `available` is false) "Windows cannot decrypt saved sign-ins right now; they are kept and not used." / "لا يستطيع Windows فك تشفير تسجيلات الدخول المحفوظة الآن؛ تبقى محفوظة ولا تُستخدم."; `loginsUnsaved` "Sign-in changes are not saved to disk yet" / "لم تُحفظ تغييرات تسجيل الدخول على القرص بعد"; `loginsRemoved(sites)` "Removed because it could not be read: {sites joined by ', '}" / "حُذف لتعذّر قراءته: {sites joined by '، '}". Fetched with the pairings on the same 1 s poll while the panel shows. A pure `loginRows(view)` in the renderer (site, date text, count text) is unit-tested; the component is covered by the manual row. |

## 5. Boundaries

**A5↔A6** (every value that crosses, same meaning on both sides)

| Value | A5 | A6 |
|---|---|---|
| `Resolution.pass` | `1 \| 2`; 2 = pass 2 produced the result; `button` always 1 | `1 \| 2 \| 3`; 3 = pass 3 produced it (`button` may be 3). Handoff C9 maps only 2 to one-shot. |
| `oneShotLogin` | `true` only from a pass-2 probe | Never set by pass 3 or a stored login. |
| `CookieSource.origin` | `'oneShot'` = the hand-off's one-shot set | `'stored'` = a login match; plain-file mode still accepts only `'oneShot'`. |
| `ProbeSignIn.tools` | `chain`, `fileOnly` | `ytdlpOnly`: one yt-dlp process, no file probe. |
| `runPasses` getters | One-shot set, read once at pass-2 time, `null` after the slot ended | `stored(url)` read once at pass-3 time; not called after an abort; never mixed with the one-shot getter. |
| `PLAYLIST_SIGN_IN` | Pass-2 playlist, always | Pass-2 playlist with no login match (or aborted). |
| `LOGIN_REQUIRED` from a cookie probe | Pass 2: `login_required` | Pass 3: `LOGIN_EXPIRED` → `login_expired`. |
| Sign-in step | `oneShotSignIn`; throws `SIGN_IN_NOT_KEPT` | Wrapped; the throw passes through unchanged. |
| `safeReason` / `safeClassify` | Every cookie run | Same for stored runs; `LOGIN_EXPIRED` is applied after them. |
| `menu` `probing` bound | 110 s (A5 DR2) | Unchanged: with pass 3 at most 105 s (E17). |

**A4↔A6:** row 0b gains `LOGIN_EXPIRED` (DR4); `toolFailure` unchanged; the 100 s timer bounds pass 3 on `button`
(E17); candidates never get a stored login in the probe, but a candidate media job gets one at run time by its own
url's host (A4 r4-adv-1 residual).

**A3↔A6:** `composeExtras`, `headersFor`, `commit` unchanged; the `login_expired` toast exists since A3
(`contentModel.ts`).

## 6. Security and privacy

- Stored cookie values exist only in: the `/v1/logins` request body until sealed; the sealed blob in memory and in
  `logins.json` (and in a set-aside `logins.json.corrupt-<ms>` copy); a decrypted array for one `match` caller (a pass-3
  probe until it settles, or one `StartContext`); one temp file per yt-dlp process (A5 C18). Never in `Job`,
  `jobs.json`, IPC (`LoginsView` holds site, date, count), argv, aria2, a log, a reason or an event. The `site` and
  `savedAt` of each entry are plain text in the file.
- A stored-login run's reason is an app text (A5 C17), fail closed; `login expired` adds no tool text.
- The route keeps only cookies in the site's scope (E3, E4); yt-dlp's jar then matches per request (frozen §2).
- The confirm step shows the site before anything is read, and the worker refuses when the active tab's site changed
  between the two clicks (E6 step 3).
- **Residual R5: public suffixes.** No public-suffix list (frozen Q8): on a tab whose host is `www.<suffix>`, `site` is
  the suffix itself and `getAll({ domain: site })` collects every tenant's cookie under it. Realistic cases are private
  suffixes with a `www` host: `www.blogspot.com`, `www.herokuapp.com`, `www.appspot.com`, `www.azurewebsites.net`, and
  `www.co.uk`-style hosts. yt-dlp's jar still sends each cookie only to its own host, but storage is broader than meant;
  the confirm step shows the site. E1 stops single labels, `localhost` and IP hosts only. README line; manual row.
- **Residual R6: every media job of a site with a stored login uses it** (frozen "Login match"), public videos
  included: their failure details are hidden (`SIGN_IN_HIDDEN`) and a site may answer `login expired` for a video that
  needs no sign-in. README line.
- **Residual R7: DPAPI and `Local State`.** Same-user programs can decrypt (frozen §2). `safeStorage` keys live in the
  profile's `Local State`, sealed by DPAPI; with a roaming profile both roam, so the same domain user can decrypt
  `logins.json` on another machine. Losing `Local State` makes every blob unreadable and E11 removes every login (the
  Settings list and the notice say so). Manual row.
- **Residual R8: existence oracle.** A page can offer a third-party link; after the user sends it, the page-readable
  toast (`login_expired` vs `login_required` vs `opened`) tells the page whether a stored login exists for that site
  and whether it works (A5 R3 for the one-shot case).
- **Residual R9: SameSite.** `WireCookie` has no `sameSite` field (frozen type), so a stored run sends `Lax` and
  `Strict` cookies also for a link or candidate that came from another site. The r4-adv-1 wording "cookies go only
  where the browser would send them" holds for the host, not for SameSite.
- **Delete:** removes the entry from memory at once and from `logins.json` on the next successful write; a delete
  whose write failed (`loginDeleteUnsaved`) comes back after a crash. A set-aside copy keeps its sealed blobs until the
  user deletes the file (the notice says so).
- R1 to R4 of A5 apply to stored runs as well.

## 7. Persistence and rollback

- New file `logins.json` (section 4.3). Migration-class from its first version: strict load, set aside with a notice,
  fixtures and specs (section 9), documented in `docs/persistence.md`. `jobs.json`, `settings.json`, `pairing.json` do
  not change shape or version. A job's `error` may hold `login expired`, an ordinary reason string.
- **Rollback:** revert A6's commits. An A5 build never reads `logins.json`; the file stays, sealed per user. README:
  delete saved sign-ins in Settings before going back, or delete `%APPDATA%\fetchly\logins.json` (and any
  `logins.json.corrupt-*`). A job failed with `login expired` keeps that text; retrying it in A5 runs without a login.

## 8. Edge cases and failure modes

| Case | Behaviour |
|---|---|
| Login saved while a job runs | The run keeps its file; the next start (retry, auto-retry, resume) uses the new login (E20). |
| Login deleted while a job or a pass-3 probe runs | The process keeps its file until `close`; nothing new starts with it. |
| Same site saved twice | Replaced in place: one entry per site, new `savedAt` and `count`. |
| `safeStorage` unavailable | Save: `503 storage_unavailable`, nothing written or removed. `match` and `verify`: entry kept, read gives `null`; pass 3 does not run and runs go without a login (so `login required`, not `login expired`). Settings line (E26). |
| Transient `safeStorage` failure (N33) | `seal` throws: `503`, nothing changed; the user clicks again. `open` throws once: the immediate retry may read it (E11; see its note). |
| Decrypt fails twice while available | Entry removed; at startup with the notice; at run time listed in Settings (`removed`), the run or pass goes without it (A6-Q5). |
| Decrypted plaintext not JSON / not an array | A decrypt error (DR2 b): retried once, removed only while available. |
| One stored cookie invalid after a future tightening of `isWireCookie` | Dropped from the read; the entry stays. |
| `logins.json` invalid or unreadable | Set aside with the notice; no logins. Rename failed: read-only until restart. |
| `logins.json` write fails | Memory kept, `unsaved`, retried every 30 s, on the next change and at quit. |
| 64 logins, a 65th site | `503 storage_unavailable` (A6-Q4); replacing an existing site still works. |
| Body over 512 KiB | `too_large_local` in the extension: `loginTooMany`; nothing sent. |
| More than 300 cookies in scope | `loginTooMany`; never truncated. |
| No cookie in scope | `loginNoCookies`; nothing sent. |
| Tab is `chrome://`, a PDF viewer, an IP host or `localhost` | `loginBadTab`; nothing read or sent. |
| Page navigates to another site between the two clicks | `loginBadTab` (E6 step 3). |
| Popup closed during a save | The worker finishes the call; nothing is shown. |
| `menu` hand-off with pass 1, 2 and 3 | At most 105 s probing (E17). |
| `button`, pass 3 rejected with another reason | Last pass run decides: A4 rows (candidates tried unless row 0b or 0c). |
| Pass 3 `login required` | `login_expired`; no candidate tried. |
| Pasted link on a gated site with a login | Pass 3 runs; `login required` there gives the reason `login expired` in the dialog. |
| Playlist from pass 3 | Group items are media jobs: each start matches the login by its own url (E20). |
| Unpair or port change | Logins kept. |
| Clock moved back | `savedAt` may be in the future; shown as is (display only, A6-Q11). |

## 9. Tests (tests lane, before implementation) and acceptance

Runnable (after A5 merged): `npx vitest run tests/logins tests/server/loginRoutes.test.ts tests/server/protocol.test.ts
tests/server/server.test.ts tests/probe.test.ts tests/fallback.test.ts tests/handoff.test.ts tests/engines/media.test.ts
tests/engines/file.test.ts tests/ipc.test.ts tests/ipcLogins.test.ts tests/ipcPairing.test.ts tests/appReason.test.ts
tests/errorCodes.test.ts tests/shell.test.ts tests/renderer tests/guards tests/extension`, then all five gates.

| Spec | Cases (frozen §6 A6 acceptance included) |
|---|---|
| `tests/server/protocol.test.ts` | `siteOf`: `www.` removed once; upper case lowered by URL; IPv4 forms (decimal, hex, dotted) `null`; IPv6 `null`; trailing dot `null`; single label `null`; userinfo `null`; non-http `null`; non-string `null`; 253 vs 254 units; label 63 vs 64. `isSite` the same boundaries and a leading `www.`. `inSite`: equal, subdomain, parent with a dot, parent without a dot (false), a suffix not at a label boundary (`badexample.com`). |
| `tests/server/loginRoutes.test.ts` | Keys absent, extra key; `cookies` not an array, 300 vs 301, one bad element: `400 bad_request`; bad site: `400 bad_site`, checked after the cookies; scope filter; all filtered out: `400`; `save` answering `{ ok: false }`: `503 storage_unavailable`; success body exactly `{ site, savedAt, count }`; nothing echoed; a body over 64 KiB and under 512 KiB accepted, over 512 KiB `413` (server table). |
| `tests/logins/store.test.ts` | Round trip through a fake `Sealer` that is not the identity (XOR plus a prefix); replace in place; append; unavailable sealer refuses, writes nothing, removes nothing; `available()` throwing counts as false; `seal` throwing; `!isSite`, 0 and 301 cookies, blob over the cap, 64 vs 65: refused; read-only start refuses; delete removes the entry; write failure: `unsaved`, retry on the next change, at 30 s, at `flush`, after `stopRetry` only by `flush`; `deps.save` throwing never escapes; `verify`: undecryptable blob removed with its site returned and one write, but kept while unavailable; first `open` fails and the retry succeeds: kept; second failure with `available()` false after it: kept; not JSON, not an array: retried once, then removed while available, kept while unavailable; one invalid element dropped and the entry kept; none valid: read `null`, entry kept; `removed` in `view()` after a run-time removal; `match`: equal host, subdomain, longest site wins, `notexample.com` vs `example.com`, trailing dot, IPv6, non-http, a failing read gives `null` without trying a shorter site. Every state `save` produces loads back through `saveLoginsFile`/`loadLoginsFile` (temp dir). `loadLoginsFile`: missing; each key absent or wrong; unknown keys ignored (top level and entry); version 2; duplicate site; 65 entries; `savedAt` -1, 1.5, future (accepted), `SAVED_AT_MAX` (accepted) and one above it (refused); `save` with `wallNow` above `SAVED_AT_MAX` stores the cap; `count` 0, 301; blob empty, bad characters, length not divisible by 4, over the cap; unreadable file: set aside with the notice; failing rename: `readOnly`. Fixtures in `tests/fixtures/logins/`. |
| `tests/logins/passes.test.ts` | Pass 3 after pass-1 `LOGIN_REQUIRED` with no one-shot, after pass-2 `LOGIN_REQUIRED`, after a pass-2 playlist; not after `fromFile`, `UNREACHABLE`, `TIMED_OUT`, `PROTECTED`, a 403 tool line, a non-`ProbeError`; not when aborted; `stored` called 0 times without a trigger and once with; `null` and `[]` rethrow (playlist: `PLAYLIST_SIGN_IN`); pass 3 gets the stored array, never the one-shot set; the one-shot getter's call count unchanged by pass 3; pass-3 `login required` gives `LOGIN_EXPIRED`; other rejections unchanged; `pass: 3`; `tools: 'ytdlpOnly'`; a throwing `stored` rejects; one-shot then stored order. |
| `tests/logins/storedSignIn.test.ts` | One-shot wins; cookies-gone throw passes through; file job gets `null`; no match `null`; match gives `origin: 'stored'` with the site. |
| `tests/logins/wiring.test.ts` | `a6Extras` composition; `storedLoginOf` (match, no match); `pastedProbe` passes the stored getter, a non-aborted signal, no headers, and its pass-1 `probeUrl` arguments equal today's; `loginNotices` (`undefined`, `null`, set aside, removed sites, both). |
| `tests/logins/leak.test.ts` | Wires `a6Routes`, the store with the non-identity fake sealer, `storedSignIn` and `MediaEngine` with `fake-ytdlp.mjs`: a marker cookie value saved through the route appears in no `logins.json` byte, no base64-decoded blob, no `view()`, IPC answer, event, reason, `jobs.json` or result `message`; only in the fake sealer's input and the cookie file. |
| `tests/probe.test.ts` | `ytdlpOnly`: cookie args, no file probe on `unsupported site` or generic `direct` (`UNSUPPORTED_SITE`), `safeReason`, `fromFile` false. |
| `tests/fallback.test.ts`, `tests/handoff.test.ts` | Frozen A6 rows: **menu on a private playlist:** valid stored login, pass 2 yields a playlist, pass 3 runs, outcome `opened`, no item `oneShotLogin`; rejected stored login: `login_expired`; none: `login_required` with `PLAYLIST_SIGN_IN`. **One-shot `login required` then a working stored login:** outcome `opened`, `Resolution.pass` 3, `Live.cookies` dropped at `ready`, `add` gives `oneShotLogin: false`. `button`: pass 3 runs; `LOGIN_EXPIRED` tries no candidate; `UNSUPPORTED_SITE` from pass 3 tries candidates; the overall timer during pass 3 gives `TIMED_OUT`; candidates never get `storedLogin`. The slot never holds stored cookies. |
| `tests/engines/media.test.ts` | Stored source: file written per process; `login required` from the height check and from the download each give `login expired`, not retryable; a one-shot source keeps `login required`; plain-file guard refuses a stored source. `tests/engines/file.test.ts`: aria2 code 24 stays `login required` (the existing case, named). |
| `tests/ipcLogins.test.ts` | `logins` view (no blob, `removed`, `available`); `deleteLogin` ok, unknown, unsaved, non-string. |
| `tests/appReason.test.ts`, `tests/renderer/*`, `tests/errorCodes.test.ts`, `tests/shell.test.ts` | `LOGIN_EXPIRED` is an app reason with both renderer strings; `loginRows`; the Settings texts in both languages; the two codes in `errorTable`; `loginsNotice` (both forms) and `loginsRemovedNotice` in EN and AR (تنزيل where "download" appears, Western digits). |
| `tests/extension/*` | `collectLogin` (partitioned, invalid, out of scope, dedup order, 300 vs 301, empty, non-array); `saveLogin` message shape (keys, `site` null or a site) and sender rule; gate; every row of E6 in order, each with its `paired`; no `tabs`/`cookies` call when not paired; no `cookies` call on the confirm step; tab site changed between the clicks; `tabs.query` 1 s deadline and the shared 1 s `getAll` deadline with injected fake timers (late answers ignored); absent deps and absent timers (global fallback); every reply after step 1 takes `paired` from the final read (a record removed during `tabs.query` gives `notPaired`, `paired: false`); `readReply` `site`/`count` checks (3 vs 2 units); `viewOf` `login` field, `fill` with `fsi`, missing fields give the `mismatch` view; popup states in both languages. |
| `tests/guards/a5Wiring.test.ts` (edited), `tests/guards/a6Wiring.test.ts` (new) | E24's rules, each failure shown with an inline source sample. |

**Specs edited** (the tests lane edits these; the A5 re-check adds A5's own by line):
- `tests/ipc.test.ts` `deps()` (about line 61) and `tests/ipcPairing.test.ts` `const deps: HandlerDeps` (about line 82)
  gain `logins: { view: () => EMPTY_LOGINS, remove: () => false }`. (`tests/ipcHandoff.test.ts` casts and needs nothing.)
- `tests/extension/fixtures.ts:62-78` (`State`) gains the six states; `:81` `ALL_STATES` gains them after
  `operationRunning` (16 → 22, or A5's count plus six); `:100-105` `Reply` gains `site?: string; count?: number`.
  `tests/extension/view.test.ts:33-35`: the length and last-element pins follow. `view.test.ts:45,100,124`: `viewOf` keys
  are `['hint', 'login', 'showForm', 'showUnpair', 'title']`. `view.test.ts:38-51` (title `=== t[state]` for every
  state): `loginConfirm` and `loginSaved` are taken out of that row (called without `site`/`count` they give the
  `mismatch` view, a new row asserts that) and get their own rows with a sample site `a.example` and count `3`
  (title and hint equal `fill(...)` of the table text, containing `fsi('a.example')`; `login` field). `view.test.ts:60-64`
  (EN and AR titles differ) holds unchanged.
- `tests/extension/strings.test.ts:72-99`: `Strings` gains nine keys (`loginOffer`, `loginConfirmButton`,
  `loginConfirm`, `loginHint`, `loginSaved`, `loginNoCookies`, `loginTooMany`, `loginStorage`, `loginBadTab`): 45 → 54,
  or A5's count plus nine; `strings.test.ts:86` (non-A3 keys) 27 → 36, with the line-76 title and the header comment
  (lines 2-12) following; the TABLE gains each EN and AR text of E8 (plain strings with the literal placeholders).
  `strings.test.ts:111-126` (every value a string) and `:162-167` (no isolate marks outside `badInput`) hold unchanged,
  because the table holds no function and no isolate mark; a new row checks that `{site}` appears exactly once in
  `loginConfirm`, `loginHint` and `loginSaved`, and `{count}` once in `loginSaved`, in both languages.
- `tests/extension/manifest.test.ts:396-399`: `limits` holds exactly the two keys `'/v1/handoff'` and `[LOGINS_PATH]`
  (or `'/v1/logins'`), both `LARGE_BODY_LIMIT`. `manifest.test.ts:431-434` is unchanged (the popup names no
  `chrome.tabs`). The `SHARED` pattern (line 368) and the `tsconfig.ext.json` pin (line 453) are unchanged
  (`protocol.ts` gains the site functions).
- The `registerHandlers({...})` literals (`tests/extension/world.ts:72`, `messages.test.ts:2448`, `2777`, `2835`,
  `handoff.test.ts:2627`) need nothing: `tabs` and `cookies` are optional. `tests/fakes/fake-chrome.ts` is not
  changed: the `saveLogin` specs inject stubs.
- `tests/errorTable.ts`: the two codes with EN and AR.
- A5 specs: `CookieSource`, `Resolution.pass` and wiring-guard assertions, by line at the A5 re-check.

Mutants (tests lane, scratch reference outside the repository), at least: pass 3 after a `fromFile` failure; pass 3
after a 403 line; `stored` called before the trigger; pass 3 given the one-shot set; pass-3 `login required` left as
`LOGIN_REQUIRED`; `LOGIN_EXPIRED` missing from row 0b; entry removed while unavailable; no retry before removal; a
whole entry removed for one bad cookie; shortest site wins; `inSite` without the label dot; stored login given to a
file job; a stored source accepted by plain-file mode; `oneShotLogin` set by pass 3; `verify` after `startServer`
(guard); `storedLogin` missing from `createResolver` (guard); the worker saving without re-checking the tab's site.

## 10. Docs (living only)

`README.md` (Use my login and its confirm step; what is stored, where, sealed per Windows user, the `Local State`
dependency and roaming; Delete, including set-aside copies and a delete not yet saved; `login expired`; residuals R5 to
R9; rollback note); `docs/manual-checklist-phase2.md` (A6 rows: "Use my login" on an age-restricted video; right-click
on a private playlist link; Delete; `login expired` after signing out in the browser; popup on `chrome://`; `tab.url`
readable without `tabs`; navigate between the two clicks; a `www.blogspot.com`-style host (R5); delete `Local State`
with logins saved, then start (R7); the Settings list in Arabic); `docs/api-conventions.md` (`/v1/logins`);
`docs/persistence.md` (`logins.json` row, loading and recovery, the change-policy list gains `logins.json`, and the
"never write a secret" line gains the exception: cookies sealed by `safeStorage` in `logins.json` only);
`.ai/context/critical-modules.md` (seven routes; `/v1/logins` at 512 KiB; the store and sealer);
`.ai/context/error-contract.md` (`login expired`, the two codes, `storage_unavailable`, `bad_site`);
`.ai/context/project-tree.md`; `.ai/context/glossary.md` (saved sign-in, EN/AR); `TODO.md` (provisional decisions,
residuals, review-rule deviation).

## 11. Remaining risks

- R5: no public-suffix list.
- R7 and N33: DPAPI and `Local State` failure modes are not probed beyond P3; the immediate retry (E11) is not a real
  tolerance for a transient failure.
- `tab.url` without `tabs`, `lastFocusedWindow` from the worker while the popup is open, and `getAll({ domain })`
  partition behaviour are not probed: manual rows.

## 12. Provisional decisions (orchestrator for the owner)

| # | Question | Default (PROVISIONAL) | Alternative |
|---|---|---|---|
| A6-Q1 | N33 and DR2: when an entry is removed | Decrypt error (including decrypted text that is not a JSON array): one immediate retry, removed only when it fails again with encryption available; a bad cookie inside a good array: dropped from the read | Two reads at least 1 s apart (owner amendment: frozen §5 ties run-time removal to the startup condition); never removing at run time (owner amendment: frozen §5 `login expired` row) |
| A6-Q2 | `safeStorage` unavailable | Save refused (`503`); logins kept and unused; Settings line | Plain storage (never) |
| A6-Q3 | `logins.json` write failure | Memory authoritative, retried (pairing model); save answers 200 | Answer `503` and revert (deletes would still need the retry) |
| A6-Q4 | Number of logins | At most 64; a new site beyond: `503 storage_unavailable`, text names both causes | A new error token `logins_full` |
| A6-Q5 | Login removed at run time | Listed in Settings (`removed`) for the session | A banner |
| A6-Q7 | `button` pass 3 inside A4's 100 s | Accept: page step at most 70 s; the timer may still end it with `TIMED_OUT` | none needed |
| A6-Q8 | `site` rules without a public-suffix list | Two labels, last not numeric, one `www.` removed; R5 residual; the confirm step shows the site | A public-suffix list (owner amendment: frozen Q8) |
| A6-Q9 | Cookies outside the site at the route | Dropped (E3) | Refuse the request |
| A6-Q10 | More than 300 cookies, or over 512 KiB | Refused in the extension (`loginTooMany`) | Keep the cookies matching the tab URL first |
| A6-Q11 | Stale data: login age, cookie expiry, a future `savedAt` | No age rule (Q4), no expiry check (Q13), future `savedAt` shown as is. **Open:** if an expiry rule is ever wanted, drop only cookies expired more than 5 minutes ago (never 0). | A login age limit (owner amendment: frozen Q4) |
| A6-Q12 | `ytdlpOnly` hand-over cases | `ProbeError(UNSUPPORTED_SITE)`; on `button` candidates are then tried | A new text |
| A6-Q13 | Stored login on every media job of a site (R6) | Frozen rule kept | Only jobs whose probe used pass 3 (owner amendment: frozen §3 "Login match") |
| A6-Q14 | Login changed while a job runs | Applies from the next start | Restart running jobs |
| A6-Q15 | Consent in the popup (DR7) | Two clicks: "Use my login for this site", then "Save sign-in" under the site's name; the worker re-checks the site | One click |
