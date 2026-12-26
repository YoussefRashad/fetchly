// Opt-in Windows check under the shared suite lock. Exercises the actual fallback even on NTFS.
// Use a current supported Node 22/24 to strip types from the engine's source.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { withExperiment } from './experiment.mjs';

if (process.platform !== 'win32') throw new Error('Windows required');

async function loadPublisher() {
  // Resolve the three extensionless imports while loading this module only.
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const sibling = /^(?:\.\.\/|\.\/)(?:naming|reservedDir|systemTool)$/u.test(specifier);
      return nextResolve(sibling ? specifier + '.ts' : specifier, context);
    },
  });
  try {
    return await import('../../src/main/engines/stagePublish.ts');
  } finally {
    hooks.deregister();
  }
}

const { moveStagedFile } = await loadPublisher();
const parent = resolve(import.meta.dirname, '../../.e2e-real');
mkdirSync(parent, { recursive: true });
await withExperiment(parent, 'stage-move', async scratch => {
  const folder = join(scratch, 'd'.repeat(210 - scratch.length - 1));
  const stage = join(folder, '.fetchly-' + randomBytes(12).toString('base64url'));
  const source = join(stage, 'payload.part');
  const target = join(folder, "تجربة & $x% ' [1].mp4");
  mkdirSync(stage, { recursive: true });
  writeFileSync(source, 'whole', { flag: 'wx' });
  await moveStagedFile(source, target, () => true);
  assert.equal(readFileSync(target, 'utf8'), 'whole');
  assert.equal(existsSync(source), false);
  console.log('PASS Windows move into a 210-character folder with a literal Arabic filename');

  writeFileSync(source, 'second', { flag: 'wx' });
  await assert.rejects(moveStagedFile(source, target, () => true));
  assert.equal(readFileSync(target, 'utf8'), 'whole');
  assert.equal(readFileSync(source, 'utf8'), 'second');
  console.log('PASS existing destination and staged file preserved');

  const concurrent = join(folder, 'concurrent.mp4');
  await assert.rejects(moveStagedFile(source, concurrent, () => {
    writeFileSync(concurrent, 'won', { flag: 'wx' });
    return true;
  }), { code: 'EEXIST' });
  assert.equal(readFileSync(concurrent, 'utf8'), 'won');
  assert.equal(readFileSync(source, 'utf8'), 'second');
  console.log('PASS destination created at the final ownership check preserved');
});
