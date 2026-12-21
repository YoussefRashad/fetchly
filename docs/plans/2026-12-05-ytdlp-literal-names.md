# yt-dlp literal names: no `$VAR`, `%VAR%` or leading `~` expansion in output paths

Class: sensitive (child-process arguments; a file can be written outside the chosen folder). Branch
`claude/project-thread-ehv242`, off `main` at fa41cab (PR 17 merged). Split out of PR 17 (A5 reserved folder). Revision 2, after
goldfish round 1 (codebase details, implementation readiness, design).

## The bug

yt-dlp runs `os.path.expandvars(os.path.expanduser(...))` on the `-o` output template before it fills the
template fields (`YoutubeDL._outtmpl_expandpath`), and on every `-P` path (`get_output_path` → `expand_path`).
On Windows `expandvars` is `ntpath.expandvars`: it expands `$NAME`, `${NAME}` and `%NAME%`, keeps text inside
single quotes as it is, and turns `$$` into `$` and `%%` into `%`. `_outtmpl_expandpath` first replaces `%%` and
`$$` with sentinels so that both survive the expansion unchanged; so in `-o`, `%%` ends up as `%` (the template
step) but `$$` ends up as `$$`, and there is no plain escape for a `$`.

Fetchly puts literal text into both places today:

- `downloadArgs` (`src/main/ytdlp/args.ts`): `-P <job.dir>` and `-o <baseName with % doubled>.%(ext)s`.
- `plainFileArgs`: `-o <join(dir, fileName) with % doubled>`.

The text is anything the job validators accept: `baseName` from `itemBaseName`/`sanitizeName`/`freeName`
(`src/main/naming.ts`) or a stored job (`isBaseName`, `src/main/jobs/validate.ts`: one segment, at most 200
characters, no trailing dot or space); `fileName` from `sanitizeFileName` or a stored job (`isStoredFileName`: not
`.` or `..`, no separator, no length cap); `dir` absolute (`isAbsoluteDir`, enforced on add at
`src/main/ipc.ts:306`, on settings at `:411` and on load). All of them may contain `$`, `%`, `'`, `~`, `{`, `}`.

So a title `$TEMP` or `$USERPROFILE x`, a server file name `$APPDATA.zip`, or a folder spelled `D:\%TEMP%\x` is
expanded to an environment path; since `$TEMP` expands to text with `\`, the file is written outside the chosen
folder. A title starting with `~` (`~foo`) is expanded to a sibling of the user's home folder.

### Probe (run 2026-12-05, yt-dlp 2026.10.26, the bundled exe, Windows 11, env `FOO=EXPANDED`)

`--print filename` on a local http file with the generic extractor. In the tables, `\|` is Markdown escaping for
`|`; the real arguments contain a plain `|`. These rows are the reference the specs' model must reproduce.

With `-P C:/out`:

| `-o` value | yt-dlp's file name |
|---|---|
| `a $FOO b.%(ext)s` | `C:\out\a EXPANDED b.mp4` |
| `a ${FOO} b.%(ext)s` | `C:\out\a EXPANDED b.mp4` |
| `a $$FOO b.%(ext)s` | `C:\out\a $EXPANDED b.mp4` |
| `a $$ b.%(ext)s` | `C:\out\a $$ b.mp4` |
| `a %FOO% b.%(ext)s` | `C:\out\a EXPANDED b.mp4` |
| `a %%FOO%% b.%(ext)s` | `C:\out\a %FOO% b.mp4` |
| `a %x $FOO b.%(ext)s` | `C:\out\a %x $FOO b.mp4` |
| `a $ FOO b.%(ext)s` | `C:\out\a $ FOO b.mp4` |
| `a'b $FOO.%(ext)s` | `C:\out\a'b $FOO.mp4` |
| `~foo.%(ext)s` | `C:\Users\foo.mp4` |
| `a $%(fetchly_nothing\|)s%(fetchly_nothing\|)sFOO b.%(ext)s` | `C:\out\a $FOO b.mp4` |
| `a $%(fetchly_nothing\|)sx %%FOO%% b.%(ext)s` (one field only) | `C:\out\a $x %EXPANDED% b.mp4` |
| `a $%(fetchly_nothing\|)s%(fetchly_nothing\|)sx %%FOO%% b.%(ext)s` | `C:\out\a $x %FOO% b.mp4` |
| `%(fetchly_nothing\|)s%(fetchly_nothing\|)s~foo.%(ext)s` | `C:\out\~foo.mp4` |
| `subtitle:x.%(ext)s` | `C:\out\a [a].mp4` (read as a typed template) |
| `%(fetchly_nothing\|)s%(fetchly_nothing\|)ssubtitle:x.%(ext)s` | `C:\out\subtitle#x.mp4` |

