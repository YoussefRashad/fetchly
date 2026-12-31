/* global window, document, NodeFilter, requestAnimationFrame */
import assert from 'node:assert/strict';
import { group, groupAction, job, snapshot } from './synthetic.mjs';

const labels = {
  en: {
    settings: 'Settings', done: 'Done', downloading: 'Downloading', pause: 'Pause', resume: 'Resume', retry: 'Retry',
    remove: 'Remove from list', openFolder: 'Open folder', cancelGroup: 'Cancel all', resumeGroup: 'Resume all',
    openFile: 'Open', rejected: /Couldn’t complete this action/, blocked: /Could not confirm that the download stopped/,
    starting: /The download tools are still starting/,
  },
  ar: {
    settings: 'الإعدادات', done: 'مكتمل', downloading: 'قيد التنزيل', pause: 'إيقاف مؤقت', resume: 'استئناف', retry: 'إعادة المحاولة',
    remove: 'إزالة من القائمة', openFolder: 'فتح المجلد', cancelGroup: 'إلغاء الكل', resumeGroup: 'استئناف الكل',
    openFile: 'فتح', rejected: /تعذّر إتمام الإجراء/, blocked: /تعذّر التأكد من توقف التنزيل/,
    starting: /ما زال تشغيل أدوات التنزيل جاريًا/,
  },
};

const A = 'https://example.invalid/a';
const B = 'https://example.invalid/b';
const media = { kind: 'media', title: 'Media A', thumbnail: null, heights: [1080] };
const link = page => page.locator('.urlbar input');
const submit = page => page.locator('.urlbar button[type="submit"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const render = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function switchLanguage(page, language) {
  const next = language === 'en' ? 'ar' : 'en';
  await button(page, labels[language].settings).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('select').filter({ has: page.locator('option[value="ar"]') }).selectOption(next);
  await dialog.locator('.dialog-actions .primary').click();
  await page.locator('html[lang="' + next + '"] .urlbar').waitFor();
  return next;
}

async function probeRace(page, language, outcome) {
  const input = link(page);
  await page.evaluate(() => {
    window.fixture.stopped = [];
    window.fetchly.cancelProbe = async id => { window.fixture.stopped.push(id); return { ok: true, value: null }; };
  });
  await input.fill(A);
  await input.press('Enter');
  assert.ok(await submit(page).isDisabled());
  if (outcome !== 'unchanged' && outcome !== 'current rejection') await input.fill(B);
  if (outcome === 'edited back') await input.fill(A);
  if (outcome === 'handoff') {
    await page.evaluate(probe => window.fixture.offer({
      url: 'https://example.invalid/handoff', handoffId: 'offer', probe: { ...probe, title: 'Browser offer' },
    }), media);
    await page.getByRole('dialog').getByText('Browser offer').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
  }
  if (outcome === 'language') await switchLanguage(page, language);
  await page.evaluate(({ outcome, media }) => window.fixture.settle(outcome, media), {
    outcome: outcome === 'current rejection' ? 'reject' : outcome, media,
  });
  await render(page);
  assert.deepEqual(await page.evaluate(() => window.fixture.probes), [A]);
  // Typing ends the check of the old link. It used to go on and open its window over the new text.
  const typed = outcome !== 'unchanged' && outcome !== 'current rejection';
  assert.equal(await page.evaluate(() => window.fixture.stopped.length), typed ? 1 : 0);
  if (outcome === 'unchanged') {
    const dialog = page.getByRole('dialog');
    await dialog.getByText(media.title).waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.adds), []);
    await dialog.locator('.dialog-actions .primary').click();
    await dialog.waitFor({ state: 'hidden' });
    const adds = await page.evaluate(() => window.fixture.adds);
    assert.deepEqual(adds.map(add => add.url), [A]);
    assert.deepEqual(adds[0].probe, media);
  } else {
    assert.equal(await page.getByRole('dialog').count(), 0);
  }
  if (outcome === 'unchanged') {
    assert.equal(await input.inputValue(), '');
    return;
  }
  const alert = page.locator('.urlbar [role="alert"]');
  if (outcome === 'current rejection') {
    assert.equal(await alert.count(), 1, 'Show a translated failure for the current probe');
    assert.match(await alert.innerText(), labels[language].rejected);
    assert.equal(await input.inputValue(), A);
  } else {
    assert.equal(await input.inputValue(), outcome === 'edited back' ? A : B, 'The newer draft must survive probe A');
    assert.equal(await alert.count(), 0, 'Stale probe errors must stay off draft B');
  }
  assert.ok(await submit(page).isEnabled(), 'The probe must release busy');
  await input.fill(B + '/edit');
  assert.equal(await input.inputValue(), B + '/edit');
}

