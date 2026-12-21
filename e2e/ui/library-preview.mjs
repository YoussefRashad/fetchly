// Opt-in check for the offline design prototype only. Run separately under the suite lock.
import assert from 'node:assert/strict';
import console from 'node:console';
import { URL } from 'node:url';
import { chromium } from 'playwright-core';

const source = new URL('../../docs/roadmap/prototypes/library.html', import.meta.url);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [width, height] of [[1120, 760], [720, 480], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, offline: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const failures = [];
    page.on('pageerror', e => failures.push(e.name));
    page.on('request', request => {
      if (/^https?:/i.test(request.url())) failures.push('external request');
    });
    const checkWidth = async () => {
      assert.ok(await page.evaluate(() => [globalThis.document.documentElement, ...globalThis.document.querySelectorAll('dialog[open]')]
        .every(el => el.scrollWidth <= el.clientWidth + 1)), 'horizontal overflow at ' + width);
    };
    const click = selector => page.locator(selector).first().click();
    await page.goto(source.href);
    await checkWidth();
    assert.equal(await page.locator('.row').count(), 7);
    await click('#all');
    assert.equal(await page.innerText('#all'), 'Resume all');
    await click('#all');
    await page.fill('#query', 'Cairo');
    assert.equal(await page.locator('.row').count(), 1);
    await page.fill('#query', '');
    await click('[aria-label="Clip from link"]');
    await checkWidth();
    assert.match(await page.innerText('#summary'), /08:00/);
    await page.press('#start', 'End');
    assert.ok(await page.isDisabled('#apply'));
    await page.keyboard.press('Escape');
    await click('[aria-label="Clip"]');
    assert.match(await page.innerText('#summary'), /00:30/);
    await page.press('#end', 'End');
    assert.ok(await page.isDisabled('#apply'));
    await page.keyboard.press('Escape');
    await click('[aria-label="Convert video"]');
    await page.locator('.preset').nth(1).click();
    await checkWidth();
    assert.match(await page.innerText('#summary'), /480p/);
    await click('#apply');
    await click('#scan');
    await checkWidth();
    assert.equal(await page.locator('.tile').count(), 6);
    await page.locator('#types button').nth(2).click();
    assert.equal(await page.locator('.tile').count(), 4);
    await click('.tile');
    await click('#apply');
    await checkWidth();
    assert.equal(await page.locator('.option').count(), 3);
    await click('#apply');
    assert.equal(await page.locator('.row').count(), 10);
    await click('#batch');
    assert.equal(await page.locator('.option').count(), 4);
    await page.fill('#urls', 'bad\nhttps://sample.invalid/photo.jpg\nhttps://sample.invalid/photo.jpg#dup');
    assert.equal(await page.locator('.option').count(), 1);
    for (const input of [Array(51).fill('bad').join('\n'), 'https://sample.invalid/p.jpg?' + 'x'.repeat(65536)]) {
      await page.fill('#urls', input);
      assert.ok(await page.isDisabled('#apply'));
      assert.match(await page.innerText('#summary'), /64 KiB/);
    }
    assert.deepEqual(failures, []);
    await page.close();
    console.log('PASS library prototype', width, height);
  }
} finally {
  await browser.close();
}
