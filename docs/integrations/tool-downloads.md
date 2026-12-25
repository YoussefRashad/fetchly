# Tool downloads (GitHub releases)

Setup and component updates use `src/main/binaries.ts`. Settings offers one Update action that also checks for a newer Portable.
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
- Each attempt creates a private `install-*` directory in `%APPDATA%\fetchly\bin`. Downloads and extracted
  files use exclusive creation. Before a rename or cleanup, Fetchly checks the directory and the files
  against the nonzero volume and file IDs captured at creation. Cleanup leaves unknown entries alone,
  removes only empty staging directories and preserves the original error. A later attempt gets a fresh path.
- Existing `<name>.download` and `<name>.exe.new` files in the root of `bin` remain untouched.
  Add and engine start reserve the tool directory and its descendants, including aliases.
  Checks run by path, so a concurrent replacement after the last check remains possible.
- Probing an update uses a hard link to the verified candidate. The profile volume must support hard links (for example, NTFS).
- After comparing the received stream with the expected digest, the installer hashes the staged download again before use. This detects changed bytes during a checksum request. The profile is still a local trust boundary.
- Normal quit aborts ongoing network requests and pipelines and waits for the attempt to clean up within the existing five-second shutdown budget. A forced exit can leave an incomplete private directory. A later install does not reuse it.
- Installs run one at a time through a promise chain that never rejects.
- Opening Settings no longer starts version reads. Update checks versions internally with a 10 s deadline per tool.

Setup accepts a zero-argument command from the current main frame only. It distinguishes verification, insufficient space, write access, engine startup and other failures. Only fixed error codes cross IPC. The interface offers recovery without showing raw installer messages, paths or version output.

## Timeouts and retries

Checksum files have a 30 second deadline. Assets have 15 minutes, including the response body.
The video check compares the installed version with the latest release redirect using a 10 second request deadline.
A user must start a retry.

## Settings and manual updates

The Update button starts one check and applies available updates. Opening Settings alone
never downloads anything. The main process checks the stable Fetchly release, yt-dlp
release tag, pinned aria2 version and rolling FFmpeg archive independently. It offers
missing tools for installation. For dated FFmpeg builds a HEAD request compares the
archive's Last-Modified UTC day with the installed build date. Same-day rebuilds can
be missed and a republished archive can trigger an unnecessary transfer. Unknown or
unreadable metadata produces an incomplete check and no replacement for that item.

Only the main process selects tools. Each check replaces the pending selection, and one
maintenance request consumes it. Downloads must be idle before maintenance and before
each replacement. Candidates still require checksum verification and a strictly newer
version for an existing file. A successful replacement survives a subsequent failure.
The native folder picker follows for a newer Portable. Cancelling it leaves already
applied updates in place. Closing and reopening Settings retains progress and results
for the current session. Retrying is an explicit new check.

A candidate found by the metadata check can turn out to be the installed build. Count only files actually promoted. With no replacements, a complete check reports current and an incomplete check reports unknown. Neither announces a successful update.

## Windows Portable release contract

`src/main/portableUpdates.ts` reads the latest stable release of `YoussefRashad/fetchly` on GitHub.
Stable builds use numeric `X.Y.Z` and a matching `vX.Y.Z` or `X.Y.Z` tag. A locally installed `X.Y.Z-beta.N` can upgrade to the matching stable core or a higher version. A newer stable release must contain one uploaded
`Fetchly-X.Y.Z-portable-x64.exe` with a matching release URL, SHA-256 digest and size up to 512 MiB.

Beta 1 and Beta 2 users must check GitHub Releases manually for previews. Starting with Beta 3, an installed beta can announce a newer public beta and link to the releases page when no eligible stable release is available. Stable installations never announce previews. Fetchly never downloads or saves a pre-release.

After a 404 from `/latest`, Fetchly checks up to ten public releases. An empty list or one containing only pre-releases confirms that no stable release is available. A beta ahead of the latest stable build also checks this list. The result is unknown if the list exceeds ten entries, contains malformed metadata, shows any stable release after a 404 or shows a stable release newer than the one reported by `/latest`. Only a verified release from `/latest` can enable a save.

After native folder selection, the download has three minutes to complete. Fetchly checks size and digest,
marks the file as downloaded from the Internet and creates the final name via a hard link without overwriting.
Use NTFS. A failure to mark or link the file stops the save. Fetchly never starts the new executable.
The digest comes from the same release channel and provides no independent publisher signature.
Tests in `tests/portableUpdates.test.ts` and `tests/updateActions.test.ts` use synthetic releases.

## Changing a pinned version

Bumping aria2 means changing the release URL and `ARIA2_ZIP_SHA256` together, from a checksum you computed on the
official asset. Never disable the check to make an install pass.
