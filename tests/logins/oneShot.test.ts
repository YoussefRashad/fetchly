import { expect, it } from 'vitest';
import { ExtrasError } from '../../src/main/engines/engine';
import { SIGN_IN_NOT_KEPT } from '../../src/main/extras';
import { createOneShot, oneShotSignIn } from '../../src/main/logins/oneShot';
import { makeJob } from '../helpers';
import { cookie } from './fixtures';

it('C21 copies, freezes and replaces each held set independently', () => {
  const store = createOneShot();
  expect(store).not.toHaveProperty('clear');
  const input = [{ ...cookie }];
  store.hold('first', input);
  input[0]!.value = 'changed';
  input.length = 0;
  const kept = store.get('first');
  expect(kept).toStrictEqual([cookie]);
  expect(Object.isFrozen(kept)).toBe(true);
  store.hold('first', []);
  expect(store.get('first')).toEqual([]);
  expect(store.get('other')).toBeNull();
});
it('C21 retains only present jobs whose state is not done, including failed jobs', () => {
  const store = createOneShot();
  const jobs = (['queued', 'probing', 'downloading', 'merging', 'paused', 'failed', 'skipped', 'done'] as const)
    .map(state => makeJob({ id: state, state }));
  for (const id of [...jobs.map(j => j.id), 'removed']) store.hold(id, [cookie]);
  store.retain(jobs);
  for (const job of jobs) expect(store.get(job.id)).toEqual(job.state === 'done' ? null : [cookie]);
  expect(store.get('removed')).toBeNull();
});
it('C22 uses only held sign-in for the requested job', () => {
  const store = createOneShot();
  const step = oneShotSignIn(store);
  store.hold('a', [cookie]);
  expect(step(makeJob({ id: 'a' }))).toBeNull();
  expect(step(makeJob({ id: 'a', oneShotLogin: true }))).toStrictEqual({ origin: 'oneShot', cookies: [cookie] });
  for (const groupId of [null, 'group']) {
    const missing = () => step(makeJob({ id: 'b', oneShotLogin: true, groupId }));
    expect(missing).toThrow(ExtrasError);
    expect(missing).toThrow(SIGN_IN_NOT_KEPT);
  }
});
