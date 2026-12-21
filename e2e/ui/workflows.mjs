/* global window */
import assert from 'node:assert/strict';
import { snapshot } from './synthetic.mjs';

const primary = dialog => dialog.locator('.dialog-actions .primary');
const settings = async page => {
  await page.locator('.rail-settings').click();
  const drawer = page.locator('.dialog.drawer');
  await drawer.waitFor();
  return drawer;
};
async function inspect(page, probe) {
  const input = page.locator('.urlbar input');
  await input.fill('https://example.invalid/item');
  await input.press('Enter');
  await page.waitForFunction(() => window.fixture.pending.length === 1);
  await page.evaluate(value => window.fixture.settle('ok', value), probe);
  const sheet = page.locator('.dialog.sheet');
  await sheet.waitFor();
  return sheet;
}
async function submit(page, sheet) {
  await primary(sheet).click();
  await sheet.waitFor({ state: 'detached' });
  const adds = await page.evaluate(() => window.fixture.adds);
  assert.equal(adds.length, 1);
  return adds[0];
}

export async function workflows(check) {
  for (const language of ['en', 'ar']) {
    const run = (name, task) => check({ language, name, snapshot: snapshot() }, task);
    const ar = language === 'ar';
    await run('Settings discard, save failure, retry and locale switch', async page => {
      const drawer = await settings(page);
      const limits = drawer.locator('input[type=number]');
      await limits.first().fill('7');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'detached' });
      await settings(page);
      assert.equal(await limits.first().inputValue(), '2');
      await page.evaluate(() => {
        const save = window.fetchly.setSettings;
        window.fetchly.setSettings = async () => {
          window.fetchly.setSettings = save;
          return { ok: false, code: 'portInvalid', error: 'Invalid port' };
        };
      });
      const choices = drawer.locator('select');
      await choices.nth(0).selectOption(ar ? 'en' : 'ar');
      await choices.nth(1).selectOption('dark');
      await choices.nth(2).selectOption('max:720');
      await limits.first().fill('4');
      await drawer.locator('.limit-presets button').nth(1).click();
      await drawer.locator('input[type=text]').last().fill('en, ar');
      await drawer.locator('input[type=checkbox]').last().check();
      await primary(drawer).click();
      await drawer.locator('[role=alert]').waitFor();
      assert.equal(await limits.first().inputValue(), '4');
      assert.equal((await page.evaluate(() => window.fetchly.getSettings())).language, language);
      await primary(drawer).click();
      await drawer.waitFor({ state: 'detached' });
      const saved = await page.evaluate(() => window.fetchly.getSettings());
      assert.equal(saved.maxConcurrent, 4);
      assert.equal(saved.speedLimitKbps, 2048);
      assert.equal(saved.autoResumeOnStart, true);
      assert.equal(saved.theme, 'dark');
      assert.deepEqual(saved.subtitleLangs, ['en', 'ar']);
      assert.deepEqual(saved.defaultQuality, { kind: 'max', height: 720 });
      await page.locator(ar ? 'html[lang=en][dir=ltr]' : 'html[lang=ar][dir=rtl]').waitFor();
    });
    await run('Browser pairing, cancel, unpair and tool version refresh', async page => {
      await page.evaluate(() => {
        const view = { pairings: [{ id: 'example', label: 'QA Browser', pairedAt: 1700000000000 }], codeOpen: false, unsaved: false };
        let version = 'QA-old';
        Object.assign(window.fetchly, {
          pairings: async () => ({ ...view }),
          pairingStart: async () => {
            view.codeOpen = true;
            return { ok: true, value: { pairingString: 'QA-ONLY', lifetimeMs: 60000 } };
          },
          pairingCancel: async () => { view.codeOpen = false; },
          unpair: async id => {
            view.pairings = view.pairings.filter(p => p.id !== id);
            return { ok: true };
          },
          updateYtDlp: async () => ({ ok: true, value: (version = 'QA-new') }),
          binaries: async () => [{ name: 'yt-dlp', installed: true, version }],
        });
      });
      const drawer = await settings(page);
      const button = name => drawer.getByRole('button', { name, exact: true });
      await button(ar ? 'ربط متصفح' : 'Pair a browser').click();
      const code = drawer.getByText('QA-ONLY');
      await code.waitFor();
      await button(ar ? 'إلغاء' : 'Cancel').click();
      await code.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(async () => (await window.fetchly.pairings()).codeOpen), false);
      await button(ar ? 'إلغاء الربط' : 'Unpair').click();
      await drawer.getByText('QA Browser').waitFor({ state: 'detached' });
      await drawer.locator('.update-details summary').click();
      await drawer.locator('.tools').getByText('QA-old').waitFor();
      await button(ar ? 'تحديث دعم الفيديو' : 'Update video support').click();
      await drawer.locator('.tools').getByText('QA-new').waitFor();
    });
    await run('Single video quality, subtitles and custom destination', async page => {
      const sheet = await inspect(page, { kind: 'media', title: 'Film', heights: [720, 360], thumbnail: null });
      await sheet.locator('select').selectOption('max:720');
      const fields = sheet.locator('input[type=text]');
      await fields.first().fill('ar, en');
      await fields.last().fill('C:\\QA');
      const request = await submit(page, sheet);
      assert.deepEqual(request.quality, { kind: 'max', height: 720 });
      assert.deepEqual(request.subtitleLangs, ['ar', 'en']);
      assert.equal(request.dir, 'C:\\QA');
    });
    await run('Direct file with unknown size and no resume support', async page => {
      const sheet = await inspect(page, { kind: 'file', fileName: 'example.zip', size: null, resumable: false });
      assert.equal(await sheet.locator('select').count(), 0);
      await sheet.locator('p.note').waitFor();
      const request = await submit(page, sheet);
      assert.equal(request.quality, null);
      assert.deepEqual(request.subtitleLangs, []);
      assert.equal(request.selectedIndexes, null);
    });
    await run('Playlist empty selection, unavailable item and sorted subset', async page => {
      const entries = [1, 2, 3, 4].map(index => ({
        index, title: 'Track ' + index, url: index === 2 ? '' : 'https://example.invalid/' + index,
        unavailable: index === 2, reason: index === 2 ? 'private' : null,
      }));
      const sheet = await inspect(page, { kind: 'playlist', title: 'List', entries });
      await sheet.getByRole('button', { name: ar ? 'إلغاء التحديد' : 'Select none' }).click();
      assert.ok(await primary(sheet).isDisabled());
      const boxes = sheet.locator('input[type=checkbox]');
      assert.ok(await boxes.nth(1).isDisabled());
      await boxes.nth(3).check();
      await boxes.first().check();
      assert.deepEqual((await submit(page, sheet)).selectedIndexes, [1, 4]);
    });
  }
}
