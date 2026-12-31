import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shellStrings } from '../src/main/shellStrings';
import { finishedMessage, startupNotice, trayTooltip } from '../src/main/shellText';
import { makeJob } from './helpers';

describe('finishedMessage', () => {
  it('announces a finished download by its title', () => {
    expect(finishedMessage({ kind: 'job', title: 'Talk', failed: 0, skipped: 0 })).toEqual({ title: 'Download finished', body: 'Talk' });
  });

  it('announces a failed download', () => {
    expect(finishedMessage({ kind: 'job', title: 'Talk', failed: 1, skipped: 0 })).toEqual({ title: 'Download failed', body: 'Talk' });
  });

  it('announces a skipped download', () => {
    expect(finishedMessage({ kind: 'job', title: 'Talk', failed: 0, skipped: 1 })).toEqual({ title: 'Download skipped', body: 'Talk' });
  });

  it('announces a clean playlist without counts', () => {
    expect(finishedMessage({ kind: 'group', title: 'Course', failed: 0, skipped: 0 })).toEqual({ title: 'Playlist finished', body: 'Course' });
  });

  it('adds only the counts that are not zero', () => {
    expect(finishedMessage({ kind: 'group', title: 'Course', failed: 2, skipped: 1 }).body).toBe('Course · 2 failed · 1 skipped');
    expect(finishedMessage({ kind: 'group', title: 'Course', failed: 0, skipped: 3 }).body).toBe('Course · 3 skipped');
    expect(finishedMessage({ kind: 'group', title: 'Course', failed: 1, skipped: 0 }).body).toBe('Course · 1 failed');
  });
});

describe('trayTooltip', () => {
  it('is just the name when nothing is running', () => {
    expect(trayTooltip({ jobs: [makeJob({ state: 'paused' }), makeJob({ state: 'done' })], groups: [] })).toBe('Fetchly');
    expect(trayTooltip({ jobs: [], groups: [] })).toBe('Fetchly');
  });

  it('counts the downloads that are running', () => {
    const jobs = [makeJob({ state: 'downloading' }), makeJob({ state: 'probing' }), makeJob({ state: 'queued' }), makeJob({ state: 'paused' })];
    expect(trayTooltip({ jobs, groups: [] })).toBe('Fetchly · 2 downloading');
  });
});

describe('finishedMessage and trayTooltip in Arabic', () => {
  const isolated = (t: string) => `⁨${t}⁩`;

  it('names a finished, failed or skipped download, with the title isolated', () => {
    expect(finishedMessage({ kind: 'job', title: 'Talk', failed: 0, skipped: 0 }, 'ar')).toEqual({ title: 'اكتمل التنزيل', body: isolated('Talk') });
    expect(finishedMessage({ kind: 'job', title: 'Talk', failed: 1, skipped: 0 }, 'ar')).toEqual({ title: 'فشل التنزيل', body: isolated('Talk') });
    expect(finishedMessage({ kind: 'job', title: 'Talk', failed: 0, skipped: 1 }, 'ar')).toEqual({ title: 'تم تخطي التنزيل', body: isolated('Talk') });
  });

  it('adds only the playlist counts that are not zero', () => {
    expect(finishedMessage({ kind: 'group', title: 'Course', failed: 0, skipped: 0 }, 'ar')).toEqual({ title: 'اكتملت قائمة التشغيل', body: isolated('Course') });
    expect(finishedMessage({ kind: 'group', title: 'Course', failed: 2, skipped: 1 }, 'ar').body).toBe(`${isolated('Course')} · فشل 2 · تم تخطي 1`);
  });

  it('counts the running downloads', () => {
    expect(trayTooltip({ jobs: [], groups: [] }, 'ar')).toBe('Fetchly');
    expect(trayTooltip({ jobs: [makeJob({ state: 'downloading' }), makeJob({ state: 'probing' })], groups: [] }, 'ar')).toBe('Fetchly · 2 قيد التنزيل');
  });

  it('is English when asked for English, and by default', () => {
    const e = { kind: 'group', title: 'Course', failed: 1, skipped: 0 } as const;
    expect(finishedMessage(e, 'en')).toEqual(finishedMessage(e));
    expect(finishedMessage(e)).toEqual({ title: 'Playlist finished', body: 'Course · 1 failed' });
    const s = { jobs: [makeJob({ state: 'downloading' })], groups: [] };
    expect(trayTooltip(s, 'en')).toBe(trayTooltip(s));
    expect(trayTooltip(s)).toBe('Fetchly · 1 downloading');
  });
});

