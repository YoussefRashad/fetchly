/**
 * Task 2: extension/src/lib/strings.ts (plan section 5, "Strings"; R2-2). A3c (T12) flips the count from 27 to 45: the 18 keys of
 * docs/plans/2026-11-24-phase2-a3-handoff.md section 10 are appended, with their exact English and Arabic texts.
 *
 * Enumeration: the 54 keys: the 27 of the section 5 table and amendment 2, then the 18 of A3 section 10, and 9 for Compact. `AR` has exactly `EN`'s keys, every value
 * is non-empty, and each value equals its table row. `badInput` carries its example code inside fsi() (R2-2).
 * `pick(locale)` goes through `resolveLang('system', locale)`.
 *
 * Amendment 2 (docs/plans/2026-11-23-phase2-a2-amendment-2.md): AM2-4 changes the text of `mismatch` (AM2-4); AM2-1 adds the key
 * `operationRunning` (27th). Both Arabic texts are PROVISIONAL for the owner. Arabic uses «تنزيل», never «تحميل», for download,
 * and Western digits.
 */
import { describe, expect, it } from 'vitest';
import { fsi, resolveLang } from '../../src/shared/i18n';
import { AR, EN, pick } from '../../extension/src/lib/strings';

/** key: [English, Arabic], copied from plan section 5 (A2) and section 10 (A3); `mismatch` and `operationRunning` are the rows of amendment 2. */
const TABLE: Record<string, [string, string]> = {
  download: ['Download', 'تنزيل'],
  compactBusy: ['Sending…', 'جارٍ الإرسال…'],
  storeNotice: ['Only your selected link goes to Fetchly on this PC. YouTube links and right-click actions on YouTube are unavailable.', 'راجع الرابط المختار في Fetchly على هذا الجهاز. لا تدعم هذه النسخة روابط YouTube أو التنزيل من قائمة النقر الأيمن على YouTube.'],
  fullNotice: ['Fetchly keeps recent media links locally. Right-click downloads may share site cookies with the app on this PC.', 'يحفظ Fetchly روابط الوسائط الحديثة محليًا. قد تُرسل ملفات تعريف الارتباط إلى التطبيق عند التنزيل بالنقر بزر الفأرة الأيمن.'],
  pairGuide: ['In the desktop app, open Settings → Browser → Pair a browser.', 'في التطبيق، افتح الإعدادات ← المتصفح ← ربط متصفح.'],
  connectedGuide: ['Choose the Fetchly button on a video or right-click a link to send it to the app.', 'اضغط زر Fetchly على الفيديو أو انقر بزر الفأرة الأيمن على رابط لإرساله إلى التطبيق.'],
  privacy: ['How it works', 'كيف تعمل الإضافة؟'],
  checking: ['Checking…', 'جارٍ التحقق…'],
  notPaired: ['Not paired', 'غير مربوط'],
  notPairedHint: ['In Fetchly, open Settings, press Pair a browser, then type the code here.', 'في Fetchly افتح الإعدادات واضغط «ربط متصفح»، ثم اكتب الرمز هنا.'],
  appNotRunning: ['Fetchly is not running', 'Fetchly لا يعمل'],
  mediaUnavailable: ['Play this video, then try its button again.', 'شغّل هذا الفيديو، ثم جرّب زرّه مرة أخرى.'],
  appNotRunningHint: ['Start Fetchly. If you changed its port, pair again.', 'شغّل Fetchly. إذا غيّرت المنفذ، اربط من جديد.'],
  wrongProgram: ['Another program uses this port', 'برنامج آخر يستخدم هذا المنفذ'],
  connected: ['Connected', 'متصل'],
  version: ['Fetchly version', 'إصدار Fetchly'],
  rateLimited: ['Fetchly is busy. Try again in a minute.', 'Fetchly مشغول. حاول مرة أخرى بعد دقيقة.'],
  busy: ['Fetchly is showing another link', 'Fetchly يعرض رابطًا آخر'],
  appError: ['Fetchly reported an error', 'Fetchly أبلغ عن خطأ'],
  mismatch: ['This extension and Fetchly could not communicate. Check that both are up to date.', 'تعذّر الاتصال بين هذه الإضافة و Fetchly. تأكد من أنهما بآخر إصدار.'],
  slow: ['That took too long. Press Check again.', 'استغرق ذلك وقتًا طويلًا. اضغط «تحقق مرة أخرى».'],
  storageBlocked: ['This browser cannot keep the pairing safely', 'هذا المتصفح لا يستطيع حفظ الربط بأمان'],
  storageFailed: ['The pairing could not be saved. Pair again.', 'تعذّر حفظ الربط. اربط من جديد.'],
  interrupted: [
    'No answer from the extension. If you were pairing, pair again, then remove the extra browser in Fetchly Settings.',
    'لا رد من الإضافة. إذا كنت تربط، اربط من جديد ثم احذف المتصفح الزائد من إعدادات Fetchly.',
  ],
  badInput: [`That is not a pairing code. It looks like ${fsi('38917-ABCD2345')}.`, `هذا ليس رمز ربط. شكله مثل ${fsi('38917-ABCD2345')}.`],
  wrongCode: ['Wrong code. Check it and try again.', 'الرمز غير صحيح. راجعه وحاول مرة أخرى.'],
  pairingClosed: ['No code is open in Fetchly, or it expired. Press Pair a browser again.', 'لا يوجد رمز مفتوح في Fetchly أو انتهت صلاحيته. اضغط «ربط متصفح» من جديد.'],
  operationRunning: ['Another operation is running. Try again.', 'عملية أخرى قيد التنفيذ. حاول مرة أخرى.'],
  unpairedLocalOnly: ['Removed here. If Fetchly still lists this browser, unpair it in Settings.', 'حُذف هنا. إذا ظل هذا المتصفح في قائمة Fetchly، ألغِ ربطه من الإعدادات.'],
  codeLabel: ['Pairing code', 'رمز الربط'],
  nameLabel: ['Browser name', 'اسم المتصفح'],
  pairButton: ['Pair', 'ربط'],
  pairAgain: ['Pair again', 'ربط من جديد'],
  checkAgain: ['Check again', 'تحقق مرة أخرى'],
  unpair: ['Unpair', 'إلغاء الربط'],
  // A3c (plan 2026-11-24-phase2-a3-handoff.md section 10): 18 new keys, all Arabic PROVISIONAL.
  moveMark: ['Drag or use the arrow keys to move. Home resets the position.', 'اسحب الزر أو استخدم الأسهم لتحريكه. اضغط Home لإعادته لمكانه.'],
  sendWithFetchly: ['Download with Fetchly', 'تنزيل بـ Fetchly'],
  sending: ['Sending to Fetchly…', 'جارٍ الإرسال إلى Fetchly…'],
  working: ['Fetchly is reading the link…', 'Fetchly يقرأ الرابط…'],
  opened: ['Opened in Fetchly', 'فُتح في Fetchly'],
  appBusy: ['Fetchly has another window open. Close it and try again.', 'في Fetchly نافذة أخرى مفتوحة. أغلقها وحاول مرة أخرى.'],
  appUnresponsive: ['Fetchly did not answer. Open its window and try again.', 'Fetchly لم يستجب. افتح نافذته وحاول مرة أخرى.'],
  protectedLink: ['This video is protected and cannot be downloaded', 'هذا الفيديو محمي ولا يمكن تنزيله'],
  loginRequired: ['This link needs a sign-in', 'هذا الرابط يحتاج إلى تسجيل الدخول'],
  loginExpired: ['The saved sign-in for this site has expired', 'انتهت صلاحية تسجيل الدخول المحفوظ لهذا الموقع'],
  noVideo: ['No downloadable video found on this page', 'لم يُعثر على فيديو قابل للتنزيل في هذه الصفحة'],
  probeFailed: ['Fetchly could not read this link', 'تعذّر على Fetchly قراءة هذا الرابط'],
  stillWorking: ['Still working. See the Fetchly window.', 'ما زال العمل جاريًا. راجع نافذة Fetchly.'],
  notReady: ["Fetchly's download tools are not ready yet", 'أدوات التنزيل في Fetchly غير جاهزة بعد'],
  badLink: ['This link cannot be sent to Fetchly', 'لا يمكن إرسال هذا الرابط إلى Fetchly'],
  pairFirst: ['Pair this browser with Fetchly first. Open the Fetchly icon.', 'اربط هذا المتصفح بـ Fetchly أولًا. افتح أيقونة Fetchly.'],
  requestLost: ['Fetchly no longer has this request. Send it again.', 'لم يعد هذا الطلب موجودًا في Fetchly. أرسله مرة أخرى.'],
  tryAgain: ['That took too long. Try again.', 'استغرق ذلك وقتًا طويلًا. حاول مرة أخرى.'],
  closeToast: ['Close', 'إغلاق'],
};
const KEYS = Object.keys(TABLE);

