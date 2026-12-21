/* global window, ClipboardEvent, DataTransfer */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { job, snapshot } from './synthetic.mjs';

const url = 'https://example.invalid/one';
const other = 'https://example.invalid/two';
const file = { kind: 'file', fileName: 'مثال 12.zip', size: 1536, resumable: true };
const media = { kind: 'media', title: 'Example', thumbnail: null, heights: [] };
const entries = [null, 'private', 'removed', 'unavailable', null].map((reason, i) => ({
  title: 'Item ' + (i + 1), url: reason ? '' : url + i, index: i + 1, reason, unavailable: !!reason,
}));
const playlist = { kind: 'playlist', title: 'List', entries };
const qualities = [
  ['best', { kind: 'best' }],
  ...[2160, 1440, 1080, 720, 480, 360].map(height => ['max:' + height, { kind: 'max', height }]),
  ...['m4a', 'mp3'].map(format => ['audio:' + format, { kind: 'audio', format }]),
];
const input = page => page.locator('.urlbar input');
const action = (scope, name) => scope.getByRole('button', { name, exact: true });
const sheet = page => page.locator('.dialog.sheet');
const download = page => sheet(page).locator('.dialog-actions .primary');
const adds = page => page.evaluate(() => window.fixture.adds);
const pasteButton = (page, name) => page.locator('[data-paste="' + name + '"]');
const review = page => page.locator('.paste-review');
const detached = node => node.waitFor({ state: 'detached' });

async function settle(page, probe) {
  await page.waitForFunction(() => window.fixture.pending.length === 1);
  await page.evaluate(value => window.fixture.settle('ok', value), probe);
  await sheet(page).waitFor();
  return sheet(page);
}

async function open(page, probe) {
  await input(page).fill('  ' + url + '  ');
  await page.locator('.urlbar button[type=submit]').click();
  return settle(page, probe);
}

async function submit(page) {
  await download(page).click();
  await detached(sheet(page));
  const requests = await adds(page);
  assert.equal(requests.length, 1);
  return requests[0];
}