const playlist = ['done', 'failed', 'skipped', 'paused'].map((state, i) =>
  job('member-' + i, state, { groupId: group.id, index: i + 1 }));
const commands = page => page.evaluate(() => window.fixture.commands);
const respond = (page, outcome) => page.evaluate(value => { window.fixture.outcome = value; }, outcome);
const focused = target => target.evaluate(element => document.activeElement === element);

async function publish(page, jobs) {
  await page.evaluate(next => window.fixture.publish(next), snapshot(jobs));
  await render(page);
}

async function confirmCancel(page, target, accept) {
  let message;
  page.once('dialog', dialog => {
    message = dialog.message();
    return accept ? dialog.accept() : dialog.dismiss();
  });
  await target.press('Enter');
  await render(page);
  assert.ok(message, 'Ask before cancelling');
  return message;
}

const more = page => page.locator('.group-head [data-action=more]');
const confirmGroup = async (page, accept) => confirmCancel(page, await groupAction(page, 'cancel'), accept);

async function cancelRow(page, selected, name, language) {
  const row = page.locator('[data-queue-id="' + selected.id + '"]');
  const cancel = page.locator('[data-menu-action="cancel"]');
  const more = row.locator('[data-action="more"]');
  await more.press('Enter');
  assert.equal(await row.locator('.job-name').textContent(), name);
  const message = await confirmCancel(page, cancel, false);
  assert.deepEqual(await commands(page), []);
  assert.ok(message.includes(name), 'Confirm the displayed name, including any allocated number');
  assert.ok(message.includes(selected.dir), 'Confirm the target folder');
  assert.match(message, language === 'en' ? /will be deleted/ : /سيُحذف/);
  await more.press('Enter');
  assert.equal(await confirmCancel(page, cancel, true), message);
  assert.deepEqual(await commands(page), [['job', selected.id, 'cancel']]);
}

async function idleMotion(page) {
  await page.locator('.rail-settings').click();
  const motion = page.locator('.drawer [data-control=motion]');
  const icon = () => motion.locator('svg').innerHTML();
  const enabled = await icon();
  await motion.click();
  assert.equal(await motion.getAttribute('aria-checked'), 'false');
  await page.locator('.app[data-reduced]').waitFor({ state: 'attached' });
  const disabled = await icon();
  assert.notEqual(disabled, enabled, 'Distinguish motion off even with no animation');
  await motion.click();
  assert.equal(await icon(), enabled);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.drawer [data-control=motion]:disabled').waitFor();
  assert.equal(await icon(), disabled);
  assert.ok((await motion.locator('small').innerText()).trim(), 'Say why it cannot change');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // No Save: it holds after Escape and after the window opens again, together with the layout.
  await motion.click();
  await page.keyboard.press('Escape');
  await page.locator('[data-control=atlas]').click();
  await page.reload();
  await page.locator('.app[data-view=atlas][data-reduced]').waitFor();
}

async function cancelScope(page, language, collapsed) {
  const names = labels[language];
  await button(page, names.done).click();
  if (collapsed) await button(page, group.title).click();
  const shown = collapsed ? 0 : 1;
  assert.equal(await page.locator('.group-members .job').count(), shown);
  await verifyDescriptions(more(page), group.title);
  assert.equal(await (await groupAction(page, 'cancel')).innerText(), names.cancelGroup);
  const message = await confirmGroup(page, false);
  assert.deepEqual(await commands(page), [], 'Back must send no commands');
  assert.ok(message.includes(group.title));
  const expected = language === 'en'
    ? ['Remove all 4', shown + ' shown', '1 matches the filter', '1 unfinished item hidden', 'Finished files are kept',
      'Partial files may be deleted for 2', 'failed downloads', '2 hidden']
    : ['إزالة كل', 'وعددها 4', 'المعروض ' + shown, 'المطابق للتصفية 1', 'غير المكتمل المخفي 1',
      'ستبقى الملفات المكتملة', 'قد تُحذف الملفات الجزئية لعناصر عددها 2', 'التنزيلات الفاشلة', 'المخفي منها 2'];
  for (const part of expected) assert.ok(message.includes(part), 'Missing playlist impact: ' + part);
  await respond(page, 'fail');
  await confirmGroup(page, true);
  assert.deepEqual(await commands(page), [['group', group.id, 'cancel']]);
  assert.match(await page.locator('.banners').innerText(), names.blocked);
  assert.ok(await focused(more(page)));
  await publish(page, [playlist[3]]);
  assert.equal(await page.locator('.empty-filter button').count(), 1, 'Reflect the actual snapshot after a failed stop');
}

