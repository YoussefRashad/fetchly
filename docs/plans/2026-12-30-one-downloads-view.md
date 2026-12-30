# One Downloads view: implementation plan

> Approved by the owner and frozen on 2026-12-30, after two review rounds with two independent lanes each.
> Never edit this plan after commit. Later changes go into a separate amendment.

## In short

Pulse, Atlas and Library become one Downloads screen with a List or Grid layout. One field pastes links, finds downloads and opens tools, and Ctrl+K opens it everywhere. The approved design is the prototype in [these screens](../roadmap/prototypes/one-downloads-view/README.md).

- Every action the app has today stays, including everything in Library. Some move or need one more press. They are listed under "What changes from today".
- Only the app's own window changes. The download engine, the browser extension, the local server and the saved downloads and settings files stay as they are.
- Beta 3 ships first, with Library and the command window as they are now. Nothing from this plan merges into `dev` before Beta 3 is tagged.
- The work is four pull requests. The owner tries a Windows build after the second and before the third merges.

## Owner decisions

The owner approved all four on 2026-12-30.

| Question | Decision | Why |
| --- | --- | --- |
| How many failed downloads show at the top? | Three, then a button such as "Show all 20 failed", which opens the Failed filter and shows the same number. | Twenty failures would push the active downloads off the screen. The prototype showed them all. |
| Do playlists start open or closed? | Closed. A filter or a search shows the matching items under the playlist's name. | A playlist of 200 items would fill the screen. Today they start open. |
| Where does a new download appear? | At the end of the unfinished downloads. The list scrolls to it and marks it once. | The screen then shows the real order of the queue. The prototype put it on top. |
| Should the app remember Grid and Motion? | Yes, on this PC, like the accent colour and the sound pack. | Today both reset at every start. Someone who turns motion off should not have to repeat it. |

### Rules that follow from the design

- **Sections:** Needs attention, Unfinished, Finished. Grid uses the same order without headings, because short sections would leave empty space.
- **A playlist's section:** the first rule that fits decides. Unfinished while anything is waiting, active or paused. Needs attention if an item failed or every item was skipped. Otherwise Finished. The playlist's row always shows how many items failed, open or closed. A single skipped download goes under Needs attention, which matches the Failed filter. The prototype kept a playlist with only failures left under Unfinished.
- **A download that was cut off** stays under Unfinished, and the banner above the list keeps the button that checks it.
- **Date:** "Added today". A finish date would change the saved downloads file.
- **Time left:** stays as it is today, for active downloads only. A queued video has no known size until it starts, so a time for the whole queue would often be wrong. The prototype included the queue.
- **Editing a link while it is being checked** cancels the check. Today the old link's window still opens. A check started from Saved playlists goes on while the user types, as today.

### What changes from today

- At the smallest window, Tools, Dock and Settings are icons with tooltips. An earlier decision kept their labels at 720 px.
- Motion and Sound leave the top bar. Both are in Settings, under Appearance, and typing their name in the field also finds them. Sound still starts off each time.
- A playlist's main button is Show. Its Pause, Resume, Retry and Cancel move into its "…" menu.
- The folder button shows only on finished downloads. The clip and convert buttons in Library move into "…". An earlier decision kept the folder button on every row.
- The list no longer filters while the user types, as Library does. Results open under the field, and "Show all N in the list" filters the list.
- The summary is one line and no longer expands, which reverses an earlier decision. It keeps speed, active, remaining size and time left, and the label says the time is for active downloads. The moving wave stays. The 3D stack that Atlas draws there goes.
- Column headings, the word "Downloading" and the added time on unfinished rows go. Paused bars keep their stripes, as in the Dock. The prototype drew them plain.
- The names Pulse and Atlas become List and Grid. Grid has four columns instead of three on a wide window, and quiet flat patterns replace the 3D file pictures. Both reverse earlier decisions.

## Phases, one pull request each

Four pull requests to `dev`, in this order. Each one leaves the app complete, updates English and Arabic text and the docs it makes wrong, and passes all gates.

### 1. Rules, with no visible change

