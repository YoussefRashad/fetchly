/* global window, document, requestAnimationFrame */
import assert from 'node:assert/strict';
import { group, job, snapshot } from './synthetic.mjs';

export function sample(language) {
  const ar = language === 'ar';
  const mb = 1024 ** 2;
  const active = (title, rate, progress, total) => ({
    title, speed: rate * mb, bytesDone: Math.floor(progress * total * mb / 100), bytesTotal: total * mb,
    eta: Math.ceil(total * (1 - progress / 100) / rate), actualHeight: 1080,
  });
  const jobs = [
    job('ridge', 'downloading', active(ar ? 'بين قمم جبال الألب' : 'Above the Alps — Aerial Journey', 12, 61, 3200)),
    job('studio', 'downloading', { ...active(ar ? 'جلسة موسيقية من الاستوديو' : 'Studio sessions • Side A', 6.2, 28, 460),
      actualHeight: null, quality: { kind: 'audio', format: 'm4a' } }),
    job('atlas', 'paused', { ...active(ar ? 'أطلس المحيطات' : 'Ocean Atlas — Pacific', 1, 37, 1180), speed: 0 }),
    job('library', 'done', { fileName: ar ? 'دليل التصوير الليلي.pdf' : 'Night photography handbook.pdf',
      kind: 'file', quality: null, bytesDone: 42 * mb, bytesTotal: 42 * mb }),
    job('coast', 'merging', { title: ar ? 'على ساحل البحر الأحمر' : 'Along the Red Sea', actualHeight: 2160 }),
    job('failed', 'failed', { title: ar ? 'سلسلة تصميم الصوت' : 'Sound design masterclass', reason: 'disk full' }),
    job('intro', 'probing'), job('queued', 'queued'), job('stalled', 'downloading'), job('skip', 'skipped'),
  ];
  return { ...snapshot(jobs), live: { ridge: { stream: 'video' }, atlas: { stream: 'audio' } } };
}

