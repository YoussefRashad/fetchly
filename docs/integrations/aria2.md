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

The same jobs send `always-resume=false`. When a control file is left from a pause or a failure and the server
refuses the range, aria2 then downloads the file from the beginning instead of giving up.

`aria2.addUri` receives `win32.resolve(job.dir)` as `dir` and the stored file name as `out`
(`src/main/engines/file.ts`). Resolving first keeps aria2 from creating a folder that a later `..` removes.
The start check rejects `${` in the folder before aria2 can substitute it. The call adds `referer` and
`user-agent` when sendable. The `header` option is never set, and no cookies are sent.

Only plain HTTP(S): `--follow-torrent=false --follow-metalink=false`, DHT, DHT6, local peer discovery and peer
exchange off, `--seed-time=0`. A link to a `.torrent` or metalink is saved as a file, never followed.

A `complete` result triggers a check in the resolved folder passed to `addUri`. Fetchly requires a listed
regular file by `lstat`, preferring the exact name. A case variant requires matching nonzero volume and file IDs
for both regular files. The listed spelling is marked. Failed proof ends the job with `finished without a file`
and no retry or mark. RPC result cleanup still runs. This check occurs after the download. See `TODO.md`
for the separate restored-name risk before Resume.

## Errors, retries and restart

- Fetchly checks that the `addUri` response is JSON-RPC 2.0 with the matching request ID and exactly one
  result or error. A usable GID has 16 hexadecimal digits and is nonzero. An explicit valid RPC refusal
  follows the existing retry policy. For known transfers, a fixed set of error codes is final.
  Retryable failures wait 5 s, 20 s and 60 s for up to three retries.
- If the add reply is lost or ambiguous, the daemon may already be writing. The job holds its name
  and queue slot, shows the last byte counts at zero speed and watches only for daemon exit. It sends
  no second add, status query or rate change. Pause and Cancel cannot confirm a stop while the daemon
  is alive. Both files remain in place. Quitting leaves the job interrupted if the stop is unconfirmed.
  This state can last until the daemon exits. Confirmed exit permits a pending stop or a retry.
- Retries resume from the `.aria2` control file next to the download. A late aria2 answer never releases a job
  that was restarted, and a job is never added to aria2 twice.
- A server that gives neither ranges nor a length leaves a payload without a control file, and aria2 refuses to
  write over it (error 13, "file already exists"). `FileEngine` therefore deletes that payload when the download
  stops, fails or loses its daemon, because the next start begins from zero anyway. It does so only with proof that
  this download created the file: neither name existed when it was added, aria2 reported received bytes with no
  total, and the volume ID, file ID and creation time still match. A locked file is tried again for half a second
  and at the next start or cancel. The proof lives in memory: after a crash of Fetchly the leftover stays, and the
  job ends with "file already exists" until the user moves the file.
- No automatic daemon restart. When aria2 fails, the `engine` banner offers a retry, which runs
  `EngineHost.retry()` (single-flight); `FileEngine.attach` releases the tracked jobs with a retryable error.

## Stop

Pause runs `forcePause`, then `remove`; partial files are kept, except the case without a length above. At quit the daemon gets `aria2.shutdown`, then
`child.kill()`, inside the 5 s quit budget. On cancel, `discard` waits for the stop and skips all folder reads and
deletions if the stored folder fails `isFixedDir`. Otherwise one listing serves both names. Only a verified
regular `.aria2` control file permits cleanup. Fetchly attempts to remove it first and checks the payload
independently by the same rules as completion. An unlisted short alias cannot authorize either deletion.
A listing or removal failure after a confirmed stop does not fail Cancel.

## Logging

Nothing is logged.
