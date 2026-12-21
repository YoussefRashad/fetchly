import type { FolderRule, Quality, Settings } from '../../../shared/types';
import type { DailyWindow, SpeedWindow } from '../../../shared/speedWindow';

/** Local feedback only. Main checks the public host policy and folder identity at save and Add. */
export function canonicalRuleValue({ kind, value }: Pick<FolderRule, 'kind' | 'value'>): string | null {
  if (kind === 'extension') return /^\.?[A-Za-z0-9]{1,16}$/u.test(value) ? value.replace(/^\./u, '').toLowerCase() : null;
  if (kind !== 'host') {
    kind satisfies never;
    return null;
  }
  if (!/^[\p{L}\p{M}\p{N}.\u3002\uff0e\uff61-]+$/u.test(value)) return null;
  try {
    const host = new URL('https://' + value).hostname.replace(/\.$/u, '');
    if (!host.includes('.') || host.length > 253 || /(?:\.localhost|\.local|\.internal|\.home\.arpa|\.\d+)$/u.test(host)) return null;
    if (host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) return null;
    return host;
  } catch {
    return null;
  }
}

/** Mirror setSettings. An enabled rule may retain its old destination once, regardless of priority. */
export function retainedRules(rules: FolderRule[], saved: FolderRule[]): boolean[] {
  const remaining = saved.filter(rule => rule.enabled);
  return rules.map(rule => {
    if (!rule.enabled) return false;
    const value = canonicalRuleValue(rule);
    if (value === null) return false;
    const index = remaining.findIndex(old =>
      old.kind === rule.kind && old.dir === rule.dir && canonicalRuleValue(old) === value);
    if (index === -1) return false;
    remaining.splice(index, 1);
    return true;
  });
}

function sameTime(a: DailyWindow | null, b: DailyWindow | null): boolean {
  return a?.startMinute === b?.startMinute && a?.endMinute === b?.endMinute;
}

function sameQuality(a: Quality, b: Quality): boolean {
  if (a.kind === 'max') return b.kind === 'max' && a.height === b.height;
  if (a.kind === 'audio') return b.kind === 'audio' && a.format === b.format;
  if (a.kind === 'best') return b.kind === 'best';
  a satisfies never;
  return false;
}

function sameField(key: keyof Settings, request: Settings, stored: Settings): boolean {
  if (key === 'defaultQuality') return sameQuality(request.defaultQuality, stored.defaultQuality);
  if (key === 'subtitleLangs') return request.subtitleLangs.length === stored.subtitleLangs.length &&
    request.subtitleLangs.every((lang, i) => lang === stored.subtitleLangs[i]);
  if (key === 'folderRules') return request.folderRules.length === stored.folderRules.length &&
    request.folderRules.every((rule, i) => {
      const other = stored.folderRules[i]!;
      const value = canonicalRuleValue(rule);
      return rule.kind === other.kind && rule.enabled === other.enabled && rule.dir === other.dir &&
        value !== null && value === canonicalRuleValue(other);
    });
  if (key === 'startWindow') return sameTime(request.startWindow, stored.startWindow);
  if (key === 'speedWindow') return sameTime(request.speedWindow, stored.speedWindow) &&
    request.speedWindow?.capKbps === stored.speedWindow?.capKbps;
  return request[key] === stored[key];
}

export function matchesSettings(request: Settings, stored: Settings): boolean {
  return (Object.keys(request) as (keyof Settings)[]).every(key => sameField(key, request, stored));
}

export function pendingEdits(stored: Settings, request: Settings | null): Partial<Settings> {
  if (!request) return {};
  const edits: Partial<Settings> = { ...request };
  for (const key of Object.keys(request) as (keyof Settings)[]) {
    if (sameField(key, request, stored)) delete edits[key];
  }
  return edits;
}

/** Only edited controls own their values. Incoming Dock updates can change the rest while the drawer is open. */
export function rebaseSettings(latest: Settings, edits: Partial<Settings>): Settings {
  return { ...latest, ...edits };
}

export function clockText(minute: number): string {
  if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) return '';
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
}

export function minuteOfDay(text: string): number {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(text)) return NaN;
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
}

export function windowIssue(value: DailyWindow | SpeedWindow) {
  if (!clockText(value.startMinute)) return 'startMinute';
  if (!clockText(value.endMinute) || value.startMinute === value.endMinute) return 'endMinute';
  if ('capKbps' in value && (!Number.isSafeInteger(value.capKbps) || value.capKbps <= 0)) return 'capKbps';
  return null;
}

export function windowSegments({ startMinute: start, endMinute: end }: DailyWindow): [number, number][] {
  if (start < end) return [[start, end]];
  return end ? [[0, end], [start, 1440]] : [[start, 1440]];
}
