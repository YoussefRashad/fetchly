// Plan 2026-12-30, phase 2: what the one field offers for its text, and that a result never changes a transfer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queueCommands } from '../../src/renderer/src/components/queueCommands';
import { readOmnibox } from '../../src/renderer/src/model/omnibox';
import { fieldResults, type Choice } from '../../src/renderer/src/model/omniboxResults';
import { checkDraft, typeDraft, editDraft, editKind, endSearch, settleDraft, type UrlDraft } from '../../src/renderer/src/model/urlDraft';
import type { ListItem } from '../../src/renderer/src/rows';
import { setLanguage } from '../../src/renderer/src/strings';
import type { Group, Job } from '../../src/shared/types';

const job = (id: string, title: string, groupId: string | null = null) => ({ id, title, fileName: null, groupId, state: 'done' }) as Job;
const single = (id: string, title: string): ListItem => ({ kind: 'job', job: job(id, title) });
const playlist = (id: string, title: string, names: string[]): ListItem => {
  const members = names.map((name, i) => job(id + i, name, id));
  return { kind: 'group', group: { id, title } as Group, members, visible: members };
};

function commands(state: Partial<Parameters<typeof queueCommands>[0]['state']> = {}) {
  const spy = { settings: vi.fn(), view: vi.fn(), filter: vi.fn(), insights: vi.fn(), dock: vi.fn(),
    saved: vi.fn(), review: vi.fn(), tool: vi.fn(), motion: vi.fn(), sound: vi.fn() };
  return { spy, list: queueCommands({ ...spy, state: { resume: false, view: 'pulse', failed: false, motion: true, sound: false, ...state } }) };
}

function results(text: string, items: ListItem[] = [], more: Partial<Parameters<typeof fieldResults>[0]> = {}) {
  return fieldResults({ intent: readOmnibox(text, () => false), items, commands: commands().list, kept: null, held: false, checking: false, ...more });
}
const name = (choice: Choice) => choice.kind === 'job' ? choice.job.id : choice.kind === 'group' ? choice.id
  : choice.kind === 'command' ? choice.command.id : choice.kind;
const names = (sections: ReturnType<typeof results>) => sections.map(section => [section.name, section.choices.map(name)]);

