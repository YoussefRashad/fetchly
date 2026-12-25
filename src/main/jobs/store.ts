import { readFileSync, renameSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { DEFAULT_SERVER_PORT } from '../../shared/protocol';
import type { Job, Settings, Snapshot } from '../../shared/types';
import { writeAtomic } from '../atomicFile';
import { ACTIVE, transition } from './state';
import { normalizeSettings, parseSettings, parseSnapshotFile } from './validate';

// Defined next to the settings parser; still exported here for the existing callers.
export { normalizeSettings };

type Downloads = string | (() => string);

/** A missing known folder must never redirect downloads to the working directory or another drive. */
function defaultDownloadDir(downloads: Downloads): string {
  if (typeof downloads === 'string') return join(downloads, 'Fetchly');
  try {
    const path = downloads();
    // A lone leading slash is absolute to win32, but depends on the current drive.
    if (win32.isAbsolute(path) && win32.parse(path).root.length > 1) return join(path, 'Fetchly');
  } catch {
    // Electron can throw when Windows cannot resolve the Downloads known folder.
  }
  return '';
}

export function DEFAULT_SETTINGS(downloadsDir: string | null): Settings {
  return {
    language: 'system',
    theme: 'system',
    downloadDir: downloadsDir === null ? '' : defaultDownloadDir(downloadsDir),
    askEveryTime: false,
    folderRules: [],
    speedWindow: null,
    startWindow: null,
    maxConcurrent: 3,
    speedLimitKbps: 0,
    autoResumeOnStart: false,
    preferMp4Max1080: false,
    defaultQuality: { kind: 'best' },
    subtitleLangs: [],
    serverPort: DEFAULT_SERVER_PORT,
  };
}

export interface Loaded {
  snapshot: Snapshot;
  settings: Settings;
  /** path of the set-aside jobs file when it could not be read */
  recoveredCorrupt: string | null;
}

export class DownloadListUnavailable extends Error {
  constructor(readonly language: Settings['language']) {
    super('Download list unavailable');
  }
}

export class SettingsUnavailable extends Error {
  constructor() {
    super('Settings unavailable');
  }
}

export class Store {
  private readonly jobsPath: string;
  private readonly settingsPath: string;

  constructor(
    private readonly dataDir: string,
    private readonly downloadsDir: Downloads,
  ) {
    this.jobsPath = join(dataDir, 'jobs.json');
    this.settingsPath = join(dataDir, 'settings.json');
  }

  load(): Loaded {
    // Check access before we can set aside a damaged list or admit jobs without their schedule.
    const settings = this.loadSettings();
    return { settings, ...this.loadSnapshot(settings.language) };
  }

  saveSnapshot(s: Snapshot): void {
    writeAtomic(this.dataDir, this.jobsPath, JSON.stringify({ version: 1, jobs: s.jobs, groups: s.groups }));
  }

  saveSettings(s: Settings): void {
    // The empty folder is a prompt for a choice, never a persisted setting.
    if (!s.downloadDir) throw new Error('Missing download folder');
    writeAtomic(this.dataDir, this.settingsPath, JSON.stringify(normalizeSettings(s), null, 2));
  }

  private loadSnapshot(language: Settings['language']): { snapshot: Snapshot; recoveredCorrupt: string | null } {
    let text: string;
    try {
      text = readFileSync(this.jobsPath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { snapshot: { jobs: [], groups: [] }, recoveredCorrupt: null };
      }
      // A transient read error says nothing about the validity of the stored list.
      throw new DownloadListUnavailable(language);
    }
    try {
      const parsed = parseSnapshotFile(JSON.parse(text));
      if (!parsed) throw new Error('unexpected shape');
      const jobs = parsed.jobs.map((j): Job => {
        // A job that was running when the app last stopped was cut off: its process
        // may still be alive until a check for leftover processes has run.
        if (ACTIVE.has(j.state)) return { ...transition(j, { type: 'interrupt' }), interrupted: true };
        return j.state === 'paused' ? j : { ...j, interrupted: false };
      });
      return { snapshot: { jobs, groups: parsed.groups }, recoveredCorrupt: null };
    } catch {
      const aside = `${this.jobsPath}.corrupt-${Date.now()}`;
      try {
        renameSync(this.jobsPath, aside);
      } catch {
        // Never start a writer over a list we could not preserve.
        throw new DownloadListUnavailable(language);
      }
      return { snapshot: { jobs: [], groups: [] }, recoveredCorrupt: aside };
    }
  }

  private loadSettings(): Settings {
    let text: string | undefined;
    try {
      text = readFileSync(this.settingsPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw new SettingsUnavailable();
    }
    let raw: unknown;
    if (text !== undefined) {
      try {
        raw = JSON.parse(text);
      } catch {
        // Keep the existing defaults policy for malformed JSON.
      }
    }
    // Resolve the Windows default only when no saved folder passed validation.
    const settings = parseSettings(raw, DEFAULT_SETTINGS(null));
    if (!settings.downloadDir) settings.downloadDir = defaultDownloadDir(this.downloadsDir);
    return settings;
  }
}
