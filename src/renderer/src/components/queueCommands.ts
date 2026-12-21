import type { Command } from './CommandPalette';
import { S, EN, type Strings } from '../strings';
import { AR } from '../strings.ar';
import type { SettingsSection } from '../model/settingsSection';
import type { Filter } from '../format';
import type { View } from '../model/presentation';
import { RAIL_ENTRIES } from '../frame';

interface Targets {
  settings(section: SettingsSection | null): void;
  view(name: View): void;
  library(): void;
  filter(value: Filter): void;
  insights(): void;
  dock(): void;
  link(): void;
  saved?: () => void;
  review?: () => void;
  tool(mode: 'find' | 'remote' | 'convert'): void;
  resume: boolean;
}

// Only expose navigation and review. Work that changes a file or a transfer
// must pass through its normal confirmation, never through a search result.
export function queueCommands(target: Targets): Command[] {
  const commands: Command[] = [];
  function add(id: string, icon: Command['icon'], name: (text: Strings) => string, run: () => void, keywords = '') {
    commands.push({ id, icon, label: name(S), aliases: name(EN) + ' ' + name(AR) + ' ' + keywords, run });
  }
  add('link', 'link', t => t.commands.link, target.link, 'url add paste لصق إضافة رابط');
  if (target.review) add('review', 'stack', t => target.resume ? t.paste.resume : t.paste.title, target.review, 'batch links smart paste لصق روابط مجموعة');
  if (target.saved) add('saved', 'list', t => t.playlistSync.saved, target.saved, 'sync مزامنة');
  add('insights', 'chart', t => t.insights.title, target.insights, 'history statistics سجل إحصائيات');
  add('find', 'globe', t => t.mediaTools.find, () => target.tool('find'), 'page images صور صفحة');
  add('remote', 'film', t => t.mediaTools.remote, () => target.tool('remote'), 'clip قص مقطع');
  add('convert', 'retry', t => t.mediaTools.convert, () => target.tool('convert'), 'convert تصغير تحويل');
  add('dock', 'open', t => t.dockLabel, target.dock, 'mini floating نافذة');
  add('pulse', 'pulse', t => t.pulse, () => target.view('pulse'));
  add('atlas', 'atlas', t => t.atlas, () => target.view('atlas'), 'gallery معرض');
  add('library', 'stack', t => t.mediaTools.library, target.library, 'search بحث');
  add('settings', 'gear', t => t.settingsTitle, () => target.settings(null));
  add('appearance', 'palette', t => t.appearance, () => target.settings('appearance'),
    [EN.studio.title, AR.studio.title, EN.studio.pack, AR.studio.pack, 'language theme dark light لون لغة سمة أصوات'].join(' '));
  add('folders', 'folder', t => t.organize.title, () => target.settings('folders'));
  add('speed', 'pulse', t => t.settingsNav.speed, () => target.settings('speed'));
  add('schedule', 'clock', t => t.scheduler.title, () => target.settings('schedule'));
  add('media', 'film', t => t.settingsNav.media, () => target.settings('media'), 'quality subtitle جودة ترجمة');
  add('browser', 'globe', t => t.browserTitle, () => target.settings('browser'), 'extension pairing إضافة ربط');
  add('updates', 'wrench', t => t.tools, () => target.settings('tools'));
  for (const { filter, icon } of RAIL_ENTRIES) {
    add('filter-' + filter, icon, t => t.downloads + ' · ' + t.filters[filter], () => target.filter(filter));
  }
  return commands;
}