describe('the results of the one field', () => {
  afterEach(() => setLanguage('en'));

  it('offers suggestions for an empty field, and failed downloads first when there are any', () => {
    expect(names(results(''))).toEqual([['suggested', ['atlas', 'review', 'find', 'insights', 'dock', 'settings']]]);
    const failed = results('', [], { commands: commands({ failed: true, view: 'atlas' }).list });
    expect(failed[0]?.choices.map(name).slice(0, 2)).toEqual(['filter-failed', 'pulse']);
  });

  it('gives a link one result with the exact address and only the host for its label', () => {
    expect(results('see https://example.org/a?token=1, ok')).toEqual([
      { name: 'link', choices: [{ kind: 'check', url: 'https://example.org/a?token=1', host: 'example.org', held: false }] }]);
    expect(results('https://user:pass@example.org/a')[0]?.choices[0]).toMatchObject({ host: null });
    expect(names(results('https://example.org/a https://example.net/b'))).toEqual([['link', ['review']]]);
    expect(results('ftp://example.org/a')).toEqual([]);
  });

  it('puts downloads before tools, and a playlist found by its name is one result', () => {
    const items = [single('a', 'Settings talk'), playlist('p', 'Settings course', ['One', 'Two']), playlist('q', 'Other', ['My settings', 'Three'])];
    const [downloads, actions] = results('settings', items);
    expect(downloads?.choices.map(name)).toEqual(['a', 'p', 'q0', 'all']);
    // Four rows of the list match: the talk, both items of the course, and one of the other playlist.
    expect(downloads?.choices.at(-1)).toEqual({ kind: 'all', query: 'settings', count: 4 });
    expect(actions?.choices[0]).toMatchObject({ command: { id: 'settings' } });
  });

  it('shows five downloads at most and counts them all', () => {
    const many = Array.from({ length: 40 }, (_, i) => single('n' + i, 'Lesson ' + i));
    const [downloads] = results('lesson', many);
    expect(downloads?.choices).toHaveLength(6);
    expect(downloads?.choices.at(-1)).toMatchObject({ kind: 'all', count: 40 });
    expect(names(results('lesson 39', many))).toEqual([['downloads', ['n39']]]);
  });

  it('finds a tool by either language and by its old name', () => {
    for (const language of ['en', 'ar'] as const) {
      setLanguage(language);
      for (const [text, id] of [['atlas', 'atlas'], ['أطلس', 'atlas'], ['motion', 'motion'], ['صوت', 'sound'], ['smart paste', 'review'], ['مزامنة', 'saved']]) {
        expect(results(text!).flatMap(section => section.choices.map(name)), text).toContain(id);
      }
    }
  });

  it('still finds Motion when Windows turns animation off, and opens Appearance, which says so', () => {
    const { spy } = commands();
    for (const [language, text] of [['en', 'motion'], ['ar', 'الحركة']] as const) {
      setLanguage(language);
      const list = queueCommands({ ...spy, motion: undefined, state: { resume: false, view: 'pulse', failed: false, motion: true, sound: false } });
      const found = results(text, [], { commands: list }).flatMap(section => section.choices)
        .find(choice => choice.kind === 'command' && choice.command.id === 'motion');
      if (found?.kind !== 'command') throw new Error('Motion is not in the results for ' + text);
      expect(found.command.on).toBeUndefined();
      spy.settings.mockClear();
      found.command.run();
      expect(spy.settings).toHaveBeenCalledWith('appearance');
    }
    expect(spy.motion).not.toHaveBeenCalled();
  });

  it('keeps to this screen while a link is checked', () => {
    const running = [...results('', [], { checking: true }), ...results('settings', [], { checking: true }), ...results('dock', [], { checking: true })];
    expect(running.flatMap(section => section.choices.map(name))).toEqual(['atlas']);
    expect(results('https://example.org/a', [], { checking: true })).toEqual([]);
  });

  it('offers the way back to a link that a search was typed over', () => {
    const kept = { host: 'example.org' };
    expect(names(results('nothing like this', [], { kept }))).toEqual([['link', ['back']]]);
  });

  it('runs every command through navigation only: there is no way to a job, a group or a retry', () => {
    const { spy, list } = commands({ failed: true });
    const api = vi.fn();
    vi.stubGlobal('window', { fetchly: new Proxy({}, { get: () => api }) });
    try {
      for (const command of list) command.run();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(api).not.toHaveBeenCalled();
    for (const [key, target] of Object.entries(spy)) expect(target, key).toHaveBeenCalled();
    expect(new Set(list.map(command => command.id)).size).toBe(list.length);
  });
});

describe('a search typed over a link', () => {
  const isLink = (text: string) => readOmnibox(text, () => false).kind === 'link';
  const type = (draft: UrlDraft, text: string, edit: { inputType?: string; data?: string | null } = { data: text }) =>
    typeDraft(draft, text, editKind(draft.text, text, edit), isLink);
  const cut = { inputType: 'deleteContentBackward' };
  const keys = (draft: UrlDraft, text: string) => [...text].reduce((now, key, i) => type(now, text.slice(0, i + 1), { inputType: 'insertText', data: key }), draft);
  const url = 'https://example.org/a';
  const start = editDraft({ text: '', revision: 0, failure: null }, url);

  it('keeps the link through more typing, until the field is cleared or takes another link', () => {
    const search = type(type(start, 'l'), 'lesson');
    expect(search).toMatchObject({ text: 'lesson', kept: { text: url, failure: null } });
    expect(type(search, '')).not.toHaveProperty('kept');
    expect(type(search, 'https://example.net/b')).not.toHaveProperty('kept');
  });

  it('brings the link back with its error, and leaves an empty field when there was no link', () => {
    const failed = settleDraft(start, start.revision, 'rejected');
    const search = type(type(failed, 'l'), 'lesson');
    expect(search.failure).toBeNull();
    expect(endSearch(search)).toEqual({ text: url, revision: search.revision + 1, failure: 'rejected' });
    expect(endSearch(type(editDraft(start, ''), 'lesson'))).toMatchObject({ text: '', failure: null });
  });

  it.each(['history', 'https', 'insights', 'report.pdf', 'h'])('keeps the link when %s is typed over it key by key', text => {
    expect(endSearch(keys(start, text))).toMatchObject({ text: url });
  });

  it('never makes a link of a name on its way, whether typed on or pasted into', () => {
    expect(isLink('report.pd')).toBe(true);
    expect(keys(editDraft(start, ''), 'report.pdf')).not.toHaveProperty('kept');
    expect(type(editDraft(start, 'report.pd'), 'report.pdf', { inputType: 'insertFromPaste', data: null })).not.toHaveProperty('kept');
  });

  it('keeps the link under a pasted search, and takes a pasted link instead of it', () => {
    const paste = { inputType: 'insertFromPaste', data: null };
    expect(type(start, 'lesson', paste)).toMatchObject({ kept: { text: url } });
    expect(type(type(start, 'lesson', paste), 'https://example.net/b', paste)).not.toHaveProperty('kept');
  });

  const paste = { inputType: 'insertFromPaste', data: null }, undo = { inputType: 'historyUndo', data: null };
  const redo = { inputType: 'historyRedo', data: null };

  it('does not keep a link that undo took back', () => {
    const pasted = type(editDraft(start, 'example'), 'example.org', paste);
    expect(isLink(pasted.text)).toBe(true);
    expect(type(pasted, 'example', undo)).not.toHaveProperty('kept');
    // The same when a search was typed over it in between.
    const back = type(type(pasted, 'lesson', paste), 'example.org', undo);
    expect(type(back, 'example', undo)).not.toHaveProperty('kept');
  });

  // "example" is also a part of the link, so the letters do not tell that it replaced the link.
  it.each(['lesson', 'example'])('keeps the link and its error through undo and redo of the search %s', text => {
    const failed = settleDraft(start, start.revision, 'rejected');
    const undone = type(type(failed, text, paste), url, undo);
    expect(undone.text).toBe(url);
    expect(endSearch(type(undone, text, redo))).toMatchObject({ text: url, failure: 'rejected' });
    expect(type(undone, 'https', cut)).not.toHaveProperty('kept');
    // Undo further than the link, then redo all of it.
    const again = type(type(undone, 'lesson', undo), url, redo);
    expect(type(again, 'keynote', redo)).toMatchObject({ kept: { text: url } });
  });

  it('forgets the old link once a new one is checked, also when that check is cancelled', () => {
    const typed = keys(start, 'https://example.net/b');
    expect(typed).toMatchObject({ kept: { text: url } });
    const checked = checkDraft(typed);
    expect(checked).toEqual({ text: typed.text, revision: typed.revision, failure: null });
    expect(type(checked, 'https', cut)).not.toHaveProperty('kept');
  });

  it('does not keep a link that is only being shortened, and an accepted link is gone', () => {
    let draft = start;
    for (let end = url.length - 1; end > 0; end--) draft = type(draft, url.slice(0, end), cut);
    expect(draft).not.toHaveProperty('kept');
    expect(settleDraft(start, start.revision, 'accepted')).toMatchObject({ text: '' });
  });
});
