import type { Settings } from './types';

/** Local minutes after midnight. The end is exclusive, even across midnight. */
export interface DailyWindow {
  startMinute: number;
  endMinute: number;
}

export interface SpeedWindow extends DailyWindow {
  capKbps: number;
}

export function inWindow({ startMinute, endMinute }: DailyWindow, minute: number): boolean {
  return startMinute <= endMinute
    ? startMinute <= minute && minute < endMinute
    : startMinute <= minute || minute < endMinute;
}

export function effectiveCap(base: number, window: SpeedWindow | null, minute: number): number {
  if (!window || !inWindow(window, minute)) return base;
  return base === 0 ? window.capKbps : Math.min(base, window.capKbps);
}

export function scheduleStatus(
  { speedLimitKbps, speedWindow, startWindow }: Pick<Settings, 'speedLimitKbps' | 'speedWindow' | 'startWindow'>,
  minute: number,
) {
  return {
    active: !!speedWindow && inWindow(speedWindow, minute),
    effectiveKbps: effectiveCap(speedLimitKbps, speedWindow, minute),
    startsAllowed: !startWindow || inWindow(startWindow, minute),
  };
}
