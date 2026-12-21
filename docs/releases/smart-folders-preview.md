# Smart Folders preview

This unsigned local Windows build extends the [workspace preview](workspace-preview.md).
The public release and the existing draft release are separate. The extension does not require an update.

## Save one channel to its own folder

1. Open a YouTube video in Fetchly. If the probe supplies its channel ID, choose **Copy channel ID** in Add.
   If copying fails, select the ID shown in the message. Close Add without starting a transfer.
2. In **Settings → Smart folders**, add a rule, choose **YouTube channel** and paste the ID.
   An HTTPS channel page with the exact `/channel/UC…` path works too. A handle or display name can change and is not a rule key.
3. Choose an existing writable folder and move the rule above a general YouTube rule. Save.
4. Review another video from that channel. The first enabled matching rule determines the suggestion.
   Choose another folder to override it for this transfer. **Use suggestion** restores the rule's destination.

Only the standard HTTPS YouTube, www, mobile and youtu.be hosts are considered. A missing channel ID
allows the next eligible rule to match. A playlist uses its owner's ID when available. Its entries stay together.
There is no automatic subscription, extra account access or background download.

## Literal folder names

New destinations can contain dollar and percent signs, including names like `100%`, `$HOME` and `%TEMP%`.
The direct-file engine interprets a dollar immediately followed by an opening brace as a substitution.
Fetchly rejects that sequence in a destination. Generated playlist child names replace it with `_{`.
Existing groups retain their original paths. Re-adding an old playlist can therefore use a different folder.

The final identity check compares the volume and file ID of the accepted folder with the re-resolved destination,
including newly created folders. Other processes can still change a folder after the last check.

## Compatibility

Previous profiles with host and extension rules continue to work. Before using an older build, remove channel
rules in this version and save, or use a separate profile. Older versions can discard the entire rule list if
they encounter a new kind. See [backup and rollback](../persistence.md#rollback).

## Verification

Follow the [destination, channel and scheduler checklist](../manual-checklist-organization.md).
The focused tests cover case-sensitive IDs, owner-only playlist matching, hand-off authority, invalid probes,
rule ordering, path identity, settings round trips, manual override and clipboard failure.
Opening Smart folders from the command palette also updates the Settings sidebar. The current section
tracks scrolling even if the user never clicked a sidebar item.

The extension regression pauses a candidate-store write across a connection replacement. Its old completion
cannot suppress the next eligible observation.

TypeScript, lint on the current checkout excluding nested worktrees, the application build and both
extension builds passed. The final shared-lock runs passed 16,569 Vitest tests across 151 files and
574 offline UI cases. These results apply to the local preview. They do not certify physical accessibility
devices, speaker playback, a real S3 wake, managed folders, signing or production distribution.

### Packaged checks on Windows

- The Portable build passed the extraction, application content, dependency notice and integrity checks.
  A fresh English profile at 100% scale and Arabic profile at 150% scale each restored four completed direct
  transfers after restart. All four files matched the generated originals in literal dollar and percent folders.
- Each profile also ran a real yt-dlp media transfer and a playlist transfer from a local server using controlled
  Add requests. Both output files matched the originals in the expected Arabic folders. An opening aria2
  substitution marker was rejected before directory creation. The offline tool compatibility check passed all 25 probes.
- Settings retained normalized IDs on reload. A case mismatch fell through to the exact-host rule. Changing
  the order changed the winning destination. The sidebar indicated Smart folders, then Appearance and Browser
  when scrolling to the top and bottom.
- A public YouTube metadata probe supplied a channel ID. The Add sheet displayed the expected channel and
  destination and offered the copy action. Cancelling left the queue unchanged. The automated copy tests used
  a simulated clipboard, including an error. The machine clipboard was left alone.
- A real public playlist returned 18 items. The known baseline produced an empty review and a controlled
  omission produced one result. No public videos were downloaded.

## YouTube timing

One Windows test on one network measured the time until the quality preference was available, the
optional title was visible, the Add sheet appeared and the confirmation button was enabled. The clock
started just before submitting the link. The first request was absent from Fetchly's foreground cache.
The repeat used the same window within 60 seconds. No video download was started.

| Check | Preference | Preview title | Add sheet | Confirm enabled |
| --- | ---: | ---: | ---: | ---: |
| First request | 12 ms | 228 ms | 3,446 ms | 3,452 ms |
| Immediate repeat | 16 ms | Skipped | 30 ms | 36 ms |

A second public video already in the foreground cache had confirmation available in 26 and 32 ms.
These samples precede the sidebar highlight fix. They do not measure download throughput, a slow connection,
multiple networks, a worst case or a percentile. A cached result can require another check at transfer time.
