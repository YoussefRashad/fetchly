/* global window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const list = 'https://www.youtube.com/playlist?list=PL0123456789abcdefghij0123456789ab';
const link = 'https://www.youtube.com/watch?v=';
const video = (index, id, title = 'Episode') => ({
  index, url: link + id, title, unavailable: false, reason: null,
});
const first = { kind: 'playlist', title: 'Playlist', entries: [video(1, 'Axxxxxxxxxx'), video(2, 'Bxxxxxxxxxx')] };
const next = { ...first, title: 'Updated playlist', entries: [
  video(1, 'Bxxxxxxxxxx', 'Renamed'), video(2, 'Cxxxxxxxxxx&list=ignored'),
  { ...video(3, 'Dxxxxxxxxxx'), unavailable: true, reason: 'private' },
  video(4, 'Cxxxxxxxxxx'), video(5, 'Exxxxxxxxxx'), video(6, 'Fxxxxxxxxxx'),
] };
const sheet = page => page.locator('.dialog.sheet');
const input = page => page.locator('.urlbar input');
const control = (page, name) => page.locator('[data-sync="' + name + '"]');
// Saved playlists live in the Tools menu, and the item is there only while something is saved.
const openSaved = async page => {
  await page.locator('[data-control=tools]').click();
  await page.locator('[data-menu-action=saved]').click();
  await page.locator('.sync-panel').waitFor();
};
const savedItem = async (page, count) => {
  await page.locator('[data-control=tools]').click();
  await page.locator('.file-menu').waitFor();
  assert.equal(await page.locator('[data-menu-action=saved]').count(), count);
  await page.keyboard.press('Escape');
  await page.locator('.file-menu').waitFor({ state: 'detached' });
};
const adds = page => page.evaluate(() => window.fixture.adds);

async function ready(page, probe) {
  await page.locator('.probe-preview').waitFor();
  await page.evaluate(value => window.fixture.settle('ok', value), probe);
  await sheet(page).waitFor();
}

async function save(page) {
  await input(page).fill(list + '&si=ignored');
  await input(page).press('Enter');
  await ready(page, first);
  await control(page, 'save').click();
  await page.keyboard.press('Escape');
  await sheet(page).waitFor({ state: 'detached' });
  await savedItem(page, 1);
}

async function start(page) {
  await openSaved(page);
  await control(page, 'check').click();
  await page.locator('.probe-preview').waitFor();
}

export async function playlistSync(check) {
  for (const language of ['en', 'ar']) {
    const run = (name, action) => check({ name, language, width: 720, height: 480,
      snapshot: snapshot([job('existing', 'paused', { url: link + 'Exxxxxxxxxx' })]) }, action);
    await run('Saved playlist · normal paste and hand-off still offer the full playlist', async page => {
      await save(page);
      await input(page).fill(list);
      await input(page).press('Enter');
      await ready(page, next);
      assert.equal(await sheet(page).locator('.entries li').count(), 6);
      await page.keyboard.press('Escape');
      await sheet(page).waitFor({ state: 'detached' });
      await page.evaluate(offer => window.fixture.offer(offer), { url: list, probe: first, handoffId: 'browser' });
      await sheet(page).waitFor();
      assert.equal(await sheet(page).locator('.entries li').count(), 2);
      assert.equal(await control(page, 'save').count(), 0);
      assert.deepEqual(await adds(page), []);
    });
    await run('Saved playlist · explicit checks, stable IDs and subset across reload', async page => {
      await save(page);
      assert.deepEqual(await adds(page), []);
      await page.reload();
      await input(page).fill('keep this draft');
      await start(page);
      await ready(page, next);
      const rows = sheet(page).locator('.entries li');
      assert.deepEqual(await rows.locator('.num').allTextContents(), ['2', '6']);
      assert.deepEqual(await adds(page), []);
      await rows.last().getByRole('checkbox').uncheck();
      await sheet(page).locator('.primary').click();
      await sheet(page).waitFor({ state: 'detached' });
      assert.equal(await input(page).inputValue(), 'keep this draft');
      const requests = await adds(page);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, list);
      assert.deepEqual(requests[0].selectedIndexes, [2]);
      assert.deepEqual(requests[0].probe.entries.map(e => e.url), [link + 'Cxxxxxxxxxx', link + 'Fxxxxxxxxxx']);
      await start(page);
      await ready(page, next);
      assert.deepEqual(await rows.locator('.num').allTextContents(), ['6']);
      await page.keyboard.press('Escape');
      await openSaved(page);
      await control(page, 'forget').click();
      await control(page, 'confirm').click();
      await savedItem(page, 0);
      assert.equal((await adds(page)).length, 1);
    });
    await run('Saved playlist · cancel, bad result, queue update and no new items', async page => {
      await save(page);
      await start(page);
      await page.keyboard.press('Escape');
      await page.locator('.probe-preview').waitFor({ state: 'detached' });
      await page.evaluate(value => window.fixture.settle('ok', value), next);
      await start(page);
      await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Other', heights: [], thumbnail: null }));
      await page.locator('.urlbar [role="alert"]').waitFor();
      assert.equal(await sheet(page).count(), 0);
      await start(page);
      await ready(page, next);
      await page.evaluate(value => window.fixture.publish(value), snapshot(['C', 'E', 'F'].map(id =>
        job(id, 'downloading', { url: link + id + 'xxxxxxxxxx' }))));
      await sheet(page).locator('.entries li').first().waitFor({ state: 'detached' });
      assert.equal(await sheet(page).locator('.primary').isDisabled(), true);
      assert.deepEqual(await adds(page), []);
    });
    await run('Saved playlist · uncertain add cannot be repeated without inspection', async page => {
      await save(page);
      await start(page);
      await ready(page, next);
      await page.evaluate(() => { window.fixture.addFailure = 'reject'; });
      await sheet(page).locator('.primary').click();
      await page.locator('[data-paste="inspect"]').waitFor();
      await openSaved(page);
      assert.equal(await control(page, 'check').isDisabled(), true);
      await page.keyboard.press('Escape');
      const variant = list + '&si=shared';
      const other = 'https://example.invalid/other';
      await input(page).fill(variant);
      assert.equal(await page.locator('.urlbar button[type=submit]').isDisabled(), true);
      await page.keyboard.press('Control+k');
      await page.keyboard.type('smart paste');
      await page.locator('[data-command=review]').click();
      // The link comes back once the search that was typed over it is done.
      assert.equal(await input(page).inputValue(), variant);
      await page.locator('.paste-review textarea').fill([variant, other].join('\n'));
      await page.locator('[data-paste=apply]').click();
      const held = page.locator('.paste-row[data-line="1"] input');
      assert.equal(await held.isDisabled(), true);
      assert.equal(await held.isChecked(), false);
      await page.locator('[data-paste=clear]').click();
      await page.locator('[data-paste=select]').click();
      assert.equal(await held.isChecked(), false);
      assert.equal(await page.locator('.paste-row[data-line="2"] input').isChecked(), true);
      await page.locator('[data-paste=prepare]').click();
      await page.waitForFunction(() => window.fixture.pending.length === 1);
      assert.equal(await page.evaluate(() => window.fixture.probes.at(-1)), other);
      await page.evaluate(() => window.fixture.settle('ok', { kind: 'media', title: 'Other', heights: [], thumbnail: null }));
      await sheet(page).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.urlbar [data-paste=inspect]').click();
      await page.locator('.urlbar [data-paste=retry]').click();
      await sheet(page).waitFor();
      assert.deepEqual(await sheet(page).locator('.entries .num').allTextContents(), ['2', '6']);
      assert.equal((await adds(page)).length, 1);
    });
  }
}
