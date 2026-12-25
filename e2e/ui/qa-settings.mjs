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
      await panel.locator('[data-target=appearance]:focus').waitFor();
      await page.keyboard.press('Enter');
      await panel.locator('[data-section=appearance]:focus').waitFor();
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
      const theme = drawer(page).locator('.theme-options');
      await theme.locator('[data-theme=dark]').click();
      await alert(page).filter({ hasText: ar ? 'تعذّرت معاينة المظهر' : 'Couldn’t preview this theme' }).waitFor();
      assert.equal(await drawer(page).locator('.appearance-preview').count(), 0);
      await theme.locator('[data-theme=system]').click();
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
      const quality = drawer(page).locator('select').nth(1);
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
      await drawer(page).locator('.connection-toggle').click();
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
      await panel.locator('.note').filter({ hasText: ar ? 'جاهز للاتصال' : 'Ready to connect' }).waitFor();
      assert.doesNotMatch(await panel.innerText(), /38917/);
      await panel.locator('.connection-toggle').click();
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

    const update = page => drawer(page).locator('[data-update-action]');
    const message = (page, en, arabic) => drawer(page).locator('.update-results').getByText(ar ? arabic : en).waitFor();
    await run('Jump to each section and keep the one update button in reach', async page => {
      await open(page);
      const panel = drawer(page);
      const button = update(page);
      assert.equal(await button.count(), 1);
      assert.equal(await button.innerText(), ar ? 'تحديث' : 'Update');
      for (const name of ['folders', 'speed', 'browser', 'downloads', 'media', 'schedule', 'appearance']) {
        await panel.locator('[data-target=' + name + ']').click();
        await panel.locator('[data-jump=' + name + ']:focus,[data-section=' + name + ']:focus').waitFor();
        assert.ok(await button.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight));
      }
      assert.equal(await panel.locator('details,summary').count(), 0);
      assert.ok(await panel.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth));
    }, { width: 720, height: 480 });

    await run('Update checks only on click and never displays private diagnostic data', async page => {
      await page.evaluate(() => {
        window.fixture.reads = 0;
        window.fetchly.binaries = async () => { throw Error('unexpected version read'); };
        window.fetchly.checkUpdates = async () => {
          window.fixture.reads++;
          return { ok: true, value: { portable: { state: 'empty' }, support: false, incomplete: false } };
        };
      });
      await open(page);
      assert.equal(await page.evaluate(() => window.fixture.reads), 0);
      await update(page).click();
      await message(page, 'No updates available', 'لا توجد تحديثات متاحة');
      assert.equal(await page.evaluate(() => window.fixture.reads), 1);
      assert.doesNotMatch(await drawer(page).innerText(), /GitHub|ffmpeg|yt-dlp|aria2|Technical details|تفاصيل تقنية/iu);
    });

    await run('An installed beta hears about a newer preview and gets one safe link', async page => {
      await page.evaluate(() => {
        window.fixture.saves = 0;
        window.fetchly.checkUpdates = async () => (
          { ok: true, value: { portable: { state: 'preview', version: '0.1.0-beta.9' }, support: false, incomplete: false } });
        window.fetchly.downloadPortable = async () => { window.fixture.saves++; return { ok: true, value: 'saved' }; };
      });
      await open(page);
      await update(page).click();
      await message(page, 'Preview 0.1.0-beta.9 is available', 'تتوفر نسخة تجريبية أحدث');
      const link = drawer(page).locator('.update-results a');
      assert.equal(await link.count(), 1);
      assert.equal(await link.getAttribute('href'), 'https://github.com/YoussefRashad/fetchly/releases');
      assert.equal(await link.getAttribute('target'), '_blank');
      const results = await drawer(page).locator('.update-results').innerText();
      assert.ok(results.includes('0.1.0-beta.9'));
      assert.doesNotMatch(results, /No updates available|لا توجد تحديثات/u);
      assert.ok(await drawer(page).evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.equal(await page.evaluate(() => window.fixture.saves), 0);
      await close(page).click();
      await page.locator('.rail-settings[data-update]').waitFor();
    }, { width: 720, height: 480 });

    await run('One click applies support, handles a cancelled folder and keeps the badge until saved', async page => {
      await page.evaluate(() => {
        const calls = window.fixture.actions = [];
        window.fetchly.checkUpdates = async () => {
          calls.push('check');
          return { ok: true, value: { portable: { state: 'available', version: 'QA-private' }, support: calls.length === 1, incomplete: false } };
        };
        window.fetchly.updateComponents = async () => { calls.push('support'); return { ok: true, value: 'updated' }; };
        window.fetchly.downloadPortable = async () => { calls.push('save'); return { ok: true, value: calls.length === 3 ? 'cancelled' : 'saved' }; };
      });
      await open(page);
      await update(page).click();
      await message(page, 'New copy not saved', 'لم تُحفظ النسخة الجديدة');
      await close(page).click();
      await page.locator('.rail-settings[data-update]').click();
      await drawer(page).locator('h3[data-section=tools]:focus').waitFor();
      await update(page).click();
      await message(page, 'New copy saved', 'تم حفظ النسخة الجديدة');
      assert.equal(await page.locator('.rail-settings[data-update]').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.fixture.actions), ['check', 'support', 'save', 'check', 'save']);
      assert.doesNotMatch(await drawer(page).innerText(), /QA-private/);
    });

    await run('Busy update survives closing and reopening, then shows partial results', async page => {
      await page.evaluate(() => {
        window.fixture.updates = 0;
        window.fetchly.checkUpdates = async () => ({ ok: true, value: { portable: { state: 'unknown' }, support: true, incomplete: true } });
        window.fetchly.updateComponents = async () => {
          window.fixture.updates++;
          return new Promise(resolve => { window.fixture.releaseUpdate = () => resolve({ ok: true, value: 'updated' }); });
        };
      });
      await open(page);
      await update(page).click();
      await close(page).click();
      await open(page);
      assert.ok(await update(page).isDisabled());
      await page.evaluate(() => window.fixture.installProgress('ffmpeg', 42));
      await drawer(page).getByText('42%').waitFor();
      assert.doesNotMatch(await drawer(page).innerText(), /ffmpeg/);
      await page.evaluate(() => window.fixture.releaseUpdate());
      await message(page, 'Some checks couldn’t finish', 'تعذّر إكمال بعض الفحوصات');
      assert.equal(await page.evaluate(() => window.fixture.updates), 1);
      assert.ok(await update(page).isEnabled());
    });

    await run('Check failure and active downloads leave Update usable', async page => {
      await page.evaluate(() => {
        let first = true;
        window.fetchly.checkUpdates = async () => {
          if (first) { first = false; throw Error('SYNTHETIC_IPC_EXCEPTION'); }
          return { ok: true, value: { portable: { state: 'current' }, support: true, incomplete: false } };
        };
        window.fetchly.updateComponents = async () => ({ ok: true, value: 'busy' });
      });
      await open(page);
      await update(page).click();
      await message(page, 'Couldn’t check everything', 'تعذّر إكمال الفحص');
      await update(page).click();
      await message(page, 'Wait for downloads', 'انتظر انتهاء التنزيلات');
      assert.ok(await update(page).isEnabled());
    });
  }
}
