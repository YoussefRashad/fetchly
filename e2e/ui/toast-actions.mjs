/* global document, window, requestAnimationFrame */
import assert from 'node:assert/strict';
import { job, group, snapshot } from './synthetic.mjs';

const target = 'target:"[]';
const rows = Array.from({ length: 15 }, (_, index) => job('row-' + index, 'done', { title: 'Same name' }));
const single = state => snapshot([...rows, job(target, state, { title: 'Same name' })]);
const playlist = state => snapshot([...rows, job('member', state, { groupId: group.id, index: 1 })]);
const action = (page, name) => page.locator('.toast [data-toast-action="' + name + '"]');
const commands = page => page.evaluate(() => window.fixture.commands);
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function finish(page, next) {
  await page.evaluate(value => window.fixture.publish(value), next);
  await page.locator('.toast').waitFor();
  assert.equal(await action(page, 'show').count(), 1);
}

export async function toastActions(check) {
  for (const language of ['en', 'ar']) {
    const options = { language, width: 720, height: 480 };
    const batch = state => snapshot(['first', 'second', 'third', 'waiting'].map(id => job(id, state)));
    await check({ ...options, name: 'Consecutive snapshots preserve both completions and hover pauses their expiry',
      snapshot: snapshot([job('one', 'downloading'), job('two', 'downloading')]) }, async page => {
      const first = snapshot([job('one', 'done'), job('two', 'downloading')]);
      const both = snapshot([job('one', 'done'), job('two', 'done')]);
      await page.evaluate(([first, both]) => {
        window.fixture.publish(first);
        window.fixture.publish(both);
      }, [first, both]);
      const titles = page.locator('.toast-text strong');
      await titles.nth(1).waitFor();
      await titles.first().hover();
      await page.waitForTimeout(6300);
      assert.deepEqual(await titles.allTextContents(), ['one', 'two']);
      await page.mouse.move(1, 1);
      await titles.first().waitFor({ state: 'detached', timeout: 9000 });
      assert.equal(await titles.count(), 0);
    });

    await check({ ...options, name: 'A hidden snapshot with no new finish holds only the waiting toast', snapshot: batch('downloading') }, async page => {
      const done = batch('done');
      await page.evaluate(value => window.fixture.publish(value), done);
      const titles = page.locator('.toast-text strong');
      await titles.nth(2).waitFor();
      assert.deepEqual(await titles.allTextContents(), ['first', 'second', 'third']);
      // Deliver the unchanged snapshot before visibilitychange, as can happen on minimize.
      await page.evaluate(value => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        window.fixture.publish(value);
      }, done);
      await titles.first().waitFor({ state: 'detached' });
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new window.Event('visibilitychange'));
      });
      await titles.first().waitFor();
      assert.deepEqual(await titles.allTextContents(), ['waiting']);
    });
    for (const view of ['pulse', 'atlas']) {
      await check({ ...options, name: view + ' toast reveals the exact hidden completion', snapshot: single('downloading') }, async page => {
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        await page.locator('.rail-filters button').nth(1).click();
        await finish(page, single('done'));
        assert.equal(await page.locator('.job').count(), 0);
        const show = action(page, 'show');
        assert.match(await show.getAttribute('aria-label'), language === 'ar' ? /قائمة التنزيلات/ : /Show in queue/);
        if (view === 'atlas') await show.press('Enter');
        else await show.click();
        await settle(page);
        assert.equal(await page.locator('.toast').count(), 0);
        assert.ok(await page.evaluate(id => {
          const focused = document.activeElement;
          const row = focused.closest('.job');
          const box = focused.getBoundingClientRect();
          return row?.dataset.queueId === id && row.hasAttribute('data-toast-target') &&
            box.top >= 0 && box.bottom <= window.innerHeight;
        }, target));
        assert.deepEqual(await commands(page), []);
      });

      await check({ ...options, name: view + ' toast expands a folded playlist', snapshot: playlist('downloading') }, async page => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        const toggle = page.locator('.group .twisty');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        await finish(page, playlist('done'));
        assert.equal(await page.locator('.toast button').count(), 2);
        await action(page, 'show').press('Space');
        await settle(page);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.ok(await toggle.evaluate(el => el === document.activeElement && el.closest('.group-head').hasAttribute('data-toast-target')));
        assert.deepEqual(await commands(page), []);
      });
    }
    await check({ ...options, name: 'toast file actions route by ID and cannot run behind Settings', snapshot: single('downloading') }, async page => {
      await finish(page, single('done'));
      assert.equal(await page.locator('.toast button').count(), 4);
      assert.equal(await page.locator('.toast-text strong').getAttribute('title'), 'Same name');
      assert.equal(await action(page, 'openFile').locator('svg.icon-mirror').count(), 0, 'Media has a play icon');
      await page.locator('.rail-settings').click();
      await page.getByRole('dialog').waitFor();
      await page.locator('.toast button:disabled').nth(3).waitFor({ state: 'attached' });
      await page.keyboard.press('Escape');
      await action(page, 'openFile').click();
      await action(page, 'openFolder').press('Enter');
      assert.deepEqual(await commands(page), [['openFile', target], ['openFolder', target]]);
      await action(page, 'dismiss').click();
      assert.equal(await page.locator('.toast').count(), 0);
      assert.equal((await commands(page)).length, 2);
    });
    const direct = state => snapshot([...rows, job(target, state, { kind: 'file', fileName: 'example.zip', quality: null })]);
    await check({ ...options, name: 'toast reports lost Open and ignores removed jobs', snapshot: direct('downloading') }, async page => {
      await finish(page, direct('done'));
      assert.equal(await action(page, 'openFile').locator('svg.icon-mirror').count(), 1, 'Direct files have an open icon');
      await page.evaluate(() => { window.fixture.outcome = 'reject'; });
      await action(page, 'openFile').click();
      await page.locator('.banner').first().waitFor();
      await page.evaluate(value => window.fixture.publish(value), snapshot(rows));
      await action(page, 'openFolder').click();
      await action(page, 'show').click();
      assert.deepEqual(await commands(page), [['openFile', target]]);
      assert.equal(await page.locator('[data-toast-target]').count(), 0);
    });
  }
}
