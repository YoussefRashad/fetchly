# Download insights

Use a scratch profile and approved sample files. Repeat in English and Arabic,
light and dark themes, with both a large window and a 720 × 480 window.

## Speed history

- [ ] With an empty queue, open Download insights from the rail. The current
      speed and peak read 0 B/s and the empty chart suggests starting a download.
- [ ] Start simultaneous transfers with the panel closed. Reopen it and compare
      the live figure with the queue's combined speed. Check that the recent
      history is already present. Each bar represents the highest observed
      combined speed in one second. The newest bar is at the "Now" end.
- [ ] Pause all transfers. Live speed falls to zero immediately. The peak stays
      visible until its second leaves the 60-second window. After a minute of
      inactivity, the chart is empty. Check the same behavior after sleeping
      the device for over a minute and waking it with the queue paused.
- [ ] Clear speed history while paused. Check that the chart empties, the peak
      drops to zero and the totals stay unchanged. Resume a transfer and confirm
      fresh bars appear. Clearing while active lets sampling resume immediately.
- [ ] Quit and reopen with the queue paused. No previous speed history returns.
      The renderer keeps only numeric aggregate speeds and timing in memory.
      No history entries contain URLs, titles, file paths or job identifiers.

## Queue figures

- [ ] Change queue filters and views. Transferred bytes use the current progress
      counters across the whole queue, including paused and failed partial
      transfers. Playlist entries count once and skipped entries contribute
      nothing. Removing a row removes its contribution. A retry or a media
      stream change can reduce this total. It does not meter lifetime traffic.
- [ ] In the offline fixture, use an unsafe progress counter such as
      `Number.MAX_SAFE_INTEGER + 1`. With no readable counters, transferred bytes
      should be unknown. Add a readable counter and check its subtotal and the
      partial-total warning with the excluded count. A valid zero counts as a
      reading. Empty and skipped-only queues show 0 B without a warning.
- [ ] Sum individually safe counters beyond `Number.MAX_SAFE_INTEGER`. The
      affected total should be unknown. Test transfer and storage independently.
- [ ] Check a finished direct file and a multi-stream video. The storage estimate
      uses the recorded file total and the measured final media size respectively.
      It omits unfinished files, sidecars, temporary data and unknown sizes.
      Unknown completed sizes are counted separately. When all completed sizes
      are unknown, the estimate reads as unknown. An empty queue shows 0 B.
- [ ] Move a finished sample outside Fetchly. The estimate remains based on the
      queue record. Opening insights performs no disk scan or network request.

## Accessibility

- [ ] Open from the keyboard. Verify heading focus, Tab and Shift+Tab containment,
      body scrolling and Escape or Close returning focus to the rail launcher.
- [ ] Confirm a screen reader can read the current and peak speeds, the chart's
      ten-second trend summary, the totals and exclusions. Check RTL alignment,
      Western digits and left-to-right speed units. Test Windows contrast themes.
- [ ] In a short window, the heading and close button stay available while the
      body scrolls. Check large byte values for clipping or horizontal overflow.

The focused model suite is `npx vitest run tests/renderer/insights.test.ts`.
The offline renderer case is `node e2e/ui/pulse-atlas.mjs --case insights`
after rebuilding the app. Follow the repository's shared suite lock rules.