With no `-P` (absolute `-o`, `E` = `%(fetchly_nothing|)s%(fetchly_nothing|)s`):

| `-o` value | yt-dlp's file name |
|---|---|
| `EC:\o\a $EFOO b.%(ext)s` | `C:\o\a $FOO b.mp4` |
| `EC:\o\~x.%(ext)s` | `C:\o\~x.mp4` |
| `EC:\o\it's $EFOO %%FOO%% b.%(ext)s` | `C:\o\it's $FOO %FOO% b.mp4` |

A real download with no `-P` and `-o E<dir>\it's $EFOO %%FOO%% ~b.%(ext)s`, `--continue --no-overwrites` and
`--print after_move:FETCHLY_FILE %(filepath)s`: the folder held exactly `it's $FOO %FOO% ~b.mp4` afterwards (no
stray `.part` or other files) and the printed path was `<dir>\it's $FOO %FOO% ~b.mp4`.

With `-o x.%(ext)s`, `-P` values for reference (the model's `-P` step): `C:/o/$FOO` → `C:\o\EXPANDED\x.mp4`;
`C:/o/%FOO%` → `C:\o\EXPANDED\x.mp4`; `C:/o/$$FOO` → `C:\o\$FOO\x.mp4`; `C:/o/%%FOO%%` → `C:\o\%FOO%\x.mp4`;
`C:/o/a'b/$FOO` → `C:\o\a'b\$FOO\x.mp4`; `C:/o/a%b` → `C:\o\a%b\x.mp4`.

The `a %x $FOO` row shows the bundled exe uses the character-loop `ntpath.expandvars` (an unclosed `%` copies the
rest of the text as it is), not the regex rewrite of CVE-2025-6075.

## Design

One escape, for `-o` only; `-P` is no longer passed.

- `export function literalTemplate(text: string): string` in `src/main/ytdlp/args.ts`: the text to put in an `-o`
  value so that yt-dlp writes exactly `text`. With `E` = `%(fetchly_nothing|)s%(fetchly_nothing|)s` (a module
  constant, not exported; the specs pin full strings):
  - the result starts with `E` (this stops a leading `~` from being read as a home folder and a leading `TYPE:`
    from being read as a typed template);
  - then, one character at a time: `%` becomes `%%`, `$` becomes `$` followed by `E`, every other character is
    kept. One pass over the characters, never `replaceAll('$', '$$')` (in a JS replacement `$$` means one `$`)
    and never a `%` doubling after `E` is inserted (it would double `E`'s own `%`).
  - It does not add `.%(ext)s`; callers append it.
- `downloadArgs`: no `-P`; `-o literalTemplate(join(o.dir, o.baseName)) + '.%(ext)s'`. `join` cannot leave the
  folder: `baseName` is one segment that is never `.` or `..` (no trailing dot).
- `plainFileArgs`: `-o literalTemplate(join(o.dir, o.fileName))` (`fileName` is never `.` or `..`).

### Why two fields, and why this design

- A `$` followed by `%` is copied as a plain `$` by `expandvars`. One field is not enough: its lone `%` pairs with
  the next `%` in the text, shifts the pairing of the `%%` sentinels after it, and a later `%NAME%` expands (the
  one-field probe row). Two fields keep every `%` of the escaped text in a closed pair: a `%SEP%` sentinel or the
  two fields. The only lone `%` is the trailing `%(ext)s`. The escaped units contain no `'`, so a quote span
  starts and ends at a `'` of the original text and holds whole units; no `$$`, `${` or `%%%` can form across
  units.
- The fields yield nothing in the template step, so the escape still gives the literal name if a later yt-dlp
  stops expanding.
- Rejected: a cleaned child environment (Python on Windows needs `SYSTEMROOT` and `TEMP`; proxies would be lost;
  `~` still expands); a placeholder name renamed after the download (breaks `--continue`/`.part` resume, subtitle
  names and `after_move`, leaves stray files after a crash); `--parse-metadata` into a field (yt-dlp cleans field
  values and changes the name; `\` cannot pass); refusing or replacing `$` and `~` (changes the user's names);
  keeping `-P` with a separate `$$`/`%%` escape (a second escape that depends on `ntpath`'s quote mode and on
  yt-dlp never routing `-P` through the sentinels).

## Scope

1. `src/main/ytdlp/args.ts`: `literalTemplate` as above; `downloadArgs` and `plainFileArgs` use it; `downloadArgs`
   drops `-P`. Doc comments say the folder and name reach yt-dlp literally.
2. `tests/ytdlp/args.test.ts` and a new test-only model `tests/ytdlp/ytdlpModel.ts` (tests lane).
3. `docs/integrations/yt-dlp.md` (docs lane): the `downloadArgs` row (line 27) shows
   `-o <literal dir\base>.%(ext)s` and no `-P`; the plain-file paragraph (line 31) says folder and name are passed
   literally (no `$`, `%` or leading `~` expansion) through `literalTemplate`; one sentence says a download that was
   started under an expanded name before this change starts over under the literal name.
4. `TODO.md` (docs lane), new open items, in the section the file uses for follow-ups:
   - `--ffmpeg-location` and `--cookies` carry paths under the Windows profile folder, whose name can contain `$`
     or `%`; yt-dlp expands those too. Same risk, deferred.
   - A check against the real yt-dlp exe (skipped when absent, no network, `--load-info-json` fixture) of the
     probe rows, to run on every yt-dlp update.
   - Compare the `after_move` path with the expected `join(dir, baseName + ext)` and fail the job on a mismatch
     (this would also catch stored names with `| ? * < > "`, which yt-dlp turns into `#`).
   The open item for this bug that PR 17 added (`TODO.md`, "OPEN (pre-existing, separate PR)" under Needs Manual
   Review) is marked done in this change, pointing at `literalTemplate`.

## Out of scope

- The paths in the first TODO item above.
- How names are sanitized (`sanitizeName`, `sanitizeFileName`, the validators): names keep `$`, `%`, `'`, `~`.
- Partial data of a download started under an expanded name: it starts over (docs sentence only).

## Specs (tests lane; written from this plan, before the code)

### The model, `tests/ytdlp/ytdlpModel.ts`

Exports `expandPath(p: string, env: Env): string` and `outputName(o: string, ext: string, env: Env): string`, where
`Env` maps names to values and lookup is case-insensitive (Windows).

- `expanduser(p)`: if `p` does not start with `~`, unchanged. Otherwise the user part runs to the first `\` or `/`;
  home is `env.USERPROFILE` (HOME is never used); for `~` alone the result is home plus the rest; for `~name`
  it is `dirname(home) + '\\' + name` plus the rest.
- `expandvars(p)`: a port of Python 3.12's character-loop `ntpath.expandvars` (`'` quote spans copied up to and
  including the next `'`, or to the end; `%%` → `%`; `%NAME%` expanded when defined, else copied; an unclosed `%`
  copies the rest; `$$` → `$`; `${NAME}` and `$NAME` with name characters ASCII letters, digits, `_` and `-`,
  expanded when defined, else copied; an unclosed `${` copies the rest).
- `expandPath(p)` = `expandvars(expanduser(p))` (yt-dlp's `-P` step).
- `outputName(o, ext)`: 1) left to right, non-overlapping, replace `%%` with `%S%` and then `$$` with `$S$`, where
  `S` is the fixed string `ZqXwSentinelZqXwSentinelZqXwSent`; 2) `expanduser`; 3) `expandvars`; 4) delete every
  `S`; 5) template step, left to right: `%%` → `%`; `%(ext)s` → `ext`; `%(name|default)s` → `default`; any other
  `%` is kept as it is.
