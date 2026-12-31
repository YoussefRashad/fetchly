/* global document, window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const done = job('complete', 'done');
const active = job('active', 'downloading');
const fixture = snapshot([done, active]);
const focused = node => node.evaluate(el => el === document.activeElement);
const commands = page => page.evaluate(() => window.fixture.commands);
const more = page => page.locator('[data-queue-id="complete"] [data-action="more"]');
const menu = page => page.getByRole('menu');
const item = (page, id) => page.locator('[data-menu-action="' + id + '"]');

async function fits(page) {
  await menu(page).waitFor();
  // Chromium delivers viewport resize on the next animation frame.
  await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
  assert.ok(await menu(page).evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight &&
      el.scrollWidth <= el.clientWidth && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 12));
  }), 'Menu stays visible above clipped rows, including at the window edge');
}

export async function fileMenu(check) {
  for (const language of ['en', 'ar']) {
    for (const view of ['pulse', 'atlas', 'library']) {
      const playlist = job('fourth', 'paused', { groupId: 'playlist', index: 1 });
      const jobs = [active, job('two', 'downloading'), job('three', 'downloading'), playlist, done,
        job('error', 'failed'), job('hidden', 'skipped')];
      await check({ name: view + ' follows a playlist entry without a command', language, snapshot: snapshot(jobs) }, async page => {
        if (view !== 'pulse') await page.locator('[data-control=' + view + ']').click();
        const trigger = id => page.locator('[data-queue-id="' + id + '"] [data-action=more]');
        for (const id of ['complete', 'error', 'hidden']) {
          if (!await trigger(id).count()) continue;
          await trigger(id).click();
          assert.equal(await item(page, 'follow').count(), 0);
          await page.keyboard.press('Escape');
        }
        const button = trigger('fourth');
        if (!await button.count()) await page.locator('.group-head .twisty').first().click();
        await button.press('Shift+F10');
        await fits(page);
        assert.equal(await item(page, 'follow').count(), 1);
        await item(page, 'follow').press('Enter');
        await page.locator('.fd-shell[data-following=true]').waitFor();
        await page.locator('.fd-open').press('Enter');
        await button.waitFor();
        assert.ok(await focused(button));
        assert.deepEqual(await commands(page), []);
      });
    }
    const others = Array.from({ length: 36 }, (_, i) => job('busy' + i, 'downloading'));
    await check({ name: 'Library reveals the followed row after it moves to completed', language,
      width: 720, height: 480, snapshot: snapshot([active, ...others]) }, async page => {
      await page.locator('[data-control=library]').click();
      const trigger = page.locator('[data-queue-id=active] [data-action=more]');
      await trigger.press('Shift+F10');
      await item(page, 'follow').press('Enter');
      await page.locator('.fd-shell[data-following=true]').waitFor();
      await page.setViewportSize({ width: 320, height: 94 });
      await page.evaluate(next => window.fixture.publish(next), snapshot([{ ...active, state: 'done' }, ...others]));
      await page.locator('.fd-open').press('Enter');
      await page.setViewportSize({ width: 720, height: 480 });
      await page.evaluate(() => new Promise(r => window.requestAnimationFrame(() => window.requestAnimationFrame(r))));
      assert.ok(await focused(trigger));
      assert.ok(await trigger.evaluate(el => {
        const bounds = el.closest('.library-scroll').getBoundingClientRect();
        const button = el.getBoundingClientRect();
        return button.top >= bounds.top && button.bottom <= bounds.bottom + 1;
      }), 'Restored keyboard focus must be visible');
    });
    const options = { language, width: 720, height: 480, snapshot: fixture };
    for (const view of ['pulse', 'atlas']) {
      await check({ ...options, name: view + ' row context menu, viewport clamp and outside dismissal' }, async page => {
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        const row = page.locator('[data-queue-id="complete"]');
        const box = await row.boundingBox();
        assert.ok(box);
        await row.click({ button: 'right', position: { x: language === 'ar' ? 8 : box.width - 8, y: box.height - 5 } });
        await fits(page);
        await page.setViewportSize({ width: 680, height: 420 });
        await fits(page);
        // The menu may cover the middle of the field at this size, so click its first letters.
        const field = await page.locator('.urlbar input').boundingBox();
        await page.locator('.urlbar input').click({ position: { x: language === 'ar' ? field.width - 6 : 6, y: field.height / 2 } });
        await menu(page).waitFor({ state: 'detached' });
        assert.ok(await focused(page.locator('.urlbar input')));
        assert.deepEqual(await commands(page), []);
      });
    }
    await check({ ...options, name: 'menu keyboard navigation, wrapping, focus and cancellation' }, async page => {
      const opener = more(page);
      await opener.press('Shift+F10');
      await fits(page);
      const items = menu(page).getByRole('menuitem');
      assert.ok(await focused(items.first()));
      await page.keyboard.press('ArrowUp');
      assert.ok(await focused(items.last()));
      await page.keyboard.press('ArrowDown');
      assert.ok(await focused(items.first()));
      await page.keyboard.press('End');
      assert.ok(await focused(items.last()));
      await page.keyboard.press('Home');
      assert.ok(await focused(items.first()));
      await page.keyboard.press('Escape');
      assert.ok(await focused(opener));
      await opener.press('Enter');
      await item(page, 'removeWithFile').press('Enter');
      await page.getByRole('alertdialog').waitFor();
      assert.equal(await menu(page).count(), 0);
      await page.keyboard.press('Escape');
      await page.getByRole('alertdialog').waitFor({ state: 'detached' });
      assert.ok(await focused(opener));
      await opener.click();
      await fits(page);
      await page.keyboard.press('Tab');
      await menu(page).waitFor({ state: 'detached' });
      await opener.click();
      await fits(page);
      assert.ok(await opener.evaluate(button => {
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }), 'The full video action menu leaves the trigger clickable');
      await opener.click();
      await menu(page).waitFor({ state: 'detached' });
      await opener.press('Space');
      await fits(page);
      await page.evaluate(() => window.dispatchEvent(new window.Event('blur')));
      await menu(page).waitFor({ state: 'detached' });
      assert.deepEqual(await commands(page), []);
    });
    await check({ ...options, width: 1120, height: 650, name: 'scrolling the queue dismisses the menu without running a command',
      snapshot: snapshot([done, ...Array.from({ length: 18 }, (_, i) => job('item' + i, 'paused'))]) }, async page => {
      await more(page).click();
      await fits(page);
      await page.evaluate(() => { document.querySelector('main').scrollTop += 180; });
      await menu(page).waitFor({ state: 'detached' });
      assert.deepEqual(await commands(page), []);
    });
    await check({ ...options, name: 'a stale action menu cannot delete a new target', }, async page => {
      await more(page).press('Space');
      await item(page, 'removeWithFile').focus();
      await page.evaluate(next => window.fixture.publish(next), snapshot([{ ...done, fileName: 'replacement.mp4' }, active]));
      await menu(page).waitFor({ state: 'detached' });
      assert.equal(await page.getByRole('alertdialog').count(), 0);
      assert.deepEqual(await commands(page), []);
    });
    await check({ ...options, name: 'file menu targets the right transfer once and closes on row removal' }, async page => {
      const row = page.locator('[data-queue-id="active"]');
      await row.locator('.job-name').click({ button: 'right' });
      assert.equal(await item(page, 'removeWithFile').count(), 0);
      await item(page, 'pause').click();
      await menu(page).waitFor({ state: 'detached' });
      await more(page).click();
      await fits(page);
      await page.evaluate(next => window.fixture.publish(next), snapshot([active]));
      await menu(page).waitFor({ state: 'detached' });
      assert.deepEqual(await commands(page), [['job', 'active', 'pause']]);
    });
  }
}
