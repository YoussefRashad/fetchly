/* global window, document */
import assert from 'node:assert/strict';
import { group, groupAction, job, snapshot } from './synthetic.mjs';

const member = (id, state, index, extra) => job(id, state, { groupId: group.id, index, ...extra });
const row = (page, id) => page.locator('.job[data-queue-id="' + id + '"]');
const action = (scope, verb) => scope.locator('[data-action="' + verb + '"]');
const filter = (page, kind) => page.locator('.rail-filters [aria-describedby="rail-count-' + kind + '"]');
const focused = target => target.evaluate(el => el === document.activeElement);
const commands = page => page.evaluate(() => window.fixture.commands);
const publish = (page, jobs) => page.evaluate(data => window.fixture.publish(data), snapshot(jobs));
const ids = page => page.locator('.jobs .job').evaluateAll(rows => rows.map(row => row.dataset.queueId));
const actions = scope => scope.locator('button[data-action]').evaluateAll(nodes => nodes.map(el => el.dataset.action));

const states = [
  job('queued', 'queued'), job('probe', 'probing'), job('active', 'downloading'), job('merge', 'merging'),
  job('held', 'paused'), job('blocked', 'paused', { interrupted: true }),
  job('broken', 'failed', { reason: 'Offline fixture' }), job('done', 'done'), job('unknown', 'done', { fileName: null }),
  member('skipped', 'skipped', 1), member('track', 'downloading', 2),
];

