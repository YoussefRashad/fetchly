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
    const jobs = [job('no-file', 'done'), job('copy', 'done'), job('other', 'done')];
    jobs[0].fileName = null;
    jobs[1].fileName = jobs[2].fileName = 'An extremely long title '.repeat(8) + ' (2).mp4';
    jobs[2].dir = 'D:\\Example';
    await test({ language, name: 'File actions', width: 706, snapshot: snapshot(jobs) }, async page => {
      const missing = page.locator('[data-queue-id="no-file"]');
      assert.equal(await missing.locator('[data-action="openFile"], [data-action="removeWithFile"]').count(), 0);
      await missing.locator('.job-name').dblclick();
      assert.equal(await missing.locator('button').count(), 2);
      for (const id of ['copy', 'other']) {
        const row = page.locator('[data-queue-id="' + id + '"]');
        await row.locator('.job-name').focus();
        assert.ok(await row.locator('.job-name-text').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        let question;
        page.once('dialog', d => { question = d.message(); return d.dismiss(); });
        await row.locator('[data-action="removeWithFile"]').press('Enter');
        assert.ok(question.includes(jobs[1].fileName));
        assert.ok(question.includes(jobs.find(j => j.id === id).dir));
      }
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
    });
  }
}
