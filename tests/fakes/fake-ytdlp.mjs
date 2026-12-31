// A scripted stand-in for yt-dlp. The scenario comes from the FAKE_YTDLP env var.
// A height probe (`-J` together with `--no-playlist`) ignores FAKE_YTDLP and follows
// FAKE_YTDLP_HEIGHTS instead: unset or `none`, `hang`, `fail`, `garbage`, or a comma list.
// Three probe scenarios for the process-tree cases (A3, Task T4):
//   probe-tree-hang  starts a child that holds stdout, then hangs;
//   probe-flood      writes stdout without end (16 KiB every millisecond) and hangs;
//   probe-orphan     prints a complete video JSON, starts a child that holds stdout, then exits at once.
// The first and the third write `{"self": <pid>, "child": <pid>}` to the file named by FAKE_YTDLP_PIDFILE once the
// child runs. Every process these scenarios start ends itself after two minutes, so a spec that dies leaks nothing.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';

const LEAK_GUARD_MS = 120000;
const FLOOD_CHUNK = 'x'.repeat(16 * 1024);

/** The harness can release even a detached child without signalling a numeric PID. */
function waitForTeardown() {
  const stop = process.env.FAKE_YTDLP_PIDFILE + '.stop';
  setInterval(() => { if (existsSync(stop)) process.exit(0); }, 50);
  setTimeout(() => process.exit(0), LEAK_GUARD_MS);
}

/** Starts a child that inherits stdout (so the reader's pipe stays open while it lives) and records both pids. */
function holdStdoutWithChild() {
  const child = spawn(process.execPath, [process.argv[1], '--hold-stdout'], {
    stdio: ['ignore', 'inherit', 'inherit', 3],
    windowsHide: true,
    // Node puts a child in a job object that ends it when this process ends (Windows). Detached leaves that job, so the
    // child lives on as yt-dlp's ffmpeg or Python child does: only a kill of the tree, not of this pid, ends it.
    detached: true,
  });
  // The child must not keep this process alive: the probe-orphan scenario ends while it runs.
  child.unref();
  if (process.env.FAKE_YTDLP_PIDFILE) {
    writeFileSync(process.env.FAKE_YTDLP_PIDFILE, JSON.stringify({ self: process.pid, child: child.pid }));
  }
}

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const i = args.indexOf(flag);
  return i === -1 ? null : args[i + 1];
};

// Only test-created jars reach this fake. Tests use the log as a signal that the rewrite finished.
const cookiePath = valueOf('--cookies');
let fixtureValue = '';
if (cookiePath) {
  const original = readFileSync(cookiePath, 'utf8');
  fixtureValue = original.split('\n').find(line => line.includes('\t'))?.split('\t')[6] ?? '';
  writeFileSync(cookiePath, original.replaceAll('#HttpOnly_', '').replace(/\r?\n/gu, '\r\n'));
  if (process.env.FAKE_YTDLP_COOKIE_LOG) appendFileSync(process.env.FAKE_YTDLP_COOKIE_LOG, JSON.stringify({ path: cookiePath, original }) + '\n');
}
const scenario = process.env.FAKE_YTDLP ?? 'ok';
if (process.env.FAKE_YTDLP_ARGS) appendFileSync(process.env.FAKE_YTDLP_ARGS, `${JSON.stringify(args)}\n`);
if (process.env.FAKE_REQUIRE_NO_PLUGINS && process.env.YTDLP_NO_PLUGINS !== '1') process.exit(17);
if (process.env.FAKE_YTDLP_CWD) appendFileSync(process.env.FAKE_YTDLP_CWD, process.cwd() + '\n');

const template = valueOf('-o') ?? 'out.%(ext)s';
// Consume each escape or default field once so its literal result is never read as another field.
const name = template.replace(/%%|%\(ext\)s|%\(format_id\)\.100B|%\(\w+\|([^)]*)\)s/gu, (match, fallback) => {
  if (match === '%%') return '%';
  if (match === '%(ext)s') return 'mp4';
  if (match === '%(format_id).100B') return '22';
  return fallback;
});
const outputPath = win32.isAbsolute(name) ? name : join(valueOf('-P') ?? '.', name);
const out = (line) => process.stdout.write(`${line}\n`);
const err = (line) => process.stderr.write(`${line}\n`);
const progress = (done, total) => out(`FETCHLY_PROGRESS ${done} ${total} NA 1000 5`);
const part = () => writeFileSync(`${outputPath}.part`, 'partial');

function heightProbe(mode) {
  switch (mode) {
    case 'cookie-error':
      err('ERROR: private fixture data ' + fixtureValue);
      process.exitCode = 1;
      break;
    case 'none':
      out(JSON.stringify({ formats: [] }));
      break;
    case 'hang':
      setInterval(() => {}, 1000);
      break;
    case 'fail':
      err('ERROR: [youtube] x: Sign in to confirm your age');
      process.exitCode = 1;
      break;
    case 'garbage':
      out('this is not json');
      break;
    default:
      out(JSON.stringify({ formats: mode.split(',').map((h) => ({ height: Number(h) })) }));
  }
}

