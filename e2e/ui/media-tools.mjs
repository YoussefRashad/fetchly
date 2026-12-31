/* global document, window */
// Clip, clip from link, convert, find media and the batch review, from the Tools menu and a file's own menu.
import assert from 'node:assert/strict';
import { group, job, snapshot } from './synthetic.mjs';

const video = 'https://studio.example/workshop.mp4';
const source = 'https://studio.example/collection';
const items = [
  { kind: 'video', url: video, width: 1920, height: 1080 },
  { kind: 'image', url: 'https://studio.example/dunes.jpg', width: 1200, height: 800 },
  { kind: 'image', url: 'https://studio.example/river.jpg', width: 960, height: 540 },
  { kind: 'video', url: 'https://studio.example/small/workshop.mp4' },
  { kind: 'image', url: 'https://studio.example/small/dunes.jpg', variant: '480w' },
  { kind: 'image', url: 'https://studio.example/large/dunes.jpg', variant: '1280w' },
  ...Array.from({ length: 12 }, (_, i) => ({ kind: 'video', url: 'https://studio.example/workshop-with-a-long-descriptive-name-for-session-' + i + '.mp4' })),
];
const queue = snapshot([
  job('film', 'done', { title: 'Cairo at dusk', fileName: 'Cairo at dusk.mp4', finalBytes: 320000000, actualHeight: 1080 }),
  job('audio', 'done', { title: 'Cairo street sounds', fileName: 'Cairo street sounds.m4a' }),
  job('archive', 'downloading', { title: 'Studio collection.zip', kind: 'file', bytesDone: 12000000,
    bytesTotal: 30000000, speed: 1800000, eta: 10 }),
]);

function installMedia(data) {
  const requests = window.fixture.media = [];
  let progress;
  window.fetchly.onMediaProgress = callback => {
    progress = callback;
    return () => { progress = undefined; };
  };
  window.fetchly.mediaTask = async request => {
    requests.push(request);
    if (request.action === window.fixture.failNext?.action) {
      const { code } = window.fixture.failNext;
      window.fixture.failNext = null;
      return { ok: false, code };
    }
    if (request.action === 'cancel' && window.fixture.finish) window.fixture.finish({ ok: false, code: 'cancelled' });
    if (request.action === 'convert' && window.fixture.holdExport) {
      progress(request.id, 42);
      return new Promise(resolve => { window.fixture.finish = resolve; });
    }
    switch (request.action) {
      case 'find': return { ok: true, items: data, truncated: false };
      case 'review': return request.indexes.includes(1) ? { ok: false, code: 'network', unavailable: [1] } :
        { ok: true, links: request.indexes.map(i => data[i].url) };
      case 'inspectLink':
      case 'inspectLocal': return { ok: true, durationMs: window.fixture.durationMs ?? 1200000 };
      case 'remote': return window.fixture.badFrame
        ? { ok: false, code: 'decode' } : { ok: true, fileName: 'Workshop copy.mp4', bytes: 1048576 };
      case 'clip': return { ok: true, fileName: 'Workshop copy.mp4', bytes: 1048576, sourceBytes: 8388608 };
      case 'convert': return { ok: true, fileName: 'Cairo at dusk 480p.mp4', bytes: 41943040, sourceBytes: 167772160 };
      case 'cancel':
      case 'reveal':
      case 'forget': return { ok: true, acknowledged: true };
      default: throw Error('Unknown media task');
    }
  };
}

