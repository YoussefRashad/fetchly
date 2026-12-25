import { expect, it, vi } from 'vitest';
import type { PortableOffer, PortableResult, MaintenanceResult } from '../../src/shared/types';
import { applyUpdates } from '../../src/renderer/src/model/updateFlow';

const offer = { state: 'available', version: '2.0.0' } as const;
function session(portable: PortableOffer, support: boolean, incomplete = false) {
  return {
    checkUpdates: vi.fn(async () => ({ ok: true as const, value: { portable, support, incomplete } })),
    updateComponents: vi.fn(async () => ({ ok: true as const, value: 'updated' as MaintenanceResult })),
    downloadPortable: vi.fn(async () => ({ ok: true as const, value: 'saved' as PortableResult })),
  };
}

it.each(['empty', 'current', 'unknown'] as const)('never downloads on a %s result', async state => {
  const api = session({ state }, false);
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: false, messages: [state === 'unknown' ? 'unknown' : 'current'] });
  expect(api.updateComponents).not.toHaveBeenCalled();
  expect(api.downloadPortable).not.toHaveBeenCalled();
});

it('announces a preview with its version instead of calling the app current, and downloads nothing', async () => {
  const api = session({ state: 'preview', version: '0.1.0-beta.4' }, false);
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: true, messages: [], preview: '0.1.0-beta.4' });
  expect(api.downloadPortable).not.toHaveBeenCalled();
});

it.each([
  ['updated', false, 'updated'],
  ['updated', true, 'partial'],
  ['failed', false, 'failed'],
] as const)('keeps the component result %s (incomplete %s) beside a preview', async (value, incomplete, message) => {
  const api = session({ state: 'preview', version: '0.1.0-beta.4' }, true, incomplete);
  api.updateComponents.mockResolvedValueOnce({ ok: true, value });
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: true, messages: [message], preview: '0.1.0-beta.4' });
});

it('does both parts in order and reports the manual switch', async () => {
  const api = session(offer, true);
  const phases: string[] = [];
  expect(await applyUpdates(api, p => phases.push(p))).toEqual({ available: false, messages: ['saved'] });
  expect(phases).toEqual(['checking', 'updating', 'saving']);
  expect(api.updateComponents).toHaveBeenCalledTimes(1);
  expect(api.downloadPortable).toHaveBeenCalledTimes(1);
});

it.each(['cancelled', 'exists', 'failed', 'unavailable'] as const)('preserves the offer after %s', async value => {
  const api = session(offer, false);
  api.downloadPortable.mockResolvedValueOnce({ ok: true, value });
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: true, messages: [value] });
  expect(api.updateComponents).not.toHaveBeenCalled();
});

it('keeps a successful save visible alongside a partial failure', async () => {
  const api = session(offer, true);
  api.updateComponents.mockResolvedValueOnce({ ok: true, value: 'busy' });
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: true, messages: ['saved', 'busy'] });
});

it('never labels a partial check current and still applies known updates', async () => {
  const api = session({ state: 'empty' }, true, true);
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: false, messages: ['partial'] });
  expect(api.updateComponents).toHaveBeenCalledTimes(1);
});

it.each([
  ['empty', false, 'current'],
  ['current', true, 'unknown'],
  ['unknown', false, 'unknown'],
] as const)('does not claim an install when all candidates are skipped (%s, incomplete %s)', async (state, incomplete, message) => {
  const api = session({ state }, true, incomplete);
  api.updateComponents.mockResolvedValueOnce({ ok: true, value: 'current' });
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: false, messages: [message] });
});

it('never retries lost replies or leaks error details', async () => {
  const api = session(offer, true);
  api.checkUpdates.mockRejectedValueOnce(Error('private'));
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: false, messages: ['unknown'] });
  expect(api.updateComponents).not.toHaveBeenCalled();
  api.updateComponents.mockRejectedValueOnce(Error('private'));
  api.downloadPortable.mockRejectedValueOnce(Error('private'));
  expect(await applyUpdates(api, vi.fn())).toEqual({ available: true, messages: ['failed'] });
  expect(api.updateComponents).toHaveBeenCalledTimes(1);
});
