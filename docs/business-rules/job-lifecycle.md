# Job lifecycle

Code: `src/main/jobs/state.ts` (transition table), `src/main/jobs/queue.ts` (slots, retries, pause, quit),
`src/main/queueLifecycle.ts` (auto-resume). Specs: `tests/jobs/state.test.ts`, `tests/jobs/queue.test.ts`,
`tests/queueLifecycle.test.ts`.

## States and events

```
queued -start-> probing -firstProgress-> downloading -merging-> merging -done-> done
```

| Event | From | To |
|---|---|---|
| `start` | queued | probing |
| `firstProgress` | probing | downloading |
| `merging` | probing, downloading | merging |
| `done` | probing, downloading, merging | done |
| `pause` | queued, probing, downloading | paused |
| `resume` | paused | queued |
| `retry` | failed | queued (resets `attempts` to 0) |
| `fail` | queued, probing, downloading, merging | failed |
| `skip` | queued, probing, downloading | skipped |
| `interrupt` | probing, downloading, merging | paused |
| `requeue` | probing, downloading | queued |

Anything else throws `IllegalTransition`; the queue checks `canApply` first and ignores an event that does not
apply. `probing`, `downloading` and `merging` are active: they hold a queue slot.

## Queue rules

- At most `maxConcurrent` active jobs (1 to 8, default 3), counted across all playlists, not per playlist.
- A playlist is a group whose items are separate jobs: each can be paused, cancelled and retried alone. A group
  verb (`pause`, `resume`, `cancel`, `Queue.group`) runs the same verb on every item of the group.
- Automatic retry: a retryable failure with fewer than 3 attempts goes back to `queued` with reason
  "retrying (n/3)", after 5 s, 20 s, then 60 s. A final error fails the job with its reason.
- `usesYtdlp(job)` selects the media engine for every media job and for a file job with `oneShotLogin`.
  Other file jobs use aria2.
- On start, resume, retry and auto-resume, `composeExtras` checks the [fixed folder rule](../integrations/yt-dlp.md#download-folders)
  before sign-in. An unfixed stored folder throws `ExtrasError(FOLDER_NOT_FIXED)`. With a fixed folder, a missing
  one-shot sign-in after restart still fails the job and keeps its partial data. The user can resend the link.
- If `extrasFor` throws, the queue moves the job `queued → probing → failed` and records the `ExtrasError` reason
  (or `could not start the download` for another exception). The queue skips the engine and automatic retries,
  frees the slot and preserves `attempts`. Manual Retry resets it to zero before this check. The
  [folder reason](../../.ai/context/error-contract.md#3-in-the-window) tells the user to add the link again and choose a folder.
- Pause frees the slot only after the engine confirms the stop; otherwise the user is told the pause was not
  confirmed and the job keeps its slot.
- A finished file gets Mark-of-the-Web before the job shows as `done`. Media completion first checks the reported
  folder, base name and extension. A mismatch fails with `finished without a file` before marking. Only a missing
  report triggers the [folder scan](../integrations/yt-dlp.md#output-parsing).
- For an unfixed stored folder, Open Folder returns `folderNotFixed` in any state. Open File still returns
  `notFinished` unless the job is done and has a file name. At that point both Open File and Remove with File
  return `folderNotFixed` before touching the path. The job stays listed. Plain Remove can still clear a terminal
  row. Cancel waits for the engine to stop, then skips cleanup in an unfixed folder. A failed stop keeps the row.
- At quit, active jobs are saved as interrupted before their engines stop.

## After a crash

A job that was active loads as `paused` with `interrupted: true` (cut off). If the leftover-process cleanup
succeeded at start, the mark is cleared. Otherwise resume is refused with the cut-off message until the user
confirms the processes are gone (`confirmStraysGone`, offered by the `cutOff` banner). Auto-resume at start
(`autoResumeOnStart`) passes over cut-off jobs.

## Every failure says why

A failed or skipped job always carries a `reason`. Playlist entries that cannot be downloaded become skipped jobs
with `private`, `removed` or `unavailable`. A yt-dlp error mentioning DRM skips the job with reason `protected`
(`src/main/ytdlp/parse.ts`).
