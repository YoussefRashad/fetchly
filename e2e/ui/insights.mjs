/* global document, window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const MB = 1024 ** 2;
const launcher = '.strip [data-control=insights]';
const dialog = '.insights-backdrop[role=dialog]';
const running = job('private-name', 'downloading', { speed: 2 * MB, bytesDone: MB });
const completed = job('movie', 'done', { finalBytes: 15 * MB, bytesDone: 3 * MB });
const unknown = job('unknown', 'done');
const publish = (page, jobs) => page.evaluate(next => window.fixture.publish(next), snapshot(jobs));

export async function insights(check) {
  for (const language of ['en', 'ar']) {
    await check({ name: 'insights live queue, history, reset and focus', language,
      snapshot: snapshot([running, completed, unknown]), width: 720, height: 480 }, async page => {
      const open = page.locator(launcher);
      await open.press('Enter');
      const panel = page.locator(dialog);
      await panel.locator('h2:focus').waitFor();
      assert.equal(await panel.getAttribute('aria-modal'), 'true');
      assert.equal(await panel.locator('h2').innerText(), language === 'en' ? 'Download insights' : 'إحصاءات التنزيل');
      assert.doesNotMatch(await panel.innerText(), /example\.invalid|private-name|movie\.mp4|[٠-٩۰-۹]/u);
      assert.equal(await panel.locator('.insights-live').innerText(), '2.0 MB/s');
      assert.equal(await panel.locator('.insights-transferred').innerText(), '4.0 MB');
      assert.equal(await panel.locator('.insights-storage').innerText(), '15.0 MB');
      assert.match(await panel.locator('.insights-excluded').innerText(), /1/u);
      await publish(page, [{ ...running, state: 'paused' }, completed]);
      await panel.locator('.insights-live').filter({ hasText: '0 B/s' }).waitFor();
      assert.equal(await panel.locator('.insights-peak').innerText(), '2.0 MB/s');
      assert.equal(await panel.locator('.insights-excluded').count(), 0);
      await page.keyboard.press('Escape');
      await page.locator(launcher + ':focus').waitFor();
      await open.press('Enter');
      assert.equal(await panel.locator('.insights-peak').innerText(), '2.0 MB/s');
      await panel.locator('.insights-clear').click();
      await panel.locator('.insights-empty').waitFor();
      assert.equal(await panel.locator('.insights-transferred').innerText(), '4.0 MB');
      await publish(page, [running]);
      await panel.locator('.insights-peak').filter({ hasText: '2.0 MB/s' }).waitFor();
      assert.equal(await panel.locator('.insights-storage').innerText(), '0 B');
      await publish(page, [{ ...running, speed: MB }]);
      await panel.locator('.insights-live').filter({ hasText: '1.0 MB/s' }).waitFor();
      await panel.locator('.insights-clear').click();
      assert.equal(await panel.locator('.insights-peak').innerText(), '1.0 MB/s');
      assert.match(await panel.getByRole('img').getAttribute('aria-label'), /1\.0 MB\/s/u);
      await page.setViewportSize({ width: 360, height: 420 });
      assert.ok(await panel.locator('.insights-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await panel.locator('.insights-close').click();
      await page.locator(launcher + ':focus').waitFor();
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
    });

    await check({ name: 'insights empty queue and unknown storage', language, snapshot: snapshot() }, async page => {
      await page.locator(launcher).click();
      const panel = page.locator(dialog);
      await panel.locator('.insights-empty').waitFor();
      assert.equal(await panel.locator('.insights-transferred').innerText(), '0 B');
      assert.equal(await panel.locator('.insights-storage').innerText(), '0 B');
      await publish(page, [unknown]);
      await panel.locator('.insights-excluded').waitFor();
      assert.doesNotMatch(await panel.locator('.insights-storage').innerText(), /[0-9]/u);
      const unreadable = job('unreadable', 'paused', { bytesDone: Number.MAX_SAFE_INTEGER + 1 });
      const transferred = panel.locator('.insights-transferred');
      const notKnown = await panel.locator('.insights-storage').innerText();
      await publish(page, [unreadable]);
      await transferred.filter({ hasText: notKnown }).waitFor();
      await publish(page, [unreadable, completed]);
      await transferred.filter({ hasText: '3.0 MB' }).waitFor();
      assert.match(await panel.locator('.insights-partial').innerText(), /1/u);
      await publish(page, [completed]);
      await panel.locator('.insights-partial').waitFor({ state: 'detached' });
      await page.keyboard.press('Shift+Tab');
      assert.ok(await panel.evaluate(el => el.contains(document.activeElement)));
      await page.keyboard.press('Escape');
      await page.locator(launcher + ':focus').waitFor();
    });
  }
}
