export const listEN = {
  attention: 'Needs attention', unfinished: 'Unfinished', finished: 'Finished',
  allFailed: (n: number) => 'Show all ' + n + ' failed',
  show: 'Show', hide: 'Hide',
  failed: (n: number) => n + ' failed',
  connect: 'Connect a browser',
};

export const listAR: typeof listEN = {
  attention: 'تحتاج إلى انتباه', unfinished: 'غير مكتملة', finished: 'مكتملة',
  allFailed: n => 'عرض كل ما فشل (' + n + ')',
  show: 'عرض', hide: 'إخفاء',
  failed: n => 'فشل ' + n,
  connect: 'ربط متصفح',
};
