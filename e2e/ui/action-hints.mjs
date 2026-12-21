/* global window, document */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const action = (page, name) => page.locator('.job [data-action="' + name + '"]');
const hint = page => page.locator('[role="tooltip"]:visible');

async function visibleHint(page, target) {
  const tip = hint(page);
  await tip.waitFor();
  assert.equal(await tip.innerText(), await target.getAttribute('data-hint'));
  const box = await tip.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(box && box.height > 0 && box.x >= 0 && box.y >= 0 &&
    box.x + box.width <= viewport.width && box.y + box.height <= viewport.height);
  return tip;
}

export async function actionHints(check) {
  for (const language of ['en', 'ar']) {
    const options = { language, width: 720, height: 480, snapshot: snapshot([job('sample', 'downloading')]) };
    await check({ ...options, name: 'Keyboard action hint preserves the file description and Escape retains focus' }, async page => {
      const folder = action(page, 'openFolder');
      const original = await folder.getAttribute('aria-describedby');
      assert.ok(original);
      await page.keyboard.press('Tab');
      await folder.focus();
      const tip = await visibleHint(page, folder);
      const described = (await folder.getAttribute('aria-describedby')).split(/\s+/);
      assert.ok(described.includes(original) && described.includes(await tip.getAttribute('id')));
      await page.keyboard.press('Escape');
      await tip.waitFor({ state: 'hidden' });
      assert.equal(await folder.getAttribute('aria-describedby'), original);
      assert.ok(await folder.evaluate(el => document.activeElement === el));
      const pause = action(page, 'pause');
      await pause.focus();
      await visibleHint(page, pause);
      await page.locator('.urlbar input').focus();
      await hint(page).waitFor({ state: 'hidden' });
    });

    await check({ ...options, name: 'Action hint is hoverable and dismisses on scroll and row removal' }, async page => {
      const more = action(page, 'more');
      await more.hover();
      const tip = await visibleHint(page, more);
      assert.ok((await tip.innerText()).includes(language === 'ar' ? 'إلغاء التنزيل' : 'Cancel download'));
      assert.equal(await more.getAttribute('aria-keyshortcuts'), 'Shift+F10');
      await tip.hover();
      await page.waitForTimeout(250);
      assert.ok(await tip.isVisible());
      await more.evaluate(el => el.closest('.app').dispatchEvent(new window.Event('scroll')));
      await hint(page).waitFor({ state: 'hidden' });
      await more.click();
      await page.locator('[role="menu"]').waitFor();
      assert.equal(await hint(page).count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('[role="menu"]').waitFor({ state: 'hidden' });
      const pause = action(page, 'pause');
      await pause.hover();
      await visibleHint(page, pause);
      await page.evaluate(next => window.fixture.publish(next), snapshot([]));
      await pause.waitFor({ state: 'detached' });
      await hint(page).waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
    });
  }
}
