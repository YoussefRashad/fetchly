/* global window, document, requestAnimationFrame */
import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { group, job, snapshot } from './synthetic.mjs';

const commands = page => page.evaluate(() => window.fixture.commands);
const render = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const rows = page => page.locator('.jobs .job');
const ids = page => rows(page).evaluateAll(nodes => nodes.map(node => node.dataset.queueId));

async function switchView(page, view) {
  const button = page.locator('[data-control="' + view + '"]');
  await button.press('Enter');
  await page.locator('.app[data-view="' + view + '"]').waitFor();
  assert.ok(await button.evaluate(node => document.activeElement === node), 'Keep keyboard focus on the switch');
}

async function noSideEffects(page) {
  const calls = await page.evaluate(() => {
    const { commands, probes, adds } = window.fixture;
    return { commands, probes, adds };
  });
  assert.deepEqual(calls, { commands: [], probes: [], adds: [] });
}

async function toggleQueue(page, jobs) {
  const expected = jobs.map(j => j.id);
  const input = page.locator('.urlbar input');
  await input.fill('https://example.invalid/draft');
  const original = await rows(page).first().elementHandle();
  for (let i = 0; i < 20; i++) {
    const atlas = i % 2 === 0;
    await switchView(page, atlas ? 'atlas' : 'pulse');
    assert.deepEqual(await ids(page), expected);
    assert.equal(await page.locator('.gallery-tile').count(), atlas ? jobs.length : 0);
    assert.equal(await page.locator('.jobs [data-action="pause"]').count(), jobs.length);
    assert.ok(await original.evaluate(node => node.isConnected), 'The first row was remounted');
  }
  assert.equal(await input.inputValue(), 'https://example.invalid/draft');
  await noSideEffects(page);
  await switchView(page, 'atlas');
  await rows(page).first().locator('[data-action="pause"]').press('Enter');
  assert.deepEqual(await commands(page), [['job', jobs[0].id, 'pause']]);
}

async function anchor(page) {
  await page.evaluate(() => document.fonts.ready);
  let target = rows(page).nth(42);
  const offset = () => target.evaluate(node => node.getBoundingClientRect().top - node.closest('main').getBoundingClientRect().top);
  await target.evaluate(node => {
    node.scrollIntoView({ block: 'start', behavior: 'instant' });
    node.closest('main').scrollTop += 12;
  });
  await render(page);
  const before = await offset();
  assert.ok(before <= 0 && before >= -40, 'The starting row should be partly visible');
  await switchView(page, 'atlas');
  await render(page);
  const after = await offset();
  assert.ok(Math.abs(after - before) <= 3, 'The first visible job moved from ' + before + ' to ' + after);
  // Keep the last 12px visible, regardless of the gallery column or tile size.
  const remaining = () => target.evaluate(node =>
    node.getBoundingClientRect().bottom - node.closest('main').getBoundingClientRect().top);
  await target.evaluate(node => {
    const main = node.closest('main');
    main.scrollTop += node.getBoundingClientRect().bottom - main.getBoundingClientRect().top - 12;
  });
  await render(page);
  assert.ok(Math.abs(await remaining() - 12) <= 1, 'The same tile should still be partly visible');
  // A responsive row can start before item 42. Returning to Pulse anchors
  // the first visible card in reading order, including in a four-column grid.
  const first = await rows(page).evaluateAll(items => {
    const top = items[0].closest('main').getBoundingClientRect().top;
    return items.findIndex(item => item.getBoundingClientRect().bottom > top);
  });
  assert.ok(first >= 0 && first <= 42);
  target = rows(page).nth(first);
  assert.ok(Math.abs(await remaining() - 12) <= 1, 'Anchor the same gallery row');
  await switchView(page, 'pulse');
  await render(page);
  const visible = await remaining(), start = await offset();
  assert.ok(start <= 1 && visible >= 47, 'Keep 48px of Pulse item ' + first + ' in view, saw ' + visible + ' at ' + start);
  await noSideEffects(page);
}

async function playlist(page, language) {
  const toggle = page.locator('.group-head [data-action="toggle"]');
  const done = page.getByRole('button', { name: language === 'en' ? 'Done' : 'مكتمل', exact: true });
  await done.click();
  await toggle.click();
  await switchView(page, 'atlas');
  assert.equal(await done.getAttribute('aria-pressed'), 'true');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await ids(page), [group.id]);
  assert.equal(await page.locator('.jobs .group').count(), 1);
  await toggle.click();
  assert.deepEqual(await ids(page), ['done', group.id]);
  await switchView(page, 'pulse');
  assert.deepEqual(await ids(page), ['done', group.id]);
  await page.evaluate(next => window.fixture.publish(next), snapshot([
    job('hidden', 'paused', { groupId: group.id, index: 1 }),
    job(group.id, 'done'),
    job('done', 'paused', { groupId: group.id, index: 2 }),
  ]));
  await switchView(page, 'atlas');
  assert.deepEqual(await ids(page), [group.id]);
  assert.equal(await toggle.count(), 0);
  await noSideEffects(page);
}

