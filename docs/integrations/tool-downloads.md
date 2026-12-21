# Tool downloads (GitHub releases)

Setup and manual component updates use `src/main/binaries.ts`. The Settings drawer also offers a separate Portable check.
Specs: `tests/binaries.test.ts`, using `tests/zip.ts` for test archives.

## Sources

Release assets on github.com only:

| Tool | Release | Checksum |
|---|---|---|
| yt-dlp | `yt-dlp/yt-dlp`, latest | the published `SHA2-256SUMS` |
| ffmpeg | `yt-dlp/FFmpeg-Builds`, latest | the published `checksums.sha256` |
| aria2 | `aria2/aria2`, 1.37.0 | none published: pinned `ARIA2_ZIP_SHA256`; an empty value refuses the install |

No credentials are used.

## Verification and install

- SHA-256 is computed while streaming and compared before anything is extracted; a mismatch throws
  `ChecksumMismatch`.
- From a zip, yauzl extracts only the one named file.
- Each attempt stages files in a new `install-*` directory inside `%APPDATA%\fetchly\bin`. Exclusive creation and file identity checks protect existing entries. Probing an update uses a hard link to the verified candidate, so the profile volume must support hard links (for example, NTFS). Cleanup only removes files owned by that attempt. The last step renames the verified binary into place.
- After comparing the received stream with the expected digest, the installer hashes the staged download again before use. This detects changed bytes during a checksum request. The profile is still a local trust boundary.
- Normal quit aborts ongoing network requests and pipelines and waits for the attempt to clean up within the existing five-second shutdown budget. A forced exit can leave an incomplete private directory. A later install does not reuse it.
- Installs run one at a time through a promise chain that never rejects.
- Settings reads tool versions independently, with a 10 s deadline per tool. It displays
  only recognized version labels. A missing binary and an unreadable version have different
  messages. Refresh versions checks the installed files again without running an update.

## Timeouts and retries

Checksum files have a 30 second deadline. Assets have 15 minutes, including the response body.
The video check compares the installed version with the latest release redirect using a 10 second request deadline.
A user must start a retry.

## Settings and manual updates

Check for updates reads release metadata for Fetchly and video support independently.
Closing Settings retains results for this app session. Opening Settings alone never downloads updates.
Update video support checks the staged yt-dlp version before replacing an older working copy.
Both update actions check for idle transfers before installation and immediately before replacements.
Link probes can run during network transfers. Update all components
stages and probes verified tools, and skips older or equal versions. aria2 remains pinned.
Each successful replacement stands if a later tool fails. Check Technical details before retrying.

## Windows Portable release contract

`src/main/portableUpdates.ts` reads the latest stable release of `YoussefRashad/fetchly` on GitHub.
Stable builds use numeric `X.Y.Z` and a matching `vX.Y.Z` or `X.Y.Z` tag. A locally installed `X.Y.Z-beta.N` can upgrade to the matching stable core or a higher version. Remote pre-releases are never offered. A newer release must contain one uploaded
`Fetchly-X.Y.Z-portable-x64.exe` with a matching release URL, SHA-256 digest and size up to 512 MiB.
After a 404 from the latest endpoint, an empty public list or a single public pre-release in the one-item response means no stable release is available. Unexpected or inconsistent metadata stays unverified.

After native folder selection, the download has three minutes to complete. Fetchly checks size and digest,
marks the file as downloaded from the Internet and creates the final name via a hard link without overwriting.
Use NTFS. A failure to mark or link the file stops the save. Fetchly never starts the new executable.
The digest comes from the same release channel and provides no independent publisher signature.
Tests in `tests/portableUpdates.test.ts` and `tests/updateActions.test.ts` use synthetic releases.

## Changing a pinned version

Bumping aria2 means changing the release URL and `ARIA2_ZIP_SHA256` together, from a checksum you computed on the
official asset. Never disable the check to make an install pass.
