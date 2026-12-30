# aria2

Direct-file jobs (`kind: 'file'`). Code: `src/main/engines/file.ts`, `src/main/engineHost.ts`. Specs:
`tests/engines/file.test.ts`, `tests/engineHost.test.ts`, with `tests/fakes/fake-aria2.ts` as an in-process RPC
stand-in.

## Daemon and auth

- `aria2c` from `%APPDATA%\fetchly\bin`, spawned with `stdio: 'ignore'`, working directory
  `%APPDATA%\fetchly\aria2`.
- RPC on `127.0.0.1` only (`--rpc-listen-all=false`), on a free port found by listening on port 0.
- A per-run RPC secret (16 random bytes) is passed as `--rpc-secret` and sent as `token:<secret>` with each call.
  It is never stored or logged.
- Ready when `getVersion` answers: up to 20 tries, 250 ms apart; otherwise the process is killed and the engine
  reports "aria2 did not start".

## Calls

HTTP JSON-RPC `POST http://127.0.0.1:<port>/jsonrpc`, 5 s timeout per call. Status is polled with `tellStatus`
every 500 ms; after 5 unanswered polls the job shows as stalled.

Download options: `--continue=true --auto-save-interval=1`, 8 connections and 8 splits (1M minimum split),
`--auto-file-renaming=false --allow-overwrite=false --max-tries=3 --retry-wait=5`.

The eight-way split is an upper bound. When the direct file probe did not get HTTP 206,
Fetchly sends `split=1` and `max-connection-per-server=1` for that job. This avoids
parallel full-body requests to servers that ignored the range. Other transfers retain their
own limits. The number of simultaneous files is a separate queue setting.

For resumable downloads, `aria2.addUri` receives `win32.resolve(job.dir)` as `dir` and the stored file name
as `out`. Resolving first keeps aria2 from creating a folder that a later `..` removes. The start check rejects
`${` in the folder and output name before aria2 can substitute it. The call adds `referer` and `user-agent` when
sendable. The `header` option is never set, and no cookies are sent.

Non-resumable jobs also send `always-resume=false`. Each attempt reserves a new directory named
`.fetchly-<random>` under the resolved destination and an empty `payload.part` with exclusive creation.
These become `dir` and `out`. Fetchly records their volume IDs, file IDs and creation times before calling
aria2. This also covers a probe with a known length followed by a GET without a length. A pre-existing final
payload or `.aria2` file, including an older version's partial, gives "file already exists". Move the pair
aside before retrying. The random suffix is 16 base64url characters. A preflight checks hard-link
support. On Windows, an unsupported link can select a same-volume move through the system PowerShell
without overwriting a destination. Both paths need verifiable file identities.

Only plain HTTP(S): `--follow-torrent=false --follow-metalink=false`, DHT, DHT6, local peer discovery and peer
exchange off, `--seed-time=0`. A link to a `.torrent` or metalink is saved as a file, never followed.

A `complete` result requires a listed regular file in the directory passed to `addUri`. A resumable transfer
prefers the exact name. A case variant requires matching nonzero volume and file IDs for both regular files.

For a staged transfer the directory and payload must still have their original identities. Positive completion
counters must match the actual size. A chunked response can report both counters as zero. Fetchly checks for
a conflicting final control file and creates a hard link to the requested name without overwriting any existing
entry. It verifies the linked file before removing its private copy. The move fallback rechecks the source
before allowing the move and verifies the destination and disappearance of the source. A conflict or a failed
identity or size check preserves the staged data and ends the attempt without automatic retry. The queue
marks only a verified completion with the download's source URL.

## Errors, retries and restart

- For `addUri`, `remove` and `tellStatus`, Fetchly checks JSON-RPC 2.0, the matching request ID and
  exactly one result or error. A removal must return the requested GID. A status must carry that GID
  and string fields. Ambiguous replies cannot authorize cleanup or publication.
  A usable GID has 16 hexadecimal digits and is nonzero. An explicit valid RPC refusal
  follows the existing retry policy. For known transfers, a fixed set of error codes is final.
  Retryable failures wait 5 s, 20 s and 60 s for up to three retries.
- If the add reply is lost or ambiguous, the daemon may already be writing. The job holds its name
  and queue slot, shows the last byte counts at zero speed and watches only for daemon exit. It sends
  no second add, status query or rate change. Pause and Cancel cannot confirm a stop while the daemon
  is alive. Both files remain in place. Quitting leaves the job interrupted if the stop is unconfirmed.
  This state can last until the daemon exits. Confirmed exit permits a pending stop or a retry.
