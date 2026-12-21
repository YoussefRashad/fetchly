/* global window, getComputedStyle, document, Storage */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const drawer = page => page.locator('.dialog.drawer');
const open = async page => {
  await page.locator('.rail-settings').click();
  await drawer(page).waitFor();
};
const close = async page => {
  await page.keyboard.press('Escape');
  await drawer(page).waitFor({ state: 'detached' });
};
const save = page => drawer(page).locator('.dialog-actions .primary').click();
const option = (page, value) => drawer(page).locator('[data-studio-option="' + value + '"]');
const styles = page => page.locator('.app').evaluate(app => ({
  accent: getComputedStyle(app).getPropertyValue('--accent'),
  background: getComputedStyle(app).backgroundImage,
  filter: getComputedStyle(app.querySelector('.frame .transfer-scene')).filter,
}));
const audio = page => page.evaluate(() => [window.testAudio.contexts, window.testAudio.voices]);

function ratio(a, b) {
  function luminance(rgb) {
    const [r, g, b] = rgb.match(/\d+/g).map(value => {
      const x = Number(value) / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export async function registerStudio(check) {
  for (const language of ['en', 'ar']) {
    const run = (name, task) => check({ name, language, snapshot: snapshot([job('sample', 'downloading')]),
      width: 720, height: 480 }, task);
    await run('Studio live preview, cancellation, reload and reset in reduced motion', async page => {
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
      const initial = await styles(page);
      await open(page);
      assert.equal(await drawer(page).locator('.studio').evaluate(el =>
        el.scrollWidth <= el.clientWidth && document.documentElement.dir === getComputedStyle(el).direction), true);
      for (const key of ['plum', 'dots', 'ember', 'glass']) {
        await option(page, key).press('Space');
        assert.equal(await option(page, key).getAttribute('aria-pressed'), 'true');
      }
      const draft = await styles(page);
      for (const key of Object.keys(initial)) assert.notEqual(draft[key], initial[key]);
      assert.deepEqual(await audio(page), [0, 0]);
      await close(page);
      assert.deepEqual(await styles(page), initial);
      await open(page);
      for (const key of ['plum', 'dots', 'ember', 'glass']) await option(page, key).click();
      await save(page);
      await drawer(page).waitFor({ state: 'detached' });
      assert.deepEqual(await styles(page), draft);
      await page.reload();
      await page.locator('.frame .transfer-scene').waitFor({ state: 'attached' });
      assert.deepEqual(await styles(page), draft);
      await open(page);
      assert.equal(await option(page, 'glass').getAttribute('aria-pressed'), 'true');
      await drawer(page).locator('[data-studio-reset]').click();
      assert.deepEqual(await styles(page), initial);
      await close(page);
      assert.deepEqual(await styles(page), draft);
      await open(page);
      await drawer(page).locator('[data-studio-reset]').click();
      await save(page);
      await drawer(page).waitFor({ state: 'detached' });
      assert.deepEqual(await styles(page), initial);
    });
    await run('Sound packs require explicit session activation and never persist it', async page => {
      await open(page);
      const toggle = drawer(page).locator('[data-studio-sound]');
      const preview = name => drawer(page).locator('[data-studio-cue="' + name + '"]');
      await option(page, 'wood').click();
      assert.equal(await preview('finish').isDisabled(), true);
      assert.deepEqual(await audio(page), [0, 0]);
      await toggle.click();
      assert.deepEqual(await audio(page), [1, 0]);
      for (const cue of ['pause', 'resume', 'finish']) await preview(cue).click();
      assert.deepEqual(await audio(page), [1, 3]);
      await toggle.click();
      assert.ok(await preview('pause').isDisabled());
      assert.equal(await page.evaluate(() => window.testAudio.render()), 0);
      await toggle.click();
      await save(page);
      await drawer(page).waitFor({ state: 'detached' });
      await page.reload();
      await open(page);
      assert.equal(await option(page, 'wood').getAttribute('aria-pressed'), 'true');
      assert.ok(await preview('finish').isDisabled());
      assert.deepEqual(await audio(page), [0, 0]);
    });
    await run('Studio accent contrast in both color schemes and forced colors fallback', async page => {
      await open(page);
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        for (const name of ['blue', 'teal', 'plum']) {
          const selected = option(page, name);
          await selected.click();
          for (const node of [selected, drawer(page).locator('.primary')]) {
            const colors = await node.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
            assert.ok(ratio(...colors) >= 4.5, name + ' text on ' + colorScheme);
          }
        }
      }
      await page.emulateMedia({ forcedColors: 'active' });
      assert.equal(await drawer(page).locator('.studio-sample').isVisible(), false);
      assert.match(await option(page, 'plum').evaluate(el => getComputedStyle(el).textDecorationLine), /underline/);
    });
    await run('Saved pack drives completion and the offline graph never overlaps voices', async page => {
      await page.evaluate(() => {
        const graph = window.testAudio;
        graph.pitches = [];
        graph.live = 0;
        graph.peak = 0;
        const create = window.AudioContext.prototype.createOscillator;
        window.AudioContext.prototype.createOscillator = function () {
          const voice = create.call(this);
          const set = voice.frequency.setValueAtTime.bind(voice.frequency);
          voice.frequency.setValueAtTime = (pitch, time) => {
            graph.pitches.push(pitch);
            return set(pitch, time);
          };
          const disconnect = voice.disconnect.bind(voice);
          voice.disconnect = () => { graph.live--; disconnect(); };
          graph.peak = Math.max(graph.peak, ++graph.live);
          return voice;
        };
      });
      await open(page);
      await drawer(page).locator('[data-studio-sound]').click();
      const preview = drawer(page).locator('[data-studio-cue=finish]');
      for (const pack of ['classic', 'glass', 'wood']) {
        await option(page, pack).click();
        await preview.click();
      }
      await save(page);
      await drawer(page).waitFor({ state: 'detached' });
      await page.evaluate(next => window.fixture.publish(next), snapshot([job('sample', 'done')]));
      for (let retry = 0; retry < 50 && (await audio(page))[1] < 4; retry++) await page.waitForTimeout(30);
      const pitches = await page.evaluate(() => window.testAudio.pitches);
      assert.equal(pitches.length, 4);
      assert.equal(new Set(pitches.slice(0, 3)).size, 3);
      assert.equal(pitches[3], pitches[2]);
      await page.locator('[data-control=sound]').click();
      assert.deepEqual(await page.evaluate(() => [window.testAudio.live, window.testAudio.peak]), [0, 1]);
    });
    await run('A rejected settings save never persists the Studio draft', async page => {
      await open(page);
      await option(page, 'teal').click();
      await drawer(page).locator('input[type=number]').first().fill('4');
      await page.evaluate(() => { window.fetchly.setSettings = async () => ({ ok: false, error: 'network error' }); });
      await save(page);
      await drawer(page).locator('.error[role=alert]').waitFor();
      await close(page);
      await open(page);
      assert.equal(await option(page, 'blue').getAttribute('aria-pressed'), 'true');
    });
    await run('Blocked Studio writes explain partial save and keep cancellation available', async page => {
      const initial = await styles(page);
      await open(page);
      await option(page, 'teal').click();
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error(); }; });
      await save(page);
      await drawer(page).locator('.error[role=alert]').waitFor();
      await close(page);
      assert.deepEqual(await styles(page), initial);
    });
  }
}
