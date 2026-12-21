/**
 * The popup's texts (plan section 5, N14, N26; A3 reuses them), and A3's button, menu and toast texts. TS tables, not _locales: the language
 * follows the browser through resolveLang('system', locale), with no switch.
 */
import { fsi, resolveLang } from '../../../src/shared/i18n';

// R2-2: the example code is isolated so that it reads port first inside Arabic text.
const EXAMPLE = fsi('38917-ABCD2345');

export const EN = {
  download: 'Download',
  compactBusy: 'Sending…',
  storeNotice: 'Only your selected link goes to Fetchly on this PC. YouTube links and right-click actions on YouTube are unavailable.',
  fullNotice: 'Fetchly keeps recent media links locally. Right-click downloads may share site cookies with the app on this PC.',
  pairGuide: 'In the desktop app, open Settings → Browser → Pair a browser.',
  connectedGuide: 'Choose the Fetchly button on a video or right-click a link to send it to the app.',
  privacy: 'How it works',
  checking: 'Checking…',
  notPaired: 'Not paired',
  notPairedHint: 'In Fetchly, open Settings, press Pair a browser, then type the code here.',
  appNotRunning: 'Fetchly is not running',
  appNotRunningHint: 'Start Fetchly. If you changed its port, pair again.',
  wrongProgram: 'Another program uses this port',
  connected: 'Connected',
  version: 'Fetchly version',
  rateLimited: 'Fetchly is busy. Try again in a minute.',
  busy: 'Fetchly is showing another link',
  appError: 'Fetchly reported an error',
  mismatch: 'This extension and Fetchly could not communicate. Check that both are up to date.',
  slow: 'That took too long. Press Check again.',
  storageBlocked: 'This browser cannot keep the pairing safely',
  storageFailed: 'The pairing could not be saved. Pair again.',
  interrupted: 'No answer from the extension. If you were pairing, pair again, then remove the extra browser in Fetchly Settings.',
  badInput: `That is not a pairing code. It looks like ${EXAMPLE}.`,
  wrongCode: 'Wrong code. Check it and try again.',
  pairingClosed: 'No code is open in Fetchly, or it expired. Press Pair a browser again.',
  // Amendment 2 (AM2-1): the gate's reply to a pair or an unpair while another one runs.
  operationRunning: 'Another operation is running. Try again.',
  unpairedLocalOnly: 'Removed here. If Fetchly still lists this browser, unpair it in Settings.',
  codeLabel: 'Pairing code',
  nameLabel: 'Browser name',
  pairButton: 'Pair',
  pairAgain: 'Pair again',
  checkAgain: 'Check again',
  unpair: 'Unpair',
  // A3 hand-off (plan 2026-11-24-phase2-a3-handoff.md section 10): the button, the menu item and the toast.
  sendWithFetchly: 'Download with Fetchly',
  sending: 'Sending to Fetchly…',
  working: 'Fetchly is reading the link…',
  opened: 'Opened in Fetchly',
  appBusy: 'Fetchly has another window open. Close it and try again.',
  appUnresponsive: 'Fetchly did not answer. Open its window and try again.',
  protectedLink: 'This video is protected and cannot be downloaded',
  loginRequired: 'This link needs a sign-in',
  loginExpired: 'The saved sign-in for this site has expired',
  noVideo: 'No downloadable video found on this page',
  probeFailed: 'Fetchly could not read this link',
  stillWorking: 'Still working. See the Fetchly window.',
  notReady: "Fetchly's download tools are not ready yet",
  badLink: 'This link cannot be sent to Fetchly',
  pairFirst: 'Pair this browser with Fetchly first. Open the Fetchly icon.',
  requestLost: 'Fetchly no longer has this request. Send it again.',
  tryAgain: 'That took too long. Try again.',
  closeToast: 'Close',
};

export type Strings = typeof EN;