async function filterMatrix(page) {
  const expected = {
    downloading: ['queued', 'probe', 'active', 'merge', 'track'],
    paused: ['held', 'blocked'], done: ['done', 'unknown'], failed: ['broken', 'skipped'],
    // By section: failures, then the unfinished, then the finished. A playlist starts closed.
    all: ['broken', 'queued', 'probe', 'active', 'merge', 'held', 'blocked', 'done', 'unknown'],
  };
  for (const [key, matches] of Object.entries(expected)) {
    const control = filter(page, key);
    assert.equal(await control.locator('.rail-count').innerText(), String(key === 'all' ? states.length : matches.length), key);
    await control.press('Space');
    await page.locator('.app[data-filter="' + key + '"]').waitFor();
    assert.equal(await control.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.rail-filters [aria-pressed=true]').count(), 1);
    assert.deepEqual(await ids(page), matches, key);
    assert.equal(await page.locator('.group-head').count(), Number(key === 'all' || matches.includes('track') || matches.includes('skipped')));
  }
  await page.locator('.group [data-action=show]').click();
  assert.deepEqual((await ids(page)).slice(-4), ['skipped', 'track', 'done', 'unknown']);
  // The folder button shows on finished downloads only. It stays in the menu of the others.
  const pausable = ['pause', 'more'];
  const stop = ['more'];
  for (const [id, verbs] of Object.entries({
    queued: pausable, probe: pausable, active: pausable, track: pausable, merge: stop, blocked: stop,
    held: ['resume', 'more'], broken: ['retry', 'more'],
    skipped: stop, done: ['openFolder', 'openFile', 'more'], unknown: ['openFolder', 'more'],
  })) assert.deepEqual(await actions(row(page, id)), verbs, id);
  await filter(page, 'paused').click();
  await action(row(page, 'blocked'), 'more').click();
  assert.deepEqual(await page.locator('[data-menu-action]').evaluateAll(nodes => nodes.map(n => n.dataset.menuAction)), ['openFolder', 'follow']);
  // An interrupted item can be observed but cannot be resumed or discarded.
  await page.locator('[data-menu-action=follow]').press('Enter');
  await page.locator('.fd-shell[data-following=true]').waitFor();
  assert.equal(await page.locator('.fd-action').count(), 0);
  assert.equal(await page.locator('.fd-focus-percent').count(), 0);
  await page.locator('.fd-open').press('Enter');
  await action(row(page, 'blocked'), 'more').waitFor();
  await publish(page, [job('active', 'downloading')]);
  await page.locator('.empty-filter button').press('Enter');
  assert.ok(await focused(filter(page, 'all')));
  assert.deepEqual(await ids(page), ['active']);
  assert.deepEqual(await commands(page), []);
}

async function retryResume(page) {
  const target = row(page, 'target');
  const other = job('other', 'paused');
  for (const [verb, state, next] of [
    ['retry', 'queued', 'pause'], ['pause', 'paused', 'resume'], ['resume', 'downloading', 'pause'],
  ]) {
    await action(target, verb).press('Enter');
    assert.ok(await focused(action(target, verb)), 'Wait for the queue snapshot before replacing ' + verb);
    await publish(page, [job('target', state), other]);
    await action(target, next).waitFor();
    assert.ok(await focused(action(target, next)), 'Focus follows ' + verb);
  }
  assert.deepEqual(await commands(page), ['retry', 'pause', 'resume'].map(verb => ['job', 'target', verb]));
}

async function clearEntries(page) {
  const done = row(page, 'complete');
  await page.locator('.group [data-action=show]').click();
  await action(done, 'openFile').click();
  await action(done, 'openFolder').press('Space');
  const remaining = [member('skip', 'skipped', 1), job('broken', 'failed'), job('complete', 'done')];
  for (const id of ['skip', 'broken', 'complete']) {
    await action(row(page, id), 'more').press('Enter');
    await page.locator('[data-menu-action=remove]').press('Enter');
    remaining.shift();
    await publish(page, remaining);
    await row(page, id).waitFor({ state: 'detached' });
    assert.deepEqual(await ids(page), remaining.map(j => j.id));
  }
  assert.ok(await focused(page.locator('.urlbar input')));
  assert.deepEqual(await commands(page), [
    ['openFile', 'complete'], ['openFolder', 'complete'],
    ['job', 'skip', 'remove'], ['job', 'broken', 'remove'], ['job', 'complete', 'remove'],
  ]);
}

const finished = member('finished', 'done', 1);
const interrupted = member('interrupted', 'paused', 2, { interrupted: true });
const hidden = member('hidden', 'downloading', 3);
const outsider = job('outside', 'done');

async function collapsedGroup(page) {
  const head = page.locator('.group-head');
  const toggle = action(head, 'toggle');
  const scope = () => page.locator('.group-scope').evaluate(el => el.textContent.match(/[0-9]+/g));
  await filter(page, 'done').click();
  assert.deepEqual(await ids(page), ['finished', 'outside']);
  assert.equal(await head.getByRole('progressbar').getAttribute('aria-valuenow'), '33');
  assert.equal(await toggle.getAttribute('aria-controls'), await page.locator('.group-members').getAttribute('id'));
  await toggle.press('Space');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await ids(page), ['outside']);
  assert.deepEqual(await scope(), ['0', '3', '1', '0', '1']);
  for (const verb of ['resume', 'cancel']) {
    const blocked = await groupAction(page, verb);
    assert.equal(await blocked.getAttribute('aria-disabled'), 'true', 'A filtered-out cut-off job prevents ' + verb);
    assert.ok(await blocked.getAttribute('title'), 'Say why');
    await blocked.press('Enter');
  }
  assert.deepEqual(await commands(page), []);
  await (await groupAction(page, 'pause')).click();
  await publish(page, [finished, interrupted, { ...hidden, state: 'paused' }, outsider]);
  await page.waitForFunction(() => document.querySelector('.group-scope').textContent.match(/[0-9]+/g)[3] === '1');
  assert.deepEqual(await scope(), ['0', '3', '1', '1', '1']);
  const resume = await groupAction(page, 'resume');
  assert.equal(await page.locator('.group [data-menu-action=pause]').count(), 0);
  await resume.press('Enter');
  await publish(page, [finished, interrupted, hidden, outsider]);
  await page.waitForFunction(() => document.querySelector('.group-scope').textContent.match(/[0-9]+/g)[3] === '0');
  assert.equal(await (await groupAction(page, 'resume')).getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Escape');
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await ids(page), ['finished', 'outside']);
  await filter(page, 'all').click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'The whole list keeps its own choice');
  await toggle.press('Enter');
  await action(row(page, 'hidden'), 'pause').press('Space');
  await publish(page, [finished, { ...interrupted, interrupted: false }, hidden, outsider]);
  // Wait for React to commit the recovery snapshot before reading the group action.
  await action(row(page, 'interrupted'), 'resume').waitFor({ state: 'attached' });
  assert.equal(await (await groupAction(page, 'cancel')).getAttribute('aria-disabled'), null);
  assert.deepEqual(await commands(page), [
    ['group', group.id, 'pause'], ['group', group.id, 'resume'], ['job', 'hidden', 'pause'],
  ]);
}

