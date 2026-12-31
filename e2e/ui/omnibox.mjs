/* global document, window, requestAnimationFrame */
// One field for links, downloads and tools (plan 2026-12-30, phase 2).
import assert from 'node:assert/strict';
import { group, job, snapshot } from './synthetic.mjs';

const field = page => page.locator('.urlbar input');
const panel = page => page.locator('.omnibox-results');
const option = (page, name) => page.locator('.omnibox-results [data-command="' + name + '"]');
const choice = (page, name) => page.locator('.omnibox-results [data-choice="' + name + '"]');
const selected = page => page.locator('.omnibox-results [aria-selected=true]');
const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const sent = page => page.evaluate(() => [window.fixture.commands, window.fixture.adds]);
const media = { kind: 'media', title: 'Checked', thumbnail: null, heights: [720] };

const queue = () => snapshot([
  job('talk', 'failed', { title: 'Conference keynote', reason: 'network error' }),
  ...Array.from({ length: 12 }, (_, i) => job('row-' + i, 'paused', { title: 'Lesson ' + i })),
  job('part-1', 'done', { title: 'مقدمة الدورة', groupId: group.id, index: 1 }),
  job('part-2', 'queued', { title: 'Hidden chapter', groupId: group.id, index: 2 }),
]);

export async function omnibox(check) {
  for (const language of ['en', 'ar']) {
    const opts = { language, snapshot: queue(), width: 720, height: 480 };
    const run = (name, action, more = {}) => check({ ...opts, ...more, name: 'One field · ' + name }, action);

    await run('the header fits every width and the results stay inside the window', async page => {
      for (const width of [720, 768, 800, 840, 841, 900, 901, 935, 936, 1010, 1011, 1099, 1100, 1320]) {
        await page.setViewportSize({ width, height: 520 });
        assert.ok(await page.locator('.app').evaluate(app =>
          [...app.querySelectorAll('.rail button, .urlbar button')].every(button => {
            const box = button.getBoundingClientRect();
            return box.width >= 24 && box.right <= window.innerWidth && box.left >= 0;
          })), 'controls at ' + width);
        assert.ok(await field(page).evaluate(el => el.getBoundingClientRect().width > 260), 'field at ' + width);
      }
      for (const [width, height] of [[720, 480], [1120, 740]]) {
        await page.setViewportSize({ width, height });
        await page.keyboard.press('Control+k');
        await panel(page).waitFor();
        assert.ok(await panel(page).evaluate(el => {
          const box = el.getBoundingClientRect();
          return box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth && box.height >= 150;
        }), 'results at ' + width);
        await page.keyboard.press('Escape');
        await panel(page).waitFor({ state: 'detached' });
      }
    });

    await run('Ctrl+K suggests, arrows wrap, and Escape closes before it clears', async page => {
      await page.locator('.rail-settings').focus();
      await page.keyboard.press('Control+k');
      await page.locator('.urlbar input:focus').waitFor();
      assert.equal(await selected(page).getAttribute('data-command'), 'filter-failed');
      await page.keyboard.press('ArrowUp');
      assert.equal(await selected(page).getAttribute('data-command'), 'settings');
      await page.keyboard.press('ArrowDown');
      assert.equal(await selected(page).getAttribute('data-command'), 'filter-failed');
      assert.equal(await field(page).getAttribute('aria-activedescendant'), 'omnibox-command-filter-failed');
      assert.match(await panel(page).getByRole('status').innerText(), /\d/);
      await page.keyboard.press('Enter');
      await page.locator('.app[data-filter=failed]').waitFor();
      assert.equal(await panel(page).count(), 0);
      await field(page).fill('???');
      assert.equal(await page.getByRole('option').count(), 0);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Escape');
      await panel(page).waitFor({ state: 'detached' });
      assert.equal(await field(page).inputValue(), '???');
      await page.keyboard.press('Escape');
      assert.equal(await field(page).inputValue(), '');
      assert.deepEqual(await sent(page), [[], []]);
    });

    await run('Enter runs the result that was marked, whatever the queue does meanwhile', async page => {
      const calm = snapshot(queue().jobs.filter(row => row.state !== 'failed'));
      const set = async next => { await page.evaluate(value => window.fixture.publish(value), next); await settle(page); };
      await set(calm);
      await page.keyboard.press('Control+k');
      await panel(page).waitFor();
      const first = await selected(page).getAttribute('data-command');
      assert.notEqual(first, 'filter-failed');
      await set(queue());
      await option(page, 'filter-failed').waitFor();
      assert.equal(await selected(page).getAttribute('data-command'), first);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+k');
      assert.equal(await selected(page).getAttribute('data-command'), 'filter-failed');
      await set(calm);
      assert.equal(await selected(page).count(), 0, 'A result that is gone leaves no mark on another one');
      await page.keyboard.press('Enter');
      await settle(page);
      assert.ok(await page.locator('.app[data-filter=all][data-view=pulse]').isVisible());
      await page.keyboard.press('ArrowDown');
      assert.equal(await selected(page).getAttribute('data-command'), first);
    });

    await run('undo leaves no link behind, and a cancelled check does not bring an older one back', async page => {
      const old = 'https://example.invalid/old';
      await field(page).fill(old);
      await field(page).selectText();
      await page.keyboard.type('example.org/b');
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.probe-preview').waitFor({ state: 'detached' });
      for (let i = 0; i < '.org/b'.length; i++) await page.keyboard.press('Backspace');
      assert.equal(await field(page).inputValue(), 'example');
      assert.equal(await choice(page, 'back').count(), 0);
      await page.keyboard.insertText('.org');
      await page.keyboard.press('Control+z');
      await settle(page);
      assert.doesNotMatch(await field(page).inputValue(), /org/);
      assert.equal(await choice(page, 'back').count(), 0);
    });

    await run('a link comes back after undo and redo of the search over it', async page => {
      const url = 'https://example.invalid/clip.mp4';
      await field(page).fill(url);
      await field(page).selectText();
      await page.keyboard.insertText('lesson');
      await page.keyboard.press('Control+z');
      assert.equal(await field(page).inputValue(), url);
      await page.keyboard.press('Control+y');
      assert.equal(await field(page).inputValue(), 'lesson');
      await choice(page, 'job').first().click();
      assert.equal(await field(page).inputValue(), url);
    });

    await run('a name whose download has just gone is not checked as a site', async page => {
      const named = [...queue().jobs, job('notes', 'done', { title: 'notes.md' })];
      await page.evaluate(value => window.fixture.publish(value), snapshot(named));
      await field(page).fill('notes.md');
      assert.equal(await selected(page).getAttribute('data-choice'), 'job');
      await page.evaluate(value => window.fixture.publish(value), queue());
      await choice(page, 'check').waitFor();
      await page.keyboard.press('Enter');
      await settle(page);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
    });

    await run('Ctrl+L and a returning focus never open the results', async page => {
      await field(page).fill('lesson');
      await panel(page).waitFor();
      await page.locator('.rail-settings').focus();
      await panel(page).waitFor({ state: 'detached' });
      await page.keyboard.press('Control+l');
      await page.locator('.urlbar input:focus').waitFor();
      await settle(page);
      assert.equal(await panel(page).count(), 0);
      await page.evaluate(() => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown',
        { key: 'ن', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true })));
      await panel(page).waitFor();
      await page.evaluate(() => window.fixture.offer({ url: 'https://example.invalid/offer', handoffId: 'incoming',
        probe: { kind: 'media', title: 'Incoming', heights: [], thumbnail: null } }));
      await page.locator('.sheet').waitFor();
      assert.equal(await panel(page).count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('.sheet').waitFor({ state: 'detached' });
      await settle(page);
      assert.equal(await panel(page).count(), 0, 'A closed offer must not bring the results back');
      assert.equal(await field(page).inputValue(), 'lesson');
    });

    await run('a result reveals a download that a filter and a closed playlist hide', async page => {
      await page.locator('.group .twisty').click();
      assert.equal(await page.locator('.group .twisty').getAttribute('aria-expanded'), 'false');
      await page.locator('.rail-filters button').nth(4).click();
      await field(page).fill('hidden');
      assert.equal(await selected(page).getAttribute('data-choice'), 'job');
      await page.keyboard.press('Enter');
      await page.locator('[data-queue-id="part-2"][data-toast-target]').waitFor();
      assert.ok(await page.evaluate(() => {
        const box = document.activeElement.getBoundingClientRect();
        return document.activeElement.closest('.job')?.dataset.queueId === 'part-2' && box.top >= 0 && box.bottom <= window.innerHeight;
      }));
      assert.deepEqual(await sent(page), [[], []]);
    });

    await run('Show all filters the list, and its Clear button leaves the field alone', async page => {
      await page.locator('.rail-filters button').nth(4).click();
      await field(page).fill('LESSON');
      assert.equal(await page.locator('.job').count(), 1, 'Typing alone must not filter the list');
      await choice(page, 'all').click();
      await page.locator('.list-search').waitFor();
      assert.equal(await page.locator('.job').count(), 12);
      assert.match(await page.locator('.list-search').innerText(), /12/);
      await field(page).fill('https://example.invalid/new');
      assert.equal(await page.locator('.job').count(), 12, 'A link in the field must not touch the search');
      await page.keyboard.press('Escape');
      await page.locator('[data-control=clear-search]').click();
      assert.equal(await page.locator('.list-search').count(), 0);
      assert.equal(await page.locator('.job').count(), 15);
      assert.equal(await field(page).inputValue(), 'https://example.invalid/new');
      assert.ok(await page.evaluate(() => document.activeElement.matches('.rail-filters button')));
    });

    await run('Retry all failed is offered only without a search', async page => {
      await page.locator('.rail-filters button').nth(4).click();
      await page.locator('[data-action=retryFailed]').waitFor();
      await field(page).fill('lesson');
      await choice(page, 'all').click();
      await page.locator('.rail-filters button').nth(4).click();
      await page.locator('.empty-filter').waitFor();
      assert.equal(await page.locator('[data-action=retryFailed]').count(), 0);
      await page.locator('.empty-filter button').click();
      assert.equal(await page.locator('.job').count(), 15);
    });

    await run('a link shows its host only, and one press brings back a link that a search replaced', async page => {
      const url = 'https://media.example.invalid/private/path?token=SECRET';
      await field(page).fill(url);
      assert.match(await panel(page).innerText(), /media\.example\.invalid/);
      assert.doesNotMatch(await panel(page).innerText(), /private|SECRET/);
      await page.keyboard.press('Control+k');
      await page.keyboard.type('lesson');
      assert.doesNotMatch(await panel(page).innerText(), /private|SECRET/);
      await choice(page, 'back').click();
      assert.equal(await field(page).inputValue(), url);
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [url]);
    });

    await run('a link that failed comes back with its error, and a tool found by name still gets it', async page => {
      await page.evaluate(() => {
        window.fetchly.onMediaProgress = () => () => {};
        window.fetchly.mediaTask = async () => ({ ok: true });
      });
      const url = 'https://example.invalid/clip.mp4';
      await field(page).fill(url);
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      await page.evaluate(() => window.fixture.settle('reject'));
      const error = page.locator('.urlbar .error[role=alert]');
      const message = await error.innerText();
      await page.keyboard.press('Control+k');
      await page.keyboard.type('clip from');
      assert.equal(await error.count(), 0, 'An error belongs to its link, not to the search');
      await option(page, 'remote').click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.equal(await dialog.locator('input').first().inputValue(), url);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await field(page).inputValue(), url);
      assert.equal(await error.innerText(), message);
    });

    await run('typing a search over a link keeps it whatever its first letter, and a name never becomes a link', async page => {
      const url = 'https://example.invalid/clip.mp4';
      await field(page).fill(url);
      await page.keyboard.press('Control+k');
      await page.keyboard.type('history');
      await choice(page, 'back').click();
      assert.equal(await field(page).inputValue(), url);
      await field(page).fill('');
      await page.keyboard.type('report.pdf');
      assert.equal(await choice(page, 'back').count(), 0);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });

    await run('holding Escape stops a check and keeps its link', async page => {
      const url = 'https://example.invalid/clip.mp4';
      await field(page).fill(url);
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      for (let i = 0; i < 4; i++) await page.keyboard.down('Escape');
      await page.keyboard.up('Escape');
      await page.locator('.probe-preview').waitFor({ state: 'detached' });
      assert.equal(await field(page).inputValue(), url);
    });

    await run('a link inside a sentence is checked and added as one exact address', async page => {
      await field(page).fill('شوف (https://example.invalid/watch?v=1) النهارده');
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      await page.evaluate(value => window.fixture.settle('ok', value), media);
      await page.locator('.dialog.sheet .dialog-actions .primary').click();
      await page.locator('.dialog.sheet').waitFor({ state: 'detached' });
      const url = 'https://example.invalid/watch?v=1';
      assert.deepEqual(await page.evaluate(() => [window.fixture.probes, window.fixture.adds.map(add => add.url)]), [[url], [url]]);
      assert.equal(await field(page).inputValue(), '');
    });

    await run('a text it cannot open is refused with a message and nothing is sent', async page => {
      for (const text of ['ftp://example.invalid/a', 'https://exam ple.invalid/a b.zip', 'https://example.invalid/a example.invalid/b.zip']) {
        await field(page).fill(text);
        assert.equal(await page.getByRole('option').count(), 0);
        await page.keyboard.press('Enter');
        await page.locator('.urlbar .error[role=alert]').waitFor();
        assert.equal(await field(page).inputValue(), text);
      }
      await field(page).fill('');
      assert.equal(await page.locator('.urlbar .error').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });

    await run('several links on one line go to Smart Paste', async page => {
      await field(page).fill('https://example.invalid/a and https://example.invalid/b');
      await page.keyboard.press('Enter');
      await page.locator('.paste-review').waitFor();
      assert.equal(await page.locator('.paste-row').count(), 2);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });

    await run('a running check keeps results to this screen, and Escape stops it first', async page => {
      await field(page).fill('https://example.invalid/slow');
      await page.keyboard.press('Enter');
      await page.locator('.probe-preview').waitFor();
      assert.ok(await page.locator('[data-control=tools]').isDisabled());
      await page.keyboard.press('Control+k');
      await settle(page);
      // The field still holds the link that is being checked, so there is nothing else to offer.
      assert.equal(await panel(page).count(), 0);
      await field(page).click();
      assert.equal(await panel(page).count(), 0, 'A link that is being checked is not a search without matches');
      await page.keyboard.press('Escape');
      await page.locator('.probe-preview').waitFor({ state: 'detached' });
      assert.equal(await field(page).inputValue(), 'https://example.invalid/slow');
      await page.evaluate(value => window.fixture.settle('ok', value), media);
      await settle(page);
      assert.equal(await page.locator('.sheet').count(), 0);
    });

    await run('Enter does nothing while an input method is composing', async page => {
      await field(page).fill('https://example.invalid/a');
      await field(page).evaluate(el => el.dispatchEvent(new window.KeyboardEvent('keydown',
        { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
      await settle(page);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });

    await run('tools take the typed text only when it is one link', async page => {
      await page.evaluate(() => {
        window.fetchly.onMediaProgress = () => () => {};
        window.fetchly.mediaTask = async () => ({ ok: true });
      });
      // A download with this name exists, so the text means that download and not a site.
      const named = snapshot([...queue().jobs, job('notes', 'done', { title: 'notes.md' })]);
      await page.evaluate(value => window.fixture.publish(value), named);
      for (const [text, expected] of [['notes.md', ''], ['see https://example.invalid/page now', 'https://example.invalid/page'], ['some words', ''],
        ['https://example.invalid/a https://example.invalid/b', '']]) {
        await field(page).fill(text);
        await page.locator('[data-control=tools]').click();
        await page.locator('[data-menu-action=find]').click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        assert.equal(await dialog.locator('input').first().inputValue(), expected);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await field(page).inputValue(), text);
      }
      await page.locator('[data-control=tools]').click();
      await page.locator('[data-menu-action=review]').click();
      await page.locator('.paste-review textarea').waitFor();
    });

    await run('Library hands Ctrl+K to the field', async page => {
      await page.locator('[data-control=library]').click();
      await page.locator('.library').waitFor();
      await page.keyboard.press('Control+k');
      await page.locator('.urlbar input:focus').waitFor();
      await panel(page).waitFor();
      assert.equal(await page.locator('.library').count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('[data-control=library]').click();
      await page.locator('.library').waitFor();
      await page.locator('[data-control=pulse]').click();
      await field(page).waitFor();
      await settle(page);
      assert.equal(await panel(page).count(), 0, 'An old request must not open the results again');
    });

    await run('settings commands land on their section', async page => {
      await page.keyboard.press('Control+Shift+k');
      await page.keyboard.type(language === 'en' ? 'مجلد' : 'folders');
      await option(page, 'folders').click();
      const drawer = page.locator('.drawer');
      await drawer.locator('[data-jump=folders]:focus').waitFor();
      const at = name => drawer.locator('.settings-nav [aria-current=location][data-target=' + name + ']').waitFor({ timeout: 2000 });
      await at('folders');
      await drawer.locator('.dialog-body').evaluate(body => { body.scrollTop = 0; });
      await at('appearance');
      await drawer.locator('.dialog-body').evaluate(body => { body.scrollTop = body.scrollHeight; });
      await at('browser');
      await page.keyboard.press('Control+k');
      assert.equal(await panel(page).count(), 0);
    });

    await run('no result sends anything to a download', async page => {
      await page.evaluate(() => {
        window.fetchly.onMediaProgress = () => () => {};
        window.fetchly.mediaTask = async () => ({ ok: true });
      });
      const names = ['filter-failed', 'atlas', 'pulse', 'review', 'find', 'remote', 'convert', 'insights', 'settings', 'library', 'appearance',
        'motion', 'sound', 'folders', 'speed', 'schedule', 'media', 'browser', 'updates', 'filter-all', 'filter-paused', 'filter-done'];
      const words = { 'filter-failed': 'failed', review: 'smart paste', remote: 'clip', updates: 'updates', media: 'subtitle', browser: 'pairing',
        speed: 'speed', 'filter-all': 'downloads all', 'filter-paused': 'paused', 'filter-done': 'downloads done', motion: 'animation', sound: 'audio' };
      for (const name of names) {
        await page.keyboard.press('Control+k');
        await panel(page).waitFor();
        await page.keyboard.type(words[name] ?? name);
        await option(page, name).click();
        await settle(page);
        if (await page.locator('.rail[inert]').count()) {
          await page.keyboard.press('Escape');
          await page.locator('.rail:not([inert])').waitFor();
        }
      }
      assert.deepEqual(await sent(page), [[], []]);
    });
  }
}
