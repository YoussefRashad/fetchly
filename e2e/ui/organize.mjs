/* global window, structuredClone */
import assert from 'node:assert/strict';
import { job, snapshot } from './synthetic.mjs';

const first = { enabled: true, kind: 'host', value: 'files.example.com', dir: 'D:\\أرشيف الصور' };
const second = { enabled: true, kind: 'extension', value: 'zip', dir: 'D:\\Packages' };
const scheduled = {
  folderRules: [first, second], speedLimitKbps: 5120,
  speedWindow: { startMinute: 540, endMinute: 1020, capKbps: 2048 },
  startWindow: { startMinute: 1320, endMinute: 360 },
};
const active = { active: true, effectiveKbps: 2048, startsAllowed: false };
const saved = page => page.evaluate(() => window.fetchly.getSettings());
const focused = field => field.evaluate(el => el.matches(':focus'));
const fits = field => field.evaluate(el => el.scrollWidth <= el.clientWidth + 1);
const save = page => page.locator('.drawer .dialog-actions .primary').press('Enter');
async function commit(page) {
  await save(page);
  await page.locator('.dialog.drawer').waitFor({ state: 'detached' });
}
async function open(page) {
  await page.locator('.rail-settings').press('Enter');
  await page.locator('.dialog.drawer h2:focus').waitFor();
}
async function invalid(page, field) {
  await save(page);
  assert.ok(await focused(field));
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
}

