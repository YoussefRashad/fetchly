/* global window */
import assert from 'node:assert/strict';
import { snapshot } from './synthetic.mjs';

const drawer = page => page.locator('.dialog.drawer');
const saved = page => page.evaluate(() => window.fetchly.getSettings());
const open = async page => {
  await page.locator('.rail-settings').click();
  await drawer(page).waitFor();
};
const closed = page => drawer(page).waitFor({ state: 'detached' });
const number = (page, index) => drawer(page).getByRole('spinbutton').nth(index);
const text = (page, index) => drawer(page).getByRole('textbox').nth(index);
const save = page => drawer(page).locator('.dialog-actions .primary').click();
const alert = page => drawer(page).getByRole('alert');

export async function qaSettings(check) {
  for (const language of ['en', 'ar']) {
    const ar = language === 'ar';
    const run = (name, task, options = {}) => check({ name: 'Settings / ' + name, language, snapshot: snapshot(), preferences: { askEveryTime: true }, ...options }, task);
    const button = (page, en, arabic) => drawer(page).getByRole('button', { name: ar ? arabic : en, exact: true });
    const close = page => button(page, 'Close', 'إغلاق');
    const pair = page => button(page, 'Pair a browser', 'ربط متصفح');
    const cancel = page => button(page, 'Cancel', 'إلغاء');

    await run('Styled native settings inputs support keyboard and system colors', async page => {
      await open(page);
      const languageField = drawer(page).getByRole('combobox').first();
      const ask = drawer(page).getByRole('checkbox').first();
      const appearance = item => item.evaluate(el => window.getComputedStyle(el).appearance);
      assert.equal(await appearance(languageField), 'none');
      assert.equal(await appearance(ask), 'none');
      const checked = await ask.isChecked();
      await ask.press('Space');
      assert.equal(await ask.isChecked(), !checked);
      assert.ok(await ask.evaluate(el => el.matches(':focus-visible')));
      await page.emulateMedia({ forcedColors: 'active' });
      assert.notEqual(await appearance(languageField), 'none');
      assert.notEqual(await appearance(ask), 'none');
      await ask.press('Space');
      assert.equal(await ask.isChecked(), checked);
    }, { width: 720, height: 480 });

    await run('Rail open, Tab loop and Close discard the draft', async page => {
      await open(page);
      const panel = drawer(page);
      await panel.locator('h2:focus').waitFor();
      assert.equal(await page.locator('html').getAttribute('dir'), ar ? 'rtl' : 'ltr');
      assert.deepEqual(await panel.locator('h3').evaluateAll(headings => headings.map(h => h.dataset.section)),
        ['appearance', 'downloads', 'browser', 'tools']);
      await page.keyboard.press('Shift+Tab');
      await panel.locator('.primary:focus').waitFor();
      await page.keyboard.press('Tab');
      assert.ok(await panel.locator('select').first().evaluate(el => el.matches(':focus')));
      await text(page, 0).fill('C:\\Discard');
      const limits = drawer(page).locator('.limit-presets button');
      for (const i of [1, 2, 3, 0]) {
        await limits.nth(i).click({ timeout: 1200 });
        assert.equal(await panel.locator('.limit-custom input').count(), 0);
        assert.equal(await limits.nth(i).getAttribute('aria-pressed'), 'true');
      }
      await limits.last().click();
      await number(page, 1).fill('350');
      assert.equal(await limits.last().getAttribute('aria-pressed'), 'true');
      await close(page).click();
      await closed(page);
      await page.locator('.rail-settings:focus').waitFor();
      await open(page);
      assert.equal(await text(page, 0).inputValue(), 'C:\\Example');
      assert.equal(await limits.first().getAttribute('aria-pressed'), 'true');
      assert.equal(await panel.locator('.limit-custom input').count(), 0);
    });

    await run('Speed presets and exact custom limit are mutually exclusive and applied only on Save', async page => {
      const panel = drawer(page);
      const options = panel.locator('.limit-presets button');
      const custom = options.last();
      const field = panel.locator('.limit-custom input');
      await open(page);
      assert.equal(await options.count(), 5);
      assert.ok(await options.evaluateAll(nodes => nodes.every(n => n.clientWidth >= n.scrollWidth)));
      for (const [index, kbps] of [[1, 2048], [2, 5120], [3, 10240], [0, 0]]) {
        const initial = await saved(page);
        await options.nth(index).press('Space');
        assert.deepEqual(await saved(page), initial);
        assert.equal(await field.count(), 0);
        await save(page);
        await closed(page);
        assert.equal((await saved(page)).speedLimitKbps, kbps);
        await open(page);
        assert.equal(await options.nth(index).getAttribute('aria-pressed'), 'true');
      }
      await custom.press('Enter');
      assert.equal(await custom.getAttribute('aria-expanded'), 'true');
      assert.ok(await field.evaluate(el => el.matches(':focus') &&
        el.getBoundingClientRect().bottom <= el.closest('.dialog-body').getBoundingClientRect().bottom + 1));
      assert.match(await panel.locator('.limit-custom').innerText(), /1 MB\/s = 1024 KB\/s/);
      for (const bad of ['', '0', '-1', '1.5', '9007199254740992']) {
        await field.fill(bad);
        await save(page);
        assert.ok(await field.evaluate(el => el.matches(':focus:invalid')));
        assert.equal(await field.getAttribute('aria-invalid'), 'true');
        assert.equal((await saved(page)).speedLimitKbps, 0);
      }
      await field.fill('2048');
      assert.equal(await custom.getAttribute('aria-pressed'), 'true');
      assert.equal(await panel.locator('.limit-presets [aria-pressed=true]').count(), 1);
      await field.fill('1251');
      await save(page);
      await closed(page);
      await open(page);
      assert.equal(await field.inputValue(), '1251');
      assert.equal(await custom.getAttribute('aria-pressed'), 'true');
      await options.first().click();
      assert.equal(await field.count(), 0);
      assert.equal((await saved(page)).speedLimitKbps, 1251);
      await close(page).click();
    }, { width: 720, height: 480 });

    await run('Appearance preview failure clears on retry and restores on Close', async page => {
      await page.evaluate(() => {
        window.fixture.themes = [];
        window.fetchly.previewTheme = async theme => {
          window.fixture.themes.push(theme);
          if (window.fixture.themes.length === 1) throw Error('SYNTHETIC_IPC_EXCEPTION');
          return { ok: true, value: null };
        };
      });
      await open(page);
      const theme = drawer(page).locator('select').nth(1);
      await theme.selectOption('dark');
      await alert(page).filter({ hasText: ar ? 'تعذّرت معاينة المظهر' : 'Couldn’t preview this theme' }).waitFor();
      assert.equal(await drawer(page).locator('.appearance-preview').count(), 0);
      await theme.selectOption('system');
      await drawer(page).locator('.appearance-preview').waitFor();
      assert.equal(await alert(page).count(), 0);
      await button(page, 'Cancel changes', 'إلغاء التغييرات').click();
      await closed(page);
      await page.waitForFunction(() => window.fixture.themes.includes(null));
      assert.deepEqual(await page.evaluate(() => window.fixture.themes), ['dark', 'system', null]);
      assert.equal((await saved(page)).theme, 'light');
    });

    await run('Downloads Browse cancels, fails, recovers and saves a Unicode path', async page => {
      const path = 'C:\\QA\\مجلد 42';
      await page.evaluate(path => {
        let count = 0;
        window.fetchly.pickFolder = async () => {
          if (++count === 1) return null;
          if (count === 2) throw Error('SYNTHETIC_IPC_EXCEPTION');
          return path;
        };
      }, path);
      await open(page);
      const browse = button(page, 'Browse…', 'استعراض…');
      const folder = text(page, 0);
      assert.equal(await folder.getAttribute('dir'), 'ltr');
      await folder.fill('C:\\Manual');
      await browse.click();
      assert.equal(await folder.inputValue(), 'C:\\Manual');
      await browse.click();
      await alert(page).filter({ hasText: ar ? 'تعذر فتح نافذة' : 'Could not open the folder picker' }).waitFor();
      assert.equal(await folder.inputValue(), 'C:\\Manual');
      await browse.click();
      await alert(page).waitFor({ state: 'detached' });
      assert.equal(await folder.inputValue(), path);
      assert.equal((await saved(page)).downloadDir, 'C:\\Example');
      await save(page);
      await closed(page);
      assert.equal((await saved(page)).downloadDir, path);
    });

    await run('Downloads Ask every time, MP4, Continue, limits and subtitles round-trip', async page => {
      await open(page);
      const before = await saved(page);
      const toggles = drawer(page).getByRole('checkbox');
      assert.equal(await toggles.count(), 3);
      const states = () => toggles.evaluateAll(fields => fields.map(field => field.checked));
      assert.deepEqual(await states(), [true, true, false]);
      for (let i = 0; i < 3; i++) await toggles.nth(i).click();
      assert.deepEqual(await states(), [false, false, true]);
      await text(page, 0).fill('C:\\Manual');
      await number(page, 0).fill('8');
      await drawer(page).locator('[data-speed=custom]').click();
      await number(page, 1).fill('1250');
      await text(page, 1).fill(' ar , , en, ');
      assert.deepEqual(await saved(page), before);
      await save(page);
      await closed(page);
      assert.deepEqual(await saved(page), {
        ...before, askEveryTime: false, preferMp4Max1080: false, autoResumeOnStart: true,
        downloadDir: 'C:\\Manual', maxConcurrent: 8, speedLimitKbps: 1250, subtitleLangs: ['ar', 'en'],
      });
      await open(page);
      assert.deepEqual(await states(), [false, false, true]);
      assert.equal(await text(page, 1).inputValue(), 'ar, en');
      for (let i = 0; i < 3; i++) await toggles.nth(i).click();
      await number(page, 0).fill('1');
      await drawer(page).locator('.limit-presets button').first().click();
      await text(page, 1).fill('');
      await save(page);
      await closed(page);
      assert.deepEqual(await saved(page), { ...before, downloadDir: 'C:\\Manual', maxConcurrent: 1 });
    });

    await run('Downloads default quality saves every video ceiling, both audio formats and Best', async page => {
      const quality = drawer(page).locator('select').nth(2);
      const choices = [
        ...[2160, 1440, 1080, 720, 480, 360].map(height => ['max:' + height, { kind: 'max', height }]),
        ...['m4a', 'mp3'].map(format => ['audio:' + format, { kind: 'audio', format }]),
        ['best', { kind: 'best' }],
      ];
      await open(page);
      assert.equal(await quality.locator('option').count(), choices.length);
      for (const [value, expected] of choices) {
        await quality.selectOption(value);
        await save(page);
        await closed(page);
        assert.deepEqual((await saved(page)).defaultQuality, expected);
        await open(page);
        assert.equal(await quality.inputValue(), value);
      }
    });

    await run('Save rejects invalid folder, subtitles and port, then accepts corrections', async page => {
      // Inject the same failure codes as main. Assert the actual request separately.
      await page.evaluate(() => {
        const write = window.fetchly.setSettings;
        window.fixture.attempts = [];
        window.fetchly.setSettings = async next => {
          window.fixture.attempts.push([next.downloadDir, next.subtitleLangs, next.serverPort]);
          const code = ['chooseFolder', 'subtitleLangs', 'portInvalid', 'portChangeDeclined'][window.fixture.attempts.length - 1];
          return code ? { ok: false, code, error: 'SYNTHETIC_IPC_EXCEPTION' } : write(next);
        };
      });
      await open(page);
      const before = await saved(page);
      const reject = async message => {
        await save(page);
        await alert(page).filter({ hasText: message }).waitFor();
        assert.deepEqual(await saved(page), before);
      };
      await text(page, 0).fill('relative');
      await reject(ar ? 'اختر مجلدًا للتنزيل' : 'Choose a download folder');
      await text(page, 0).fill('C:\\QA');
      await text(page, 1).fill('ar, !');
      await reject(ar ? 'لغات الترجمة' : 'Subtitle languages');
      await text(page, 1).fill('en');
      const port = drawer(page).getByRole('spinbutton').last();
      for (const [value, valid] of [['1023', false], ['1024', true], ['65535', true], ['65536', false], ['1234.5', false]]) {
        await port.fill(value);
        assert.equal(await port.evaluate(el => el.validity.valid), valid, value);
      }
      await reject(ar ? 'المنفذ يجب' : 'Port must be');
      await port.fill('41234');
      await reject(ar ? 'لم يتغيّر المنفذ' : 'the port was not changed');
      assert.equal(await port.inputValue(), '41234');
      await save(page);
      await closed(page);
      assert.deepEqual(await page.evaluate(() => window.fixture.attempts), [
        ['relative', [], 38917], ['C:\\QA', ['ar', '!'], 38917], ['C:\\QA', ['en'], 1234.5],
        ['C:\\QA', ['en'], 41234], ['C:\\QA', ['en'], 41234],
      ]);
      assert.equal((await saved(page)).serverPort, 41234);
    });

    await run('Save locks Close and Escape, then reports and dismisses queue warning', async page => {
      await page.evaluate(() => {
        const write = window.fetchly.setSettings;
        window.fixture.writes = 0;
        window.fetchly.setSettings = async next => {
          window.fixture.writes++;
          await new Promise(resolve => { window.fixture.releaseSave = resolve; });
          return { ...await write(next), warning: { code: 'savedNotApplied', error: 'SYNTHETIC_IPC_EXCEPTION', detail: 'QA-queue' } };
        };
      });
      await open(page);
      await number(page, 0).fill('5');
      await save(page);
      await drawer(page).locator('.primary:disabled').waitFor();
      assert.ok(await close(page).isDisabled());
      assert.ok(await number(page, 0).isDisabled());
      assert.equal(await drawer(page).locator('input:enabled, select:enabled, .limit-presets button:enabled').count(), 0);
      await page.keyboard.press('Escape');
      assert.ok(await drawer(page).isVisible());
      await page.evaluate(() => window.fixture.releaseSave());
      await closed(page);
      const banner = page.locator('.banner[role=status]');
      await banner.filter({ hasText: 'QA-queue' }).waitFor();
      assert.match(await banner.innerText(), ar ? /حُفظت الإعدادات/ : /Settings were saved/);
      assert.equal((await saved(page)).maxConcurrent, 5);
      assert.equal(await page.evaluate(() => window.fixture.writes), 1);
      await banner.getByRole('button').click();
      await banner.waitFor({ state: 'detached' });
    });

    await run('Busy port banner opens Browser, disables pairing and restores focus', async page => {
      const opener = page.locator('.banner-server button');
      await opener.click();
      await drawer(page).locator('[data-section=browser]:focus').waitFor();
      await drawer(page).locator('.note').filter({ hasText: ar ? 'يستخدمه برنامج آخر' : 'in use by another program' }).waitFor();
      assert.ok(await pair(page).isDisabled());
      await close(page).click();
      await closed(page);
      assert.ok(await opener.evaluate(el => el.matches(':focus')));
    }, { stacked: true });

    await run('Browser changing port blocks pairing until the listening port is restored', async page => {
      await open(page);
      const panel = drawer(page);
      await panel.locator('.note').filter({ hasText: '38917' }).waitFor();
      assert.ok(await pair(page).isEnabled());
      const port = drawer(page).getByRole('spinbutton').last();
      const hint = panel.getByText(ar ? 'احفظ المنفذ الجديد' : 'Save the new port first');
      for (const value of ['40000', '']) {
        await port.fill(value);
        await hint.waitFor();
        assert.ok(await pair(page).isDisabled());
      }
      await port.fill('38917');
      await hint.waitFor({ state: 'detached' });
      assert.ok(await pair(page).isEnabled());
    });

    await run('Browser Pair expires, Cancel resets and reopening hides active code', async page => {
      await page.evaluate(() => {
        let active = false;
        const api = window.fetchly;
        window.fixture.actions = [];
        api.pairings = async () => ({ pairings: [], codeOpen: active, unsaved: false });
        api.pairingStart = async () => {
          window.fixture.actions.push('start');
          active = true;
          return { ok: true, value: { pairingString: 'QA-ONLY', lifetimeMs: 500 } };
        };
        api.pairingCancel = async () => {
          window.fixture.actions.push('cancel');
          active = false;
          return { ok: true, value: null };
        };
      });
      await open(page);
      const panel = drawer(page);
      await pair(page).click();
      await panel.locator('.row small').filter({ hasText: '0:01' }).waitFor();
      await panel.getByText(ar ? 'انتهت صلاحية هذا الرمز' : 'This code has expired').waitFor();
      assert.equal(await panel.locator('.row strong').count(), 0);
      await cancel(page).click();
      await pair(page).click();
      await cancel(page).waitFor();
      await close(page).click();
      await closed(page);
      await open(page);
      await panel.getByText(ar ? 'قد يكون هناك رمز ربط نشط' : 'A pairing code may still be active').waitFor();
      assert.equal(await panel.locator('.row strong').count(), 0);
      await cancel(page).click();
      await pair(page).waitFor();
      assert.ok(await pair(page).isEnabled());
      assert.equal(await alert(page).count(), 0);
      assert.deepEqual(await page.evaluate(() => window.fixture.actions), ['start', 'cancel', 'start', 'cancel']);
    });

    await run('Browser full list refusal, targeted Unpair and delayed persistence warning', async page => {
      await page.evaluate(() => {
        const api = window.fetchly;
        let rows = ['A', 'B', 'C', 'D'].map(id => ({ id, label: 'Browser ' + id, pairedAt: 1700000000000 }));
        api.pairings = async () => ({ pairings: rows, codeOpen: false, unsaved: rows.length < 4 });
        api.pairingStart = async () => ({ ok: false, code: 'fourPaired', error: 'SYNTHETIC_IPC_EXCEPTION' });
        api.unpair = async id => {
          window.fixture.target = id;
          await new Promise(resolve => { window.fixture.release = resolve; });
          rows = rows.filter(row => row.id !== id);
          return { ok: false, code: 'unpairUnsaved', error: 'SYNTHETIC_IPC_EXCEPTION' };
        };
      });
      await open(page);
      await pair(page).click();
      await alert(page).filter({ hasText: ar ? 'يوجد 4 متصفحات' : 'Four browsers' }).waitFor();
      const panel = drawer(page);
      const rows = panel.locator('li');
      await rows.filter({ hasText: 'Browser C' }).getByRole('button', { name: ar ? 'إلغاء الربط' : 'Unpair' }).click();
      assert.equal(await rows.locator('button:disabled').count(), 4);
      assert.ok(await pair(page).isDisabled());
      assert.equal(await page.evaluate(() => window.fixture.target), 'C');
      await page.evaluate(() => window.fixture.release());
      await alert(page).filter({ hasText: ar ? 'أُلغي الربط' : 'Unpaired, but' }).waitFor();
      await panel.getByRole('status').filter({ hasText: ar ? 'تغييرات الربط' : 'Pairing changes' }).waitFor();
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['Browser A', 'Browser B', 'Browser D']);
      assert.ok(await pair(page).isEnabled());
    });

    await run('Manual updates, badge, cancellation, verified save and component maintenance', async page => {
      await page.evaluate(() => {
        window.fixture.downloads = 0;
        window.fixture.updates = 0;
        window.fetchly.checkUpdates = async () => ({
          ok: true, value: { installed: '0.1.0', portable: { state: 'available', version: '0.2.0' }, video: 'available' },
        });
        window.fetchly.downloadPortable = async () => ({ ok: true, value: ++window.fixture.downloads === 1 ? 'cancelled' : 'saved' });
        window.fetchly.updateComponents = async () => ({ ok: true, value: ++window.fixture.updates === 1 ? 'busy' : 'updated' });
      });
      await open(page);
      const panel = drawer(page);
      const action = name => panel.locator('[data-update-action="' + name + '"]');
      const bounds = await panel.boundingBox();
      assert.ok(ar ? bounds.x < 1 : bounds.x + bounds.width >= page.viewportSize().width - 1);
      assert.equal(await action('portable').count(), 0);
      await action('check').click();
      await action('portable').waitFor();
      assert.match(await panel.innerText(), /0\.2\.0/);
      assert.equal(await page.evaluate(() => window.fixture.downloads), 0);
      await close(page).click();
      await page.locator('.rail-settings[data-update]').click();
      await panel.locator('h3[data-section=tools]:focus').waitFor();
      await action('portable').click();
      await panel.getByText(ar ? 'لم يُحفظ أي ملف.' : 'No file saved.').waitFor();
      await action('portable').click();
      await action('portable').waitFor({ state: 'detached' });
      await panel.getByText(ar ? 'تم التحقق من النسخة وحفظها' : 'Verified and saved').waitFor();
      await action('components').click();
      await panel.getByText(ar ? 'انتظر انتهاء التنزيلات' : 'Wait for active downloads').waitFor();
      await action('components').click();
      await panel.getByText(ar ? 'اكتمل فحص المكوّنات.' : 'Component checks finished.').waitFor();
      assert.equal(await page.locator('.rail-settings[data-update]').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.updates), 2);
    }, { width: 720, height: 480 });
    await run('Unpublished and offline checks never offer a download', async page => {
      await page.evaluate(() => {
        window.fixture.checks = 0;
        window.fetchly.checkUpdates = async () => {
          if (++window.fixture.checks > 1) throw Error('SYNTHETIC_IPC_EXCEPTION');
          return { ok: true, value: { installed: '0.1.0', portable: { state: 'empty' }, video: 'unknown' } };
        };
      });
      await open(page);
      const panel = drawer(page);
      const checkUpdates = panel.locator('[data-update-action=check]');
      await checkUpdates.click();
      await panel.getByText(ar ? 'لا يوجد إصدار مستقر منشور بعد.' : 'No stable release yet.').waitFor();
      await checkUpdates.click();
      await panel.getByText(ar ? 'تعذّر التحقق من أحدث إصدار' : 'Couldn’t verify the latest Fetchly release.').waitFor();
      assert.equal(await panel.locator('[data-update-action=portable]').count(), 0);
      assert.equal(await page.locator('.rail-settings[data-update]').count(), 0);
    });
    await run('Video support update survives closing and reopening Settings', async page => {
      await page.evaluate(() => {
        window.fixture.updates = 0;
        window.fetchly.checkUpdates = async () => ({
          ok: true, value: { installed: '0.1.0', portable: { state: 'current' }, video: 'available' },
        });
        let version = 'QA-old';
        window.fetchly.binaries = async () => [{ name: 'yt-dlp', installed: true, version }];
        window.fetchly.updateYtDlp = async () => {
          window.fixture.updates++;
          await new Promise(resolve => { window.fixture.finishUpdate = resolve; });
          return { ok: true, value: (version = 'QA-new') };
        };
      });
      await open(page);
      const panel = drawer(page);
      await panel.locator('[data-update-action=check]').click();
      await page.locator('.rail-settings[data-update]').waitFor({ state: 'attached' });
      await button(page, 'Update video support', 'تحديث دعم الفيديو').click();
      await close(page).click();
      await closed(page);
      await open(page);
      assert.ok(await button(page, 'Updating…', 'جارٍ التحديث…').isDisabled());
      assert.ok(await panel.locator('[data-update-action=components]').isDisabled());
      await page.evaluate(() => window.fixture.finishUpdate());
      await panel.getByText(ar ? 'دعم الفيديو جاهز.' : 'Video support is ready.').waitFor();
      assert.equal(await page.locator('.rail-settings[data-update]').count(), 0);
      await panel.locator('.update-details summary').click();
      await panel.locator('.tools').getByText('QA-new').waitFor();
      assert.equal(await page.evaluate(() => window.fixture.updates), 1);
    });

    await run('Partial maintenance and denied update calls show actionable results', async page => {
      await page.evaluate(() => {
        const denied = { ok: false, code: 'badRequest', error: 'SYNTHETIC_IPC_EXCEPTION' };
        window.fixture.checks = 0;
        window.fixture.maintenance = 0;
        window.fetchly.checkUpdates = async () => ++window.fixture.checks === 1 ? denied : ({
          ok: true, value: { installed: '0.1.0', portable: { state: 'available', version: '0.2.0' }, video: 'available' },
        });
        window.fetchly.downloadPortable = async () => denied;
        window.fetchly.updateComponents = async () => ++window.fixture.maintenance === 1 ? denied : { ok: true, value: 'failed' };
      });
      await open(page);
      const panel = drawer(page);
      const action = name => panel.locator('[data-update-action="' + name + '"]');
      await action('check').click();
      await panel.getByText(ar ? 'تعذّر التحقق من أحدث إصدار' : 'Couldn’t verify the latest Fetchly release.').waitFor();
      await action('check').click();
      await action('portable').click();
      await panel.getByText(ar ? 'نسختك لم تتغيّر.' : 'Your copy is unchanged.').waitFor();
      for (let i = 0; i < 2; i++) {
        await action('components').click();
        await panel.getByText(ar ? 'تعذّر تحديث بعض المكوّنات' : 'Some components couldn’t be updated').waitFor();
        await panel.getByText(ar ? 'تعذّر التحقق من دعم الفيديو.' : 'Couldn’t check video support.').waitFor();
        assert.ok(await action('portable').isEnabled());
        if (i === 0) await action('check').click();
      }
    });

    await run('Hide technical versions and offer a manual video support update', async page => {
      await page.evaluate(() => {
        window.fixture.updates = 0;
        window.fetchly.binaries = async () => ['yt-dlp', 'ffmpeg', 'aria2c'].map(name =>
          ({ name, installed: true, version: 'QA-PRIVATE-VERSION' }));
        window.fetchly.updateYtDlp = async () => {
          window.fixture.updates++;
          return { ok: true, value: 'QA-PRIVATE-VERSION' };
        };
      });
      await open(page);
      const panel = drawer(page);
      await panel.locator('.tools li').first().waitFor({ state: 'attached' });
      assert.doesNotMatch(await panel.innerText(), /yt-dlp|ffmpeg|aria2c|QA-PRIVATE-VERSION/);
      assert.equal(await page.evaluate(() => window.fixture.updates), 0);
      await button(page, 'Update video support', 'تحديث دعم الفيديو').click();
      await panel.getByText(ar ? 'دعم الفيديو جاهز.' : 'Video support is ready.').waitFor();
      assert.equal(await page.evaluate(() => window.fixture.updates), 1);
      assert.doesNotMatch(await panel.innerText(), /yt-dlp|ffmpeg|aria2c|QA-PRIVATE-VERSION/);
      await panel.locator('details summary').last().press('Enter');
      assert.equal(await panel.locator('.tools li:visible').count(), 3);
    });
    await run('One unreadable tool keeps healthy versions and recovers on a read-only refresh', async page => {
      await page.evaluate(() => {
        window.fixture.repaired = false;
        window.fixture.updates = 0;
        window.fetchly.binaries = async () => [
          { name: 'yt-dlp', installed: true, version: '2026.11.18' },
          { name: 'ffmpeg', installed: true, version: 'ffmpeg version 8.0' },
          { name: 'aria2c', installed: true, version: window.fixture.repaired ? 'aria2 version 1.37.0' : null },
        ];
        window.fetchly.updateYtDlp = async () => {
          window.fixture.updates++;
          return { ok: true, value: 'unknown' };
        };
      });
      await open(page);
      await drawer(page).locator('.update-details summary').click();
      const tools = drawer(page).locator('.tools li');
      const refresh = button(page, 'Refresh versions', 'تحديث قائمة الإصدارات');
      await refresh.waitFor();
      assert.deepEqual(await tools.locator('span').allTextContents(), [
        '2026.11.18', 'ffmpeg version 8.0', ar ? 'تعذّرت قراءة الإصدار. تحقّق من الأداة ثم حدّث القائمة.' :
          'Couldn’t read the version. Check the tool and refresh the list.',
      ]);
      assert.equal(await alert(page).count(), 0);
      await page.evaluate(() => { window.fixture.repaired = true; });
      await refresh.click();
      await tools.filter({ hasText: 'aria2 version 1.37.0' }).waitFor();
      assert.equal(await refresh.count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.updates), 0);
      await button(page, 'Update video support', 'تحديث دعم الفيديو').click();
      await alert(page).filter({ hasText: ar ? 'تعذّر التأكد من التحديث' : 'Couldn’t confirm the update' }).waitFor();
      assert.equal(await drawer(page).getByText(/unknown/u).count(), 0);
    });

    await run('Tools installed and absent versions, Update busy, failure and retry', async page => {
      await page.evaluate(() => {
        let version = 'QA-1';
        window.fixture.updates = 0;
        window.fetchly.binaries = async () => [
          { name: 'yt-dlp', installed: true, version },
          { name: 'ffmpeg', installed: false, version: null },
          { name: 'aria2c', installed: true, version: 'QA-aria' },
        ];
        window.fetchly.updateYtDlp = async () => {
          if (++window.fixture.updates === 1) {
            await new Promise(resolve => { window.fixture.release = resolve; });
            return { ok: false, code: 'toolsStarting', error: 'SYNTHETIC_IPC_EXCEPTION' };
          }
          version = 'QA-2';
          return { ok: true, value: version };
        };
      });
      await open(page);
      const panel = drawer(page);
      await panel.getByText(ar ? 'بعض مكوّنات التنزيل غير مثبّتة' : 'Some download components are missing').waitFor();
      await panel.locator('.update-details summary').click();
      const tools = panel.locator('.tools li');
      await tools.filter({ hasText: 'QA-1' }).waitFor();
      assert.deepEqual(await tools.locator('strong').allTextContents(), ['yt-dlp', 'ffmpeg', 'aria2c']);
      assert.deepEqual(await tools.locator('span').allTextContents(), ['QA-1', ar ? 'غير مثبّتة' : 'not installed', 'QA-aria']);
      const update = button(page, 'Update video support', 'تحديث دعم الفيديو');
      await update.click();
      assert.ok(await button(page, 'Updating…', 'جارٍ التحديث…').isDisabled());
      await page.evaluate(() => window.fixture.release());
      const error = panel.getByText(ar ? 'ما زال تشغيل أدوات التنزيل' : 'The download tools are still starting');
      await error.waitFor();
      assert.equal(await tools.filter({ hasText: 'QA-1' }).count(), 1);
      await update.click();
      await tools.filter({ hasText: 'QA-2' }).waitFor();
      await panel.getByText(ar ? 'دعم الفيديو جاهز.' : 'Video support is ready.').waitFor();
      assert.equal(await error.count(), 0);
      assert.ok(await update.isEnabled());
      assert.equal(await page.evaluate(() => window.fixture.updates), 2);
    });
  }
}
