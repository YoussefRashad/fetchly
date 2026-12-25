import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { startAria2 } from '../../src/main/engines/file';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));

it('Quit interrupts the first aria2 RPC and waits for the pending child to close', async () => {
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, kill: vi.fn(() => true) });
  spawn.mockReturnValue(child);
  const response = Promise.withResolvers<Response>();
  const request = vi.fn((_url: string, init: RequestInit) => {
    init.signal?.addEventListener('abort', () => response.reject(new Error('aborted')), { once: true });
    return response.promise;
  });
  vi.stubGlobal('fetch', request);
  const controller = new AbortController();
  const dir = mkdtempSync(join(tmpdir(), 'fetchly-aria2-start-'));
  let finished = false;
  const startup = startAria2('fake', dir, controller.signal).then(() => 'ready', () => 'stopped')
    .finally(() => { finished = true; });
  try {
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    controller.abort();
    await vi.waitFor(() => expect(child.kill).toHaveBeenCalledOnce());
    expect(finished).toBe(false);
    child.emit('close');
    expect(await startup).toBe('stopped');
    expect(request).toHaveBeenCalledOnce();
  } finally {
    response.resolve(Response.json({ result: 'ok' }));
    child.emit('close');
    await startup;
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
});