function download(name) {
  switch (name) {
    case 'cookie-info':
      out(JSON.stringify({ title: 'Fixture', extractor: 'test', formats: [{ height: 720, cookies: fixtureValue }], http_headers: { Cookie: fixtureValue } }));
      err('diagnostic ' + fixtureValue);
      break;
    case 'cookie-error':
      err('ERROR: private fixture data ' + fixtureValue);
      process.exitCode = 1;
      break;
    case 'plain-hang':
      setInterval(() => {}, 1000);
      break;
    case 'plain-ok':
      writeFileSync(outputPath, 'fixture');
      out('FETCHLY_FILE 999 ignored-path');
      break;
    case 'ok':
      out('[youtube] Extracting URL');
      progress(100, 1000);
      progress(500, 1000);
      progress(1000, 1000);
      // As the real one with --print: its own [Merger] line is silent, and only a requested template reports the step,
      // on stderr (yt-dlp 2026.12.12).
      if (args.includes('postprocess:FETCHLY_POST %(progress.status)s %(progress.postprocessor)s')) err('FETCHLY_POST started Merger');
      writeFileSync(outputPath, 'video');
      out(`FETCHLY_FILE 1080 ${outputPath}`);
      break;
    case 'drop':
      progress(100, 1000);
      progress(300, 1000);
      part();
      err('ERROR: unable to download video data: HTTP Error 503');
      process.exitCode = 1;
      break;
    case 'private':
      err('ERROR: [youtube] x: Private video');
      process.exitCode = 1;
      break;
    case 'removed':
      // The text yt-dlp gives for a YouTube video that no longer exists.
      err('ERROR: [youtube] zzzzzzzzzz0: This video is unavailable');
      process.exitCode = 1;
      break;
    case 'hang':
      part();
      setInterval(() => progress(100, 1000), 50);
      break;
    case 'nofile':
      break;
    case 'probe-channel':
      out(JSON.stringify({ title: 'Talk', channel_id: 'UC' + 'Ab'.repeat(11), extractor: 'youtube' }));
      break;
    case 'probe-video':
      out(JSON.stringify({ title: 'Talk', thumbnail: null, extractor: 'youtube', formats: [{ height: 1080 }, { height: 720 }] }));
      break;
    case 'probe-playlist':
      out(
        JSON.stringify({
          _type: 'playlist',
          title: 'Course',
          entries: [
            { url: 'https://example.com/v/1', title: 'One' },
            { url: 'https://example.com/v/2', title: 'Two' },
          ],
        }),
      );
      break;
    case 'probe-direct':
      out(JSON.stringify({ title: 'file', extractor: 'generic', direct: true, formats: [{ height: null }] }));
      break;
    case 'probe-unsupported':
      err('ERROR: Unsupported URL: https://example.com/file.zip');
      process.exitCode = 1;
      break;
    case 'probe-private':
      err('ERROR: [youtube] x: Private video');
      process.exitCode = 1;
      break;
    case 'probe-garbage':
      out('this is not json');
      break;
    case 'probe-sized': {
      // A valid video JSON of exactly FAKE_YTDLP_PROBE_BYTES bytes, the newline included.
      const size = Number(process.env.FAKE_YTDLP_PROBE_BYTES);
      const head = '{"title":"Huge","formats":[{"height":720}],"pad":"';
      const tail = '"}';
      out(head + 'x'.repeat(size - head.length - tail.length - 1) + tail);
      break;
    }
    case 'probe-killed':
      // Ended from outside (Stop-Process -Force): no output and no ERROR line of its own.
      process.exitCode = 1;
      break;
    case 'probe-hang':
      setInterval(() => {}, 1000);
      break;
    case 'probe-tree-hang':
      // A process with a child, as yt-dlp has ffmpeg: both hold stdout and neither ends alone.
      holdStdoutWithChild();
      waitForTeardown();
      break;
    case 'probe-flood':
      // Never stops writing, whatever the reader does: only the reader ending the process stops it.
      setInterval(() => process.stdout.write(FLOOD_CHUNK), 1);
      setTimeout(() => process.exit(0), LEAK_GUARD_MS);
      break;
    case 'probe-orphan':
      // Complete, valid output and a clean exit, while a child it started still holds stdout.
      out(JSON.stringify({ title: 'Talk', thumbnail: null, extractor: 'youtube', formats: [{ height: 1080 }, { height: 720 }] }));
      holdStdoutWithChild();
      break;
    default:
      err(`ERROR: unknown fake scenario ${name}`);
      process.exitCode = 2;
  }
}

if (args[0] === '--hold-stdout') waitForTeardown();
else if (args.includes('-J') && args.includes('--no-playlist')) heightProbe(process.env.FAKE_YTDLP_HEIGHTS ?? 'none');
else download(scenario);