async function resumeScope(page, names) {
  const resume = await groupAction(page, 'resume');
  const text = page.locator('.group-scope');
  assert.equal(await resume.innerText(), names.resumeGroup);
  assert.equal(await resume.getAttribute('aria-disabled'), null);
  assert.deepEqual((await text.innerText()).match(/\d+/g).slice(-2), ['1', '1']);
  await resume.press('Enter');
  assert.deepEqual(await commands(page), [['group', group.id, 'resume']]);
  await publish(page, [{ ...playlist[3], interrupted: true }]);
  assert.equal(await (await groupAction(page, 'resume')).getAttribute('aria-disabled'), 'true');
  assert.deepEqual((await text.innerText()).match(/\d+/g).slice(-2), ['0', '1']);
}

async function failedAction(page, names, action, outcome) {
  const target = action === 'cancelGroup' ? more(page) : button(page, names[action]);
  await respond(page, outcome);
  if (action === 'cancelGroup') await confirmGroup(page, true);
  else await target.press('Enter');
  await render(page);
  const expected = action === 'cancelGroup' ? ['group', group.id, 'cancel']
    : action.startsWith('open') ? [action, 'first'] : ['job', 'first', action];
  assert.deepEqual(await commands(page), [expected]);
  const notice = page.locator('.banner[role="status"]');
  assert.equal(await notice.count(), 1, 'A failed command must show a notice');
  assert.match(await notice.innerText(), outcome === 'reject' ? names.rejected : action === 'retry' ? names.starting : names.blocked);
  assert.ok(await target.isEnabled() && await focused(target), 'Keep the failed action usable');
}

async function verifyDescriptions(control, name) {
  const descriptions = await control.evaluate(element =>
    (element.getAttribute('aria-describedby') ?? '').split(/\s+/).map(id => {
      const node = document.getElementById(id);
      return node?.matches('bdi[dir="auto"]') ? node.textContent : null;
    }));
  assert.ok(descriptions.includes(name), 'The control must describe its target using the isolated name');
}

async function errorDetails(page, names, failed) {
  const status = page.locator('.job-status');
  await button(page, names.retry).press('Shift+Tab');
  assert.ok(await focused(status), 'Reach failed details with the keyboard');
  assert.ok((await status.innerText()).includes(failed.reason));
  await verifyDescriptions(status, failed.title);
  await verifyDescriptions(button(page, names.retry), failed.title);
  await page.evaluate(() => document.fonts.ready);
  const fits = await status.evaluate(element => {
    const box = element.getBoundingClientRect();
    const row = element.closest('.job').getBoundingClientRect();
    return element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1 &&
      box.left >= row.left && box.right <= row.right && box.top >= row.top && box.bottom <= row.bottom;
  });
  assert.ok(fits, 'The full error should wrap inside the row on focus');
}

