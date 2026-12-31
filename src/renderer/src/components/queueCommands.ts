import type { Command } from '../model/omniboxResults';
import { S, EN, type Strings } from '../strings';
import { AR } from '../strings.ar';
import type { SettingsSection } from '../model/settingsSection';
import type { Filter } from '../format';
import type { View } from '../model/presentation';
import { RAIL_ENTRIES } from '../frame';

interface Targets {
  settings(section: SettingsSection | null): void;
  view(name: View): void;
  filter(value: Filter): void;
  insights(): void;
  dock(): void;
  saved?: () => void;
  review?: () => void;
  tool(mode: 'find' | 'remote' | 'convert'): void;
  /** Undefined when Windows turns animation off. The result then opens Appearance, which says so. */
  motion?: () => void;
  sound(): void;
  state: { resume: boolean; view: View; failed: boolean; motion: boolean; sound: boolean };
}

// Only expose navigation and review. Work that changes a file or a transfer
// must pass through its normal confirmation, never through a search result.
export function queueCommands(target: Targets): Command[] {
  const { state } = target;
  const commands: Command[] = [];
  function add(id: string, icon: Command['icon'], name: (text: Strings) => string, run: () => void, keywords = '',
    more: Pick<Command, 'leaves' | 'suggested' | 'on'> = { leaves: true }) {
    commands.push({ id, icon, label: name(S), aliases: name(EN) + ' ' + name(AR) + ' ' + keywords, run, ...more });
  }
  const suggested = { leaves: true, suggested: true };
  const filterName = (filter: Filter) => (t: Strings) => t.downloads + ' · ' + t.filters[filter];
  add('filter-failed', 'alert', t => t.omnibox.showFailed, () => target.filter('failed'),
    filterName('failed')(EN) + ' ' + filterName('failed')(AR), { suggested: state.failed });
  for (const view of ['pulse', 'atlas'] as const) {
    add(view, view, t => t[view], () => target.view(view), view === 'atlas' ? 'atlas gallery أطلس معرض' : 'pulse library نبض المكتبة',
      { suggested: view !== state.view });
  }
  if (target.review) add('review', 'stack', t => state.resume ? t.paste.resume : t.omnibox.several, target.review,
    [EN.paste.title, AR.paste.title, 'batch links لصق روابط مجموعة'].join(' '), suggested);
  if (target.saved) add('saved', 'list', t => t.playlistSync.saved, target.saved, 'sync مزامنة');
  add('find', 'globe', t => t.mediaTools.find, () => target.tool('find'), 'page images صور صفحة', suggested);
  add('insights', 'chart', t => t.insights.title, target.insights, 'history statistics سجل إحصائيات', suggested);
  add('dock', 'open', t => t.dockLabel, target.dock, 'mini floating نافذة', suggested);
  add('settings', 'gear', t => t.settingsTitle, () => target.settings(null), '', suggested);
  add('remote', 'film', t => t.mediaTools.remote, () => target.tool('remote'), 'clip قص مقطع');
  add('convert', 'retry', t => t.mediaTools.convert, () => target.tool('convert'), 'convert تصغير تحويل');
  add('appearance', 'palette', t => t.appearance, () => target.settings('appearance'),
    [EN.studio.title, AR.studio.title, EN.studio.pack, AR.studio.pack, 'language theme dark light لون لغة سمة أصوات'].join(' '));
  add('motion', 'motion', t => t.motion, target.motion ?? (() => target.settings('appearance')), 'animation تحريك',
    target.motion ? { on: state.motion } : undefined);
  add('sound', 'sound', t => t.sound, target.sound, 'audio صوت', { on: state.sound });
  add('folders', 'folder', t => t.organize.title, () => target.settings('folders'));
  add('speed', 'pulse', t => t.settingsNav.speed, () => target.settings('speed'));
  add('schedule', 'clock', t => t.scheduler.title, () => target.settings('schedule'));
  add('media', 'film', t => t.settingsNav.media, () => target.settings('media'), 'quality subtitle جودة ترجمة');
  add('browser', 'globe', t => t.browserTitle, () => target.settings('browser'), 'extension pairing إضافة ربط');
  add('updates', 'wrench', t => t.tools, () => target.settings('tools'));
  for (const { filter, icon } of RAIL_ENTRIES) {
    if (filter !== 'failed') add('filter-' + filter, icon, filterName(filter), () => target.filter(filter), '', {});
  }
  return commands;
}
