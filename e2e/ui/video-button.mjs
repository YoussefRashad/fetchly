// Run under the suite lock after building both editions. No extension install, network, worker or app.
import assert from 'node:assert/strict';
import console from 'node:console';
import { fileURLToPath, URL } from 'node:url';
import { chromium } from 'playwright-core';

const bundle = fileURLToPath(new URL('../../extension/dist/content.js', import.meta.url));
const storeBundle = fileURLToPath(new URL('../../dist/chrome-store/content.js', import.meta.url));
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-quic'],
});

function installStub(language) {
  globalThis.sent = [];
  const chrome = globalThis.chrome ??= {};
  chrome.i18n = { getUILanguage: () => language };
  chrome.runtime = {
    onMessage: { addListener() {}, removeListener() {} },
    async sendMessage(message) {
      globalThis.sent.push(message);
      return { shown: true };
    },
  };
}

async function exercise(dir, preview) {
  const context = await browser.newContext({
    offline: true, serviceWorkers: 'block', acceptDownloads: false, reducedMotion: 'reduce',
    viewport: { width: 960, height: 600 },
  });
  try {
    // The preview check needs this origin. Only the local document can be fulfilled.
    const url = preview ? 'https://www.youtube.com/results?search_query=offline' : 'https://player.invalid/';
    const body = `<!doctype html><html dir="${dir}"><style>
      #player { display:block; position:absolute; left:120px; top:90px; width:660px; height:400px; }
      a, video { display:block; width:100%; height:100%; }
    </style><body>${preview
      ? '<ytd-video-preview id="player"><a href="/watch?v=abcdefghijk"><video></video></a></ytd-video-preview>'
      : '<video id="player"></video>'}</body></html>`;
    let blocked = 0;
    await context.route('**/*', route => {
      const request = route.request();
      if (request.url() === url && request.resourceType() === 'document' && request.method() === 'GET') {
        return route.fulfill({ contentType: 'text/html', body });
      }
      blocked++;
      return route.abort('blockedbyclient');
    });
    await context.addInitScript(installStub, dir === 'rtl' ? 'ar' : 'en');
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    // Target the host by geometry. The browser handles hit testing inside the closed shadow root.
    const selector = preview ? '#player > div' : 'html > div';
    const host = page.locator(selector);
    const sent = () => page.evaluate(() => globalThis.sent);
    const at = async (x, y, tolerance = 1) => {
      await page.waitForFunction(({ selector, x, y, tolerance }) => {
        const rect = globalThis.document.querySelector(selector)?.getBoundingClientRect();
        return rect && Math.abs(rect.left + rect.width / 2 - x) <= tolerance &&
          Math.abs(rect.top + rect.height / 2 - y) <= tolerance;
      }, { selector, x, y, tolerance });
    };
    const startX = dir === 'rtl' ? 150 : 750;
    const startY = preview ? 290 : 60;
    async function openFixture() {
      await page.goto(url);
      await page.addScriptTag({ path: bundle });
      await host.waitFor();
      assert.equal(await host.evaluate(el => el.style.position), preview ? 'absolute' : 'fixed');
      await at(startX, startY);
    }
    await openFixture();
    const mouse = page.mouse;
    await mouse.move(startX, startY);
    if (!preview) {
      // Grab the text once it opens. It collapses to the mark while moving.
      const textX = startX + (dir === 'rtl' ? 48 : -48);
      await page.waitForFunction(({ x, y, selector }) =>
        globalThis.document.elementFromPoint(x, y) === globalThis.document.querySelector(selector),
        { x: textX, y: startY, selector });
      await mouse.move(textX, startY);
    }
    await mouse.down();
    await mouse.move(450, 290, { steps: 6 });
    await at(450, 290);
    await mouse.up();
    assert.deepEqual(await sent(), [], 'drag must not send');

    // Keep the midpoint when the same video changes size, including inside a preview card.
    await page.locator('#player').evaluate(el => {
      el.style.width = '460px';
      el.style.height = '280px';
    });
    await at(350, 230);
    await mouse.click(350, 230);
    const message = preview ? { type: 'fetchly:preview', videoId: 'abcdefghijk' } : { type: 'fetchly:handoff' };
    assert.deepEqual(await sent(), [message], 'first click after drag');

    // Returning to the press point still counts as a drag. Small hand motion remains a click.
    await mouse.down();
    await mouse.move(365, 230);
    await mouse.move(350, 230);
    await mouse.up();
    assert.deepEqual(await sent(), [message], 'drag back to start');
    await mouse.down();
    await mouse.move(353, 230);
    await mouse.up();
    assert.deepEqual(await sent(), [message, message], 'sub-threshold motion');

    // Clip both axes and drag past the opposite edges of the video.
    await page.setViewportSize({ width: 500, height: 320 });
    await at(310, 205);
    await mouse.move(310, 205);
    await mouse.down();
    await mouse.move(40, 30, { steps: 4 });
    await mouse.up();
    await at(146, 116, 4);
    assert.deepEqual(await sent(), [message, message], 'out-of-bounds release');

    await page.setViewportSize({ width: 960, height: 600 });
    await openFixture();
    assert.deepEqual(await sent(), []);
    assert.deepEqual(errors, []);
    assert.equal(blocked, 0);
    console.log('PASS video button', dir, preview ? 'preview' : 'player');
  } finally {
    await context.close();
  }
}