export async function pulse(test) {
  for (const language of ['en', 'ar']) {
    for (const width of [706, 960, 1150]) {
      await test({ language, name: 'Pulse ' + width, width, snapshot: sample(language) }, async page => {
        await page.locator('.app[data-view="pulse"]').waitFor();
        assert.equal(await page.locator('.job').count(), 10);
        const speed = page.locator('.strip dd').first();
        assert.match(await speed.innerText(), /18.2\s*MB\/s/);
        const ridge = page.locator('[data-queue-id="ridge"]');
        await ridge.locator('.lane-value bdi').first().waitFor();
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const visibleText = await ridge.innerText();
        assert.equal(visibleText.match(/61%/g)?.length, 1, visibleText);
        const done = page.locator('[data-queue-id="library"]');
        const height = node => node.evaluate(el => el.offsetHeight);
        const allHeight = await height(done);
        await page.locator('.rail-filters button').nth(3).click();
        assert.ok(await height(done) < allHeight);
        assert.match(await speed.innerText(), /18.2\s*MB\/s/);
        assert.equal(await page.locator('.job').count(), 1);
        const overflow = await page.evaluate(() => ['body', '.frame', 'main', '.job', '.strip', '.rail-filters']
          .filter(s => { const el = document.querySelector(s); return el.scrollWidth > el.clientWidth + 1; }));
        assert.deepEqual(overflow, []);
        await page.keyboard.press('Control+l');
        assert.ok(await page.locator('.urlbar input').evaluate(el => el === document.activeElement));
      });
    }
    const member = job('pending', 'paused', { interrupted: true, groupId: group.id, index: 1 });
    await test({ language, name: 'Short window with stacked notices', width: 706, height: 641, stacked: true,
      snapshot: snapshot([member, job('last', 'downloading')]) }, async page => {
      assert.equal(await page.locator('.banner').count(), 4);
      const main = page.locator('main');
      assert.ok(await main.evaluate(el => el.clientHeight >= 160), 'Space for group and one row');
      await page.evaluate(next => window.fixture.publish(next), snapshot([member, job('last', 'done')]));
      await page.locator('.toast').waitFor();
      const control = page.locator('[data-queue-id="last"] [data-action="openFolder"]');
      await control.focus();
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        assert.ok(await page.evaluate(() => {
          const box = document.activeElement.getBoundingClientRect();
          const toast = document.querySelector('.toast')?.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight &&
            (!toast || box.bottom <= toast.top || box.top >= toast.bottom || box.right <= toast.left || box.left >= toast.right);
        }), 'A toast must not cover the focused action');
      }
    });
    for (const view of ['pulse', 'atlas']) {
      const queue = state => snapshot([member, ...[1, 2, 3].map(i => job('finish-' + i, state))]);
      await test({ language, name: view + ' Settings after scrolling past three completions', width: 706,
        height: 444, stacked: true, snapshot: queue('downloading') }, async page => {
        await page.locator('[data-control="' + view + '"]').click();
        assert.equal(await page.locator('.banner').count(), 4);
        await page.evaluate(next => window.fixture.publish(next), queue('done'));
        await page.locator('.toast').nth(2).waitFor();
        const last = page.locator('[data-queue-id="finish-3"]');
        const open = last.locator('[data-action="openFile"]');
        await open.focus();
        const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        for (const key of ['Tab', 'Shift+Tab']) {
          await page.keyboard.press(key);
          await settle();
          assert.ok(await last.evaluate(row => {
            const el = document.activeElement;
            const b = el.getBoundingClientRect();
            return row.contains(el) && b.top >= 0 && b.bottom <= window.innerHeight &&
              el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
          }), 'Last-row actions must stay reachable with the keyboard');
        }
        const settings = page.locator('.rail-settings');
        const canClickSettings = () => settings.evaluate(el => {
          const b = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        });
        await settings.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await settle();
        assert.ok(await open.evaluate(el => el === document.activeElement));
        assert.equal(await page.locator('.toast').count(), 3);
        assert.ok(await canClickSettings(), 'Settings must receive the pointer while the last row retains focus');
        await settings.click();
        await page.getByRole('dialog').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.setViewportSize({ width: 1150, height: 940 });
        // matchMedia switches the dashboard after the browser resizes. Measure
        // the open action in the expanded layout, after the drawer releases focus.
        await page.locator('.strip[data-compact="false"]').waitFor();
        await open.focus();
        await last.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
        await settle();
        assert.ok(await open.evaluate(el => {
          const b = el.getBoundingClientRect();
          return el === document.activeElement && b.top >= 0 && b.bottom <= window.innerHeight &&
            el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        }), 'The focused Open action must stay visible after resizing');
        assert.equal(await page.locator('.toast').count(), 3);
        assert.ok(await canClickSettings(), 'Settings must stay clickable when both the rail and the last row fit');
      });
    }
    const jobs = [job('no-file', 'done'), job('copy', 'done'), job('other', 'done')];
    jobs[0].fileName = null;
    jobs[1].fileName = jobs[2].fileName = 'An extremely long title '.repeat(8) + ' (2).mp4';
    jobs[2].dir = 'D:\\Example';
    await test({ language, name: 'File actions', width: 706, snapshot: snapshot(jobs) }, async page => {
      const missing = page.locator('[data-queue-id="no-file"]');
      assert.equal(await missing.locator('[data-action="openFile"], [data-action="removeWithFile"]').count(), 0);
      await missing.locator('.job-name').dblclick();
      assert.equal(await missing.locator('button').count(), 2);
      await missing.locator('[data-action="more"]').click();
      assert.equal(await page.locator('[data-menu-action="removeWithFile"]').count(), 0);
      await page.keyboard.press('Escape');
      for (const id of ['copy', 'other']) {
        const row = page.locator('[data-queue-id="' + id + '"]');
        await row.locator('.job-name').focus();
        assert.ok(await row.locator('.job-name-text').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await row.locator('[data-action="more"]').press('Enter');
        await page.locator('[data-menu-action="removeWithFile"]').press('Enter');
        const question = page.getByRole('alertdialog');
        await question.waitFor();
        assert.deepEqual(await question.locator('dd bdi').allTextContents(), [jobs[1].fileName, jobs.find(j => j.id === id).dir]);
        await page.keyboard.press('Escape');
        await question.waitFor({ state: 'detached' });
      }
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
    });
  }
}
