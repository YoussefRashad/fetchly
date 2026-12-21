import { expect, it } from 'vitest';
import { formatHint, hostPositions, parsePaste, restoreSkipped, selectRows, skipRow, toggleRow, type PasteRow } from '../../src/renderer/src/model/smartPaste';

it('only exposes a known file type from the path, never the name, user info, query or fragment', () => {
  const links = rows([
    'https://example.test/private/movie.Mp4?name=.zip#photo.jpg',
    'https://example.test/private/talk.m4a',
    'https://example.test/archive.zip',
    'https://example.test/archive.zip?x=1',
    'https://example.test/a?file=.mp4',
    'https://example.test/a#file.zip',
    'https://example.test/file.secret',
    'https://example.test/part.zip/next',
    'https://user@example.test/part.zip',
    'not-a-link.zip',
  ].join('\n'));
  expect(links.map(formatHint)).toEqual(['MP4', 'M4A', 'ZIP', 'ZIP', '', '', '', '', '', '']);
});

const a = 'https://example.test/a';
const b = 'https://example.test/b';
const empty = { jobs: [], groups: [] };
function rows(text: string, previous?: PasteRow[]) {
  const result = parsePaste(text, empty, previous);
  if (!result.ok) throw Error('Expected a review');
  return result.rows;
}

it('numbers distinct links per displayed host including query-only differences, reusing the original number for repeats', () => {
  const other = 'https://other.test/clip';
  const single = 'https://single.test/clip';
  const input = rows([a, '', other, a + '?q=1', a, 'invalid', single, single,
    'https://EXAMPLE.test/a?q=2', other + '#2'].join('\n'));
  const positions = hostPositions(input);
  expect(input.map(row => positions.get(row.line))).toEqual([
    { index: 1, total: 3 }, { index: 1, total: 2 }, { index: 2, total: 3 },
    { index: 1, total: 3 }, undefined, undefined, undefined,
    { index: 3, total: 3 }, { index: 2, total: 2 },
  ]);
});

it('keeps host numbering when links are skipped or deselected and recalculates it on editing', () => {
  const input = rows([a, b, a + '?new'].join('\n'));
  const changed = [skipRow(input[0]!), toggleRow(input[1]!), input[2]!];
  expect(hostPositions(changed)).toEqual(hostPositions(input));
  const edited = rows([b, b, a].join('\n'), changed);
  const positions = hostPositions(edited);
  expect(positions.get(1)).toEqual({ index: 1, total: 2 });
  expect(positions.get(2)).toEqual({ index: 1, total: 2 });
  expect(positions.get(3)).toEqual({ index: 2, total: 2 });
});

it('keeps original positions for eight eligible links beside invalid, repeated and existing links', () => {
  const unique = Array.from({ length: 9 }, (_, i) => a + i);
  const result = parsePaste(['', ...unique, 'note', a + 3, a + 4].join('\r\n'), { jobs: [{ url: a + 8 }], groups: [] });
  expect(result.ok && result.rows.filter((r) => r.selected).map((r) => r.url)).toEqual(unique.slice(0, 8));
  expect(result.ok && result.rows.slice(-4).map((r) => [r.line, r.status])).toEqual([
    [10, 'known'],
    [11, 'invalid'],
    [12, 'repeat'],
    [13, 'repeat'],
  ]);
  expect(result.ok && result.rows.slice(-2).map((r) => r.repeatedLine)).toEqual([5, 6]);
});

it('limits nonempty lines before deduplication, strips URI comments only for URI lists', () => {
  const lines = (' \r ' + a + '\n').repeat(50);
  expect(rows(lines)).toHaveLength(50);
  expect(parsePaste(lines + 'note', empty)).toEqual({ ok: false, reason: 'limit' });
  expect(parsePaste('\r\n  \r', empty)).toEqual({ ok: false, reason: 'empty' });
  expect(parsePaste('#comment\r\n' + a, empty, [], true)).toMatchObject({ rows: [{ line: 2, url: a }] });
  expect(rows('#comment\r' + a)).toHaveLength(2);
});

it('counts bytes before stripping comments or trimming', () => {
  const exact = '#' + 'é'.repeat(32762) + '\nhttps://ab';
  expect(parsePaste(exact, empty, [], true).ok).toBe(true);
  expect(parsePaste(exact + ' ', empty, [], true)).toEqual({ ok: false, reason: 'limit' });
});

it.each([
  'http:example.test',
  'http:/example.test',
  'http:///example.test',
  'https://@host',
  'http://:pw@host',
  'https://user@host',
  'file:///bad',
  'https://?a',
  'https://example.test:99999',
  'https://host/a b',
  a + '\\b',
  a + '\u0000b',
  a + '\u0085b',
  a + '\u202Eb',
  a + '\u200bb',
  a + '\tb',
])('does not let URL recovery accept %j', (value) => {
  expect(rows(value)[0]).toMatchObject({ status: 'invalid', host: null, selected: false });
});