export async function organize(check) {
  for (const language of ['en', 'ar']) {
    const run = (name, task, options = {}) => check({
      name: 'Organize / ' + name, language, snapshot: snapshot(), ...options,
    }, task);

    await run('literal default and rule paths, marker guidance, correction and save', async page => {
      const literal = { ...first, dir: 'D:\\100%\\$أرشيف' };
      await page.evaluate(paths => { window.fetchly.pickFolder = async () => paths.shift(); }, ['D:\\${name}', literal.dir]);
      await open(page);
      const field = page.locator('.drawer input[type=text]').first();
      const initial = await field.inputValue();
      await field.fill('D:\\cost${5}');
      await invalid(page, field);
      const warn = page.locator('.drawer .folder-warning');
      assert.match(await warn.innerText(), language === 'ar' ? /اختر/ : /Choose/);
      assert.equal(await field.getAttribute('aria-describedby'), await warn.getAttribute('id'));
      assert.equal((await saved(page)).downloadDir, initial);
      await field.fill('D:\\cost$5\\%TEMP%');
      assert.equal(await warn.count(), 0);
      await page.locator('.sf-add').press('Enter');
      await page.locator('.sf-value').fill(first.value);
      const browse = page.locator('.sf-browse');
      await browse.press('Enter');
      await invalid(page, browse);
      assert.ok((await warn.innerText()).includes('${'));
      await page.locator('.sf-rule input[type=checkbox]').press('Space');
      await invalid(page, browse);
      await page.locator('.sf-rule input[type=checkbox]').press('Space');
      await browse.press('Enter');
      assert.equal(await warn.count(), 0);
      await commit(page);
      assert.equal((await saved(page)).downloadDir, 'D:\\cost$5\\%TEMP%');
      assert.deepEqual((await saved(page)).folderRules, [literal]);
    }, { width: 720, height: 480 });

    await run('existing literal folders never prevent an unrelated save', async page => {
      await open(page);
      const field = page.locator('.drawer input[type=text]').first();
      assert.equal(await field.inputValue(), 'D:\\100%');
      assert.equal(await page.locator('.drawer .folder-warning').count(), 0);
      assert.equal(await field.getAttribute('aria-invalid'), 'false');
      await page.locator('.drawer input[type=checkbox]').first().press('Space');
      await commit(page);
      const result = await saved(page);
      assert.equal(result.downloadDir, 'D:\\100%');
      assert.equal(result.askEveryTime, true);
      assert.equal(result.folderRules[0].dir, 'D:\\Old$');
    }, { preferences: { downloadDir: 'D:\\100%', askEveryTime: false, folderRules: [{ ...first, dir: 'D:\\Old$' }] } });

    const legacy = { ...first, dir: 'D:\\Old$' };
    await run('a new unsafe rule gets focus while a literal rule can move', async page => {
      await page.evaluate(() => { window.fetchly.pickFolder = async () => 'D:\\Old${'; });
      await open(page);
      const rules = page.locator('.sf-rule');
      await rules.first().locator('[data-rule=down]').press('Enter');
      await page.locator('.sf-add').press('Enter');
      const duplicate = rules.nth(2);
      await duplicate.locator('.sf-value').fill(legacy.value.toUpperCase());
      const browse = duplicate.locator('.sf-browse');
      await browse.press('Enter');
      await duplicate.locator('.sf-destination bdi').waitFor();
      await invalid(page, browse);
      assert.equal(await rules.nth(1).locator('.sf-browse').getAttribute('aria-invalid'), 'false');
      assert.deepEqual((await saved(page)).folderRules, [legacy, second]);
      await duplicate.locator('[data-rule=remove]').press('Enter');
      await commit(page);
      assert.deepEqual((await saved(page)).folderRules, [second, legacy]);
    }, { preferences: { folderRules: [legacy, second] } });

    await run('YouTube channel validation, first match priority and saved destination', async page => {
      const channelId = 'UCaBCdEFgh1ijklmNOP-5_67';
      const channel = { enabled: true, kind: 'channel', value: 'https://www.youtube.com/channel/' + channelId, dir: 'D:\\100%\\$Shows' };
      await page.evaluate(dir => { window.fetchly.pickFolder = async () => dir; }, channel.dir);
      await open(page);
      await page.locator('.sf-add').press('Enter');
      const rules = page.locator('.sf-rule');
      const row = rules.nth(1);
      await row.locator('select').selectOption('channel');
      const input = row.locator('.sf-value');
      assert.equal(await input.getAttribute('aria-label'), language === 'ar' ? 'قناة YouTube' : 'YouTube channel');
      await input.fill('@creator');
      await invalid(page, input);
      const warning = row.getByRole('alert');
      assert.match(await warning.innerText(), /UC/);
      assert.equal(await input.getAttribute('aria-describedby'), await warning.getAttribute('id'));
      await input.fill(channel.value);
      await invalid(page, row.locator('.sf-browse'));
      await row.locator('.sf-browse').press('Enter');
      await row.locator('.sf-destination bdi').waitFor();
      await row.locator('[data-rule=up]').press('Enter');
      assert.equal(await rules.first().locator('.sf-value').inputValue(), channel.value);
      assert.ok(await fits(page.locator('.smart-folders')));
      await commit(page);
      assert.deepEqual((await saved(page)).folderRules, [channel, { ...first, value: 'www.youtube.com' }]);
      await open(page);
      assert.equal(await rules.first().locator('select').inputValue(), 'channel');
      assert.equal(await rules.first().locator('.sf-destination bdi').innerText(), channel.dir);
      await page.keyboard.press('Escape');
    }, { width: 720, height: 480, preferences: { folderRules: [{ ...first, value: 'www.youtube.com' }] } });

    await run('keyboard rule edits, Browse cancellation, priority, disabling and removal', async page => {
      await page.evaluate(paths => {
        window.fetchly.pickFolder = async () => paths.shift();
      }, [first.dir, null, second.dir]);
      await open(page);
      const add = page.locator('.sf-add');
      const rules = page.locator('.sf-rule');
      const one = rules.first();
      const two = rules.nth(1);
      const value = one.locator('.sf-value');
      await add.press('Enter');
      assert.ok(await focused(value));
      await value.fill('*.example.com');
      await invalid(page, value);
      await value.fill(first.value);
      await invalid(page, one.locator('.sf-browse'));
      await one.locator('.sf-browse').press('Enter');
      await one.locator('.sf-destination bdi').waitFor();
      await one.locator('.sf-browse').press('Enter');
      assert.equal(await one.locator('.sf-destination bdi').innerText(), first.dir);
      assert.equal(await one.locator('.sf-destination bdi').getAttribute('dir'), 'ltr');
      await add.press('Space');
      await two.locator('select').selectOption('extension');
      await two.locator('.sf-value').fill(second.value);
      await two.locator('.sf-browse').press('Enter');
      await two.locator('.sf-destination bdi').waitFor();
      await two.locator('[data-rule=up]').press('Enter');
      assert.equal(await value.inputValue(), second.value);
      assert.ok(await focused(value));
      assert.ok(await one.locator('[data-rule=up]').isDisabled());
      await two.getByRole('checkbox').press('Space');
      assert.deepEqual((await saved(page)).folderRules, []);
      assert.ok(await fits(page.locator('.smart-folders')));
      await commit(page);
      assert.deepEqual((await saved(page)).folderRules, [second, { ...first, enabled: false }]);
      await open(page);
      await one.locator('[data-rule=down]').press('Space');
      assert.equal(await value.inputValue(), first.value);
      await one.locator('[data-rule=remove]').press('Enter');
      await one.locator('[data-rule=remove]').press('Enter');
      assert.ok(await focused(add));
      await commit(page);
      assert.deepEqual((await saved(page)).folderRules, []);
    }, { width: 720, height: 480 });

    await run('overnight and equal times, invalid limits, lower base, startup conflict and release', async page => {
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
      await open(page);
      const speed = page.locator('[data-window=speed]');
      const start = page.locator('[data-window=start]');
      const times = speed.locator('input[type=time]');
      const limit = speed.locator('input[type=number]');
      const resume = page.locator('[data-auto-resume]');
      assert.ok(await start.getByRole('switch').isDisabled());
      await resume.press('Space');
      await start.getByRole('switch').press('Space');
      assert.ok(await resume.isDisabled());
      await speed.getByRole('switch').press('Space');
      await times.first().fill('21:15');
      await times.last().fill('21:15');
      await invalid(page, times.last());
      await times.last().fill('04:45');
      for (const bad of ['0', '1.5', '']) {
        await limit.fill(bad);
        await invalid(page, limit);
      }
      await limit.fill('2048');
      assert.equal((await saved(page)).speedWindow, null);
      assert.equal(await speed.locator('.schedule-track span').count(), 2);
      assert.equal(await speed.locator('.schedule-caption bdi').innerText(), '21:15–04:45');
      assert.deepEqual(await speed.locator('.schedule-caps bdi').allTextContents(), ['512 KB/s', '512 KB/s']);
      assert.ok(await fits(page.locator('.download-schedule')));
      await commit(page);
      const result = await saved(page);
      assert.equal(result.autoResumeOnStart, false);
      assert.deepEqual(result.startWindow, scheduled.startWindow);
      assert.deepEqual(result.speedWindow, { startMinute: 1275, endMinute: 285, capKbps: 2048 });
      await open(page);
      assert.equal(await times.first().inputValue(), '21:15');
      await start.getByRole('switch').press('Space');
      await start.locator('.schedule-release').waitFor();
      await speed.getByRole('switch').press('Space');
      await commit(page);
      const cleared = await saved(page);
      assert.equal(cleared.startWindow, null);
      assert.equal(cleared.speedWindow, null);
      assert.equal(cleared.speedLimitKbps, 512);
    }, { preferences: { autoResumeOnStart: true, speedLimitKbps: 512 }, width: 720, height: 480 });

    await run('status updates preserve edits and a lost reply verifies deep copies once', async page => {
      await open(page);
      const limit = page.locator('[data-window=speed] input[type=number]');
      await limit.fill('777');
      await page.evaluate(() => window.fixture.publishStatus({
        active: true, effectiveKbps: 2048, startsAllowed: false, startMinute: 0,
      }));
      await page.locator('.schedule-live').filter({ hasText: '00:00' }).waitFor();
      assert.equal(await page.locator('[data-window=start] input[type=time]').first().inputValue(), '22:00');
      await page.evaluate(() => {
        window.fixture.publishStatus({ active: false, effectiveKbps: 5120, startsAllowed: true });
        const api = window.fetchly;
        const save = api.setSettings;
        const read = api.getSettings;
        window.fixture.writes = 0;
        api.setSettings = async next => {
          window.fixture.writes++;
          await save(next);
          throw Error('SYNTHETIC_IPC_EXCEPTION');
        };
        api.getSettings = async () => structuredClone(await read());
      });
      await page.locator('.schedule-live').filter({ hasText: '5 MB/s' }).waitFor();
      assert.equal(await limit.inputValue(), '777');
      await save(page);
      await page.locator('.drawer [role=alert]').filter({
        hasText: language === 'ar' ? 'تطابق هذه القيم' : 'match these values',
      }).waitFor();
      assert.equal(await page.evaluate(() => window.fixture.writes), 1);
      assert.deepEqual((await saved(page)).folderRules, scheduled.folderRules);
      assert.equal((await saved(page)).speedWindow.capKbps, 777);
    }, { preferences: scheduled, schedule: active });

    await run('a lost save and read still show the live start time with no previous schedule', async page => {
      await open(page);
      await page.locator('[data-window=start]').getByRole('switch').press('Space');
      await page.locator('[data-window=start] input[type=time]').first().fill('23:15');
      await page.evaluate(() => {
        const api = window.fetchly;
        const save = api.setSettings;
        api.setSettings = async next => {
          await save(next);
          api.getSettings = async () => { throw Error('SYNTHETIC_IPC_EXCEPTION'); };
          window.fixture.publishStatus({
            active: false, effectiveKbps: 0, startsAllowed: false, startMinute: next.startWindow.startMinute,
          });
          throw Error('SYNTHETIC_IPC_EXCEPTION');
        };
      });
      await save(page);
      await page.locator('.drawer [role=alert]').waitFor();
      await page.locator('.schedule-live').filter({ hasText: '23:15' }).waitFor();
    });

    await run('a stored startup conflict is repairable and cancelling discards rule edits', async page => {
      await open(page);
      const starts = page.locator('[data-window=start]').getByRole('switch');
      const resume = page.locator('[data-auto-resume]');
      await invalid(page, starts);
      assert.ok(await resume.isEnabled());
      await resume.press('Space');
      const add = page.locator('.sf-add');
      assert.ok(await add.isDisabled());
      await page.locator('.sf-rule').last().locator('[data-rule=remove]').press('Enter');
      assert.ok(await add.isEnabled());
      await page.keyboard.press('Escape');
      await page.locator('.dialog.drawer').waitFor({ state: 'detached' });
      const stored = await saved(page);
      assert.equal(stored.autoResumeOnStart, true);
      assert.equal(stored.folderRules.length, 32);
      await open(page);
      await resume.press('Space');
      await commit(page);
      assert.deepEqual(await saved(page), { ...stored, autoResumeOnStart: false });
    }, { preferences: {
      startWindow: scheduled.startWindow, autoResumeOnStart: true,
      folderRules: Array.from({ length: 32 }, (_, i) => ({ ...second, value: 'zip' + i })),
    } });

    await run('Dock shows the effective cap separately and preserves rules and both windows', async page => {
      await page.locator('[data-control=dock]').click();
      await page.locator('.fd-shell[data-expanded=false]').waitFor();
      await page.setViewportSize({ width: 320, height: 94 });
      await page.locator('.fd-toggle').press('Enter');
      await page.locator('.fd-shell[data-expanded=true]').waitFor();
      await page.setViewportSize({ width: 424, height: 416 });
      const live = page.locator('.fd-schedule');
      assert.match(await live.innerText(), /2 MB\/s/);
      assert.match(await live.innerText(), /22:00/);
      await page.evaluate(() => window.fixture.publishStatus({
        active: true, effectiveKbps: 2048, startsAllowed: false, startMinute: 75,
      }));
      await live.filter({ hasText: '01:15' }).waitFor();
      assert.doesNotMatch(await live.innerText(), /22:00/);
      assert.ok(await fits(live));
      const picker = page.locator('.fd-cap');
      assert.equal(await picker.inputValue(), '5120');
      await picker.selectOption('10240');
      await page.locator('.fd-confirm').click();
      await page.waitForFunction(() => window.fixture.speeds.length === 1);
      const result = await saved(page);
      assert.equal(result.speedLimitKbps, 10240);
      assert.deepEqual(result.speedWindow, scheduled.speedWindow);
      assert.deepEqual(result.startWindow, scheduled.startWindow);
      assert.deepEqual(result.folderRules, scheduled.folderRules);
      assert.match(await live.innerText(), /2 MB\/s/);
    }, { preferences: scheduled, schedule: active, snapshot: snapshot([job('clip', 'downloading')]) });
  }
}
