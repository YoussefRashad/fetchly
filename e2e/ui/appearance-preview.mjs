/* global window, document, navigator, getComputedStyle */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const dialog = page => page.locator('.dialog.drawer');
const open = async page => {
  await page.locator('.rail-settings').click();
  await dialog(page).waitFor();
};
const languageMenu = page => dialog(page).locator('select').first();
const themeChoice = (page, name) => dialog(page).locator('[data-theme=' + name + ']');

async function expectLanguage(page, lang) {
  await page.locator('html[lang=' + lang + '][dir=' + (lang === 'ar' ? 'rtl' : 'ltr') + ']').waitFor();
  assert.equal(await page.locator('.queue-heading h1').textContent(), lang === 'ar' ? 'التنزيلات' : 'Downloads');
}
async function mockNativeTheme(page, os) {
  await page.exposeFunction('applyNativeTheme', async mode => {
    await page.emulateMedia({ colorScheme: mode === 'system' ? os : mode });
  });
  await page.evaluate(() => {
    const api = window.fetchly;
    api.previewTheme = async theme => {
      await window.applyNativeTheme(theme ?? (await api.getSettings()).theme);
      return { ok: true, value: null };
    };
  });
}
async function expectTheme(page, mode) {
  await page.locator('html').evaluate(async (html, mode) => {
    const target = mode === 'dark' ? '#0f151c' : '#edf0f4';
    for (let i = 0; i < 30; i++) {
      if (getComputedStyle(html).getPropertyValue('--bg').trim().toLowerCase() === target) return;
      await new Promise(resolve => window.setTimeout(resolve, 25));
    }
    throw Error('Missing theme ' + mode);
  }, mode);
}

export async function appearancePreview(check) {
  for (const language of ['en', 'ar']) {
    const next = language === 'ar' ? 'en' : 'ar';
    const sample = snapshot([job('example', 'done')]);
    const run = (name, task) => check({ name, language, snapshot: sample, width: 720, height: 480 }, task);
    await run('Live language preview keeps the draft, job text, focus and Escape rollback', async page => {
      await open(page);
      const limit = dialog(page).locator('input[type=number]').first();
      await limit.fill('6');
      const before = await page.locator('.job-status').first().innerText();
      const menu = languageMenu(page);
      await menu.focus();
      await menu.selectOption(next);
      await expectLanguage(page, next);
      assert.equal(await dialog(page).locator('h2').textContent(), next === 'ar' ? 'الإعدادات' : 'Settings');
      assert.notEqual(await page.locator('.job-status').first().innerText(), before);
      assert.equal(await menu.evaluate(el => el === document.activeElement), true);
      assert.equal(await limit.inputValue(), '6');
      const saved = await page.evaluate(() => window.fetchly.getSettings());
      assert.equal(saved.language, language);
      assert.equal(saved.maxConcurrent, 2);
      await menu.selectOption('system');
      await expectLanguage(page, await page.evaluate(() => /^ar/i.test(navigator.language) ? 'ar' : 'en'));
      await menu.selectOption(next);
      await page.keyboard.press('Escape');
      await dialog(page).waitFor({ state: 'detached' });
      await expectLanguage(page, language);
      assert.equal(await page.locator('.job-status').first().innerText(), before);
    });
    await run('Native theme previews system and forced choices without saving', async page => {
      await mockNativeTheme(page, 'dark');
      await open(page);
      await themeChoice(page, 'dark').click();
      await expectTheme(page, 'dark');
      await themeChoice(page, 'light').click();
      await expectTheme(page, 'light');
      await themeChoice(page, 'system').click();
      await expectTheme(page, 'dark');
      assert.equal((await page.evaluate(() => window.fetchly.getSettings())).theme, 'light');
      await dialog(page).getByRole('button', { name: language === 'ar' ? 'إلغاء التغييرات' : 'Cancel changes' }).click();
      await expectTheme(page, 'light');
    });
    await run('Saved appearance survives later cancellation under reduced motion', async page => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await mockNativeTheme(page, 'light');
      await open(page);
      await languageMenu(page).selectOption(next);
      await themeChoice(page, 'dark').click();
      await expectTheme(page, 'dark');
      assert.equal(await dialog(page).locator('.appearance-preview').evaluate(el => getComputedStyle(el).animationName), 'none');
      await dialog(page).locator('.primary').click();
      await dialog(page).waitFor({ state: 'detached' });
      await open(page);
      await themeChoice(page, 'light').click();
      await expectTheme(page, 'light');
      await languageMenu(page).selectOption(language);
      await expectLanguage(page, language);
      await page.keyboard.press('Escape');
      await expectTheme(page, 'dark');
      await expectLanguage(page, next);
    });
  }
}