it('compares raw strings, never canonicalizes URLs or coalesces links sharing a host', () => {
  const input = [a, a + '#x', a + '?x=y', a + '?y=x', a + '%41', a + 'A', a.toUpperCase(), a + '?x=@a'];
  expect(
    rows(' ' + input.join(' \r \r\n') + ' ')
      .filter((r) => r.selected)
      .map((r) => r.url),
  ).toEqual(input);
});

it('respects explicit known overrides, choices, skips and successes only for first occurrences', () => {
  const parsed = parsePaste([a, b, a, 'note'].join('\n'), { jobs: [], groups: [{ url: a }] });
  if (!parsed.ok) throw Error();
  expect(selectRows(parsed.rows, true).map((r) => r.selected)).toEqual([false, true, false, false]);
  expect(selectRows(parsed.rows, false).map((r) => r.selected)).toEqual([false, false, false, false]);
  const changed = parsed.rows.map((r) => ({ ...r, selected: r.line === 1 }));
  const edited = parsePaste([b, a, a].join('\n'), { jobs: [], groups: [{ url: a }] }, changed);
  expect(edited.ok && edited.rows.map((r) => r.selected)).toEqual([false, true, false]);
  const finished: PasteRow[] = [
    { ...changed[0]!, selected: false, status: 'added' },
    { ...changed[1]!, status: 'skipped' },
  ];
  expect(rows([b, a, a].join('\n'), finished).map((r) => r.status)).toEqual(['skipped', 'added', 'repeat']);
  expect(selectRows(rows('bad'), true)[0]?.selected).toBe(false);
});

it('selects three skipped links again beside a repeated and invalid line', () => {
  const skipped = rows([a, b, a + '3', b, 'not a link'].join('\n')).map((row): PasteRow =>
    row.selected ? skipRow(row) : row,
  );
  expect(selectRows(skipped, true).map(row => [row.status, row.selected])).toEqual([
    ['ready', true], ['ready', true], ['ready', true], ['repeat', false], ['invalid', false],
  ]);
  expect(selectRows(skipped, false)).toEqual(skipped);
});

it('restores only skipped rows and keeps playlist choices, manual deselections and held links', () => {
  const playlist = { entries: [], selected: new Set([1]), changed: false };
  const skipped = rows([a, b, a + '3', a + '4'].join('\n'));
  Object.assign(skipped[0]!, { status: 'skipped', selected: false, playlist });
  skipped[1]!.selected = false;
  Object.assign(skipped[2]!, { status: 'added', selected: false });
  Object.assign(skipped[3]!, { status: 'skipped', selected: false });
  const held = new Set([a + '4']);
  expect(restoreSkipped(skipped, held)).toEqual([
    { ...skipped[0], status: 'ready', selected: true }, ...skipped.slice(1),
  ]);
  expect(selectRows(skipped, true, held).map(row => row.selected)).toEqual([true, true, false, false]);
});

it('restoring an unconfirmed or previously listed row never opts in on behalf of the user', () => {
  const [uncertain, known] = rows([a, b].join('\n'));
  const skipped = [skipRow({ ...uncertain!, status: 'uncertain' }), skipRow({ ...known!, status: 'known' })];
  expect(selectRows(skipped, true)).toEqual(skipped);
  expect(restoreSkipped(skipped, new Set()).map(row => [row.status, row.selected])).toEqual([
    ['uncertain', false], ['known', false],
  ]);
});

it('supports explicit known opt-in, keeps failed retry, and blocks unconfirmed rows', () => {
  const link = rows(a)[0]!;
  expect(toggleRow(skipRow({ ...link, status: 'known' }))).toMatchObject({ status: 'known', selected: true });
  expect(toggleRow(skipRow({ ...link, status: 'failed' }))).toMatchObject({ status: 'failed', selected: true });
  const uncertain = skipRow({ ...link, status: 'uncertain' });
  expect(toggleRow(uncertain)).toEqual(uncertain);
  for (const status of ['added', 'invalid', 'repeat', 'uncertain'] as const) {
    expect(toggleRow({ ...link, selected: false, status }).selected).toBe(false);
  }
});

it('retains playlist choices only on the first occurrence of the exact link', () => {
  const old = rows(a);
  old[0]!.playlist = { entries: [{ index: 1, url: b, unavailable: false }], selected: new Set(), changed: false };
  const edited = rows([a + '#diff', a, a].join('\r'), old);
  expect(edited.map((row) => row.playlist?.selected)).toEqual([undefined, new Set(), undefined]);
  const match = parsePaste(a, { jobs: [{ url: a }], groups: [] }, old);
  expect(match.ok && match.rows[0]).toMatchObject({ status: 'known', selected: false, playlist: old[0]!.playlist });
});
