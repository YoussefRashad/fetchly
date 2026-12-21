/* global document, window */
import assert from 'node:assert/strict';
import { snapshot } from './synthetic.mjs';

export async function commandPalette(check) {
  for (const language of ['en', 'ar']) {
    const opts = { language, snapshot: snapshot(), width: 720, height: 480 };
    await check({ ...opts, name: 'Commands stay inside the window and release focus on hand-off' }, async page => {
      for (const width of [720, 768, 800, 840, 841, 900, 901, 935, 936, 1010, 1011, 1099, 1100, 1320]) {
        await page.setViewportSize({ width, height: 520 });
        assert.ok(await page.locator('.rail').evaluate(rail =>
          [...rail.querySelectorAll('button')].every(button => {
            const box = button.getBoundingClientRect();
            return box.width >= 24 && box.right <= window.innerWidth && box.left >= 0;
          })), 'header controls at ' + width);
      }
      await page.keyboard.press('Control+k');
      const palette = page.locator('.command-palette');
      await palette.waitFor();
      assert.ok(await palette.evaluate(panel => {
        const b = panel.getBoundingClientRect();
        return b.top >= 12 && b.bottom <= window.innerHeight - 12;
      }), 'command panel margins');
      await page.evaluate(() => window.fixture.offer({
        url: 'https://example.invalid/offer', probe: { kind: 'media', title: 'Incoming', heights: [], thumbnail: null },
        handoffId: 'incoming',
      }));
      await page.locator('.sheet').waitFor();
      assert.equal(await palette.count(), 0);
      assert.equal(await page.getByRole('dialog').count(), 1);
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
    });
    await check({ ...opts, name: 'Command palette keyboard, RTL, filtering and focus return' }, async page => {
      const bar = page.locator('.urlbar input').first();
      const search = page.locator('.command-palette input');
      await bar.fill('draft');
      await page.keyboard.press('Control+k');
      await page.locator('.command-palette input:focus').waitFor();
      assert.equal(await search.evaluate(el => window.getComputedStyle(el).direction), language === 'ar' ? 'rtl' : 'ltr');
      await search.fill('???');
      assert.equal(await page.getByRole('option').count(), 0);
      await search.press('Enter');
      await search.fill('');
      await search.press('ArrowUp');
      const last = page.locator('.command-palette [role=option]').last();
      assert.equal(await last.getAttribute('aria-selected'), 'true');
      await search.press('ArrowDown');
      assert.equal(await page.getByRole('option').first().getAttribute('aria-selected'), 'true');
      await search.press('Escape');
      await page.locator('.urlbar input:focus').waitFor();
      assert.equal(await bar.inputValue(), 'draft');
      await page.locator('[data-control=commands]').click();
      await search.fill(language === 'en' ? 'أطلس' : 'atlas');
      await search.press('Enter');
      await page.locator('[data-view=atlas]').waitFor();
      await page.keyboard.press('Control+Shift+k');
      await search.fill('update');
      await search.press('Enter');
      await page.locator('[data-section=tools]:focus').waitFor();
      await page.keyboard.press('Control+k');
      assert.equal(await search.count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('.rail:not([inert])').waitFor();
      assert.equal(await bar.inputValue(), 'draft');
    });
    await check({ ...opts, name: 'Smart folders command and scroll update the current Settings section' }, async page => {
      await page.keyboard.press('Control+Shift+k');
      await page.locator('[data-command=folders]').click();
      const drawer = page.locator('.drawer');
      await drawer.locator('[data-jump=folders]:focus').waitFor();
      const selected = name => drawer.locator('.settings-nav [aria-current=location][data-target=' + name + ']').waitFor({ timeout: 2000 });
      await selected('folders');
      await drawer.locator('.dialog-body').evaluate(body => { body.scrollTop = 0; });
      await selected('appearance');
      await drawer.locator('.dialog-body').evaluate(body => { body.scrollTop = body.scrollHeight; });
      await selected('browser');
    });
    await check({ ...opts, name: 'Library search and commands keep their own shortcuts' }, async page => {
      await page.evaluate(() => {
        window.fetchly.onMediaProgress = () => () => {};
        window.fetchly.mediaTask = async () => ({ ok: true });
      });
      await page.locator('[data-control=library]').click();
      await page.keyboard.press('Control+k');
      await page.locator('.library input:focus').waitFor();
      await page.locator('[data-control=library]').focus();
      await page.evaluate(() => document.dispatchEvent(new window.KeyboardEvent('keydown',
        { key: 'ن', code: 'KeyK', ctrlKey: true, bubbles: true })));
      await page.locator('.library input:focus').waitFor();
      await page.keyboard.press('Control+Shift+k');
      await page.locator('[data-command=find]').click();
      await page.getByRole('dialog').waitFor();
      assert.equal(await page.locator('.command-palette').count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('.rail:not([inert])').waitFor();
      await page.keyboard.press('Control+Shift+k');
      await page.locator('[data-command=insights]').click();
      await page.locator('.rail[inert]').waitFor();
      assert.equal(await page.locator('.command-palette').count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('.rail:not([inert])').waitFor();
      assert.ok(await page.evaluate(() => document.activeElement !== document.body));
    });
  }
}
