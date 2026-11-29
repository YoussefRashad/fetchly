import { afterEach, describe, expect, it } from 'vitest';
import { toastParts, toastTitle } from '../../src/renderer/src/toastText';
import type { FinishedEvent } from '../../src/renderer/src/model/finished';
import { setLanguage } from '../../src/renderer/src/strings';
import { makeJob } from '../helpers';

const group = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 };
const finish = (done: number, failed: number, skipped: number): FinishedEvent => ({ kind: 'group', group, done, failed, skipped });
const job: FinishedEvent = { kind: 'job', job: makeJob({ title: 'Talk', state: 'done' }) };

const rows = [
  { event: job, title: 'Talk', en: ['Download finished'], ar: ['اكتمل التنزيل'] },
  { event: finish(2, 0, 0), title: 'Course', en: ['Playlist finished'], ar: ['اكتملت قائمة التشغيل'] },
  { event: finish(1, 1, 0), title: 'Course', en: ['Playlist finished', '1 failed'], ar: ['اكتملت قائمة التشغيل', 'فشل 1'] },
  { event: finish(1, 0, 2), title: 'Course', en: ['Playlist finished', '2 skipped'], ar: ['اكتملت قائمة التشغيل', 'تم تخطي 2'] },
  { event: finish(1, 1, 2), title: 'Course', en: ['Playlist finished', '1 failed', '2 skipped'], ar: ['اكتملت قائمة التشغيل', 'فشل 1', 'تم تخطي 2'] },
  { event: finish(1, 12, 34), title: 'Course', en: ['Playlist finished', '12 failed', '34 skipped'], ar: ['اكتملت قائمة التشغيل', 'فشل 12', 'تم تخطي 34'] },
];

afterEach(() => setLanguage('en'));

describe.each(['en', 'ar'] as const)('toast text in %s', (language) => {
  it.each(rows)('names $title and reports the finished, failed and skipped parts (row $#)', (row) => {
    setLanguage(language);
    expect(toastTitle(row.event)).toBe(row.title);
    expect(toastParts(row.event)).toEqual(row[language]);
  });
});
