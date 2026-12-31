/* global window, ClipboardEvent, DataTransfer, requestAnimationFrame */
import assert from 'node:assert/strict';
import { group, job, snapshot } from './synthetic.mjs';

const first = 'https://example.invalid/first?q=PRIVATE_QUERY#frag';
const second = 'https://example.invalid/second';
const mixed = [first, second, first, group.url, 'invalid text'].join('\r\n');
const media = { kind: 'media', title: 'Media A', thumbnail: null, heights: [1080] };
const directFile = (fileName, size = 1048576) => ({ kind: 'file', size, fileName, resumable: true });
async function reviewFiles(page, results) {
  await button(page, 'files').click();
  for (const probe of results) {
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    await settle(page, 'ok', probe);
  }
  await button(page, 'queue-files').waitFor();
}
const list = { kind: 'playlist', title: 'Playlist A', entries: [1, 2].map(index => ({
  index, title: 'Track ' + index, url: second + index, unavailable: false, reason: null,
})) };
const row = (page, line) => page.locator('.paste-row[data-line="' + line + '"] input');
const button = (page, name) => page.locator('[data-paste="' + name + '"]');
const input = page => page.locator('.urlbar input');
const frame = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const settle = (page, outcome = 'ok', probe = media) =>
  page.evaluate(([outcome, probe]) => window.fixture.settle(outcome, probe), [outcome, probe]);
const prepare = async page => {
  await button(page, 'prepare').click();
  await page.waitForFunction(() => window.fixture.pending.length === 1);
};
async function paste(page, text = mixed) {
  await input(page).focus();
  await input(page).evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  await frame(page);
  assert.ok(await page.locator('.paste-review').isVisible(), 'Review opens on multi-line paste');
}

