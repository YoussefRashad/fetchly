import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { classifyError, MAX_HEIGHTS, parseLine, parseProbe, ruleIndex } from '../../src/main/ytdlp/parse';

/** A yt-dlp video description whose formats have these heights, in this order. */
const probeJson = (heights: unknown[]): string => JSON.stringify({ title: 'Talk', formats: heights.map((height) => ({ height })) });

it('exposes an exact YouTube channel ID only for a known source', () => {
  const channelId = 'UC' + 'a'.repeat(22);
  const json = JSON.stringify({ channel_id: channelId });
  expect(parseProbe(json, 'https://youtu.be/abc')).toMatchObject({ kind: 'media', channelId });
  expect(parseProbe(json, 'https://other.example/abc')).not.toHaveProperty('channelId');
});

/** The heights of a video probe. */
function heightsOf(json: string): number[] {
  const probe = parseProbe(json);
  if (probe.kind !== 'media') throw new Error('expected a video probe');
  return probe.heights;
}

/** `count` distinct heights 1..count, highest first. */
const top = (count: number, from = count): number[] => Array.from({ length: count }, (_, i) => from - i);

/** 1..count in three orders: rising, falling, and a fixed shuffle (7 and the counts used share no factor). */
const ORDERS = (count: number): [string, number[]][] => [
  ['rising', Array.from({ length: count }, (_, i) => i + 1)],
  ['falling', top(count)],
  ['shuffled', Array.from({ length: count }, (_, i) => ((i * 7) % count) + 1)],
];

/**
 * How many entries the module-level `const RULES = [...]` in `source` (TypeScript text) has. RULES is private to parse.ts
 * and stays so, so the guard reads its source: with the TypeScript parser, not a pattern, so a bracket, a quote or a slash
 * inside a regular expression, a string or a comment is never taken for the array's own. It throws rather than guess when
 * RULES is not a plain array literal of whole entries (no declaration, a spread or a hole in it, another form).
 */
function countRules(source: string): number {
  const file = ts.createSourceFile('parse.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declarations: ts.VariableDeclaration[] = [];
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === 'RULES') declarations.push(declaration);
    }
  }
  if (declarations.length !== 1) throw new Error(`expected one module-level RULES declaration, found ${declarations.length}`);
  const table = declarations[0]!;
  if (!(table.parent.flags & ts.NodeFlags.Const)) throw new Error('RULES must be const');
  let init = table.initializer;
  while (init !== undefined && (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init) || ts.isTypeAssertionExpression(init))) {
    init = init.expression;
  }
  if (init === undefined || !ts.isArrayLiteralExpression(init)) throw new Error('RULES is not an array literal');
  for (const element of init.elements) {
    if (ts.isSpreadElement(element) || ts.isOmittedExpression(element)) throw new Error('RULES has an element that is not a whole entry (a spread or a hole)');
  }
  // Bind only this in-memory file, so local variables named RULES are unrelated. Permit the
  // classifier's reads, and fail closed on mutations or escaping the array through an alias.
  const options: ts.CompilerOptions = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === file.fileName ? file : undefined;
  const checker = ts.createProgram([file.fileName], options, host).getTypeChecker();
  const symbol = checker.getSymbolAtLocation(table.name);
  if (!symbol) throw new Error('Could not bind RULES');
  function checkUse(node: ts.Node): void {
    if (node !== table.name && ts.isIdentifier(node) && node.text === 'RULES' && checker.getSymbolAtLocation(node) === symbol) {
      const use = node.parent;
      if (ts.isForOfStatement(use) && use.expression === node) return;
      if (ts.isPropertyAccessExpression(use) && use.expression === node && ts.isCallExpression(use.parent) &&
        use.parent.expression === use && ['map', 'findIndex'].includes(use.name.text)) return;
      throw new Error('RULES may only be read by the classifier');
    }
    ts.forEachChild(node, checkUse);
  }
  checkUse(file);
  return init.elements.length;
}

