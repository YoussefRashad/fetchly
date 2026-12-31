# Phase 2 manual checklist

These checks cover what the automated tests cannot: the real app window, real
Windows ports, sleep, and real browsers. Run them on the built app (`npm run
build`, then `npm start`). Tick each one; note anything that differs from
"Expected".

## Video button movement

Use the [video button checklist](manual-checklist-video-button.md) for trusted pointer input,
keyboard movement, scroll, resize, YouTube previews and the difference between dragging and clicking.

## Downloads as List and Grid

Use a scratch profile with synthetic downloads for these checks. The offline renderer fixture
uses simulated events. Verify the following separately on Windows before release.

- [ ] Check English and Arabic in both themes at 125% and 150% scaling. Try the minimum
      window size and forced colors. Check the last row, controls and focus with stacked banners
      and a completion toast. Tab both directions with Narrator. Confirm the item name and action.
- [ ] Toggle between List and Grid with an edited link, a filter and an open playlist.
      Keep the visible job, focus and counts. Verify the extension, full name on focus, and
      correct folder in deletion prompts. Cancel the prompt and check that nothing changed.
- [ ] With five failed, some unfinished and some finished downloads, check the order of the three parts. Use the
      button that shows all failures. Finish and fail a focused download. Focus stays on it, and Enter never acts on another one.
- [ ] Add a download and a playlist from a filtered and scrolled list. Each new row is shown and focused once. Type in
      the field straight after Add. The text and the focus stay.
- [ ] Empty the list. Connect a browser opens the browser settings.
- [ ] Turn motion off during a flash, then on again. Check OS motion reduction, backgrounding,
      minimization, modal dialogs and recovery. Confirm no late flash after motion was disabled.
- [ ] Test muted startup and opt-in volume, with Windows notification sounds separately on and
      off. Blur the window while it is still visible. Check there are no delayed success sounds.
- [ ] Choose Grid and turn Motion off in Settings → Appearance, then press Escape. Reopen the window. Verify Grid, no motion
      and muted startup. Check that the existing Settings
      language, theme and queue survive the session change.

## A1: local server and pairing

The Settings pairing panel has no automated test; rows 1 to 9 and 17 to 19 cover it.

