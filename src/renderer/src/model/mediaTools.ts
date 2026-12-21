import type { Job } from '../../../shared/types';

export type ToolTarget = { mode: 'remote' | 'find'; url: string } |
  { mode: 'clip' | 'convert'; jobId: string };

export function clock(ms: number): string {
  const pad = (num: number) => String(Math.floor(num)).padStart(2, '0');
  const part = ms % 1000;
  return (ms >= 3600000 ? pad(ms / 3600000) + ':' : '') + pad(ms / 60000 % 60) + ':' +
    pad(ms / 1000 % 60) + (part ? '.' + String(part).padStart(3, '0') : '');
}

export function parseClock(raw: string): number | null {
  const m = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)(?:\.(\d{1,3}))?$/u.exec(raw.trim());
  if (!m) return null;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 +
    Number((m[4] ?? '').padEnd(3, '0'));
}

export function initialClipEnd(duration: number, remote: boolean): number | null {
  const end = Math.min(30000, remote ? Math.max(1000, Math.floor(duration / 2)) : duration);
  return rangeIssue(0, end, duration, remote) ? null : end;
}

export function rangeIssue(start: number | null, end: number | null, duration: number, remote: boolean) {
  if (start === null || end === null || end > duration || start < 0 || end - start < 1000) return 'badRange';
  if (!remote && end - start > 300000) return 'localLimit';
  if (remote && end - start === duration) return 'whole';
  return null;
}

export function libraryJobs(jobs: Job[], query: string) {
  const key = query.trim().toLowerCase();
  return key ? jobs.filter(job => (job.title + '\n' + (job.fileName ?? '')).toLowerCase().includes(key)) : jobs;
}

export function copyChange(original: number | undefined, bytes: number) {
  if (!original || original === bytes) return null;
  const direction = bytes < original ? 'smaller' : 'larger';
  const percent = Math.round(Math.abs(bytes - original) * 100 / original);
  return { direction, percent: !percent || (direction === 'smaller' && percent === 100) ? null : percent } as const;
}

export function videoLabels(sources: Job[]): string[] {
  const names = sources.map(j => j.fileName ?? '');
  const counts = new Map<string, number>();
  for (const name of names) {
    const key = name.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return names.map((name, i) => counts.get(name.toLowerCase()) === 1
    ? name : name + '  ·  ' + sources[i]!.dir);
}

export function canEdit(job: Job) {
  return job.state === 'done' && /\.mp4$/iu.test(job.fileName ?? '');
}