describe('parseProbe', () => {
  it('reads a playlist, marking entries that cannot be downloaded', () => {
    const json = JSON.stringify({
      _type: 'playlist',
      title: 'React Course',
      entries: [
        { url: 'https://example.com/v/1', title: 'Intro' },
        { webpage_url: 'https://example.com/v/2', title: 'Setup' },
        null,
        { url: 'https://example.com/v/3', title: '[Private video]' },
        { url: 'https://example.com/v/4', title: '[Deleted video]' },
        { title: 'No link' },
      ],
    });
    expect(parseProbe(json)).toEqual({
      kind: 'playlist',
      title: 'React Course',
      entries: [
        { index: 1, url: 'https://example.com/v/1', title: 'Intro', unavailable: false, reason: null },
        { index: 2, url: 'https://example.com/v/2', title: 'Setup', unavailable: false, reason: null },
        { index: 3, url: '', title: 'Item 3', unavailable: true, reason: 'unavailable' },
        { index: 4, url: 'https://example.com/v/3', title: '[Private video]', unavailable: true, reason: 'private' },
        { index: 5, url: 'https://example.com/v/4', title: '[Deleted video]', unavailable: true, reason: 'removed' },
        { index: 6, url: '', title: 'No link', unavailable: true, reason: 'unavailable' },
      ],
    });
  });

  it('keeps a placeholder for a missing entry at its position', () => {
    const json = JSON.stringify({ _type: 'playlist', title: 'P', entries: [null, { url: 'https://e.com/2', title: 'Two' }] });
    const probe = parseProbe(json);
    expect(probe.kind === 'playlist' && probe.entries).toEqual([
      { index: 1, url: '', title: 'Item 1', unavailable: true, reason: 'unavailable' },
      { index: 2, url: 'https://e.com/2', title: 'Two', unavailable: false, reason: null },
    ]);
  });

  it('keeps a placeholder for an entry that is not an object', () => {
    const json = JSON.stringify({ _type: 'playlist', title: 'P', entries: ['x', 7] });
    const probe = parseProbe(json);
    expect(probe.kind === 'playlist' && probe.entries).toEqual([
      { index: 1, url: '', title: 'Item 1', unavailable: true, reason: 'unavailable' },
      { index: 2, url: '', title: 'Item 2', unavailable: true, reason: 'unavailable' },
    ]);
  });

  it('reads a single video with its distinct heights, highest first', () => {
    const json = JSON.stringify({
      title: 'Talk',
      thumbnail: 'https://example.com/t.jpg',
      formats: [{ height: 720 }, { height: 1080 }, { height: 1080 }, { height: null }, { height: 360 }, {}],
    });
    expect(parseProbe(json)).toEqual({
      kind: 'media',
      title: 'Talk',
      thumbnail: 'https://example.com/t.jpg',
      heights: [1080, 720, 360],
    });
  });

  it('copes with a video that lists no formats, thumbnail or title', () => {
    expect(parseProbe('{}')).toEqual({ kind: 'media', title: 'untitled', thumbnail: null, heights: [] });
  });

  it('gives a playlist with no title or entries a usable shape', () => {
    expect(parseProbe('{"_type":"playlist"}')).toEqual({ kind: 'playlist', title: 'untitled', entries: [] });
  });

  it('throws on output that is not JSON', () => {
    expect(() => parseProbe('not json')).toThrow();
  });

  it('throws on JSON that is not an object', () => {
    expect(() => parseProbe('null')).toThrow();
  });
});