describe('strings: EN and AR (section 5)', () => {
  it('the table in this spec has the 54 keys: 27 of A2 and amendment 2, 18 of A3 and 9 for Compact', () => {
    expect(KEYS).toHaveLength(54);
  });

  it('A3c: the 18 new keys are in both tables, by name, alongside 9 Compact keys', () => {
    const NEW_KEYS = [
      'sendWithFetchly', 'sending', 'working', 'opened', 'appBusy', 'appUnresponsive', 'protectedLink', 'loginRequired', 'loginExpired',
      'noVideo', 'probeFailed', 'stillWorking', 'notReady', 'badLink', 'pairFirst', 'requestLost', 'tryAgain', 'closeToast',
    ];
    expect(NEW_KEYS).toHaveLength(18);
    for (const k of NEW_KEYS) {
      expect(Object.keys(EN), k).toContain(k);
      expect(Object.keys(AR), k).toContain(k);
    }
    expect(Object.keys(EN).filter((k) => !NEW_KEYS.includes(k))).toHaveLength(KEYS.length - NEW_KEYS.length);
  });

  it('the seven keys A3 reuses keep their A2 text: busy, rateLimited, appNotRunning, wrongProgram, appError, mismatch, storageBlocked', () => {
    for (const k of ['busy', 'rateLimited', 'appNotRunning', 'wrongProgram', 'appError', 'mismatch', 'storageBlocked']) {
      expect((EN as Record<string, string>)[k], k).toBe(TABLE[k]?.[0]);
      expect((AR as Record<string, string>)[k], k).toBe(TABLE[k]?.[1]);
    }
  });

  it('amendment 2: `operationRunning` is a key of both tables; Compact has 54 keys in both languages', () => {
    expect(Object.keys(EN)).toContain('operationRunning');
    expect(Object.keys(AR)).toContain('operationRunning');
    expect(Object.keys(EN)).toHaveLength(54);
    expect(Object.keys(AR)).toHaveLength(54);
  });

  it('EN has exactly the keys of the section 5 table', () => {
    expect(Object.keys(EN).sort()).toEqual([...KEYS].sort());
  });

  it('AR has exactly EN\'s key set', () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
  });

  it('every value, in both languages, is a non-empty string', () => {
    for (const k of KEYS) {
      for (const table of [EN, AR] as Record<string, unknown>[]) {
        const v = table[k];
        expect(typeof v, k).toBe('string');
        expect((v as string).trim().length, k).toBeGreaterThan(0);
      }
    }
  });

  it.each(KEYS)('%s: English and Arabic equal their section 5 row', (key) => {
    const row = TABLE[key];
    expect(row).toBeDefined();
    expect((EN as Record<string, string>)[key]).toBe(row?.[0]);
    expect((AR as Record<string, string>)[key]).toBe(row?.[1]);
  });

  it('the Arabic table is not the English one, key by key (no key was left untranslated)', () => {
    for (const k of KEYS) {
      if (k === 'busy' || k === 'checking') continue;
      expect((AR as Record<string, string>)[k], k).not.toBe((EN as Record<string, string>)[k]);
    }
    expect(AR.checking).not.toBe(EN.checking);
    expect(AR.busy).not.toBe(EN.busy);
  });

  it('R2-2: the badInput example code is wrapped in the isolate characters in both languages', () => {
    const iso = `⁨${'38917-ABCD2345'}⁩`;
    expect(iso).toBe(fsi('38917-ABCD2345'));
    expect(EN.badInput).toContain(iso);
    expect(AR.badInput).toContain(iso);
    // Exactly one isolate pair, around the example, and the sentence ends after it.
    for (const s of [EN.badInput, AR.badInput]) {
      expect(s.split('⁨')).toHaveLength(2);
      expect(s.split('⁩')).toHaveLength(2);
      expect(s.endsWith(`${iso}.`)).toBe(true);
    }
  });

  it('AM2-4: the old `mismatch` and the Arabic wording rules: no old text, no «تحميل», no Arabic-Indic digits in any Arabic string', () => {
    expect(EN.mismatch).not.toContain('do not match');
    expect(EN.mismatch).not.toContain('Update both');
    expect(AR.mismatch).not.toContain('غير متوافقين');
    expect(AR.mismatch).not.toContain('حدّثهما');
    for (const k of KEYS) {
      const v = (AR as Record<string, string>)[k] ?? '';
      expect(v, k).not.toContain('تحميل');
      expect(v, k).not.toMatch(/[٠-٩۰-۹]/u);
    }
  });

  it('no other string carries isolate or bidi characters', () => {
    for (const k of KEYS) {
      if (k === 'badInput') continue;
      for (const table of [EN, AR] as Record<string, string>[]) expect(table[k], k).not.toMatch(/[‎‏‪-‮⁦-⁩]/u);
    }
  });
});

describe('strings: pick(locale)', () => {
  it('pick("ar-EG") is AR', () => {
    expect(pick('ar-EG')).toBe(AR);
  });

  it('pick("en-US"), pick(""), pick(undefined) are EN', () => {
    expect(pick('en-US')).toBe(EN);
    expect(pick('')).toBe(EN);
    expect(pick(undefined)).toBe(EN);
  });

  it.each(['ar', 'AR', 'ar-SA', 'AR-eg', 'ar_SA', 'ar-001', 'en', 'en-GB', 'fr', 'fr-FR', 'arz', 'ara', 'xar', ' ar', 'ar ', 'he', 'fa-IR', 'zh-CN'])(
    'pick(%j) is whatever resolveLang("system", locale) says',
    (locale) => {
      expect(pick(locale)).toBe(resolveLang('system', locale) === 'ar' ? AR : EN);
    },
  );
});