async function lostGroupReply(page, ar) {
  await page.evaluate(() => {
    window.fixture.removals = 0;
    window.fetchly.group = async () => {
      window.fixture.removals++;
      throw Error('SYNTHETIC_IPC_EXCEPTION');
    };
  });
  const head = page.locator('.group-head');
  const remove = await groupAction(page, 'cancel');
  assert.equal(await remove.innerText(), ar ? 'إزالة من القائمة' : 'Remove from list');
  page.once('dialog', dialog => dialog.accept());
  await remove.press('Enter');
  await page.getByText(ar ? 'تعذّر إتمام الإجراء. حاول مرة أخرى.' : 'Couldn’t complete this action. Try again.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.removals), 1);
  assert.ok(await focused(action(head, 'more')));
  assert.equal(await head.count(), 1);
}

async function removeGroup(page, ar) {
  const head = page.locator('.group-head');
  assert.deepEqual(await actions(head), ['toggle', 'show', 'more']);
  assert.equal(await head.getByRole('progressbar').getAttribute('aria-valuenow'), '100');
  for (const accept of [false, true]) {
    let message;
    page.once('dialog', dialog => {
      message = dialog.message();
      return accept ? dialog.accept() : dialog.dismiss();
    });
    await (await groupAction(page, 'cancel')).press('Enter');
    assert.ok(message.includes(group.title));
    assert.match(message, ar ? /ستبقى الملفات المكتملة/ : /Finished files are kept/);
    assert.doesNotMatch(message, /Partial files|الملفات الجزئية/);
    assert.deepEqual(await commands(page), accept ? [['group', group.id, 'cancel']] : []);
  }
  await publish(page, [outsider]);
  await head.waitFor({ state: 'detached' });
  assert.deepEqual(await ids(page), ['outside']);
  assert.equal(await page.locator('.toast').count(), 0);
}

async function expandDock(page) {
  await page.locator('[data-control=dock]').press('Enter');
  await page.locator('.fd-shell[data-expanded=false]').waitFor();
  await page.setViewportSize({ width: 320, height: 94 });
  await page.locator('.fd-toggle').press('Enter');
  await page.locator('.fd-shell[data-expanded=true]').waitFor();
  await page.setViewportSize({ width: 424, height: 416 });
}

async function dockCommands(page, ar) {
  await expandDock(page);
  const pin = page.locator('.fd-pin');
  await pin.press('Space');
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.locator('.fd-meta > bdi').allTextContents(), ['merge', 'ready', 'blocked']);
  assert.match(await page.locator('.fd-footer > span').innerText(), /1/);
  const button = page.locator('.fd-action');
  assert.equal(await button.count(), 1, 'No action on merging or interrupted jobs');
  assert.equal(await button.getAttribute('title'), ar ? 'استئناف' : 'Resume');
  await page.evaluate(() => {
    const send = window.fetchly.job;
    window.fetchly.job = async (...args) => {
      const result = await send(...args);
      await new Promise(resolve => { window.fixture.releaseCommand = resolve; });
      return result;
    };
  });
  await button.press('Enter');
  await page.locator('.fd-action[aria-busy=true]').waitFor();
  assert.ok(await page.locator('.fd-cap').isDisabled());
  await button.press('Enter');
  await page.evaluate(() => window.fixture.releaseCommand());
  await page.locator('.fd-action[aria-disabled=false]').waitFor();
  assert.deepEqual(await commands(page), [['job', 'ready', 'resume']]);
  await publish(page, [job('ready', 'downloading')]);
  await page.locator('.fd-job:not(.fd-paused) .fd-action').waitFor();
  assert.equal(await button.getAttribute('title'), ar ? 'إيقاف مؤقت' : 'Pause');
  await pin.press('Space');
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');
  await page.locator('.fd-open').press('Enter');
  await page.setViewportSize({ width: 1150, height: 750 });
  await action(row(page, 'ready'), 'pause').waitFor();
}

async function dockSpeed(page) {
  await expandDock(page);
  await page.locator('.fd-jobs p').waitFor();
  const cap = page.locator('.fd-cap');
  await cap.focus();
  await cap.selectOption('10240');
  await page.locator('.fd-warning').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.fd-warning').waitFor({ state: 'detached' });
  await page.locator('.fd-cap:focus').waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.speeds), []);
  const speeds = [2048, 5120, 10240, 0];
  for (const value of speeds) {
    await cap.selectOption(String(value));
    await page.locator('.fd-confirm').press('Enter');
    await page.waitForFunction(v => document.querySelector('.fd-cap:enabled')?.value === String(v), value);
  }
  assert.deepEqual(await page.evaluate(() => window.fixture.speeds), speeds);
  assert.deepEqual(await commands(page), []);
}

export async function qaQueue(check) {
  for (const language of ['en', 'ar']) {
    const ar = language === 'ar';
    for (const view of ['pulse', 'atlas']) {
      const run = (name, jobs, task) => check({ language, name: view + ' ' + name, snapshot: snapshot(jobs) }, async page => {
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        await page.locator('.app[data-view=' + view + ']').waitFor();
        await task(page, ar);
      });
      await run('five filter counts, allowed actions and Show all', states, filterMatrix);
      await run('retry, queued pause and resume preserve keyboard focus',
        [job('target', 'failed'), job('other', 'paused')], retryResume);
      await run('open file and folder, remove skipped, failed and completed entries',
        [member('skip', 'skipped', 1), job('broken', 'failed'), job('complete', 'done')], clearEntries);
      await run('filtered collapsed playlist pause and resume versus member pause',
        [finished, interrupted, hidden, outsider], collapsedGroup);
      await run('a rejected playlist removal shows localized feedback without replaying',
        [finished, member('skip', 'skipped', 2), outsider], lostGroupReply);
      await run('finished playlist removal keeps files and unrelated entries',
        [finished, member('skip', 'skipped', 2), outsider], removeGroup);
    }
    await check({ language, name: 'Dock hidden rows, resume lock, pin and expanded restore',
      snapshot: snapshot([job('merge', 'merging'), job('ready', 'paused'), job('blocked', 'paused', { interrupted: true }),
        job('extra', 'paused'), outsider]) }, page => dockCommands(page, ar));
    await check({ language, name: 'Dock empty queue, Escape and all speed presets', snapshot: snapshot() }, dockSpeed);
  }
}
