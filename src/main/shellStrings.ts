import { fsi, type Lang } from '../shared/i18n';

/**
 * Text the main process shows itself: tray menu and tooltip, notifications, the runnable-file and port-change
 * dialogs, and the start-up notices (jobs file, pairing file, download folder).
 */
const EN = {
  trayOpen: 'Open',
  keptDownload: 'Fetchly kept this download',
  keptPartial: 'This file may be incomplete. Save a copy with a .part extension or discard it.',
  keptComplete: 'The download finished. You can keep it under a new name.',
  keepAs: 'Save under a new name',
  keepLater: 'Decide later',
  discardStage: 'Discard file',
  discardConfirm: 'Permanently discard this saved download?',
  recoveryTarget: 'New location',
  trayPauseAll: 'Pause all',
  trayResumeAll: 'Resume all',
  trayQuit: 'Quit',
  tooltipIdle: 'Fetchly',
  tooltipActive: (n: number) => `Fetchly · ${n} downloading`,
  /** A download's or playlist's title inside a notification. */
  subject: (title: string) => title,
  jobFinished: 'Download finished',
  jobFailed: 'Download failed',
  jobSkipped: 'Download skipped',
  groupFinished: 'Playlist finished',
  countFailed: (n: number) => `${n} failed`,
  countSkipped: (n: number) => `${n} skipped`,
  runnableTitle: 'Open a file that can run a program?',
  runnableMessage: (fileName: string) => `"${fileName}" can run a program or change this PC when it is opened.`,
  runnableDetail: 'Open it only if you trust the site it came from.',
  runnableOpen: 'Open',
  runnableCancel: 'Cancel',
  downloadsNotice: 'Windows couldn’t locate the Downloads folder. Choose a folder in Settings or when adding a download.',
  listUnavailable: 'Fetchly could not safely open your download list. It was left unchanged. Check folder access, then reopen Fetchly.',
  settingsUnavailable: 'Fetchly could not read your settings. No downloads started. Check folder access, then reopen Fetchly.',
  startupFailed: 'Fetchly could not open its window or system tray icon. The app will close. Try opening it again.',
  corruptNotice: (path: string) => `The saved download list could not be read and was set aside as ${path}. The list starts empty.`,
  /** Unfinished downloads of version 0.1.0-beta.1: where the old partial files are. */
  startOverNotice: (more: number, ...paths: readonly string[]) =>
    `Downloads that an earlier version left unfinished start again from the beginning. Nothing was deleted, so older partial files may still be there: ${paths.join(', ')}${more > 0 ? ` (+${more})` : ''}. You can delete them.`,
  /** The pairing file could not be read: `aside` is where it went, null when it could not be moved. */
  pairingNotice: (aside: string | null) =>
    aside === null
      ? 'The list of paired browsers could not be read. Pair your browsers again.'
      : `The list of paired browsers could not be read and was set aside as ${aside}. Pair your browsers again.`,
  portChangeTitle: 'Change the port?',
  portChangeMessage: (count: number) =>
    count === 1 ? 'Changing the port removes the paired browser.' : `Changing the port removes all ${count} paired browsers.`,
  portChangeDetail: 'Each browser has to be paired again on the new port.',
  portChangeConfirm: 'Change port',
  portChangeCancel: 'Cancel',
};

export type ShellStrings = typeof EN;

const AR: ShellStrings = {
  trayOpen: 'فتح',
  keptDownload: 'احتفظ Fetchly بهذا التنزيل',
  keptPartial: 'قد يكون الملف غير مكتمل. يمكنك حفظه بامتداد ‎.part أو حذفه.',
  keptComplete: 'اكتمل التنزيل. يمكنك حفظ الملف باسم جديد.',
  keepAs: 'حفظ باسم جديد',
  keepLater: 'لاحقًا',
  discardStage: 'حذف الملف',
  discardConfirm: 'هل تريد حذف ملف التنزيل المحفوظ نهائيًا؟',
  recoveryTarget: 'الموقع الجديد',
  trayPauseAll: 'إيقاف الكل مؤقتًا',
  trayResumeAll: 'استئناف الكل',
  trayQuit: 'خروج',
  tooltipIdle: 'Fetchly',
  tooltipActive: (n) => `Fetchly · ${n} قيد التنزيل`,
  subject: (title) => fsi(title),
  jobFinished: 'اكتمل التنزيل',
  jobFailed: 'فشل التنزيل',
  jobSkipped: 'تم تخطي التنزيل',
  groupFinished: 'اكتملت قائمة التشغيل',
  countFailed: (n) => `فشل ${n}`,
  countSkipped: (n) => `تم تخطي ${n}`,
  runnableTitle: 'فتح ملف يمكنه تشغيل برنامج؟',
  runnableMessage: (fileName) => `يمكن للملف «${fsi(fileName)}» تشغيل برنامج أو تغيير هذا الكمبيوتر عند فتحه.`,
  runnableDetail: 'افتحه فقط إذا كنت تثق بالموقع الذي جاء منه.',
  runnableOpen: 'فتح',
  runnableCancel: 'إلغاء',
  downloadsNotice: 'تعذّر على ويندوز تحديد مجلد التنزيلات. اختر مجلدًا في الإعدادات أو عند إضافة تنزيل.',
  listUnavailable: 'تعذّر فتح قائمة التنزيلات بأمان. لم تتغير القائمة. تحقّق من صلاحيات المجلد ثم أعد فتح Fetchly.',
  settingsUnavailable: 'تعذّرت قراءة الإعدادات. لم تبدأ أي تنزيلات. تحقّق من صلاحيات المجلد ثم أعد فتح Fetchly.',
  startupFailed: 'تعذّر فتح نافذة Fetchly أو إظهار أيقونته في شريط المهام. سيُغلق التطبيق. حاول فتحه من جديد.',
  corruptNotice: (path) => `تعذّرت قراءة قائمة التنزيلات المحفوظة، فنُقلت جانبًا باسم ${fsi(path)}. تبدأ القائمة فارغة.`,
  startOverNotice: (more, ...paths) =>
    `التنزيلات التي لم تكتمل في إصدار سابق تبدأ من البداية. لم يُحذف شيء، فقد تجد ملفات جزئية قديمة هنا: ${paths.map(fsi).join('، ')}${more > 0 ? ` (${fsi(`+${more}`)})` : ''}. يمكنك حذفها.`,
  pairingNotice: (aside) =>
    aside === null
      ? 'تعذّرت قراءة قائمة المتصفحات المربوطة. اربط متصفحاتك من جديد.'
      : `تعذّرت قراءة قائمة المتصفحات المربوطة، فنُقلت جانبًا باسم ${fsi(aside)}. اربط متصفحاتك من جديد.`,
  portChangeTitle: 'تغيير المنفذ؟',
  portChangeMessage: (count) =>
    count === 1 ? 'تغيير المنفذ يلغي ربط المتصفح المربوط.' : `تغيير المنفذ يلغي ربط كل المتصفحات المربوطة (${count}).`,
  portChangeDetail: 'يجب ربط كل متصفح من جديد على المنفذ الجديد.',
  portChangeConfirm: 'تغيير المنفذ',
  portChangeCancel: 'إلغاء',
};

export const SHELL_STRINGS: Readonly<Record<Lang, ShellStrings>> = { en: EN, ar: AR };

export function shellStrings(lang: Lang): ShellStrings {
  return SHELL_STRINGS[lang];
}
