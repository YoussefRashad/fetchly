// Run with npx vitest bench --run tests/jobs/recovery.bench.ts --reporter verbose.
// Measure queue reconstruction and first admission in isolation from tools and JSON writes.
import { tmpdir } from 'node:os';
import { test } from 'vitest';
import { Queue } from '../../src/main/jobs/queue';
import { Store } from '../../src/main/jobs/store';
import { makeJob, makeSettings } from '../helpers';

const dir = tmpdir();
const store = new Store(dir, dir);
store.saveSnapshot = () => undefined;
const engine = {
  on() {},
  start() {},
  async stop() {},
  async discard() {},
  async setRateLimit() { return true; },
};

for (const size of [1000, 5000]) {
  for (const conflicts of [false, true]) {
    const jobs = Array.from({ length: size }, (_, i) => {
      const name = conflicts && i % 2 ? `Clip ${i - 1}.f137` : `Clip ${i}`;
      return makeJob({ dir, baseName: name });
    });
    test(`${size} ${conflicts ? 'paired overlaps' : 'distinct names'}`, async ({ bench }) => {
      await bench('restore', () => {
        new Queue({
          media: engine, file: engine, initial: { jobs, groups: [] }, store,
          extrasFor: () => null, straysCleared: true, settings: makeSettings(),
        });
      }).run({ iterations: 3, time: 0, warmupIterations: 1, warmupTime: 0 });
    }, 60000);
  }
}