- New modules with their specs and no caller yet: `model/queueSections.ts` for the sections, `model/omnibox.ts` for what the typed text means, and one search over title, file name and playlist title with the Arabic folding from `commandPalette.ts`. The folding also treats ة as ه and Arabic digits as Western ones, which lets the command window find a little more than today.
- The link rules:
    - The parser returns one exact URL. The label, the block on unconfirmed links, the check and the Add window all use that same value.
    - A text that is one link without spaces is used exactly as typed, only trimmed. A link with spaces runs to its first word with a known file ending, such as `My File.zip`. Without one it ends at the first space, and the words after it are ignored. A link that cannot be cut safely, such as one with a space in its login, is refused with a message.
    - A bare address becomes `https://` plus the text, unless a download has that name. A bare name with a file ending on the app's list, such as `report.pdf`, is a search, so it is not sent to the network.
    - A link inside a sentence counts, without its closing punctuation.
    - A link that holds a user name or password is checked as today. Its label says only "Check the link", with no host. So does the label of a link with spaces or one the app would have to repair.
    - Several links on one line are joined by line breaks and go to Smart Paste. A paste with line breaks goes there unchanged, as today, so invalid lines, line numbers and limits stay.
    - A label shows the host only, from the strict check in `smartPaste.ts`. It does not use `browserSource`, which can show a video ID.
- The nine-download fixture used to measure today's app joins `e2e/ui`, and a case records today's density numbers.
- This plan is frozen in `docs/plans/`, with the prototype's screens in `docs/roadmap/prototypes/`.

### 2. One field

- A new `Omnibox` replaces the link bar and the command window. It keeps the check contract of `UrlBar`: token order, late results, browser offers winning over a pasted link, and blocked or unconfirmed links.
- The field's text and the list's search are two values. Only "Show all N in the list" sets the search, and the list then shows its count and a Clear button. Clearing the search never clears the field. A search typed over a link keeps that link until the user clears or replaces it, and one press brings it back.
- The search ships with its guards in this phase. A toast, a search result, "Check queue" and a confirmed Add clear the search and the filter. The first two also open the parent playlist and focus the item, playlist items included. "Retry all failed" shows only under Failed with no search, because it retries every failed download.
- Tools receive the text only when it is one accepted link. Otherwise their link starts empty.
- Messages stay in a strip under the field until they are resolved: link errors, paste limits, saved-playlist errors, and an unconfirmed Add with Check queue, Retry and Skip. The check preview and its quality choice open in the field's panel.
- The Tools menu and "Review links" arrive here, because the old bar held them. The menu has Add several links, Saved playlists, Find media, Clip from link and Convert video.
- With nothing typed, Ctrl+K shows suggestions, and "Show failed" comes first when something failed. Ctrl+Shift+K does the same, and Ctrl+L focuses the field without opening results. A result only reveals, filters, opens a tool or settings, or switches the layout, Motion or Sound. The rule in `queueCommands.ts` stays: nothing here pauses, retries, deletes or starts a download.
- One handler owns Escape: it stops a check, then closes the results, then clears the text while focus is in the field. Any window or browser offer closes the results, and returning focus does not open them again. During a check, results that would leave the screen are off.
- Library's own Ctrl+K listener and hint go. Until phase 3, Ctrl+K in Library leaves Library and focuses the field.

### 3. One Downloads screen

- `JobList` shows the sections as heading items inside one `ul`, so a row that changes section keeps its key, its focus and its finish flash. Headings are not sticky, because the playlist header already is.
- The limit of three applies only under All with no search, in List and Grid. The button follows the third item, and in Grid it takes a full row. A playlist counts as one row toward the limit. The number on the button is the Failed filter's own count, which counts every item, including those in unfinished playlists. A revealed or focused row always shows, even past the limit.
- Return from the Dock uses the reveal from phase 2, but only when its row is hidden, so the scroll position survives. `queueAnchor` also accepts a closed playlist's header.
- Playlists start closed. A filter or a search shows the matching items under the playlist's name. A playlist's main button is Show, and its Pause, Resume, Retry and Cancel move into its "…" menu. Library's clip and convert actions move into the "…" menu of finished downloads.
- A confirmed Add reveals the new download. Add returns no ID, so the new download or playlist is the one with that link whose ID was not in the snapshot taken before Add. If the next snapshots do not show exactly one, the scroll and the focus stay where they are. After several links are added together, the list goes to the first one and marks them all. A new playlist stays closed and its own row gets the focus.
- `QueueFocusBoundary` changes. When the focused row leaves the list, focus goes to a harmless control, never to Pause, Resume or Retry on another download.
- One button shows Pause all or Resume all, only under All with no search, with Library's send order. "Retry all failed" keeps its rule from phase 2.
- The empty screen shows the paste hint and a "Connect a browser" button, which opens the existing browser settings.
- `Library.tsx`, `LibraryContext`, `libraryJobs` and their styles go. List and Grid replace the three tabs. The code keeps the ids `pulse` and `atlas`, and typing an old name still finds the layout.

### 4. Top bar, density and grid

