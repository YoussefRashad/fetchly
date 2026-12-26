// Opt-in after build:ext. Run under the suite lock with Chrome for Testing and ffmpeg paths.
// A fresh, unpaired profile uses only synthetic loopback media. No desktop app is needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { withExperiment } from '../real/experiment.mjs';

const [, , chromePath, ffmpegPath] = process.argv;
if (!chromePath || !ffmpegPath) throw Error('Usage: node e2e/ui/redirected-player.mjs <Chrome for Testing> <ffmpeg>');
const ext = resolve(import.meta.dirname, '../../extension/dist');
const parent = resolve(import.meta.dirname, '../../.e2e-real');
mkdirSync(parent, { recursive: true });

const pair = 'Pair this browser with Fetchly first.';
const miss = 'Play this video, then try its button again.';
const grid = '<video muted preload="auto" src="/direct.mp4"></video>';
const player = '<video muted preload="auto" src="/start"></video>';
const style = '<!doctype html><style>body {display:flex;gap:30px;margin:90px 24px} video {width:380px;height:250px} iframe{width:860px;height:440px;border:0}</style>';
const pages = new Map([
  ['/grid', grid + player],
  ['/frame', '<iframe src="/child"></iframe>'],
  ['/child', player],
  ['/independent', grid + '<video muted preload="auto" src="/waiting.mp4"></video>'],
]);

function fixture(bytes) {
  return createServer((req, res) => {
    const path = req.url;
    if (pages.has(path)) {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(style + pages.get(path));
    } else if (path === '/start' || path === '/middle') {
      res.writeHead(302, { Location: path === '/start' ? '/middle' : '/answer.mp4', 'Cache-Control': 'no-store' }).end();
    } else if (path === '/direct.mp4' || path === '/answer.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' }).end(bytes);
    } else res.writeHead(404).end();
  });
}

// Inspect only the generated tab's media observations. For the HTTP control, supply
// an HTTPS sibling in its temporary candidate list without needing a TLS fixture.
async function candidates({ pageUrl, origin, control }) {
  const tab = (await globalThis.chrome.tabs.query({})).find(item => item.url === pageUrl);
  if (!tab || !(await globalThis.indexedDB.databases()).some(db => db.name === 'fetchly-candidates')) return false;
  return new Promise((done, fail) => {
    const open = globalThis.indexedDB.open('fetchly-candidates');
    open.onerror = () => fail(Error('candidate database unavailable'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('tabs', control ? 'readwrite' : 'readonly');
      const store = tx.objectStore('tabs');
      const request = store.get(tab.id);
      let found = false;
      request.onsuccess = () => {
        const record = request.result;
        const live = record?.entries.filter(e => e.epoch === record.epoch) ?? [];
        if (control) {
          const direct = live.find(e => e.url === origin + '/direct.mp4');
          if (!direct || live.some(e => e.url === origin + '/waiting.mp4')) return;
          const sibling = { ...direct, url: origin.replace('http:', 'https:') + '/waiting.mp4' };
          record.entries.push(sibling);
          store.put(record, tab.id);
          found = true;
        } else {
          found = live.some(e => e.url === origin + '/answer.mp4' && e.firstUrls?.includes(origin + '/start') &&
            (pageUrl.endsWith('/frame') ? e.frameId > 0 : e.frameId === 0));
        }
      };
      tx.oncomplete = () => { db.close(); done(found); };
      tx.onabort = () => { db.close(); fail(Error('candidate fixture failed')); };
    };
  });
}

async function until(check, label) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await sleep(100);
  }
  throw Error('Timed out at ' + label);
}

async function check(context, worker, origin, scenario) {
  const page = await context.newPage();
  const control = scenario === '/independent';
  const embedded = scenario === '/frame';
  const pageUrl = origin + scenario;
  page.setDefaultTimeout(8000);
  try {
    await page.goto(pageUrl);
    const frame = embedded ? page.frameLocator('iframe') : page;
    const expected = origin + (control ? '/waiting.mp4' : '/start');
    const last = frame.locator('video').last();
    await until(() => last.evaluate((v, src) => v.currentSrc === src, expected), 'media origin');
    await until(() => worker.evaluate(candidates, { pageUrl, origin, control }), 'media record');
    const marks = frame.locator('html > div');
    await until(async () => await marks.count() === (embedded ? 1 : 2), 'player controls');
    const boxes = await Promise.all((await marks.all()).map(item => item.boundingBox()));
    const choice = boxes.filter(Boolean).sort((a, b) => b.x - a.x)[0];
    assert.ok(choice);
    await page.mouse.click(choice.x + choice.width / 2, choice.y + choice.height / 2);
    await until(() => worker.evaluate(src => globalThis.fixtureSelection === src, expected), 'trusted player selection');
    const session = await context.newCDPSession(page);
    try {
      await until(async () => {
        const tree = await session.send('Accessibility.getFullAXTree');
        return tree.nodes.some(n => n.name?.value?.includes(control ? miss : pair));
      }, 'selection result');
    } finally {
      await session.detach();
    }
    console.log('PASS', scenario, control ? 'no HTTP match' : 'redirect selected, pairing requested');
  } finally {
    await page.close();
  }
}

await withExperiment(parent, 'redirected-player', async (scratch, scope) => {
  const video = join(scratch, 'sample.mp4');
  execFileSync(resolve(ffmpegPath), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=15', '-t', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { windowsHide: true, stdio: 'ignore', timeout: 15000 });
  const server = fixture(readFileSync(video));
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  try {
    const origin = 'http://player.test:' + server.address().port;
    const context = await scope.launch(() => chromium.launchPersistentContext(join(scratch, 'profile'), {
      executablePath: resolve(chromePath), ignoreDefaultArgs: ['--disable-extensions'], headless: true, locale: 'en-US', acceptDownloads: false,
      viewport: { width: 1080, height: 700 }, env: { ...process.env, TMP: scratch, TEMP: scratch, TMPDIR: scratch },
      args: ['--load-extension=' + ext, '--disable-extensions-except=' + ext, '--disable-background-networking',
        '--host-resolver-rules=MAP player.test 127.0.0.1, MAP * ~NOTFOUND', '--no-proxy-server', '--disable-quic', '--lang=en-US'],
    }));
    try {
      const worker = context.serviceWorkers().find(w => w.url().endsWith('/service-worker.js')) ??
        await context.waitForEvent('serviceworker', { predicate: w => w.url().endsWith('/service-worker.js'), timeout: 12000 });
      await worker.evaluate(() => {
        globalThis.chrome.runtime.onMessage.addListener(msg => {
          if (msg.type === 'fetchly:media') globalThis.fixtureSelection = msg.mediaUrl;
        });
      });
      for (const scenario of ['/grid', '/frame', '/independent']) {
        await worker.evaluate(() => { globalThis.fixtureSelection = null; });
        await check(context, worker, origin, scenario);
      }
    } finally {
      await context.close();
    }
  } finally {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
});