async function focusChecks(check, names) {
  const active = job('first', 'downloading');
  const second = job('second', 'downloading');
  const done = job('first', 'done');
  const paused = job('first', 'paused');
  const pause = page => button(page, names.pause).first();
  await check('last job removed', [done], async page => {
    await page.locator('[data-action=more]').press('Enter');
    await page.getByRole('menuitem', { name: names.remove, exact: true }).press('Enter');
    assert.deepEqual(await commands(page), [['job', 'first', 'remove']]);
    await publish(page, []);
    assert.ok(await focused(link(page)), 'An empty queue returns to the URL field');
  });
  await check('pause replaced by resume', [active], async page => {
    await pause(page).press('Enter');
    assert.deepEqual(await commands(page), [['job', 'first', 'pause']]);
    await publish(page, [paused]);
    assert.ok(await focused(button(page, names.resume)), 'Focus must follow the replacement action');
  });
  await check('merge displaces pause', [active], async page => {
    await pause(page).focus();
    await publish(page, [job('first', 'merging')]);
    assert.ok(await focused(page.locator('.job [data-action=more]')), 'Automatic merge should select a safe action');
    assert.deepEqual(await commands(page), []);
  });
  for (const automatic of [true, false]) {
    await check('empty filter after ' + (automatic ? 'completion' : 'pause'), [active], async page => {
      await button(page, names.downloading).click();
      if (automatic) await pause(page).focus();
      else await pause(page).press('Enter');
      await publish(page, [automatic ? done : paused]);
      assert.ok(await focused(page.locator('.empty-filter button')), 'An empty filter should focus Show all');
      assert.deepEqual(await commands(page), automatic ? [] : [['job', 'first', 'pause']]);
    });
  }
  for (const index of [0, 1]) {
    await check(index === 0 ? 'next row' : 'preceding row', [active, second], async page => {
      await button(page, names.downloading).click();
      await button(page, names.pause).nth(index).press('Enter');
      await publish(page, index === 0 ? [paused, second] : [active, job('second', 'paused')]);
      // It used to go to Pause on the other download, so a second Enter paused that one too.
      assert.ok(await focused(page.locator('.job [data-action=more]')), 'Move to a safe control of the remaining row');
    });
  }
  for (const destination of ['link', 'dialog', 'new action']) {
    await check('respect newer focus on ' + destination, [active, second], async page => {
      await pause(page).press('Enter');
      if (destination === 'link') await link(page).focus();
      if (destination === 'dialog') await button(page, names.settings).click();
      if (destination === 'new action') await page.locator('.job [data-action=more]').last().focus();
      await publish(page, [paused, second]);
      if (destination === 'dialog') {
        assert.ok(await page.getByRole('dialog').evaluate(element => element.contains(document.activeElement)));
      } else {
        assert.ok(await focused(destination === 'link' ? link(page) : page.locator('.job [data-action=more]').last()));
      }
    });
  }
}

async function retryFailed(page) {
  const rows = [
    job('one', 'failed', { groupId: group.id, index: 1 }), job('two', 'done', { groupId: group.id, index: 2 }),
    job('three', 'failed'), job('four', 'paused'),
  ];
  const all = page.locator('[data-action="retryFailed"]');
  await publish(page, rows);
  assert.equal(await all.count(), 0, 'offered only where failed downloads are listed');
  await (await groupAction(page, 'retry')).click();
  assert.deepEqual(await commands(page), [['group', group.id, 'retry']]);
  await page.locator('.rail-filters button').last().click();
  const before = (await commands(page)).length;
  await respond(page, 'holdRetry');
  await all.evaluate(button => { button.click(); button.click(); });
  await page.waitForFunction(count => window.fixture.commands.length >= count, before + 1);
  assert.equal(await all.isDisabled(), true);
  assert.deepEqual((await commands(page)).slice(before), [['retryFailed']]);
  await page.evaluate(() => window.fixture.settle('ok'));
  await respond(page, 'ok');
  await page.waitForFunction(() => document.querySelector('[data-action="retryFailed"]')?.disabled === false);
  await publish(page, rows.filter(row => row.state !== 'failed'));
  assert.equal(await all.count(), 0);
}

/** `reading` lists parts of the name from left to right, as drawn. */
async function nameOrder(page, reading) {
  const lefts = await page.locator('.job-name-text').evaluate((node, parts) => parts.map(part => {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      const at = text.data.indexOf(part);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + part.length);
      return range.getBoundingClientRect().left;
    }
    return NaN;
  }), reading);
  for (let i = 1; i < lefts.length; i++) assert.ok(lefts[i - 1] < lefts[i], reading.join(' | ') + ' at ' + lefts.join(', '));
}

