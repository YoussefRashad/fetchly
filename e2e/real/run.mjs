// Opt-in driver for docs/manual-checklist-phase1.md against the real built app, real sites
// and real tools. Never part of `npm test` or CI.
//
//   npm run build
//   node e2e/real/run.mjs 1              (install tools into a clean scratch profile)
//   node e2e/real/run.mjs 2 13 15        (or: all, which runs 1 first)
//   node e2e/real/run.mjs --no-retry 3   (a failed check is normally re-run alone once)
//   node e2e/real/run.mjs --keep-scratch 9   (retain downloads for inspection)
//
// Writes .e2e-real/results.json (merged with earlier runs, one entry per check id).
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { replaceReport } from './evidence.mjs';
import { join } from 'node:path';
import { CHECKS, ORDER } from './checks.mjs';
import { BIN, E2E_DIR, ensureTestProfile, closeAll, profileBusy, rel, scrub, sleep, scratchIdle, withRunDownloads } from './lib.mjs';

const RESULTS = join(E2E_DIR, 'results.json');

function ytdlpVersion() {
  const exe = join(BIN, 'yt-dlp.exe');
  if (!existsSync(exe)) return Promise.resolve(null);
  return new Promise((res) => execFile(exe, ['--version'], { windowsHide: true, timeout: 30000 }, (err, out) => res(err ? null : out.trim())));
}

// A timeout rejects the race without cancelling the writer. Never reuse its profile in this run.
let halted = false;
function withTimeout(promise, ms, id) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, rej) => {
      timer = setTimeout(() => {
        halted = true;
        rej(new Error(`check ${id} took longer than ${Math.round(ms / 60000)} min`));
      }, ms);
    }),
  ]);
}

async function attempt(id) {
  const check = CHECKS[id];
  const started = Date.now();
  let status;
  let evidence;
  try {
    const r = await withTimeout(check.run(), check.timeoutMs ?? 15 * 60000, id);
    status = r.status;
    evidence = r.evidence;
  } catch (e) {
    status = 'fail';
    evidence = `error: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`;
  } finally {
    await closeAll();
  }
  return { status, evidence: scrub(evidence), started, ended: Date.now() };
}

async function main() {
  const argv = process.argv.slice(2);
  const retry = !argv.includes('--no-retry');
  const ids = argv.filter((a) => !a.startsWith('--'));
  const wanted = [...new Set(ids.length === 0 || ids.includes('all') ? ORDER : ids)];
  const unknown = wanted.filter((id) => !Object.hasOwn(CHECKS, id));
  if (unknown.length > 0) {
    console.error(`unknown check id(s): ${unknown.join(', ')}. Known: ${ORDER.join(' ')}`);
    process.exit(2);
  }
  const busy = await profileBusy().catch(() => 'unknown');
  if (busy) {
    console.error(busy === 'tools' ? `tools from ${rel(BIN)} are already running` :
      'The scratch profile is busy or process ownership could not be verified.');
    process.exitCode = 2;
    return;
  }
  mkdirSync(E2E_DIR, { recursive: true });
  try {
    ensureTestProfile();
  } catch {
    console.error('Cannot verify test profile ownership. Use a fresh FETCHLY_E2E_DIR.');
    process.exitCode = 2;
    return;
  }
  await runChecks(argv, wanted, retry);
}

async function isolatedAttempt(id, keep, record, previous) {
  let result;
  // Only report a fixed phase label. Raw cleanup exceptions can contain private paths.
  let phase = 'scratch setup';
  try {
    if (await profileBusy()) throw new Error('Scratch profile is busy');
    await withRunDownloads(async () => {
      phase = 'check';
      result = await attempt(id);
      if (previous) result.evidence = `first attempt failed (${previous.evidence}); re-run alone: ${result.evidence}`;
    }, async () => {
      phase = 'writer check';
      if (halted || !(await scratchIdle())) return false;
      phase = 'scratch disposal';
      return true;
    }, {
      keep,
      // Never persist a pass until all writers are idle and scratch cleanup succeeded.
      saveEvidence: () => {
        phase = 'evidence write';
        return record(result?.status === 'pass' ? { ...result, status: 'pending' } : result);
      },
    });
    phase = 'final report';
    if (result.status === 'pass') await record(result);
  } catch {
    halted = true;
    process.exitCode = 1;
    const now = Date.now();
    result ??= { started: now, ended: now, evidence: 'Check did not finish' };
    result.status = 'fail';
    result.evidence += ` [${phase} incomplete, stopping run]`;
    await record(result);
  }
  return result;
}

async function runChecks(argv, wanted, retry) {
  const keep = argv.includes('--keep-scratch');
  // Refuse to replace unreadable acceptance evidence with an empty report.
  const results = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, 'utf8')) : { runs: [], checks: {} };
  if (!Array.isArray(results?.runs) || !results.checks || typeof results.checks !== 'object' ||
      Array.isArray(results.checks)) throw new Error('Invalid results.json, preserving previous evidence');
  const run = { startedAt: new Date().toISOString(), command: `node e2e/real/run.mjs ${argv.join(' ')}`.trim(), ytDlp: await ytdlpVersion() };
  results.runs.push(run);
  let first = true;

  for (const id of wanted) {
    const check = CHECKS[id];
    if (check.notRun) {
      results.checks[id] = { id, status: 'not-run', evidence: check.notRun, durationMs: 0, startedAt: null, endedAt: null, ytDlp: run.ytDlp };
      console.log(`${id.padEnd(4)} not-run  ${check.notRun}`);
      continue;
    }
    if (!first) await sleep(check.pauseBeforeMs ?? 4000); // be gentle with the sites
    first = false;
    let ytDlp = run.ytDlp;
    async function record(result) {
      // Promoting the pending record does not need another tool process.
      if (!halted && result.status !== 'pass') ytDlp = (await ytdlpVersion()) ?? run.ytDlp;
      results.checks[id] = {
        id,
        status: result.status,
        evidence: result.evidence,
        durationMs: result.ended - result.started,
        startedAt: new Date(result.started).toISOString(),
        endedAt: new Date(result.ended).toISOString(),
        ytDlp,
      };
      if (halted) run.endedAt = new Date().toISOString();
      replaceReport(RESULTS, results);
    }
    let r = await isolatedAttempt(id, keep, record);
    if (!halted && r.status === 'fail' && retry && check.retry !== false) {
      console.log(`${id.padEnd(4)} fail     (first attempt) ${r.evidence}`);
      await sleep(5000);
      r = await isolatedAttempt(id, keep, record, r);
    }
    if (r.status === 'fail') process.exitCode = 1;
    console.log(`${id.padEnd(4)} ${r.status.padEnd(8)} ${Math.round((r.ended - r.started) / 1000)}s  ${r.evidence}`);
    if (halted) return;
  }
  run.endedAt = new Date().toISOString();
  replaceReport(RESULTS, results);
  const counts = {};
  for (const id of wanted) counts[results.checks[id].status] = (counts[results.checks[id].status] ?? 0) + 1;
  console.log(`\n${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ')}  ->  ${rel(RESULTS)}`);
}

await main();
