/* global window */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const labels = {
  en: { failed: /Couldn’t load Fetchly/, retry: 'Retry', notice: /Couldn’t check for startup warnings/, action: /Couldn’t complete this action/ },
  ar: { failed: /تعذّر فتح Fetchly/, retry: 'إعادة المحاولة', notice: /تعذّر التحقق من تحذيرات بدء التشغيل/, action: /تعذّر إتمام الإجراء/ },
};

export async function startup(test) {
  for (const language of ['en', 'ar']) {
    const text = labels[language];
    const queue = snapshot([job('example', 'done')]);
    const ready = page => page.locator('html[lang="' + language + '"] .urlbar input').waitFor();
    const message = page => page.locator('.banner[role=status]');
    for (const read of ['status', 'getSettings', 'snapshot']) {
      await test({ name: 'retry rejected ' + read, language, startup: read, snapshot: queue }, async page => {
        await page.getByRole('alert').filter({ hasText: text.failed }).waitFor();
        assert.equal(await page.locator('.urlbar').count(), 0);
        assert.doesNotMatch(await page.locator('body').innerText(), /SYNTHETIC_IPC_EXCEPTION/);
        await page.getByRole('button', { name: text.retry, exact: true }).click();
        await ready(page);
        assert.equal(await page.locator('.job').count(), 1);
        assert.match(await message(page).innerText(), /Synthetic startup warning/);
        const reads = await page.evaluate(() => window.fixture.reads);
        assert.deepEqual(reads.sort(), ['status', 'getSettings', 'snapshot', 'startupNotice', read].sort());
      });
    }

    await test({ name: 'status push recovers failed read', language, startup: 'status', snapshot: queue }, async page => {
      await page.getByRole('alert').filter({ hasText: text.failed }).waitFor();
      await page.evaluate(() => window.fixture.publishStatus());
      await ready(page);
    });

    await test({ name: 'compact setup shows only the current transfer without technical details', language, startup: 'afterInstall', snapshot: queue, width: 375, height: 550 }, async page => {
      const setup = page.locator('.install');
      const install = setup.getByRole('button', { name: language === 'ar' ? 'تنزيل وتثبيت' : 'Download and install' });
      await install.waitFor();
      assert.doesNotMatch(await setup.innerText(), /yt-dlp|ffmpeg|aria2c|GitHub/);
      assert.equal(await setup.locator('details,summary').count(), 0);
      await page.evaluate(() => { window.fixture.holdInstall = true; });
      await install.click();
      assert.ok(await setup.locator('button').isDisabled());
      const bar = setup.getByRole('progressbar');
      assert.equal(await bar.count(), 0);
      await page.evaluate(() => window.fixture.installProgress('ffmpeg', 0));
      await bar.waitFor();
      assert.equal(await bar.getAttribute('aria-valuenow'), '0');
      assert.match(await setup.innerText(), /\b0%/);
      await page.evaluate(() => window.fixture.installProgress('ffmpeg', 48));
      await setup.locator('[role=progressbar][aria-valuenow="48"]').waitFor();
      assert.equal(await bar.getAttribute('aria-valuenow'), '48');
      assert.equal(await bar.getAttribute('aria-label'), language === 'ar' ? 'تقدّم إعداد دمج الصوت والفيديو' : 'Setup progress for Audio and video merging');
      assert.match(await setup.innerText(), /48%/);
      assert.doesNotMatch(await setup.innerText(), /yt-dlp|ffmpeg|aria2c|GitHub/);
      assert.ok(await setup.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.evaluate(() => {
        window.fixture.installProgress('ffmpeg', 100);
        window.fixture.installProgress('aria2c', 12);
      });
      await setup.locator('[role=progressbar][aria-valuenow="12"]').waitFor();
      assert.equal(await bar.count(), 1);
      await page.evaluate(() => { window.fixture.outcome = 'reject'; window.fixture.releaseInstall(); });
      await setup.getByRole('alert').waitFor();
      assert.equal(await bar.count(), 0);
      await setup.locator('button').click();
      await setup.locator('button:disabled').waitFor();
      assert.equal(await bar.count(), 0);
      await page.evaluate(() => window.fixture.releaseInstall());
      await setup.getByRole('alert').waitFor();
    });

    await test({ name: 'setup translates known causes and never shows diagnostics', language, startup: 'afterInstall', snapshot: queue }, async page => {
      const setup = page.locator('.install');
      const retry = setup.locator('button');
      await retry.waitFor();
      for (const [code, en, ar] of [
        ['installVerification', /verify the installation files/, /التحقّق من ملفات التثبيت/],
        ['installSpace', /disk space/, /المساحة على القرص/],
        ['installAccess', /folder permissions/, /أذونات المجلد/],
        ['installEngine', /Restart Fetchly/, /أعد تشغيل Fetchly/],
        ['unexpected', /finish setup/, /إكمال الإعداد/],
      ]) {
        await page.evaluate(code => {
          window.fetchly.installBinaries = async () => ({ ok: false, code, error: 'private diagnostic', detail: 'private path' });
        }, code);
        await retry.click();
        await setup.getByRole('alert').filter({ hasText: language === 'ar' ? ar : en }).waitFor();
        assert.doesNotMatch(await setup.innerText(), /private|yt-dlp|ffmpeg|aria2c/);
        assert.ok(await retry.isEnabled());
      }
    });

    await test({ name: 'a lost installation reply unlocks only manual retry', language, startup: 'afterInstall', snapshot: queue }, async page => {
      const install = page.locator('.install button');
      await install.waitFor();
      await page.evaluate(() => { window.fixture.outcome = 'reject'; });
      await install.click();
      const alert = page.locator('.install [role=alert]');
      await alert.filter({ hasText: language === 'ar' ? /تعذّر تأكيد التثبيت/ : /Couldn’t confirm installation/ }).waitFor();
      assert.ok(await install.isEnabled());
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['installBinaries']]);
      await page.evaluate(() => { window.fixture.outcome = 'ok'; });
      await install.click();
      await page.getByRole('alert').filter({ hasText: text.failed }).waitFor();
      await page.getByRole('button', { name: text.retry, exact: true }).click();
      await ready(page);
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['installBinaries'], ['installBinaries']]);
    });

    await test({ name: 'repeat reads after setup without reinstalling', language, startup: 'afterInstall', snapshot: queue }, async page => {
      await page.locator('.install button').click();
      await page.getByRole('alert').filter({ hasText: text.failed }).waitFor();
      await page.getByRole('button', { name: text.retry, exact: true }).click();
      await ready(page);
      assert.equal(await page.locator('.job').count(), 1);
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), [['installBinaries']]);
    });

    await test({ name: 'startup notice is optional', language, startup: 'startupNotice', snapshot: queue }, async page => {
      await ready(page);
      await message(page).filter({ hasText: text.notice }).waitFor();
      await message(page).getByRole('button').click();
      await message(page).waitFor({ state: 'hidden' });
      await page.evaluate(() => window.fixture.publish({ jobs: [], groups: [] }));
      await page.locator('.job').waitFor({ state: 'hidden' });
    });

    await test({
      name: 'banner actions recover after rejection', language, stacked: true,
      snapshot: snapshot([job('interrupted', 'paused', { interrupted: true })]),
    }, async page => {
      page.on('dialog', dialog => dialog.accept());
      for (const name of ['engine', 'cutOff']) {
        const action = page.locator('.banner-' + name + ' button');
        await page.evaluate(() => { window.fixture.outcome = 'reject'; });
        await action.click();
        await message(page).filter({ hasText: text.action }).waitFor();
        assert.ok(await action.isEnabled());
        await message(page).getByRole('button').click();
        await page.evaluate(() => { window.fixture.outcome = 'ok'; });
        await action.click();
      }
      assert.deepEqual(await page.evaluate(() => window.fixture.commands), [
        ['retryEngines'], ['retryEngines'], ['confirmStraysGone'], ['confirmStraysGone'],
      ]);
    });
  }
}
