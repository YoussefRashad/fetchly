// Local previews only. The signing and release workflow must keep its unpacked tree.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { writeNew } from '../e2e/real/evidence.mjs';
import { noScratchProcesses } from '../e2e/real/experiment.mjs';
import { withScratch } from '../e2e/real/scratch.mjs';

function command(executable, args, stage) {
  const temp = join(stage, 'temp');
  mkdirSync(temp, { recursive: true });
  return new Promise((done, fail) => {
    const child = spawn(executable, args, {
      shell: false, windowsHide: true, stdio: 'inherit',
      env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
    });
    child.once('error', fail);
    child.once('close', code => code === 0 ? done() : fail(new Error('Preview build or verification failed')));
  });
}

async function digest(file) {
  if (!lstatSync(file).isFile()) throw new Error('Expected a regular preview artifact');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function createOrCheck(path, create, check) {
  try {
    create();
  } catch (error) {
    if (error.code !== 'EEXIST' || !lstatSync(path).isFile()) throw error;
  }
  return check();
}

export async function packagePreview(parent, name, build, verify, {
  keep = false, verifyOnly = false, idle = noScratchProcesses, writeChecksum,
} = {}) {
  if (keep && verifyOnly) throw new Error('Choose either inspection or verification only');
  if (!/^Fetchly-[0-9.]+(?:-beta\.\d+)?-portable-x64\.exe$/u.test(name)) throw new Error('Invalid preview name');
  mkdirSync(parent, { recursive: true });
  if (!lstatSync(parent).isDirectory()) throw new Error('Expected a local preview folder');
  let stage;
  let complete = false;
  let packaged = false;
  return withScratch(parent, 'preview', async root => {
    stage = root;
    await build(root);
    packaged = true;
    const exe = join(root, name);
    const hash = await digest(exe);
    await verify(exe, join(root, 'win-unpacked'));
    if (await digest(exe) !== hash) throw new Error('Preview changed during verification');
    if (verifyOnly) {
      complete = true;
      return hash;
    }
    const output = keep ? exe : join(parent, name.slice(0, -4) + '-' + hash.slice(0, 16) + '.exe');
    if (!keep) {
      const actual = await createOrCheck(output, () => copyFileSync(exe, output, constants.COPYFILE_EXCL), () => digest(output));
      if (actual !== hash) throw new Error('Preview content mismatch');
    }
    const sidecar = output + '.sha256';
    const text = hash + '  ' + basename(output) + '\n';
    const actual = createOrCheck(sidecar, () => writeNew(sidecar, text, undefined, writeChecksum), () => readFileSync(sidecar, 'utf8'));
    if (actual !== text) throw new Error('Preview checksum mismatch');
    complete = true;
    return output;
  }, () => idle(stage), {
    keep() {
      if (!complete && (keep || packaged || existsSync(join(stage, name)))) {
        process.stderr.write('Preview retained for inspection in ' + basename(stage) + '\n');
        return true;
      }
      return keep;
    },
  });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const pinned = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages['node_modules/electron'].version;
  const electron = resolve('node_modules/electron/dist');
  const local = existsSync(join(electron, 'electron.exe')) &&
    readFileSync(join(electron, 'version'), 'utf8').trim() === pinned;
  const seven = join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe');
  if (!lstatSync(seven).isFile()) throw new Error('7-Zip is required for portable verification');
  // Checked before the slow packaging step, which this verifier follows.
  if (spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { windowsHide: true }).status !== 0) {
    throw new Error('PowerShell 7 is required for portable verification');
  }
  const verifyOnly = process.argv.includes('--verify-only');
  const output = await packagePreview(resolve('dist'), 'Fetchly-' + version + '-portable-x64.exe',
    dir => command(process.execPath, [resolve('node_modules/electron-builder/cli.js'),
      '--win', 'portable', '--x64', '--publish', 'never', '--config.directories.output=' + dir,
      ...(local ? ['--config.electronDist=' + electron] : [])], dir),
    (exe, dir) => command('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File',
      resolve('scripts/verify-portable-content.ps1'), '-Outer', exe, '-Unpacked', dir, '-SevenZip', seven], dirname(exe)),
    { keep: process.argv.includes('--keep-scratch'), verifyOnly });
  process.stdout.write((verifyOnly ? 'Verified disposable Portable SHA-256 ' : 'Verified local preview ') + output + '\n');
}
