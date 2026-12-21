# Smart Paste

Design reviewed · Implementation planning

## Experience

A user copies 12 lines from a message. Two are repeats, one is already in the queue and one is a note. The review shows **8 selected · 2 repeated · 1 already listed · 1 invalid** before any network request. The user can deselect entries, inspect a reason, or discard the batch. Preparing selected links opens the familiar Add dialog one at a time. A playlist still has its own item picker.

The first version favors per-link control over format, destination and playlist selection. A later experiment could offer one confirmation for compatible direct files if the queue exposes safe per-item outcomes.

## Input and privacy

- Handle explicit plain-text paste into the link field. A single nonempty line keeps the normal edit and submit behavior. Dock can request review even for one dropped link. Preserve the prior field value, selection and focus for cancellation.
- Propose a maximum of 50 nonempty lines and 64 KiB of UTF-8 input. Reject the whole payload above either limit, explain the limit and leave the field intact. Count before deduplication. Accept LF, CRLF and CR. Ignore blank lines and trim surrounding whitespace.
- Expect one absolute HTTP(S) URL with a host per line. Disable malformed lines, embedded whitespace, control characters, embedded credentials and unsupported schemes. Show line numbers and safe host labels with isolated LTR text. Keep query strings and fragments out of previews, errors and accessible labels. Distinguish same-host rows by source line.
- Compare exact trimmed strings across the batch and current job URLs. Keep first occurrence order. Disable later repeats and deselect existing matches by default with an explicit override. Treat different query order, case, encoding, fragments and signed parameters as distinct. Use the original trimmed text for the request. A URL match cannot prove two files are identical.
- Use local memory for the draft. No clipboard watcher, HTML parsing, link scraping, clipboard history, telemetry, new storage or background probes. Existing main-process validation in `src/main/probe.ts` and `src/main/ipc.ts` stays authoritative.

## Interaction and failure handling

1. Render a labelled review dialog with counts, per-row checkboxes, select eligible, clear, prepare and cancel. Disable prepare on zero selection. Support Escape, Tab, Space and focus restoration in Pulse and Atlas. Use translated reasons and Western digits in both languages.
2. On Prepare, recheck each selection against current jobs before probing. Pause for a decision on a new match. Own one probe and one dialog at a time. Keep a batch generation and row identity alongside the existing paste token. Disable repeated submission and guard stale replies after cancel, language remount or supersession.
3. Keep the existing handoff rules. If a browser offer supersedes a probe, park the row and require explicit continuation after the handoff. Respect existing declines while Add is busy. Never replace a pending draft with another paste or drop. Offer to return to it.
4. Record success only from the corresponding Add success callback. A dialog close alone returns to review with that row unresolved. Support skip, stop and explicit retry of a failed probe. If Add loses its response, mark the outcome uncertain and require checking the queue before another attempt. Never replay a mutation automatically.
5. Keep added jobs when stopping. Show the counts for added links, skipped rows and unresolved rows separately from playlist member counts. Discard the draft on explicit dismissal or application exit.

## Prototype findings to preserve

See the [interactive study](prototypes/index.html) and [critique](prototypes/critique.md). Escape from review returns to the previous surface without displaying original links. Only an explicit edit action reveals the raw text. Check size and line limits before proposing to replace a draft. Keep the first occurrence's selection, playlist items and completed outcomes when editing unchanged links. Recheck against the live queue on every new batch. Localize the exception counts and move keyboard focus into the new surface.

## Implementation sequence after approval

| Slice | Files to change or create | First failing check |
| --- | --- | --- |
| Parser and selection | `src/renderer/src/model/smartPaste.ts`, `tests/renderer/smartPaste.test.ts` | The 12-line example above produces exactly eight eligible rows with original URLs. |
| Ownership | `src/renderer/src/model/pasteBatch.ts`, `tests/renderer/pasteBatch.test.ts`, `src/renderer/src/App.tsx`, `src/renderer/src/handoffModel.ts` | A stale probe cannot open Add after a handoff or advance a different row. |
| Preview and Add integration | Under `src/renderer/src/`, update `components/UrlBar.tsx`, `components/AddDialog.tsx`, `model/urlDraft.ts`, `strings.ts`, `strings.ar.ts` and `styles.css`. Add `components/PasteReview.tsx`. | Cancel restores the draft. A playlist and a file each open the right controls once. |
| Offline scenarios | `e2e/ui/smart-paste.mjs`, `e2e/ui/synthetic.mjs`, `e2e/ui/pulse-atlas.mjs` | Spy on probe and add calls across both views and languages. Assert zero calls before confirmation. |

## Acceptance and rollback

Proposed test files and case names become runnable with the slices above.

```powershell
npx vitest run tests/renderer/smartPaste.test.ts tests/renderer/pasteBatch.test.ts
npm run build
node e2e/ui/pulse-atlas.mjs --case smart-paste
```

Cover 50 and 51 lines, exact and over-limit multibyte payloads, all-invalid input, repeat-only selections, duplicate changes during review, a rejected IPC call, a double click, cancellation during probe and a language change while Add is open. Keep existing single-link and browser handoff tests green. Run the [shared gates](README.md#verification-for-both-drafts) before delivery.

Rollback removes the paste interception and review entry point and restores the existing URL field. Disable Dock drop review with it if already connected. No migration is proposed. Existing jobs, including successful additions, keep their normal lifecycle.