async function checkGrid(store, hidden = '') {
  const context = await browser.newContext({ offline: true, viewport: { width: 980, height: 640 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    const url = 'https://player.invalid/grid';
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><style>body{display:flex;margin:80px 0;gap:10px}video{width:470px;height:280px}</style>' +
      '<video></video><video></video>' }));
    await page.addInitScript(installStub, 'en');
    await page.goto(url);
    await page.evaluate(() => {
      globalThis.document.querySelectorAll('video').forEach((el, i) =>
        Object.defineProperty(el, 'currentSrc', { configurable: true, value: 'https://player.invalid/' + i + '.mp4' }));
    });
    if (hidden) {
      await page.evaluate(mode => {
        const second = globalThis.document.querySelectorAll('video')[1];
        second.style.cssText = 'position:absolute;left:0;top:' + (mode === 'covered' ? 80 : 1280) + 'px';
      }, hidden);
    }
    await page.addScriptTag({ path: store ? storeBundle : bundle });
    const marks = page.locator('html > div');
    if (hidden) {
      await page.evaluate(() => new Promise(done => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(() => done()))));
      assert.equal(await marks.count(), hidden === 'covered' ? 0 : 1);
      const stale = hidden === 'offscreen' ? await marks.first().elementHandle() : null;
      await page.evaluate(() => {
        globalThis.document.querySelector('video').remove();
        globalThis.document.querySelector('video').removeAttribute('style');
      });
      if (stale) await page.waitForFunction(el => !el.isConnected, stale);
      if (hidden === 'offscreen') {
        // A reload can empty the source between the old and new time fragments.
        await marks.first().waitFor();
        for (const fragment of ['#t=1', '', '#t=9']) {
          await page.evaluate(async seek => {
            const video = globalThis.document.querySelector('video');
            Object.defineProperty(video, 'currentSrc', {
              configurable: true, value: seek ? 'https://player.invalid/1.mp4' + seek : '',
            });
            globalThis.dispatchEvent(new globalThis.Event('resize'));
            await new Promise(done => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(() => done())));
          }, fragment);
        }
      }
    }
    await marks.first().waitFor();
    assert.equal(await marks.count(), store || hidden ? 1 : 2);
    if (!store && !hidden) {
      const old = await marks.first().boundingBox();
      assert.ok(old);
      // A layout change during the trusted press must not send the player that moved away.
      await page.evaluate(() => globalThis.addEventListener('pointerdown', () => {
        globalThis.document.querySelector('video').style.order = '1';
      }, { once: true, capture: true }));
      await page.mouse.click(old.x + old.width / 2, old.y + old.height / 2);
      assert.deepEqual(await page.evaluate(() => globalThis.sent), []);
      await page.waitForFunction(() => {
        const hosts = globalThis.document.querySelectorAll('html > div');
        return hosts.length === 2 && hosts[0].getBoundingClientRect().left > hosts[1].getBoundingClientRect().left;
      });
    }
    const box = await marks.last().boundingBox();
    assert.ok(box && box.y + box.height < 80);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.deepEqual(await page.evaluate(() => globalThis.sent), [store
      ? { type: 'fetchly:handoff' }
      : { type: 'fetchly:media', mediaUrl: 'https://player.invalid/1.mp4' }]);
    console.log('PASS two-player grid', hidden, store ? 'Store page action' : 'Full exact selection');
  } finally {
    await context.close();
  }
}

try {
  for (const dir of ['ltr', 'rtl']) {
    await exercise(dir, false);
    await exercise(dir, true);
  }
  await checkGrid(false);
  await checkGrid(false, 'covered');
  await checkGrid(false, 'offscreen');
  await checkGrid(true);
} finally {
  await browser.close();
}
