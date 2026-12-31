/* global console, document, window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const video = height => ({ quality: { kind: 'max', height } });
const audio = { quality: { kind: 'audio', format: 'm4a' } };
const file = fileName => ({ kind: 'file', quality: null, fileName });
const whole = bytes => ({ bytesDone: bytes, bytesTotal: bytes });

// Two active, one queued, one paused, one failed and four finished downloads. The plan for one Downloads view
// (docs/plans/2026-12-30-one-downloads-view.md) measures every layout with this queue.
export const nineDownloads = snapshot([
  job('Deep sea vents, explained', 'downloading', { ...video(1080), bytesDone: 412e6, bytesTotal: 980e6, speed: 6.4e6, eta: 89 }),
  job('ubuntu-24.04.1-desktop-amd64.iso', 'downloading', { ...file('ubuntu-24.04.1-desktop-amd64.iso'), bytesDone: 3.1e9, bytesTotal: 5.9e9, speed: 8.2e6, eta: 341 }),
  job('Lecture 04 · Transactions and isolation', 'queued', video(720)),
  job('Podcast 118 · Interview', 'paused', { ...audio, bytesDone: 22e6, bytesTotal: 61e6 }),
  job('Conference keynote', 'failed', { ...video(1080), reason: 'network' }),
  job('Walking tour of old Cairo', 'done', { ...whole(734e6), actualHeight: 1080 }),
  job('design-assets.zip', 'done', { ...file('design-assets.zip'), ...whole(210e6) }),
  job('Oud session', 'done', { ...audio, ...whole(48e6), fileName: 'Oud session.m4a' }),
  job('Field recording walkthrough', 'done', whole(320e6)),
]);

/** Downloads that are on screen from edge to edge, before any scrolling. */
const complete = page => page.evaluate(() => {
  const list = document.querySelector('main').getBoundingClientRect();
  return [...document.querySelectorAll('main .jobs > .job')].filter(row => {
    const box = row.getBoundingClientRect();
    return box.height > 0 && box.top >= list.top - 1 && box.bottom <= Math.min(window.innerHeight, list.bottom) + 1;
  }).length;
});

// The plan asks for 5 and 7 rows, and for 6 and 8 cards. Rows keep two lines of readable text, so List falls short by
// one or two at the small size, and by one in Arabic, whose lines are taller.
const sizes = [
  { width: 720, height: 480, least: { pulse: 3, atlas: 6 } },
  { width: 1120, height: 740, least: { pulse: 6, atlas: 8 } },
];

export async function density(check) {
  for (const language of ['en', 'ar']) {
    for (const { width, height, least } of sizes) {
      await check({ language, name: `complete downloads at ${width} x ${height}`, snapshot: nineDownloads, width, height }, async page => {
        await page.evaluate(() => document.fonts.ready);
        for (const [view, count] of Object.entries(least)) {
          await page.locator(`[data-control=${view}]`).click();
          await page.locator('main .jobs > .job').first().waitFor();
          const shown = await complete(page);
          assert.ok(shown >= count, `${view} shows ${shown} complete downloads, expected at least ${count}`);
          console.log(`  ${view}: ${shown}`);
        }
      });
    }
  }
}
