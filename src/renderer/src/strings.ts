import { ERROR_TEXT, SAVE_FAILED_PREFIX } from '../../shared/errors';
import { fsi, type Lang } from '../../shared/i18n';
import type { BinName, EntryReason, GroupVerb, JobVerb } from '../../shared/types';
import type { GroupImpact } from './model/queueInteraction';
import type { Filter } from './format';
import { dockEN } from './dockStrings';
import { pasteEN } from './pasteStrings';
import { AR } from './strings.ar';

/** One line of the install screen: a tool and what it does. */
type ToolLine = readonly [BinName, string];

/**
 * English text of the window. `S` holds the text of the language in use; read it inside
 * functions only, never into a module-level constant, or the text stays in the old language.
 */
export const EN = {
  appName: 'Fetchly',
  dock: dockEN, paste: pasteEN,
  dockSaveBusy: 'Settings are being saved. Try again shortly.',
  dockSaveFailed: 'The speed limit could not be saved.',
  dockApplyFailed: 'Saved the limit. Some downloads may still use the previous speed.',
  dockReadBack: 'The response was lost. Check the current speed limit in Settings.',
  dockReadFailed: 'Couldn’t confirm the speed limit. Refresh settings before editing.',
  dockReadRetry: 'Refresh settings',
  view: 'Queue view', pulse: 'Pulse', atlas: 'Atlas', downloads: 'Downloads',
  motion: 'Motion effects', osMotion: 'Motion disabled by your system',
  sound: 'Sound effects', retrySound: 'Sound unavailable. Try again.',
  globalSpeed: 'Total speed',
  urlPlaceholder: 'Paste a video, playlist or file link',
  add: 'Add',
  preferredQuality: 'Preferred quality',
  checkingFormats: 'Looking for video formats…',
  checkingSlow: 'Still waiting for the site. You can cancel and keep the link.',
  checking: 'Checking…',
  settings: 'Settings',
  dockLabel: 'Dock',
  motionLabel: 'Motion', soundLabel: 'Sound',
  motionOn: 'Motion on', motionOff: 'Motion off',
  soundOn: 'Sound on', soundOff: 'Sound off',
  etaLeft: 'left',
  stopCheck: 'Stop check',
  emptyTitle: 'Nothing here yet',
  emptyHint: 'Paste a link above to start a download.',
  emptyFilter: 'No downloads match this filter.',
  downloadingFilterHint: 'Includes queued downloads. The speed summary counts active transfers only.',
  filters: { all: 'All', downloading: 'Downloading', paused: 'Paused', done: 'Done', failed: 'Failed' } satisfies Record<Filter, string>,
  verbs: {
    pause: 'Pause',
    resume: 'Resume',
    cancel: 'Cancel',
    retry: 'Retry',
    remove: 'Remove from list',
    removeWithFile: 'Delete file',
  } satisfies Record<JobVerb, string>,
  groupVerbs: { pause: 'Pause all', resume: 'Resume all', cancel: 'Cancel all' } satisfies Record<GroupVerb, string>,
  openFile: 'Open',
  openFolder: 'Open folder',
  confirmCancel: (name: string, dir: string) => `Cancel “${fsi(name)}”? What was downloaded so far will be deleted.\n${fsi(dir)}`,
  commandFailed: 'Couldn’t complete this action. Try again.',
  startupFailed: 'Couldn’t load Fetchly. Try again.',
  startupNoticeFailed: 'Couldn’t check for startup warnings.',
  groupScope: (v: GroupImpact) => `Showing ${v.displayed} of ${v.total} · ${v.matched} ${v.matched === 1 ? 'matches' : 'match'} the filter · Actions apply to the whole playlist`,
  resumeScope: (v: GroupImpact) => `${v.eligible} ready to resume · ${v.interrupted} waiting for a safety check`,
  confirmCancelGroup: (title: string, v: GroupImpact) =>
    (v.total === 1 ? `Remove the only item in “${fsi(title)}” from the list?\n\n` : `Remove all ${v.total} items in “${fsi(title)}” from the list?\n\n`) +
    `${v.displayed} shown · ${v.matched} ${v.matched === 1 ? 'matches' : 'match'} the filter · ${v.hiddenUnfinished} unfinished ${v.hiddenUnfinished === 1 ? 'item' : 'items'} hidden.\n` +
    `Finished files are kept. Skipped items only leave the list.` +
    (v.cleanupCandidates ? `\nPartial files may be deleted for ${v.cleanupCandidates} ${v.cleanupCandidates === 1 ? 'item' : 'items'}, including failed downloads (${v.hiddenCleanupCandidates} hidden).` : ''),
  deleteFile: {
    title: 'Delete file from disk?',
    warning: 'This permanently deletes the file and removes it from your downloads list.',
    folder: 'Folder',
  },
  items: (done: number, total: number) => `${done} / ${total}`,
  /** Formats the date-added column (Western digits in both languages). */
  dateLocale: 'en-GB',
  /** The list's column headings; the actions column has none. */
  columns: {
    name: 'File name',
    quality: 'Quality',
    size: 'Size',
    speed: 'Speed',
    timeLeft: 'Time left',
    added: 'Added',
  },
  /** A row's lanes: each lane's label, and the words of its accessible text. */
  lanes: {
    video: 'Video',
    audio: 'Audio',
    file: 'File',
    part: 'Current stream',
    merge: 'Merging',
    finish: 'Finishing',
    connections: (n: number) => `Connections: ${n}`,
    parts: (done: number, total: number) => `Parts complete: ${done} of ${total}`,
    waiting: 'waiting',
    complete: 'complete',
    notStarted: 'not started',
    sizeUnknown: 'size not known',
  },
  /** A playlist head: the skipped count in its status, and the name and text of its progress lane. */
  group: {
    skipped: (n: number) => `${n} skipped`,
    progress: 'Finished items',
    progressText: (done: number, total: number) => `${done} of ${total}`,
  },
  /** The in-app completion toast; the words match main's notification (shellStrings). */
  toast: {
    showInQueue: 'Show in queue',
    jobDone: 'Download finished',
    groupDone: 'Playlist finished',
    failed: (n: number) => `${n} failed`,
    skipped: (n: number) => `${n} skipped`,
    dismiss: 'Dismiss',
  },
  /** Joins the parts of a lane's accessible text. */
  listSeparator: ', ',
  status: {
    queued: 'queued',
    starting: 'starting…',
    downloading: 'downloading',
    finishing: 'finishing…',
    done: 'done',
    failed: 'failed',
    failedWith: (reason: string) => `failed: ${reason}`,
    skipped: 'skipped',
    skippedWith: (reason: string) => `skipped: ${reason}`,
    paused: 'paused',
    pausedAt: (pct: number) => `paused ${pct}%`,
    cannotResume: 'cannot resume',
    waitingForCheck: 'waiting for a check',
    retrying: (attempt: number, max: number) => `retrying (${attempt}/${max})`,
  },
  /** Every reason the main process gives a failed or skipped job, and every fixed reason of the link probe, by its English text. */
  reasons: {
    protected: 'protected',
    'login required': 'login required',
    'unavailable in region': 'unavailable in region',
    private: 'private',
    removed: 'removed',
    unavailable: 'unavailable',
    'disk full': 'disk full',
    'network error': 'network error',
    'cannot write to folder': 'cannot write to folder',
    'unsupported site': 'unsupported site',
    'download failed': 'download failed',
    'finished without a file': 'finished without a file',
    'not a file download': 'not a file download',
    'not a media download': 'not a media download',
    'yt-dlp is not installed': 'yt-dlp is not installed',
    'timed out reading the link': 'timed out reading the link',
    'could not read the video information': 'could not read the video information',
    'file not found on server': 'file not found on server',
    'file already exists': 'file already exists',
    'download was removed': 'download was removed',
    'the download service stopped': 'the download service stopped',
    'the download service is not running': 'the download service is not running',
    'the sign-in sent with this link was not kept; send it again from the browser':
      'the sign-in sent with this link was not kept; send it again from the browser',
    'could not start the download': 'could not start the download',
    "Fetchly cannot use this download's folder; add the link again and choose a folder":
      "Fetchly cannot use this download's folder; add the link again and choose a folder",
    'download failed (details hidden because a sign-in was used)': 'download failed (details hidden because a sign-in was used)',
    'playlists behind a sign-in need Use my login for this site': 'playlists behind a sign-in need Use my login for this site',
    'This link from the browser is no longer open. Send it again from the browser.':
      'This link from the browser is no longer open. Send it again from the browser.',
    'could not reach the server': 'could not reach the server',
    'this link is a web page, not a file': 'this link is a web page, not a file',
    'yt-dlp stopped before it could read the link. Try again.': 'yt-dlp stopped before it could read the link. Try again.',
  },
  /**
   * The text of every error code that is not a reason (src/shared/errors.ts; English: the very values of ERROR_TEXT),
   * and three texts that are not codes: `other` (a text with no translation, shown as it came), `saveFailed` (the
   * save error of the download list) and `serverAnswered` (a link-probe reason; `n` is the digits as they came).
   */
  errors: {
    ...ERROR_TEXT,
    other: (text: string) => text,
    saveFailed: (detail: string) => `${SAVE_FAILED_PREFIX}${detail}`,
    serverAnswered: (n: string) => `server answered ${n}`,
  },
  size: {
    mediaHint: 'Size of the current stream. Video and audio download separately.',
  },
  /** The quality column's word for "best available". */
  qualityBestShort: 'best',

  addTitle: 'Add download',
  quality: 'Quality',
  qualityBest: 'Best available',
  qualityMax: (h: number) => `Up to ${h}p`,
  qualityAudio: (f: string) => `Audio only (${f})`,
  folder: 'Save to',
  browse: 'Browse…',
  subtitles: 'Subtitles',
  subtitlesHint: 'Language codes separated by commas, for example: ar, en. Leave empty for none.',
  selectAll: 'Select all',
  selectNone: 'Select none',
  selected: (n: number, m: number) => `${n} of ${m} selected`,
  entryReasons: { private: 'private', removed: 'removed', unavailable: 'unavailable' } satisfies Record<EntryReason, string>,
  download: 'Download',
  close: 'Close',
  fileSize: 'Size',
  cannotResume: 'This server does not support resuming. If the download is interrupted it starts again from the beginning.',

  checkAgain: 'Check again',
  saveUnchecked: 'Couldn’t verify the save. Check the stored settings before saving again.',
  saveMatches: 'The save reply was lost. Your current settings match these values.',
  saveDiffers: 'The stored settings differ from this draft. Review your changes before saving again.',
  updateUnchecked: 'Couldn’t confirm the update. Check the installed version before trying again.',
  refreshVersions: 'Refresh versions',
  versionsUnavailable: 'Couldn’t refresh tool versions.',
  versionUnreadable: 'Couldn’t read the version. Check the tool and refresh the list.',
  browserUnavailable: 'Couldn’t refresh browser connections. Checking again…',
  pairingUnchecked: 'Couldn’t confirm the change. Check the browser list before trying again.',
  codeHidden: 'A pairing code may still be active. Cancel it before starting again.',
  settingsTitle: 'Settings',
  appearance: 'Appearance',
  language: 'Language',
  languageSystem: 'System',
  theme: 'Theme',
  appearancePreview: 'Live preview',
  cancelAppearance: 'Cancel changes',
  themePreviewFailed: 'Couldn’t preview this theme. Your saved settings are unchanged.',
  themeSystem: 'System',
  themeLight: 'Light',
  themeDark: 'Dark',
  downloadsSection: 'Downloads',
  downloadDir: 'Download folder',
  askEveryTime: 'Ask where to save every time',
  maxConcurrent: 'Downloads at the same time',
  speedCustom: 'Custom',
  speedValue: 'Custom limit (KB/s)',
  speedInvalid: 'Enter a positive whole number or choose Unlimited.',
  speedLimitHint: 'Changing the limit briefly restarts active video downloads. They resume from where they stopped.',
  autoResume: 'Continue paused downloads when the app starts',
  preferMp4: 'Always save video as mp4 (limits quality to 1080p)',
  defaultQuality: 'Default quality',
  defaultSubtitles: 'Default subtitles',
  save: 'Save',
  serverPort: 'Browser connection port',
  serverPortHint: 'Changing the port removes every paired browser; pair them again afterwards.',
  browserTitle: 'Browser',
  serverListening: (port: number) => `Listening for the browser extension on port ${port}.`,
  serverPortBusy: (port: number) => `Port ${port} is in use by another program. Choose another port and save.`,
  serverChecking: 'Checking the browser connection…',
  pairBrowser: 'Pair a browser',
  pairSaveFirst: 'Save the new port first, then pair.',
  pairEnter: 'Type this in the Fetchly extension popup:',
  pairExpiresIn: (seconds: number) => `Valid for ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
  pairExpired: 'This code has expired. Pair again for a new one.',
  pairCancel: 'Cancel',
  noPairings: 'No browser is paired.',
  pairedAt: (when: string) => `paired ${when}`,
  unpair: 'Unpair',
  pairingsUnsaved: 'Pairing changes are not saved to disk yet',
  tools: 'Updates',
  updates: {
    check: 'Check for updates', checking: 'Checking…', badge: 'Updates available',
    scope: 'Check Fetchly and video support on GitHub. Nothing is installed automatically.',
    current: 'Fetchly is up to date.', empty: 'No stable release yet.', unknown: 'Couldn’t verify the latest Fetchly release.',
    available: (v: string) => 'Fetchly ' + v + ' is available.',
    save: 'Save new Portable…', saving: 'Downloading and verifying…',
    saved: 'Verified and saved. Quit Fetchly before opening the new copy.',
    cancelled: 'No file saved.', exists: 'That file already exists. Choose another folder.',
    unavailable: 'Check again before downloading.', failed: 'Couldn’t verify or save the update. Your copy is unchanged.',
    video: { current: 'Video support is up to date.', available: 'Video support update available.', unknown: 'Couldn’t check video support.' },
    components: 'Update all components', working: 'Updating components…',
    hint: 'For playback or download problems. May download large files. Wait for transfers to finish.',
    maintenance: { updated: 'Component checks finished.', busy: 'Wait for active downloads or updates to finish.',
      failed: 'Some components couldn’t be updated. Check technical details before trying again.' },
  },
  videoUpdateHint: 'If video links stop working, install the latest video support files.',
  missingComponents: 'Some download components are missing. See technical details.',
  technicalDetails: 'Technical details',
  notInstalled: 'not installed',
  updateVideo: 'Update video support',
  updating: 'Updating…',
  videoUpdated: 'Video support is ready.',

  installTitle: 'One-time setup',
  installBody:
    'Fetchly needs three free tools to download. They are fetched from their official GitHub release pages into the app’s own data folder, and yt-dlp and ffmpeg are checked against their published checksums; aria2 is checked against a checksum built into Fetchly.',
  installTools: [
    ['yt-dlp', 'reads video sites and downloads the streams'],
    ['ffmpeg', 'joins the video and audio into one file'],
    ['aria2c', 'downloads ordinary files over several connections'],
  ] as readonly [ToolLine, ToolLine, ToolLine],
  installProgress: (name: string) => `${name} download progress`,
  install: 'Install',
  installing: 'Installing…',
  retryInstall: 'Try again',
  installUnconfirmed: 'Couldn’t confirm installation. You can try again.',

  portBusyBanner: (port: number) => `port ${port} is in use; change it in Settings`,
  cutOffBanner:
    'Some downloads were cut off and Fetchly could not check that their old processes are gone. End yt-dlp, ffmpeg and aria2c in Task Manager, then confirm.',
  retry: 'Retry',
  theyAreGone: 'They are gone',
  confirmStraysGone: 'Are yt-dlp, ffmpeg and aria2c no longer listed in Task Manager? The cut-off downloads can then be resumed.',

  /** The rail: its landmark name, the filters' group name, and each filter's count as its description. */
  railLabel: 'Filters and settings',
  filterGroup: 'Filter downloads',
  railCount: (n: number) => `Downloads: ${n}`,
  /** The summary strip: its name, the four labels and their hints. */
  expandDashboard: 'Expand dashboard',
  collapseDashboard: 'Collapse dashboard',
  moreActions: 'More actions',
  actionHints: {
    openFolder: 'Show the download in its folder',
    openFile: 'Open the downloaded file',
    pause: 'Pause this download and keep its progress',
    resume: 'Continue this download',
    retry: 'Try this download again',
    more: 'All file actions (Shift+F10)',
    moreWithCancel: 'Cancel download and other actions (Shift+F10)',
  },
  summaryTitle: 'Summary',
  summary: {
    speed: 'Speed',
    active: 'Downloading',
    remaining: 'Remaining',
    eta: 'At total speed',
  },
  summaryUnits: { hours: 'h', minutes: 'm', seconds: 's' },
  summaryHints: {
    speed: 'Total speed of the downloads running now.',
    active: 'Downloads that are starting, downloading or finishing. Queued ones are not counted.',
    remaining: 'Left to download in running and queued downloads whose size is known. ~ means the figure is approximate.',
    eta: 'Known bytes left in active downloads divided by their combined speed. A slower file may take longer. Queued downloads are excluded.',
  },
  /** Read by a screen reader in place of "~" and of "—". */
  about: 'about',
  notKnown: 'not known',
  openSettings: 'Open settings',
  showAll: 'Show all',
};

export type Strings = typeof EN;

/** The text in use; setLanguage swaps it. */
export const S: Strings = { ...EN };

/** Puts the text of `lang` into S. EN and AR themselves are never changed. */
export function setLanguage(lang: Lang): void {
  Object.assign(S, lang === 'ar' ? AR : EN);
}