- A probe-row spec checks the model against every row above with `env` = `{ FOO: 'EXPANDED', USERPROFILE:
  'C:\\Users\\me', USERNAME: 'me' }`, comparing `win32.resolve(expandPath(P), outputName(O, 'mp4'))` (or
  `win32.resolve(outputName(O, 'mp4'))` for absolute rows) with the row's name, `C:\Users\` rows read with the
  model's home `C:\Users\me` (so `~foo` gives `C:\Users\foo.mp4`). The two `subtitle:` rows are not modelled
  (`subtitle:x.%(ext)s` is read as a typed template; in the other, yt-dlp turns `:` into `#`, a cleaning step the
  model leaves out); the spec skips both with a comment. The model never cleans characters, so the round trips
  only use names the validators accept. The `-P` reference values are spec rows too: with `-o x.%(ext)s`, compare
  `win32.resolve(expandPath(P), 'x.mp4')` with the given name.
- Model details: `$` followed by a character that is not a name character (an empty name) is copied as `$`; the
  template step is one left-to-right scan that checks `%%` first (never separate `replaceAll` passes);
  `expanduser` leaves out Python's bail-out when `USERNAME` differs from the basename of the profile path, on
  purpose, because the test env is consistent.

### Round trip

`env` for these: `FOO=EXPANDED`, `TEMP=C:\T$x%y`, `a=A\`, `F=F%`, `a_1=X`, `USERPROFILE=C:\Users\me`,
`USERNAME=me`.

- For every `s` in the adversarial list and the random set:
  `outputName(literalTemplate(s) + '.%(ext)s', 'mp4', env) === s + '.mp4'`, and
  `outputName(literalTemplate(s), 'zip', env) === s` (no join, no normalising).
- The same for `downloadArgs` and `plainFileArgs`: the model applied to their `-o` value gives
  `join(dir, baseName) + '.mp4'` and `join(dir, fileName)` for `dir` in `D:\Dl`, `D:\%TEMP%\x`, `D:\$TEMP`,
  `D:\it's\$a`, `D:\` and the names the validators accept: the adversarial list minus `~\x` and `subtitle:x`
  (the validators are not exported; the spec uses this list), for both builders.