describe('parseProbe returns at most MAX_HEIGHTS heights (B3)', () => {
  it('shares the limit of 100 with the add handler', () => {
    expect(MAX_HEIGHTS).toBe(100);
  });

  it.each([0, 1, 2, 99])('keeps all of %d distinct heights', (count) => {
    expect(heightsOf(probeJson(top(count)))).toEqual(top(count));
  });

  it.each(ORDERS(100))('keeps all of 100 distinct heights, given %s', (_order, heights) => {
    expect(heightsOf(probeJson(heights))).toEqual(top(100));
  });

  it.each(ORDERS(101))('gives 100 of 101 distinct heights, given %s: the maximum first and the lowest dropped', (_order, heights) => {
    const result = heightsOf(probeJson(heights));
    expect(result).toHaveLength(100);
    expect(result[0]).toBe(101);
    expect(result).not.toContain(1);
    expect(result).toEqual(top(100, 101));
  });

  it.each(ORDERS(1000))('gives the highest 100 of 1000 distinct heights, given %s', (_order, heights) => {
    expect(heightsOf(probeJson(heights))).toEqual(top(100, 1000));
  });

  it('counts distinct heights, not formats: 300 formats with 100 heights keep all 100', () => {
    const heights = Array.from({ length: 300 }, (_, i) => (i % 100) + 1);
    expect(heightsOf(probeJson(heights))).toEqual(top(100));
  });

  it('counts distinct heights, not formats: 101 heights listed twice give 100, the maximum first', () => {
    const once = Array.from({ length: 101 }, (_, i) => i + 1);
    expect(heightsOf(probeJson([...once, ...once]))).toEqual(top(100, 101));
  });

  it('does not let formats without a usable height use up the limit', () => {
    const unusable = [null, 0, -5, '720', 'x', true, {}, [], undefined];
    const usable = Array.from({ length: 100 }, (_, i) => ((i * 7) % 100) + 1);
    expect(heightsOf(probeJson([...unusable, ...usable]))).toEqual(top(100));
    expect(heightsOf(probeJson([...usable, ...unusable]))).toEqual(top(100));
  });

  it('keeps the usual short list as it was, highest first', () => {
    expect(heightsOf(probeJson([360, 2160, 720, 1080, 720, 144]))).toEqual([2160, 1080, 720, 360, 144]);
  });

  it('does not cap a playlist: only heights have the limit', () => {
    const entries = Array.from({ length: 150 }, (_, i) => ({ url: `https://example.com/v/${i + 1}`, title: `Part ${i + 1}` }));
    const probe = parseProbe(JSON.stringify({ _type: 'playlist', title: 'Long', entries }));
    expect(probe.kind === 'playlist' && probe.entries).toHaveLength(150);
  });
});

describe('parseLine', () => {
  it('reads a progress line, using the estimate when the total is unknown', () => {
    expect(parseLine('FETCHLY_PROGRESS 1048576 NA 4194304 250000.5 12')).toEqual({
      type: 'progress',
      bytesDone: 1048576,
      bytesTotal: 4194304,
      speed: 250000.5,
      eta: 12,
    });
  });

  it('prefers the exact total over the estimate', () => {
    expect(parseLine('FETCHLY_PROGRESS 10 100 999 5 1')).toMatchObject({ bytesTotal: 100 });
  });

  it('reads a progress line where everything is unknown', () => {
    expect(parseLine('FETCHLY_PROGRESS NA NA NA NA NA')).toEqual({
      type: 'progress',
      bytesDone: 0,
      bytesTotal: null,
      speed: 0,
      eta: null,
    });
  });

  it('rounds a fractional estimate to whole bytes', () => {
    expect(parseLine('FETCHLY_PROGRESS 10 NA 4194304.7 5 1')).toMatchObject({ bytesTotal: 4194305 });
  });

  it('ignores a progress line with missing fields', () => {
    expect(parseLine('FETCHLY_PROGRESS 10 20')).toEqual({ type: 'other' });
  });

  it('reads the final file line, keeping spaces in the path', () => {
    expect(parseLine('FETCHLY_FILE 1080 D:\\Dl\\03 - My Video.mp4')).toEqual({
      type: 'file',
      height: 1080,
      path: 'D:\\Dl\\03 - My Video.mp4',
    });
  });

  it('reads a file line without a height (audio)', () => {
    expect(parseLine('FETCHLY_FILE NA D:\\Dl\\song.mp3')).toEqual({ type: 'file', height: null, path: 'D:\\Dl\\song.mp3' });
  });

  it.each(['FETCHLY_FILE 720 ', 'FETCHLY_FILE NA \r', 'FETCHLY_FILE 720', 'FETCHLY_FILE'])(
    'distinguishes an empty report from no report at all (%j)', line => {
      expect(parseLine(line)).toMatchObject({ type: 'file', path: '' });
    },
  );

  it('tolerates a trailing carriage return', () => {
    expect(parseLine('FETCHLY_FILE 720 D:\\Dl\\a.mp4\r')).toMatchObject({ path: 'D:\\Dl\\a.mp4' });
  });

  it.each(['Merger', 'ExtractAudio', 'VideoRemuxer', 'Merger\r'])('sees the start of %j as merging', (step) => {
    expect(parseLine(`FETCHLY_POST started ${step}`)).toEqual({ type: 'merging' });
  });

  it.each(['started MoveFiles', 'finished Merger', 'started', 'started Merger x'])('does not see %j as merging', (step) => {
    expect(parseLine(`FETCHLY_POST ${step}`)).toEqual({ type: 'other' });
  });

  it('treats anything else as other', () => {
    expect(parseLine('[youtube] Extracting URL')).toEqual({ type: 'other' });
    expect(parseLine('')).toEqual({ type: 'other' });
  });
});