Until the extension exists (A2), a pairing request can be sent from PowerShell.
Replace `<port>` and `<code>` with the two halves of the pairing string, and the
32 letters with any 32 letters from `a` to `p`:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:<port>/v1/pair -ContentType 'application/json' -Headers @{ Origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' } -Body '{"code":"<code>","label":"Test"}'
```

| # | Do | Expected |
| --- | --- | --- |
| 1 | Start a program that holds `127.0.0.1:38917` (for example `python -m http.server 38917 --bind 127.0.0.1`), then start Fetchly. | A banner "port 38917 is in use; change it in Settings", with an **Open settings** button. The button opens Settings scrolled to **Browser**, which says the port is in use, and **Pair a browser** is disabled. No other port is used. |
| 2 | With the port still held, set another free port in Settings and save. | The banner goes away. Settings → Browser says it listens on the new port and **Pair a browser** is enabled. |
| 3 | In Settings, type a port without saving. | **Pair a browser** is disabled with "Save the new port first, then pair." until Save. |
| 4 | Press **Pair a browser**. | A `<port>-<code>` string with a 5-minute countdown and **Cancel**. The port is the one Fetchly listens on. |
| 5 | Press **Cancel**. Send the pairing request with that code. | The string disappears. The request answers `403` with `pairing_closed`. |
| 6 | Press **Pair a browser** and wait more than 5 minutes 10 seconds. Send the pairing request. | The panel shows "This code has expired". The request answers `403` with `pairing_closed`. |
| 7 | Press **Pair a browser** and send the pairing request with the code. | `200` with a token. The string disappears within about a second, and "Test" appears in the list with the date and time. |
| 8 | Pair four times (rows 4 and 7). Press **Pair a browser** again. | "Four browsers are already paired. Unpair one first." |
| 9 | Press **Unpair** on one entry. | It leaves the list at once; its token gets `403` or `401` on `/v1/status`. |
| 10 | With browsers paired, change the port and save; answer **Cancel** in the dialog. | "Settings were not saved: the port was not changed". The list is unchanged. |
| 11 | Change the port again and confirm the dialog. | The list is empty; Fetchly listens on the new port; the old pairing string is dead. |
| 12 | Change the port with no browser paired. | No dialog; the port changes. |
| 13 | Make `%APPDATA%\fetchly\pairing.json` read-only (Properties → Read-only), then pair or unpair. | The change works at once and Settings shows "Pairing changes are not saved to disk yet". Clear Read-only: within 30 s the line goes away. |
| 14 | Press **Pair a browser**, then put the PC to sleep and wake it. | The code is gone: the string disappears and the pairing request answers `403 pairing_closed`. |
| 15 | Replace `pairing.json` with the text `{ broken`, start Fetchly. | A start-up notice says the list could not be read and was set aside; the file is now `pairing.json.corrupt-<n>`; the list is empty. |
| 16 | After A2: load `extension/dist` unpacked in Chrome and in Edge, and pair both from the same folder. | Both stay paired, each listed with its own label. Unpairing one leaves the other working. |
| 17 | With a browser paired, Settings open and no code shown, make `pairing.json` read-only, then send `POST /v1/unpair` (Origin, `Authorization: Bearer <token>`, body `{}`) from PowerShell. | Within about 2 s the entry leaves the list and "Pairing changes are not saved to disk yet" appears, without touching the panel. |
| 18 | Press **Pair a browser**, then set the Windows clock back one hour, then forward two. | The countdown keeps falling one per second, never shows more than 5:00, and the code stays shown and usable until its real five minutes end. |
| 19 | Make `settings.json` read-only and save a new port (it fails). Type the old port back into the port field without saving, press **Pair a browser** and send the pairing request. Clear Read-only, type the new port again and save. | The dialog asks again; afterwards the list is empty and Fetchly listens on the new port. |

## A2: extension shell

Build the extension with `npm run build:ext`. In Chrome (`chrome://extensions`)
and in Edge (`edge://extensions`), turn on **Developer mode** and press **Load
unpacked** on `extension\dist`. "The popup" is the one that opens from the
Fetchly toolbar icon.

| # | Do | Expected |
| --- | --- | --- |
| 1 | Load the extension in Chrome and in Edge, and open the popup in each. Then set the browser's language to Arabic, restart it and open the popup again. | "Not paired" with the pairing form, in the browser's language. In Arabic the popup is right-to-left, and the example code in the "not a pairing code" message (type `x` and press **Pair**) reads port first: `38917-ABCD2345`. |
| 2 | Press **Pair a browser** in Fetchly. Type the string in lower case, with the letter `O` for a `0` in the code, and press **Pair**. | "Connected" with the Fetchly version. The label (the name field, or Chrome/Edge when it is empty) is listed in Fetchly Settings → Browser. |
| 3 | Unpair, press **Pair a browser**, and type a wrong code once. Then type a wrong code five times, then the right code. | First "Wrong code". After the five wrong codes, the right code gives "No code is open". |
| 4 | With the browser paired, quit Fetchly (tray → **Quit**) and open the popup. | "Fetchly is not running" within 5 s. |
| 5 | With Fetchly closed, run `node -e "require('http').createServer((q,s)=>{console.log(q.method,q.url,'Authorization:',q.headers.authorization?'yes':'no');s.end('x')}).listen(<port>,'127.0.0.1')"` on the paired port (replace `<port>`) and open the popup. The listener logs only the method, the path and whether an `Authorization` header is present, never its value. | "Another program uses this port". The listener log shows the hello (`POST /v1/hello Authorization: no`). The row passes only when the hello shows `Authorization: no` and no line shows `Authorization: yes`. |
| 6 | With Fetchly closed, run a listener on the paired port that answers every request with `307` to a second port, and a second listener on that second port. Open the popup. | "Another program uses this port". The second port receives nothing. |
| 7 | Press **Unpair** in the popup. Then pair again, quit Fetchly, and press **Unpair**. | The first time the entry leaves Settings → Browser. With Fetchly closed the popup says it was removed here, and the entry stays in Fetchly's list. |
| 8 | Copy `extension\dist` to another folder, remove the loaded extension and load the copy. | "Not paired". The old entry stays in Fetchly's list until it is removed in Settings. |
| 9 | Change the port in Fetchly (Settings, confirm the dialog), then open the popup. | "Fetchly is not running" with the hint to pair again. Pairing again with the new string works. |
| 10 | Restart the browser with the unpacked extension kept, and open the popup. | Still "Connected" (this case is not probed automatically). |
| 11 | Open the popup, right-click → **Inspect** → **Application**. | Extension storage (local, session, sync) is empty. The record is under IndexedDB → `fetchly` → `kv` → `pairing`. |
| 12 | After A3 (a content script exists): in a web page's DevTools console, in the content script's context, run `indexedDB.open('fetchly')` and look at the result. | The database there has no `kv` store: the page's origin cannot see the extension's record. |
| 13 | Turn on "clear cookies and site data when you close all windows", restart the browser, and open the popup. | Note whether the pairing survives the restart. |
| 14 | Row 16 of the A1 section: both browsers paired from the same `extension\dist` folder. | As in A1 row 16. |

## A3: hand-off

The extension's video button, the "Download with Fetchly" menu item, the status message (the toast) and the
app's hand-off dialog. Rows 1 to 39 and row 48 need a built extension (`npm run build:ext`, loaded unpacked as in A2) in
Chrome and in Edge, both paired (A1 row 16), and Fetchly running. The first words of each "Do" cell say which
browser to use: "Both" means run it in Chrome and in Edge and note any difference. Rows 40 to 47 test the app's
side (a crashed window, a pasted link racing a hand-off, Settings open) and need one browser to send links. No row gates CI.

Pages for rows 18, 21 (the `<meta>` page), 24 to 27, 33, 35, 38 and 48 are small local HTML (or SVG) files, served over http because
the content script does not run on `file:` pages (the menu item does not appear there either) (for example, in the folder that holds them:
`python -m http.server 8000 --bind 127.0.0.1`). Each page except those of rows 38 and 48 needs a short video of at least 200 × 120 px.
Row 21's header pages need a server that sends the `Content-Security-Policy` header, which `python -m http.server`
cannot do. In the folder that holds a `page.html` with a video, run
`node -e "require('http').createServer((q,s)=>{s.setHeader('Content-Type','text/html');s.setHeader('Content-Security-Policy','style-src http://127.0.0.1:8001');s.end(require('fs').readFileSync('page.html'))}).listen(8001,'127.0.0.1')"`
and open `http://127.0.0.1:8001/`. This one-liner answers every path with `page.html`, so give the `<video>` `width="320" height="180"` (its source cannot be served by this one-liner), or use an absolute https video URL. For the `require-trusted-types-for 'script'` page, change the header's value (write its own quotes as `\x27`). "A slow link" is
one whose read takes several seconds, such as a long playlist. "The toast" is the status message in the page's
top corner (right, or left in Arabic). The English texts are in `extension/src/lib/strings.ts`.

| # | Do | Expected |
| --- | --- | --- |
| 1 | Both. Load a fresh `npm run build:ext` build. Open a YouTube watch page and click the video button. | The button "Download with Fetchly" sits above the video when space allows. Check the [fallback positions](manual-checklist-video-button.md) in smaller windows. The toast says "Fetchly is reading the link…", Fetchly's window comes forward with the add dialog, and the toast ends with "Opened in Fetchly". The extension's page in `chrome://extensions` (or `edge://extensions`) shows no errors. |
| 2 | Both. Right-click a public direct link to a plain file (for example a `.zip`) and choose **Download with Fetchly**. | The add dialog opens for a file. After **Add** the download runs through aria2 with several connections (Resource Monitor → Network → TCP Connections; filter on `aria2c.exe`). |
| 3 | Both. Right-click a link to a file that only downloads when it is opened from its own site (hotlink-protected), and choose **Download with Fetchly**. Add it. Afterwards open `%APPDATA%\fetchly\jobs.json` (your own file; do not paste it anywhere). | The file downloads. The job's `referer` is the address of the page that held the link, with no `?` part and no `#` part. |
| 4 | Both. Open a page whose video is inside an iframe (another site's embed) and click the iframe's button. | The button shows in the frame and the toast in the page. The iframe's button comes back at once when the page shows the toast; it comes back after 5 s only when the page shows nothing. |
| 5 | Both. Paste a link into Fetchly's bar and wait for its add dialog to open. Do not close it. In the browser, send a link (button or menu). | The toast says "Fetchly has another window open. Close it and try again." The dialog from the pasted link is untouched. |
| 6 | Both. Close Fetchly's window with its X (it stays in the tray). Send a link from the browser. | The window comes up with the add dialog; the toast ends with "Opened in Fetchly". |
| 7 | Both. Send a link and leave its dialog open. Send a second link from the browser. | The toast says "Fetchly is showing another link", and Fetchly's window comes forward. The first dialog is unchanged. |
| 8 | Both. Send a slow link, then quit Fetchly from the tray while the toast still says "reading". Watch Task Manager → Details for `yt-dlp.exe`. | Fetchly closes at once. Within a few seconds no `yt-dlp.exe` is left. |
| 9 | Both. Set the browser's language to Arabic and restart it. Open a page with a video and the right-click menu on a link. Send a link. | The menu item reads "تنزيل بـ Fetchly" and the button label is Arabic. The toast is Arabic, laid out right to left, in the top-left corner. |
| 10 | Close Fetchly. Copy `%APPDATA%\fetchly\jobs.json` aside. Start the new build. Close it, then start the previous build on the same file (for example a worktree of the commit before A3: `npm run build`, then `npm start` there). | The new build shows the list unchanged. The previous build loads the file too; its next save drops the `referer`, `userAgent` and `oneShotLogin` keys, so a hotlink-protected job may then fail without its Referer (sending the link again fixes it). |
| 11 | Both. Run A2 row 12. | As A2 row 12 says: the page's origin cannot see the extension's record. |
| 12 | Both. Right-click a link in the page's top frame and choose **Download with Fetchly**. | The link is sent. The job's Referer is the page's address (no query, no fragment). |
| 13 | Both. Right-click a link inside an iframe and choose **Download with Fetchly**. | The link is sent. The job's Referer is the iframe's own address. |
| 14 | Both. Right-click a `<video>` whose source is an `http(s)` address, then one whose source is a `blob:` address. | The first is sent. The second shows "This link cannot be sent to Fetchly" and Fetchly does not move. |
| 15 | Both. Turn the extension off and on, then (separately) restart the browser. Right-click a link. | The menu shows "Download with Fetchly" once, not twice, after each. |
| 16 | Both. Send a slow link, and while the toast says "reading the link", open the extension's popup. | The popup keeps working (it shows Connected) and the toast still finishes. |
| 17 | Both. Send a slow link and leave the tab untouched for 1 minute. | The toast finishes with its result (the worker may have stopped meanwhile). |
| 18 | Both. Open a page that adds its video after it loads, and one that makes a small video larger. | The button appears once the video is at least 200 × 120 px. |
| 19 | Both. Scroll the page and resize the window; then play the video in fullscreen. | The button stays on the video's corner; fullscreen hides it and leaving fullscreen brings it back. |
| 20 | Both. Leave the browser untouched for over 30 s so the extension's worker stops (check that `chrome://extensions`, or `edge://extensions`, shows the service worker as inactive; do not keep its DevTools open), then use the menu item on a link. | The link is sent once, and the menu still shows one item. |
| 21 | Both. Open three pages: one served with a `Content-Security-Policy` header that has `style-src` without `'unsafe-inline'`; one with `require-trusted-types-for 'script'`; one whose CSP comes through a `<meta>` tag. Send a link on each. | On each, the button and the toast show fully styled and the hand-off works. |
| 22 | Both. Open a video page, then turn the extension off and on without reloading the page. Click the old button. Then use the menu on the same page. Then reload the page. | The old button disappears and nothing else happens. The menu works. After the reload the button works again. |
| 23 | Both. Quit Fetchly. On a page with a video inside an iframe, click the iframe's button. | The page's toast says "Fetchly is not running", and the iframe's button is enabled again at once (not after 5 s). The 5 s fallback has no manual trigger; `tests/extension/contentModel.test.ts` covers it. |
| 24 | Both. Use a page that, before anything else runs (an inline script in `<head>`), registers `fetchly-button` and `fetchly-toast` as custom elements whose constructors set `window.built`. Click the button. | The button and the toast appear and work. `window.built` stays undefined: the page's classes are never built for Fetchly's hosts. |
| 25 | Both. Use a page that every 10 ms fires a synthetic `loadedmetadata` event on its video and a synthetic `pagehide` event on `window`. Click the button; leave the page untouched. | The page stays responsive. The toast is not closed by the fake `pagehide` and the read goes on to "Opened in Fetchly". A real navigation to another page stops the toast. |
| 26 | Both. Use a page that adds and removes an element about every 10 ms, beside a video. Scroll. | The button still appears, follows the video and the page stays responsive (the browser's task manager shows no runaway CPU for the tab). The scan rate (at most about twice a second) cannot be checked by eye; the unit tests cover it. |
| 27 | Both. Scroll a tall video so that only a thin strip of it is in view, narrower or shorter than the button plus 8 px. Do it again on a page set to right-to-left (`dir="rtl"` on the video's page). | While the visible part is too small, the button is hidden; it comes back when the video is scrolled back. A video taller than the window still gets its button inside the visible part. In right-to-left the button is at the video's left corner. |
| 28 | Both. Right-click a link whose address has `user:pw@` in it (for example `https://user:pw@example.com/`). If the browser keeps userinfo in the tab address, also click the button on such a page. | "This link cannot be sent to Fetchly". Nothing reaches Fetchly (its window does not move). |
| 29 | Both. Send a slow link. While the toast says "reading", suspend Fetchly's main process (in a dev run, the `electron.exe` whose command line holds this repository's path and no `--type=`; in the portable build, the `Fetchly.exe` with no `--type=`: find it in Task Manager → Details with the Command line column, note its PID, then in Resource Monitor right-click that PID → Suspend Process). More than 3 s later click again in the same tab; then resume Fetchly within about 15 s. If the extension's own 18 s call limit makes this impossible to time, write that down; the pure tests are then the proof. | No "That took too long. Try again." toast. After the resume the toast follows the second click ("Fetchly is showing another link" or "Opened in Fetchly"). If the second click's own call times out while Fetchly is suspended, "Fetchly is not running" is also a legitimate result. |
| 30 | Both. A failure to build the stylesheet cannot be forced by hand. Do row 21 as the nearest check. | On the CSP pages the toast shows and the button comes back at once. If the sheet could not be built, nothing would be shown (never a half-styled button); only the unit tests prove that. |
| 31 | Both. Send a slow link from a tab. About 3.1 s later send a second link from the same tab, while the first is still being read. | The toast follows the second link ("Fetchly is showing another link"). No "That took too long. Try again." toast. The first run keeps polling, so a later "Opened in Fetchly" for the first link is expected. |
| 32 | Both. Suspend Fetchly's main process (as in row 29: in a dev run, the `electron.exe` whose command line holds this repository's path and no `--type=`; in the portable build, the `Fetchly.exe` with no `--type=`) so a hand-off hangs, click the button, wait for the button to come back (5 s), and click again. Resume Fetchly. If the extension's call limit makes this impossible to reproduce, the pure tests are the proof. | The first click's late answer does not re-enable the button early: the second click's button comes back only for its own answer or after its own 5 s. |
| 33 | Both. Use a local page with the style `div { width: 100% !important; height: 100vh !important }` and a video of at least 200 × 120 px. Click the button. | The button and the toast appear at their normal size and place. |
| 34 | Both. Repeat row 31 and, between the two clicks, move the Windows clock forward by about 3 s: turn automatic time off (Settings → Time & language → Date & time), then in an elevated PowerShell run `Set-Date -Adjust 00:00:03` between the clicks and `Set-Date -Adjust -00:00:03` afterwards. Turn automatic time on again. | As row 31: the toast follows the second link and no "That took too long. Try again." |
| 35 | Both. Use a page (for example a single-page app calling `document.replaceChild`) that replaces `document.documentElement` between two sends, and a variant that keeps the replaced root and puts it back later. Send twice. After a click that fails as a dead script (row 22), put the old root back. | The toast and the button still show after the replacement, once each (one button, one toast). The old button and toast do nothing when the old root is restored. After a dead-script click, restoring the old root shows nothing. |
| 36 | Both. Send a link first, so that the toast host exists. In DevTools → Elements, find the Fetchly hosts: `div` elements with a closed shadow root, at the end of `<html>` (the last child may be the button's host, not the toast's). Select the toast's host, then in the Console run `document.body.appendChild($0)`; then select it again and run `frames[0].document.body.appendChild($0)` (a page with a same-origin iframe). Send a link again. | The next toast shows once, in the top document. The moved host is gone. |
| 37 | Both. On a video page, click the button for a slow link. While the toast says "reading", run `const r = document.documentElement; r.remove()` in the Console. When Fetchly's dialog opens, close it, run `document.appendChild(r)`, then click the button again. | The toast and the button show again, once each. |
| 38 | Both. Open an SVG file (`https://…/x.svg`, or `http://127.0.0.1:8000/x.svg` from the local server) that holds a link (an `<a>` element), right-click the link and choose **Download with Fetchly**. Note in each browser: is the toast drawn? Does its **Close** control work from the keyboard (Tab, then Enter)? Look at the page's console. | Fetchly's dialog opens. A toast that is not drawn is not a failure. Inside an SVG document the toast's inner elements are not HTML, so **Close** may not be a real button there (recorded in `TODO.md`). No errors in the console. |
| 39 | Both. Send a link from a page, navigate the tab to another page, then send another link from the new page. | The new page's toast ends with "Opened in Fetchly" (or "Fetchly is showing another link" while the first dialog is still open). No "That took too long. Try again." toast. A second hand-off in the same tab within 3 s is dropped without a message. |
| 40 | App side, one browser. End Fetchly's renderer process while its window is visible (Task Manager → Details → right-click a column header → Select columns → Command line; end the renderer process, in a dev run the `electron.exe` whose command line holds this repository's path and `--type=renderer`, in the portable build the `Fetchly.exe` with `--type=renderer`). Send a link from the extension. | The window reloads, the add dialog appears within 10 s, and the extension's toast ends with "Opened in Fetchly". |
| 41 | App side, one browser. As row 40, with the window hidden in the tray first. | The window comes back with the dialog. |
| 42 | App side, one browser. Send a link and let its dialog open. End the renderer process. Then send a second link. | The first hand-off ends (the page already had "Opened in Fetchly"). The second link brings the window back to a working renderer and shows its dialog. |
| 43 | App side, one browser. Send a slow link. End the renderer process while the toast still says "reading". | The read goes on. When it is ready the window reloads and shows the dialog. There is no second window and no "Fetchly did not answer" toast. |
| 44 | App side, one browser. After any of rows 40 to 43. | There is one Fetchly window, and **Quit** in the tray still ends the app. |
| 45 | App side, one browser. Paste a slow link A into Fetchly's bar. While it is reading, send a link from the extension so that a hand-off dialog opens, then close that dialog. Wait for A's read to finish. | No dialog opens for A, and A's text stays in the bar. |
| 46 | App side, one browser. Paste a slow link A into the bar. Send a link from the extension so a hand-off dialog opens, then close it. Open Settings and change the display language. Paste a second link B into the new bar. | When A finishes, no dialog opens for A and B's text stays in the bar. When B finishes, B's dialog opens. |
| 47 | App side, one browser. Open **Settings** and leave it open. Send a link from the extension. | The hand-off's add dialog opens above Settings (A3-Q11, provisional), and the toast ends with "Opened in Fetchly". |
| 48 | Both. On a local page holding `<a href="https://www.youtube.com/watch?v=abc">`, right-click the link and choose **Download with Fetchly**. The link is a YouTube watch address with a cut-short video id, for which yt-dlp is expected to report an error that none of Fetchly's reasons covers (it is likely to name the id `abc` and the link). Then paste the same link into Fetchly's own bar. | The toast ends with "Fetchly could not read this link" and, under it, one fixed Fetchly text (expected: "could not read the video information"). It never shows yt-dlp's own error line, and no video id or part of the link's address. Fetchly's bar shows yt-dlp's own line, which may name `abc` or the link, not the fixed text. If the toast shows a different fixed Fetchly text (such as "removed"), that also passes; the bar then shows the same reason (in Arabic, its Arabic text). If both show "could not read the video information", that also passes. |

## A4

Run these checks with Fetchly running and the unpacked extension paired, as in A3.
Record the browser and the observed result. The R numbers are explained in `TODO.md`.
For M2's no-video case, use a visible video element with no downloadable source so the button is available.

| Row | Check | Expected |
|---|---|---|
| M1 | Button on a non-yt-dlp HLS site; on a DASH site; on a page with a plain `<video src>`. | The dialog opens with that video each time. |
| M2 | A page with no video. A private video on a yt-dlp site. | `no_video` toast. The "private" text. |
| M3 | A single-page site: play video 1, move to video 2, click before and after it starts. | Before: `no_video`, or video 1 if its player is still loading (R1; note which). After: video 2; note if video 1 is offered instead. |
| M4 | A DRM site. | `protected` toast. |
| M5 | A site that prerenders its next page (speculation rules): open it, click before and after its player starts. | Before: `no_video`. After: that page's video. Never the previous page's top-frame video; note any other result (R2). |
| M6 | Back and forward on a page with a top-frame player, and on one with an iframe player (Chrome and Edge). | Top-frame player: `no_video` until the player loads again in Chrome, the video in Edge once it plays. iframe player: note whether the video is offered or `no_video` until a reload (R5). Never a video from the departed top-frame document. Record any video offered from a departed subframe as R2. |
| M7 | A player that fetches from a dedicated Worker; one that fetches through its service worker. | Worker: the video is offered (if not, note it: 9.2). Service worker: `no_video`. |
| M8 | A video in an iframe: click in the frame and in the top page. | The frame's video both times. |
| M9 | An iframe player, switch episode, click. | The new episode. |
| M10 | Leave a paused video for 2 minutes, then click; and for 40 minutes, then click. | 2 minutes: the video. 40 minutes: `no_video` for a film whose manifest was fetched once, until a reload; a live stream is still offered. |
| M11 | Native HLS (`<video src=….m3u8>`), with `.ts` and with fMP4 segments, played for 10 minutes. | One manifest entry is sent; the browser stays smooth. |
| M12 | A feed page with several videos; a page with a preroll ad. | No fixed result: by rule the first video requested in that document, or the ad's manifest. Note which is offered (R9, A4-Q21). |
| M13 | Restart the browser with "continue where you left off", reopen the tab, click before playing; discard a tab and return to it. | `no_video` or the page's own reason; never a video of the previous session (if one is offered, note it: R8). A discarded tab behaves as a freshly loaded page. |
| M14 | Disable and enable the extension, reload the page, click. | As a freshly loaded page. |

## A5

Use a paired browser and run one download at a time. Choose **Download with Fetchly** from the
right-click menu for each link. Use a test account and fixtures you control for the redirect and
process checks. Record the browser, tool version and observations. Record cookie presence only.

| Row | Check | Expected |
|---|---|---|
| M1 | Sign in to a file link that returns HTTP 403 to a signed-out browser. Send the link, press Add and watch the transfer in Resource Monitor. | The file offered has the expected name and contents. yt-dlp downloads it on one connection. |
| M2 | Repeat with a file link that redirects a signed-out browser to an HTML login page. | The dialog offers the file. The saved contents match the intended file. |
| M3 | Send a gated file that redirects to a CDN. Check cookie presence on the Range probe at the origin and at the CDN. Repeat with a domain cookie whose scope includes both hosts and paths. | The file downloads. The origin receives the matching cookie. An unrelated CDN receives none. A CDN within the domain cookie's scope can receive it. |
| M4 | Pause a large signed-in file while it is downloading. Check Task Manager after Fetchly shows it as paused. | The job's yt-dlp process and any children have exited. The partial file remains available for resume. |
| M5 | Check the directory listing of `%APPDATA%\fetchly\tmp` after the children close on success, failure, pause and cancel. Include a video with a separate height probe. | The folder is empty after each run. |
| M6 | While signed in with an account that can watch a private video, right-click its watch link and add it. | The dialog offers that video and it downloads. |
| M7 | Send a link that requires a partitioned cookie as its only sign-in. Compare with access through the signed-in embedded player. | The player has access. The hand-off omits the partitioned cookie and cannot download the gated content. Record the displayed result. |
| M8 | On a test host, send a gated file whose signed-in response redirects to a subdomain. Use a host-only cookie and check its presence separately on the Range probe and yt-dlp requests. | The Range probe omits the host-only cookie at the subdomain. Record whether yt-dlp sends it there (R1). |
| M9 | Send a sign-in-gated live stream and inspect the running process tree locally. If yt-dlp invokes ffmpeg, check its command line for a cookie argument. | Record whether ffmpeg ran and whether the argument was present (R2). Keep the command line and its values out of the results. |

## D: housekeeping

Errors now carry a code, so the Arabic window shows them in Arabic. Rows 1, 2 and 4
need the window in Arabic (Settings → Language → العربية, then Save).

| # | Do | Expected |
| --- | --- | --- |
| 1 | Paste `ftp://x` into the field and press **إضافة**. | The error under the field is Arabic: "لا يستطيع Fetchly فتح هذا الرابط. الصق رابطًا واحدًا كاملًا يبدأ بـ http أو https." No site is contacted. |
| 2 | In Settings, set the port to `80` and press **حفظ**. | The dialog's error line is Arabic: "المنفذ يجب أن يكون عددًا صحيحًا من 1024 إلى 65535". Nothing is saved. |
| 3 | On a PC where the download tools are not installed yet, put `"language": "ar"` in `%APPDATA%\fetchly\settings.json`, start Fetchly, disconnect the network and press **تثبيت**. | The install error stays English (for example "could not download …") and reads left to right inside the Arabic screen. |
| 4 | Run `netsh interface ipv4 show excludedportrange protocol=tcp`. Pick a listed range that is **not** marked `*` and holds a port of 1024 or more, and save one of its ports in Settings. Ranges marked `*` are administered exclusions; in the Windows run on 2026-11-23, port 50000 in such a range (50000-50059) allowed a loopback bind, while 50100 in an unmarked range returned EACCES. | The banner is Arabic: "لا يمكن استخدام المنفذ … على هذا الكمبيوتر؛ اختر منفذًا آخر من الإعدادات", with the port in Western digits. If no unmarked range holds such a port, mark this row spec-only (`tests/server/port.test.ts`, `tests/renderer/bannersServer.test.ts`). |
| 5 | (spec-only) | The notice "Settings were saved, but the running downloads did not take them" (`tests/ipcPairing.test.ts`, `tests/renderer/errors.test.ts`) and the Best-quality download that falls back when the height check passes 64 MB (`tests/engines/media.test.ts`) cannot be forced by hand. |