export async function smartPaste(check) {
  const sample = snapshot([job('member', 'paused', { groupId: group.id, index: 1 })]);
  for (const language of ['en', 'ar']) {
    await check({ name: 'One confirmation for direct files preserves manual choices', language, snapshot: snapshot(),
      width: 720, height: 480 }, async page => {
      await paste(page, mixed);
      assert.ok(await page.locator('.paste-review footer').evaluate(el => el.getBoundingClientRect().bottom <= 480));
      await reviewFiles(page, [directFile('صوت.zip'), directFile('studio.zip', null), list]);
      assert.equal(await page.locator('.file-choice input:checked').count(), 2);
      assert.equal(await page.locator('.file-choice input:disabled').count(), 1);
      assert.doesNotMatch(await page.locator('.file-list').innerText(), /PRIVATE_QUERY|frag/);
      assert.ok(await page.locator('.file-list').evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 0);
      const firstFile = page.locator('.file-choice input').first();
      await firstFile.uncheck();
      await firstFile.check();
      await button(page, 'queue-files').evaluate(button => { button.click(); button.click(); });
      await row(page, 1).waitFor();
      assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.url)), [first, second]);
      assert.ok(await row(page, 1).isDisabled());
      assert.ok(await row(page, 2).isDisabled());
      assert.ok(await row(page, 4).isChecked());
    });
    await check({ name: 'Esc keeps a review that was opened empty, also when no control has the focus', language, snapshot: snapshot() }, async page => {
      const open = async () => {
        await page.locator('[data-control=tools]').click();
        await page.locator('[data-menu-action=review]').click();
      };
      await open();
      await page.locator('.paste-review textarea').fill([first, second].join('\n'));
      await button(page, 'apply').click();
      await row(page, 2).waitFor();
      // The button disables itself, which leaves the focus on the page.
      await button(page, 'clear').click();
      await frame(page);
      assert.ok(await page.evaluate(() => window.document.activeElement === window.document.body));
      await page.keyboard.press('Escape');
      await page.locator('.paste-review').waitFor({ state: 'detached' });
      await open();
      await row(page, 2).waitFor();
      assert.equal(await page.locator('.paste-row').count(), 2);
    });
    await check({ name: 'Close completed batch with duplicates and invalid text', language, snapshot: snapshot() }, async page => {
      const third = 'https://example.invalid/third';
      await paste(page, [first, second, third, second, 'bad line'].join('\n'));
      await prepare(page);
      for (let i = 0; i < 3; i++) {
        await page.waitForFunction(() => window.fixture.pending.length === 1);
        await settle(page);
        const sheet = page.locator('.dialog.sheet');
        await sheet.locator('.dialog-actions .primary').click();
        await page.waitForFunction(count => window.fixture.adds.length === count, i + 1);
      }
      await page.locator('.dialog.sheet').waitFor({ state: 'detached' });
      await frame(page);
      assert.equal(await page.locator('.paste-review, .paste-resume').count(), 0, 'No stale review');
      assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.url)), [first, second, third]);
      await paste(page, [first, second].join('\n'));
      assert.equal(await page.locator('.paste-row').count(), 2);
    });
    await check({ name: 'Keep a skipped link recoverable after adding the last selection', language, snapshot: snapshot() }, async page => {
      await paste(page, [first, second].join('\n'));
      await button(page, 'skip').click();
      await prepare(page);
      await settle(page);
      await page.locator('.dialog.sheet .dialog-actions .primary').click();
      await button(page, 'restore').click();
      assert.ok(await row(page, 1).isChecked());
      assert.ok(await row(page, 2).isDisabled());
      assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.url)), [second]);
    });
    await check({ name: 'private type hints for links on one host', language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
      const archive = 'https://example.invalid/hidden/document.zip?q=PRIVATE_QUERY';
      await paste(page, [archive, 'https://example.invalid/hidden/clip.mp4#fragment', archive, 'invalid'].join('\n'));
      assert.deepEqual(await page.locator('.paste-format').allTextContents(), ['ZIP', 'MP4', 'ZIP']);
      assert.doesNotMatch(await page.locator('.paste-list').innerHTML(), /PRIVATE_QUERY|document\.zip|clip\.mp4|fragment|\/hidden/u);
      assert.equal(await page.locator('.paste-list input:disabled:not(:checked)').count(), 2);
      assert.ok(await page.locator('.paste-format').first().evaluate(n => n.scrollWidth <= n.clientWidth));
      await page.locator('.paste-format').first().click();
      assert.ok(!await row(page, 1).isChecked());
    });
    await check({ name: 'distinct private queries get accessible host numbers independent of selection', language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
      const link = 'https://example.invalid/hidden/file.zip?source=';
      const one = link + 'private-one';
      const two = link + 'private-two';
      await paste(page, [one, '', 'https://other.invalid/hidden', two, one].join('\n'));
      const review = page.locator('.paste-list');
      const labels = () => review.locator('.paste-host-position').allTextContents();
      const firstLabel = language === 'en' ? 'Link 1 of 2' : 'الرابط 1 من 2';
      const secondLabel = language === 'en' ? 'Link 2 of 2' : 'الرابط 2 من 2';
      assert.deepEqual(await labels(), [firstLabel, secondLabel, firstLabel]);
      assert.doesNotMatch(await review.innerHTML(), /hidden\/file|file\.zip|source=|private-one|private-two/u);
      assert.ok(await row(page, 5).isDisabled());
      const choice = review.getByRole('checkbox', { name: secondLabel });
      assert.equal(await choice.count(), 1);
      await choice.press('Space');
      assert.ok(!await row(page, 4).isChecked());
      await review.locator('[data-line="4"] .paste-host-position').click();
      assert.ok(await row(page, 4).isChecked());
      await button(page, 'skip').click();
      assert.deepEqual(await labels(), [firstLabel, secondLabel, firstLabel]);
      assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.ok(await review.locator('.paste-host-position').evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth)));
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });
    await check({ name: 'same host and type keep original line identities and a single invalid warning', language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
      await paste(page, 'https://example.invalid/secret-one.zip\n\nhttps://example.invalid/secret-two.zip#private\ninvalid text');
      const list = page.locator('.paste-list');
      assert.doesNotMatch(await list.innerHTML(), /secret-one|secret-two|private|invalid text/u);
      assert.deepEqual(await list.locator('.paste-format').allTextContents(), ['ZIP', 'ZIP']);
      assert.equal(await list.locator('[data-state=invalid] svg').count(), 1);
      assert.equal(await list.locator('[data-state=invalid] .paste-state svg').count(), 1);
      const third = list.locator('[data-line="3"] .paste-number');
      assert.match(await third.innerText(), /3/u);
      await third.click();
      assert.ok(await row(page, 1).isChecked());
      assert.ok(!await row(page, 3).isChecked());
    });
    await check({ name: 'Check order follows original lines and updates after skipped and cleared selections', language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
      await paste(page, [first, '', second, second, 'invalid', group.url, second + '4'].join('\n'));
      const order = page.locator('.paste-order');
      const lines = () => order.locator('strong,b').allTextContents();
      const counts = () => order.locator('.paste-exceptions bdi').allTextContents();
      assert.deepEqual(await counts(), ['1', '1']);
      const line = n => (language === 'en' ? 'Line ' : 'السطر ') + n;
      assert.deepEqual(await lines(), [line(1), line(3)]);
      assert.equal(await order.locator('.paste-more').innerText(), language === 'en' ? '2 more' : 'روابط أخرى (2)');
      assert.equal(await button(page, 'discard').innerText(), language === 'en' ? 'Discard batch' : 'تجاهل المجموعة');
      await row(page, 3).uncheck();
      assert.deepEqual(await lines(), [line(1), line(6)]);
      await button(page, 'skip').click();
      assert.deepEqual(await lines(), [line(6), line(7)]);
      assert.deepEqual(await counts(), ['1', '1', '1']);
      assert.equal(await order.locator('.paste-more').count(), 0);
      await button(page, 'clear').click();
      assert.deepEqual(await lines(), []);
      assert.ok(await button(page, 'prepare').isDisabled());
      await button(page, 'restore').click();
      assert.deepEqual(await lines(), [line(1)]);
      assert.deepEqual(await counts(), ['1', '1']);
      await row(page, 7).check();
      await frame(page);
      assert.ok(await order.evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.ok(await page.locator('.paste-review footer').evaluate(el => el.getBoundingClientRect().bottom <= 480));
      await prepare(page);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first]);
      assert.deepEqual(await lines(), [line(1), line(7)]);
      await button(page, 'stop').click();
    });
    await check({ name: 'recover all three skipped links and individual choices', language, snapshot: snapshot(), width: 720, height: 480 }, async page => {
      await paste(page, [first, second, group.url, second, 'not a link'].join('\n'));
      assert.match(await button(page, 'prepare').innerText(), /1/u);
      await button(page, 'skip').click();
      assert.match(await button(page, 'prepare').innerText(), /2/u);
      assert.ok(await row(page, 2).evaluate(el => el.closest('.paste-row').getAttribute('aria-current') === 'step'));
      assert.equal(await page.locator('.paste-row[data-state=skipped] .paste-state svg').count(), 0);
      assert.equal(await page.locator('.paste-order strong').innerText(), language === 'en' ? 'Line 2' : 'السطر 2');
      assert.equal(await page.locator('.paste-order b').innerText(), language === 'en' ? 'Line 3' : 'السطر 3');
      await button(page, 'restore').click();
      const skipAll = async () => {
        for (let i = 0; i < 3; i++) await button(page, 'skip').press('Enter');
        assert.equal(await page.locator('[data-state="skipped"]').count(), 3);
        assert.deepEqual(await page.locator('.paste-exceptions bdi').allTextContents(), ['3', '1', '1']);
        assert.ok(await button(page, 'prepare').isDisabled());
        assert.ok(await button(page, 'select').isEnabled());
        assert.ok(await button(page, 'restore').isEnabled());
        assert.ok(await page.locator('.paste-tools').evaluate(el => el.scrollWidth <= el.clientWidth));
        assert.ok(await page.locator('.paste-review footer').evaluate(el => el.getBoundingClientRect().bottom <= 480));
        for (const line of [4, 5]) assert.ok(await row(page, line).isDisabled());
      };
      await skipAll();
      await page.keyboard.press('Escape');
      await page.locator('.paste-resume').click();
      await row(page, 2).press('Space');
      assert.equal(await page.locator('[data-state="ready"] input:checked').count(), 1);
      await row(page, 2).press('Space');
      await button(page, 'restore').press('Enter');
      assert.ok(!await row(page, 2).isChecked());
      assert.ok(await row(page, 1).evaluate(el => el.matches(':focus')));
      assert.equal(await page.locator('.paste-row input:checked').count(), 2);
      await button(page, 'select').press('Enter');
      await skipAll();
      await button(page, 'select').press('Enter');
      assert.equal(await page.locator('[data-state="ready"] input:checked').count(), 3);
      assert.equal(await button(page, 'restore').count(), 0);
      assert.ok(await button(page, 'prepare').isEnabled());
      assert.deepEqual(await page.evaluate(() => [window.fixture.probes.length, window.fixture.adds.length]), [0, 0]);
      await prepare(page);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first]);
      await button(page, 'stop').click();
    });
    for (const view of ['pulse', 'atlas']) {
      await check({ name: view + ' review, duplicate, private Escape and playlist', language, snapshot: sample, width: 720, height: 480 }, async page => {
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        await input(page).fill('keep draft');
        await input(page).evaluate(node => node.setSelectionRange(2, 7, 'backward'));
        await paste(page);
        assert.equal(await page.locator('.paste-row').count(), 5);
        assert.ok(await row(page, 3).isDisabled());
        assert.ok(!(await row(page, 4).isChecked()));
        assert.ok(await row(page, 5).isDisabled());
        await row(page, 2).uncheck();
        await page.keyboard.press('Escape');
        await page.locator('.paste-review').waitFor({ state: 'hidden' });
        assert.equal(await input(page).inputValue(), 'keep draft');
        assert.deepEqual(await input(page).evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]),
          [2, 7, 'backward']);
        assert.equal(await page.locator('textarea:visible').count(), 0);
        await page.locator('.paste-resume').click();
        assert.doesNotMatch(await page.locator('body').innerText(), /PRIVATE_QUERY/);
        assert.ok(!await row(page, 2).isChecked());
        await button(page, 'edit').click();
        await button(page, 'apply').click();
        assert.ok(!await row(page, 2).isChecked());
        assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
        await prepare(page);
        await settle(page, 'ok', list);
        const sheet = page.locator('.dialog.sheet');
        await sheet.locator('input[type=checkbox]').first().uncheck();
        await sheet.locator('.dialog-actions .primary').click();
        await page.waitForFunction(() => window.fixture.adds.length === 1);
        assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => [a.url, a.selectedIndexes])), [[first, [2]]]);
      });
    }
  }
  const run = (name, task) => check({ name, language: 'en', snapshot: sample }, task);
  for (const outcome of ['ok', 'reject', 'fail']) {
    await run('superseded single finishes during a newer submit ' + outcome, async page => {
      await input(page).fill(first);
      await input(page).press('Enter');
      await paste(page);
      await page.keyboard.press('Escape');
      await input(page).fill(second);
      await input(page).press('Enter');
      await page.waitForFunction(() => window.fixture.pending.length === 2);
      await settle(page, outcome);
      await frame(page);
      assert.equal(await page.locator('.dialog.sheet, .urlbar .error').count(), 0);
      assert.equal(await input(page).inputValue(), second);
      assert.ok(await page.locator('.urlbar button[type=submit]').isDisabled());
      await settle(page, 'ok', { ...media, title: 'Newer result' });
      await page.getByText('Newer result').waitFor();
      assert.equal(await input(page).inputValue(), '');
      await page.keyboard.press('Escape');
      await page.locator('.paste-resume').click();
      assert.ok(await row(page, 1).isChecked());
    });
    await run('supersede a single probe before prepare ' + outcome, async page => {
      await input(page).fill(second);
      await input(page).press('Enter');
      await paste(page);
      if (outcome !== 'ok') await page.keyboard.press('Escape');
      await settle(page, outcome);
      await frame(page);
      assert.equal(await page.locator('.dialog.sheet, .urlbar .error').count(), 0);
      assert.equal(await input(page).inputValue(), second);
      assert.ok(await page.locator('.urlbar button[type=submit]').isEnabled());
    });
  }
  await run('direct batch cancel drops late checks and stops after a pending Add', async page => {
    await paste(page, [first, second].join('\n'));
    await button(page, 'files').click();
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    await button(page, 'stop-files').click();
    await settle(page, 'ok', directFile('late.zip'));
    await frame(page);
    assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first]);
    await reviewFiles(page, [directFile('one.zip'), directFile('two.zip')]);
    await page.evaluate(() => { window.fixture.holdAdd = true; });
    await button(page, 'queue-files').click();
    await page.waitForFunction(() => !!window.fixture.releaseAdd);
    await page.keyboard.press('Escape');
    await page.locator('.paste-resume').click();
    await page.evaluate(() => window.fixture.releaseAdd());
    await row(page, 1).waitFor();
    assert.ok(await row(page, 1).isDisabled());
    assert.ok(await row(page, 2).isChecked());
    assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.url)), [first]);
  });
  await run('direct batch lost reply parks the uncertain row before any further submission', async page => {
    await paste(page, [first, second].join('\n'));
    await reviewFiles(page, [directFile('one.zip'), directFile('two.zip')]);
    await page.evaluate(() => { window.fixture.addFailure = 'reject'; });
    await button(page, 'queue-files').click();
    await page.locator('.paste-resume').click();
    await button(page, 'inspect').waitFor();
    assert.equal(await button(page, 'files').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.url)), [first]);
  });
  await run('browser handoff supersedes batch and parks late probe', async page => {
    await paste(page);
    await prepare(page);
    await page.evaluate(probe => window.fixture.offer({ handoffId: 'offer', url: 'https://example.invalid/offer', probe }), media);
    await page.locator('.dialog.sheet').waitFor();
    assert.equal(await page.locator('.paste-review:visible').count(), 0);
    await page.keyboard.press('Escape');
    await settle(page);
    await frame(page);
    assert.equal(await page.locator('.dialog.sheet').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.fixture.adds), []);
    await page.locator('.paste-resume').click();
    await row(page, 1).waitFor();
  });
  await run('browser handoff during the replace question keeps the new links', async page => {
    const third = 'https://example.invalid/third';
    const fourth = 'https://example.invalid/fourth';
    await paste(page);
    await page.keyboard.press('Escape');
    await page.locator('.paste-resume').waitFor();
    await paste(page, third + '\n' + fourth);
    await button(page, 'replace').waitFor();
    await page.evaluate(probe => window.fixture.offer({ handoffId: 'offer', url: 'https://example.invalid/offer', probe }), media);
    await page.locator('.dialog.sheet').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.dialog.sheet').waitFor({ state: 'detached' });
    await page.locator('.paste-resume').click();
    await button(page, 'replace').click();
    await row(page, 2).waitFor();
    assert.equal(await page.locator('.paste-row').count(), 2);
  });
  await run('probe failure, explicit retry, one pending Add, next row and stop', async page => {
    await paste(page);
    await prepare(page);
    await settle(page, 'fail');
    await button(page, 'retry').click();
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    await settle(page);
    await page.evaluate(() => { window.fixture.holdAdd = true; });
    const submit = page.locator('.dialog.sheet .dialog-actions .primary');
    await submit.evaluate(button => { button.click(); button.click(); });
    await page.keyboard.press('Escape');
    assert.ok(await submit.isDisabled());
    assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
    await page.evaluate(() => window.fixture.releaseAdd());
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first, first, second]);
    await button(page, 'stop').click();
    await settle(page);
    await frame(page);
    assert.equal(await page.locator('.dialog.sheet').count(), 0);
    await page.locator('.paste-resume').click();
    assert.ok(await row(page, 1).isDisabled());
    assert.ok(await row(page, 2).isChecked());
  });
  await run('changed playlist requires renewed selection', async page => {
    await paste(page);
    await prepare(page);
    await settle(page, 'ok', list);
    const sheet = page.locator('.dialog.sheet');
    await sheet.locator('input[type=checkbox]').last().uncheck();
    await page.keyboard.press('Escape');
    await page.locator('.paste-resume').click();
    await prepare(page);
    const entries = [{ ...list.entries[0], url: second + '/new' }, list.entries[1]];
    await settle(page, 'ok', { ...list, entries });
    await sheet.waitFor();
    assert.equal(await sheet.locator('input[type=checkbox]:checked').count(), 0);
    assert.ok(await sheet.locator('.dialog-actions .primary').isDisabled());
  });
  const submit = page => page.locator('.dialog.sheet .dialog-actions .primary');
  const single = async page => {
    await input(page).fill(first);
    await input(page).press('Enter');
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    await settle(page);
    await submit(page).waitFor();
  };
  for (const language of ['en', 'ar']) {
    const options = { language, snapshot: sample, width: 720, height: 480 };
    await check({ ...options, name: 'single and batch warnings identify separate checks without revealing links' }, async page => {
      await page.evaluate(() => { window.fixture.addFailure = 'reject'; });
      for (const [url, title] of [[first, 'Oldest'], [second, 'Newest']]) {
        await input(page).fill(url);
        await input(page).press('Enter');
        await page.waitForFunction(() => window.fixture.pending.length === 1);
        await settle(page, 'ok', { ...media, title });
        await submit(page).click();
        await submit(page).waitFor({ state: 'hidden' });
      }
      await paste(page, 'invalid\nhttps://example.invalid/third?PRIVATE_QUERY');
      await prepare(page);
      await settle(page);
      await submit(page).click();
      const bar = page.locator('.urlbar');
      await bar.locator('.paste-warning').nth(1).waitFor();
      const batch = language === 'en' ? /Smart Paste.*2/ : /اللصق الذكي.*2/;
      const latest = language === 'en' ? /latest.*2/i : /أحدث.*2/;
      assert.match(await bar.innerText(), latest);
      assert.match(await bar.innerText(), batch);
      assert.doesNotMatch(await bar.innerText(), /PRIVATE_QUERY|example\.invalid/);
      const inspections = bar.locator('[data-paste=inspect]');
      assert.equal(await inspections.and(page.getByRole('button', { name: batch })).count(), 1);
      const controls = await inspections.evaluateAll(buttons => buttons.map(button => {
        const bounds = button.getBoundingClientRect();
        const text = button.ownerDocument.createRange();
        text.selectNodeContents(button);
        return { top: bounds.top, bottom: bounds.bottom, lines: new Set([...text.getClientRects()].map(rect => rect.top)).size };
      }));
      assert.ok(controls[1].top > controls[0].bottom, 'Check queue targets must be separated');
      assert.deepEqual(controls.map(control => control.lines), [1, 1]);
      await inspections.and(page.getByRole('button', { name: latest })).click();
      await bar.locator('[data-paste=retry]').click();
      assert.match(await page.locator('.dialog.sheet').innerText(), /Newest/);
      await page.keyboard.press('Escape');
      await bar.locator('[data-paste=skip]').click();
      assert.equal(await bar.locator('[data-paste=retry]').count(), 0);
      assert.equal(await inspections.count(), 2);
      assert.doesNotMatch(await bar.innerText(), latest);
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 3);
      assert.equal(await bar.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      // After the check the link is still held, so its message stays and leads to the review.
      await inspections.and(page.getByRole('button', { name: batch })).click();
      await bar.locator('[data-paste=resume]').click();
      await button(page, 'retry').waitFor();
    });

    for (const target of ['draft', 'dock']) {
      await check({ ...options, name: 'late queue inspection after switching to ' + target }, async page => {
        await single(page);
        await page.evaluate(() => {
          window.fixture.addFailure = 'reject';
          window.fetchly.snapshot = () => new Promise(resolve => { window.fixture.resolveRead = resolve; });
        });
        await submit(page).click();
        await button(page, 'inspect').click();
        await page.waitForFunction(() => !!window.fixture.resolveRead);
        if (target === 'draft') await input(page).fill('next');
        else {
          await page.locator('[data-control=dock]').click();
          await page.locator('.fd-shell').waitFor();
        }
        await page.evaluate(next => window.fixture.resolveRead(next), sample);
        await frame(page);
        if (target === 'draft') {
          await page.keyboard.type('2');
          assert.equal(await input(page).inputValue(), 'next2');
          assert.ok(await button(page, 'retry').isEnabled());
        } else {
          await page.locator('.fd-open').click();
          await page.locator('.fd-shell').waitFor({ state: 'hidden' });
          assert.equal(await button(page, 'retry').count(), 0);
          assert.ok(await button(page, 'inspect').isEnabled());
        }
        assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
      });
    }
  }
  await run('playlist exclusions survive an intervening media probe', async page => {
    await paste(page);
    await prepare(page);
    await settle(page, 'ok', list);
    const items = page.locator('.dialog.sheet input[type=checkbox]');
    await items.last().uncheck();
    await page.keyboard.press('Escape');
    await page.locator('.paste-resume').click();
    await prepare(page);
    await settle(page);
    await submit(page).waitFor();
    assert.equal(await items.count(), 0);
    await page.keyboard.press('Escape');
    await page.locator('.paste-resume').click();
    await prepare(page);
    await settle(page, 'ok', list);
    assert.ok(await items.first().isChecked());
    assert.ok(!await items.last().isChecked());
    await submit(page).click();
    assert.deepEqual(await page.evaluate(() => window.fixture.adds[0].selectedIndexes), [1]);
  });
  await run('a media Add must not mark previously probed playlist members as added', async page => {
    await paste(page, [first, list.entries[0].url].join('\n'));
    await prepare(page);
    await settle(page, 'ok', list);
    await submit(page).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.paste-resume').click();
    await prepare(page);
    await settle(page);
    await submit(page).click();
    assert.equal(await page.evaluate(() => window.fixture.adds[0].selectedIndexes), null);
    assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first, first, list.entries[0].url]);
  });
  for (const language of ['en', 'ar']) {
    for (const panel of ['sheet', 'drawer']) {
      await check({ name: 'folder picker rejection in ' + panel, language, snapshot: sample }, async page => {
        if (panel === 'drawer') await page.locator('.rail-settings').click();
        else await single(page);
        const dialog = page.locator('.dialog.' + panel);
        const browse = dialog.locator(panel === 'drawer' ? 'label .row button' : '.destination .row button').first();
        await page.evaluate(() => {
          window.fetchly.pickFolder = async () => { throw Error('PRIVATE_DETAIL'); };
        });
        await browse.click();
        await frame(page);
        const alert = dialog.locator('[role=alert]');
        assert.ok(await alert.isVisible());
        assert.match(await alert.innerText(), language === 'en' ? /folder/i : /المجلد/);
        assert.doesNotMatch(await alert.innerText(), /PRIVATE_DETAIL/);
        await page.evaluate(() => { window.fetchly.pickFolder = async () => 'C:\\New'; });
        await browse.click();
        assert.equal(await dialog.locator(panel === 'drawer' ? 'label .row input' : '#add-dir').first().inputValue(), 'C:\\New');
        assert.equal(await alert.count(), 0);
      });
    }
  }
  const accepted = snapshot([job('accepted', 'queued', { url: first })]);
  await run('ordinary playlist retry preserves exclusions even after closing it', async page => {
    await input(page).fill(first);
    await input(page).press('Enter');
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    await settle(page, 'ok', list);
    const item = page.locator('.dialog.sheet input[type=checkbox]').last();
    await item.uncheck();
    await page.evaluate(() => { window.fixture.addFailure = 'reject'; });
    await submit(page).click();
    await button(page, 'inspect').click();
    await button(page, 'retry').click();
    assert.ok(!await item.isChecked());
    await page.keyboard.press('Escape');
    assert.ok(await button(page, 'retry').isVisible());
    await button(page, 'retry').click();
    assert.ok(!await item.isChecked());
    await page.evaluate(() => { window.fixture.addFailure = null; });
    await submit(page).click();
    await frame(page);
    assert.equal(await button(page, 'retry').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.selectedIndexes)), [[1], [1]]);
  });
  await run('unconfirmed single blocks its own review row but not a different link', async page => {
    await single(page);
    await page.evaluate(() => { window.fixture.addFailure = 'reject'; });
    await submit(page).click();
    await button(page, 'inspect').waitFor();
    await paste(page);
    assert.ok(await row(page, 1).isDisabled());
    assert.ok(!await row(page, 1).isChecked());
    await prepare(page);
    await settle(page);
    await submit(page).waitFor();
    await page.keyboard.press('Escape');
    await submit(page).waitFor({ state: 'hidden' });
    await input(page).fill(second);
    assert.ok(await page.locator('.urlbar button[type=submit]').isEnabled());
    await input(page).press('Enter');
    await frame(page);
    assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first, second, second]);
    await settle(page);
    await submit(page).waitFor();
    await page.keyboard.press('Escape');
    await button(page, 'inspect').click();
    await button(page, 'retry').waitFor();
    assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
  });
  await run('ordinary retry cannot replace another link while its probe is pending', async page => {
    await single(page);
    await page.evaluate(() => { window.fixture.addFailure = 'reject'; });
    await submit(page).click();
    await button(page, 'inspect').click();
    await button(page, 'retry').waitFor();
    await input(page).fill(second);
    await input(page).press('Enter');
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    assert.ok(await button(page, 'retry').isDisabled());
    await settle(page);
    await submit(page).waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await button(page, 'retry').isEnabled());
  });
  await run('a resumed review cannot confirm an inspection still in flight behind it', async page => {
    await paste(page);
    await prepare(page);
    await settle(page);
    await page.evaluate(() => {
      window.fixture.addFailure = 'reject';
      window.fetchly.snapshot = () => new Promise(resolve => { window.fixture.resolveRead = resolve; });
    });
    await submit(page).click();
    await button(page, 'inspect').click();
    await page.locator('.paste-resume').click();
    await page.evaluate(next => window.fixture.resolveRead(next), accepted);
    await frame(page);
    assert.equal(await button(page, 'retry').count(), 0);
    assert.ok(await page.locator('.paste-review [data-paste=inspect]').isEnabled());
  });
  await run('a failed inspection keeps retry locked until a fresh read succeeds', async page => {
    await paste(page);
    await prepare(page);
    await settle(page);
    await page.evaluate(() => {
      window.fixture.addFailure = 'reject';
      window.fetchly.snapshot = async () => { throw Error('PRIVATE_DETAIL'); };
    });
    await submit(page).click();
    await button(page, 'inspect').click();
    await frame(page);
    assert.match(await page.locator('.paste-warning').innerText(), /could not|couldn’t|failed/i);
    assert.doesNotMatch(await page.locator('body').innerText(), /PRIVATE_DETAIL/);
    await page.locator('.paste-resume').click();
    assert.equal(await button(page, 'retry').count(), 0);
    await page.evaluate(snapshot => { window.fetchly.snapshot = async () => snapshot; }, accepted);
    await button(page, 'inspect').click();
    await page.locator('[data-queue-id=accepted]').waitFor();
    await page.locator('.paste-resume').click();
    assert.ok(await button(page, 'retry').isEnabled());
    assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
  });
  await run('late inspection reply cannot overwrite a newer queue notification', async page => {
    await paste(page);
    await prepare(page);
    await settle(page);
    await page.evaluate(() => {
      window.fixture.addFailure = 'reject';
      window.fetchly.snapshot = () => new Promise(resolve => { window.fixture.resolveRead = resolve; });
    });
    await submit(page).click();
    await button(page, 'inspect').click();
    assert.ok(await page.evaluate(() => !!window.fixture.resolveRead));
    await page.evaluate(next => window.fixture.publish(next), accepted);
    await page.locator('[data-queue-id=accepted]').waitFor();
    await page.evaluate(stale => window.fixture.resolveRead(stale), sample);
    await frame(page);
    assert.ok(await page.locator('[data-queue-id=accepted]').isVisible());
  });
  for (const failure of ['reject', 'unexpected']) {
    await run('ordinary Add needs inspection and confirmation after ' + failure, async page => {
      await paste(page);
      await row(page, 2).uncheck();
      await page.keyboard.press('Escape');
      await single(page);
      await page.evaluate(([failure, accepted]) => {
        window.fixture.addFailure = failure;
        if (failure === 'reject') window.fixture.publish(accepted);
      }, [failure, accepted]);
      await submit(page).click();
      await frame(page);
      assert.equal(await submit(page).count(), 0, 'no resubmission after an unconfirmed Add');
      assert.doesNotMatch(await page.locator('body').innerText(), /PRIVATE_DETAIL|PRIVATE_QUERY/);
      await input(page).fill(first);
      await input(page).press('Enter');
      assert.equal(await page.evaluate(() => window.fixture.probes.length), 1);
      assert.equal(await button(page, 'retry').count(), 0);
      await button(page, 'inspect').click();
      await button(page, 'retry').waitFor();
      assert.equal(await page.evaluate(() => window.fixture.reads.filter(read => read === 'snapshot').length), 2);
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
      await button(page, 'retry').click();
      await submit(page).waitFor();
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
      await page.evaluate(() => { window.fixture.addFailure = null; });
      await submit(page).click();
      assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => a.url)), [first, first]);
      await page.locator('.paste-resume').click();
      assert.ok(!await row(page, 2).isChecked());
    });
    await run('restoring a skipped unconfirmed Add requires a fresh queue check ' + failure, async page => {
      await paste(page);
      await prepare(page);
      await settle(page);
      await page.evaluate(f => { window.fixture.addFailure = f; }, failure);
      await submit(page).click();
      await button(page, 'inspect').click();
      await page.locator('.paste-resume').click();
      await button(page, 'retry').waitFor();
      await button(page, 'skip').click();
      await button(page, 'select').click();
      assert.ok(!await row(page, 1).isChecked());
      await button(page, 'restore').click();
      await button(page, 'inspect').waitFor();
      assert.equal(await button(page, 'retry').count(), 0);
      assert.ok(await row(page, 1).isDisabled());
      assert.deepEqual(await page.evaluate(() => [window.fixture.probes.length, window.fixture.adds.length]), [1, 1]);
    });
    for (const mode of ['suggested', 'manual']) await run('uncertain Add keeps the ' + mode + ' folder after ' + failure, async page => {
      await paste(page);
      await prepare(page);
      await settle(page);
      const dir = page.locator('#add-dir');
      const original = mode === 'manual' ? 'C:\\Custom' : 'C:\\Example';
      if (mode === 'manual') await dir.fill(original);
      await page.evaluate(f => { window.fixture.addFailure = f; }, failure);
      await submit(page).click();
      await button(page, 'inspect').waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(), /PRIVATE_DETAIL|PRIVATE_QUERY/);
      assert.deepEqual(await page.evaluate(() => [window.fixture.adds.length, window.fixture.probes.length]), [1, 1]);
      await page.evaluate(snapshot => {
        window.fetchly.snapshot = async () => snapshot;
        const preview = window.fetchly.previewFolder;
        window.fetchly.previewFolder = async request => {
          const result = await preview(request);
          return { ...result, value: { ...result.value, dir: 'C:\\New' } };
        };
      }, accepted);
      await button(page, 'inspect').click();
      await page.locator('[data-queue-id=accepted]').waitFor();
      await page.locator('.paste-resume').click();
      await button(page, 'retry').click();
      assert.ok(await row(page, 1).isChecked());
      await prepare(page);
      await settle(page);
      const reset = page.getByRole('button', { name: 'Use suggestion', exact: true });
      await reset.waitFor();
      assert.equal(await dir.inputValue(), original);
      if (mode === 'suggested') {
        assert.ok(await submit(page).isDisabled());
        await reset.click();
        assert.equal(await dir.inputValue(), 'C:\\New');
      }
      assert.ok(await submit(page).isEnabled());
      assert.equal(await page.evaluate(() => window.fixture.adds.length), 1);
      await page.evaluate(() => { window.fixture.addFailure = null; });
      await submit(page).click();
      await page.waitForFunction(() => window.fixture.pending.length === 1);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [first, first, second]);
      assert.deepEqual(await page.evaluate(() => window.fixture.adds.map(a => [a.url, a.dir, a.folderChoice])), [
        [first, original, { mode, confirmed: false }],
        [first, mode === 'manual' ? original : 'C:\\New', { mode, confirmed: false }],
      ]);
    });
  }
}