- Adversarial list, exactly: `$`, `x$`, `$$`, `${`, `${a}`, `$1`, `$_`, `$-`, `'$a'`, `'$a`, `$%`, `%$`, `%%%`, `~`,
  `a~`, `~\x`, `%a%`, `a'b'$a`, `$TEMP`, `%TEMP%`, `$a_1`, `~me`, `subtitle:x`, `a %x $FOO b`.
- Random set: mulberry32 with seed `0x5EED`, 2000 strings of length 0 to 12 over `$ % ' ~ { } ( ) | s a F O \ _ - 1 é`
  and space.

### Pinned strings (TypeScript literals on both sides)

- `literalTemplate("$TEMP")` → `"%(fetchly_nothing|)s%(fetchly_nothing|)s$%(fetchly_nothing|)s%(fetchly_nothing|)sTEMP"`
- `literalTemplate("100%")` → `"%(fetchly_nothing|)s%(fetchly_nothing|)s100%%"`
- `literalTemplate("~x")` → `"%(fetchly_nothing|)s%(fetchly_nothing|)s~x"`
- `literalTemplate("")` → `"%(fetchly_nothing|)s%(fetchly_nothing|)s"`
- `downloadArgs` with `dir: "D:\\Dl"`, `baseName: "03 - Intro"`: no `-P` element anywhere; `-o` is
  `"%(fetchly_nothing|)s%(fetchly_nothing|)sD:\\Dl\\03 - Intro.%(ext)s"`.
- `downloadArgs` with `baseName: "100% real"` (spec at line 145 today): `-o` is
  `"%(fetchly_nothing|)s%(fetchly_nothing|)sD:\\Dl\\100%% real.%(ext)s"`.
- `plainFileArgs` with `dir: "100% dir"`... today's spec (line 403-417) uses a relative dir; it changes to
  `dir: "D:\\100% dir"`, and `-o` is `"%(fetchly_nothing|)s%(fetchly_nothing|)sD:\\100%% dir\\50%%.zip"` (a
  literal, not a call to `literalTemplate`).
- Existing specs that pinned `-P` (line 139) or the old `-o` values are updated to these, not deleted.

## Acceptance criteria (runnable)

- `npx vitest run tests/ytdlp/args.test.ts` passes.
- `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:ext` pass; the full suite passes under the
  suite lock.

## Edge cases and failure modes

- Covered by the adversarial list: `$` at the end, `$$`, `${`, `$` before a digit, `_` or `-`, `$` inside quotes,
  an unclosed `'`, `%` next to `$`, `%%%`, `~` alone and not at the start, a leading `TYPE:`.
- Growth: each `$` adds 40 characters, and every value adds 40 at the start. A media `-o` is at most
  `dir` + 200 × 41 + 50 characters; a plain-file `-o` has no cap because stored file names have none. A value past
  Windows' 32767-character command line makes the spawn fail and the job fail; it cannot write elsewhere.
- An env variable literally named `(fetchly_nothing|)s` would be expanded by the two fields' `%` pair; only someone
  who already controls the environment can set one. Accepted.
- The done name: media reads `basename` of the `after_move` path (`src/main/engines/media.ts:493`), unchanged in
  form; plain files use `fileName` and `statSync`.

## Rollback

Revert the commit. No persisted state changes.
