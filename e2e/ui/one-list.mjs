/* global document, window, requestAnimationFrame */
// One Downloads list instead of Pulse, Atlas and Library (plan 2026-12-30, phase 3).
import assert from 'node:assert/strict';
import { group, groupAction, job, snapshot } from './synthetic.mjs';

const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const publish = async (page, jobs) => { await page.evaluate(next => window.fixture.publish(next), snapshot(jobs)); await settle(page); };
const commands = page => page.evaluate(() => window.fixture.commands);
const rows = page => page.locator('.jobs > li').evaluateAll(items => items.map(li => li.dataset.section ? '# ' + li.dataset.section : li.dataset.queueId ?? 'more'));
const focusedRow = page => page.evaluate(() => document.activeElement.closest('[data-queue-id]')?.dataset.queueId ?? null);
const row = (page, id) => page.locator('[data-queue-id="' + id + '"]');
const failures = n => Array.from({ length: n }, (_, i) => job('bad-' + i, 'failed', { reason: 'network error' }));
const member = (id, state, index) => job(id, state, { groupId: group.id, index });
const link = 'https://example.invalid/new';
const media = { kind: 'media', title: 'Added', thumbnail: null, heights: [720] };

export async function oneList(check) {
  for (const language of ['en', 'ar']) for (const view of ['pulse', 'atlas']) {
    const run = (name, jobs, action, more = {}) => check({ language, snapshot: snapshot(jobs), ...more, name: view + ' one list · ' + name }, async page => {
      if (view === 'atlas') await page.locator('[data-control=atlas]').click();
      await page.locator('.app[data-view=' + view + ']').waitFor();
      await action(page);
    });
    const headed = (...names) => view === 'pulse' ? names : names.filter(name => !name.startsWith('#'));

    await run('sections in order, three failures and a button that opens the rest', [
      job('done', 'done'), job('wait', 'queued'), ...failures(5), member('m1', 'done', 1), member('m2', 'failed', 2), member('m3', 'queued', 3),
    ], async page => {
      assert.deepEqual(await rows(page), headed('# attention', 'bad-0', 'bad-1', 'bad-2', 'more', '# unfinished', 'wait', group.id, '# finished', 'done'));
      // The playlist says what failed inside it, also while it is closed.
      assert.match(await page.locator('.group .job-status').innerText(), /1/);
      const more = page.locator('[data-action=showFailed]');
      const shown = await page.locator('.rail-filters button').last().locator('.rail-count').innerText();
      assert.equal(shown, '6', 'A failed playlist item counts too');
      assert.ok((await more.innerText()).includes(shown), 'The button and the filter show the same number');
      await more.press('Enter');
      await page.locator('.app[data-filter=failed]').waitFor();
      assert.ok(await page.locator('.rail-filters [data-filter=failed]').evaluate(el => el === document.activeElement), 'The focus stays on the page');
      assert.equal(await page.locator('.job').count(), 6);
      assert.deepEqual(await commands(page), []);
    });

    await run('a row keeps its element, its focus and its place when it changes section', [job('a', 'downloading'), ...failures(3), job('b', 'queued')], async page => {
      const name = row(page, 'a').locator('.job-name');
      await name.focus();
      await row(page, 'a').evaluate(el => { el.dataset.same = 'yes'; });
      for (const state of ['done', 'failed']) {
        // Listed after the others, so it is the fourth failure and past the limit.
        await publish(page, [...failures(3), job('a', state), job('b', 'queued')]);
        assert.equal(await row(page, 'a').getAttribute('data-same'), 'yes', state);
        assert.equal(await focusedRow(page), 'a', state);
      }
      assert.deepEqual((await rows(page)).filter(id => id.startsWith('bad') || id === 'a'), ['bad-0', 'bad-1', 'bad-2', 'a']);
    });

    await run('Pause all sends waiting downloads first, then Resume all keeps the order', [job('run', 'downloading'), job('wait', 'queued'), job('held', 'paused')], async page => {
      const button = page.locator('[data-action=changeAll]');
      await button.evaluate(el => { el.click(); el.click(); });
      await page.waitForFunction(() => window.fixture.commands.length === 2);
      assert.deepEqual(await commands(page), [['job', 'wait', 'pause'], ['job', 'run', 'pause']]);
      await publish(page, [job('run', 'paused'), job('wait', 'paused'), job('cut', 'paused', { interrupted: true })]);
      assert.equal(await button.getAttribute('data-verb'), 'resume');
      await button.press('Enter');
      await page.waitForFunction(() => window.fixture.commands.length === 4);
      await settle(page);
      assert.ok(await button.evaluate(el => el === document.activeElement), 'The button keeps the focus');
      assert.deepEqual((await commands(page)).slice(2), [['job', 'run', 'resume'], ['job', 'wait', 'resume']]);
      await page.locator('.rail-filters button').nth(2).click();
      assert.equal(await button.count(), 0, 'Never beside a filter that hides part of what it changes');
    });

    await run('Pause all never turns into Resume all under a held key, a double click or another filter', [job('run', 'downloading'), job('wait', 'queued')], async page => {
      const button = page.locator('[data-action=changeAll]');
      await page.evaluate(() => {
        const send = window.fetchly.job;
        window.fetchly.job = async (...args) => { await new Promise(done => { window.fixture.next = done; }); return send(...args); };
      });
      await button.press('Enter');
      await publish(page, [job('run', 'paused'), job('wait', 'paused')]);
      assert.equal(await button.getAttribute('data-verb'), 'pause', 'The button keeps what it is sending');
      await page.locator('.rail-filters [data-filter=paused]').click();
      await page.locator('.rail-filters [data-filter=all]').click();
      await button.press('Enter');
      for (let i = 0; i < 2; i++) { await page.evaluate(() => window.fixture.next()); await settle(page); }
      assert.deepEqual(await commands(page), [['job', 'wait', 'pause'], ['job', 'run', 'pause']]);
      assert.equal(await button.getAttribute('data-verb'), 'resume');
      await button.evaluate(el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 2 })));
      await button.focus();
      assert.ok(await button.evaluate(el => !el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }))));
      await settle(page);
      assert.equal((await commands(page)).length, 2);
    });

    await run('a press on Pause all that ends on Resume all does nothing', [job('run', 'downloading'), job('held', 'paused')], async page => {
      const button = page.locator('[data-action=changeAll]');
      const box = await button.boundingBox();
      for (const [down, up] of [
        [() => page.keyboard.down('Space'), () => page.keyboard.up('Space')],
        [() => page.keyboard.down('Space'), async () => {
          for (const key of ['Shift', 'Enter']) await page.keyboard.press(key);
          await settle(page);
          await page.keyboard.up('Space');
        }],
        [async () => { await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down(); }, () => page.mouse.up()],
      ]) {
        await publish(page, [job('run', 'downloading'), job('held', 'paused')]);
        await button.focus();
        await down();
        await publish(page, [job('run', 'done'), job('held', 'paused')]);
        assert.equal(await button.getAttribute('data-verb'), 'resume');
        await up();
        await settle(page);
        assert.deepEqual(await commands(page), []);
      }
      await button.press('Space');
      await settle(page);
      assert.deepEqual(await commands(page), [['job', 'held', 'resume']], 'A new press means what the button says now');
      await publish(page, [job('run', 'downloading'), job('held', 'paused')]);
      await page.mouse.move(box.x + 10, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(box.x + 10, box.y + 200);
      await page.mouse.up();
      await publish(page, [job('run', 'done'), job('held', 'paused')]);
      await button.evaluate(el => el.click());
      await settle(page);
      assert.equal((await commands(page)).length, 2, 'A press that ended outside does not block the next click of a tool');
    });

    await run('a failure past the limit goes back behind the button when the focus leaves the list', failures(4), async page => {
      const failed = async () => (await rows(page)).filter(id => id.startsWith('bad') || id === 'more');
      await page.locator('.urlbar input').fill('bad-3');
      await page.keyboard.press('Enter');
      await page.locator('[data-queue-id=bad-3][data-toast-target]').waitFor();
      assert.deepEqual(await failed(), ['bad-0', 'bad-1', 'bad-2', 'bad-3']);
      await row(page, 'bad-3').locator('[data-action=more]').click();
      await page.locator('.file-menu').waitFor();
      assert.deepEqual(await failed(), ['bad-0', 'bad-1', 'bad-2', 'bad-3'], 'Its own menu does not hide it');
      await page.keyboard.press('Escape');
      await page.locator('.rail-settings').focus();
      await settle(page);
      assert.deepEqual(await failed(), ['bad-0', 'bad-1', 'bad-2', 'more']);
      await page.locator('.urlbar input').focus();
      await page.keyboard.press('Control+k');
      await page.keyboard.type('bad-3');
      await page.keyboard.press('Enter');
      await page.locator('[data-queue-id=bad-3][data-toast-target]').waitFor();
      await page.mouse.click(4, page.viewportSize().height - 4);
      assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
      await settle(page);
      assert.deepEqual(await failed(), ['bad-0', 'bad-1', 'bad-2', 'more'], 'A press on an empty place leaves the list too');
    });

    await run('a playlist closed under one filter still shows what another filter finds', [member('m1', 'paused', 1), member('m2', 'failed', 2)], async page => {
      await page.locator('.rail-filters [data-filter=paused]').click();
      await page.locator('.group [data-action=show]').click();
      assert.equal(await page.locator('.group .job').count(), 0);
      await page.locator('.rail-filters [data-filter=failed]').click();
      assert.deepEqual(await page.locator('.group .job').evaluateAll(items => items.map(el => el.dataset.queueId)), ['m2']);
      await page.locator('.rail-filters [data-filter=paused]').click();
      assert.equal(await page.locator('.group .job').count(), 0, 'The choice holds for its own filter');
    });

    await run('a playlist opens among matches and keeps its own choice in the whole list', [member('m1', 'done', 1), member('m2', 'queued', 2), job('x', 'done')], async page => {
      const show = page.locator('.group [data-action=show]');
      assert.equal(await page.locator('.group .job').count(), 0);
      await page.locator('.rail-filters button').nth(3).click();
      assert.deepEqual(await page.locator('.group .job').evaluateAll(items => items.map(el => el.dataset.queueId)), ['m1']);
      await page.locator('.rail-filters button').first().click();
      assert.equal(await page.locator('.group .job').count(), 0);
      await show.press('Enter');
      assert.equal(await page.locator('.group .job').count(), 2);
      assert.equal(await show.getAttribute('aria-expanded'), 'true');
      await (await groupAction(page, 'pause')).press('Enter');
      assert.deepEqual(await commands(page), [['group', group.id, 'pause']]);
    });

    await run('a playlist shows its date only once it has finished', [member('m1', 'done', 1), member('m2', 'queued', 2)], async page => {
      const date = page.locator('.group-head .job-added');
      assert.equal(await date.count(), 0);
      await publish(page, [member('m1', 'done', 1), member('m2', 'done', 2)]);
      assert.equal(await date.count(), 1);
    });

    await run('an open playlist menu closes when what it offers changes', [member('m1', 'queued', 1)], async page => {
      await groupAction(page, 'pause');
      await publish(page, [member('m1', 'failed', 1)]);
      await page.locator('.file-menu').waitFor({ state: 'detached' });
      assert.deepEqual(await commands(page), []);
    });

    const queue = Array.from({ length: 30 }, (_, i) => job('row-' + i, 'queued'));
    const add = async page => {
      await page.locator('.urlbar input').fill(link);
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      await page.evaluate(value => window.fixture.settle('ok', value), media);
      await page.locator('.dialog.sheet .dialog-actions .primary').click();
      await page.locator('.dialog.sheet').waitFor({ state: 'detached' });
    };
    await run('a new download is shown, focused and marked once', queue, async page => {
      await page.locator('.rail-filters button').last().click();
      await add(page);
      await publish(page, [...queue, job('new', 'queued', { url: link })]);
      await page.locator('[data-queue-id=new][data-toast-target]').waitFor();
      assert.equal(await focusedRow(page), 'new');
      assert.ok(await row(page, 'new').evaluate(el => {
        const box = el.getBoundingClientRect(), list = el.closest('main').getBoundingClientRect();
        return box.top >= list.top && box.bottom <= list.bottom + 1;
      }));
      await page.locator('.urlbar input').focus();
      await publish(page, [...queue, job('new', 'downloading', { url: link })]);
      assert.equal(await focusedRow(page), null, 'Later progress must not take the focus back');
    });

    await run('a new download is shown while an older text stays in the field', queue, async page => {
      await page.locator('.urlbar input').fill('report');
      await page.keyboard.press('Escape');
      await page.evaluate(([url, probe]) => window.fixture.offer({ handoffId: 'offer', url, probe }), [link, media]);
      await page.locator('.dialog.sheet .dialog-actions .primary').click();
      await page.locator('.dialog.sheet').waitFor({ state: 'detached' });
      await publish(page, [...queue, job('new', 'queued', { url: link })]);
      await page.locator('[data-queue-id=new][data-toast-target]').waitFor();
      assert.equal(await focusedRow(page), 'new');
      assert.equal(await page.locator('.urlbar input').inputValue(), 'report');
    });

    await run('the focus never lands on a link that Enter would check', [job('only', 'done')], async page => {
      await page.locator('.urlbar input').fill(link);
      await page.keyboard.press('Escape');
      await row(page, 'only').locator('[data-action=more]').focus();
      await publish(page, []);
      assert.ok(await page.evaluate(() => document.activeElement.matches('.rail-filters [aria-pressed=true]')));
    });

    await run('two added downloads that fail at once are both shown and marked past the limit', failures(3), async page => {
      const urls = [link + '1', link + '2'];
      await page.locator('.urlbar input').fill(urls.join(' '));
      await page.keyboard.press('Enter');
      await page.locator('.paste-review').waitFor();
      await page.locator('[data-paste=files]').click();
      for (const fileName of ['one.zip', 'two.zip']) {
        await page.waitForFunction(() => window.fixture.pending.length === 1);
        await page.evaluate(name => window.fixture.settle('ok', { kind: 'file', size: 1, fileName: name, resumable: true }), fileName);
      }
      await page.locator('[data-paste=queue-files]').click();
      await page.waitForFunction(() => window.fixture.adds.length === 2);
      await settle(page);
      if (await page.locator('.paste-review').count()) await page.keyboard.press('Escape');
      await page.locator('.paste-review').waitFor({ state: 'detached' });
      await publish(page, [...failures(3), ...urls.map((url, i) => job('new-' + i, 'failed', { url, reason: 'network error' }))]);
      await page.locator('[data-queue-id=new-1][data-toast-target]').waitFor();
      assert.equal(await page.locator('[data-toast-target]').count(), 2);
      assert.equal(await focusedRow(page), 'new-0');
    });

    await run('a late list does not take the focus from a user who moved on', queue, async page => {
      await add(page);
      await row(page, 'row-0').locator('[data-action=more]').focus();
      await page.keyboard.press('Tab');
      const at = await focusedRow(page);
      await publish(page, [...queue, job('new', 'queued', { url: link })]);
      assert.equal(await focusedRow(page), at);
      assert.notEqual(at, 'new');
      assert.equal(await page.locator('[data-toast-target]').count(), 0);
    });

    await run('a late list does not take the focus from a field that was edited or searched', queue, async page => {
      for (const act of [
        async () => { await page.keyboard.type('x'); await page.keyboard.press('Backspace'); },
        () => page.keyboard.press('Control+k'),
        () => page.locator('.urlbar input').click(),
      ]) {
        await publish(page, queue);
        await add(page);
        await page.locator('.urlbar input').focus();
        await act();
        await publish(page, [...queue, job('new', 'queued', { url: link })]);
        assert.ok(await page.evaluate(() => document.activeElement.matches('.urlbar input')));
        assert.equal(await page.locator('[data-toast-target]').count(), 0);
        await page.keyboard.press('Escape');
      }
    });

    await run('a text typed after Add keeps the focus', queue, async page => {
      await add(page);
      await page.locator('.urlbar input').fill('next');
      await publish(page, [...queue, job('new', 'queued', { url: link })]);
      assert.ok(await page.evaluate(() => document.activeElement.matches('.urlbar input')));
      assert.equal(await page.locator('[data-toast-target]').count(), 0);
    });

    await run('the empty screen offers the browser settings', [], async page => {
      await page.locator('.empty [data-action=connect]').click();
      await page.locator('.drawer [data-section=browser]:focus').waitFor();
    }, { width: 720, height: 480 });
  }
}
