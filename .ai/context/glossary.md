# Glossary

## Domain terms (`src/shared/types.ts` unless noted)

| Term | Meaning |
|---|---|
| Job | One download (`Job`). Key fields: `state`, `reason` (why it failed or was skipped), `baseName` (the name wanted for the finished file; unfinished data is in a private folder named from the job ID), `interrupted` (cut off at a crash; resume refused until leftovers are checked), `attempts` |
| Group | A playlist: one `Group`, every item its own job |
| `JobKind` | `media` (yt-dlp, with ffmpeg) or `file` (aria2) |
| `JobState` | `queued`, `probing`, `downloading`, `paused`, `merging`, `done`, `failed`, `skipped`. See `docs/business-rules/job-lifecycle.md` |
| `Quality` | `best`, `max` with a height from `HEIGHTS` (2160 to 360), or `audio` (`m4a` or `mp3`) |
| Probe | Asking yt-dlp (or an HTTP Range request) what a link is: `ProbeResult` is a media item, a playlist or a file |
| `EntryReason` | Why a playlist entry cannot be downloaded: `private`, `removed`, `unavailable` |
| Engine | The supervisor of one tool: media engine (yt-dlp) or file engine (aria2). `EngineStatus`: `notInstalled`, `starting`, `ready`, `error` |
| Engine host | `src/main/engineHost.ts`: single-flight start, retry and restart of the aria2 daemon |
| Strays | Leftover yt-dlp, ffmpeg or aria2c processes from the app's own `bin` folder (`src/main/strays.ts`) |
| Cut off | A job that was running when the app stopped (`interrupted: true`) |
| Tool gate | `src/main/toolGate.ts`: serializes stray cleanup, probes and tool updates |
| Mark-of-the-Web | The `Zone.Identifier` stream written on every finished file (`src/main/fileSafety.ts`) |
| Runnable file | An extension in `RUNNABLE` (`src/main/fileSafety.ts`); opening one asks first |
| Pairing | A browser extension trusted by the app: id, origin, port, `tokenHash`, `proofKey`, label (`pairing.json`) |
| Pairing code / pairing string | 8-character one-time code, shown as `<port>-<code>` |
| Server proof / hello | `/v1/hello` answer proving the app owns the dialled port (HMAC with `proofKey`) |
| `ServerStatus` | `listening`, `portBusy`, `error` |
| `Result<T>` | IPC return shape: `{ ok: true, value }` or `{ ok: false, error }` |
| `FetchlyApi` | The `window.fetchly` bridge the renderer sees |
| Banner | Persistent problem notice in the window: `engine`, `server`, `save`, `cutOff` |
| Hand-off | A link the browser extension sends to the app (`POST /v1/handoff`): from the video button (`source: 'button'`) or the "Download with Fetchly" menu item (`source: 'menu'`). The app probes the link first. The button can also supply observed streams to the resolver before the add dialog opens (`src/main/fallback.ts`) |
| Candidate | An HLS manifest, DASH manifest or video file observed in a tab. A button hand-off can send up to 20 candidates. The resolver considers up to three (`src/shared/protocol.ts`, `src/main/fallback.ts`) |
| Slot | The single hand-off in progress, from its probe to the end of its add dialog: `probing`, `ready`, `shown`. A second hand-off gets `busy` |
| `requestId` / `handoffId` | Two separate random ids of one hand-off: `requestId` is the extension's key to poll the result, `handoffId` is the window's key (IPC). Neither is shown to the other side |
| Outcome | The final result of a hand-off (`OUTCOMES`): `opened`, `app_busy`, `app_unresponsive`, `no_video`, `protected`, `login_required`, `login_expired`, `probe_failed` |
| Track | The worker's `fetchly:track { requestId }` message to frame 0 of a tab: start polling for that hand-off's result. Not the same as a download job |
| Poll | `fetchly:poll { requestId }` from frame 0 to the worker, one app call each. Replies: `pending`, `done`, `stop`, or `wait` (the worker's X20 refused it; no call was made) |
| Toast | The status message the content script draws in the page's top corner (closed shadow root): "Fetchly is reading the link…", "Opened in Fetchly", or the reason it failed |
| X12 | The worker's hand-off throttle: one hand-off per tab per 3000 ms, a second dropped silently |
| X20 | The worker's poll throttle: per tab, one poll call in flight and at most one per 1000 ms. A poll it refuses gets `{ state: 'wait' }` |
| Dead script | A content script whose extension was reloaded, updated, or disabled and enabled while the page stayed open; its first send that throws, or rejects with "Extension context invalidated", removes it; a send that only fails (`failed`) does not |

## UI glossary (English and Arabic)

Every user-facing string has an English and an Arabic version. Arabic UI text follows these rules, enforced by
`tests/renderer/strings.test.ts` for both `src/renderer/src/strings.ar.ts` and `src/main/shellStrings.ts`:

| English | Arabic | Rule |
|---|---|---|
| download (noun and verb) | تنزيل (and its forms, such as يُنزِّل) | Never تحميل |
| digits | 0-9 | Western digits only, never ٠-٩ or ۰-۹; dates use `ar-EG-u-nu-latn` |

Values embedded in Arabic sentences are wrapped with `fsi()` (first-strong isolate) so mixed-direction text
reads correctly. Product, tool and protocol names (Fetchly, yt-dlp, ffmpeg, aria2, Chrome, Edge) are not
translated.
