/* global document */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const sample = snapshot([job('clip', 'downloading', { speed: 6291456, bytesDone: 9, bytesTotal: 314572800 })]);

export async function dashboard(check) {
  for (const language of ['en', 'ar']) {
    for (const view of ['pulse', 'atlas']) {
      await check({ language, name: view + ' summary is one line at every size', snapshot: sample, width: 720, height: 480 }, async page => {
        await page.evaluate(() => document.fonts.ready);
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        const strip = page.locator('.strip');
        for (const [width, height] of [[720, 480], [1120, 650], [1150, 940], [706, 444]]) {
          await page.setViewportSize({ width, height });
          assert.equal(await strip.locator('dd').count(), 4);
          assert.match(await strip.locator('dd').first().innerText(), /6\.0\s*MB\/s/u);
          assert.match(await strip.locator('dd').last().innerText(), /50[sث]/u);
          assert.match(await strip.locator('.strip-fig').last().getAttribute('title'), /combined speed|السرعة الإجمالية/u);
          assert.ok((await strip.boundingBox()).height <= 48, 'The summary leaves room for the queue');
          assert.ok(await strip.evaluate(root => {
            const rect = root.getBoundingClientRect();
            const parts = [...root.querySelectorAll('dt:not(.sr-only), dd, button, canvas')].map(el => el.getBoundingClientRect());
            const inside = parts.every(b => b.width > 0 && b.height > 0 && b.left >= rect.left - 1 && b.right <= rect.right + 1 &&
              b.top >= rect.top - 1 && b.bottom <= rect.bottom + 1);
            const middle = b => (b.top + b.bottom) / 2;
            return inside && parts.every(b => Math.abs(middle(b) - middle(rect)) < 8);
          }), `Figures, scene and Insights share one line at ${width} x ${height}`);
        }
        const insights = strip.locator('[data-control=insights]');
        assert.ok(await insights.getAttribute('title'));
        await insights.press('Enter');
        await page.getByRole('dialog').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        assert.ok(await insights.evaluate(el => el === document.activeElement));
      });
    }
  }
}
