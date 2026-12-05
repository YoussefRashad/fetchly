# Amendment 1 to 2026-12-05-ytdlp-literal-names: the fake yt-dlp

The frozen plan missed one consumer of the `-P` and `-o` values: the test fake `tests/fakes/fake-ytdlp.mjs`, used by
the engine and queue specs. It reads the folder from `-P` (falling back to `.`) and the name from `-o` with only
`.%(ext)s` removed and `%%` turned into `%`. With no `-P` and every `-o` value starting with the two empty fields,
the fake writes to the wrong place and the full suite fails (30 specs in 2 files at 61052c4 plus the implementation).

Change (tests lane; specs and fakes only):

- The fake reads `-o` the way yt-dlp's template step does for the values Fetchly sends: one left-to-right scan in
  which `%%` becomes `%`, `%(name|default)s` becomes `default`, and `%(ext)s` is kept for the existing
  `.%(ext)s` removal (so `out.%(ext)s` defaults keep working). It does not model environment expansion.
- The output path is the evaluated `-o` value when it is absolute (`win32.isAbsolute`), else `join(-P value or
  '.', value)`, as before. Every place that wrote or printed `join(dir, base...)` uses that path instead; the
  plain-file branch keeps writing exactly the evaluated name.
- No spec's expectations change; the existing engine and queue specs must pass again unchanged.

Acceptance: the full suite passes under the suite lock; `npx eslint tests/fakes/fake-ytdlp.mjs` passes.
