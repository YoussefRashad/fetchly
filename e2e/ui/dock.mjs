/* global window, DataTransfer, DragEvent, document, requestAnimationFrame */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const sample = snapshot([
  job('Iceland', 'downloading', { speed: 8808038, bytesDone: 72, bytesTotal: 100 }),
  job('Night Drive', 'downloading', { speed: 4194304, bytesDone: 38, bytesTotal: 100 }),
  job('Studio Assets', 'paused', { kind: 'file', bytesTotal: null }),
]);
const enter = page => page.locator('[data-control=dock]');
const frame = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
async function open(page) {
  assert.ok(await enter(page).isVisible(), 'Toolbar has a Dock action');
  await enter(page).click();
  await page.locator('.fd-shell[data-expanded=false]').waitFor();
  await page.setViewportSize({ width: 320, height: 94 });
}
async function expand(page) {
  await open(page);
  await page.locator('.fd-toggle').press('Enter');
  await page.locator('.fd-shell[data-expanded=true]').waitFor();
  await page.setViewportSize({ width: 424, height: 416 });
  await frame(page);
}
const drop = (page, text) => page.locator('.fd-shell').evaluate((el, text) => {
  const dataTransfer = new DataTransfer();
  dataTransfer.setData('text/uri-list', text);
  return el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
}, text);

async function follow(page) {
  const trigger = page.locator('[data-queue-id=chosen] [data-action=more]');
  await trigger.press('Shift+F10');
  await page.locator('[data-menu-action=follow]').press('Enter');
  await page.locator('.fd-shell[data-following=true]').waitFor();
  await page.setViewportSize({ width: 320, height: 94 });
  await frame(page);
}

const chosen = job('chosen', 'downloading', {
  speed: 2097152, bytesDone: 72, bytesTotal: 100, title: 'Private القاهرة '.repeat(16),
});
const selectedQueue = snapshot([...sample.jobs, chosen]);
const publish = (page, jobs) => page.evaluate(next => window.fixture.publish(next), snapshot(jobs));
const pause = page => page.locator('.fd-head .fd-action');
const dockFit = page => page.locator('.fd-shell').evaluate(shell => {
  const controls = [...shell.querySelectorAll('.fd-head button, .fd-focus-meter, .fd-stop, .fd-cap, .fd-pin')];
  const boxes = controls.filter(el => el.offsetWidth > 0).map(el => el.getBoundingClientRect());
  return boxes.every((a, i) => a.left >= 0 && a.right <= window.innerWidth && a.bottom <= window.innerHeight &&
    boxes.every((b, j) => i === j || a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)) &&
    [...shell.querySelectorAll('.fd-focus-meter > *')].every(el => el.scrollWidth <= el.clientWidth + 1);
});