describe('startupNotice', () => {
  it('asks once for a folder in the language active on read, keeping both recovery notices', async () => {
    let language: 'en' | 'ar' = 'en';
    const read = startupNotice(() => language, 'jobs.backup', null, '');
    language = 'ar';
    const message = await read();
    expect(message).toContain(shellStrings('ar').corruptNotice('jobs.backup'));
    expect(message).toContain(shellStrings('ar').pairingNotice(null));
    expect(message).toContain('الإعدادات');
    expect(await read()).toBeNull();
  });

  it.each(['en', 'ar'] as const)('names the old partial files of downloads that start over (%s)', async language => {
    const paths = ['D:\\a.zip', 'D:\\b.zip', 'D:\\c.zip', 'D:\\d.zip', 'D:\\e.zip'];
    const message = await startupNotice(() => language, null, undefined, 'E:\\Media', Promise.resolve(paths))();
    expect(message).toBe(shellStrings(language).startOverNotice(2, ...paths.slice(0, 3)));
    for (const path of paths.slice(0, 3)) expect(message).toContain(path);
    expect(message).not.toContain('d.zip');
    expect(message).toContain('+2');
  });

  it('explains how to set a missing folder and stays silent for a configured one', async () => {
    expect(await startupNotice(() => 'en', null, undefined, '')()).toContain('Settings');
    expect(await startupNotice(() => 'en', null, undefined, 'E:\\Media')()).toBeNull();
  });
});

describe('shellStrings', () => {
  const path = 'C:\\Users\\me\\AppData\\Roaming\\fetchly\\jobs.json.corrupt-1';

  it('words the start-up notice as before in English', () => {
    expect(shellStrings('en').corruptNotice(path)).toBe(`The saved download list could not be read and was set aside as ${path}. The list starts empty.`);
  });

  it('isolates the path and the file name inside Arabic sentences', () => {
    expect(shellStrings('ar').corruptNotice(path)).toContain(`\u2068${path}\u2069`);
    expect(shellStrings('ar').runnableMessage('setup.exe')).toContain('\u2068setup.exe\u2069');
    expect(shellStrings('en').runnableMessage('setup.exe')).toBe('"setup.exe" can run a program or change this PC when it is opened.');
  });

  it('words the pairing-file notice as A1 did in English, and isolates its path in Arabic', () => {
    const aside = 'C:\\Users\\me\\AppData\\Roaming\\fetchly\\pairing.json.corrupt-1';
    expect(shellStrings('en').pairingNotice(aside)).toBe(
      `The list of paired browsers could not be read and was set aside as ${aside}. Pair your browsers again.`,
    );
    expect(shellStrings('en').pairingNotice(null)).toBe('The list of paired browsers could not be read. Pair your browsers again.');
    expect(shellStrings('ar').pairingNotice(aside)).toContain(`\u2068${aside}\u2069`);
    expect(shellStrings('ar').pairingNotice(null)).not.toContain('\u2068');
  });

  it('words the port-change dialog as A1 did in English, with one or several browsers', () => {
    const en = shellStrings('en');
    expect([en.portChangeTitle, en.portChangeDetail, en.portChangeConfirm, en.portChangeCancel]).toEqual([
      'Change the port?',
      'Each browser has to be paired again on the new port.',
      'Change port',
      'Cancel',
    ]);
    expect(en.portChangeMessage(1)).toBe('Changing the port removes the paired browser.');
    expect(en.portChangeMessage(3)).toBe('Changing the port removes all 3 paired browsers.');
    const ar = shellStrings('ar');
    expect(ar.portChangeMessage(1)).not.toBe(ar.portChangeMessage(3));
    expect(ar.portChangeMessage(3)).toContain('3');
  });
});

describe('Windows identity', () => {
  const source = (file: string) => readFileSync(file, 'utf8');

  it('shares a single PNG between the portable executable, window and tray', () => {
    const config = source('electron-builder.yml');
    const main = source('src/main/index.ts');
    const shell = source('src/main/shell.ts');
    expect(config).toContain('icon: src/main/fetchly.png');
    expect(main).toContain("import appIcon from './fetchly.png?asset'");
    expect(main).toMatch(/new BrowserWindow\(\{[^}]*icon: appIcon,/u);
    expect(shell).toContain("import appIcon from './fetchly.png?asset'");
    expect(shell).toContain('new Tray(appIcon)');
    expect(shell).toContain('icon: appIcon');
    const png = readFileSync('src/main/fetchly.png');
    expect(png.subarray(0, 8).toString('hex')).toEqual('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(256);
    expect(png.readUInt32BE(20)).toBe(256);
    expect(png[25]).toBe(6); // RGBA
  });

  it('uses the packager app ID before acquiring the instance lock', () => {
    const appId = /^appId: (\S+)/mu.exec(source('electron-builder.yml'))?.[1];
    expect(appId).toBeTruthy();
    const start = source('src/main/index.ts').split('app.requestSingleInstanceLock')[0];
    expect(start).toContain(`app.setAppUserModelId('${appId}')`);
  });
});
