import { expect, it, vi } from 'vitest';
import { a5Extras, killThenSweep, resolverProbe } from '../../src/main/logins/wiring';
import { createOneShot } from '../../src/main/logins/oneShot';
import { makeJob } from '../helpers';
import { cookie } from './fixtures';

it('C31 composes held cookies and stored headers', () => {
  const store = createOneShot();
  store.hold('j', [cookie]);
  expect(a5Extras(store)(makeJob({ id: 'j', oneShotLogin: true, userAgent: 'Test' })))
    .toStrictEqual({ referer: null, userAgent: 'Test', cookies: { origin: 'oneShot', cookies: [cookie] } });
});
it('C31 maps all four combinations of resolver options without extra keys', async () => {
  const exe = { command: 'fake', prefixArgs: [] };
  const deps = { exe: vi.fn(() => exe), probeUrl: vi.fn(), fetch: vi.fn(), cookieFiles: { write: vi.fn(), remove: vi.fn(), sweep: vi.fn() } };
  const headers = { referer: null, userAgent: null };
  const signal = new AbortController().signal;
  for (const signIn of [undefined, { cookies: [cookie], tools: 'chain' as const }]) {
    for (const acceptFinalUrl of [undefined, () => false]) {
      const result = { kind: 'file', size: 0, fileName: 'file', resumable: false };
      deps.probeUrl.mockResolvedValueOnce(result);
      expect(await resolverProbe(deps)('url', headers, signal, acceptFinalUrl, signIn)).toBe(result);
      expect(deps.probeUrl.mock.lastCall).toStrictEqual(['url', exe, deps.fetch, 30000, {
        headers, signal, ...(acceptFinalUrl && { acceptFinalUrl }), ...(signIn && { signIn, cookieFiles: deps.cookieFiles }),
      }]);
    }
  }
});
it('C31 sweeps once after confirmed cleanup only', async () => {
  for (const answer of [false, true]) {
    const sweep = vi.fn();
    let finish!: (v: boolean) => void;
    const pending = killThenSweep(() => new Promise<boolean>(resolve => { finish = resolve; }), sweep)();
    expect(sweep).not.toHaveBeenCalled();
    finish(answer);
    await expect(pending).resolves.toBe(answer);
    expect(sweep).toHaveBeenCalledTimes(Number(answer));
  }
  const e = new Error('kill failed');
  const sweep = vi.fn();
  await expect(killThenSweep(() => Promise.reject(e), sweep)()).rejects.toBe(e);
  expect(sweep).not.toHaveBeenCalled();
});