describe('classifyError', () => {
  it.each([
    ['ERROR: [x] 1: This video is DRM protected', 'skipped', 'protected'],
    ['ERROR: [youtube] abc: Private video. Sign in if you have been granted access', 'failed', 'login required'],
    ['ERROR: [youtube] x: Private video', 'skipped', 'private'],
    ['ERROR: [youtube] abc: Video unavailable', 'skipped', 'removed'],
    // F1: the text yt-dlp gave for a removed video inside a playlist.
    ['ERROR: [youtube] zzzzzzzzzz0: This video is unavailable', 'skipped', 'removed'],
    ['ERROR: [youtube] abc: This video is unavailable. Sign in to confirm your age', 'failed', 'login required'],
    ['ERROR: [youtube] abc: Video unavailable. This video is not available in your country', 'skipped', 'unavailable in region'],
    ['ERROR: [youtube] abc: Video unavailable. Sign in, it is not available in your country', 'failed', 'login required'],
    ['ERROR: [youtube] abc: This video is age-restricted', 'failed', 'login required'],
    ['ERROR: [youtube] abc: This video is age restricted and only available on YouTube', 'failed', 'login required'],
    ['ERROR: This video has been removed by the uploader', 'skipped', 'removed'],
    ['ERROR: The account associated with this video has been terminated', 'skipped', 'removed'],
    ['ERROR: [x] 9: This page does not exist', 'skipped', 'removed'],
    ['ERROR: The uploader has not made this video available in your country', 'skipped', 'unavailable in region'],
    ['ERROR: This video is geo-restricted', 'skipped', 'unavailable in region'],
    ['ERROR: [youtube] abc: Sign in to confirm you are not a bot', 'failed', 'login required'],
    ['ERROR: [youtube] abc: Sign in to confirm your age', 'failed', 'login required'],
    ['ERROR: [instagram] x: You need to log in to access this content', 'failed', 'login required'],
    ['ERROR: [facebook] 1: login required', 'failed', 'login required'],
    ['ERROR: Join this channel to get access to members-only content', 'failed', 'login required'],
    ['ERROR: Use --cookies-from-browser or --cookies for the authentication', 'failed', 'login required'],
    ['ERROR: unable to write data: [Errno 28] No space left on device', 'failed', 'disk full'],
    ['OSError: ENOSPC', 'failed', 'disk full'],
    ['ERROR: There is not enough space on the disk', 'failed', 'disk full'],
    ["ERROR: unable to open for writing: [Errno 13] Permission denied: 'x.part'", 'failed', 'cannot write to folder'],
    ['Error: EACCES: permission denied', 'failed', 'cannot write to folder'],
    ['Error: EPERM: operation not permitted', 'failed', 'cannot write to folder'],
    ['ERROR: Unsupported URL: https://example.com/page', 'failed', 'unsupported site'],
  ] as const)('%s -> %s: %s, never retried', (stderr, outcome, reason) => {
    expect(classifyError(stderr)).toEqual({ outcome, reason, retryable: false });
  });

  it('retries an unknown error and reports its last ERROR line', () => {
    const stderr = 'WARNING: slow\nERROR: first problem\nERROR: unable to download video data: HTTP Error 503\n';
    expect(classifyError(stderr)).toEqual({
      outcome: 'failed',
      reason: 'unable to download video data: HTTP Error 503',
      retryable: true,
    });
  });

  it('retries with a generic reason when there is no ERROR line', () => {
    expect(classifyError('')).toEqual({ outcome: 'failed', reason: 'download failed', retryable: true });
  });

  it('does not mistake an ordinary word containing "age" for a login wall', () => {
    expect(classifyError('ERROR: unable to download webpage: timed out')).toMatchObject({ retryable: true });
  });

  it('keeps a very long error readable', () => {
    const { reason } = classifyError(`ERROR: ${'x'.repeat(1000)}`);
    expect(reason.length).toBeLessThanOrEqual(200);
  });
});

