/* global window, document, performance, CanvasRenderingContext2D, Event, setInterval, clearInterval */
import assert from 'node:assert/strict';
import console from 'node:console';
import { command, job, snapshot, switchedOn } from './synthetic.mjs';

const canvas = page => page.locator('canvas.transfer-scene[aria-hidden=true]');
const active = job('current', 'downloading', { speed: 8 * 1024 ** 2, bytesTotal: 1024 ** 3 });
const publish = (page, jobs) => page.evaluate(next => window.fixture.publish(next), snapshot(jobs));

async function instrument(page) {
  await page.addInitScript(() => {
    // Count only the scene, excluding unrelated RAF work and static repaints from frame timings.
    const stats = window.sceneStats = { paints: 0, samples: [] };
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.classList.contains('transfer-scene')) stats.paints++;
      return clear.apply(this, args);
    };
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => request(time => {
      const paints = stats.paints;
      const start = performance.now();
      callback(time);
      if (stats.paints !== paints) stats.samples.push(performance.now() - start);
    });
  });
  await page.reload();
  await canvas(page).waitFor();
  assert.equal(await canvas(page).count(), 1);
  assert.equal(await canvas(page).evaluate(el => el.tabIndex), -1);
  await moving(page);
}

async function waitUntil(page, check, arg) {
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(check, arg)) return;
    await page.waitForTimeout(30);
  }
  assert.fail('Condition did not settle: ' + check);
}

async function moving(page) {
  const start = await page.evaluate(() => window.sceneStats.samples.length);
  await waitUntil(page, n => window.sceneStats.samples.length >= n + 3, start);
}

async function still(page, reason) {
  // Let media-query, layout and visibility notifications reach the renderer first.
  await page.waitForTimeout(100);
  const paints = await page.evaluate(() => window.sceneStats.paints);
  await page.waitForTimeout(160);
  assert.equal(await page.evaluate(() => window.sceneStats.paints), paints, reason);
}

async function visibility(page, state) {
  await page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

// Keep the trace in memory. Print only aggregate timings and a coarse hardware class.
async function trace(page, jobs) {
  return page.evaluate(rows => new Promise(resolve => {
    const stats = window.sceneStats;
    stats.samples.length = 0;
    const paints = stats.paints;
    const start = performance.now();
    let updates = 0;
    const timer = setInterval(() => {
      updates++;
      rows[0] = { ...rows[0], speed: (6 + updates % 5) * 1024 ** 2, bytesDone: updates * 2 * 1024 ** 2 };
      window.fixture.publish({ jobs: [...rows], groups: [] });
      if (updates !== 120) return;
      clearInterval(timer);
      const samples = [...stats.samples].sort((a, b) => a - b);
      const cores = window.navigator.hardwareConcurrency;
      resolve({
        hardware: cores <= 4 ? '1-4 threads' : cores <= 8 ? '5-8 threads' : '9+ threads',
        elapsedMs: Math.round(performance.now() - start), updates,
        paints: stats.paints - paints, frames: samples.length,
        p95ms: samples[Math.ceil(0.95 * samples.length) - 1] ?? null,
      });
    }, 250);
  }), jobs);
}

export async function motion(test) {
  for (const language of ['en', 'ar']) {
    await test({ language, name: 'Scene lifecycle', snapshot: snapshot([active]) }, async page => {
      await instrument(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await still(page, 'OS reduced motion');
      await page.locator('.rail-settings').click();
      assert.ok(await page.locator('.drawer [data-control=motion][aria-checked=false]').isDisabled());
      await page.keyboard.press('Escape');
      await command(page, 'motion');
      await page.locator('.drawer [data-control=motion]:visible').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.drawer').waitFor({ state: 'detached' });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await moving(page);
      await command(page, 'motion');
      await page.locator('[data-control=atlas]').click();
      await still(page, 'App motion off after switching to Atlas');
      assert.equal(await switchedOn(page, 'motion'), false);
      await command(page, 'motion');
      await moving(page);
      await visibility(page, 'hidden');
      await still(page, 'Hidden');
      await visibility(page, 'visible');
      await moving(page);
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await still(page, 'Background window');
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await moving(page);
      await canvas(page).dispatchEvent('contextlost');
      await still(page, 'Context lost');
      assert.match(await page.locator('.strip dd').first().innerText(), /8\.0\s*MB\/s/);
      await canvas(page).dispatchEvent('contextrestored');
      await moving(page);
      await publish(page, [{ ...active, speed: 0 }]);
      await still(page, 'Idle');
      await publish(page, [active]);
      await moving(page);
      await page.getByRole('button', { name: language === 'en' ? 'Settings' : 'الإعدادات', exact: true }).click();
      await page.getByRole('dialog').waitFor();
      await still(page, 'Covered by dialog');
    });
  }
  for (const phase of ['playing', 'held', 'disabled']) {
    await test({ language: 'en', name: 'Clear ' + phase + ' completion flash', snapshot: snapshot([active]) }, async page => {
      await instrument(page);
      // Watch new subscriptions only, after the scene, App and sound session have mounted.
      await page.evaluate(() => {
        const listeners = window.flashListeners = new Set();
        for (const method of ['addEventListener', 'removeEventListener']) {
          const original = document[method].bind(document);
          document[method] = (type, fn, ...args) => {
            if (type === 'visibilitychange') listeners[method === 'addEventListener' ? 'add' : 'delete'](fn);
            return original(type, fn, ...args);
          };
        }
      });
      if (phase !== 'playing') await visibility(page, 'hidden');
      if (phase === 'disabled') await command(page, 'motion');
      await publish(page, [job('current', 'done')]);
      await page.locator('.job [data-action=openFile]').waitFor({ state: 'attached' });
      const flash = page.locator('.job-flash');
      if (phase === 'playing') await flash.waitFor({ state: 'attached' });
      if (phase !== 'disabled') {
        await waitUntil(page, () => window.flashListeners.size === 1);
        await command(page, 'motion');
      }
      await waitUntil(page, () => window.flashListeners.size === 0);
      assert.equal(await flash.count(), 0);
      await page.locator('[data-control=atlas]').click();
      await command(page, 'motion');
      await visibility(page, 'visible');
      await page.waitForTimeout(125);
      assert.equal(await flash.count(), 0, 'Re-enabling motion replayed a completion');
      assert.equal(await page.evaluate(() => window.flashListeners.size), 0);
    });
  }
  const jobs = [active, ...Array.from({ length: 199 }, (_, i) => job('queued-' + i, 'queued'))];
  await test({ language: 'en', name: 'Motion budget, 200 rows, 4 Hz', snapshot: snapshot(jobs) }, async page => {
    await instrument(page);
    assert.equal(await page.locator('.job').count(), 200);
    const on = await trace(page, jobs);
    await command(page, 'motion');
    await still(page, 'Motion off');
    const off = await trace(page, jobs);
    console.log('Scene frame trace', { on, off });
    assert.ok(on.frames > 0 && on.frames <= Math.ceil(on.elapsedMs * 0.03) + 1);
    assert.ok(on.p95ms < 8, 'Scene p95 must stay below 8 ms');
    assert.equal(off.paints, 0);
    assert.equal(off.frames, 0);
  });
}
