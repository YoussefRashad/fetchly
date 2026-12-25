# Windows release preparation

Fetchly ships as a Windows x64 Portable executable. This checkout only builds locally. Release authorization, signing and publication are separate steps.

## Local previews

Use `npm run dist:check` for repeated packaging checks. It builds the app, runs release preflight, packages in a new directory under `dist/` and compares the embedded executable, app archive and notices with the unpacked files. After successful verification it prints the SHA-256 digest and removes its temporary package and unpacked tree. This command and the preview command require PowerShell 7 and 7-Zip in the default Program Files location.

Use `npm run dist:preview` to keep a verified Portable and SHA-256 sidecar under `dist/`. Identical bytes reuse the same filename. Rebuilding the same source can produce different bytes, so each distinct preview takes additional space. Existing builds and release directories remain untouched.

Use `npm run dist:preview -- --keep-scratch` if a replay needs the unpacked application. A verification failure or conflicting output preserves the original error and reports the retained staging directory under `dist/` when the process check confirms shutdown. An uncertain shutdown also retains the staging directory. Preview filenames include a digest prefix and are for local evaluation only. Keep using `dist:portable` for release candidates and signing.

Local experiment scripts using `withExperiment` own one temporary directory per scenario. Keep the shared suite lock for every real-app run, including restarts and cleanup. Pass `--keep-scratch` after the scenario arguments for manual inspection. Screenshots and recordings needed by later steps belong outside the disposable profile. The helper never searches for old workspaces.

## Prepare a candidate

1. Review the source revision, local changes and test evidence. Obtain owner review of sensitive pairing, extension and persisted-state changes before committing. Require CI on the approved revision. A working-tree build is for evaluation only.
2. Confirm the desktop version and matching lockfile. A beta appends `-beta.N` to the three-part version. The extension keeps the numeric core and can append a fourth build component from 1 to 65535. For an extension-only release, increase that component and use a separate extension tag. Leave previous assets unchanged. Check the Portable asset name in `electron-builder.yml` against the update parser.
3. Run typecheck, lint, the focused regression tests, the full suite under the shared lock and both builds as described in AGENTS.md. Run `node --test e2e/real/scratch.test.mjs e2e/real/experiment.test.mjs e2e/real/ownership.test.mjs` separately for offline cleanup and packaging checks. Run the isolated desktop and extension checks on Windows. Include first launch, interruption, recovery and an upgrade from the previous public version when available.
4. Run `npm run dist:portable` from a clean release workspace. It builds the app, bundles the Fetchly icon and generates third-party notices before packaging with publishing disabled. Confirm that `resources/NOTICES.txt` and the tested `app.asar` are in the archive. Verify the Fetchly mark in Explorer, the running window, the taskbar and the tray. Review redistribution terms and notices for the exact dependencies being shipped. Media tools are downloaded separately at runtime.
5. Use a trusted build environment. Keep signing credentials and service configuration outside the checkout. Never put a key, password or access token in a ticket, chat, command line or release asset.

## Unsigned public beta

Use the [public beta notes](releases/v0.1.0-beta.3.md) and label the GitHub entry as a pre-release. Keep it out of the stable channel. The reviewed revision must include the app, extension and beta version changes. Do not point the tag at an earlier feature branch or at a checkout with uncommitted work.

- Build the Portable and extension on the approved revision. Record the version and SHA-256 of the exact output. The unsigned preview needs explicit disclosure in both the release description and README.
- Zip the 11 production files, including all four PNGs under `icons/`, with `manifest.json` at the root. Verify every GitHub member against `extension/dist`. Package the Chrome Web Store edition separately from `dist/chrome-store` and check its restricted permissions. Include the executable, optional extension ZIP and checksums. Never attach the working tree, test profiles or internal evidence.
- Test the actual launcher and pairing on the build intended for distribution. Recompute the checksums after any rebuild. Verify a downloaded copy of each staged asset and its digest before publication.
- Keep the release in draft until the owner authorizes publication. Never mark an unsigned preview as latest. The signed stable gate below remains mandatory for the stable channel.

### Browser smoke check

Use a disposable profile for each browser and the real application under the shared suite lock. Use a generated local video with no personal data. Load the extension build, reject a malformed pairing code, pair through the popup, check the version, unpair and pair again. Click the video overlay, verify a single review opens and dismiss it. Repeat while navigating away immediately after the click. Check that the next document receives no previous result and that the queue remains empty. Revoke access from Settings.

On Edge 159 the launcher can exit successfully while another process continues with the requested profile. In an isolated automated run, bind the debugging endpoint to loopback on a system-assigned port. Wait with a deadline for the new profile's own DevToolsActivePort file. Connect to that profile and verify the expected worker and test page before continuing. Never attach to an existing user profile. Close the test browser through its own session, wait for disconnection and release the lock after cleanup. A launcher exit code alone does not establish success or failure.

## Signing gate for stable builds

Provision a public-trust Windows code signing identity for the legal publisher. Configure the signing provider on the protected Windows runner. For a hardware-backed certificate exposed through the Windows certificate store, configure the matching `win.signtoolOptions.certificateSubjectName` in the runner's builder configuration. Configure timestamping as supported by the provider.

Run `npm run dist:portable -- --config.forceCodeSigning=true` with signing enabled. The inner executable must be signed before the Portable wrapper is assembled. Verify the final wrapper too. Re-run packaged QA on the signed bytes.

Use PowerShell 7.2 or newer and a trusted 7-Zip installation. Supply the expected **full** certificate subject from the approved publisher record. For example, in the release environment:

```powershell
./scripts/verify-release.ps1 -Directory dist -SevenZip 'C:\Program Files\7-Zip\7z.exe' -Publisher $approvedSubject
```

The stable gate uses `scripts/verify-portable-content.ps1` to compare the nested NSIS x64 payload
(`Fetchly.exe`, `resources/app.asar` and `resources/NOTICES.txt`) against the unpacked build.
It also checks size, product version, Windows trust, timestamp and expected signer of both executables.
The standalone content comparison can be exercised on an unsigned beta. It grants no signing or release approval.
For an offline check under the suite lock, run
`./e2e/real/portable-content.ps1 -SevenZip 'C:\Program Files\7-Zip\7z.exe'` from the repository root. Only a successful gate outputs the final SHA-256 checksum line. A matching digest alone cannot establish publisher identity. Keep failure evidence for unsigned and mismatched builds.

## Publish only with approval

- Use an approved tagged revision in `YoussefRashad/fetchly`. For package version `0.1.0` the intended tag is `v0.1.0` and the exact asset name is `Fetchly-0.1.0-portable-x64.exe`. No tag or release is created by these build commands.
- Prepare release notes, the verified executable and its SHA-256 sidecar. Verify the uploaded asset's byte count (at most 512 MiB) and GitHub's SHA-256 digest against the signed local bytes. Hold the draft on any mismatch. Keep the extension in its own distribution flow.
- After authorization, publish a stable public GitHub Release. Verify the latest release feed and the update flow from an older version. The user chooses the save location and opens the verified replacement after quitting Fetchly. The app never silently executes the downloaded Portable.
- On failure, halt distribution and retain evidence. Withdraw a defective release, document the affected versions and ship a corrected version with a fresh tag after verification. Keep users' existing profiles and downloads intact.
