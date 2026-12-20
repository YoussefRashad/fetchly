import type { BannerOpens, BannerTone } from './banners';
import type { Filter } from './format';
import type { IconName } from './model/icons';
import type { SettingsSection } from './model/settingsSection';

/**
 * Pure rules of the window frame: the rail, the banners' icons, the Ctrl+L key and the hidden state.
 * No DOM and no React, so a node test can read it.
 */

export interface RailEntry {
  filter: Filter;
  icon: IconName;
}

/** Filter order is shared by both views. The counts include every matching playlist member. */
export const RAIL_ENTRIES: readonly RailEntry[] = [
  { filter: 'all', icon: 'list' },
  { filter: 'downloading', icon: 'download' },
  { filter: 'paused', icon: 'pause' },
  { filter: 'done', icon: 'check' },
  { filter: 'failed', icon: 'alert' },
];

/** The text of a rail count badge: a count that is not finite counts as 0; the floor of the rest, at least 0, capped as '999+'. */
export function countText(n: number): string {
  const m = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  return m <= 999 ? String(m) : '999+';
}

/** The icon of a banner tone, so the tone is not carried by colour alone. */
export function bannerIcon(tone: BannerTone): IconName {
  switch (tone) {
    case 'bad':
      return 'errorCircle';
    case 'warn':
      return 'alert';
  }
}

/** The Settings section a banner's "Open settings" button scrolls to. */
export function sectionForOpens(opens: BannerOpens): SettingsSection {
  switch (opens) {
    case 'settingsBrowser':
      return 'browser';
  }
}

/** The fields of a keyboard event the Ctrl+L rule reads. */
export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
}

/**
 * Ctrl+L, which focuses the link field. Ctrl alone (AltGr reports Ctrl and Alt). The typed letter decides on a Latin
 * layout; on another layout (Arabic) the physical L key does.
 */
export function isFocusLinkKey(e: KeyLike): boolean {
  if (e.isComposing === true) return false;
  if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return false;
  const k = e.key.toLowerCase();
  if (k === 'l') return true;
  if (/^[a-z]$/.test(k)) return false;
  return e.code === 'KeyL';
}

/** True exactly when the page's visibilityState is 'hidden'; an unknown value counts as visible. */
export function isDocumentHidden(visibilityState: string): boolean {
  return visibilityState === 'hidden';
}
