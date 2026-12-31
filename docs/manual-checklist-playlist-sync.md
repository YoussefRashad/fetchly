# Playlist Sync

This local preview supports an explicit check of a YouTube playlist. Use a public HTTPS
playlist page on youtube.com, www.youtube.com or m.youtube.com with a single standard
34-character playlist ID beginning with PL. Personal feeds, mixes, watch-page links,
other sites, browser offers and Smart Paste batches have no save control. Fetchly does
not check subscriptions at startup or run a timer.

## Save and review

1. Paste one eligible link into the queue's link field. Choose **Save playlist** in the
   Add sheet. Close the sheet without downloading anything. Saving uses all recognizable,
   currently available video IDs as the starting point, regardless of the download checkboxes.
2. Restart Fetchly. Open **Tools** next to the link field, choose **Saved playlists**, select the list and
   choose **Check for new videos**. The picker can use a retained queue group's name.
   A list with no matching group appears by ID.
3. Review new videos, choose quality, subtitles and folder, then choose **Download**.
   A check alone never queues work. Closing the sheet leaves those videos eligible.
   Pasting the URL normally still offers the entire playlist.
4. To stop tracking a list, choose **Forget playlist** and confirm. The queue, existing
   downloads and files are unchanged.

## Scope and data

The renderer stores a versioned list of playlist IDs and video IDs in this profile's
local storage under `fetchly.playlists.v1`. These IDs can identify what you follow. Only save
lists you are comfortable keeping on this device. This history contains no links, query
parameters, names, filenames, login information, cookies or timestamps. Normal queue
records retain their existing format. A sync download uses canonical YouTube playlist
and video URLs.

A list can contain up to 2000 known IDs. Up to 16 lists can be saved. At the limit, the
app reports the condition without evicting any history. Remove a saved list to free a slot.
A full video history can be forgotten. A subsequent save requires an eligible current
playlist within the limit.

The baseline and successful sync additions determine what is known. Checks also exclude
non-skipped jobs already in the queue, including paused, failed and completed jobs. A
video that appears only in another queue job can become eligible if that job is removed.
Unavailable or unrecognized entries are ignored. A newly available video can appear on
a later check. Fetchly does not infer publication dates or detect a video re-uploaded
under a different ID. Renaming the playlist can change the suggested child folder.

## Verification

Run the focused tests with `npx vitest run tests/renderer/playlistSync.test.ts tests/renderer/strings.test.ts`.
After `npm run build`, run `node e2e/ui/pulse-atlas.mjs --case playlist-sync`.
The offline browser case supplies synthetic probes, queue updates and Add results in
English and Arabic. It does not verify YouTube availability or real downloads.

For manual verification use only a public playlist you control and content you can
download. Keep real-app checks separate and follow the shared suite lock in AGENTS.md.

- Save a list, close and restart. Confirm no checks or downloads start automatically.
- Rename a video, reorder two entries, remove one and add two. Check for new videos.
  Only the two additions should appear, once each, with their current playlist numbers.
- Leave one unchecked, add the other and check again. Only the unchecked addition
  should remain. Reintroducing a previously saved video should not create another row.
- Change the queue while the review is open. Any video already in the queue must
  disappear from the selection. With no new entries the Download button is disabled.
- Start a check while a separate URL draft exists. Cancel with Escape. Confirm a late
  result cannot open a dialog. Repeat with a failed probe and then retry manually.
  Check the draft is unchanged.
- Simulate a lost Add reply. Verify the saved check, a single paste and a Smart Paste
  review opened from Tools all block the same playlist, including a different sharing
  parameter or mobile host. Select all, edit or restore rows and check direct files.
  Unrelated links must remain usable. Inspect the queue and explicitly reopen the
  original selection. The inspection itself must never resend an Add.
- Verify a failed history write offers a storage retry without
  resubmitting the Add. In a disposable profile, verify unreadable history requires
  confirmation before clearing it.
- Use the keyboard with both languages, light and dark themes and a 720 × 480 window.
  Check that the picker, confirmation, folder review and closing focus remain usable.