- Resumable jobs continue from the `.aria2` control file next to the download. Non-resumable attempts start
  from zero in a fresh directory. A confirmed failure or removal allows cleanup of the matching stage.
  A locked control file keeps the payload too. Stop retries locked cleanup for up to half a second, then
  another start or Cancel can retry it. Cleanup never recursively removes directories.
- Before a resumable transfer starts, files at its name must be its own partial. The job had progress or aria2 received
  it in this session, a `.aria2` control file is beside the payload, and the payload is not larger than the known size.
  Otherwise the job fails with "file already exists". Move that file and any `.aria2` file of the same name aside, then
  press Retry to start from zero. Until both are gone the name stays refused for the session. A failed disk check is
  not a refusal: it fails with "cannot write to folder", and Retry checks again.
- A file of exactly the known size without a control file, after the job had progress, is a transfer that ended just
  before a crash. If the name was not refused before, the job is done and aria2 is not asked.
- The daemon runs with `--continue`, which writes over a shorter file without a control file. Every resumable add
  sets `continue=false`, so a file saved while aria2 waits for the server is kept too.
- When a resumable transfer completes, the file must have the length that aria2 reports in both counters (zero means not counted). Another size means that it
  was replaced, and the job fails with "file already exists".
- Known limits: without a file identity stored in the job, these files are taken for ours:
  - a file no larger than the known size that replaces a paused partial while its `.aria2` file stays;
  - a file of any size beside a `.aria2` file when the size is unknown, or when more arrived than the server announced;
  - a file of exactly the known size without a control file, once the job had progress.
- Our own partial is refused, and Cancel leaves it, when the app restarts before its first progress report, when the
  server announced a smaller size than it sent and the transfer stopped before that report, or when aria2 crashed while
  it still reserved disk space for a large file, which leaves no `.aria2` file. None holds data that is known to be good.
- If the daemon is already gone, a non-resumable attempt fails as retryable before a stage is made.
- A daemon exit or lost result can leave an already complete payload in a stage. Fetchly preserves it when
  completion is uncertain. A status refusal alone does not release a staged writer. A recovered attempt
  blocks a new stage for that job until reviewed. A late answer from an old attempt cannot publish or
  remove another attempt's files.
- No automatic daemon restart. When aria2 fails, the `engine` banner offers a retry, which runs
  `EngineHost.retry()` (single-flight). A staged transfer that needs review does not retry automatically.

## File recovery

**Review files** shows the original path and proposes an unused name in the same folder. A confirmed
completion keeps its extension. An uncertain file ends in `.part`. Choose Save, confirm Discard, or
decide later for each file. The [journal](../persistence.md) identifies retained attempts across restarts.
The app checks file identities again after the prompt and respects pending queue reservations.
Unidentified sidecars can remain. Old folders without a journal entry are never swept. For those,
check `.fetchly-<random>/payload.part` in the destination with Fetchly stopped and keep a copy
before removing any old files. A file's size alone does not prove that the download finished.

## Stop

Pause runs `forcePause`, then `remove`. A refused removal can mean completion won the race. Fetchly then asks for the
final status. A stop is confirmed by the daemon's exit, by `removed` or `error` and, for a resumable transfer, by the
answer "GID … is not found". On any other answer, or none, the transfer stays ours and is watched again. A proven
completion wins over a simultaneous Pause or Cancel, also when the answer arrives while the stop waits. During Quit
the queue still marks and saves such a completion, even after it has saved the interrupted snapshot. Within the 5 s
quit budget, the queue has 3.5 s to finish its stops. Then, or earlier when it is done, the daemon receives
`aria2.shutdown`, and `child.kill()` follows its answer or 1 s of silence.

Cancel waits for a confirmed stop. Non-resumable cleanup never deletes either final name. Resumable cleanup skips all
folder reads and deletions if the stored folder fails `isFixedDir`. Otherwise one listing serves both names. Both
files stay if the pair may not be ours by the rules above, or if the payload is not a regular file listed under its
name. An unlisted short alias cannot authorize either deletion. Only a verified regular `.aria2` control file permits
cleanup, and Fetchly attempts to remove it first. A listing or removal failure after a confirmed stop does not fail
Cancel.

## Logging

Nothing is logged.