describe('ruleIndex', () => {
  /**
   * One entry per rule of RULES, in RULES priority order: the first entry is tried first, so its index is the lowest.
   * `reason` is what classifyError returns for every line of the entry, which ties the entry to its rule.
   * An entry's position in this table is the index ruleIndex must give its lines.
   */
  interface RuleClass {
    reason: string;
    lines: [string, ...string[]];
  }

  const CLASSES: RuleClass[] = [
    { reason: 'protected', lines: ['ERROR: [x] 1: This video is DRM protected', 'ERROR: this stream is drm protected'] },
    {
      reason: 'login required',
      lines: [
        'ERROR: [youtube] abc: Sign in to confirm you are not a bot',
        'ERROR: [instagram] x: You need to log in to access this content',
        'ERROR: [facebook] 1: login required',
        'ERROR: Join this channel to get access to members-only content',
        'ERROR: Use --cookies-from-browser or --cookies for the authentication',
        'ERROR: [youtube] abc: This video is age-restricted',
        'ERROR: [youtube] abc: Sign in to confirm your age',
      ],
    },
    {
      reason: 'unavailable in region',
      lines: [
        'ERROR: The uploader has not made this video available in your country',
        'ERROR: This video is geo-restricted',
        'ERROR: [x] 2: This video is not available in your country',
      ],
    },
    { reason: 'private', lines: ['ERROR: [youtube] x: Private video', 'PRIVATE VIDEO'] },
    {
      reason: 'removed',
      lines: [
        'ERROR: [youtube] abc: Video unavailable',
        'ERROR: [youtube] zzzzzzzzzz0: This video is unavailable',
        'ERROR: This video has been removed by the uploader',
        'ERROR: The account associated with this video has been terminated',
        'ERROR: [x] 9: This page does not exist',
      ],
    },
    {
      reason: 'disk full',
      lines: [
        'ERROR: unable to write data: [Errno 28] No space left on device',
        'OSError: ENOSPC',
        'ERROR: There is not enough space on the disk',
      ],
    },
    {
      reason: 'cannot write to folder',
      lines: [
        "ERROR: unable to open for writing: [Errno 13] Permission denied: 'x.part'",
        'Error: EACCES: permission denied',
        'Error: EPERM: operation not permitted',
      ],
    },
    { reason: 'unsupported site', lines: ['ERROR: Unsupported URL: https://example.com/page'] },
  ];

  const SAMPLES = CLASSES.flatMap(({ reason, lines }, index) => lines.map((line) => ({ line, reason, index })));

  /** Text with no rule word: a retry for classifyError, so -1 for ruleIndex. */
  const NO_RULE = [
    '',
    ' ',
    '\n',
    'ERROR:',
    'WARNING: slow',
    '[youtube] Extracting URL',
    'ERROR: unable to download video data: HTTP Error 503',
    'ERROR: unable to download webpage: timed out',
    'ERROR: login failed',
    'ERROR: unable to open the file',
    'WARNING: slow\nERROR: first problem\nERROR: unable to download video data: HTTP Error 503\n',
  ];

  /** Every pair of classes, the higher-priority one first. */
  const PAIRS = CLASSES.flatMap((high, i) =>
    CLASSES.slice(i + 1).map((low) => ({
      high: high.reason,
      low: low.reason,
      highLine: high.lines[0],
      lowLine: low.lines[0],
    })),
  );

  const classIndex = (reason: string): number => CLASSES.findIndex((c) => c.reason === reason);

  it.each(SAMPLES)('$index ($reason): $line', ({ line, index }) => {
    expect(ruleIndex(line)).toBe(index);
  });

  it('names the rule whose reason classifyError returns: one reason gives one index, another reason another', () => {
    const rows = SAMPLES.map(({ line }) => {
      const { reason, retryable } = classifyError(line);
      return { line, reason, retryable, index: ruleIndex(line) };
    });
    // The table itself: every sample is a rule line for the reason it is listed under.
    expect(rows.map((r) => [r.reason, r.retryable])).toEqual(SAMPLES.map((s) => [s.reason, false]));
    expect(rows.filter((r) => r.index < 0).map((r) => r.line)).toEqual([]);
    const disagreements: string[] = [];
    for (const a of rows) {
      for (const b of rows) {
        if ((a.index === b.index) !== (a.reason === b.reason)) disagreements.push(`${a.line} | ${b.line}`);
      }
    }
    expect(disagreements).toEqual([]);
    expect(new Set(rows.map((r) => r.index)).size).toBe(CLASSES.length);
  });

  it('follows the RULES priority order: a higher-priority rule has a lower index', () => {
    const indexes = CLASSES.map(({ lines }) => ruleIndex(lines[0]));
    expect(new Set(indexes).size).toBe(CLASSES.length);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(Math.min(...indexes)).toBeGreaterThanOrEqual(0);
  });

  // The tables above agree with each other and with the rules they list; they cannot know a rule that was added without
  // a class (the review's drift guard). RULES is private, so parse.ts is read as source, and its entries counted.
  it('has one sample class for every rule of RULES: a rule added or dropped without its class fails here', () => {
    const source = readFileSync(fileURLToPath(new URL('../../src/main/ytdlp/parse.ts', import.meta.url)), 'utf8');
    expect(countRules(source), 'the entries of RULES in parse.ts, against the classes of CLASSES').toBe(CLASSES.length);
  });

  it.each(NO_RULE)('gives -1 for text with no rule word: %j', (text) => {
    expect(ruleIndex(text)).toBe(-1);
    expect(classifyError(text).retryable).toBe(true);
  });

  it.each(PAIRS)(
    'one text with a $high word and a $low word gives $high, in either order and on one line or two',
    ({ high, highLine, lowLine }) => {
      const texts = [
        `${highLine}\n${lowLine}`,
        `${lowLine}\n${highLine}`,
        `${highLine} ${lowLine}`,
        `${lowLine} ${highLine}`,
      ];
      const alone = ruleIndex(highLine);
      expect(alone).toBeLessThan(ruleIndex(lowLine));
      expect(texts.map((text) => ruleIndex(text))).toEqual(texts.map(() => alone));
      // The lower index is the rule classifyError picks.
      expect(texts.map((text) => classifyError(text).reason)).toEqual(texts.map(() => high));
    },
  );

  it('gives the lowest index among any number of rule words', () => {
    CLASSES.forEach((rule, k) => {
      const lines = CLASSES.slice(k).map((c) => c.lines[0]);
      const texts = [lines.join('\n'), [...lines].reverse().join('\n'), lines.join(' ')];
      expect(texts.map((text) => ruleIndex(text))).toEqual(texts.map(() => k));
      expect(texts.map((text) => classifyError(text).reason)).toEqual(texts.map(() => rule.reason));
    });
  });

  it.each([
    {
      line: 'ERROR: [youtube] abc: Private video. Sign in if you have been granted access',
      winner: 'login required',
    },
    {
      line: 'ERROR: [youtube] abc: This video is unavailable. Sign in to confirm your age',
      winner: 'login required',
    },
    {
      line: 'ERROR: [youtube] abc: Video unavailable. This video is not available in your country',
      winner: 'unavailable in region',
    },
    {
      line: 'ERROR: [youtube] abc: Video unavailable. Sign in, it is not available in your country',
      winner: 'login required',
    },
  ])('a real yt-dlp line with two rule words gives the lower index: $winner for $line', ({ line, winner }) => {
    expect(ruleIndex(line)).toBe(classIndex(winner));
    expect(classifyError(line).reason).toBe(winner);
  });

  describe('is pure', () => {
    it('gives the same index for the same text on every call, matching or not', () => {
      for (const { line, index } of SAMPLES) {
        expect([ruleIndex(line), ruleIndex(line), ruleIndex(line)]).toEqual([index, index, index]);
      }
      for (const text of NO_RULE) {
        expect([ruleIndex(text), ruleIndex(text), ruleIndex(text)]).toEqual([-1, -1, -1]);
      }
    });

    it('does not carry a match position from one call to the next', () => {
      for (const { line, index } of SAMPLES) {
        // A match far into a long text, then the same word early in a short one.
        expect(ruleIndex(`${'x'.repeat(5000)}\n${line}`)).toBe(index);
        expect(ruleIndex(line)).toBe(index);
        expect(ruleIndex('plain text')).toBe(-1);
        expect(ruleIndex(line)).toBe(index);
      }
    });

    it('leaves classifyError unchanged', () => {
      for (const { line } of SAMPLES) {
        const before = classifyError(line);
        ruleIndex(line);
        ruleIndex(line);
        expect(classifyError(line)).toEqual(before);
      }
    });
  });
});

