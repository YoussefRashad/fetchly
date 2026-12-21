# Handoff for Codex (written 2026-12-19)

Read this, then `AGENTS.md`, before you do anything. It says where the work stopped, what is left, and in what order.
Every fact below was checked on 2026-12-19 against GitHub and the owner's local clone. Facts marked **(unverified)**
were not.

This file is a working note, not a living doc. It is not a frozen plan; replace it when the state changes.

## 1. Rules that apply to every step

- `AGENTS.md` is the source of truth: critical rules, gates, secret paths, frozen plans, the suite lock, EN/AR strings.
- Read diffs and history only through `node .ai/tools/git-safe.mjs diff|log|show …`. Never read `.env*` or any path
  in `.ai/security-paths.json`.
- The owner merges. Never merge a PR, never push to `main`, never force-push, never rewrite pushed history.
  Push feature branches and open **draft** PRs freely.
- A frozen plan (`docs/plans/**`, `docs/superpowers/plans/**`) is never edited. A change goes in a new amendment file,
  which is itself frozen once committed.
- NON-BLOCKING review findings go to `TODO.md`. A BLOCKING finding left after the last allowed round: stop and ask the
  owner.
- Sensitive plan critique: at most 3 rounds per plan. Fix loop after review: the owner decides each extra round.

### Lane model (owner decision, 2026-12-06, stated three times)

| Job | Who |
|---|---|
| Implementation, including sensitive code | Codex `gpt-6.2-astra`, effort high (fallback `gpt-6.2-sol`) |
| Tests (red specs first, with a mutation check) and docs | Codex `gpt-6.2-astra`, effort high |
| Review of record | a **fresh** Codex session (review-sensitive for sensitive diffs), never the session that wrote the code |
| Plan critique | a fresh Codex session |
| Orchestration, short independent review of the final sensitive diff | Claude, only that. The owner asks for it. |

So for a sensitive diff, the author and the reviewer must differ. Before opening a sensitive PR, tell the owner it is
ready for the short Claude review.

### Gates (before every commit that touches code)

