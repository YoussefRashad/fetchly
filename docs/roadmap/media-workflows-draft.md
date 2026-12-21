# Fetchly Library and media workflows

Design draft for review · 2026-12-21 · No release commitment

[Open the English prototype](prototypes/library.html) in a local browser after installing the repository dependencies. The prototype uses sample files, a simulated queue and an inert page. Nothing in it downloads, contacts a site, reads local videos or writes exports. Its segmented progress illustration is simulated. Display real segment progress only if the engine supplies it.

## What exists and what to build next

| Priority | Current evidence | Proposed next step |
| --- | --- | --- |
| 1. Add links | Smart Paste reviews each item. The queue already runs up to three transfers by default, configurable from one to eight. Direct files can use multiple connections. | Confirm a group of ordinary files once. Keep exceptions available for individual review. |
| 2. Clip from link | A local experiment retrieved minutes 10 through 18 from a seekable HTTP video. | Offer a time range before downloading a supported video. Show the cost of a full download when partial retrieval cannot be assured. |
| 3. Make a smaller copy | FFmpeg produced playable 720p and 480p copies of a generated 1080p video. | Offer a separate MP4 export from completed videos, sharing local export safeguards with [local clipping](video-clipping-draft.md). |
| 4. Find media | The offline sample finds images and videos, filters them and hands selected URLs to review. | Support one public HTML page at a time after a dedicated network safety review. |

Keep Pulse and Atlas available. Test the Library grouping, search and total speed against the same queue before deciding where they belong. Avoid a second queue or independent pause state. The prototype starts in All downloads. Try Add links, Clip from link, Convert video and Find media.

## 1. Add selected files

- Keep the Smart Paste input limits of 50 nonempty lines and 64 KiB. Reject oversized input without silently truncating it. Show invalid, repeated, existing, unchecked and skipped rows separately. Never discard a link's query parameters during deduplication.
- Check at most three candidates at once. Preserve source order across out-of-order replies. Display the resolved names, destinations, count and known size before confirmation. Indicate unknown sizes separately.
- Only prechecked direct public files with resolved destinations qualify for one confirmation. Leave playlists, media choices, logins, existing jobs, conflicts and per-file folder prompts in individual review. Resolve Smart Folders and confirm current folder access in main immediately before enqueueing.
- Use existing validated Add calls and queue scheduling. Disable repeat submission. Retain confirmed job IDs, show per-row failures and reconcile ambiguous responses with the queue before any explicit retry. Never replay a whole group after partial success. Closing the review cancels pending checks, leaving accepted jobs intact.
- Enforce the configured concurrency, bandwidth, pause and schedule rules. File slots and connections per file are different controls. Preserve the current eight-way ceiling for eligible direct files. The working-tree change in `src/main/engines/file.ts` sets both per-job limits to one when the probe did not establish range support. See [aria2](../integrations/aria2.md).
- Likely touchpoints include `src/renderer/src/usePasteBatch.tsx`, `src/renderer/src/model/pasteBatch.ts`, `src/main/probe.ts`, `src/main/ipc.ts` and queue integration tests. Reuse existing queue behavior wherever possible.

**Acceptance** — Paste four eligible files, one duplicate, one playlist and one bad link. One confirmation adds four jobs, three run and one waits. A scheduled window can hold all four. Repeated clicks, late probes, changed folder access and an interrupted reply must never duplicate an accepted job. Verify range and non-range origins with identical final bytes.

## 2. Clip from a link

- Start from the video quality picker. Require one supported unprotected video with a known finite duration. Support time entry and keyboard controls alongside the visual range. Show duration and expected output name before confirmation.
- Use safe integer milliseconds in main. Require `0 <= startMs < endMs <= durationMs` with an exclusive end. The example `600000..1080000` must produce 480 seconds. The [local editor draft](video-clipping-draft.md) separately proposes a five-minute export cap. Do not apply that cap to link clips.
- Start with verified seekable public MP4 sources. Reject live streams, protected content, playlists and unsupported authenticated sources. A range response alone cannot guarantee limited traffic. Stop on unexpected full-body responses or unsupported seeking. If transfer behavior cannot be bounded, require explicit consent for the ordinary full-download path before starting it.
- Main owns source validation, time formatting, process arguments, cancellation and final file validation. Use one argv element per argument and the existing URL terminator. Verify both boundaries, duration, decodability and expected audio. Include keyframe offsets, a selection ending at the source duration and non-integer frame rates in fixtures.
- Proposed integration points include the Add flow, `src/main/ytdlp/args.ts`, the video engine, shared types and job validation. Before queued clips ship, define persisted range metadata and restart semantics. A lost range must never resume as a full video.

**Acceptance** — Confirm 10:00–18:00 against a 20-minute fixture. Compare the first, middle and last frames to the original within one frame. Reject empty, reversed, excessive and unknown-duration selections. Simulate seek failure, cancellation and restart. No unconfirmed full retrieval or incomplete final file may result.

