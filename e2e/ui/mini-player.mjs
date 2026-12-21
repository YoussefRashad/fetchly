/* global document, window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const sample = job('movie', 'done', { fileName: 'Night Drive.mp4', title: 'C:/Private/hidden.mp4' });
const other = job('other', 'done');
const more = (page, id = sample.id) => page.locator('[data-queue-id="' + id + '"] [data-action=more]');
const item = page => page.locator('[data-menu-action=play]');
const control = (page, id) => page.locator('[data-player="' + id + '"]');
const video = page => page.locator('.mini-player video');
const frame = page => page.evaluate(() => new Promise(resolve =>
  window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));

// Only this check's page gets a player bridge and a video element without a network loader.
function installMedia(scenario) {
  const ui = window.fixture;
  ui.requests = [];
  ui.sources = [];
  ui.starts = [];
  window.fetchly.dockPlayback = async id => {
    ui.requests.push(id);
    if (id === null) return { ok: true, value: null };
    if (scenario === 'denied') return { ok: false, code: 'badRequest', error: 'SYNTHETIC_IPC_EXCEPTION' };
    if (scenario === 'lost') throw new Error('SYNTHETIC_IPC_EXCEPTION');
    if (scenario === 'late') await new Promise(resolve => { ui.release = resolve; });
    return { ok: true, value: 'fetchly-video://local/' + 'a'.repeat(64) };
  };
  const proto = window.HTMLVideoElement.prototype;
  const fire = (el, name) => el.dispatchEvent(new window.Event(name));
  Object.defineProperties(proto, {
    src: {
      get() { return this.dataset.source ?? ''; },
      set(value) {
        ui.sources.push(value);
        ui.video = this;
        this.dataset.source = value;
        window.queueMicrotask(() => {
          if (!this.src) return;
          fire(this, 'durationchange');
          fire(this, 'loadedmetadata');
        });
      },
    },
    duration: { value: 120 },
    videoWidth: { value: scenario === 'audio' ? 0 : 1280 },
    videoHeight: { value: scenario === 'audio' ? 0 : 720 },
    paused: { value: true, writable: true },
    currentTime: {
      get() { return this.position ?? 0; },
      set(value) {
        this.position = value;
        window.queueMicrotask(() => fire(this, 'timeupdate'));
      },
    },
  });
  proto.play = async function () {
    ui.starts.push(this.muted);
    if (scenario === 'blocked' && ui.starts.length === 1) throw new window.DOMException('Blocked', 'NotAllowedError');
    this.paused = false;
    fire(this, 'play');
    fire(this, 'playing');
  };
  proto.pause = function () {
    this.paused = true;
    fire(this, 'pause');
  };
  proto.removeAttribute = function (name) {
    if (name === 'src') delete this.dataset.source;
    window.Element.prototype.removeAttribute.call(this, name);
  };
  proto.load = function () { if (!this.src) this.released = true; };
}

// Poll in the page without Playwright's eval-based predicate runner under the app CSP.
async function eventually(page, predicate) {
  for (let i = 0; i < 100; i++) {
    if (await page.evaluate(predicate)) return;
    await page.waitForTimeout(20);
  }
  assert.fail('Timed out waiting for player state');
}

async function launch(page, scenario = 'ok') {
  await page.bringToFront();
  await page.evaluate(installMedia, scenario);
  await more(page).press('Shift+F10');
  await item(page).press('Enter');
  await page.locator('.mini-player').waitFor();
  await page.setViewportSize({ width: 424, height: 416 });
  await frame(page);
  assert.equal(await page.evaluate(async () => (await window.fetchly.getDock()).value.mode), 'expanded');
}

async function restored(page, target = more(page)) {
  await page.setViewportSize({ width: 1150, height: 750 });
  await page.locator('.mini-player').waitFor({ state: 'detached' });
  await target.waitFor();
  await frame(page);
  assert.ok(await target.evaluate(el => document.activeElement === el), 'Return focus to the originating control');
  assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
}

async function released(page) {
  await eventually(page, () => window.fixture.requests.at(-1) === null);
  assert.ok(await page.evaluate(() => {
    const { video } = window.fixture;
    return video.paused && !video.src && video.released;
  }), 'Stop playback and unload the source');
}

export async function miniPlayer(check) {
  for (const language of ['en', 'ar']) {
    for (const [view, ext] of [['pulse', 'mp4'], ['atlas', 'webm'], ['library', 'M4V']]) {
      const fileName = 'Night Drive.' + ext;
      const ineligible = [
        job('live', 'downloading', { fileName: 'in-progress.mp4' }),
        job('audio', 'done', { fileName: 'song.m4a', quality: { kind: 'audio', format: 'm4a' } }),
        job('missing', 'done', { fileName: null }),
        job('unsupported', 'done', { fileName: 'movie.mp4.mkv' }),
      ];
      await check({ language, name: view + ' plays completed ' + ext + ' with keyboard controls',
        snapshot: snapshot([{ ...sample, fileName }, ...ineligible]) }, async page => {
        if (view !== 'pulse') await page.locator('[data-control=' + view + ']').click();
        for (const { id } of ineligible) {
          await more(page, id).press('Shift+F10');
          await page.getByRole('menu').waitFor();
          assert.equal(await item(page).count(), 0, id);
          await page.keyboard.press('Escape');
        }
        await launch(page);
        await eventually(page, () => window.fixture.video?.paused === false);
        const player = page.locator('.mini-player');
        assert.ok((await player.innerText()).includes(fileName));
        assert.doesNotMatch(await player.innerHTML(), /Private|example\.invalid|C:\\Example/);
        assert.deepEqual(await page.evaluate(() => window.fixture.starts), [true], 'Autoplay starts muted');
        assert.ok(await player.evaluate(el => [...el.querySelectorAll('button, input, video')].every(node => {
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0 &&
            box.right <= window.innerWidth && box.bottom <= window.innerHeight;
        })), 'Player and controls fit the expanded Dock');
        await control(page, 'play').press('Enter');
        assert.ok(await video(page).evaluate(el => el.paused));
        await control(page, 'seek').press('End');
        assert.equal(await video(page).evaluate(el => el.currentTime), 120);
        await eventually(page, () => document.querySelector('[data-player=seek]').valueAsNumber === 120);
        await control(page, 'seek').press('Home');
        assert.equal(await video(page).evaluate(el => el.currentTime), 0);
        await control(page, 'mute').press('Space');
        assert.equal(await video(page).evaluate(el => el.muted), false);
        await control(page, 'volume').press('End');
        assert.equal(await video(page).evaluate(el => el.volume), 1);
        await control(page, 'play').press('Space');
        assert.equal(await video(page).evaluate(el => el.paused), false);
        await control(page, 'close').press('Enter');
        await restored(page);
        await released(page);
        assert.deepEqual(await page.evaluate(() => window.fixture.requests), [sample.id, null]);
        assert.deepEqual(await page.evaluate(() => window.fixture.sources), ['fetchly-video://local/' + 'a'.repeat(64)]);
      });
    }

    for (const scenario of ['denied', 'lost', 'audio', 'revoked', 'removed']) {
      await check({ language, name: 'Mini Player handles ' + scenario, snapshot: snapshot([sample, other]) }, async page => {
        await launch(page, scenario);
        if (scenario === 'revoked') await video(page).dispatchEvent('error');
        if (scenario === 'removed') await page.evaluate(next => window.fixture.publish(next), snapshot([other]));
        const alert = control(page, 'error');
        await alert.waitFor();
        assert.equal(await alert.getAttribute('role'), 'alert');
        assert.match(await alert.innerText(), language === 'ar' ? /\p{Script=Arabic}/u : /[A-Za-z]/);
        assert.doesNotMatch(await page.locator('.mini-player').innerText(), /fetchly-video|Private|SYNTHETIC_IPC_EXCEPTION/);
        if (scenario === 'denied' || scenario === 'lost') {
          assert.match(await alert.innerText(), language === 'ar' ? /تعذّر/ : /couldn’t open/i);
          assert.deepEqual(await page.evaluate(() => window.fixture.sources), []);
        } else await released(page);
        await control(page, 'close').press('Enter');
        await restored(page, scenario === 'removed' ? page.locator('[data-control=dock]') : more(page));
        assert.deepEqual(await page.evaluate(() => window.fixture.requests.filter(id => id !== null)), [sample.id]);
      });
    }
  }

  const options = { language: 'en', snapshot: snapshot([sample]) };
  await check({ ...options, name: 'Hiding pauses video, showing stays paused and Escape returns focus' }, async page => {
    await launch(page);
    await eventually(page, () => window.fixture.video?.paused === false);
    for (const hidden of [true, false]) {
      await page.evaluate(hidden => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
        document.dispatchEvent(new window.Event('visibilitychange'));
      }, hidden);
      await frame(page);
      assert.ok(await video(page).evaluate(el => el.paused));
    }
    assert.deepEqual(await page.evaluate(() => window.fixture.starts), [true]);
    await control(page, 'play').press('Enter');
    assert.equal(await video(page).evaluate(el => el.paused), false);
    await page.keyboard.press('Escape');
    await restored(page);
    await released(page);
  });
  await check({ ...options, name: 'Blocked autoplay can play on demand and native restore stops playback' }, async page => {
    await launch(page, 'blocked');
    assert.deepEqual(await page.evaluate(() => window.fixture.starts), [true]);
    await control(page, 'play').press('Enter');
    assert.equal(await video(page).evaluate(el => el.paused), false);
    await page.evaluate(() => window.fixture.forceMode('full'));
    await restored(page);
    await released(page);
  });
  await check({ ...options, name: 'Late source after native restore cannot start video' }, async page => {
    await launch(page, 'late');
    await eventually(page, () => !!window.fixture.release);
    await page.evaluate(() => window.fixture.forceMode('full'));
    await restored(page);
    await page.evaluate(() => window.fixture.release());
    await frame(page);
    assert.deepEqual(await page.evaluate(() => window.fixture.sources), []);
    assert.deepEqual(await page.evaluate(() => window.fixture.starts), []);
    assert.equal(await page.evaluate(() => window.fixture.requests.at(-1)), null);
    assert.equal(await page.locator('.mini-player').count(), 0);
  });
}
