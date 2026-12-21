/* global document, window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const sample = snapshot([job('clip', 'downloading', { speed: 6291456, bytesDone: 9, bytesTotal: 314572800 })]);

async function assertState(page, compact) {
  const strip = page.locator('.strip[data-compact="' + compact + '"]');
  await strip.waitFor();
  const button = strip.locator('.dashboard-toggle');
  assert.equal(await button.getAttribute('aria-expanded'), String(!compact));
  const label = await button.getAttribute('aria-label');
  assert.ok(label && label === await button.getAttribute('data-hint'));
  assert.equal(await strip.locator('dd').count(), 4);
  assert.match(await strip.locator('dd').first().innerText(), /6\.0\s*MB\/s/u);
  assert.ok(await strip.evaluate(root => {
    const rect = root.getBoundingClientRect();
    return [...root.querySelectorAll('dt, dd, button, canvas')].every(node => {
      const b = node.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && b.left >= rect.left - 1 && b.right <= rect.right + 1 &&
        b.top >= rect.top - 1 && b.bottom <= rect.bottom + 1;
    });
  }), 'All four figures, scene and toggle fit the dashboard');
  const estimate = strip.locator('.strip-fig').last();
  assert.match(await estimate.locator('dd').innerText(), /50[sث]/u);
  assert.match(await estimate.getAttribute('title'), /combined speed|السرعة الإجمالية/u);
  assert.ok(await strip.evaluate(root => {
    const labels = [...root.querySelectorAll('dt')].map(el => el.getBoundingClientRect().top);
    const values = [...root.querySelectorAll('dd')].map(el => el.getBoundingClientRect().bottom);
    return Math.max(...labels) - Math.min(...labels) < 2 && Math.max(...values) - Math.min(...values) <= 6;
  }), 'Align all four labels and value baselines');
  if (compact) {
    assert.ok(await strip.evaluate(root => {
      const figures = [...root.querySelectorAll('.strip-fig')];
      const secondary = figures.slice(1);
      const style = node => window.getComputedStyle(node);
      const speed = style(figures[0].querySelector('dd'));
      const scene = root.querySelector('.scene').getBoundingClientRect();
      const toggle = root.querySelector('.dashboard-toggle');
      const bounds = toggle.getBoundingClientRect();
      return Math.max(bounds.left - scene.right, scene.left - bounds.right) >= 12 &&
        style(toggle).borderInlineStartColor !== 'rgba(0, 0, 0, 0)' &&
        secondary.every(el => {
          const label = el.querySelector('dt').getBoundingClientRect();
          const value = el.querySelector('dd');
          return parseFloat(style(el).borderInlineStartWidth) >= 1 &&
            label.bottom <= value.getBoundingClientRect().top + 1 &&
            parseFloat(speed.fontSize) >= 1.4 * parseFloat(style(value).fontSize);
        });
    }), 'Group each secondary value under its label, keep speed prominent and separate the scene from its toggle');
  }
  return (await strip.boundingBox()).height;
}

export async function dashboard(check) {
  for (const language of ['en', 'ar']) {
    for (const view of ['pulse', 'atlas']) {
      await check({ language, name: view + ' dashboard resize, keyboard and motion', snapshot: sample, width: 720, height: 480 }, async page => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(() => document.fonts.ready);
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        const button = page.locator('.dashboard-toggle');
        const slim = await assertState(page, true);
        assert.ok(slim <= 46, 'Compact dashboard leaves room for the queue');
        await button.press('Space');
        assert.ok(await assertState(page, false) > slim);
        assert.ok(await button.evaluate(el => el === document.activeElement));
        assert.equal(await button.evaluate(el => window.getComputedStyle(el.querySelector('svg')).transitionDuration), '0s');
        await page.setViewportSize({ width: 1120, height: 650 });
        const expanded = await assertState(page, false);
        const wide = await page.locator('main').boundingBox();
        await button.click();
        assert.ok(await assertState(page, true) < expanded);
        if (view === 'atlas') {
          const compact = await page.locator('main').boundingBox();
          assert.ok(compact.width >= wide.width && compact.height > wide.height, 'keep all columns and gain vertical space');
        }
        await page.setViewportSize({ width: 720, height: 480 });
        await assertState(page, false);
        await button.press('Enter');
        await assertState(page, true);
        await page.setViewportSize({ width: 1120, height: 650 });
        await assertState(page, true);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.locator('.app:not([data-reduced])').waitFor();
        assert.notEqual(await button.evaluate(el => window.getComputedStyle(el.querySelector('svg')).transitionDuration), '0s');
        await button.click();
        await assertState(page, false);
      });
    }
  }
}