export async function interactions(test) {
  for (const language of ['en', 'ar']) {
    for (const outcome of ['success', 'fail', 'reject', 'handoff', 'language', 'unchanged', 'edited back', 'current rejection']) {
      await test({ name: 'probe ' + outcome, language, snapshot: snapshot() }, page => probeRace(page, language, outcome));
    }
    const names = labels[language];
    const check = (name, jobs, run) => test({ name, language, snapshot: snapshot(jobs) }, run);
    const failed = job('failed', 'failed', {
      title: 'Example مثال.mp4', reason: 'Example failure ' + 'x'.repeat(170) + ' نهاية',
    });
    await test({ name: 'failed details by keyboard', language, width: 706, snapshot: snapshot([failed]) },
      page => errorDetails(page, names, failed));
    await check('idle motion toggle', [], idleMotion);
    for (const view of ['pulse', 'atlas']) {
      const inView = (name, jobs, run) => check(view + ' ' + name, jobs, async page => {
        if (view === 'atlas') await page.locator('[data-control="atlas"]').click();
        await page.locator('.app[data-view="' + view + '"]').waitFor();
        await run(page);
      });
      const report = job('report', 'paused', { title: 'Report.pdf', kind: 'file', quality: null, baseName: null, fileName: 'Report.pdf' });
      const duplicate = { ...report, id: 'copy', fileName: 'Report (2).pdf' };
      await inView('cancel duplicate file', [report, duplicate], page => cancelRow(page, duplicate, duplicate.fileName, language));
      const member = { ...playlist[3], title: 'Lesson', baseName: '04 - Lesson' };
      await inView('cancel numbered member', [...playlist.slice(0, 3), member], async page => {
        await page.locator('.group [data-action=show]').click();
        await cancelRow(page, member, member.baseName, language);
      });
      for (const collapsed of [false, true]) {
        await inView('filtered cancel ' + (collapsed ? 'collapsed' : 'expanded'), playlist, page => cancelScope(page, language, collapsed));
      }
      await inView('mixed and interrupted resume', [playlist[3], { ...playlist[3], id: 'blocked', index: 5, interrupted: true }],
        page => resumeScope(page, names));
      await inView('cancelGroup reject', playlist, page => failedAction(page, names, 'cancelGroup', 'reject'));
      await inView('last playlist removed', playlist, async page => {
        await confirmGroup(page, true);
        assert.deepEqual(await commands(page), [['group', group.id, 'cancel']]);
        await publish(page, []);
        assert.ok(await focused(link(page)), 'Removing the last playlist returns to the URL field');
      });
    }
    await check('retry a playlist and retry all failed', [], page => retryFailed(page));
    await check('review recovery files', [], async page => {
      const banner = page.locator('.banner-recovery');
      await page.evaluate(() => window.fixture.publishRecovery('available'));
      const review = banner.getByRole('button', { name: language === 'en' ? 'Review files' : 'مراجعة الملفات' });
      await review.click();
      assert.deepEqual(await commands(page), [['reviewRecovery']]);
      await page.evaluate(() => window.fixture.publishRecovery('unavailable'));
      await review.waitFor({ state: 'detached' });
      assert.equal(await banner.isVisible(), true);
      assert.equal(await banner.getByRole('button').count(), 0);
      await page.evaluate(() => window.fixture.publishRecovery(undefined));
      await banner.waitFor({ state: 'detached' });
    });
    for (const [title, reading] of [['الحلقة 12.mp4', ['12.mp4', 'الحلقة']], ['ملخص (2) v2.mp4', ['(2) v2.mp4', 'ملخص']], ['دليل.pdf', ['pdf', '.', 'دليل']]]) {
      const named = job('named', 'done', { title, fileName: title });
      await check('name order ' + title, [named], page => nameOrder(page, reading));
    }
    for (const [action, outcome] of [
      ['pause', 'reject'], ['openFolder', 'reject'], ['openFile', 'reject'], ['retry', 'fail'], ['pause', 'fail'],
    ]) {
      const state = action === 'retry' ? 'failed' : action.startsWith('open') ? 'done' : 'downloading';
      await check(action + ' ' + outcome, [job('first', state)], async page => {
        await failedAction(page, names, action, outcome);
        if (action === 'pause' && outcome === 'reject') {
          const next = await switchLanguage(page, language);
          assert.match(await page.locator('.banner[role="status"]').innerText(), labels[next].rejected);
          assert.deepEqual(await commands(page), [['job', 'first', action]]);
        }
      });
    }
    await focusChecks(check, names);
  }
}