async function paste(page, text) {
  await input(page).focus();
  return input(page).evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    return node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

async function untouched(page) {
  assert.deepEqual(await page.evaluate(() => [window.fixture.probes, window.fixture.adds]), [[], []]);
}

export async function qaAdd(check) {
  for (const language of ['en', 'ar']) {
    const ar = language === 'ar';
    const run = (name, task, jobs = []) => check({ name, language, snapshot: snapshot(jobs), width: 720, height: 480 }, task);
    const close = page => action(sheet(page), ar ? 'إغلاق' : 'Close');
    const all = page => action(sheet(page), ar ? 'تحديد الكل' : 'Select all');
    const none = page => action(sheet(page), ar ? 'إلغاء التحديد' : 'Select none');
    const later = page => action(review(page), ar ? 'المراجعة لاحقًا' : 'Review later');
    const keep = page => action(review(page), ar ? 'الاحتفاظ بالمراجعة' : 'Keep review');
    const limit = ar ? 'الحد الأقصى 50 سطرًا غير فارغ و64 KiB.' : 'Use up to 50 nonempty lines and 64 KiB.';

    await check({ name: 'Folder suggestion · late reply, override, reset and confirm', language,
      snapshot: snapshot(), preferences: { askEveryTime: false }, width: 720, height: 480 }, async page => {
      await page.evaluate(() => {
        window.fetchly.previewFolder = () => new Promise(resolve => {
          window.fixture.suggest = () => resolve({ ok: true, value: {
            askEveryTime: true, dir: 'D:\\$Archives\\100%', ruleIndex: 0, matched: { kind: 'extension', value: 'zip' }, child: null,
          } });
        });
      });
      const dialog = await open(page, file);
      const field = dialog.locator('#add-dir');
      await field.fill('D:\\Manual');
      assert.ok(await download(page).isDisabled());
      await page.evaluate(() => window.fixture.suggest());
      await dialog.locator('.dest-actions button:not(.confirm-folder)').click();
      assert.equal(await field.inputValue(), 'D:\\$Archives\\100%');
      await dialog.locator('.dest-caption').getByText('zip').waitFor();
      assert.ok(await download(page).isDisabled());
      const confirm = dialog.locator('.confirm-folder');
      await confirm.press('Space');
      assert.ok(await download(page).isEnabled());
      await field.fill('D:\\Another');
      assert.ok(await download(page).isDisabled());
      await confirm.click();
      const request = await submit(page);
      assert.deepEqual(request.folderChoice, { mode: 'manual', confirmed: true });
      assert.equal(request.dir, 'D:\\Another');
    });

    await run('YouTube channel suggestion, copy, clipboard failure and manual override', async page => {
      const channelId = 'UCaBCdEFgh1ijklmNOP-5_67';
      const dir = 'D:\\100%\\$Shows';
      await page.evaluate(dir => {
        Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: {
          writeText: async text => {
            if (window.fixture.copied) throw new Error('PRIVATE_CLIPBOARD_FAILURE');
            window.fixture.copied = text;
          },
        } });
        window.fetchly.previewFolder = async ({ probe }) => ({ ok: true, value: {
          dir, ruleIndex: 0, matched: { kind: 'channel', value: probe.channelId }, child: null, askEveryTime: false,
        } });
      }, dir);
      await input(page).fill('https://www.youtube.com/watch?v=abcdefghijk');
      await page.locator('.urlbar button[type=submit]').click();
      const dialog = await settle(page, { ...media, channelId });
      const field = dialog.locator('#add-dir');
      const caption = dialog.locator('.dest-caption');
      await caption.getByText(channelId).waitFor();
      assert.match(await caption.innerText(), ar ? /قناة YouTube/ : /YouTube channel/);
      assert.equal(await field.inputValue(), dir);
      const copy = dialog.locator('.channel-copy');
      await copy.click();
      await dialog.getByText(ar ? 'تم نسخ معرّف القناة' : 'Channel ID copied', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.fixture.copied), channelId);
      await copy.click();
      await dialog.getByText(ar ? /انسخه يدويًا/ : /copy it manually/).waitFor();
      const fallback = dialog.locator('.channel-value');
      assert.equal(await fallback.innerText(), channelId);
      assert.equal(await fallback.getAttribute('dir'), 'ltr');
      assert.doesNotMatch(await dialog.innerText(), /PRIVATE_CLIPBOARD_FAILURE/);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await field.fill('D:\\Override$');
      assert.equal(await caption.locator('bdi').count(), 0);
      await action(dialog, ar ? 'استخدم الاقتراح' : 'Use suggestion').click();
      assert.equal(await field.inputValue(), dir);
      await field.fill('D:\\Override$');
      const request = await submit(page);
      assert.equal(request.dir, 'D:\\Override$');
      assert.equal(request.folderChoice.mode, 'manual');
    });

    await run('Copy channel ID requires a YouTube source and a valid ID', async page => {
      const channelId = 'UCaBCdEFgh1ijklmNOP-5_67';
      const external = await open(page, { ...media, channelId });
      assert.equal(await external.locator('.channel-copy').count(), 0);
      await close(page).click();
      await detached(external);
      for (const id of ['UCshort', channelId]) {
        await input(page).fill('https://www.youtube.com/playlist?list=PL0123456789abcdefghij0123456789ab');
        await page.locator('.urlbar button[type=submit]').click();
        const list = await settle(page, { ...playlist, channelId: id });
        assert.equal(await list.locator('.channel-copy').count(), id === channelId ? 1 : 0);
        await close(page).click();
        await detached(list);
      }
      assert.deepEqual(await adds(page), []);
    });

    await check({ name: 'Queued jobs and Add show the start window until the clock opens',
      language, snapshot: snapshot([job('Schedule', 'queued'), job('Manual', 'paused')]),
      preferences: { startWindow: { startMinute: 1320, endMinute: 360 } },
      schedule: { active: false, startsAllowed: false, effectiveKbps: 0 } }, async page => {
      await page.locator('.state-queued .job-status').filter({ hasText: '22:00' }).waitFor();
      assert.doesNotMatch(await page.locator('.state-paused .job-status').innerText(), /22:00/);
      const dialog = await open(page, playlist);
      await dialog.locator('.dest-child').filter({ hasText: playlist.title }).waitFor();
      await dialog.locator('.note').filter({ hasText: '22:00' }).waitFor();
      await page.evaluate(() => window.fixture.publishStatus({ active: false, startsAllowed: false, startMinute: 1380, effectiveKbps: 0 }));
      await dialog.locator('.note').filter({ hasText: '23:00' }).waitFor();
      await page.evaluate(() => window.fixture.publishStatus({ active: false, startsAllowed: true, effectiveKbps: 0 }));
      await dialog.locator('.note').filter({ hasText: '23:00' }).waitFor({ state: 'hidden' });
      assert.doesNotMatch(await page.locator('.state-queued .job-status').innerText(), /22:00/);
      await close(page).click();
    });

    await run('Preview waits for browser acknowledgement and discards an older reply', async page => {
      await page.evaluate(() => {
        window.fixture.readOffers = [];
        window.fixture.enterOld = () => { window.document.body.dataset.oldPreview = 'ready'; };
        window.fetchly.handoffShown = id => id === 'old' ?
          new Promise(resolve => { window.fixture.ack = () => resolve(true); }) : Promise.resolve(true);
        window.fetchly.previewFolder = ({ handoffId }) => {
          window.fixture.readOffers.push(handoffId);
          const answer = { ok: true, value: { dir: 'D:\\' + handoffId, ruleIndex: null, matched: null, child: null } };
          if (handoffId === 'old') return new Promise(resolve => { window.fixture.releaseOld = () => resolve(answer); window.fixture.enterOld(); });
          return Promise.resolve(answer);
        };
      });
      const offer = id => page.evaluate(entry => window.fixture.offer(entry), { url, probe: file, handoffId: id });
      await offer('old');
      await sheet(page).waitFor();
      assert.deepEqual(await page.evaluate(() => window.fixture.readOffers), []);
      await page.evaluate(() => window.fixture.ack());
      await page.locator('body[data-old-preview=ready]').waitFor();
      await offer('new');
      await sheet(page).locator('.dialog-actions .primary:enabled').waitFor();
      assert.deepEqual(await page.evaluate(() => window.fixture.readOffers), ['old', 'new']);
      await page.evaluate(() => window.fixture.releaseOld());
      const request = await submit(page);
      assert.equal(request.dir, 'D:\\new');
      assert.equal(request.handoffId, 'new');
      assert.equal(request.folderChoice.mode, 'suggested');
    });

    await run('Add direct file · size, Arabic name, blank path, picker cancel and choose', async page => {
      const dialog = await open(page, file);
      assert.equal(await dialog.locator('h2').innerText(), ar ? 'إضافة تنزيل' : 'Add download');
      assert.equal(await dialog.locator('.probe-head strong').innerText(), file.fileName);
      assert.equal(await dialog.locator('bdi').innerText(), '1.5 KB');
      assert.equal(await dialog.locator('.note, select, .entries').count(), 0);
      const dir = dialog.getByRole('textbox');
      const browse = action(dialog, ar ? 'استعراض…' : 'Browse…');
      const save = action(dialog, ar ? 'تنزيل' : 'Download');
      await dir.fill('   ');
      assert.ok(await save.isDisabled());
      for (const path of ['C:\\${name}', 'C:\\100%\\$${']) {
        await dir.fill(path);
        assert.ok(await save.isDisabled());
        const warning = dialog.locator('.folder-warning');
        assert.equal(await dir.getAttribute('aria-invalid'), 'true');
        assert.equal(await dir.getAttribute('aria-describedby'), await warning.getAttribute('id'));
        assert.match(await warning.innerText(), ar ? /اختر/ : /Choose/);
      }
      await dir.fill('C:\\100%\\$Media');
      assert.ok(await save.isEnabled());
      assert.equal(await dialog.locator('.folder-warning').count(), 0);
      await page.evaluate(() => {
        const picks = [null, 'C:\\مثال$\\%TEMP%'];
        window.fetchly.pickFolder = async () => picks.shift();
      });
      await browse.click();
      assert.equal(await dir.inputValue(), 'C:\\100%\\$Media');
      await browse.click();
      assert.equal(await dir.inputValue(), 'C:\\مثال$\\%TEMP%');
      assert.ok(await save.isEnabled());
      assert.deepEqual(await submit(page), {
        folderChoice: { mode: 'manual', confirmed: true },
        url, probe: file, dir: 'C:\\مثال$\\%TEMP%', handoffId: null, quality: null, selectedIndexes: null, subtitleLangs: [],
      });
    });

    await run('Add focus trap · Shift+Tab, Tab, Close, Escape, draft reset', async page => {
      const dialog = await open(page, { ...media, heights: [360, 720] });
      await dialog.locator('h2:focus').waitFor();
      await page.keyboard.press('Shift+Tab');
      assert.ok(await download(page).evaluate(el => el.matches(':focus')));
      await page.keyboard.press('Tab');
      await dialog.locator('select:focus').waitFor();
      assert.deepEqual(await dialog.locator('option').evaluateAll(nodes => nodes.map(el => el.value)),
        ['best', 'max:720', 'max:480', 'max:360', 'audio:m4a', 'audio:mp3']);
      await dialog.locator('select').selectOption('audio:mp3');
      await close(page).click();
      await detached(dialog);
      await page.locator('.urlbar input:focus').waitFor();
      await open(page, media);
      assert.equal(await dialog.locator('select').inputValue(), 'best');
      await page.keyboard.press('Escape');
      await detached(dialog);
      assert.deepEqual(await adds(page), []);
    });

    for (const [value, quality] of qualities) {
      await run('Add media · ' + value + ' and subtitle parsing', async page => {
        const dialog = await open(page, media);
        const select = dialog.getByRole('combobox');
        assert.deepEqual(await select.locator('option').evaluateAll(nodes => nodes.map(el => el.value)),
          qualities.map(([key]) => key));
        await select.selectOption(value);
        assert.equal(await select.inputValue(), value);
        await dialog.getByRole('textbox').first().fill('  ar, ,en,  ');
        const request = await submit(page);
        assert.deepEqual(request.quality, quality);
        assert.deepEqual(request.subtitleLangs, ['ar', 'en']);
        assert.equal(request.selectedIndexes, null);
      });
    }

    await run('Add playlist · all, none, individual, reasons, audio and subtitles', async page => {
      const dialog = await open(page, playlist);
      const boxes = dialog.getByRole('checkbox');
      const checkSelection = async (first, last) => {
        const count = Number(first) + Number(last);
        assert.equal(await dialog.locator('legend').innerText(), ar ? 'تم تحديد ' + count + ' من 2' : count + ' of 2 selected');
        assert.deepEqual(await boxes.evaluateAll(nodes => nodes.map(el => el.checked)), [first, false, false, false, last]);
        assert.equal(await download(page).isDisabled(), count === 0);
      };
      assert.deepEqual(await dialog.locator('.entries em').allTextContents(),
        ar ? ['خاص', 'لم يعد موجودًا', 'غير متاح'] : ['private', 'removed', 'unavailable']);
      assert.equal(await dialog.locator('.entries input:disabled').count(), 3);
      await checkSelection(true, true);
      await none(page).click();
      await checkSelection(false, false);
      await all(page).click();
      await checkSelection(true, true);
      await boxes.first().uncheck();
      await checkSelection(false, true);
      await dialog.locator('select').selectOption('audio:m4a');
      await dialog.getByRole('textbox').first().fill('ar');
      const request = await submit(page);
      assert.deepEqual(request.selectedIndexes, [5]);
      assert.deepEqual(request.quality, { kind: 'audio', format: 'm4a' });
      assert.deepEqual(request.subtitleLangs, ['ar']);
    });

    await run('Add playlist · all unavailable stays disabled after Select all', async page => {
      await open(page, { ...playlist, entries: entries.filter(e => e.unavailable) });
      await all(page).click();
      assert.equal(await sheet(page).locator('.entries input:checked').count(), 0);
      assert.ok(await download(page).isDisabled());
      await close(page).click();
      await detached(sheet(page));
      assert.deepEqual(await adds(page), []);
    });

    await run('Add pending · block dismissal and second submission until acknowledgement', async page => {
      const dialog = await open(page, media);
      await page.evaluate(() => { window.fixture.holdAdd = true; });
      await download(page).click();
      await dialog.locator('.dialog-body[inert]').waitFor();
      assert.ok(await close(page).isDisabled());
      assert.ok(await download(page).isDisabled());
      await page.keyboard.press('Escape');
      await page.keyboard.press('Enter');
      assert.ok(await dialog.isVisible());
      await page.evaluate(() => window.fixture.releaseAdd());
      await detached(dialog);
      assert.equal((await adds(page)).length, 1);
    });

    await run('Tools starting keeps the file review open until ready without submitting', async page => {
      await page.evaluate(() => window.fixture.publishStatus(null, { state: 'starting' }));
      const dialog = await open(page, file);
      await dialog.getByRole('status').filter({ hasText: ar ? /تشغيل أدوات التنزيل/ : /still starting/ }).waitFor();
      assert.ok(await download(page).isDisabled());
      assert.equal((await adds(page)).length, 0);
      await page.evaluate(() => window.fixture.publishStatus(null, { state: 'ready' }));
      await dialog.locator('.dialog-actions .primary:enabled').waitFor();
      assert.equal((await adds(page)).length, 0);
      await submit(page);
    });

    await run('Add validation · translated errors, keep playlist edits and retry', async page => {
      const errors = [
        ['toolsStarting', ar ? /تشغيل أدوات التنزيل/ : /still starting/],
        ['badRequest', ar ? /هذا الطلب غير صالح/ : /That request is not valid/],
        ['invalidLink', ar ? /أدخل رابطًا/ : /Enter a link/],
        ['chooseFolder', ar ? /اختر مجلدًا/ : /Choose a download folder/],
        ['cannotWriteFolder', ar ? /تعذّرت الكتابة/ : /cannot write to folder/],
        ['selectOne', ar ? /حدّد عنصرًا/ : /Select at least one item/],
        ['subtitleLangs', ar ? /لغات الترجمة/ : /Subtitle languages/],
      ];
      const dialog = await open(page, playlist);
      await dialog.getByRole('checkbox').first().uncheck();
      await dialog.getByRole('textbox').first().fill('bad code!');
      await dialog.locator('select').selectOption('max:480');
      await page.evaluate(codes => {
        const original = window.fetchly.add;
        window.fetchly.add = async request => {
          if (!codes.length) return original(request);
          window.fixture.adds.push(request);
          return { ok: false, code: codes.shift(), error: 'SYNTHETIC_IPC_EXCEPTION' };
        };
      }, errors.map(([code]) => code));
      for (const [, message] of errors) {
        await download(page).click();
        await dialog.getByRole('alert').filter({ hasText: message }).waitFor();
        assert.ok(await download(page).isEnabled());
        assert.equal(await dialog.getByRole('textbox').first().inputValue(), 'bad code!');
        assert.equal(await dialog.locator('select').inputValue(), 'max:480');
        assert.deepEqual((await adds(page)).at(-1).selectedIndexes, [5]);
      }
      await dialog.getByRole('textbox').first().fill('en');
      await download(page).click();
      await detached(dialog);
      const requests = await adds(page);
      assert.equal(requests.length, errors.length + 1);
      assert.deepEqual(requests.at(-1).subtitleLangs, ['en']);
      assert.equal(await page.locator('.paste-warning').count(), 0);
    });

    await run('Browser sources distinguish watch links without revealing signed paths or queries', async page => {
      for (const [address, expected] of [
        ['https://www.youtube.com/watch?v=A1234567890&other=private', 'www.youtube.com/watch?v=A1234567890'],
        ['https://www.youtube.com/watch?v=B1234567890', 'www.youtube.com/watch?v=B1234567890'],
        ['https://cdn.example.org/private/video.m3u8?key=private#private', 'cdn.example.org'],
        ['https://youtube.com.example.org/watch?v=A1234567890', 'youtube.com.example.org'],
      ]) {
        await page.evaluate(offer => window.fixture.offer(offer), { handoffId: expected, url: address, probe: media });
        const source = sheet(page).locator('.browser-source bdi');
        await source.waitFor();
        assert.equal(await source.textContent(), expected);
        assert.equal(await source.getAttribute('dir'), 'ltr');
        assert.ok(!(await sheet(page).innerHTML()).includes('private'));
        await close(page).click();
        await detached(sheet(page));
      }
    });

    await run('Unconfirmed browser acknowledgement can release a ready offer', async page => {
      await page.evaluate(offer => {
        window.fetchly.handoffShown = async () => { throw Error('lost reply'); };
        window.fetchly.handoffClose = async () => false;
        window.fetchly.handoffDeclined = async id => { window.fixture.declined = id; return true; };
        window.fixture.offer(offer);
      }, { url, probe: file, handoffId: 'ready' });
      await sheet(page).getByRole('alert').waitFor();
      assert.equal(await sheet(page).locator('.destination').count(), 0);
      assert.ok(await close(page).isEnabled());
      assert.ok(await download(page).isDisabled());
      await page.keyboard.press('Escape');
      await detached(sheet(page));
      assert.equal(await page.evaluate(() => window.fixture.declined), 'ready');
    });

    await run('Browser close stays recoverable after a rejected request and reconciles a lost reply', async page => {
      await page.evaluate(({ url, probe }) => {
        window.fixture.closed = [];
        window.fetchly.handoffClose = async id => {
          window.fixture.closed.push(id);
          if (window.fixture.closed.length === 2) window.fetchly.handoffTake = async () => null;
          throw Error('lost reply');
        };
        window.fetchly.handoffTake = async () => ({ url, probe, handoffId: 'unconfirmed' });
        window.fixture.offer({ url, probe, handoffId: 'unconfirmed' });
      }, { url, probe: file });
      await close(page).click();
      await sheet(page).getByRole('alert').waitFor();
      assert.equal(await sheet(page).locator('.destination').count(), 0);
      assert.ok(await close(page).isEnabled());
      assert.ok(await download(page).isDisabled());
      await close(page).click();
      await detached(sheet(page));
      assert.deepEqual(await page.evaluate(() => window.fixture.closed), ['unconfirmed', 'unconfirmed']);
    });

    await run('Browser Add · replace, failed submit, Escape and Close report the active offer', async page => {
      await page.evaluate(() => {
        window.fixture.closed = [];
        window.fetchly.handoffClose = async id => { window.fixture.closed.push(id); return true; };
        window.fixture.addFailure = 'reject';
      });
      const offer = id => page.evaluate(({ url, probe, handoffId }) => {
        window.fixture.offer({ url, probe, handoffId });
      }, { url, probe: { ...media, title: id }, handoffId: id });
      await offer('first');
      await sheet(page).getByText('first').waitFor();
      await offer('second');
      await sheet(page).getByText('second').waitFor();
      await download(page).click();
      await sheet(page).getByRole('alert').filter({ hasText: ar ? /تعذّر إتمام/ : /Couldn’t complete/ }).waitFor();
      assert.equal((await adds(page))[0].handoffId, 'second');
      assert.equal(await page.locator('.paste-warning').count(), 0);
      await page.keyboard.press('Escape');
      await detached(sheet(page));
      await offer('third');
      await close(page).click();
      await detached(sheet(page));
      assert.deepEqual(await page.evaluate(() => window.fixture.closed), ['second', 'third']);
    });

    await run('Smart Paste · trailing newline, blank input, 51 lines, 50 nonempty lines and Clear', async page => {
      const lines = Array.from({ length: 50 }, (_, i) => url + i).join('\r\n \r\n');
      await input(page).fill('Draft');
      assert.equal(await paste(page, url + '\r\n'), true, 'Single link uses normal paste');
      assert.equal(await paste(page, ' \n\t'), false);
      const alert = page.locator('.urlbar [role=alert]');
      await page.locator('.urlbar').getByText(ar ? 'أدخل رابطًا واحدًا على الأقل.' : 'Enter at least one link.').waitFor();
      await paste(page, lines + '\n' + other);
      await page.locator('.urlbar').getByText(limit).waitFor();
      assert.equal(await input(page).inputValue(), 'Draft');
      assert.equal(await review(page).count(), 0);
      await paste(page, lines);
      await review(page).waitFor();
      assert.equal(await review(page).locator('.paste-row input:checked').count(), 50);
      assert.equal(await alert.count(), 0);
      await pasteButton(page, 'clear').click();
      assert.equal(await review(page).locator('input:checked').count(), 0);
      assert.ok(await pasteButton(page, 'prepare').isDisabled());
      await pasteButton(page, 'select').click();
      assert.equal(await review(page).locator('.paste-row input:checked').count(), 50);
      await untouched(page);
    });

    await run('Smart Paste · 65536 UTF-8 bytes accepted, 65537 rejected', async page => {
      const prefix = url + '\n' + other + '/ع';
      const exact = prefix + 'x'.repeat(65536 - Buffer.byteLength(prefix));
      await paste(page, exact + 'x');
      await page.locator('.urlbar').getByText(limit).waitFor();
      assert.equal(await review(page).count(), 0);
      await paste(page, exact);
      await review(page).waitFor();
      assert.equal(await review(page).locator('.paste-row input:checked').count(), 2);
      assert.doesNotMatch(await review(page).innerText(), /xxxxxxxxxx/);
      await untouched(page);
    });

    await run('Smart Paste · Edit, blank and over-limit rejection, Cancel and Apply changed links', async page => {
      await paste(page, url + '\n' + other);
      await pasteButton(page, 'edit').click();
      const editor = review(page).locator('textarea');
      assert.equal(await editor.inputValue(), url + '\n' + other);
      await editor.fill(' \n ');
      await pasteButton(page, 'apply').click();
      await review(page).getByText(ar ? 'أدخل رابطًا واحدًا على الأقل.' : 'Enter at least one link.').waitFor();
      await editor.fill((url + '\n').repeat(51));
      await pasteButton(page, 'apply').click();
      await review(page).getByText(limit).waitFor();
      await action(review(page), ar ? 'إلغاء' : 'Cancel').click();
      assert.equal(await review(page).locator('.paste-row').count(), 2);
      assert.equal(await review(page).getByRole('alert').count(), 0);
      await pasteButton(page, 'edit').click();
      await editor.fill([other, other, 'bad input', 'ftp://example.invalid/something'].join('\n'));
      await pasteButton(page, 'apply').click();
      await detached(editor);
      assert.deepEqual(await review(page).locator('.paste-row').evaluateAll(nodes => nodes.map(el => el.dataset.state)),
        ['ready', 'repeat', 'invalid', 'invalid']);
      assert.equal(await review(page).locator('input:disabled').count(), 3);
      await untouched(page);
      await pasteButton(page, 'prepare').click();
      await settle(page, file);
      assert.equal((await submit(page)).url, other);
      // The only eligible link was added. Repeats and invalid lines must not keep the batch open.
      await detached(review(page));
      assert.equal(await page.locator('.paste-resume').count(), 0);
      assert.deepEqual((await adds(page)).map(req => req.url), [other]);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [other]);
    });

    await run('Smart Paste · Review later, Keep, Replace and Discard preserve only confirmed choices', async page => {
      await paste(page, url + '\n' + other);
      const rows = review(page).locator('.paste-row');
      await rows.first().getByRole('checkbox').uncheck();
      await later(page).click();
      await page.locator('.paste-resume').waitFor();
      const replacement = 'https://new.invalid/a\nhttps://new.invalid/b\nhttps://new.invalid/c';
      await paste(page, replacement);
      await pasteButton(page, 'replace').waitFor();
      await keep(page).click();
      assert.equal(await rows.count(), 2);
      assert.ok(!await rows.first().getByRole('checkbox').isChecked());
      await later(page).click();
      await page.locator('.paste-resume').waitFor();
      await paste(page, replacement);
      await pasteButton(page, 'replace').click();
      assert.equal(await rows.filter({ hasText: 'new.invalid' }).count(), 3);
      await pasteButton(page, 'discard').click();
      await keep(page).click();
      assert.equal(await rows.count(), 3);
      await pasteButton(page, 'discard').click();
      await pasteButton(page, 'confirm').click();
      await detached(review(page));
      assert.equal(await page.locator('.paste-resume').count(), 0);
      await untouched(page);
    });

    await run('Smart Paste · known link needs opt-in after Skip, Select eligible and Restore', async page => {
      await paste(page, url + '\n' + other);
      const known = review(page).locator('.paste-row').first();
      const box = known.getByRole('checkbox');
      assert.equal(await known.getAttribute('data-state'), 'known');
      assert.ok(!await box.isChecked());
      await box.check();
      await pasteButton(page, 'skip').click();
      assert.equal(await known.getAttribute('data-state'), 'skipped');
      await pasteButton(page, 'select').click();
      assert.ok(!await box.isChecked());
      await pasteButton(page, 'restore').click();
      assert.equal(await known.getAttribute('data-state'), 'known');
      assert.ok(!await box.isChecked());
      await box.check();
      await pasteButton(page, 'prepare').click();
      await settle(page, media);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [url]);
      await close(page).click();
      await page.locator('.paste-resume').waitFor();
      assert.deepEqual(await adds(page), []);
    }, [job('known', 'done', { url })]);

    await run('Smart Paste · failed validation keeps active row, corrected submission advances once', async page => {
      await paste(page, url + '\n' + other);
      await pasteButton(page, 'prepare').click();
      const dialog = await settle(page, file);
      await page.evaluate(() => {
        const original = window.fetchly.add;
        window.fetchly.add = async request => {
          window.fetchly.add = original;
          window.fixture.adds.push(request);
          return { ok: false, code: 'cannotWriteFolder', error: 'SYNTHETIC_IPC_EXCEPTION' };
        };
      });
      await download(page).click();
      await dialog.getByRole('alert').filter({ hasText: ar ? /تعذّرت الكتابة/ : /cannot write to folder/ }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [url]);
      await dialog.getByRole('textbox').fill('C:\\Corrected');
      await download(page).click();
      await detached(dialog);
      await settle(page, media);
      assert.deepEqual(await page.evaluate(() => window.fixture.probes), [url, other]);
      assert.deepEqual((await adds(page)).map(req => [req.url, req.dir]), [[url, 'C:\\Example'], [url, 'C:\\Corrected']]);
      await close(page).click();
      await page.locator('.paste-resume').click();
      assert.equal(await review(page).locator('[data-state=added]').count(), 1);
    });
  }
}
