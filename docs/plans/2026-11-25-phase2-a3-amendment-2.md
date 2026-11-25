# Phase 2 A3, amendment 2: X19 also drops a reason holding a path or query character

- Amends: `docs/plans/2026-11-24-phase2-a3-handoff.md` (frozen; not edited). Where the two differ, this amendment wins. Amendment 1 is unchanged.
- Owner decision: 2026-11-25. The owner chose "Fix it in code" for the X19 gap recorded in `TODO.md`: the frozen section 6 says "No URL and no query is echoed", but the frozen X19 rule passes a reason such as `a.example/x?token=1`.
- Status: FROZEN 2026-11-25. Never edited after this line; changes go through the owner.
- Stage: A3b area only (`src/main/handoff.ts`, `safeMessage`). The extension is unchanged. The owner reviews the diff line by line before any push.

## 1. Change

**AM2-1. X19 rule.** The `probe_failed` message is the reason only when all of these hold:
- it is a string of at most `MESSAGE_MAX` UTF-16 units;
- it matches neither `CONTROL` nor `BIDI`;
- it holds none of `://`, `/`, `\`, `?`, `#`, `&`, `=` and `%`.

Otherwise it is `UNREADABLE`. The `://` check stays; it is now covered by `/` but is kept as a separate condition.

**AM2-2. What can still leave the app.** A host name (`a.example`), a video id, and the tool's other words, as A3-Q17 records. No URL, path, query, fragment, percent-encoded value or Windows path leaves the app in a message.

**AM2-3. Replaced frozen sentences.**
- X19: "and holds no `://`" becomes "and holds none of `://`, `/`, `\`, `?`, `#`, `&`, `=` and `%`".
- X19: "So no URL, and no query, leaves the app in a message" becomes "So no URL, path, query or file path leaves the app in a message".
- T6 test list (X19 bullet): add "a reason with each of `/`, `\`, `?`, `#`, `&`, `=` and `%`, at the start, middle and end, gives `UNREADABLE`".
- The residual "a single slash" passing is withdrawn. Any test that asserts `a:/b`, `a//b`, `http:/x` or `a.example/x?token=1` passes is superseded: each now gives `UNREADABLE`.
- Section 8 row X19 ("A5's `safeReason` text passes X19 unchanged"): still true. A5's fixed texts and the `RULES` texts in `src/main/ytdlp/parse.ts` hold none of these characters.

## 2. Acceptance

- `safeMessage` returns `UNREADABLE` for each new character at the start, the middle and the end of an otherwise clean reason.
- A clean reason, a host name (`a.example`), a video id with `-` and `_`, `:` alone (`HTTP Error 404: Not Found`), and Arabic text still pass unchanged.
- Every `RULES` reason text and every fixed `ProbeError` text in `src/main/probe.ts` passes unchanged.
- The route-level test that a `probe_failed` body holds only the X19 message still holds.