export const AR: Strings = {
  download: 'تنزيل',
  compactBusy: 'جارٍ الإرسال…',
  storeNotice: 'راجع الرابط المختار في Fetchly على هذا الجهاز. لا تدعم هذه النسخة روابط YouTube أو التنزيل من قائمة النقر الأيمن على YouTube.',
  fullNotice: 'يحفظ Fetchly روابط الوسائط الحديثة محليًا. قد تُرسل ملفات تعريف الارتباط إلى التطبيق عند التنزيل بالنقر بزر الفأرة الأيمن.',
  pairGuide: 'في التطبيق، افتح الإعدادات ← المتصفح ← ربط متصفح.',
  connectedGuide: 'اضغط زر Fetchly على الفيديو أو انقر بزر الفأرة الأيمن على رابط لإرساله إلى التطبيق.',
  privacy: 'كيف تعمل الإضافة؟',
  checking: 'جارٍ التحقق…',
  notPaired: 'غير مربوط',
  notPairedHint: 'في Fetchly افتح الإعدادات واضغط «ربط متصفح»، ثم اكتب الرمز هنا.',
  appNotRunning: 'Fetchly لا يعمل',
  appNotRunningHint: 'شغّل Fetchly. إذا غيّرت المنفذ، اربط من جديد.',
  wrongProgram: 'برنامج آخر يستخدم هذا المنفذ',
  connected: 'متصل',
  version: 'إصدار Fetchly',
  rateLimited: 'Fetchly مشغول. حاول مرة أخرى بعد دقيقة.',
  busy: 'Fetchly يعرض رابطًا آخر',
  appError: 'Fetchly أبلغ عن خطأ',
  mismatch: 'تعذّر الاتصال بين هذه الإضافة و Fetchly. تأكد من أنهما بآخر إصدار.',
  slow: 'استغرق ذلك وقتًا طويلًا. اضغط «تحقق مرة أخرى».',
  storageBlocked: 'هذا المتصفح لا يستطيع حفظ الربط بأمان',
  storageFailed: 'تعذّر حفظ الربط. اربط من جديد.',
  interrupted: 'لا رد من الإضافة. إذا كنت تربط، اربط من جديد ثم احذف المتصفح الزائد من إعدادات Fetchly.',
  badInput: `هذا ليس رمز ربط. شكله مثل ${EXAMPLE}.`,
  wrongCode: 'الرمز غير صحيح. راجعه وحاول مرة أخرى.',
  pairingClosed: 'لا يوجد رمز مفتوح في Fetchly أو انتهت صلاحيته. اضغط «ربط متصفح» من جديد.',
  // PROVISIONAL for the owner (amendment 2).
  operationRunning: 'عملية أخرى قيد التنفيذ. حاول مرة أخرى.',
  unpairedLocalOnly: 'حُذف هنا. إذا ظل هذا المتصفح في قائمة Fetchly، ألغِ ربطه من الإعدادات.',
  codeLabel: 'رمز الربط',
  nameLabel: 'اسم المتصفح',
  pairButton: 'ربط',
  pairAgain: 'ربط من جديد',
  checkAgain: 'تحقق مرة أخرى',
  unpair: 'إلغاء الربط',
  // A3 hand-off, all PROVISIONAL for the owner (plan section 10).
  sendWithFetchly: 'تنزيل بـ Fetchly',
  sending: 'جارٍ الإرسال إلى Fetchly…',
  working: 'Fetchly يقرأ الرابط…',
  opened: 'فُتح في Fetchly',
  appBusy: 'في Fetchly نافذة أخرى مفتوحة. أغلقها وحاول مرة أخرى.',
  appUnresponsive: 'Fetchly لم يستجب. افتح نافذته وحاول مرة أخرى.',
  protectedLink: 'هذا الفيديو محمي ولا يمكن تنزيله',
  loginRequired: 'هذا الرابط يحتاج إلى تسجيل الدخول',
  loginExpired: 'انتهت صلاحية تسجيل الدخول المحفوظ لهذا الموقع',
  noVideo: 'لم يُعثر على فيديو قابل للتنزيل في هذه الصفحة',
  probeFailed: 'تعذّر على Fetchly قراءة هذا الرابط',
  stillWorking: 'ما زال العمل جاريًا. راجع نافذة Fetchly.',
  notReady: 'أدوات التنزيل في Fetchly غير جاهزة بعد',
  badLink: 'لا يمكن إرسال هذا الرابط إلى Fetchly',
  pairFirst: 'اربط هذا المتصفح بـ Fetchly أولًا. افتح أيقونة Fetchly.',
  requestLost: 'لم يعد هذا الطلب موجودًا في Fetchly. أرسله مرة أخرى.',
  tryAgain: 'استغرق ذلك وقتًا طويلًا. حاول مرة أخرى.',
  closeToast: 'إغلاق',
};

/** AR for an Arabic browser locale, EN for any other, empty or missing one. */
export function pick(locale: string | undefined): Strings {
  return resolveLang('system', locale) === 'ar' ? AR : EN;
}