- Appearance gets the Motion switch first, including the state where Windows turns animation off. Then Motion and Sound leave the top bar. Layout and Motion are remembered in local storage under their own key, because the reader of the studio choices rejects any added field and would reset them. The Motion switch applies and is remembered at once, without Save.
- The summary becomes one line that no longer expands. Column headings, the word "Downloading" and the added time on unfinished rows go. Grid gets four columns on a wide window and flat patterns. At 720 px, Tools, Dock and Settings become icons with tooltips. The Density check applies from this phase.
- Insights moves to the summary line. The update badge stays on Settings.
- A queued row loses its empty "Current stream" lane. Rows with two streams, a merge or connection parts keep theirs.
- Every card shows quality and size when known, and active cards show time left. In both layouts the folder button shows on finished downloads and stays in the "…" menu for the rest.
- Unused styles and strings go, and the README screenshots are replaced.

## Acceptance criteria and tests

| Check | Pass condition |
| --- | --- |
| Density | With no banner or message, List shows at least 5 full rows at 720 × 480 and 7 at 1120 × 740. Grid shows at least 6 and 8 full cards. The prototype's measurements of today's app were 3 and 5 in Pulse, 4 and 6 in Atlas. |
| Nothing lost | Every action in today's Pulse, Atlas, Library, link bar, row menu and command window has a named place and an offline step that uses it. |
| Focus | When a focused download finishes, fails, retries, changes section or leaves the list, Enter never acts on another download. An open row menu closes when its download changes state. |
| Return | After Add, a toast, a search result, the Dock or the Mini Player, the right download is visible and focused, even if a filter, a search, a closed playlist or the limit of three hid it. |
| Link checks | The hand-off, remount and paste cases keep their promises. These change, each with the new promise beside the old one: the `probeRace` cases success, language and edited back (no window, one recorded cancel, the new text kept); the two `handoffRemount.test.ts` cases where typing leaves the old check running; the source checks that read `UrlBar.tsx`; and the cases that open the command window. |
| Failed adds | A rejected link, an unconfirmed Add and an unconfirmed batch line each show their message and buttons at 720 × 480, in both languages, with a search active. |
| Search is safe | A spec runs every result and proves that no job, group or retry call is sent. |
| States | The install screen works as today. On first run the field and "Connect a browser" are reachable. With each banner, and with all banners together, the field and the list are reachable at 720 × 480. |
| Languages and themes | List, Grid, open field, link check, Failed filter, warning and empty screens pass in English and Arabic, light and dark, at both sizes. No control is cut. Only a long failure reason may shorten, and its full text is available by mouse and by keyboard. Long names shorten but keep their ending. |
| Keyboard | Paste, add, pause, retry, search, switch layout and open a tool, without a mouse, in both languages. Ctrl+K, Ctrl+Shift+K and Ctrl+L work with an Arabic layout. Enter does nothing while an input method is composing. The number of results is announced. Text contrast is at least 4.5:1. |
| Load | With 1,000 downloads and 4 updates a second, unchanged rows and playlist headers do not render again. `GroupRow` needs memoizing for this. |

- Each behaviour gets its failing spec first. Specs that name the old layout are replaced one by one, with the new promise beside the old one.
- About 30 offline UI files name the old controls. They change in the phase that breaks them. The checks in `library-live.mjs` move into a registered case, because `--case all` does not run them today. `e2e/real/lib.mjs` and `library-batch.mjs` change in the same pull requests.
- Each pull request goes through two review lanes: one for code and tests, one for UX, Arabic and keyboard.
- The owner gets a Windows build after phase 2, for links and the browser hand-off, and one from phase 3 before it merges, for daily use without Library.
- After phase 4, a Windows build is tested by hand with Narrator, high contrast, 125% and 150% scaling, a real Arabic keyboard and typing with 1,000 downloads. Automated checks do not count as the owner's acceptance.

## Risks and rollback

| Risk | Answer |
| --- | --- |
| The field does three jobs and could break link checks. This is the biggest risk. | Phase 2 ships alone, keeps the check contract and its specs, and the owner tries it on Windows before phase 3 merges. |
| A search wipes a typed link, or hides a download that is already in the queue so it gets added twice. | The field's text and the list's search are separate, and "Check queue" always clears the search. |
| A row loses focus or its menu while it moves between sections. | One list with stable keys, a new focus rule, and a spec for each state change. |
| Daily Library users miss live filtering. | "Show all N" keeps the search on the list until it is cleared. The owner judges this in the phase 3 build. |
| Other work changes the queue at the same time. | Each phase starts from the latest `dev`. The owner chose to start phase 1 on its branch before Beta 3. No phase merges until Beta 3 is tagged. |

The latest phase can be reverted alone. Earlier ones are reverted in reverse order. The saved downloads and settings files never change, so an older build opens them as before and ignores the remembered layout and Motion.