## 3. Make a smaller copy

- From a completed local video in Pulse or Atlas, choose 720p, 480p or 360p. Preserve aspect ratio and orientation, use even dimensions, avoid upscaling and explain when a smaller output is not guaranteed. Use MP4 with H.264 and optional AAC. Defer target file sizes, subtitles, HDR conversion, automatic uploads and replacement of originals.
- Reuse the proposed local clipping service for file identity checks, local-only input restrictions, process supervision and verified promotion. Accept a completed job ID and a preset from the renderer. Resolve the file in main and reject unsafe replacements, links and unavailable sources.
- Allow a single local export at a time. Use a unique scratch output, enforce disk and time budgets, verify decode and duration, then publish without overwriting any file. Cancel or failure removes only owned temporary data. Keep the source and its history entry intact. Show the separate result with Open folder.
- Proposed touchpoints include the shared file actions, a main-process export service, validated IPC, preload types and bilingual progress/error messages.

**Acceptance** — Test landscape, rotated portrait, odd dimensions, silent video, Arabic names, absent encoders, disk exhaustion, target collisions and cancellation. Verify unchanged source hashes and a playable output with expected streams.

## 4. Find media on one page

- A pasted page URL opens an explicit Find media action. Explain that the first version looks for public media in the supplied HTML. Show the source host, file type and available dimensions. Filter images and videos, retain selections across filters and hand off to Smart Paste. Never enqueue an entire page automatically.
- Fetch in a dedicated main-process service with bounded bytes, decompression, redirects, time and result count. Validate public HTTP(S) destinations at each redirect and connection, including DNS resolution and the actual peer. Reject embedded credentials, private, loopback, link-local and reserved addresses. Send no account data, cookies or authorization headers.
- Parse inert HTML with no scripts or subresource loading. Resolve relative image, video and source URLs against the verified page URL. Deduplicate safely while preserving distinct queries. Revalidate every candidate before any preview or download. Start with type placeholders to avoid unsolicited thumbnail traffic.
- Exclude crawling, nested frames, dynamic browser sessions, hidden stream discovery, blob URLs, protected media and extension permission changes. A future user-initiated current-tab action needs separate review. No arbitrary page HTML in the renderer, no full URLs in logs and no persisted scan history.
- Proposed touchpoints include a new page reader and parser in main, bounded IPC results, renderer selection controls and the Smart Paste handoff.

**Acceptance** — An offline page containing eight candidates yields four images and two videos after excluding a repeated URL and a data URI. Filter images, add one to the two selected videos and review exactly three links. Test blocked redirects, changed DNS, oversized responses, cancellation, unsupported pages and zero results. A failed scan must leave the original input available.

## Release and rollback

Review each slice separately before freezing a plan. All production controls need English and Arabic, keyboard navigation, readable RTL filenames, reduced motion and screen-reader announcements. The English prototype does not establish production accessibility.

The current connection override requires no migration. Batch selection and page results are session-only. Local exports are separate files. Disable new entry points independently if needed. Any persisted clip format requires versioned fixtures for older jobs, strict validation, atomic writes and an approved rollback plan before implementation. Back up prior state, block incompatible downgrades while range jobs remain and preserve unrelated partial files. Do not restore a stale queue over newer downloads.

## Verification record

- Four generated 32 MiB files passed through separate Add requests in a hidden Electron test build using the Fetchly queue and real aria2. The loopback server observed three active files at peak. Before the change the four peak connection counts were 8, 8, 8, 8. Afterwards they were 8, 8, 8, 1. All four SHA-256 comparisons passed. Wall time was 18.484 s before and 18.491 s after. The result shows fewer redundant requests on the non-range source. It provides no evidence for a throughput gain.
- Outside Fetchly, yt-dlp and FFmpeg produced a 480-second clip from a synthetic 20-minute 6 fps MP4. The server read 15,925,248 of 36,335,641 bytes for two range requests. Decoded frames 0, 1440 and 2879 were each closer to their intended source frame than to either adjacent frame. No frame remained at 480 seconds. This tests one controlled source only.
- Separate FFmpeg checks decoded both audio and video in six-second 1280×720 and 854×480 copies. The original 1920×1080 file retained its SHA-256. Real-world output sizes vary with content.
- The opt-in Chrome check runs offline at 1120×760, 720×480 and 390×844. It covers queue filters, pause, local and remote selection limits, conversion choice, media filtering, review handoff, duplicates, size limits and horizontal overflow.

Run focused checks from the repository root.

```powershell
npx vitest run tests/engines/file.test.ts tests/probe.test.ts tests/jobs/queue.test.ts
npm run typecheck
npm run lint
npm run build
npm run build:ext
```

Run each of the following separately under the [exclusive suite lock](../../AGENTS.md#commands). The first requires installed Chrome. Real Electron or network tests require prior approval and the same lock.

```powershell
node e2e/ui/library-preview.mjs
npx vitest run --maxWorkers=2
```
