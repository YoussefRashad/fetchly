/* global window */
import assert from 'node:assert/strict';
import { snapshot } from './synthetic.mjs';

export async function linkChecks(check) {
  for (const language of ['en', 'ar']) {
    await check({ name: 'A rejected link check unlocks retry and a delayed sheet returns to its actual opener', language, snapshot: snapshot() }, async page => {
      const input = page.locator('.urlbar input');
      const url = 'https://example.invalid/retry';
      await input.fill(url);
      await input.press('Enter');
      await page.evaluate(() => window.fixture.settle('reject'));
      const error = page.locator('.urlbar [role=alert]');
      await error.waitFor();
      assert.match(await error.innerText(), language === 'ar' ? /حاول مرة أخرى/ : /Try again/);
      assert.equal(await input.inputValue(), url);
      assert.ok(await page.locator('.urlbar button[type=submit]').isEnabled());
      await input.press('Enter');
      const opener = page.locator('.rail-filters button').nth(1);
      await opener.focus();
      await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Retry', thumbnail: null, heights: [720] }));
      await page.locator('.dialog.sheet h2:focus').waitFor();
      assert.equal(await error.count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('.rail-filters button:focus').waitFor();
      assert.ok(await opener.evaluate(el => el.matches(':focus')));
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [url, url]);
      assert.deepEqual(await page.evaluate(() => window.fixture.adds), []);
    });
    for (const [requested, finalChoice] of [['audio:mp3', 'audio:mp3'], ['max:720', 'max:720'], ['max:2160', 'best']]) {
      await check({ name: 'Early quality preference ' + requested, language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
        const input = page.locator('.urlbar input');
        const add = page.locator('.urlbar button[type=submit]');
        const surface = () => add.evaluate(el => window.getComputedStyle(el).backgroundColor);
        assert.ok(await add.isDisabled());
        const empty = await surface();
        await input.fill('https://youtu.be/AbC0123_X-y');
        assert.ok(await add.isEnabled());
        const ready = await surface();
        assert.notEqual(ready, empty);
        await input.press('Enter');
        const choice = page.locator('.probe-preview select');
        await choice.waitFor({ timeout: 900 });
        assert.notEqual(await surface(), empty);
        assert.notEqual(await surface(), ready);
        assert.ok(await add.evaluate(el => {
          const state = window.getComputedStyle(el);
          return state.backgroundColor === 'rgba(0, 0, 0, 0)' && state.borderColor === 'rgba(0, 0, 0, 0)';
        }));
        assert.ok(await page.locator('.probe-preview button').isEnabled());
        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await add.evaluate(el => window.getComputedStyle(el, '::before').animationName), 'none');
        await choice.selectOption(requested);
        assert.equal(await choice.inputValue(), requested);
        assert.equal(await page.locator('.urlbar button[type=submit] .icon').count(), 0);
        assert.ok(await page.locator('.urlbar button[type=submit]').isDisabled());
        assert.ok(await choice.evaluate(el => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= window.innerWidth));
        assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
        await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Verified', thumbnail: null, heights: [720] }));
        const confirmed = page.locator('.dialog.sheet select');
        assert.equal(await confirmed.inputValue(), finalChoice);
        assert.equal(await confirmed.locator('option[value="max:2160"]').count(), 0);
        assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
        await page.keyboard.press('Escape');
        await input.fill('https://example.invalid/doc.zip');
        await input.press('Enter');
        await page.locator('.probe-preview').waitFor();
        assert.equal(await choice.count(), 0);
      });
    }
    for (const outcome of ['close', 'language', 'cancel']) {
      await check({ name: 'Pending quality across Settings ' + outcome, language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
        await page.evaluate(() => {
          window.fixture.stopped = [];
          window.fixture.previews = [];
          window.fetchly.previewProbe = async id => {
            window.fixture.previews.push(id);
            return { title: 'Preview before Settings', thumbnail: null };
          };
          window.fetchly.cancelProbe = async id => {
            window.fixture.stopped.push(id);
            return { ok: true, value: null };
          };
        });
        const input = page.locator('.urlbar input');
        const choice = page.locator('.probe-quality select');
        const url = 'https://youtu.be/AbC0123_X-y';
        await input.fill(url);
        await input.press('Enter');
        await choice.selectOption('audio:mp3');
        await page.locator('.probe-preview').getByText('Preview before Settings').waitFor();
        await page.locator('.rail-settings').click();
        const drawer = page.locator('.dialog.drawer');
        await drawer.waitFor();
        const next = language === 'en' ? 'ar' : 'en';
        await drawer.locator('select').first().selectOption(next);
        if (outcome === 'close') await page.keyboard.press('Escape');
        else await drawer.locator('.dialog-actions .primary').click();
        await drawer.waitFor({ state: 'detached' });
        await page.locator('html[lang="' + (outcome === 'close' ? language : next) + '"]').waitFor();
        assert.equal(await choice.inputValue(), 'audio:mp3');
        assert.ok(await page.locator('.urlbar button[type=submit]').isDisabled());
        await input.press('Enter');
        assert.deepEqual(await page.evaluate(() => window.fixture.probes), [url]);
        assert.deepEqual(await page.evaluate(() => window.fixture.stopped), []);
        const cancel = page.locator('.probe-preview button');
        assert.ok(await cancel.isEnabled());
        if (outcome === 'cancel') {
          await cancel.click();
          await page.locator('.probe-preview').waitFor({ state: 'detached' });
          const [stopped, previews] = await page.evaluate(() => [window.fixture.stopped, window.fixture.previews]);
          assert.equal(stopped.length, 1);
          assert.deepEqual(stopped, previews);
        }
        await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Verified', thumbnail: null, heights: [720] }));
        const add = page.locator('.dialog.sheet');
        if (outcome === 'cancel') {
          await page.waitForTimeout(80);
          assert.equal(await add.count(), 0);
          assert.equal(await input.inputValue(), url);
          assert.ok(await page.locator('.urlbar button[type=submit]').isEnabled());
        } else {
          assert.equal(await add.locator('select').inputValue(), 'audio:mp3');
          await add.locator('.dialog-actions .primary').click();
          await add.waitFor({ state: 'detached' });
          assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.quality)), [{ kind: 'audio', format: 'mp3' }]);
        }
      });
    }
    await check({ name: 'A cancelled preference stays with its original link', language, snapshot: snapshot() }, async page => {
      const input = page.locator('.urlbar input');
      const choice = page.locator('.probe-quality select');
      await input.fill('https://youtu.be/AbC0123_X-y');
      await input.press('Enter');
      await choice.selectOption('audio:mp3');
      await page.keyboard.press('Escape');
      await choice.waitFor({ state: 'detached' });
      await input.fill('https://youtu.be/YxC0123_X-y');
      await input.press('Enter');
      await choice.waitFor();
      assert.equal(await choice.inputValue(), 'best');
      await choice.selectOption('max:720');
      await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Old', thumbnail: null, heights: [360] }));
      assert.equal(await choice.inputValue(), 'max:720');
      assert.equal(await page.locator('.dialog.sheet').count(), 0);
      await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'New', thumbnail: null, heights: [720] }));
      const add = page.locator('.dialog.sheet');
      await add.getByText('New', { exact: true }).waitFor();
      assert.equal(await add.locator('select').inputValue(), 'max:720');
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
    });
    for (const outcome of ['cancel', 'escape', 'ready', 'offline']) {
      await check({ name: 'Progressive link check ' + outcome, language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
        await page.evaluate(outcome => {
          window.fixture.stopped = [];
          window.fetchly.previewProbe = async () => {
            if (outcome === 'offline') throw Error('SYNTHETIC_IPC_EXCEPTION');
            return { title: 'Early preview', thumbnail: null };
          };
          window.fetchly.cancelProbe = async id => {
            window.fixture.stopped.push(id);
            return { ok: true, value: null };
          };
        }, outcome);
        const link = 'https://www.youtube.com/watch?v=AbC0123_X-y';
        const input = page.locator('.urlbar input');
        const panel = page.locator('.probe-preview');
        await input.fill(link);
        await input.press('Enter');
        await panel.waitFor({ timeout: 900 });
        if (outcome !== 'offline') await panel.getByText('Early preview').waitFor();
        assert.doesNotMatch(await panel.innerText(), /AbC0123/);
        assert.equal(await page.locator('.dialog.sheet').count(), 0);
        const cancelled = outcome === 'cancel' || outcome === 'escape';
        if (outcome === 'cancel') await panel.getByRole('button').click();
        if (outcome === 'escape') await page.keyboard.press('Escape');
        if (cancelled) {
          await panel.waitFor({ state: 'detached' });
          assert.equal(await input.inputValue(), link);
          assert.ok(await page.locator('.urlbar button[type=submit]').isEnabled());
          assert.equal(await page.evaluate(() => window.fixture.stopped.length), 1);
        }
        await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Verified title', thumbnail: null, heights: [720] }));
        await panel.waitFor({ state: 'detached' });
        if (cancelled) {
          await page.waitForTimeout(80);
          assert.equal(await page.locator('.dialog.sheet').count(), 0);
        } else {
          await page.locator('.dialog.sheet').getByText('Verified title').waitFor();
          assert.equal(await page.evaluate(() => window.fixture.stopped.length), 0);
        }
        assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
      });
    }
  }
}
