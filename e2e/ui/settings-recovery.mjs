/* global window */
import assert from 'node:assert/strict';
import { snapshot } from './synthetic.mjs';

const drawer = page => page.locator('.dialog.drawer');
const primary = page => drawer(page).locator('.dialog-actions .primary');
const alert = page => drawer(page).getByRole('alert');
const open = async page => {
  await page.locator('.rail-settings').click();
  await drawer(page).waitFor();
};
async function expectNotice(page, ar) {
  await alert(page).waitFor({ timeout: 1200 });
  const text = await alert(page).innerText();
  assert.ok(text.length > 8);
  assert.equal(/[\u0600-\u06ff]/.test(text), ar);
  assert.doesNotMatch(text, /SYNTHETIC_IPC_EXCEPTION/);
}

export async function settingsRecovery(check) {
  const test = (name, run) => check({ name, language: 'en', snapshot: snapshot() }, run);
  await test('Unverified save survives closing the drawer', async page => {
    await open(page);
    const limit = drawer(page).locator('input[type=number]').first();
    await limit.fill('7');
    await page.evaluate(() => {
      const api = window.fetchly;
      const read = api.getSettings;
      const save = api.setSettings;
      window.fixture.writes = 0;
      api.setSettings = async next => {
        window.fixture.writes++;
        await save(next);
        api.getSettings = async () => {
          if (!window.fixture.online) throw Error('SYNTHETIC_IPC_EXCEPTION');
          return read();
        };
        throw Error('SYNTHETIC_IPC_EXCEPTION');
      };
    });
    await primary(page).click();
    await expectNotice(page, false);
    await page.keyboard.press('Escape');
    await open(page);
    await page.evaluate(() => { window.fixture.online = true; });
    await drawer(page).getByRole('button', { name: 'Check again' }).click();
    await drawer(page).getByRole('button', { name: 'Save', exact: true }).waitFor();
    assert.equal(await limit.inputValue(), '7');
    assert.equal(await page.evaluate(() => window.fixture.writes), 1);
  });

  await test('A lost Save and failed reread cannot rewind a later Dock edit', async page => {
    await open(page);
    await drawer(page).locator('input[type=number]').first().fill('7');
    await page.evaluate(() => {
      const api = window.fetchly;
      const read = api.getSettings;
      const save = api.setSettings;
      api.setSettings = async next => {
        api.setSettings = save;
        await save(next);
        api.getSettings = async () => {
          api.getSettings = read;
          throw Error('SYNTHETIC_IPC_EXCEPTION');
        };
        throw Error('SYNTHETIC_IPC_EXCEPTION');
      };
    });
    await primary(page).click();
    await expectNotice(page, false);
    await page.keyboard.press('Escape');
    await drawer(page).waitFor({ state: 'detached' });
    await page.locator('[data-control=dock]').click();
    await page.locator('.fd-toggle').press('Enter');
    await page.locator('.fd-cap').selectOption('2048');
    await page.locator('.fd-confirm').click();
    await page.waitForFunction(() => window.fixture.speeds.length === 1);
    await page.locator('.fd-open').click();
    await open(page);
    await drawer(page).getByRole('button', { name: 'Check again' }).click();
    await drawer(page).getByRole('button', { name: 'Save', exact: true }).click();
    await drawer(page).waitFor({ state: 'detached' });
    const now = await page.evaluate(() => window.fetchly.getSettings());
    assert.equal(now.speedLimitKbps, 2048);
    assert.equal(now.maxConcurrent, 7);
  });

  await test('Older browser poll cannot undo Unpair', async page => {
    await page.evaluate(() => {
      let count = 0;
      const entry = { id: 'qa', label: 'QA Browser', pairedAt: 1 };
      window.fetchly.pairings = async () => {
        const n = ++count;
        if (n === 2) await new Promise(resolve => { window.fixture.release = resolve; });
        return { pairings: n < 3 ? [entry] : [], codeOpen: false, unsaved: false };
      };
      window.fetchly.unpair = async () => ({ ok: true, value: null });
    });
    await open(page);
    await page.evaluate(() => new Promise(resolve => {
      const timer = window.setInterval(() => {
        if (window.fixture.release) {
          window.clearInterval(timer);
          resolve();
        }
      }, 25);
      window.setTimeout(() => { window.clearInterval(timer); resolve(); }, 2200);
    }));
    assert.ok(await page.evaluate(() => !!window.fixture.release));
    await drawer(page).getByRole('button', { name: 'Unpair' }).click();
    const label = drawer(page).getByText('QA Browser');
    await label.waitFor({ state: 'detached' });
    await page.evaluate(() => window.fixture.release());
    await page.waitForTimeout(100);
    assert.equal(await label.count(), 0);
  });

  await test('A failed browser poll hides the code and keeps the last good list', async page => {
    await page.evaluate(() => {
      let active = false;
      window.fetchly.pairings = async () => {
        if (window.fixture.offline) throw Error('SYNTHETIC_IPC_EXCEPTION');
        return { pairings: [{ id: 'qa', label: 'QA Browser', pairedAt: 1 }], codeOpen: active, unsaved: false };
      };
      window.fetchly.pairingStart = async () => {
        active = true;
        return { ok: true, value: { pairingString: 'QA-ONLY', lifetimeMs: 60000 } };
      };
    });
    await open(page);
    await drawer(page).getByRole('button', { name: 'Pair a browser' }).click();
    const code = drawer(page).getByText('QA-ONLY');
    await code.waitFor();
    await page.evaluate(() => { window.fixture.offline = true; });
    await alert(page).waitFor();
    assert.equal(await code.count(), 0);
    assert.equal(await drawer(page).getByText('QA Browser').count(), 1);
    assert.ok(await drawer(page).getByRole('button', { name: 'Unpair' }).isDisabled());
    await page.evaluate(() => { window.fixture.offline = false; });
    await alert(page).waitFor({ state: 'detached' });
    assert.equal(await code.count(), 0);
    assert.ok(await drawer(page).getByRole('button', { name: 'Cancel' }).isEnabled());
  });

  await test('A revised draft cannot be confirmed by an earlier save', async page => {
    await open(page);
    const limit = drawer(page).locator('input[type=number]').first();
    await limit.fill('6');
    await page.evaluate(() => {
      const api = window.fetchly;
      const save = api.setSettings;
      const read = api.getSettings;
      api.setSettings = async next => {
        await save(next);
        api.getSettings = async () => {
          api.getSettings = read;
          throw Error('SYNTHETIC_IPC_EXCEPTION');
        };
        throw Error('SYNTHETIC_IPC_EXCEPTION');
      };
    });
    await primary(page).click();
    await expectNotice(page, false);
    await limit.fill('4');
    await drawer(page).getByRole('button', { name: 'Check again' }).click();
    await drawer(page).getByRole('button', { name: 'Save', exact: true }).waitFor();
    assert.match(await alert(page).innerText(), /differ/);
    assert.equal(await limit.inputValue(), '4');
    assert.equal((await page.evaluate(() => window.fetchly.getSettings())).maxConcurrent, 6);
  });

  for (const language of ['en', 'ar']) {
    const ar = language === 'ar';
    const run = (name, task) => check({ language, name, snapshot: snapshot() }, task);
    const button = (page, name) => drawer(page).getByRole('button', { name, exact: true });
    const pair = page => button(page, ar ? 'ربط متصفح' : 'Pair a browser');
    await run('Keyboard Save restores focus after a delayed refusal and preserves the locked draft', async page => {
      await open(page);
      const limit = drawer(page).locator('input[type=number]').first();
      await limit.fill('6');
      await page.evaluate(() => {
        window.fixture.writes = 0;
        window.fetchly.setSettings = async () => {
          window.fixture.writes++;
          await new Promise(resolve => { window.fixture.refuseSave = resolve; });
          return { ok: false, code: 'chooseFolder', error: 'SYNTHETIC_IPC_EXCEPTION' };
        };
      });
      await primary(page).press('Enter');
      await drawer(page).locator('.dialog-actions .primary:disabled').waitFor();
      assert.equal(await drawer(page).locator('input:enabled, select:enabled, .limit-presets button:enabled').count(), 0);
      await page.keyboard.press('Escape');
      await page.evaluate(() => window.fixture.refuseSave());
      await expectNotice(page, ar);
      assert.ok(await primary(page).evaluate(el => el.matches(':focus')), 'Save should regain keyboard focus');
      assert.equal(await limit.inputValue(), '6');
      assert.equal(await page.evaluate(() => window.fixture.writes), 1);
      await page.keyboard.press('Escape');
      await drawer(page).waitFor({ state: 'detached' });
      await page.locator('.rail-settings:focus').waitFor();
    });
    await run('A hand-off restores the focused drawer field before a language Save restores the rail', async page => {
      await open(page);
      const limit = drawer(page).locator('input[type=number]').first();
      await limit.focus();
      await page.evaluate(() => window.fixture.offer({
        url: 'https://example.invalid/focus', handoffId: 'qa-focus',
        probe: { kind: 'file', fileName: 'example.zip', size: 1024, resumable: true },
      }));
      const sheet = page.locator('.dialog.sheet');
      await sheet.locator('h2:focus').waitFor();
      assert.ok(await limit.evaluate(el => !!el.closest('[inert]')));
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      await drawer(page).locator('input[type=number]:focus').waitFor();
      assert.ok(await limit.evaluate(el => el.matches(':focus')));
      const next = ar ? 'en' : 'ar';
      await drawer(page).locator('select').first().selectOption(next);
      await primary(page).press('Enter');
      await drawer(page).waitFor({ state: 'detached' });
      await page.locator('html[lang="' + next + '"] .rail-settings:focus').waitFor();
    });
    for (const accepted of [false, true]) {
      await run('Save loses reply, write applied ' + accepted, async page => {
        await open(page);
        const limit = drawer(page).locator('input[type=number]').first();
        await limit.fill('6');
        await page.evaluate(accepted => {
          const api = window.fetchly;
          const save = api.setSettings;
          const read = api.getSettings;
          window.fixture.writes = 0;
          window.fixture.checks = 0;
          api.getSettings = () => { window.fixture.checks++; return read(); };
          api.setSettings = async next => {
            if (++window.fixture.writes > 1) return save(next);
            if (accepted) await save(next);
            throw Error('SYNTHETIC_IPC_EXCEPTION');
          };
        }, accepted);
        await primary(page).click();
        await expectNotice(page, ar);
        assert.deepEqual(await page.evaluate(() => [window.fixture.writes, window.fixture.checks]), [1, 1]);
        assert.equal(await limit.inputValue(), '6');
        if (accepted) {
          await page.keyboard.press('Escape');
          await open(page);
          assert.equal(await limit.inputValue(), '6');
          assert.equal(await page.evaluate(() => window.fixture.writes), 1);
        } else {
          await primary(page).click();
          await drawer(page).waitFor({ state: 'detached' });
          assert.equal(await page.evaluate(() => window.fixture.writes), 2);
        }
      });
    }

    await run('Save and read both reject, check again without replaying Save', async page => {
      await open(page);
      await drawer(page).locator('input[type=number]').first().fill('5');
      await page.evaluate(() => {
        const api = window.fetchly;
        const read = api.getSettings;
        window.fixture.writes = 0;
        api.setSettings = async () => { window.fixture.writes++; throw Error('SYNTHETIC_IPC_EXCEPTION'); };
        api.getSettings = async () => {
          api.getSettings = read;
          throw Error('SYNTHETIC_IPC_EXCEPTION');
        };
      });
      await primary(page).press('Enter');
      await expectNotice(page, ar);
      assert.ok(await primary(page).evaluate(el => el.matches(':focus')));
      await button(page, ar ? 'تحقق مرة أخرى' : 'Check again').click();
      await button(page, ar ? 'حفظ' : 'Save').waitFor();
      assert.equal(await page.evaluate(() => window.fixture.writes), 1);
      assert.equal(await drawer(page).locator('input[type=number]').first().inputValue(), '5');
    });

    await run('Tool update lost reply restores control and refreshes versions', async page => {
      await page.evaluate(() => {
        window.fixture.updates = 0;
        window.fetchly.binaries = async () => [{ name: 'yt-dlp', installed: true, version: 'QA-' + window.fixture.updates }];
        window.fetchly.updateYtDlp = async () => {
          if (++window.fixture.updates === 1) throw Error('SYNTHETIC_IPC_EXCEPTION');
          return { ok: true, value: 'QA-2' };
        };
      });
      await open(page);
      const update = button(page, ar ? 'تحديث دعم الفيديو' : 'Update video support');
      await update.click();
      await expectNotice(page, ar);
      await drawer(page).locator('.update-details summary').click();
      await drawer(page).locator('.tools').getByText('QA-1').waitFor();
      assert.ok(await update.isEnabled());
      await update.click();
      await drawer(page).locator('.tools').getByText('QA-2').waitFor();
      assert.equal(await alert(page).count(), 0);
    });

    for (const method of ['status', 'pairings', 'binaries']) {
      await run('Recover Settings read ' + method, async page => {
        await page.evaluate(method => {
          const api = window.fetchly;
          const read = api[method];
          api[method] = async () => {
            if (!window.fixture.online) throw Error('SYNTHETIC_IPC_EXCEPTION');
            return method === 'binaries' ? [{ name: 'yt-dlp', installed: true, version: 'QA-online' }] : read();
          };
        }, method);
        await open(page);
        await expectNotice(page, ar);
        if (method !== 'binaries') assert.ok(await pair(page).isDisabled());
        await page.evaluate(() => { window.fixture.online = true; });
        if (method === 'binaries') {
          await button(page, ar ? 'تحديث قائمة الإصدارات' : 'Refresh versions').click();
          await drawer(page).locator('.update-details summary').click();
          await drawer(page).getByText('QA-online').waitFor();
        }
        await alert(page).waitFor({ state: 'detached' });
        assert.ok(await pair(page).isEnabled());
      });
    }

    for (const method of ['pairingStart', 'pairingCancel', 'unpair']) {
      await run('Lost pairing action ' + method + ' reconciles once', async page => {
        await page.evaluate(method => {
          const api = window.fetchly;
          const ui = window.fixture;
          ui.actions = 0;
          ui.polls = 0;
          let paired = true, codeOpen = false;
          api.pairings = async () => {
            ui.polls++;
            return { codeOpen, unsaved: false, pairings: paired ? [{ id: 'qa', label: 'QA Browser', pairedAt: 1 }] : [] };
          };
          api.pairingStart = async () => {
            codeOpen = true;
            return { ok: true, value: { pairingString: 'QA-ONLY', lifetimeMs: 60000 } };
          };
          api[method] = async () => {
            ui.actions++;
            if (method === 'unpair') paired = false;
            if (method === 'pairingStart') codeOpen = true;
            throw Error('SYNTHETIC_IPC_EXCEPTION');
          };
        }, method);
        await open(page);
        if (method === 'unpair') await button(page, ar ? 'إلغاء الربط' : 'Unpair').click();
        else {
          await pair(page).click();
          if (method === 'pairingCancel') await button(page, ar ? 'إلغاء' : 'Cancel').click();
        }
        await expectNotice(page, ar);
        assert.equal(await drawer(page).getByText('QA-ONLY').count(), 0);
        assert.equal(await page.evaluate(() => window.fixture.actions), 1);
        assert.ok(await page.evaluate(() => window.fixture.polls >= 2));
        if (method === 'unpair') await drawer(page).getByText('QA Browser').waitFor({ state: 'detached' });
        else assert.ok(await button(page, ar ? 'إلغاء' : 'Cancel').isEnabled());
      });
    }
  }
}