async function shortcuts(page) {
  const row = rows(page).first();
  for (const view of ['pulse', 'atlas']) {
    if (view === 'atlas') await switchView(page, view);
    for (const action of ['openFile', 'openFolder', 'more']) {
      assert.ok(await row.locator('[data-action="' + action + '"]').isVisible(), action);
    }
    await row.locator('[data-action=more]').click();
    for (const verb of ['remove', 'removeWithFile']) {
      assert.ok(await page.locator('[data-menu-action="' + verb + '"]').isVisible());
    }
    await page.keyboard.press('Escape');
    const before = (await commands(page)).length;
    const folder = row.locator('[data-action="openFolder"]');
    await folder.dblclick();
    await folder.locator('svg').dispatchEvent('dblclick', { bubbles: true, detail: 2 });
    const buttonCalls = (await commands(page)).slice(before);
    assert.ok(buttonCalls.length > 0);
    for (const call of buttonCalls) assert.deepEqual(call, ['openFolder', 'complete']);
    await row.locator('.job-status').dblclick();
    assert.deepEqual((await commands(page)).slice(before + buttonCalls.length), [['openFile', 'complete']]);
  }
}

async function localArtwork(page) {
  assert.equal(await page.locator('.gallery-tile').count(), 0);
  await switchView(page, 'atlas');
  const tiles = page.locator('.gallery-tile');
  assert.deepEqual(await tiles.evaluateAll(nodes => nodes.map(n => n.dataset.kind)), ['archive', 'music', 'film', 'file']);
  assert.equal(await tiles.locator('img').count(), 0);
  assert.equal(await tiles.locator('.gallery-ext').count(), 0, 'No duplicate suffix in the decorative artwork');
  assert.deepEqual(await page.locator('.job .name-suffix').allTextContents(), ['ZIP', '.wav', 'mp4', '.pdf']);
  for (const tile of await tiles.all()) {
    await tile.scrollIntoViewIfNeeded();
    assert.equal(await tile.getAttribute('aria-hidden'), 'true');
    const type = await tile.getAttribute('data-kind');
    const url = await tile.locator('.thumb-tile').evaluate(node => window.getComputedStyle(node, '::after').backgroundImage);
    assert.ok(url.startsWith('url("'), type + ' artwork is visible');
    const image = new URL(url.slice(5, -2));
    assert.equal(image.origin, new URL(page.url()).origin);
    assert.ok(image.pathname.includes('atlas-' + type));
    await tile.evaluate(async (node, src) => {
      const img = node.ownerDocument.createElement('img');
      img.src = src;
      await img.decode();
    }, image.href);
  }
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await tiles.first().locator('.thumb-tile').evaluate(node => window.getComputedStyle(node, '::after').display), 'none');
  assert.ok(await tiles.first().locator('.icon').isVisible());
  await switchView(page, 'pulse');
  assert.equal(await tiles.count(), 0);
}

