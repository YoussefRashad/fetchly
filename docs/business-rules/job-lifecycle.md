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
| `resume` | paused | queued (resets `attempts` to 0) |
| `retry` | failed | queued (resets `attempts` to 0) |
| `fail` | queued, probing, downloading, merging | failed |
| `skip` | queued, probing, downloading | skipped |
| `interrupt` | probing, downloading, merging | paused |
| `requeue` | probing, downloading | queued |

Anything else throws `IllegalTransition`; the queue checks `canApply` first and ignores an event that does not
apply. `probing`, `downloading` and `merging` are active: they hold a queue slot.

## Queue rules

- A queued snapshot can represent a writer whose admission save failed before a crash. When startup
  cannot confirm that older writers have stopped, restored queued jobs become paused and interrupted.
  Confirmation and an explicit Resume are required. A scheduler window opening does not start them.
- Before starting a writer for a previously paused or failed row, the queue needs a durable queued
  or active snapshot. A failed save keeps that row queued until persistence and admission can retry.
  A newly added job cannot reuse the destination of a different cancelled job until that
  cancellation is durable. The check uses the same file-name and directory alias rules.
  A deferred row does not consume the last available slot ahead of an unrelated download.
- Group retry and other bulk commands coalesce saves for changes ready together. A slow stop can finish and
  persist later without delaying the first changes.

- A restart without resume support persists zero received bytes before launching its writer.
  On completion, the verified file size takes precedence over any size reported during inspection.
  The retry window uses a monotonic clock, independent of local schedule time.
- At most `maxConcurrent` active jobs (1 to 8, default 3), counted across all playlists, not per playlist.
- A playlist is a group whose items are separate jobs: each can be paused, cancelled and retried alone. A group
  verb (`pause`, `resume`, `cancel`, `retry`, `Queue.group`) runs the same verb on every item of the group; an item
  the verb does not apply to is left alone. "Retry all failed" sends one request. Main selects failed jobs across
  playlists and standalone downloads, checks each again when its turn comes and shares a save across ready retries.
  Concurrent requests share the same batch. The first error is reported after the other retries settle.
- Cancel removes a skipped row without engine cleanup, both directly and in a group. Another download can
  already own that name. Group Cancel also removes done rows without deleting their files.
- Main lists each prepared destination once before Add and passes those listings only to the allocator.
  A failed listing refuses Add. Only an intentionally uncreated playlist child can supply an empty listing on
  `ENOENT`. Before assigning a plain-file name, the allocator also checks the path with `lstat` to catch
  unlisted short aliases. An occupied candidate advances to the next suffix. A lookup failure other than
  `ENOENT` stops allocation before any insertion or sign-in hold and leaves the hand-off available.
- Add checks disk entries and names claimed by non-skipped jobs or by playlist folders in their parent. Two folder
  spellings share claims if their resolved, lowercased paths match or `folderIdentity` matches (volume and file IDs
  of the nearest existing folder, plus any folded missing components). This covers junctions and short-name aliases.
  If either identity is `null`, the queue counts the claim, so the new name may get ` (2)`.
- Automatic retry: a retryable failure with fewer than 3 attempts goes back to `queued` with reason
  "retrying (n/3)", after 5 s, 20 s, then 60 s. A final error fails the job with its reason.
- Resume and Retry reset the attempt count. A resumable job also earns its retries back after 10 minutes
  of new byte-count peaks with no gap over 60 s (`HEALTHY_RUN_MS`, `HEALTHY_GAP_MS`). Each engine start or
  counter decrease restarts the clock. Automatic retries and speed restarts keep the previous peak, so
  replaying the same bytes cannot earn more retries. The peak lives in memory. On recovery, the queue
  uses the saved `bytesDone` as its starting point. A job that cannot resume never earns retries from progress.
- A job that cannot resume starts with a byte count of 0, whatever the last run reached.
- `usesYtdlp(job)` selects the media engine for every media job and for a file job with `oneShotLogin`.
  Other file jobs use aria2.
- Before sign-in or launch, the queue checks each destination against the installer directory and
  its descendants. A match or uncertain identity fails the job with `FOLDER_NOT_FIXED`. A restored job
  in this area can be cancelled after a confirmed stop, keeping files intact. Remove with File returns
  `folderNotFixed` and retains the row. Plain Remove can still clear a terminal row.
