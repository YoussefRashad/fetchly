/* global window */
import assert from 'node:assert/strict';
import { command, job, snapshot, switchedOn } from './synthetic.mjs';

const publish = (page, state) => page.evaluate(next => window.fixture.publish(next), snapshot([job('clip', state)]));
const counts = page => page.evaluate(() => [window.testAudio.contexts, window.testAudio.voices]);

// Poll from the harness. Playwright's in-page waitForFunction retries use eval, blocked by the renderer CSP.
async function waitForVoices(page, expected) {
  for (let i = 0; i < 60; i++) {
    const [, voices] = await counts(page);
    if (voices >= expected) break;
    await page.waitForTimeout(40);
  }
  assert.deepEqual(await counts(page), [1, expected]);
}

// Register before the first navigation so even startup regressions cannot open a real audio device.
export function offlineAudio() {
  const audio = window.testAudio = { contexts: 0, voices: 0 };
  window.AudioContext = class {
    constructor() {
      audio.contexts++;
      this.graph = new window.OfflineAudioContext(1, 24000, 48000);
      this.destination = this.graph.destination;
      this.currentTime = 0;
      this.state = 'suspended';
      audio.render = async () => {
        const samples = (await this.graph.startRendering()).getChannelData(0);
        return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
      };
    }
    async resume() { this.state = 'running'; }
    createGain() { return this.graph.createGain(); }
    createOscillator() {
      audio.voices++;
      return this.graph.createOscillator();
    }
    async close() { this.state = 'closed'; }
  };
}

async function prepare(page) {
  assert.ok(await page.evaluate(() => !!window.testAudio), 'Offline audio must be installed on first navigation');
  assert.equal(await switchedOn(page, 'sound'), false);
  assert.deepEqual(await counts(page), [0, 0]);
}

async function remount(page, language) {
  const next = language === 'en' ? 'ar' : 'en';
  await page.getByRole('button', { name: language === 'en' ? 'Settings' : 'الإعدادات', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('select').filter({ has: page.locator('option[value="ar"]') }).selectOption(next);
  await dialog.locator('.dialog-actions .primary').click();
  await page.locator('html[lang="' + next + '"] .urlbar').waitFor();
  assert.equal(await switchedOn(page, 'sound'), true);
}

export async function audio(test) {
  for (const language of ['en', 'ar']) {
    const check = (name, run) => test({ name, language, snapshot: snapshot([job('clip', 'downloading')]) }, run);
    await check('missing audio API allows a fresh gesture to retry', async page => {
      await prepare(page);
      await page.evaluate(() => {
        window.testAudio.Context = window.AudioContext;
        window.AudioContext = undefined;
      });
      await command(page, 'sound');
      const retry = page.locator('.dock-feedback[role=status] [data-action=retrySound]');
      await retry.waitFor();
      assert.equal(await switchedOn(page, 'sound'), false);
      assert.deepEqual(await counts(page), [0, 0]);
      await page.evaluate(() => { window.AudioContext = window.testAudio.Context; });
      await retry.click();
      await retry.waitFor({ state: 'detached' });
      assert.equal(await switchedOn(page, 'sound'), true);
      assert.deepEqual(await counts(page), [1, 0]);
    });
    await check('one quiet completion across views and language', async page => {
      await prepare(page);
      await publish(page, 'done');
      await page.waitForTimeout(550);
      assert.deepEqual(await counts(page), [0, 0], 'Muted completion must not initialize audio');
      await command(page, 'sound');
      assert.equal(await switchedOn(page, 'sound'), true);
      await page.locator('[data-control="atlas"]').click();
      await publish(page, 'downloading');
      await publish(page, 'done');
      await page.locator('[data-control="pulse"]').click();
      await waitForVoices(page, 1);
      await remount(page, language);
      await publish(page, 'done');
      await page.waitForTimeout(550);
      assert.deepEqual(await counts(page), [1, 1]);
      const peak = await page.evaluate(() => window.testAudio.render());
      assert.ok(peak > 0.001 && peak <= 0.05, 'Expected a low, nonzero peak, got ' + peak);
    });
    await check('local pause and resume, mute disconnects scheduled nodes', async page => {
      await prepare(page);
      await command(page, 'sound');
      const action = name => page.getByRole('button', { name, exact: true }).click();
      await action(language === 'en' ? 'Pause' : 'إيقاف مؤقت');
      assert.deepEqual(await counts(page), [1, 0]);
      await publish(page, 'paused');
      await waitForVoices(page, 1);
      await action(language === 'en' ? 'Resume' : 'استئناف');
      await publish(page, 'queued');
      await waitForVoices(page, 2);
      await publish(page, 'done');
      await command(page, 'sound');
      assert.equal(await switchedOn(page, 'sound'), false);
      await page.waitForTimeout(550);
      assert.deepEqual(await counts(page), [1, 2]);
      assert.equal(await page.evaluate(() => window.testAudio.render()), 0);
    });
  }
}