export async function mediaTools(check) {
  for (const language of ['en', 'ar']) for (const [width, height] of [[1120, 760], [720, 480]]) await check({
    language, width, height, snapshot: queue, name: 'media tools from start to finish ' + width,
    preferences: { theme: language === 'ar' ? 'dark' : 'light' },
  }, async page => {
    const label = language + '-' + width;
    await page.evaluate(installMedia, items);
    const tool = async name => {
      await page.locator('[data-control=tools]').click();
      await page.locator('[data-menu-action=' + name + ']').click();
    };
    const fits = async name => {
      const overflow = await page.evaluate(() => {
        const nodes = [document.documentElement, ...document.querySelectorAll('.media-dialog,.paste-review,.media-choice')];
        return nodes.filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().left < -1 ||
          el.getBoundingClientRect().right > window.innerWidth + 1).map(el => el.className || el.tagName);
      });
      assert.deepEqual(overflow, [], name + ' overflow ' + label);
    };
    const dialog = page.locator('.media-dialog');
    const apply = dialog.locator('[data-media=apply]');
    const start = dialog.locator('[data-media=start]');
    const end = dialog.locator('[data-media=end]');
    const calls = action => page.evaluate(type => window.fixture.media.filter(r => r.action === type), action);
    const failNext = (action, code) => page.evaluate(next => { window.fixture.failNext = next; }, { action, code });
    const close = async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    };
    await page.locator('[data-queue-id="film"] [data-action="more"]').click();
    await page.locator('[data-menu-action=clip]').click();
    await apply.click();
    await start.waitFor();
    assert.equal((await calls('inspectLocal'))[0]?.jobId, 'film');
    await end.fill('00:08:00');
    assert.ok(await apply.isDisabled(), 'Local copies have a shorter limit');
    await start.fill('00:00:12');
    await end.fill('00:00:24');
    await fits('clip');
    await apply.click();
    await dialog.locator('.media-saved').waitFor();
    assert.deepEqual((await calls('clip')).map(r => [r.jobId, r.startMs, r.endMs]), [['film', 12000, 24000]]);
    await close();

    const search = async text => {
      await page.keyboard.press('Control+k');
      await page.keyboard.type(text);
      await page.locator('[data-choice=all]').click();
      await page.locator('.list-search').waitFor();
    };
    await search('Cairo');
    assert.equal(await page.locator('.jobs [data-queue-id]').count(), 2);
    const show = page.locator('.toast [data-toast-action=show]');
    const finished = queue.jobs.map(j => j.id === 'archive' ? { ...j, state: 'done' } : j);
    await page.evaluate(next => window.fixture.publish(next), snapshot(finished));
    await show.click();
    await page.locator('[data-queue-id=archive] .job-name:focus').waitFor();
    assert.equal(await page.locator('.list-search').count(), 0, 'Show clears a search that hides its download');
    const playlist = state => snapshot([...finished, job('member', state, { groupId: group.id, index: 1 })]);
    await page.evaluate(next => window.fixture.publish(next), playlist('downloading'));
    await search('Cairo');
    await page.evaluate(next => window.fixture.publish(next), playlist('done'));
    await show.click();
    await page.locator('.group [aria-expanded=true]:focus').waitFor();
    await page.evaluate(next => window.fixture.publish(next), queue);
    await tool('review');
    const editor = page.locator('.paste-review textarea');
    const batch = ['https://studio.example/one.zip', 'https://studio.example/two.zip'];
    await editor.fill([...batch, batch[0], 'invalid'].join('\n'));
    await page.keyboard.press('Escape');
    await tool('find');
    assert.match(await dialog.innerText(), language === 'ar' ? /اللصق الذكي/ : /Smart Paste/);
    assert.equal(await dialog.locator('input[type=url]').count(), 0);
    await apply.click();
    assert.equal(await editor.inputValue(), [...batch, batch[0], 'invalid'].join('\n'));
    await page.keyboard.press('Escape');
    assert.equal((await calls('find')).length, 0);
    await tool('review');
    assert.equal(await editor.inputValue(), [...batch, batch[0], 'invalid'].join('\n'));
    await page.locator('[data-paste=apply]').click();
    await page.locator('[data-paste=files]').click();
    for (const fileName of ['one.zip', 'two.zip']) {
      await page.waitForFunction(() => window.fixture.pending.length === 1);
      await page.evaluate(name => window.fixture.settle('ok', {
        kind: 'file', fileName: name, size: 24000000, resumable: true,
      }), fileName);
    }
    await page.locator('[data-paste=queue-files]').waitFor();
    await page.evaluate(() => window.fixture.publishStatus(null, { state: 'starting' }));
    await page.locator('[data-paste=queue-files]:disabled').waitFor({ timeout: 1500 });
    assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
    await page.evaluate(() => window.fixture.publishStatus(null, { state: 'ready' }));
    await page.locator('[data-paste=queue-files]:enabled').waitFor({ timeout: 1500 });
    assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
    assert.ok(await page.locator('.file-choice').first().evaluate(row => {
      const check = row.querySelector('input').getBoundingClientRect();
      const text = row.querySelector('.file-target').getBoundingClientRect();
      const size = row.lastElementChild.getBoundingClientRect();
      return check.bottom >= text.top && check.top <= text.bottom && size.top < text.bottom &&
        (check.right <= text.left || check.left >= text.right);
    }), 'A checkbox, filename and size share a single horizontal row');
    const toggleFiles = page.locator('[data-paste=toggle-files]');
    await toggleFiles.click();
    assert.equal(await page.locator('.file-choice input:checked').count(), 0);
    assert.ok(await page.locator('[data-paste=queue-files]').isDisabled());
    await page.locator('.file-choice input').first().check();
    await toggleFiles.click();
    assert.equal(await page.locator('.file-choice input:checked').count(), 2);
    await fits('batch');
    await page.locator('[data-paste=queue-files]').click();
    await page.locator('.paste-review').waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(r => r.url)), batch);
    await tool('remote');
    await dialog.locator('input[type=url]').fill(video);
    await page.evaluate(() => { window.fixture.durationMs = 1000; });
    await apply.click();
    assert.match(await dialog.locator('[role=alert]').innerText(), /too short|قصير جدًا/u);
    assert.equal(await start.count(), 0);
    await page.evaluate(() => { window.fixture.durationMs = 1500; });
    await apply.click();
    assert.equal(await end.inputValue(), '00:01');
    assert.ok(await apply.isEnabled());
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => { delete window.fixture.durationMs; });
    await tool('remote');
    await dialog.locator('input[type=url]').fill(video);
    await failNext('inspectLink', 'capacity');
    await apply.click();
    assert.match(await dialog.locator('[role=alert]').innerText(), /download slot|تنزيلات المتزامنة/u);
    await apply.click();
    await start.waitFor();
    assert.equal((await calls('inspectLink'))[0]?.url, video);
    await start.fill('00:10:00');
    await end.fill('00:09:00');
    assert.ok(await apply.isDisabled(), 'Reject a reversed range');
    await end.fill('00:21:00');
    assert.ok(await apply.isDisabled(), 'Reject a range past the end of the source');
    assert.equal((await calls('remote')).length, 0);
    await end.fill('00:18:00');
    assert.match(await dialog.locator('[role=status]').innerText(), /08:00/);
    await fits('remote');
    await failNext('remote', 'sourceChanged');
    await apply.click();
    assert.match(await dialog.locator('[role=alert]').innerText(), /check the video again|افحص الفيديو مرة أخرى/iu);
    assert.equal(await start.count(), 0);
    assert.equal(await dialog.locator('input[type=url]').inputValue(), video);
    await apply.click();
    await start.fill('00:10:00');
    await end.fill('00:18:00');
    await page.evaluate(() => { window.fixture.badFrame = true; });
    await apply.click();
    await dialog.locator('[role=alert]').waitFor();
    assert.match(await dialog.locator('[role=alert]').innerText(), language === 'ar' ? /جزء/ : /part/i);
    assert.equal(await start.inputValue(), '00:10:00');
    await page.evaluate(() => { window.fixture.badFrame = false; });
    await end.fill('00:17:00');
    assert.equal(await dialog.locator('[role=alert]').count(), 0);
    await apply.click();
    await dialog.locator('.media-saved').waitFor();
    assert.deepEqual((await calls('remote')).map(r => [r.url, r.startMs, r.endMs]), [
      [video, 600000, 1080000], [video, 600000, 1080000], [video, 600000, 1020000],
    ]);
    await close();

    await tool('convert');
    await dialog.locator('select').selectOption('film');
    await dialog.locator('.media-preset[data-height="480"]').click();
    await fits('convert');
    await page.evaluate(() => { window.fixture.holdExport = true; });
    await apply.click();
    await dialog.locator('progress[value="42"]').waitFor();
    await page.keyboard.press('Escape');
    await dialog.locator('[role=alert]').waitFor();
    assert.equal((await calls('cancel')).length, 1);
    assert.equal(await dialog.locator('.media-saved').count(), 0);
    await page.evaluate(() => { window.fixture.holdExport = false; });
    await apply.click();
    await dialog.locator('.media-saved').waitFor();
    const sizes = dialog.locator('.media-sizes');
    await sizes.waitFor({ timeout: 1500 });
    assert.match(await sizes.innerText(), /40\.0 MB/);
    assert.match(await sizes.innerText(), /160\.0 MB/);
    assert.match(await sizes.innerText(), /75%/);
    assert.ok(await dialog.locator('.media-change').evaluate(label => {
      const x = token => {
        const node = label.firstChild;
        const range = document.createRange();
        const offset = node.textContent.indexOf(token);
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        return range.getBoundingClientRect().left;
      };
      return x('7') < x('5') && x('5') < x('%');
    }), 'The percentage and its sign stay in reading order in both languages');
    await fits('converted');
    assert.deepEqual((await calls('convert')).map(r => [r.jobId, r.height]), [['film', 480], ['film', 480]]);
    await close();

    await tool('find');
    await dialog.locator('input[type=url]').fill(source);
    await apply.click();
    const boxes = dialog.locator('.media-choice input[type=checkbox]');
    await boxes.first().waitFor();
    assert.equal((await calls('find'))[0]?.url, source);
    assert.equal(await boxes.count(), 18);
    const rows = dialog.locator('.media-choice');
    assert.ok((await rows.nth(4).innerText()).includes('480 px'));
    assert.ok((await rows.nth(5).innerText()).includes('1280 px'));
    assert.ok((await rows.nth(3).innerText()).includes('#4'));
    assert.ok(await apply.isDisabled());
    const checkReviewButton = async () => {
      assert.ok(await apply.evaluate(button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), 'Long media results cannot cover the review action ' + label);
    };
    await checkReviewButton();
    assert.ok(await boxes.first().evaluate(input => {
      const box = input.getBoundingClientRect();
      const name = input.closest('label').querySelector('bdi').getBoundingClientRect();
      return (box.right <= name.left || name.right <= box.left) && Math.abs(box.top - name.top) < 24;
    }), 'The file and checkbox share one row ' + label);
    const lastLabel = dialog.locator('.media-choice').last().locator('bdi');
    assert.ok(await lastLabel.evaluate(el => el.textContent.endsWith('11.mp4') && el.scrollWidth <= el.clientWidth + 1 &&
      el.scrollHeight <= el.clientHeight + 1), 'Files with similar names keep their distinguishing suffix visible ' + label);
    await boxes.last().check();
    await checkReviewButton();
    await boxes.last().uncheck();
    await boxes.nth(0).check();
    await failNext('review', 'badRequest');
    await apply.click();
    const failure = dialog.locator('[role=alert]');
    assert.match(await failure.innerText(), /Could not complete|تعذّر إكمال/u);
    assert.ok(await failure.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), 'A long result grid must not hide review failures');
    await checkReviewButton();
    await dialog.locator('.media-tabs button').nth(2).click();
    assert.equal(await boxes.count(), 4);
    const toggle = dialog.locator('[data-media=toggle]');
    await toggle.waitFor({ timeout: 1500 });
    await toggle.click();
    assert.equal(await dialog.locator('.media-choice input:checked').count(), 4);
    await toggle.click();
    assert.equal(await dialog.locator('.media-choice input:checked').count(), 0);
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await apply.click();
    await dialog.locator('[role=alert]').waitFor();
    assert.equal(await dialog.locator('.media-choice:has(.media-error)').count(), 1);
    assert.equal(await dialog.locator('.media-choice input:checked').count(), 3);
    assert.equal(await page.locator('.paste-review').count(), 0);
    await fits('unavailable');
    await dialog.locator('[data-media=skip]').click();
    await dialog.locator('.media-tabs button').first().click();
    assert.ok(await boxes.first().isChecked());
    assert.ok(await boxes.nth(2).isChecked());
    await fits('find');
    await apply.click();
    await page.locator('.paste-review').waitFor();
    assert.deepEqual((await calls('review')).map(r => [...r.indexes].sort()), [[0], [0, 1, 2], [0, 2]]);
    assert.equal(await page.locator('.paste-row input:checked').count(), 2);
    assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(r => r.url)), batch);
    await fits('handoff');
    await page.locator('[data-paste=edit]').click();
    const links = (await page.locator('.paste-review textarea').inputValue()).trim().split(/\r?\n/u);
    assert.deepEqual(links.sort(), [items[0].url, items[2].url].sort());
  });
}