describe('countRules (the RULES completeness guard)', () => {
  const HEAD = "const RULES: [RegExp, 'failed' | 'skipped', string][] = [";
  const entry = (n: number): string => `  [/word ${n}/i, 'failed', 'reason ${n}'],`;
  const withRules = (count: number): string => `${HEAD}\n${Array.from({ length: count }, (_, n) => entry(n)).join('\n')}\n];\n`;

  it.each([0, 1, 2, 8, 9, 40])('counts %i entries', (count) => {
    expect(countRules(withRules(count))).toBe(count);
  });

  it('counts a last entry with no trailing comma, and entries on one line or on several', () => {
    expect(countRules(`${HEAD}\n  [/a/, 'failed', 'a'],\n  [\n    /b/,\n    'skipped',\n    'b',\n  ]\n];`)).toBe(2);
    expect(countRules(`${HEAD}[/a/, 'failed', 'a'], [/b/, 'failed', 'b'], [/c/, 'failed', 'c']];`)).toBe(3);
  });

  it('is not misled by brackets, quotes, slashes or comments inside the entries', () => {
    const source = String.raw`
// RULES = [ [ ] ] in a comment
const OTHER = [1, 2, 3, 4];
/** RULES: ] [ */
${HEAD}
  [/age[- ]restricted|\]|\[|"|'|\`/i, 'failed', "login ] [ required"], // one ] [ [ ] comment
  /* [/x/, 'a', 'b'], */
  [/a\/b|c/u, 'skipped', 'x,y]'],
  [/[/]]/, 'failed', 'three'],
];
const AFTER = [1, 2];
`;
    expect(countRules(source)).toBe(3);
  });

  it('counts the module-level RULES only: other arrays, and a RULES inside a function, are not it', () => {
    const source = `const OTHER = [[1], [2], [3]];\nfunction f() { const RULES = [1, 2, 3, 4, 5]; return RULES; }\n${withRules(3)}const AFTER = [[1], [2]];\n`;
    expect(countRules(source)).toBe(3);
  });

  it('counts an exported array, and one with a type assertion', () => {
    expect(countRules(`export ${withRules(4)}`)).toBe(4);
    expect(countRules('const RULES = [[/a/, 1, 2], [/b/, 3, 4]] as const;')).toBe(2);
    expect(countRules('const RULES = ([[/a/, 1, 2]] satisfies unknown[]);')).toBe(1);
  });

  it.each([
    "RULES.push([/more/, 'failed', 'extra']);",
    "function later() { (RULES as unknown[]).splice(0, 1); }",
    "RULES['reverse']();",
    'RULES[0] = RULES[1];',
    'RULES[0][2] = "other";',
    'RULES.length = 0;',
    'const alias = RULES; alias.pop();',
    'Object.assign(RULES, { length: 0 });',
  ])('rejects a mutation after the RULES literal: %s', mutation => {
    expect(() => countRules(withRules(2) + mutation)).toThrow(/RULES/u);
  });

  it('ignores mutations of shadowed arrays, comments and text', () => {
    const unrelated = 'function f(RULES: string[]) { RULES.push("RULES.pop()"); } // RULES.length = 0';
    expect(countRules(withRules(2) + unrelated)).toBe(2);
  });

  it.each<[string, string]>([
    ['no declaration', 'const OTHER = [[/a/, 1, 2]];'],
    ['a RULES that is only in a function', 'function f() { const RULES = [1]; return RULES; }'],
    ['two declarations', `${withRules(1)}{ }\nvar RULES = [1];`],
    ['a spread entry', "const RULES = [...MORE, [/a/, 'failed', 'a']];"],
    ['a hole', "const RULES = [[/a/, 'failed', 'a'], , [/b/, 'failed', 'b']];"],
    ['a call instead of a literal', 'const RULES = build();'],
    ['no initialiser', 'declare const RULES: unknown[];'],
  ])('throws rather than guess: %s', (_name, source) => {
    expect(() => countRules(source)).toThrow();
  });

  it('sees a rule added to the real parse.ts, at its end or in its middle (the guard has teeth)', () => {
    const source = readFileSync(fileURLToPath(new URL('../../src/main/ytdlp/parse.ts', import.meta.url)), 'utf8');
    const count = countRules(source);
    expect(count).toBeGreaterThan(0);
    const last = source.replace(/\r?\n\];/u, "\n  [/added/i, 'failed', 'added'],\n];");
    expect(last, 'the end of RULES was found').not.toBe(source);
    expect(countRules(last)).toBe(count + 1);
    const middle = source.replace('[/private video/i,', "[/added/i, 'failed', 'added'],\n  [/private video/i,");
    expect(middle, 'the middle of RULES was found').not.toBe(source);
    expect(countRules(middle)).toBe(count + 1);
    const dropped = source.replace(/^ {2}\[\/private video\/i.*$/mu, '');
    expect(dropped, 'a rule of RULES was found').not.toBe(source);
    expect(countRules(dropped)).toBe(count - 1);
  });
});

describe('PA4-5 candidate classifier evidence', () => {
  it.each([
    ['ERROR: [generic] movie: This video is DRM protected', 'protected'],
    ['ERROR: [generic] drm-video: Unable to download webpage: HTTP Error 404', 'protected'],
    ['ERROR: [generic] use-cookies-to-log-in: Unable to download webpage: HTTP Error 404', 'login required'],
    ['ERROR: [generic] log in: Unable to download webpage: HTTP Error 404', 'login required'],
  ])('%s', (line, reason) => expect(classifyError(line).reason).toBe(reason));
  it('a hyphenated private-video file stem is an ordinary error', () => {
    expect(classifyError('ERROR: [generic] private-video: Unable to download webpage: HTTP Error 404').reason).not.toBe('private');
  });
});