async function images(page, media) {
  const bad = page.url() + 'fixture/bad.jpg';
  const good = page.url() + 'fixture/good.jpg';
  const requests = [];
  // Intercept only these synthetic images locally. The harness still blocks all unrecognised URLs.
  await page.route(bad, route => {
    requests.push(bad);
    return route.abort('blockedbyclient');
  });
  await page.route(good, route => {
    requests.push(good);
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' });
  });
  await switchView(page, 'atlas');
  const tile = page.locator('.gallery-tile');
  await tile.locator('.thumb-tile').waitFor();
  for (const thumbnail of [bad, good]) {
    await page.locator('.urlbar input').fill(media.url);
    await page.locator('.urlbar input').press('Enter');
    await page.evaluate(thumbnail => window.fixture.settle('ok', {
      kind: 'media', title: 'Example', thumbnail, heights: [1080],
    }), thumbnail);
    const dialog = page.getByRole('dialog');
    await dialog.locator(thumbnail === bad ? '.thumb-tile' : '.thumb-img').waitFor();
    const prior = requests.length;
    await dialog.locator('.dialog-actions .primary').click();
    await dialog.waitFor({ state: 'hidden' });
    if (thumbnail === bad) {
      // Poll in Node. Playwright's in-page predicate compiler needs eval, which Fetchly blocks.
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (requests.length > prior && await page.evaluate(() => !!document.querySelector('.gallery-tile .thumb-tile'))) break;
        await render(page);
      }
      assert.ok(requests.length > prior, 'Attempt the failed thumbnail in the gallery');
      assert.ok(await tile.locator('.thumb-tile').isVisible(), 'Restore the local tile after a failed image');
    } else {
      const img = tile.locator('img');
      await img.waitFor();
      assert.equal(await img.getAttribute('src'), good);
      assert.equal(await img.getAttribute('loading'), 'lazy');
      assert.equal(await img.getAttribute('referrerpolicy'), 'no-referrer');
      await img.evaluate(node => node.decode());
    }
  }
  const count = requests.length;
  const file = job('file', 'downloading', { url: media.url, kind: 'file', quality: null, fileName: 'مثال.zip' });
  const member = job('member', 'paused', { url: media.url, groupId: group.id, index: 1 });
  for (const state of ['downloading', 'done']) {
    await page.evaluate(next => window.fixture.publish(next), snapshot([{ ...file, state }, member]));
    await render(page);
    if (state === 'downloading') await page.locator('.group [data-action=show]').click();
    assert.equal(await tile.locator('.thumb-tile').count(), 2);
    assert.equal(await page.locator('.jobs img').count(), 0);
    assert.equal(await tile.locator('.gallery-ext').count(), 0, 'avoid a second archive extension');
    const suffix = page.locator('[data-queue-id=file] .name-suffix');
    assert.equal(await suffix.innerText(), 'zip', 'the dot of a right-to-left name stays with the name');
    assert.ok(await suffix.isVisible());
  }
  await page.locator('.toast-thumb .thumb-tile').waitFor();
  assert.equal(await page.locator('.toast img').count(), 0);
  assert.equal(requests.length, count, 'URL reuse must not issue any image request');
}

export async function gallery(test) {
  const jobs = Array.from({ length: 200 }, (_, i) => job('item-' + i, 'downloading'));
  const members = [
    job('hidden', 'paused', { groupId: group.id, index: 1 }),
    job(group.id, 'done'),
    job('done', 'done', { groupId: group.id, index: 2 }),
  ];
  const media = job('media', 'downloading');
  for (const language of ['en', 'ar']) {
    const check = (name, list, run) => test({ name, language, width: language === 'en' ? 1150 : 706, snapshot: snapshot(list) }, run);
    for (const [width, height] of [[720, 480], [1120, 650]]) {
      const list = [
        job('paused', 'paused', { bytesTotal: 500, bytesDone: 124 }),
        job('saved', 'done', { fileName: 'movie.mp4', bytesTotal: 500, finalBytes: 82 * 1048576 }),
      ];
      await test({ name: 'Measured output size and aligned gallery actions ' + width, language, width, height, snapshot: snapshot(list) }, async page => {
        const size = page.locator('[data-queue-id="saved"] .job-size');
        // The URL bar is ready before Chromium paints content-visibility rows.
        await size.waitFor({ state: 'visible' });
        await page.evaluate(() => document.fonts.ready);
        await render(page);
        assert.equal(await size.innerText(), '82 MB', 'Pulse shows the measured size');
        assert.equal(await size.getAttribute('title'), null);
        await switchView(page, 'atlas');
        await page.evaluate(() => document.fonts.ready);
        await render(page);
        assert.equal(await size.innerText(), '82 MB', 'Atlas shows the measured size');
        const tops = await page.locator('.job .job-actions').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
        assert.ok(Math.abs(tops[0] - tops[1]) <= 1, 'Open and Resume should align');
      });
    }
    await check('twenty view switches', jobs, page => toggleQueue(page, jobs));
    await check('scroll anchor after layout change', jobs, anchor);
    await test({ name: 'Constrained playlist header', language, width: 1040, height: 700, snapshot: snapshot(members) }, async page => {
      await switchView(page, 'atlas');
      await render(page);
      for (const selector of ['main', '.group-head', '.group', '.job-main']) {
        assert.ok(await page.locator(selector).first().evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector + ' fits');
      }
    });
    await check('playlist, collapse and filter identity', members, page => playlist(page, language));
    await check('double-click shortcut boundaries', [job('complete', 'done')], shortcuts);
    await check('local archive, audio, video and document artwork',
      ['ملفات.ZIP', 'Studio.wav', 'فيديو.mp4', 'Readme.pdf'].map((fileName, i) =>
        job('file-' + i, 'downloading', { kind: 'file', quality: null, fileName })), localArtwork);
    await check('image fallback, replacement and URL reuse', [media], page => images(page, media));
  }
}
