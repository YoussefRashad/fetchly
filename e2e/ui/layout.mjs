/* global window, document, requestAnimationFrame */
import assert from 'node:assert/strict';
import { group, job, snapshot } from './synthetic.mjs';

const render = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const row = (page, i) => page.locator('[data-queue-id="row-' + i + '"]');
const jobs = (size, grouped = false) => Array.from({ length: size }, (_, i) =>
  job('row-' + i, 'downloading', grouped ? { groupId: group.id, index: i + 1 } : {}));
const complete = state => snapshot(Array.from({ length: 12 }, (_, i) => job('row-' + i, i < 3 ? state : 'done')));

async function finishThree(page) {
  await page.evaluate(next => window.fixture.publish(next), complete('done'));
  await page.locator('.toast').nth(2).waitFor();
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.animationName === 'toast-in').map(a => a.finished)));
}

async function focusedAndVisible(button) {
  return button.evaluate(el => {
    const b = el.getBoundingClientRect();
    return document.activeElement === el && b.top >= 0 && b.bottom <= window.innerHeight &&
      el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  });
}

async function dismissAbove(page) {
  await finishThree(page);
  const open = row(page, 11).locator('[data-action=openFile]');
  await open.focus();
  await render(page);
  assert.ok(await focusedAndVisible(open));
  const close = page.locator('.toast [data-toast-action=dismiss]').first();
  const box = await close.boundingBox();
  assert.ok(box && box.y < 100, 'The stack should start above the focused row');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await render(page);
  await page.mouse.up();
  await render(page);
  assert.equal(await page.locator('.toast').count(), 2, 'A single pointer click must dismiss the first toast');
}

async function middleAction(page) {
  await finishThree(page);
  const open = row(page, 6).locator('[data-action=openFile]');
  await open.focus();
  await open.evaluate(el => { el.closest('.app').scrollTop += el.getBoundingClientRect().top - 220; });
  await render(page);
  assert.equal(await page.locator('.toast').count(), 3);
  assert.ok(await focusedAndVisible(open), 'A centered action must be clear of all three toasts');
}

async function playlistAnchor(page) {
  await page.locator('[data-control=atlas]').click();
  await page.locator('.group [data-action=show]').click();
  const target = row(page, 42);
  await target.evaluate(el => {
    el.scrollIntoView({ block: 'start', behavior: 'instant' });
    const bottom = el.getBoundingClientRect().bottom;
    const head = el.closest('.group').querySelector('.group-head').getBoundingClientRect();
    // Start with the final 64px visible, independent of card and localized heading height.
    el.closest('main').scrollTop += bottom - head.bottom - 64;
  });
  await render(page);
  const visible = () => target.evaluate(el => {
    const box = el.getBoundingClientRect();
    const header = el.closest('.group').querySelector('.group-head').getBoundingClientRect();
    return box.bottom - header.bottom >= 47 &&
      el.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 12));
  });
  assert.ok(await visible(), 'Part of the Atlas tile must be visible below the playlist header');
  await page.locator('[data-control=pulse]').press('Enter');
  await render(page);
  assert.ok(await visible(), 'Keep the same download visible below the sticky playlist header');
}

async function rejectedPause(page, view) {
  await page.locator('[data-control="' + view + '"]').click();
  const pause = row(page, 42).locator('[data-action=pause]');
  await pause.evaluate(el => {
    window.fixture.outcome = 'reject';
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    el.focus();
  });
  await render(page);
  assert.ok(await focusedAndVisible(pause));
  await page.keyboard.press('Enter');
  await page.locator('.banner').waitFor();
  await render(page);
  assert.ok(await focusedAndVisible(pause), 'Keep focus on screen when the first error changes the scroll container');
}

