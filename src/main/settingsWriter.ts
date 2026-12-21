import type { Settings } from '../shared/types';

/** Keep in-memory settings behind the atomic write, including when the write throws. */
export function settingsWriter(
  write: (s: Settings) => void,
  publish: (s: Settings) => void,
  refresh: (s: Settings) => void,
): (s: Settings, source?: 'dock') => void {
  return (settings, source) => {
    write(settings);
    publish(settings);
    if (source !== 'dock') refresh(settings);
  };
}
