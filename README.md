# Fetchly

[![CI](https://github.com/YoussefRashad/fetchly/actions/workflows/ci.yml/badge.svg)](https://github.com/YoussefRashad/fetchly/actions/workflows/ci.yml)

Review a batch of links, choose video or audio quality and keep track of your downloads. Fetchly runs on Windows in English and Arabic. Resume supported transfers after restarting the app.

**Source version · 0.1.0-beta.3**

The [workspace preview](docs/releases/workspace-preview.md) adds Playlist Sync, Download insights, Themes Studio, sound packs and keyboard commands. The Library, batch review, video tools and redesigned Settings described here are local preview features. An earlier Beta package can have a different feature set. See the [Library test guide](docs/manual-checklist-library.md) for supported inputs and limits and [P0 verification](docs/releases/library-p0.md) for test results.

Only published builds are available for download. If Beta 3 is not listed yet, use the files and checksums from the same published release.

[Find builds on GitHub Releases](https://github.com/YoussefRashad/fetchly/releases) · [Beta 3 setup, checksums and limitations](docs/releases/v0.1.0-beta.3.md) · [Report a problem](https://github.com/YoussefRashad/fetchly/issues/new?template=beta-feedback.md)

The Windows x64 Portable is unsigned. Windows may warn about the publisher. Check the release and file hash before running a preview. Existing installations share profile data with the Portable.

![The list showing an active video transfer and completed files](docs/screenshots/beta-wide.png)

<details>
<summary>Browse the same downloads in the grid</summary>

![The grid showing a video, archive and audio files in a gallery](docs/screenshots/beta-atlas.png)

</details>

Fetchly is a window, a queue and a process supervisor around three free
tools that do the transfer work:

| Tool | Job |
| --- | --- |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | reads video sites and downloads the streams |
| [ffmpeg](https://github.com/yt-dlp/FFmpeg-Builds) | joins video and audio into one file |
| [aria2](https://github.com/aria2/aria2) | downloads ordinary files over several connections |

Protected (DRM) content is out of scope: Fetchly never tries to decrypt it
and lists such items as `skipped: protected`.

## Features

### Smart Folders and Download Scheduler

- In **Settings → Smart folders**, add an exact site or file extension and choose an existing folder. Fetchly uses the first enabled match. Move a rule up to give it priority. Check the destination in Add, or use Browse to override it for just that item. **Ask where to save every time** requires confirmation for each item.
- The [local preview](docs/releases/smart-folders-preview.md) includes YouTube channel rules. Open a YouTube video in Add, choose **Copy channel ID**, then create a channel rule in **Smart folders**. Paste the ID or an HTTPS `youtube.com/channel/UC…` page. Put this rule above a general YouTube site rule. Fetchly uses a playlist's owner when available. A missing ID leaves other rules in effect.
- This preview accepts literal dollar and percent signs in destinations and playlist folders. Avoid the sequence `${`, which the direct-file engine interprets specially. [Compatibility and rollback](docs/persistence.md#smart-folders-and-scheduler-settings).
- Set one daily speed window and an optional window for starting queued downloads. Windows use the PC's local time and can cross midnight. A lower manual speed limit still applies. Dock shows the current limit separately.
- Outside the start window, new work waits. Active transfers may finish and paused jobs stay paused. Keep Fetchly running for the scheduler to work. It cannot wake a sleeping PC. Disabling this window can release waiting jobs immediately.

These options are off by default and available starting with Beta 2.

- **One Downloads screen.** One line at the top shows live speed, running downloads, remaining size
  and time to finish. The totals cover the whole queue even when filtered. The
  decorative wave responds to speed. Downloads that need attention come first, then
  unfinished ones, then finished ones. With more than three failures, a button opens the rest.
  A playlist starts closed. Choose Show to see its items. Pause all and Resume all appear when
  nothing is filtered or searched. Pause all pauses waiting items first to avoid starting the next transfer.
- **List and Grid.** Two layouts of the same downloads. The grid shows four
  columns at 1120 pixels. It uses saved media thumbnails when available. Otherwise each kind of file has
  a flat pattern and an icon. Fetchly opens with the layout you used last.
- **File actions.** Both layouts show the next action for each download,
  such as Pause, Resume, Retry or Open. Hover over a control or focus it
  with the keyboard for a hint. For more commands, use More actions (…),
  right-click the row or card, or press Shift+F10 on a control. Use the arrow
  keys to move through the menu and Escape to close it.
- **Cancel and delete.** Choose Cancel in More actions to stop a transfer.
  For completed files, Remove from list keeps the file on disk. Delete file
  asks you to check the name and folder before deletion. Cancel has focus
  by default in the confirmation dialog. Escape keeps the file.
- **Link preview.** A single link shows a progress panel straight away.
  Choose Stop check or press Escape to keep your text. For a plain
  YouTube video URL, Fetchly can show a title and thumbnail while yt-dlp
  checks the available qualities. Pick your preferred quality during the
  check, then confirm it in Add. If the video tops out below your chosen
  limit, Add shows Best available. The preview uses YouTube's oEmbed endpoint
  with the video ID only. Successful video metadata for these links stays in
  memory for up to 60 seconds. Playlists and links with extra parameters
  skip this shortcut.
- **Completion notifications.** Select an in-app notification to focus its
  row or expand its playlist. For individual items, use Open or Open folder.
  The close button dismisses the notification.
- **[One field](docs/manual-checklist-command-palette.md).** Paste a link, or type to find a download, a tool
  or a setting in English or Arabic. Press Ctrl+K in any main view to reach it. A link is checked only after Enter or Add.
- **[Download insights](docs/manual-checklist-insights.md).** Select the bar chart in the summary line
  to see live speed, the last minute of peak speeds and queue totals. Space estimates use recorded sizes.
- **[Playlist Sync](docs/manual-checklist-playlist-sync.md).** Paste a standard YouTube playlist page
  and choose Save playlist. Use Saved playlists in the Tools menu to check for new videos and review what to add.
  This opt-in feature remembers playlist and video IDs locally. Forget playlist clears its saved list.
- **[Themes Studio and sound packs](docs/manual-checklist-studio.md).** Go to Settings → Appearance
  to preview accents, backgrounds, wave styles and sounds. Save to keep your choices in this profile.
  Sound starts muted every session.
- **Several files at once.** Choose Add several links in the Tools menu to open Smart Paste. Select two or more
  links and review the direct files together. Review the names, folders and combined size. Clear the selection
  or select eligible files together, then confirm once. Files needing more choices stay in review. The queue
  limit controls how many transfers run at once. A direct source that ignores range requests uses one connection.
- **Clip from link.** Choose it in the Tools menu, check a direct public MP4, then enter a start and end such as
  `10:00` and `18:00`. The server must support partial requests. Watch pages and live streams
  do not work here. Fetchly stops if the source needs a full transfer. Checking and saving
  each use one download slot and share your speed limit. If all slots are busy, retry when
  one is free. Check the link again if the video changes.
- **Local video copies.** Choose Convert video in the Tools menu or open a finished MP4's actions.
  Choose 720p, 480p or 360p as a maximum height, or Clip a copy to save 1 second to 5 minutes.
  Exports keep the original. Keep Fetchly open until the new file is saved. Conversion shows both
  measured sizes, including when a new copy is larger.
- **Find media.** Choose it in the Tools menu to scan one public web page. Pick images or videos and review them
  in Smart Paste. Fetchly reads static HTML, including responsive images and common lazy-loading
  attributes, without running scripts, signing in or loading thumbnails. Select shown acts on the
  current filter. Resume or discard any parked Smart Paste review before scanning a new page.
  Retry unavailable links or clear the marked items and review the rest.
  See [supported inputs and preview checks](docs/manual-checklist-library.md).
- **Smart Paste.** Paste several HTTP or HTTPS links into the link field, one per
  line. Review up to 50 nonempty lines and 64 KiB at once. The list shows the
  host, source line and a format hint for common extensions. The hint comes
  from the link and may differ from the actual file type. Repeated and invalid
  entries stay out of the selection. Existing downloads and playlists need
  explicit selection. Next and Then show the check order by source line.
  Choose Check line to open Add for the highlighted link, or Skip line to
  move on. Once the last valid link is added, the review closes even if
  duplicate or invalid lines remain. Skipped, unchecked and unresolved links
  stay available for review. Discard batch clears the entire review. Escape parks
  the review for this window session. Check a skipped link to select it
  again, or choose Restore skipped to bring back all eligible skipped links.
  Select eligible includes these links too. For a plain ZIP link, Fetchly
  can use the server's file headers to open Add without starting yt-dlp.
- **Unconfirmed additions.** If Fetchly loses the reply to Add for a single
  link or a batch, use Check queue to refresh the list. Skip the link if it
  was added. Otherwise confirm the retry and review Add again. A failed
  refresh keeps retry unavailable.
- **Fetchly Dock.** Use the toolbar to open a compact window above other apps.
  Hover or expand to control transfers or change the global speed limit.
  Choose Keep expanded at the bottom to pin the list. Changing the limit can restart
  active transfers. Drop text links on Dock to review them in the main window.
  Choose Fetchly in compact mode or Open Fetchly when expanded to restore the
  full queue. You can also use the tray.
- **[Follow in Dock (local preview)](docs/releases/follow-dock.md).** Choose More actions on a download,
  then Follow in Dock. Compact mode keeps the file name
  private and shows that transfer's speed. A video or audio percentage describes
  the current stream. Expand to check the name or choose Stop following to return
  to the overall queue in Dock. Pause and Resume affect only the selected item.
  The speed limit still applies to all downloads. Returning to the full window
  ends following without changing the transfer.
- **[Floating Mini Player](docs/releases/mini-player.md) (local preview).** Open
  More actions on a completed MP4, M4V or WebM.
  Choose Play in Mini Player. The video starts muted in a floating window.
  Use the timeline to seek, change the volume or pause playback. Escape or
  Back to Fetchly returns to the queue. Hiding the player pauses the video.
  Files must be on a supported local drive. Codec support depends on Electron.
  The regular Open action still uses your default app.
- **Motion and sound.** Both are in Settings → Appearance, and the link field finds them by name. Motion
  respects system reduction. It applies at once and is remembered. Optional sounds for pause, resume and
  completion start muted every session and only play in the foreground. Windows notification sounds are independent.

- **Videos and playlists.** Probe a link, pick a quality (by height, or audio
  only), choose which playlist items to keep, and download them into one
  folder, numbered in playlist order.
- **Direct files.** Ordinary HTTP(S) files download over several connections with aria2.
  Files that need the sign-in from a browser hand-off download on one connection with yt-dlp.
- **Pause, resume, cancel and retry** for a single download or a whole
  playlist, and one button to retry everything that failed. Partial data is
  kept, and an interrupted download continues after a crash or a reboot. If
  the server cannot resume, the download starts again from the beginning.
  If Fetchly kept a copy after an interruption or name conflict, choose **Review files**
  before retrying. Save it under a new name, discard it after confirmation or decide later.
  Unconfirmed copies keep a `.part` extension.
- **A global speed limit**, applied to running downloads without losing
  progress. The limit is divided by the number of downloads allowed at a time,
  so one download alone stays below it. With 3 at a time and a limit of 1 MB/s
  it gets about a third. Set the number to 1 to give one download the whole
  limit. Settings and Dock offer Unlimited, 2, 5 or
  10 MB/s. In Settings, choose Custom to enter an exact positive whole
  number in KB/s (1 MB/s = 1024 KB/s). Choose Unlimited to remove the cap.
- **Tray app.** Closing the window keeps downloads running; the tray tooltip
  shows how many are active.
- **English or Arabic, light or dark.** Both follow Windows unless set in
  Settings. Preview language, direction and theme immediately. Save keeps the
  changes. Cancel changes or Escape restores saved preferences. Speed, folders
  and browser port wait for Save. Each download shows how much has
  arrived and, when known, its size (for a video, the size of the stream being
  downloaded, marked `~`). When a new media download finishes, Fetchly
  shows the measured size of the saved file. Older downloads may have no
  recorded size. The Downloading filter includes queued jobs. The summary
  and Dock count only transfers that are starting, downloading or finishing.
- **One-time setup** that fetches the three tools from their official
  release pages and verifies them by checksum.
- **Settings.** Jump to a section from the sidebar. Preview a language or
  theme, then save your changes or cancel to return to the previous look.
  Choose Browser → Change connection to edit the connection port.
- **Updates.** Select **Update** in Settings. Fetchly checks for updates and
  applies available download support while transfers are idle. This can
  download large files. If a newer stable Portable is available, select an
  NTFS folder to save a verified copy. Quit Fetchly before opening the new
  copy. A dot on Settings indicates an outstanding offer for this session.
  See [update sources and limits](docs/integrations/tool-downloads.md).
- **Download folder recovery.** Fetchly keeps your saved folder if Windows
  can't locate Downloads. Without a saved folder, choose one in Settings
  or when adding a download.
- **Browser hand-off.** In Chrome and Edge, a button over videos and a
  "Download with Fetchly" link menu send the link to Fetchly's add dialog (see
  *The extension* below).
- **No silent failures.** Every failed or skipped item says why, and banners
  explain engine, save and cut-off-download problems with a button to fix
  them.

## Screenshots

| Pick a quality for a video | Pick which playlist items to keep |
| --- | --- |
| ![Add dialog for a video, with its thumbnail and a quality of up to 1080p](docs/screenshots/add-video.png) | ![Add dialog for a playlist, with 5 of 18 items selected](docs/screenshots/add-playlist.png) |

Shown: Blender Foundation open movies (CC BY), downloaded with the real
tools. The main view above has a direct file done, a 1.1 GB direct file
paused, a video downloading and a five-item playlist in progress.

## Engineering highlights

- **Explicit job state machine** (`src/main/jobs/state.ts`): every allowed
  transition is in one table; anything else throws `IllegalTransition`
  instead of being silently ignored.
- **Crash-safe persistence** (`src/main/jobs/store.ts`): the job list is
  written to a temp file, flushed to disk and renamed over the old one. Loading
  is strict: each field is validated (`validate.ts`), a damaged file is moved
  aside and reported, and downloads that were running at a crash come back
  as paused.
- **Confirmed process stops.** Pause and quit wait until yt-dlp, ffmpeg or
  aria2 has really exited before a job counts as paused, so no partial file
  is ever written by two processes. Leftover processes from a crash are found
  by executable path and ended at start; if that check cannot run, resume is
  refused until the user confirms they are gone.
- **Single-flight engine host** (`src/main/engineHost.ts`,
  `src/main/queueLifecycle.ts`): start, retry and restart of the aria2 daemon
  share one in-flight run, and the queue is created, wired and disposed in
  one owned order, so a failure at any step leaves no orphaned engine.
- **Verified tool installs** (`src/main/binaries.ts`): archives are checked
  against published SHA-256 sums (aria2 against a pinned one) before
  anything is extracted, and installs are serialized.
- **Safe with what it downloads** (`src/main/fileSafety.ts`): every finished
  file carries the Windows Mark-of-the-Web (`Zone.Identifier`, zone 3), so
  SmartScreen and Office Protected View still apply; opening a program,
  shortcut, script or disk image asks first; and aria2 is limited to plain
  HTTP(S), so a link to a `.torrent` or metalink is saved, never followed.
- **Locked-down renderer.** The window runs sandboxed with context isolation
  and no Node integration. It only sees the typed `window.fetchly` bridge
  (`src/preload`), and every argument that crosses IPC is validated in the
  main process (`src/main/ipc.ts`).
- **Tested without the network.** Over 2,600 Vitest tests run in about 15
  seconds, using a scripted stand-in for yt-dlp and an in-process aria2
  JSON-RPC stand-in. What only real sites can prove is in a
  [manual checklist](docs/manual-checklist-phase1.md).

## Architecture

```mermaid
flowchart LR
  R["Renderer (React)"] -- "window.fetchly" --> P[Preload bridge]
  P -- "IPC, validated" --> M[Main process]
  M --> Q["Queue: state machine + store"]
  Q --> ME["Media engine: yt-dlp + ffmpeg"]
  Q --> FE["File engine: aria2 JSON-RPC"]
  H[Engine host] -- "start / retry / restart" --> FE
  B["Binaries: download + verify"] --> ME
  B --> FE
```

## Run it

Use Windows with Node.js 22.22.2+ on the 22.x line or 24.15.0+ on the 24.x line. These are the supported CI lines for the build tools.

```powershell
npm install
```

```powershell
npm run dev
```

If the app refuses to start with "Electron uninstall", the Electron runtime
was not fetched during `npm install`. Fetch it once:

```powershell
node node_modules/electron/install.js
```

On first start, choose **Download and install** to start the one-time setup. The progress bar tracks the current step. Fetchly downloads the three
tools from their official GitHub release pages. yt-dlp and ffmpeg are checked
against the checksums published with each release. aria2 publishes none, so
its checksum is pinned in `src/main/binaries.ts` (`ARIA2_ZIP_SHA256`) and the
download is checked against that value; an empty value would make the setup
refuse to install aria2.

A build that runs without the dev server:

```powershell
npm run build
```

```powershell
npm start
```

Windows SmartScreen may warn the first time, because the app is not signed.

## Build a portable exe

```powershell
npm run dist:portable
```

This builds the app and packs it with electron-builder into one file,
`dist\Fetchly-<version>-portable-x64.exe`, that runs without installing.
Copy it anywhere and double-click it. Each start unpacks the app to a
temporary folder first, so it opens a few seconds slower than an installed
app. The exe is not signed, so SmartScreen may warn. The executable, taskbar, tray and
notifications share `src/main/fetchly.png`, rendered from the in-app mark in
`src/shared/logo.ts`.

For release checks, third-party notices, signing and distribution, see [Windows release preparation](docs/windows-release.md).

The portable exe keeps its data where the other builds do, in
`%APPDATA%\fetchly` (see the table below), not next to the exe. Moving or
deleting the exe leaves the download list, settings, pairings and the three
tools in place; delete that folder to remove them.

## Where things live

| What | Where |
| --- | --- |
| Downloads | `Downloads\Fetchly` (change it in Settings) |
| Download list and settings | `%APPDATA%\fetchly\jobs.json`, `settings.json` |
| Paired browsers | `%APPDATA%\fetchly\pairing.json` |
| The three tools | `%APPDATA%\fetchly\bin` |

`%APPDATA%\fetchly\bin` belongs to the app alone. At start Fetchly ends every
yt-dlp, ffmpeg or aria2c process running from that folder. Do not start these
copies by hand.

Closing the window keeps downloads running; the app lives in the tray, and
**Quit** is in the tray menu.

## Browser connection

For the browser extension, the app listens on `127.0.0.1` only,
on port 38917 by default. **Settings → Browser connection port** changes it to
any port from 1024 to 65535. A browser is paired once: **Settings → Browser →
Pair a browser** shows a one-time `<port>-<code>` string, valid for 5 minutes,
that is typed into the extension. Up to four browsers can be paired, each with
its own token; **Unpair** revokes one at once.

- **Changing the port means pairing again.** The port is part of every
  pairing, so saving a new port removes all pairings after a confirmation.
- If the port is taken by another program, a banner says so and pairing is
  off; choose another port, or free it and save Settings again.
- `pairing.json` holds values derived from each browser's token (never the
  token itself). It sits in the roaming profile, which sync and backups copy.
  A `pairing.json.corrupt-*` file (an unreadable list set aside at start) and a
  leftover `pairing.json.tmp` hold the same key material: delete them by hand
  when you no longer need them.
- **Same-user limit:** any program running as your Windows user can read
  `pairing.json` and the extension's storage. That is not defended.
- If a pairing change cannot be written to disk, Fetchly keeps it in memory,
  says so in Settings, and retries every 30 s and at quit. Until a write
  succeeds, a restart shows the old list, so an unpaired browser can return.

### The extension (Chrome and Edge)

The GitHub edition can be built and loaded unpacked. To upgrade an existing unpacked installation,
back up its folder, replace the extension files in the same location, then reload the extension
and refresh existing tabs. Keep just one copy enabled. The permissions and behavior below describe that edition.

The separate Chrome Web Store review build (`npm run build:ext:store`, output `dist/chrome-store`) uses a top-level video button and a context menu. It sends the selected URL to the local app, without browser cookies, page titles, referrers or stream discovery. It excludes YouTube and related media domains. See its [privacy policy](docs/chrome-store-privacy.md). A local build does not imply publication.

To build the GitHub edition, run

```powershell
npm run build:ext
```

Then open `chrome://extensions` (or `edge://extensions`), turn on
**Developer mode**, press **Load unpacked** and choose the `extension\dist`
folder. Open the Fetchly icon's popup, type the pairing string from
**Settings → Browser → Pair a browser**, and press **Pair**.

- The extension asks for website access and three browser permissions.
  - **Website access** to `http://*/*` and `https://*/*` (and to
    `http://127.0.0.1/*`, where Fetchly listens). It lets a small script run in
    the pages you open, to draw the "Download with Fetchly" button over a
    video and the status message. This access lets an extension read and change
    every http(s) page. Fetchly's script only draws the button and the status
    message, and when you send a link the background worker reads that tab's
    address and title. Only the `http://127.0.0.1/*` part is needed to reach
    Fetchly. The script never calls Fetchly itself and never holds the token.
  - **Context menu** (`contextMenus`): adds "Download with Fetchly" to the
    right-click menu.
  - **Read network requests** (`webRequest`) lets the background worker recognise
    video streams from their addresses and headers, even before pairing. It
    observes requests without changing them. The button sends stream addresses
    to Fetchly only when you click it.
  - **Cookies** (`cookies`) lets the worker read the clicked link's cookies when you choose
    the right-click menu item. The video button and its stream candidates carry no cookies.
- **The video button.** On a page with a video at least 200 × 120 px and in
  view, the Fetchly logo expands on hover or keyboard focus when space allows.
  On YouTube, hover over a thumbnail to start its inline preview. A compact logo
  appears halfway down the side of supported previews. Select it to review that
  video in Fetchly without leaving the feed. Only the video ID is used to build
  the watch link. If the preview lacks a single valid video ID, right-click
  the link and choose **Download with Fetchly** instead.
  On regular players the logo starts 8 px above the picture when space permits.
  If there is no room it tries the bottom and sides before using the inside corner.
  On a page with several ordinary players, the Full extension gives each visible
  player its own control. Click one at a time and finish or dismiss Add before the
  next choice. The extension checks the selected source against media observed in
  that document. If it cannot identify the source, try playing that video first.
  The Store build keeps a single page action. YouTube previews stay inside their
  hover cards so that reaching the logo does not dismiss the preview.
  In the [local extension preview](docs/manual-checklist-video-button.md), drag the logo
  to reposition it. With the button focused, use arrow keys to move it and Home to reset.
  Moving it does not request a download. Its position follows the visible video on scroll
  and resize, and resets on page reload. The mark is hidden in fullscreen.
  Videos inside a frame get their own button; the status message still shows
  in the page. Keep the desktop app running, including in the tray. Only a real click works. A page that clicks the button from its
  own script does nothing. After a click the button stays disabled until the
  status message appears, or for 5 s.
  On sites yt-dlp cannot read directly, Fetchly can try HLS, DASH or a video file
  the player requested. Protected video is refused. Stream addresses that point
  directly at this PC or the local network are skipped, but a server can still
  redirect the download tools there. The extension cannot see streams fetched
  through the page's own service worker. If the site changes videos without
  loading a new page, the previous video can be offered under the new page's title.
  The add dialog shows the video title or file name. The resolved stream address
  is hidden, so even if the tab address and dialog title look right, you cannot
  tell the two videos apart before pressing Add.
- **The menu item.** Right-click a link, a video or an audio element on an
  http(s) page and choose "Download with Fetchly". The link's address is used;
  a video or audio with no link uses its source. A `blob:` or `data:` source
  cannot be sent, and the message says so. The menu item needs no script in
  the page, so it also works on a page that was open before the extension was
  reloaded. Choosing the menu item sends the link's eligible cookies to Fetchly for this
  one download. Fetchly tries the link without them first. If the site requires sign-in,
  Fetchly can use them for a single video or file. A site that requires partitioned cookies
  cannot use this sign-in. If you quit Fetchly before the download finishes, send the link
  again from the browser.
- **A hand-off opens Fetchly's normal add dialog.** Fetchly reads the link,
  then brings its window forward (also from the tray) and opens the same dialog
  as for a pasted link, with the same quality and folder choices. Nothing is
  downloaded until you press Add. A message in the page follows the steps:
  "Fetchly is reading the link…", then "Opened in Fetchly", or the reason it
  could not (no downloadable video found, protected, needs a sign-in, could not be read, or "Still working"
  after 2 minutes). For a link that could not be read, the message may add a
  short reason. It is always one of Fetchly's own fixed texts (for example
  "could not read the video information" or "server answered 404"), never the
  download tool's own line, so it names no site, video id or part of the
  link's address. The only value that comes from outside Fetchly is the status
  number in "server answered N". The page can read what the message shows,
  including a page you went to after sending the link. Fetchly's own add bar
  still shows the tool's reason for a link you paste.
- **One link at a time.** While Fetchly reads a link or its hand-off dialog is
  open, another one is refused with "Fetchly is showing another link", and the
  window comes forward. If the dialog for a pasted link is open, the message
  says Fetchly has another window open; close it and send the link again. The
  extension also ignores a second link sent from the same tab within 3 s. If Fetchly
  is closed or restarted while a link is being read, the message says so; send
  the link again.
- **Headers kept with the download.**
  A link sent from the menu keeps the address of the page (or frame) that held
  it, without its query or fragment, as the Referer, and the browser's User-Agent is kept when it is sendable. The Referer is kept only when it can be sent (plain
  ASCII, no `"`); otherwise the link is sent without one. Both are stored in
  `jobs.json` and sent as headers when Fetchly reads the link and when the
  download runs. The button sends no Referer for the page itself. A stream
  from the ordinary page flow uses its own reduced Referer. When the Full
  extension sends one exact video from a grid or embedded player, it omits
  the Referer for privacy. A site that requires one may refuse the download.
  For repeat requests to the same stream address
  on the same page, the first request headers the extension sees decide whether
  Fetchly sends that Referer or omits it because the browser withheld it.
  That decision holds for as long as the stored entry does: it changes only
  when the entry is refreshed (another page or frame requests the address,
  or it is requested again after 30 minutes or from before the page moved to
  another address) or a rotating stream address replaces it. An address
  change alone does not change it. If the extension
  missed the request headers, it uses the reduced tab address when available.
- **After the extension reloads.** A page that was already open when you
  reloaded or updated the extension, or turned it off and on, keeps a dead copy
  of the script. Its button stays visible until you click it; that click
  removes the button and sends nothing. Reload the page to get a working button
  again. A page opened before the extension was first installed has no script
  either: no button, and no message after a menu click (the link is still
  sent). The menu item works in both cases without a reload.
- **What the extension stores.** The pairing is kept in the extension's own
  IndexedDB. A separate database keeps the addresses of video streams and the
  tab's address, per tab, in the extension's own storage. Closing the tab
  removes its record. The extension removes a stream address within about
  35 minutes of the tab's last request for it if the browser keeps making
  requests the extension watches and cleanup succeeds. Media requests, XHR/fetch
  requests, and page and frame loads count. Images and stylesheets do not.
  Without that activity, or if cleanup fails, the address can stay until a
  later watched request triggers a successful cleanup. A stream the page
  keeps requesting, such as a live stream, stays
  stored for as long as it does. When the last stored stream address ages out,
  the tab's address is removed with it. If navigation removes the last stream,
  the next cleanup removes the empty record. After the browser is closed,
  stored addresses stay on disk until it next runs.
- **Moving the `extension` folder, or changing the port in Fetchly, means
  pairing again.** A moved folder is a new extension with an empty store; the
  popup then says "Not paired". After a port change it says Fetchly is not
  running, with a hint to pair again.
- **Same-user limit:** the token sits in the browser profile, so any program
  running as your Windows user can read it. That is not defended.
- The popup, the button, the menu item and the messages follow the browser's
  language (Arabic or English; Arabic is right to left); there is no language
  switch.
- A browser entry that no longer works (a moved folder, a removed extension)
  stays in Fetchly's list until you remove it in **Settings → Browser**. When
  a new pairing replaces an old one, the extension removes the old entry itself
  after the first successful connection. The old entry may remain if that check
  or the removal fails, if the browser stops the extension first, or if saving
  the pairing failed; remove it the same way.
- If the popup keeps saying "Another operation is running" (بالعربي: «عملية أخرى قيد التنفيذ»),
  an earlier step is stuck. Turn the extension off and on in the
  browser's extensions page, then open the popup again.

### Privacy of a right-click sign-in

- **R1.** A redirect can take the download to a second host covered by the same domain cookie.
  yt-dlp may also send a host-only cookie to a subdomain, even though the browser restricts it
  to the original host.
- **R2.** If yt-dlp hands a signed-in stream to ffmpeg, as can happen with live video, cookies
  may appear on ffmpeg's command line. Programs running as your Windows user can read them,
  and Windows command-line auditing can retain them when enabled.
- **R3.** The page can read the status message. The difference between "Opened in Fetchly" and
  "This link needs a sign-in" can reveal whether you are signed in at the clicked link's site.
- **R4.** Each yt-dlp process that uses the sign-in gets a temporary cookie file under
  `%APPDATA%\fetchly\tmp`. If Fetchly crashes, profile roaming or backups can copy a
  leftover file before Fetchly next cleans the folder.

**Downgrading.** Keep Fetchly at A3 or later while your download list contains jobs that used
a browser sign-in. Earlier builds drop the sign-in flag when saving and can try a signed-in
file through aria2 without its cookies. A3 can load the list and will ask you to send the link
again if you try to start one of those jobs.

## Develop

```powershell
npm run typecheck
```

```powershell
npm run lint
```

```powershell
npm test
```

```powershell
npm run build:ext
```

The tests use no external network and no real tools; some start a server on
127.0.0.1 and talk to it. `tests/fakes` holds the yt-dlp, aria2 and browser
stand-ins. CI runs typecheck, lint, the tests, the app build and the
extension build on Windows for every push and pull request.

After `npm run build`, run `npm run e2e:real -- all` under the shared suite lock. The run starts with
check 1, which resets the scratch profile and installs tools. For selected checks that need tools,
run check 1 first on the same scratch profile, for example `npm run e2e:real -- 1 2 13`.
Playwright uses the network and real tools. The driver refuses a busy or ambiguous profile and
retains scratch data if process shutdown cannot be confirmed. Generated clips follow the same
`--keep-scratch` option as downloads. Real checks are opt-in and never run in CI. Historical results are in
[docs/manual-checklist-phase1-results.md](docs/manual-checklist-phase1-results.md).

Design: [docs/superpowers/specs/2026-11-22-download-manager-design.md](docs/superpowers/specs/2026-11-22-download-manager-design.md).
It was written under the working name Hammel; the dated plans in
`docs/superpowers` keep that name as history.

## Layout

```
src/shared/types.ts      types used by both sides
src/shared/protocol.ts   the browser wire protocol: limits, formats, error tokens
src/main/server/         local server for the browser: listener, routes, pairing
src/main/jobs/           state machine, persistence, validation, queue
src/main/engines/        yt-dlp and aria2 supervision
src/main/ytdlp/          argument building and output parsing
src/main/engineHost.ts   aria2 daemon start, retry and restart
src/main/binaries.ts     fetch and verify the tools
src/main/fileSafety.ts   Mark-of-the-Web and runnable-file checks
src/main/ipc.ts          what the window may ask for
src/preload/             the bridge exposed as window.fetchly
src/renderer/            the window (React)
extension/               the Chrome/Edge extension (MV3): popup, service worker, content script
tests/                   Vitest specs and the fake tools
src/main/fetchly.png     Windows icon shared by the executable and Electron
electron-builder.yml     packager config for npm run dist:portable
```

## Roadmap

The [feature index](docs/roadmap/README.md) links to the local previews, checks and current limits.

Phase 1, the desktop app, and the extension's hand-off (the video button and
the "Download with Fetchly" link menu) are done. Planned next:

- Course playlists, and courses the user has bought on login-gated sites,
  using the user's own browser session (best effort).

## License

[MIT](LICENSE). yt-dlp, ffmpeg and aria2 are separate programs under their
own licenses; Fetchly downloads them from their official releases and does
not bundle them.

The window's typefaces, IBM Plex Sans and IBM Plex Sans Arabic (© IBM Corp.),
are bundled at build time from the `@fontsource` packages under the SIL Open
Font License 1.1.
