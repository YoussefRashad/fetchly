/* global window, document */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const fileName = 'رحلة في الإسكندرية • ' + 'Film'.repeat(28) + ' (2).mp4';
const dir = 'D:\\تنزيلات\\' + 'very-long-folder'.repeat(12);
const item = job('film', 'done', { fileName, dir });
const opener = page => page.locator('[data-action="more"]');
async function chooseDelete(page) {
  await opener(page).click();
  await page.locator('[data-menu-action="removeWithFile"]').click();
}
const confirmation = page => page.getByRole('alertdialog');
const commands = page => page.evaluate(() => window.fixture.commands);
const focused = locator => locator.evaluate(el => document.activeElement === el);

export async function deleteConfirm(check) {
  for (const language of ['ar', 'en']) {
    const ar = language === 'ar';
    const options = { language, width: 720, height: 480, snapshot: snapshot([item]) };
    for (const view of ['pulse', 'atlas']) {
      await check({ ...options, name: view + ' delete shows the exact target and defaults to Cancel' }, async page => {
        await page.emulateMedia({ colorScheme: view === 'atlas' ? 'dark' : 'light' });
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        await opener(page).press('Enter');
        const button = page.locator('[data-menu-action="removeWithFile"]');
        await button.waitFor({ state: 'visible' });
        await button.scrollIntoViewIfNeeded();
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
        });
        const clear = page.locator('[data-menu-action="remove"]');
        assert.equal(await clear.innerText(), ar ? 'إزالة من القائمة' : 'Remove from list');
        assert.equal(await button.innerText(), ar ? 'حذف الملف' : 'Delete file');
        assert.equal(await button.locator('svg').count(), 1);
        for (const action of [clear, button]) {
          assert.ok(await action.evaluate(el => {
            const box = el.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(el);
            const content = range.getBoundingClientRect();
            return Number.parseFloat(window.getComputedStyle(el).fontSize) >= 13 && box.height >= 24 &&
              content.top >= box.top - 1 && content.bottom <= box.bottom + 1 &&
              el.scrollWidth <= el.clientWidth + 1 &&
              el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }), 'Both labelled actions are visible, legible and independently clickable');
        }
        const dialog = confirmation(page);
        await button.press('Enter');
        await dialog.waitFor();
        assert.equal(await dialog.getAttribute('aria-modal'), 'true');
        assert.equal(await page.locator('.frame[inert]').count(), 1);
        assert.equal(await dialog.locator('h2').textContent(), ar ? 'حذف الملف من القرص؟' : 'Delete file from disk?');
        assert.deepEqual(await dialog.locator('dd bdi').allTextContents(), [fileName, dir]);
        assert.equal(await dialog.locator('dd bdi[dir=auto]').count(), 1);
        assert.equal(await dialog.locator('dd bdi[dir=ltr]').count(), 1);
        assert.doesNotMatch(await dialog.textContent(), /[\u2066-\u2069]/u);
        const cancel = dialog.getByRole('button', { name: ar ? 'إلغاء' : 'Cancel', exact: true });
        const remove = dialog.getByRole('button', { name: ar ? 'حذف الملف' : 'Delete file', exact: true });
        assert.ok(await focused(cancel));
        assert.ok(await dialog.locator('.delete-detail').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.ok(await remove.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight));
        await page.keyboard.press('Tab');
        assert.ok(await focused(remove));
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.ok(await focused(opener(page)));
        await chooseDelete(page);
        await page.keyboard.press('Enter');
        await dialog.waitFor({ state: 'detached' });
        assert.deepEqual(await commands(page), []);
        await chooseDelete(page);
        await remove.click();
        await dialog.waitFor({ state: 'detached' });
        assert.deepEqual(await commands(page), [['job', item.id, 'removeWithFile']]);
      });
    }
    await check({ ...options, name: 'a delayed file deletion cannot be replayed' }, async page => {
      await page.evaluate(() => {
        const original = window.fetchly.job;
        window.fetchly.job = (...args) => {
          const result = original(...args);
          return new Promise(resolve => { window.fixture.finishDelete = () => resolve(result); });
        };
      });
      await chooseDelete(page);
      await page.locator('.delete-confirm').click();
      await confirmation(page).waitFor({ state: 'detached' });
      await chooseDelete(page);
      assert.equal(await confirmation(page).count(), 0);
      await page.evaluate(() => window.fixture.finishDelete());
      assert.deepEqual(await commands(page), [['job', item.id, 'removeWithFile']]);
    });
    await check({ ...options, name: 'stale or preempted file confirmation never deletes' }, async page => {
      const dialog = confirmation(page);
      await chooseDelete(page);
      await dialog.waitFor();
      await page.evaluate(value => window.fixture.publish(value), snapshot([{ ...item, dir: 'D:\\Other' }]));
      await dialog.waitFor({ state: 'detached' });
      await chooseDelete(page);
      await dialog.waitFor();
      await page.evaluate(() => window.fixture.offer({
        handoffId: 'offer', url: 'https://example.invalid/offer',
        probe: { kind: 'media', title: 'Offered item', thumbnail: null, heights: [720] },
      }));
      await page.locator('.dialog.sheet').waitFor();
      await dialog.waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
      await page.locator('.dialog.sheet').waitFor({ state: 'detached' });
      assert.equal(await dialog.count(), 0);
      const input = page.locator('.urlbar input');
      await input.fill('https://example.invalid/another');
      await input.press('Enter');
      await page.waitForFunction(() => window.fixture.pending.length === 1);
      await chooseDelete(page);
      await dialog.waitFor();
      await page.evaluate(() => window.fixture.settle('ok', {
        kind: 'media', title: 'A different video', thumbnail: null, heights: [720],
      }));
      await page.locator('.dialog.sheet').waitFor();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(await commands(page), []);
    });
  }
}