- An [unacknowledged aria2 add](../integrations/aria2.md#errors-retries-and-restart) holds the slot
  and the filename while its daemon may still be writing. There is no automatic retry in that interval.
- On start, resume, retry and auto-resume, `composeExtras` checks the [download folder](../integrations/yt-dlp.md#download-folders)
  before sign-in. It throws `ExtrasError(FOLDER_NOT_FIXED)` for an unfixed folder or a destination that cannot be
  distinguished from a work folder. If the folder passes, a missing one-shot sign-in after restart still fails the
  job and keeps its partial data. The user can resend the link. A job whose
  [private folder](../persistence.md#private-download-folders) holds a complete file is published without this check.
- If `extrasFor` throws, the queue moves the job `queued → probing → failed` and records the `ExtrasError` reason
  (or `could not start the download` for another exception). The queue skips the engine and automatic retries,
  frees the slot and preserves `attempts`. Manual Retry resets it to zero before this check. The
  [folder reason](../../.ai/context/error-contract.md#3-in-the-window) tells the user to add the link again and choose a folder.
- Pause frees the slot only after the engine confirms the stop; otherwise the user is told the pause was not
  confirmed and the job keeps its slot. If the tool ended but one of its processes may not have, the job becomes paused
  and cut off, and Pause and Cancel answer with the cut-off message.
- A finished file gets Mark-of-the-Web before the job shows as `done`. The engine may
  finish under another name than the job had, because a name taken meanwhile becomes the next free one. The row then takes
  that name, and a media row its base name when it is at most 200 characters.
- A done row can carry a reason: the file is there, and the reason says what could not be saved with it (subtitles).
- Remove of a failed row deletes its private folder, unless that holds a complete file that only lacks its final name.
- Before completion or Remove with File, a reported or stored name must identify a listed regular file.
  Exact entries take priority. A case variant needs the same nonzero volume and file IDs on both spellings.
  Remove with File clears only the row for a missing name or unlisted alias. A link or directory in place of
  the exact file, or an operational error, keeps the row and returns `deleteFailed`.
- For an unfixed stored folder, Open Folder returns `folderNotFixed` in any state. Open File still returns
  `notFinished` unless the job is done and has a file name. At that point both Open File and Remove with File
  return `folderNotFixed` before touching the path. The job stays listed. Plain Remove can still clear a terminal
  row. Cancel waits for the engine to stop, then skips cleanup in an unfixed folder. A failed stop keeps the row.
- At quit, active jobs are saved as interrupted before their engines stop.

## After a crash

A job that was active loads as `paused` with `interrupted: true` (cut off). If the leftover-process cleanup
succeeded at start, the mark is cleared. Otherwise resume and cancellation are refused with the cut-off message until the user
confirms the processes are gone (`confirmStraysGone`, offered by the `cutOff` banner). Auto-resume at start
(`autoResumeOnStart`) passes over cut-off jobs. Group cancellation checks every member before discarding any files.

## Shared destinations

A queued download reserves its name even before the first byte exists. The queue compares folder spellings, resolved paths and filesystem identities, including a missing suffix below the nearest existing parent. This keeps a Windows junction from bypassing an existing file or playlist reservation.

Older snapshots can already contain two jobs with overlapping destinations. Conflicting queued jobs stay paused. Resume, retry and disk deletion are refused while another job owns the same name. Cancelling a conflicting job stops its writer and removes its row. Its private folder is its own and is deleted. For a download without resume support the partial files stay. Remove the redundant row before resuming the remaining job.

## Every failure says why

A failed or skipped job always carries a `reason`. Playlist entries that cannot be downloaded become skipped jobs
with `private`, `removed` or `unavailable`. A yt-dlp error mentioning DRM skips the job with reason `protected`
(`src/main/ytdlp/parse.ts`).

## Scheduled admission and limits

- Sample local time on launch, at each admission, after settings changes, on wake and at each minute boundary. Evaluate the current minute only. Start is inclusive and end is exclusive, including windows spanning midnight.
- Outside a start window, Add, Resume and eligible retries can queue but cannot start new work. An existing transfer can finish. A confirmed rate-change restart can continue the same active job during that admission pass only. Manual pause and cancel take priority.
- Opening or disabling the restriction fills available slots. Each admission checks for newly conflicting names, including after a delayed slot or retry. A paused or interrupted job stays paused until explicitly resumed. Reservations and the on-disk job format are unchanged.
- The speed window caps the base setting. Zero means unrestricted base. The lesser positive budget is split across the larger of active jobs and configured slots. Direct-file updates are serialized per writer. Video restarts wait for a confirmed stop. A clock change never starts a second writer to recover from an unconfirmed stop.
