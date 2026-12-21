// Run under the suite lock after npm run build:ext. No extension install, network, worker or app.
import assert from 'node:assert/strict';
import console from 'node:console';
import { fileURLToPath, URL } from 'node:url';
import { chromium } from 'playwright-core';

const bundle = fileURLToPath(new URL('../../extension/dist/content.js', import.meta.url));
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
    const startY = preview ? 290 : 120;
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

try {
  for (const dir of ['ltr', 'rtl']) {
    await exercise(dir, false);
    await exercise(dir, true);
  }
} finally {
  await browser.close();
}