export async function layout(test) {
  for (const language of ['en', 'ar']) {
    for (const width of [720, 800, 1120]) {
      const height = width < 800 ? 480 : 650;
      const list = jobs(4).map((j, i) => ({
        ...j, bytesDone: 55, bytesTotal: 100, eta: 72, speed: 1048576,
        ...(i === 3 ? { state: 'failed', reason: 'network error', speed: 0, eta: null, kind: 'file', quality: null } : {}),
        ...(i === 1 ? { kind: 'file', quality: null } : i === 2 ? { quality: { kind: 'audio', format: 'm4a' } } : {}),
      }));
      await test({ language, width, height, name: 'Per-file time and aligned progress ' + width, snapshot: snapshot(list) }, async page => {
        await page.evaluate(() => document.fonts.ready);
        await render(page);
        const bounds = await page.locator('.job').evaluateAll(items => items.map(item => {
          const box = s => item.querySelector(s).getBoundingClientRect();
          const track = box('.lane-track');
          if (item.classList.contains('state-failed')) return { failed: true, left: track.left, right: track.right };
          const speed = box('.job-speed'), eta = box('.job-eta');
          const value = box('.lane-value'), label = box('.lane-label');
          const clear = (a, b) => a.left >= b.right - 0.5 || a.right <= b.left + 0.5 ||
            a.top >= b.bottom - 0.5 || a.bottom <= b.top + 0.5;
          return {
            eta: item.querySelector('.job-eta').innerText,
            left: track.left, right: track.right, time: eta.width,
            separate: [track, value, label, speed].every(b => clear(b, eta)) && clear(speed, value),
            scope: Math.min(Math.abs(value.left - label.right), Math.abs(value.right - label.left)),
          };
        }));
        assert.equal(bounds.length, 4);
        // The failed one leads the list, under its own heading.
        bounds.push(bounds.shift());
        assert.ok(await page.locator('.job .job-status, .job .failure-label').evaluateAll(nodes =>
          nodes.every(n => window.getComputedStyle(n).backgroundColor === 'rgba(0, 0, 0, 0)')),
        'Passive states should not look like button fills');
        assert.ok(await page.locator('.state-failed .lane-value').evaluate(n =>
          window.getComputedStyle(n).color === window.getComputedStyle(n.closest('.job').querySelector('.failure-label')).color));
        assert.ok(await page.locator('.job:not([data-current-part]) .lanes-single').evaluateAll(nodes =>
          nodes.length === 3 && nodes.every(n => n.querySelector('.lane-track').getAttribute('aria-label') &&
            n.querySelector('.lane-label').getClientRects().length === 0)),
        'Redundant scope stays available to assistive technology');
        assert.ok(bounds[3].failed);
        for (const box of bounds) {
          if (!box.failed) assert.ok(box.time > 0 && box.eta.includes('1:12') && box.separate, 'ETA visible beside speed');
          assert.ok(Math.abs(box.left - bounds[0].left) < 1 && Math.abs(box.right - bounds[0].right) < 1, 'tracks aligned');
        }
        assert.ok(bounds[0].scope < 18, 'stream qualifier adjacent to its percentage');
        if (width === 1120) {
          await page.locator('[data-control=atlas]').click();
          await render(page);
          const tops = await page.locator('.job').evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
          assert.equal(tops[0], tops[2], 'three complete gallery columns');
        }
        const input = page.locator('.urlbar input');
        await input.fill('https://example.invalid/video');
        assert.ok(await input.evaluate((el, rtl) => {
          const s = window.getComputedStyle(el);
          return s.direction === 'ltr' && (rtl ? s.textAlign === 'right' : s.textAlign !== 'right');
        }, language === 'ar'));
      });
    }
    const active = snapshot(jobs(4).map(j => ({ ...j, bytesDone: 40, bytesTotal: 100, eta: 72, speed: 10 })));
    for (const view of ['pulse', 'atlas']) {
      await test({ language, name: view + ' first two transfers fit at minimum size', snapshot: active, width: 720, height: 480 }, async page => {
        if (view === 'atlas') await page.locator('[data-control=atlas]').click();
        await render(page);
        assert.ok(await row(page, 0).locator('.lane').evaluate((lane, rtl) => {
          const value = lane.querySelector('.lane-value').getBoundingClientRect();
          const scope = lane.querySelector('.lane-label');
          const box = scope.getBoundingClientRect();
          return scope.scrollWidth <= scope.clientWidth && (rtl ? value.left > box.right : value.right < box.left);
        }, language === 'ar'), 'Percentage followed by current-stream scope without clipping');
        for (const i of [0, 1]) {
          await row(page, i).locator('[data-action=more]').press('Enter');
          const cancel = page.locator('[data-menu-action=cancel]');
          assert.equal(await cancel.innerText(), language === 'ar' ? 'إلغاء' : 'Cancel');
          await page.keyboard.press('Escape');
          for (const selector of ['.lane-track', '[data-action=pause]']) {
            const box = await row(page, i).locator(selector).first().boundingBox();
            assert.ok(box && box.width > 0 && box.y + box.height <= 480, view + ' visible ' + selector + ' at row ' + i);
          }
        }
      });
    }
    const failed = snapshot([job('row-0', 'failed', { reason: 'Synthetic reason that needs several lines of a narrow card before it is over. '.repeat(2) })]);
    for (const [width, height] of [[720, 480], [1120, 650]]) {
      await test({ language, name: 'A full failure reason in Grid at ' + width, snapshot: failed, width, height }, async page => {
        await page.locator('[data-control=atlas]').click();
        const status = row(page, 0).locator('.job-status');
        // English text in either window: its first words stay, and only its end is cut.
        for (const view of ['pulse', 'atlas']) {
          await page.locator('[data-control=' + view + ']').click();
          await render(page);
          assert.ok(await status.evaluate(el => {
            const box = el.querySelector('.failure-reason'), text = document.createRange();
            text.setStart(box.firstChild, 0);
            text.setEnd(box.firstChild, 9);
            const start = text.getBoundingClientRect(), shown = box.getBoundingClientRect();
            return box.scrollWidth > box.clientWidth && shown.width > 90 && start.left >= shown.left - 1 && start.right <= shown.right;
          }), 'the start of the reason shows in ' + view);
        }
        await status.focus();
        await render(page);
        assert.ok(await status.evaluate(el => {
          const text = document.createRange();
          text.selectNodeContents(el);
          const lines = [...text.getClientRects()];
          const card = el.closest('.job');
          const quality = card.querySelector('.job-quality').getBoundingClientRect();
          return lines.length > 2 && quality.width > 0 && [...card.querySelectorAll('.gallery-tile, .job-quality, .job-actions')]
            .map(n => n.getBoundingClientRect())
            .every(b => lines.every(l => l.right <= b.left || l.left >= b.right || l.bottom <= b.top + 1 || l.top >= b.bottom - 1));
        }), 'nothing covers the reason');
      });
      await test({ language, name: 'Visible controls and compact transfers at ' + width, snapshot: active, width, height }, async page => {
        await render(page);
        for (const selector of ['.rail-settings', '[data-control=dock]', '[data-control=tools]']) {
          const control = page.locator(selector);
          const names = await control.locator('span').evaluateAll(nodes => nodes.some(n => n.getClientRects().length > 0 && n.textContent.trim()));
          assert.equal(names, width > 840, selector + ' has a visible name only where there is room');
          assert.ok(await control.locator('.icon').first().isVisible(), selector + ' has an icon');
          assert.ok(await control.getAttribute('title') && await control.getAttribute('aria-label'), selector + ' keeps its name');
          assert.ok(await control.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth &&
            el.getBoundingClientRect().left >= 0), selector + ' fits');
        }
        assert.ok(await page.locator('.rail-name').isVisible());
        assert.equal(await page.locator('.strip-fig dt').last().innerText(), language === 'ar' ? 'تنتهي الجارية خلال' : 'Active done in');
        assert.ok(await page.locator('.strip-fig').evaluateAll(nodes => {
          const boxes = nodes.map(n => n.getBoundingClientRect());
          return Math.max(...boxes.map(b => b.top)) < Math.min(...boxes.map(b => b.bottom)) &&
            boxes.every(b => b.left >= 0 && b.right <= window.innerWidth);
        }), 'the figures stay on one line');
        const first = row(page, 0);
        assert.ok(await first.locator('.lane-label').isVisible(), 'identify a current-part percentage');
        assert.ok((await first.boundingBox()).height <= 76, 'simple progress takes two lines');
        const bar = await first.locator('.lane-track').boundingBox();
        const status = await first.locator('.job-status').boundingBox();
        assert.ok(bar && status && bar.width > 90 && bar.y >= status.y && bar.y < status.y + status.height);
        assert.ok(bar.x >= status.x + status.width || status.x >= bar.x + bar.width);
        await page.locator('[data-control=atlas]').click();
        await render(page);
        assert.match(await first.locator('.job-eta').innerText(), language === 'ar' ? /متبق/ : /left/);
        const last = await row(page, 3).boundingBox();
        assert.ok(last && last.y + last.height <= height, 'two complete gallery rows at ' + width);
        const speed = await first.locator('.job-speed').boundingBox();
        const pause = await first.locator('[data-action=pause]').boundingBox();
        assert.ok(speed && pause && speed.y >= pause.y && speed.y < pause.y + pause.height);
      });
    }
    const small = { language, width: 706, height: 444, snapshot: complete('downloading') };
    await test({ ...small, name: 'Dismiss a top-docked toast in one click' }, dismissAbove);
    await test({ ...small, name: 'Three toasts around a centered action' }, middleAction);
    await test({ language, name: 'Anchor within a sticky playlist', snapshot: snapshot(jobs(80, true)) }, playlistAnchor);
    for (const view of ['pulse', 'atlas']) {
      await test({ language, name: view + ' rejected Pause deep in the queue', snapshot: snapshot(jobs(80)) },
        page => rejectedPause(page, view));
    }
  }
}