`npm run typecheck`, `npm run lint`, `npx vitest run <touched specs>`, `npm run build`, `npm run build:ext`, and the
full suite (`npx vitest run --maxWorkers=2`) only under the shared lock `.fetchly-suite.lock` in the parent folder of
the main clone (exclusive create, see `AGENTS.md`; never delete another run's lock).

Known local noise, not caused by your change:

- `tsc -p tsconfig.ext.json` fails locally because the shared `node_modules` lacks `@types/chrome`. CI is green.
- `tests/engines/media.test.ts` has a load-timing flake under a full run; it passes alone.
- The probe tree-kill specs fail inside a sandbox (`taskkill` access denied) and pass outside it. Run the full suite
  outside the sandbox.
- In JS `String.replace`, never pass a replacement string that contains `$` (`` $` `` and `$'` expand). Write the
  whole file instead.

## 2. Where things stand

| Item | State | Evidence |
|---|---|---|
| Phase 1 and its follow-ups | Merged (PRs 1 to 6, 8 to 10) | GitHub |
| Phase 2 A1 (PR 7), A2 (PR 11), agent setup (PR 12), extension pairing docs (PR 13), A3 (PR 14), A4 (PR 15) | Merged | GitHub |
| A5 one-shot cookies | Merged 2026-11-29 (PR 16) | GitHub |
| A5 reserved folder fix (S1 to S4 and later rounds) | Merged 2026-12-05 (PR 17), `main` = `fa41cab`, CI green on Node 22 and 24 | GitHub |
| Lanes redesign C1 to C6 | **Done, waiting for the owner to merge.** Draft PR 18, head `25ca852` on `claude/project-thread-3c4u2m`, mergeable clean, CI green | GitHub |
| `$` in the yt-dlp output template | **In progress**, see section 3 | local clone |
| A6 stored logins | Plan frozen only (`f0a3a83` on `feat/phase2-a6`, 35 commits behind `main`). No specs, no code | GitHub |
| Phase 2 close | Not started | |

PR 18 notes: the Lanes branch is checked out locally as `feat/lanes-redesign` and pushes with an explicit refspec,
`git push origin feat/lanes-redesign:claude/project-thread-3c4u2m`. Its one open review note (Dismiss focus return
after the Add dialog closes, `TODO.md`, "closure review finding 1") was accepted as NON-BLOCKING by the owner on
2026-12-07. Nothing is left to do on PR 18 except the owner's merge.

## 3. Current task: pass yt-dlp output folders and names literally

**Problem.** A `$`, `%` or `~` in a video title, file name or folder made yt-dlp expand it as an environment
variable or home path, so the download could land outside the folder Fetchly checked.

- Branch `claude/project-thread-ehv242`, worktree `.claude/worktrees/ytdlp-literal-names`. No PR yet.
- Plan `docs/plans/2026-12-05-ytdlp-literal-names.md` plus amendments 1 to 6 (all frozen). Amendment 7 is a **draft,
  untracked** file in the worktree: `docs/plans/2026-12-05-ytdlp-literal-names-amendment-7.md`.
- Working notes, briefs and every Codex run's `final.txt`: `.superpowers/ytdlp-literal/` in the worktree (git-ignored).
  Its `HANDOFF.md` has the step history; the newest lines are at the top of its "Next" list.

### 3.1 Commits

`origin` is at `c8a727d` (red specs for amendment 3). The local branch is **11 commits ahead, not pushed**:

```
772582e fix: give yt-dlp the folder the main process checked; height probe ignores config      (amendment 3)
a78e521 docs: record amendment 3 in the yt-dlp guide and TODO.md
0473d83 docs: plan amendment 4 (refuse folders whose meaning is not fixed; check the printed path)
b34e6a2 test: red specs for amendment 4
16dc079 fix: refuse download folders whose meaning is not fixed; check yt-dlp's printed path
9f33b43 docs: record amendment 4 in the guides, error contract and TODO.md
850c77f docs: plan amendment 5 (per-run yt-dlp working folder, folder-identity name claims, exact-spelling cleanup)
c2c1e8d docs: plan amendment 6 (correct amendment 5's Add name walk and its example folders)
f8ff926 test: red specs for amendment 5
6d81846 fix: run yt-dlp in a fresh per-run work folder; claim names by folder identity; clean up only exact spellings
52ab9fc docs: record amendment 5 in the guides and TODO.md
```

At `52ab9fc` the gates were green and the full suite passed 12186 of 12186 **(from the session notes, not re-run)**.

### 3.2 Where it stopped

1. Review 5 (fresh review-sensitive of `fa41cab..52ab9fc`, `.superpowers/ytdlp-literal/run-review5/final.txt`) found
   six BLOCKING items: one introduced by amendment 5 (the work-folder getter caches only the path, so a replaced
   folder is used as cwd) and five present on `main` before this branch (bare `powershell`/`taskkill` lookup, yt-dlp
   plugins, 8.3 aliases of a file, an unlistable folder treated as empty, an exact-name link adopted). Plus two
   NON-BLOCKING (`${` in the data folder path; the sweep's lstat/rmdir race), which go to `TODO.md`.
2. The owner chose to **fix all six in this branch**. That is amendment 7 (R1 to R6), still a draft.
3. Plan critique of amendment 7: round 1 (`run-critique7`) found 6 BLOCKING, all folded into the draft. Round 2
   (`run-critique7b/final.txt`) found **5 BLOCKING + 2 NON-BLOCKING, not yet folded in**:
   - B1: R4 changes the delete target for case-renamed media partials; media Cancel must keep amendment 5's
     expected-spelling delete, and an exact listed match wins over case variants.
   - B2: R6 accepts an `ENOENT` listing; restrict that to the intentionally uncreated playlist child, and add the
     "created, then listing gives `ENOENT`" test (expect `chooseFolder`, zero inserts, hand-off still available).
   - B3: the aria2 Cancel test can pass without checking the payload; split it into the two cases the critique names.
   - B4: `deleteFailed` needs a defined detail (EN and AR) for preflight refusals with no OS error; name the
     superseded exact-message assertion.
   - B5: the "change only these" test list misses specs that must change (full `QueueAdd` objects in the IPC specs,
     aria2 completion fixtures). Name them.
   - NB6 (`freeName` has no bound; propagate the first lookup error) and NB7 (one listing per Cancel scan, best-effort
     cleanup after a confirmed stop) should be folded in too.
4. An owner question is **still open**: whether to speed up the remaining loop (one critique round, then a scoped
   re-review by resuming the review 5 session instead of a fresh full review). No answer recorded.

### 3.3 Next steps, in order

1. Push the 11 local commits so they are not only on one laptop:
   `git push origin claude/project-thread-ehv242` (a fast-forward of `c8a727d`; check first with
   `node .ai/tools/git-safe.mjs log --oneline c8a727d..claude/project-thread-ehv242`).
2. Fold critique round 2 (B1 to B5, NB6, NB7) into the amendment 7 draft. Edit only the draft.
3. Critique round 3, the **last** one for this draft, in a fresh Codex session, with the same brief pattern as
   `critique7b-brief.txt`. BLOCKING left: stop and ask the owner. None: commit the amendment (LF line endings) and
   never edit it again.
4. Tests lane: red specs from amendment 7, mutation check, commit them, record spec hashes (pattern in `pre6/`).
5. Implementation from amendment 7 only. List every file it may touch before you start (R1 `workFolder.ts`,
   R2 `strays.ts` and `killTree.ts`, R3 every yt-dlp spawn site, R4 to R6 `queue.ts`, `media.ts`, `file.ts`,
   `reservedDir.ts`, `ipc.ts`, `naming.ts`, `errors.ts`, strings EN/AR). Specs stay unchanged.
6. Gates, full suite under the lock.
7. Docs lane: the yt-dlp guide, `.ai/context/error-contract.md` if `deleteFailed` changes, `TODO.md` (review 5 items 7
   and 8, and any new NON-BLOCKING).
8. Review-sensitive of `fa41cab..HEAD` by a fresh Codex session (or the scoped resume, if the owner picks it).
   Give it all earlier findings files. BLOCKING left: stop and ask the owner.
9. Tell the owner the branch is ready for the short Claude review. After it: push, open a **draft** PR to `main`,
   assign `YoussefRashad`.

## 4. After that, in order

1. **PR 18 (Lanes C1 to C6)**: owner merge only. If the `$` fix merges first, merge `main` into
   `feat/lanes-redesign` and push with the refspec above (expect a `TODO.md` conflict; keep both sides).
2. **A6 stored logins** (class SENSITIVE; adds a persisted file, `logins.json`, so it is migration-class: fixtures,
   specs, `docs/persistence.md`). Start only after the `$` fix PR is merged, because both touch `queue.ts`, `ipc.ts`
   and the yt-dlp runs. Branch `feat/phase2-a6` (local worktree `.claude/worktrees/phase2-a6-419bbc` on
   `claude/phase2-a6-419bbc`, same commit). Steps: merge `main` in, check the frozen plan
   `docs/plans/2026-11-29-phase2-a6-stored-logins.md` against today's code (drift goes in an amendment), tests lane,
   implementation, gates, docs, fresh review-sensitive, short Claude review, draft PR.
3. **Phase 2 close**: `docs/manual-checklist-phase2.md` run on the built app; the extension tested in a real Chrome
   and Edge (the owner does this, including the pending manual rows for A3 1 to 48, A4 M1 to M14 after reloading the
   unpacked extension, A5, and Lanes C4 checks 1, 2, 3, 5, 7, 8, 11, 16, **(from the local notes)**); the final
   build; the README.
4. **A4-Q10 follow-ups** (SSRF residual in the media fallback, `TODO.md`): the owner accepted the residual on
   2026-12-06 **until Phase 2 closes**. Then, as a small follow-up PR: (b) re-validate every redirect hop on the file
   probe's fetch path (manual redirects, per-hop host check, at most 10 hops) and check the address after DNS
   resolution. After that: (c) a filtering loopback proxy for yt-dlp and aria2 (sensitive, its own plan).
5. **Remaining Lanes components** (not in the current order): the architecture plan's order after C6 is
   C11, C8, C9, C7, C10 (`docs/plans/2026-11-24-lanes-redesign-architecture.md` on the Lanes branch). The old local
   note said "C7 next"; the plan says C11. Ask the owner before starting either.

## 5. Open owner decisions

- Section 3.2 item 4: speed-up of the `$` fix loop (one critique round, scoped re-review). Default if no answer:
  round 3 is the last critique; the final review is a fresh full review-sensitive.
- Any BLOCKING left after the last allowed round, in any task.
- `.ai/tools/review-diff.mjs` can be bypassed with a hard link to a protected path (`TODO.md`, Security Concerns).
  Fix belongs to the project-setup skill: refuse files with more than one hard link. Not this repo's code.