export async function dock(check) {
  await check({ name: 'follow survives a lost resize reply and ends on authoritative restore', language: 'en', snapshot: selectedQueue }, async page => {
    await page.evaluate(() => {
      const move = window.fetchly.setDock;
      window.fetchly.setDock = async (...args) => { await move(...args); throw new Error('lost'); };
    });
    await follow(page);
    await page.evaluate(() => window.fixture.forceMode('full'));
    await enter(page).waitFor();
    await page.setViewportSize({ width: 1100, height: 680 });
    await open(page);
    assert.equal(await page.locator('.fd-shell').getAttribute('data-following'), 'false');
    assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
  });
  await check({ name: 'rejected follow cannot leak into a later Dock entry', language: 'en', snapshot: selectedQueue }, async page => {
    await page.evaluate(() => { window.fixture.refuseDock = true; });
    await page.locator('[data-queue-id=chosen] [data-action=more]').click();
    await page.locator('[data-menu-action=follow]').click();
    await page.locator('.dock-feedback').waitFor();
    await page.evaluate(() => { window.fixture.refuseDock = false; });
    await open(page);
    assert.equal(await page.locator('.fd-shell').getAttribute('data-following'), 'false');
  });
  await check({ name: 'Library shows a rejected Follow and can retry', language: 'en', snapshot: selectedQueue }, async page => {
    await page.locator('[data-control=library]').click();
    await page.evaluate(() => { window.fixture.refuseDock = true; });
    await page.locator('[data-queue-id=chosen] [data-action=more]').click();
    await page.locator('[data-menu-action=follow]').click();
    await page.locator('.dock-feedback button').click();
    await page.evaluate(() => { window.fixture.refuseDock = false; });
    await follow(page);
  });
  await check({ name: 'expanded Dock stays open when hovering Pause', language: 'en', snapshot: selectedQueue }, async page => {
    await follow(page);
    await page.locator('.fd-toggle').click();
    await page.setViewportSize({ width: 424, height: 416 });
    await pause(page).hover();
    await page.waitForTimeout(1750);
    assert.equal(await page.locator('.fd-shell').getAttribute('data-expanded'), 'true');
  });
  await check({ name: 'a delayed browser offer blocks compact entry until resolved', language: 'en', snapshot: selectedQueue }, async page => {
    await page.evaluate(() => {
      window.fetchly.handoffTake = () => new Promise(resolve => { window.fixture.releaseOffer = resolve; });
      window.fixture.forceMode('full');
      window.fixture.offer(null);
    });
    await frame(page);
    assert.ok(await enter(page).isDisabled());
    await page.locator('[data-queue-id=chosen] [data-action=more]').click();
    assert.equal(await page.locator('[data-menu-action=follow]').count(), 0);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.fixture.releaseOffer(null));
    await frame(page);
    assert.ok(await enter(page).isEnabled());
  });
  await check({ name: 'Space release after an external pause cannot resume', language: 'en', snapshot: selectedQueue }, async page => {
    await follow(page);
    await pause(page).focus();
    await page.keyboard.down('Space');
    await publish(page, [{ ...chosen, state: 'paused' }]);
    await frame(page);
    await page.keyboard.up('Space');
    assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
  });
  await check({ name: 'fast pause, double click and Enter repeat cannot resume or retarget', language: 'en', snapshot: selectedQueue }, async page => {
    await follow(page);
    await pause(page).evaluate(button => button.click());
    await publish(page, [{ ...chosen, state: 'paused' }]);
    await frame(page);
    await pause(page).evaluate(button => {
      button.dispatchEvent(new window.MouseEvent('click', { detail: 2, bubbles: true }));
      const repeat = new window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      button.dispatchEvent(repeat);
      if (!repeat.defaultPrevented) button.click();
    });
    assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['job', 'chosen', 'pause']]);
    await page.evaluate(() => { window.fixture.outcome = 'reject'; });
    await pause(page).press('Enter');
    await page.locator('.fd-notice').waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['job', 'chosen', 'pause'], ['job', 'chosen', 'resume']]);
    await publish(page, [{ ...chosen, state: 'merging' }]);
    await frame(page);
    assert.equal(await pause(page).count(), 0);
    await page.evaluate(() => window.fixture.forceMode('full'));
    await page.setViewportSize({width:1100,height:680});
    await frame(page);
    assert.match(await page.locator('body').innerText(), /Couldn’t complete this action/);
  });
  for (const language of ['en', 'ar']) {
    await check({ name: 'queued follow, scheduler and global cap are independent', language,
      schedule: { startsAllowed: false, startMinute: 455, active: true, effectiveKbps: 1024 },
      snapshot: snapshot([{ ...chosen, state: 'queued' }]) }, async page => {
      await follow(page);
      assert.equal(await pause(page).count(), 0);
      await page.locator('.fd-toggle').press('Enter');
      await page.setViewportSize({ width: 424, height: 416 });
      await page.locator('.fd-stop').waitFor();
      assert.match(await page.locator('.fd-schedule').innerText(), /07:35/);
      await frame(page);
      await page.locator('.fd-panel').evaluate(panel => Promise.all(panel.getAnimations().map(anim => anim.finished)));
      assert.ok(await dockFit(page));
      await page.locator('.fd-cap').selectOption('2048');
      await page.locator('.fd-warning').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.fd-shell').getAttribute('data-following'), 'true');
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
    });
    await check({ name: 'unknown size and very high speed fit in compact mode', language, snapshot: selectedQueue }, async page => {
      await follow(page);
      await page.evaluate(next => window.fixture.publish(next), {
        ...snapshot([{ ...chosen, bytesTotal: null }]), live: { chosen: { stream: 'audio' } },
      });
      await frame(page);
      assert.doesNotMatch(await page.locator('.fd-shell').innerText(), /%/);
      assert.match(await page.locator('.fd-focus-meter').innerText(), /Audio|صوت/);
      await page.evaluate(next => window.fixture.publish(next), {
        ...snapshot([{ ...chosen, speed: 1023.9 * 1024 ** 3, bytesDone: 100 }]), live: { chosen: { stream: 'video' } },
      });
      await frame(page);
      assert.ok(await dockFit(page), 'longest speed with stream label');
      await publish(page, [{ ...chosen, speed: 1024 ** 4, bytesDone: 100 }]);
      await frame(page);
      assert.ok(await dockFit(page), 'large speed');
    });
    await check({ name: 'follow owns one action through reorder, removal and restore', language, snapshot: selectedQueue }, async page => {
      await follow(page);
      const shell = page.locator('.fd-shell');
      assert.equal(await pause(page).count(), 1);
      assert.doesNotMatch(await shell.innerHTML(), /Private|example.invalid|chosen/);
      assert.match(await shell.innerText(), /2.0 MB\/s/);
      assert.ok(await dockFit(page), 'compact controls fit');
      await pause(page).hover();
      await page.waitForTimeout(370);
      assert.equal(await shell.getAttribute('data-expanded'), 'false');
      await page.evaluate(() => {
        const job = window.fetchly.job;
        window.fetchly.job = (...args) => {
          const result = job(...args);
          return new Promise(resolve => { window.fixture.finishJob = () => resolve(result); });
        };
      });
      await pause(page).evaluate(button => { button.focus(); button.click(); button.click(); });
      await publish(page, [chosen, ...sample.jobs]);
      await publish(page, sample.jobs);
      await page.evaluate(() => window.fixture.finishJob());
      await frame(page);
      assert.equal(await pause(page).count(), 0);
      assert.match(await shell.innerText(), /unavailable|غير متاح/);
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['job', 'chosen', 'pause']]);
      assert.ok(await page.locator('.fd-toggle').evaluate(el => el === document.activeElement));
      await page.locator('.fd-open').press('Enter');
      await enter(page).waitFor();
      assert.ok(await enter(page).evaluate(el => el === document.activeElement));
    });
    await check({ name: 'following separates global cap, stream, keep expanded and exit', language, snapshot: selectedQueue }, async page => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await follow(page);
      await page.locator('.fd-toggle').press('Enter');
      await page.setViewportSize({ width: 424, height: 416 });
      await page.locator('.fd-stop').waitFor();
      await frame(page);
      assert.ok(await dockFit(page), 'expanded controls fit');
      assert.equal(await page.locator('.fd-focus-name bdi').getAttribute('title'), chosen.title.trim());
      await page.locator('.fd-pin').press('Space');
      await publish(page, [{ ...chosen, title: 'C:/Private/hidden.mp4', state: 'paused', interrupted: true }]);
      await frame(page);
      assert.doesNotMatch(await page.locator('.fd-shell').innerHTML(), /Private|72%/);
      assert.equal(await pause(page).count(), 0);
      await publish(page, [{ ...chosen, state: 'done' }]);
      await frame(page);
      assert.equal(await page.locator('.fd-completion').innerText(), '');
      assert.equal(await page.locator('.fd-focus-detail .fd-track').count(), 0);
      await page.locator('.fd-stop').press('Enter');
      assert.equal(await page.locator('.fd-pin').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.fd-shell').getAttribute('data-following'), 'false');
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
    });
  }

  for (const language of ['en','ar']) {
    const run = (name, task) => check({ name, language, snapshot: sample }, task);
    await check({ name: 'expanded Dock reserves the title line for the file', language,
      snapshot: snapshot([job('clip', 'downloading', { title: 'A journey along the Red Sea', bytesDone: 55, bytesTotal: 100 })]) }, async page => {
      await expand(page);
      const title = page.locator('.fd-meta > bdi');
      assert.equal(await title.innerText(), 'A journey along the Red Sea');
      assert.ok(await title.evaluate((node, rtl) => {
        const box = node.getBoundingClientRect();
        const parent = node.parentElement.getBoundingClientRect();
        return node.scrollWidth <= node.clientWidth &&
          Math.abs(rtl ? parent.right - box.right : parent.left - box.left) < 1;
      }, language === 'ar'));
      const scope = language === 'ar' ? 'المسار الحالي' : 'Current stream';
      assert.equal(await page.locator('.fd-scope').innerText(), scope);
      assert.equal(await page.locator('.fd-track').getAttribute('aria-valuetext'), scope + ' 55%');
      assert.ok(await page.locator('.fd-scope').evaluate(el => {
        const a = el.getBoundingClientRect(), b = el.previousElementSibling.getBoundingClientRect();
        return Math.abs(a.top - b.top) < 4 && Math.min(Math.abs(a.right - b.left), Math.abs(b.right - a.left)) < 10;
      }));
    });
    await check({ name: 'Dock compares stream, file and paused percentages in one column', language,
      snapshot: {
        ...snapshot([
          job('clip', 'downloading', { bytesDone: 55, bytesTotal: 100 }),
          job('archive', 'downloading', { kind: 'file', quality: null, bytesDone: 7, bytesTotal: 100 }),
          job('song', 'paused', { bytesDone: 98, bytesTotal: 100 }),
        ]),
        live: { clip: { stream: 'video' }, song: { stream: 'audio' } },
      } }, async page => {
      await expand(page);
      await page.evaluate(() => document.fonts.ready);
      const rtl = language === 'ar';
      const scope = rtl ? ['مسار الفيديو', 'مسار الصوت'] : ['Video stream', 'Audio stream'];
      assert.deepEqual(await page.locator('.fd-scope').allTextContents(), scope);
      assert.deepEqual(await page.locator('.fd-percent').allTextContents(), ['55%', '7%', '98%']);
      const downloading = rtl ? 'قيد التنزيل' : 'Downloading';
      assert.deepEqual(await page.locator('.fd-state').allTextContents(),
        [downloading, downloading, rtl ? 'متوقف مؤقتًا' : 'Paused']);
      assert.ok(await page.locator('.fd-state').evaluateAll(nodes =>
        nodes.every(n => n.scrollWidth <= n.clientWidth && n.getClientRects().length === 1)));
      assert.equal(await page.locator('.fd-track').first().getAttribute('aria-valuetext'), scope[0] + ' 55%');
      assert.equal(await page.locator('.fd-track').nth(1).getAttribute('aria-valuetext'), null);
      const positions = await page.locator('.fd-percent').evaluateAll((nodes, rtl) =>
        nodes.map(n => n.getBoundingClientRect()[rtl ? 'right' : 'left']), rtl);
      assert.ok(Math.max(...positions) - Math.min(...positions) < 1);
      assert.ok(await page.locator('.fd-progress').evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth)));
      const pin = page.locator('.fd-pin');
      const track = pin.locator('.toggle-track');
      assert.ok(await track.isVisible());
      const position = () => track.evaluate(n => window.getComputedStyle(n).justifyContent);
      const off = await position();
      assert.equal(await pin.getAttribute('aria-pressed'), 'false');
      await pin.press('Space');
      assert.equal(await pin.getAttribute('aria-pressed'), 'true');
      assert.notEqual(await position(), off);
      await pin.press('Enter');
      assert.equal(await position(), off);
      const cap = page.locator('.fd-cap');
      const appearance = () => cap.evaluate(n => window.getComputedStyle(n).appearance);
      assert.equal(await appearance(), 'none');
      await page.emulateMedia({ forcedColors: 'active' });
      assert.notEqual(await appearance(), 'none');
      assert.ok(await track.isVisible());
    });

    await run('real content sizes, keyboard controls, return to Atlas', async page => {
      await page.locator('[data-control=atlas]').click();
      await open(page);
      assert.equal(await page.locator('.fd-open').innerText(), language === 'ar' ? 'فتح Fetchly' : 'Open Fetchly');
      assert.match(await page.locator('.fd-count').innerText(), language === 'ar' ? /قيد التنزيل/ : /Downloading/);
      assert.ok(await page.locator('.fd-head').evaluate(el => el.scrollWidth <= el.clientWidth &&
        el.getBoundingClientRect().bottom <= document.querySelector('.fd-wave').getBoundingClientRect().top));
      assert.doesNotMatch(await page.locator('body').innerText(), /Iceland|example.invalid/);
      await page.locator('.fd-toggle').press('Enter');
      await page.setViewportSize({ width: 424, height: 416 });
      await page.locator('.fd-action').first().waitFor();
      assert.equal(await page.locator('.fd-job').count(), 3);
      assert.equal(await page.locator('.fd-head .fd-open').count(), 1);
      assert.equal(await page.locator('.fd-footer .fd-pin').count(), 1);
      assert.equal(await page.locator('.fd-limit > span').innerText(), language === 'ar' ? 'حد السرعة' : 'Speed limit');
      assert.ok(await page.locator('.fd-footer').evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.ok((await page.locator('.fd-wave').boundingBox()).height < 90);
      assert.ok(await page.locator('.fd-open').evaluate(node => {
        const box = node.getBoundingClientRect();
        return box.bottom <= 416 && box.left >= 0 && box.right <= 424;
      }));
      await page.locator('.fd-action').first().click();
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['job', 'Iceland', 'pause']]);
      await page.keyboard.press('Escape');
      await page.locator('.fd-shell[data-expanded=false]').waitFor();
      await page.locator('.fd-open').click();
      await page.setViewportSize({ width: 1150, height: 750 });
      await page.locator('.app[data-view=atlas] .urlbar').waitFor();
      assert.ok(await enter(page).evaluate(el => el === document.activeElement));
    });
    await run('drop restores review without any probe', async page => {
      await expand(page);
      assert.equal(await drop(page,'# comment\r\nhttps://example.invalid/test?q=PRIVATE_VALUE'), false);
      await page.setViewportSize({ width: 1000, height: 680 });
      await page.locator('.paste-row').waitFor();
      assert.doesNotMatch(await page.locator('.paste-review').innerText(), /PRIVATE_VALUE|comment/);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });
    await run('speed change warning, forced return and delayed reply', async page => {
      await expand(page);
      await page.locator('.fd-cap').selectOption('2048');
      await page.locator('.fd-cancel').click();
      assert.deepEqual(await page.evaluate(() => window.fixture.speeds), []);
      await page.evaluate(() => { window.fixture.holdSpeed = true; });
      await page.locator('.fd-cap').selectOption('5120');
      await page.locator('.fd-confirm').click();
      await page.waitForFunction(() => !!window.fixture.releaseSpeed);
      await page.evaluate(() => window.fixture.forceMode('full'));
      await page.setViewportSize({ width: 1080, height: 680 });
      const settings = page.locator('.rail-settings');
      await settings.waitFor();
      assert.ok(await settings.isDisabled());
      assert.ok(await page.locator('.queue-heading h1').evaluate(el => el === document.activeElement), 'Queue focused during save');
      await page.evaluate(() => window.fixture.releaseSpeed());
      await page.locator('.rail-settings:enabled').waitFor();
      assert.ok(await page.locator('.queue-heading h1').evaluate(el => el === document.activeElement), 'Save preserves focus');
      await settings.click();
      await page.locator('.dialog-actions .primary').click();
      await page.locator('.dialog-actions').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(async () => (await window.fetchly.getSettings()).speedLimitKbps), 5120);
    });
  }
  for (const reply of ['stale', 'lost']) {
    await check({ name: reply + ' restore reply keeps the drop once behind a handoff', language: 'en', snapshot: sample }, async page => {
      await open(page);
      await page.evaluate(reply => {
        const move = window.fetchly.setDock;
        window.fetchly.setDock = async (mode, revision) => {
          window.fixture.offer({
            handoffId: 'browser', url: 'https://example.invalid/browser',
            probe: { kind: 'media', title: 'Browser', thumbnail: null, heights: [1080] },
          });
          if (reply === 'stale') {
            window.fixture.forceMode('full');
            return move(mode, revision);
          }
          // The resize succeeded, but neither the event nor the reply arrived.
          window.fetchly.getDock = async () => ({ ok: true, value: { mode, revision: revision + 1 } });
          throw new Error('SYNTHETIC_IPC_EXCEPTION');
        };
      }, reply);
      await drop(page, 'https://example.invalid/dropped');
      await page.setViewportSize({ width: 1000, height: 680 });
      await page.locator('.dialog.sheet').waitFor();
      await frame(page);
      assert.ok(await page.locator('.dialog.sheet').evaluate(el => el.contains(document.activeElement)));
      assert.equal(await page.locator('.paste-review').count(), 0);
      await page.keyboard.press('Escape');
      await frame(page);
      assert.equal(await page.locator('.paste-row').count(), 1, 'Review appears after the handoff closes');
      assert.equal(await page.locator('.dock-feedback').count(), 0);
      await page.keyboard.press('Escape');
      await frame(page);
      assert.equal(await page.locator('.paste-review').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
    });
  }
  await check({ name: 'drop during expansion restores once using the updated revision', language: 'en', snapshot: sample }, async page => {
    await open(page);
    await page.evaluate(() => {
      const move = window.fetchly.setDock;
      window.fetchly.setDock = async (mode, revision) => {
        if (mode === 'expanded') await new Promise(resolve => { window.fixture.expand = resolve; });
        return move(mode, revision);
      };
    });
    await page.locator('.fd-toggle').press('Enter');
    await page.waitForFunction(() => !!window.fixture.expand);
    await drop(page, 'https://example.invalid/dropped');
    await drop(page, 'https://example.invalid/repeated\r\nhttps://example.invalid/repeated2');
    await page.evaluate(() => window.fixture.expand());
    await page.setViewportSize({ width: 1000, height: 680 });
    await frame(page);
    assert.deepEqual(await page.evaluate(() => window.fixture.dockRequests), [['compact', 0], ['expanded', 1], ['full', 2]]);
    assert.equal(await page.locator('.paste-row').count(), 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
  });
  await check({ name: 'refused restore releases the drop before a manual return', language: 'en', snapshot: sample }, async page => {
    await open(page);
    await page.evaluate(() => { window.fixture.refuseDock = true; });
    await drop(page, 'https://example.invalid/refused');
    await page.locator('.fd-notice').waitFor();
    await page.evaluate(() => { window.fixture.refuseDock = false; });
    await page.locator('.fd-open').click();
    await page.setViewportSize({ width: 1000, height: 680 });
    await enter(page).waitFor();
    await frame(page);
    assert.equal(await page.locator('.paste-review, .paste-resume').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.fixture.probes), []);
  });
  await check({ name: 'dismissing a speed notice restores hover after Escape', language: 'en', snapshot: sample }, async page => {
    await expand(page);
    await page.evaluate(() => { window.fixture.loseSpeedReply = true; });
    await page.locator('.fd-cap').selectOption('2048');
    await page.locator('.fd-confirm').click();
    await page.locator('.fd-notice').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.fd-shell[data-expanded=false]').waitFor();
    await page.setViewportSize({ width: 320, height: 94 });
    const dismiss = page.locator('.fd-notice button');
    assert.ok(await dismiss.isVisible(), 'A confirmed speed read leaves a dismissible notice');
    await dismiss.click();
    await page.locator('.fd-notice').waitFor({ state: 'hidden' });
    await page.locator('.fd-shell').hover();
    await page.locator('.fd-shell[data-expanded=true]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.speeds), [2048]);
  });
  await check({ name: 'completion, hover, pin, indeterminate progress and reduced motion', language: 'en', snapshot: sample }, async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.locator('.fd-shell').hover();
    await page.locator('.fd-shell[data-expanded=true][data-reduced=true]').waitFor();
    await page.setViewportSize({ width: 424, height: 416 });
    assert.equal(await page.locator('.fd-track').last().getAttribute('aria-valuenow'), null);
    await page.locator('.fd-pin').click();
    assert.equal(await page.locator('.fd-pin').getAttribute('aria-pressed'), 'true');
    await page.evaluate(next => window.fixture.publish(next), snapshot([job('Iceland', 'done')]));
    await page.locator('.fd-completion:not(:empty)').waitFor();
    assert.equal(await page.locator('.toasts').isVisible(), false);
    await page.keyboard.press('Escape');
    await page.locator('.fd-shell[data-expanded=false]').waitFor();
  });
  for (const library of [true, false]) await check({ name: (library ? 'Library ' : '') + 'speed readback failure locks presets until read retry', language: 'en', snapshot: sample, stacked: true }, async page => {
    if (library) await page.locator('[data-control=library]').click();
    await expand(page);
    await page.evaluate(() => {
      window.fixture.loseSpeedReply = true;
      const read = window.fetchly.getSettings;
      let lost = true;
      window.fetchly.getSettings = async () => {
        if (lost) { lost = false; throw new Error('SYNTHETIC_IPC_EXCEPTION'); }
        return read();
      };
    });
    await page.locator('.fd-cap').selectOption('2048');
    await page.locator('.fd-confirm').click();
    await page.locator('.fd-notice').waitFor();
    assert.ok(await page.locator('.fd-cap').isDisabled());
    assert.equal(await page.locator('.fd-notice button').count(), 0, 'Failed readback stays visible');
    await page.evaluate(() => { window.fixture.refuseDock = true; });
    await page.locator('.fd-open').click();
    await frame(page);
    await page.evaluate(() => { window.fixture.refuseDock = false; });
    assert.ok(await page.locator('.fd-action').first().getAttribute('aria-disabled') === 'false');
    await page.locator('.fd-open').click();
    await page.setViewportSize({ width: 960, height: 600 });
    assert.ok(await page.locator('.rail-settings').isDisabled());
    assert.ok(await page.locator('.banner-server button').isDisabled(), 'Banner cannot open stale settings');
    assert.ok(await page.locator('.banner-engine button').isEnabled());
    assert.equal(await page.locator('.dock-feedback button').count(), 1);
    await page.locator('.dock-feedback button').click();
    await page.locator('.rail-settings:enabled').waitFor();
    assert.ok(await page.locator('.banner-server button').isEnabled());
    assert.deepEqual(await page.evaluate(() => window.fixture.speeds), [2048]);
  });
  await check({ name: 'failed pause survives forced restore', language: 'en', snapshot: sample }, async page => {
    await expand(page);
    await page.evaluate(() => {
      window.fetchly.job = () => new Promise(resolve => {
        window.fixture.rejectPause = () => resolve({ ok: false, code: 'pauseNotConfirmed', error: 'Stop failed' });
      });
    });
    await page.locator('.fd-action').first().click();
    await page.evaluate(() => window.fixture.forceMode('full'));
    await page.setViewportSize({ width: 960, height: 600 });
    await enter(page).waitFor();
    await page.evaluate(() => window.fixture.rejectPause());
    await frame(page);
    assert.match(await page.locator('body').innerText(), /Could not confirm that the download stopped/);
  });
  await check({ name: 'native refusal keeps full mode accessible', language: 'en', snapshot: sample }, async page => {
    await page.evaluate(() => { window.fixture.refuseDock = true; });
    assert.ok(await enter(page).isVisible());
    await enter(page).click();
    await frame(page);
    assert.ok(await enter(page).isEnabled());
    assert.equal(await page.locator('.fd-shell').count(), 0);
    assert.equal(await page.evaluate(() => window.fixture.dockRequests.length), 1);
  });
}
