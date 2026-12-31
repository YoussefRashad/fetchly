import assert from 'node:assert/strict';
import console from 'node:console';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import { join } from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright-core';
import { motion } from './motion.mjs';
import { audio, offlineAudio } from './audio.mjs';
import { pulse } from './pulse.mjs';
import { gallery } from './gallery.mjs';
import { interactions } from './interactions.mjs';
import { layout } from './layout.mjs';
import { startup } from './startup.mjs';
import { smartPaste } from './smart-paste.mjs';
import { toastActions } from './toast-actions.mjs';
import { appearancePreview } from './appearance-preview.mjs';
import { linkChecks } from './link-checks.mjs';
import { deleteConfirm } from './delete-confirm.mjs';
import { settingsRecovery } from './settings-recovery.mjs';
import { workflows } from './workflows.mjs';
import { dock } from './dock.mjs';
import { miniPlayer } from './mini-player.mjs';
import { bridge } from './synthetic.mjs';
import { organize } from './organize.mjs';
import { qaAdd } from './qa-add.mjs';
import { qaQueue } from './qa-queue.mjs';
import { qaSettings } from './qa-settings.mjs';

import { dashboard } from './dashboard.mjs';
import { fileMenu } from './file-menu.mjs';
import { actionHints } from './action-hints.mjs';

import { insights } from './insights.mjs';
import { registerStudio } from './studio.mjs';
import { playlistSync } from './playlist-sync.mjs';
import { omnibox } from './omnibox.mjs';
import { mediaTools } from './media-tools.mjs';
import { oneList } from './one-list.mjs';
import { density } from './density.mjs';

const cases = new Map([
  ['studio', registerStudio], ['playlist-sync', playlistSync], ['omnibox', omnibox], ['one-list', oneList], ['media-tools', mediaTools], ['insights', insights],
  ['mini-player', miniPlayer],
  ['dashboard', dashboard], ['file-menu', fileMenu], ['action-hints', actionHints],
  ['organize', organize], ['qa-add', qaAdd], ['qa-queue', qaQueue], ['qa-settings', qaSettings],
  ['interactions', interactions], ['pulse', pulse], ['gallery', gallery], ['audio', audio],
  ['motion', motion], ['startup', startup], ['smart-paste', smartPaste], ['dock', dock], ['layout', layout], ['workflows', workflows],
  ['settings-recovery', settingsRecovery], ['link-checks', linkChecks],
  ['toast-actions', toastActions], ['appearance-preview', appearancePreview], ['delete-confirm', deleteConfirm],
  ['density', density],
]);
const required = [...cases.keys()];
const [option, selected, ...extra] = process.argv.slice(2);
if (option !== '--case' || extra.length || !(selected === 'all' || required.includes(selected))) {
  throw new Error('Usage: node e2e/ui/pulse-atlas.mjs --case <' + [...required, 'all'].join('|') + '>');
}
const requested = selected === 'all' ? required : [selected];

// No server. Fulfil only exact renderer URLs from the build, even for same-origin requests.
const root = fileURLToPath(new URL('../../out/renderer/', import.meta.url));
const origin = 'https://renderer.invalid/';
const assets = new Map([[origin, join(root, 'index.html')]]);
for (const file of await readdir(join(root, 'assets'), { withFileTypes: true })) {
  if (file.isFile() && /^[\w.-]+\.(?:js|css|woff2?|svg)$/.test(file.name)) {
    assets.set(origin + 'assets/' + file.name, join(root, 'assets', file.name));
  }
}

const executablePath = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  chromium.executablePath(),
].find(path => existsSync(path));
assert.ok(executablePath, 'Install Chrome or Edge to run offline checks');
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-quic'],
});

async function check({ name, language, snapshot, stacked, startup, preferences, schedule, width = 1150, height = 750 }, run) {
  const context = await browser.newContext({
    ...(startup ? { locale: language } : {}),
    serviceWorkers: 'block', offline: true, acceptDownloads: false, viewport: { width, height },
  });
  try {
    let blocked = 0;
    await context.route('**/*', route => {
      const path = assets.get(route.request().url());
      if (path && route.request().method() === 'GET') return route.fulfill({ path });
      blocked++;
      return route.abort('blockedbyclient');
    });
    await context.addInitScript(bridge, { language, snapshot, stacked, startup, preferences, schedule });
    await context.addInitScript(offlineAudio);
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await page.goto(origin);
    if (!startup) await page.locator('html[lang="' + language + '"] .urlbar input').waitFor();
    await run(page);
    assert.equal(blocked, 0, 'Unexpected requests blocked');
    assert.equal(errors, 0, 'Uncaught renderer errors');
    assert.doesNotMatch(await page.locator('body').innerText(), /SYNTHETIC_IPC_EXCEPTION/);
    console.log('PASS', language, name);
  } finally {
    await context.close();
  }
}

try {
  let failures = 0;
  for (const name of requested) {
    let count = 0;
    await cases.get(name)(async (options, run) => {
      try {
        await check(options, run);
        count++;
      } catch (err) {
        failures++;
        console.error('FAIL', options.language, options.name, err.message);
      }
    });
    if (!count) throw new Error('No checks passed in case ' + name);
  }
  if (failures) throw new Error(failures + ' offline checks failed');
} finally {
  await browser.close();
}
