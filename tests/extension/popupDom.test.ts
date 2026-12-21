import { afterEach, expect, it, vi } from 'vitest';
import { flush } from './clock';

class Control {
  value = '';
  hidden = false;
  listeners = new Map<string, (event: { preventDefault(): void }) => void>();
  setAttribute() {}
  appendChild() {}
  append() {}
  focus() {}
  addEventListener(type: string, fn: (event: { preventDefault(): void }) => void) { this.listeners.set(type, fn); }
  fire(type: string) { this.listeners.get(type)!({ preventDefault() {} }); }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('preserves an unsubmitted draft across a status refresh and clears it on submission', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const controls = new Map<string, Control>();
  const control = (id: string) => {
    if (!controls.has(id)) controls.set(id, new Control());
    return controls.get(id)!;
  };
  vi.stubGlobal('document', {
    documentElement: {}, getElementById: control, createElement: () => new Control(), createElementNS: () => new Control(),
  });
  const sendMessage = vi.fn(async () => ({ state: 'notPaired', paired: false }));
  vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'en' }, runtime: { sendMessage } });
  const popup = '../../extension/src/popup';
  await import(/* @vite-ignore */ popup);
  await flush();
  expect(control('pair-form').hidden).toBe(false);
  control('code').value = 'draft';
  control('check-again').fire('click');
  await flush();
  expect(control('pair-form').hidden).toBe(false);
  expect(control('code').value).toBe('draft');
  control('pair-form').fire('submit');
  expect(control('code').value).toBe('');
  expect(sendMessage).toHaveBeenCalledTimes(3);
  await flush();
});
