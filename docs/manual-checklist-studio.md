# Themes Studio and sound packs

Use a scratch profile. Run the checks in English and Arabic, including the minimum 720 × 480 window.
Keep the system volume at a comfortable level. Audio checks use short generated tones.

## Appearance and playback

- Open **Settings → Appearance**. The original choices are Blue, Plain, Original and Classic.
  Check that each group has one selected option and that the drawer scrolls without horizontal clipping.
- Try Teal and Plum with both light and dark themes. Verify the selected buttons, Save button, focus
  rings, errors, file names and speed values stay legible. The status colors and audio/video lane colors
  stay independent of the chosen accent.
- Choose Dots or Grid. The preview and queue background should change together. Try Ember and Mono.
  The preview uses a still waveform. Check List, Grid and Dock after saving. Each should keep
  the chosen visualizer treatment without changing transfer data or motion settings.
- Change language while editing. Check direction, focus, Western digits and the draft. Use Tab and
  Shift+Tab to reach each group, then Space or Enter to choose an option. Enable Windows contrast
  mode and check selection markers without relying on color. Under reduced motion the preview stays still.
- Press Escape or Cancel changes. Reopen and verify that only the last saved choices remain.
  Save a custom combination, quit Fetchly and open it again using the same profile. Check all four
  choices. Reset style and sounds, cancel, then reset and save. Reset leaves language, light/dark mode,
  session sound activation and other settings alone.

## Sound and privacy

- Start with sound muted. Changing packs or saving should make no sound and previews should be disabled.
- Turn on **Sound for this session**. This takes effect immediately, including if you later cancel
  appearance edits. Verify that the Sound effects entry in the link field shows the same state.
- Try Paused, Resumed and Finished in each pack. Expect short descending and ascending tones.
  Glass uses a higher register, Wood uses shorter, lower tones and Classic keeps the original cues.
  Repeated clicks should replace the previous tone. Mute, close the drawer or switch to another window
  during playback and check that no late preview plays.
- Save Wood and preview Glass without saving. Cancel and confirm a real local pause, resume and successful
  completion use Wood. No cues should play while the window is in the background. Restart the app
  and verify Wood is still selected and sound starts muted.

## Storage and recovery

The renderer stores only four allow-listed names in the profile's `fetchly.studio.v1` local storage
entry. It never stores activation, URLs, files or audio samples. The main settings and jobs formats
are unchanged. A different profile or renderer origin may have different choices.

- An unavailable or malformed entry falls back to the original appearance with sound muted.
- If main rejects Save, the drawer stays open and the Studio draft remains temporary.
  After an uncertain reply, check the stored settings before saving the Studio draft again.
- If the main save succeeds but local storage refuses a write, the drawer reports that the other
  settings were saved. Cancel restores the previous Studio choices.

## Offline coverage

The focused unit checks cover preference validation, muted sessions and preview cancellation.
The UI checks use a synthetic queue and an offline audio graph to verify cue selection and overlap.
They cannot verify speakers.

???: `node node_modules/vitest/vitest.mjs run tests/renderer/studio.test.ts tests/renderer/sound.test.ts tests/renderer/strings.test.ts tests/renderer/shellSources.test.ts`

???: `npm run build`

???: `node e2e/ui/pulse-atlas.mjs --case studio`
