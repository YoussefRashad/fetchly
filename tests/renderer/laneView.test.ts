// C4 plan sections 6.1 to 6.3: laneView, kindIcon and the flash rule (src/renderer/src/model/laneView.ts).
// "derived" = not a table row: it enumerates a rule (every form, fill kind, tone, state, label) or checks a promise of a JSDoc.
// The tables of 6.1 are literals, so they do not depend on laneModel; one property block ties the two together.
// Non-ASCII text is written as \u escapes, so the file reads the same in every editor.
import { afterEach, describe, expect, it } from 'vitest';
import { percent } from '../../src/renderer/src/format';
import { ICON_NAMES, MIRRORED_ICONS, type IconName } from '../../src/renderer/src/model/icons';
import {
  FLASH_LATE_MS,
  flashLate,
  flashStart,
  kindIcon,
  laneView,
  type BarView,
  type FlashStart,
  type LaneColor,
  type LaneLabel,
  type LaneRow,
  type LaneView,
  type MapView,
  type MergeView,
} from '../../src/renderer/src/model/laneView';
import { laneModel, type Fill, type Lane, type LaneModel, type Tone } from '../../src/renderer/src/model/lanes';
import { laneTexts } from '../../src/renderer/src/rows';
import { setLanguage } from '../../src/renderer/src/strings';
import type { Job, JobLive, JobState, Quality } from '../../src/shared/types';
import { makeJob, makeLive } from '../helpers';

afterEach(() => setLanguage('en'));

const STATES: JobState[] = ['queued', 'probing', 'downloading', 'paused', 'merging', 'done', 'failed', 'skipped'];
const TONES: Tone[] = ['active', 'waiting', 'paused', 'failed'];
const BEST: Quality = { kind: 'best' };
const MAX_720: Quality = { kind: 'max', height: 720 };
const AUDIO_M4A: Quality = { kind: 'audio', format: 'm4a' };
const AUDIO_MP3: Quality = { kind: 'audio', format: 'mp3' };

const media = (over: Partial<Job> = {}): Job => makeJob(over);
const file = (over: Partial<Job> = {}): Job => makeJob({ kind: 'file', quality: null, baseName: null, ...over });

// The models, as the plan writes them.
const known = (fraction: number): Fill => ({ kind: 'known', fraction });
const UNKNOWN: Fill = { kind: 'unknown' };
const EMPTY: Fill = { kind: 'empty' };
const FULL: Fill = { kind: 'full' };
const lane = (fill: Fill, tone: Tone): Lane => ({ fill, tone });
const single = (fill: Fill, tone: Tone): LaneModel => ({ form: 'single', fill, tone });
const pair = (video: Lane, audio: Lane): LaneModel => ({ form: 'pair', video, audio });
const merge = (strands: 1 | 2): LaneModel => ({ form: 'merge', strands });
const segments = (cells: number[], connections: number | null, tone: Tone): LaneModel => ({ form: 'segments', cells, connections, tone });
const NONE: LaneModel = { form: 'none' };

// The expected views, as the plan writes them.
const bar = (label: LaneLabel, color: LaneColor, tone: Tone, fill: Fill['kind'], scale: number, pct: number | null): BarView => ({ kind: 'bar', label, color, tone, fill, scale, percent: pct });
const mergeRow = (strands: 1 | 2, label: 'merge' | 'finish', color: LaneColor): MergeView => ({ kind: 'merge', strands, label, color });
const mapRow = (tone: Tone, scales: number[], complete: number, connections: number | null): MapView => ({ kind: 'map', tone, scales, complete, connections });
const view = (form: LaneModel['form'], rows: LaneRow[], motion: LaneView['motion']): LaneView => ({ form, rows, motion });

/** Freezes a value and everything it holds, so a function that changes its argument throws (the modules are strict). */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}

/** laneView on frozen copies of both arguments: "Neither argument is changed" (6.1). */
function lv(model: LaneModel, job: Job): LaneView {
  return laneView(deepFreeze(structuredClone(model)), deepFreeze(structuredClone(job)));
}

const onlyRow = (v: LaneView): LaneRow => {
  expect(v.rows).toHaveLength(1);
  return v.rows[0] as LaneRow;
};

// ---------------------------------------------------------------------------------------------------------------
// 6.1 laneView

type Case = [label: string, model: LaneModel, job: Job, expected: LaneView];

/** Rows 1 to 21 and 24 of the table of 6.1 (22, 23, 25, 26 and 27 have their own tests below). */
const ROWS: Case[] = [
  ['2 single known 0.25 active, file', single(known(0.25), 'active'), file(), view('single', [bar('file', 'v', 'active', 'known', 0.25, 25)], 'none')],
  ['3 single known 0.25 active, media', single(known(0.25), 'active'), media(), view('single', [bar('part', 'v', 'active', 'known', 0.25, 25)], 'none')],
  ['4 single known 0.25 active, media audio m4a', single(known(0.25), 'active'), media({ quality: AUDIO_M4A }), view('single', [bar('audio', 'a', 'active', 'known', 0.25, 25)], 'none')],
  ['5 single unknown active, file', single(UNKNOWN, 'active'), file(), view('single', [bar('file', 'v', 'active', 'unknown', 1, null)], 'none')],
  ['6 single empty waiting, media', single(EMPTY, 'waiting'), media(), view('single', [bar('part', 'v', 'waiting', 'empty', 0, null)], 'none')],
  ['7 single known 0.4 paused, media', single(known(0.4), 'paused'), media(), view('single', [bar('part', 'v', 'paused', 'known', 0.4, 40)], 'none')],
  ['8 single known 0.25 failed, file', single(known(0.25), 'failed'), file(), view('single', [bar('file', 'v', 'failed', 'known', 0.25, 25)], 'none')],
  ['9 single known 1 active, file', single(known(1), 'active'), file(), view('single', [bar('file', 'v', 'active', 'known', 1, 100)], 'none')],
  [
    '11 pair video known 0.25 active, audio empty waiting',
    pair(lane(known(0.25), 'active'), lane(EMPTY, 'waiting')),
    media(),
    view('pair', [bar('video', 'v', 'active', 'known', 0.25, 25), bar('audio', 'a', 'waiting', 'empty', 0, null)], 'none'),
  ],
  [
    '12 pair video full active, audio known 0.75 active',
    pair(lane(FULL, 'active'), lane(known(0.75), 'active')),
    media(),
    view('pair', [bar('video', 'v', 'active', 'full', 1, 100), bar('audio', 'a', 'active', 'known', 0.75, 75)], 'none'),
  ],
  [
    '13 pair video known 0.4 paused, audio empty paused',
    pair(lane(known(0.4), 'paused'), lane(EMPTY, 'paused')),
    media(),
    view('pair', [bar('video', 'v', 'paused', 'known', 0.4, 40), bar('audio', 'a', 'paused', 'empty', 0, null)], 'none'),
  ],
  [
    '14 pair video unknown active, audio empty waiting',
    pair(lane(UNKNOWN, 'active'), lane(EMPTY, 'waiting')),
    media(),
    view('pair', [bar('video', 'v', 'active', 'unknown', 1, null), bar('audio', 'a', 'waiting', 'empty', 0, null)], 'none'),
  ],
  ['15 merge 2 strands, media', merge(2), media(), view('merge', [mergeRow(2, 'merge', 'v')], 'zip')],
  ['16 merge 1 strand, media audio mp3', merge(1), media({ quality: AUDIO_MP3 }), view('merge', [mergeRow(1, 'finish', 'a')], 'zip')],
  ['17 merge 1 strand, file', merge(1), file(), view('merge', [mergeRow(1, 'finish', 'v')], 'zip')],
  ['18 segments [1,1,0.5,0] connections 8 active, file', segments([1, 1, 0.5, 0], 8, 'active'), file(), view('segments', [mapRow('active', [1, 1, 0.5, 0], 2, 8)], 'sheen')],
  ['19 segments [1,0.5,0,0] connections null paused, file', segments([1, 0.5, 0, 0], null, 'paused'), file(), view('segments', [mapRow('paused', [1, 0.5, 0, 0], 1, null)], 'none')],
  ['20 segments [1.5,-0.2,NaN,0.5] active, file', segments([1.5, -0.2, Number.NaN, 0.5], null, 'active'), file(), view('segments', [mapRow('active', [1, 0, 0, 0.5], 1, null)], 'sheen')],
  [
    '21 segments of 30 cells, each 1, active, file',
    segments(Array.from({ length: 30 }, () => 1), null, 'active'),
    file(),
    view('segments', [mapRow('active', Array.from({ length: 30 }, () => 1), 30, null)], 'sheen'),
  ],
  ['24 single known 0.25 active, media with quality null', single(known(0.25), 'active'), media({ quality: null }), view('single', [bar('part', 'v', 'active', 'known', 0.25, 25)], 'none')],
];

describe('laneView: the table of 6.1', () => {
  it.each(ROWS)('row %s', (_label, model, job, expected) => {
    expect(lv(model, job)).toEqual(expected);
  });

  it.each([
    ['a file job', file()],
    ['a media job', media()],
    ['a done media job', media({ state: 'done' })],
    ['a skipped file job', file({ state: 'skipped' })],
    ['a media audio job', media({ quality: AUDIO_MP3 })],
  ])('row 1: none gives no rows and motion none, for %s', (_label, job) => {
    expect(lv(NONE, job)).toEqual({ form: 'none', rows: [], motion: 'none' });
  });

  it('row 10: a file at 29/100 gets the percent of format.ts, the same float expression (29/100 * 100 floors to 28)', () => {
    const job = file({ state: 'downloading', bytesDone: 29, bytesTotal: 100 });
    const fraction = 29 / 100;
    const row = onlyRow(lv(single(known(fraction), 'active'), job)) as BarView;
    expect(row.percent).toBe(percent(job));
    expect(row.percent).toBe(28);
    expect(row.scale).toBe(fraction);
  });

  it.each([
    ['NaN', Number.NaN, 0, 0],
    ['1.7', 1.7, 1, 100],
    ['-0.5', -0.5, 0, 0],
  ])('row 22: a known fraction of %s is drawn as scale %d with percent %d', (_label, fraction, scale, pct) => {
    const row = onlyRow(lv(single(known(fraction), 'active'), file()));
    expect(row).toEqual(bar('file', 'v', 'active', 'known', scale, pct));
  });

  it.each([
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('row 25: a known fraction of %s is 0 with percent 0: the non-finite test comes before the clamp, so +Infinity is not 1', (_label, fraction) => {
    expect(onlyRow(lv(single(known(fraction), 'active'), file()))).toEqual(bar('file', 'v', 'active', 'known', 0, 0));
  });

  it('row 26: segment cells [Infinity, 1, -Infinity] are [0, 1, 0] with 1 complete', () => {
    const row = onlyRow(lv(segments([Number.POSITIVE_INFINITY, 1, Number.NEGATIVE_INFINITY], null, 'active'), file())) as MapView;
    expect(row.scales).toEqual([0, 1, 0]);
    expect(row.complete).toBe(1);
  });

  it('row 27: segments [1, 0] on a media job give one map row, and the text of its label is "File" in both languages (4.3, D12)', () => {
    const v = lv(segments([1, 0], null, 'active'), media());
    expect(v).toEqual(view('segments', [mapRow('active', [1, 0], 1, null)], 'sheen'));
    expect(laneTexts(onlyRow(v)).label).toBe('File');
    setLanguage('ar');
    expect(laneTexts(onlyRow(v)).label).toBe('ملف');
  });

  it('row 23: the map scales are a new array, and neither the model nor the job is changed (frozen and cloned)', () => {
    const cells = [1, 1, 0.5, 0];
    const model = deepFreeze(segments(cells, 8, 'active'));
    const job = deepFreeze(file());
    const modelBefore = structuredClone(model);
    const jobBefore = structuredClone(job);
    const v = laneView(model, job);
    const row = v.rows[0] as MapView;
    expect(row.scales).toEqual([1, 1, 0.5, 0]);
    expect(row.scales).not.toBe(cells);
    expect(model).toEqual(modelBefore);
    expect(job).toEqual(jobBefore);
    row.scales[0] = 0;
    expect(cells).toEqual([1, 1, 0.5, 0]);
  });

  it('row 23, clamped: a cell outside 0..1 or not finite is clamped in the copy, never in the model', () => {
    const cells = [1.5, -0.2, Number.NaN, Number.POSITIVE_INFINITY, 0.5];
    const model = segments(cells, null, 'active');
    const v = laneView(deepFreeze(model), deepFreeze(file()));
    expect((v.rows[0] as MapView).scales).toEqual([1, 0, 0, 0, 0.5]);
    expect(cells[0]).toBe(1.5);
    expect(cells[1]).toBe(-0.2);
    expect(Number.isNaN(cells[2])).toBe(true);
    expect(cells[3]).toBe(Number.POSITIVE_INFINITY);
  });

  it('derived: the same input twice gives equal output, and the view of a model is not the model', () => {
    const model = single(known(0.25), 'active');
    const job = file();
    const a = laneView(model, job);
    const b = laneView(model, job);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.rows).not.toBe(b.rows);
  });
});

describe('laneView: the labels and the colours (derived: every form, every label, every kind of job)', () => {
  const JOBS: Array<[string, Job, LaneLabel, LaneColor]> = [
    ['file', file(), 'file', 'v'],
    ['file with a (never real) audio quality: kind file wins', file({ quality: AUDIO_MP3 }), 'file', 'v'],
    ['media best', media({ quality: BEST }), 'part', 'v'],
    ['media max 720', media({ quality: MAX_720 }), 'part', 'v'],
    ['media quality null', media({ quality: null }), 'part', 'v'],
    ['media audio m4a', media({ quality: AUDIO_M4A }), 'audio', 'a'],
    ['media audio mp3', media({ quality: AUDIO_MP3 }), 'audio', 'a'],
  ];

  it.each(JOBS)('single, %s: label %s colour %s', (_name, job, label, color) => {
    const row = onlyRow(lv(single(known(0.5), 'active'), job)) as BarView;
    expect(row.label).toBe(label);
    expect(row.color).toBe(color);
  });

  it.each(JOBS)('pair, %s: video v over audio a, whatever the job is', (_name, job) => {
    const v = lv(pair(lane(known(0.5), 'active'), lane(EMPTY, 'waiting')), job);
    expect(v.rows.map((r) => (r as BarView).label)).toEqual(['video', 'audio']);
    expect(v.rows.map((r) => (r as BarView).color)).toEqual(['v', 'a']);
  });

  it.each(JOBS)('merge with 2 strands, %s: label merge, colour v', (_name, job) => {
    expect(onlyRow(lv(merge(2), job))).toEqual(mergeRow(2, 'merge', 'v'));
  });

  it.each(JOBS)('merge with 1 strand, %s: label finish, colour v for a file job and a otherwise', (_name, job) => {
    expect(onlyRow(lv(merge(1), job))).toEqual(mergeRow(1, 'finish', job.kind === 'file' ? 'v' : 'a'));
  });

  it('merge with 1 strand on a media job whose quality is not audio is still colour a ("else a", not keyed on the quality)', () => {
    expect(onlyRow(lv(merge(1), media({ quality: BEST })))).toEqual(mergeRow(1, 'finish', 'a'));
    expect(onlyRow(lv(merge(1), media({ quality: null })))).toEqual(mergeRow(1, 'finish', 'a'));
  });

  it('merge keeps the model strands number', () => {
    expect((onlyRow(lv(merge(1), media())) as MergeView).strands).toBe(1);
    expect((onlyRow(lv(merge(2), media())) as MergeView).strands).toBe(2);
  });
});

describe('laneView: a bar from every fill kind and every tone (derived)', () => {
  /** The rule of 6.1, written once for the enumeration: known is clamped (a non-finite fraction is 0), full and unknown are 1, empty is 0. */
  const expectedScale = (fill: Fill): number => (fill.kind === 'known' ? (Number.isFinite(fill.fraction) ? Math.min(1, Math.max(0, fill.fraction)) : 0) : fill.kind === 'empty' ? 0 : 1);
  const expectedPercent = (fill: Fill): number | null => (fill.kind === 'known' ? Math.floor(expectedScale(fill) * 100) : fill.kind === 'full' ? 100 : null);

  const FILLS: Fill[] = [known(0), known(0.07), known(0.25), known(0.57), known(0.999), known(1), known(1.0000001), known(-1e-9), UNKNOWN, EMPTY, FULL];

  it.each(TONES.flatMap((tone) => FILLS.map((fill) => [tone, fill] as const)))('single, tone %s, fill %j: scale and percent by the rule, tone and fill kind passed on', (tone, fill) => {
    const row = onlyRow(lv(single(fill, tone), file())) as BarView;
    expect(row.tone).toBe(tone);
    expect(row.fill).toBe(fill.kind);
    expect(row.scale).toBe(expectedScale(fill));
    expect(row.percent).toBe(expectedPercent(fill));
  });

  it('pair: each lane reads its own tone and fill (video from model.video, audio from model.audio), 256 combinations', () => {
    const fills: Fill[] = [known(0.3), UNKNOWN, EMPTY, FULL];
    for (const tv of TONES) {
      for (const ta of TONES) {
        for (const fv of fills) {
          for (const fa of fills) {
            const v = lv(pair(lane(fv, tv), lane(fa, ta)), media());
            const [video, audio] = v.rows as BarView[];
            expect([video?.tone, video?.fill, video?.scale, video?.percent], `video ${tv} ${fv.kind}`).toEqual([tv, fv.kind, expectedScale(fv), expectedPercent(fv)]);
            expect([audio?.tone, audio?.fill, audio?.scale, audio?.percent], `audio ${ta} ${fa.kind}`).toEqual([ta, fa.kind, expectedScale(fa), expectedPercent(fa)]);
          }
        }
      }
    }
  });

  it('the scale of a known fraction is the fraction itself, not rounded to the percent', () => {
    expect((onlyRow(lv(single(known(0.123456), 'active'), file())) as BarView).scale).toBe(0.123456);
    expect((onlyRow(lv(single(known(0.123456), 'active'), file())) as BarView).percent).toBe(12);
  });

  it.each([
    [0.07, 7],
    [0.29, 28],
    [0.57, 56],
    [0.999, 99],
    [0.01, 1],
    [0.009, 0],
    [Number.MIN_VALUE, 0],
  ])('the percent of a known %d is floor(scale * 100) = %d, never rounded up', (fraction, pct) => {
    expect((onlyRow(lv(single(known(fraction), 'active'), file())) as BarView).percent).toBe(pct);
  });

  it.each([
    [Number.MAX_VALUE, 1],
    [-Number.MAX_VALUE, 0],
    [1e308, 1],
  ])('a known fraction of %d is clamped to %d', (fraction, scale) => {
    expect((onlyRow(lv(single(known(fraction), 'active'), file())) as BarView).scale).toBe(scale);
  });
});

describe('laneView: the segment map (derived: every tone, the connection count, the empty map)', () => {
  it.each(TONES)('tone %s: the map keeps its tone, and motion is sheen exactly for active', (tone) => {
    const v = lv(segments([1, 0.5, 0], 3, tone), file());
    expect((onlyRow(v) as MapView).tone).toBe(tone);
    expect(v.motion).toBe(tone === 'active' ? 'sheen' : 'none');
  });

  it.each([
    [null, null],
    [0, 0],
    [1, 1],
    [8, 8],
  ])('connections %s are passed on as %s (0 stays 0)', (connections, expected) => {
    expect((onlyRow(lv(segments([1, 0], connections, 'active'), file())) as MapView).connections).toBe(expected);
  });

  it('complete counts the cells whose scale is 1 after the clamp: 1, 1.5 and Infinity-free; 0.9999 and NaN are not', () => {
    const row = onlyRow(lv(segments([1, 1.5, 0.9999, Number.NaN, 0, 1], null, 'active'), file())) as MapView;
    expect(row.scales).toEqual([1, 1, 0.9999, 0, 0, 1]);
    expect(row.complete).toBe(3);
  });

  it('draws every cell, in order, one scale per cell: 1, 24 and 25 cells are not cut or padded', () => {
    for (const length of [1, 2, 24, 25, 100]) {
      const cells = Array.from({ length }, (_x, i) => (i % 3) / 2);
      const row = onlyRow(lv(segments(cells, null, 'active'), file())) as MapView;
      expect(row.scales, `${length} cells`).toEqual(cells);
    }
  });

  it('an empty cell list gives no scales and 0 complete (the model never gives one, but the array is not special-cased away)', () => {
    const row = onlyRow(lv(segments([], null, 'paused'), file())) as MapView;
    expect(row.scales).toEqual([]);
    expect(row.complete).toBe(0);
  });

  it('the label of the map does not depend on the job: the same view for a file and a media job', () => {
    expect(lv(segments([1, 0], 4, 'active'), media())).toEqual(lv(segments([1, 0], 4, 'active'), file()));
  });
});

describe('laneView: motion (derived)', () => {
  it('is zip for a merge of either strand count, and for nothing else', () => {
    expect(lv(merge(1), file()).motion).toBe('zip');
    expect(lv(merge(2), media()).motion).toBe('zip');
    expect(lv(NONE, file()).motion).toBe('none');
    for (const tone of TONES) {
      expect(lv(single(known(0.5), tone), file()).motion, `single ${tone}`).toBe('none');
      expect(lv(pair(lane(known(0.5), tone), lane(EMPTY, tone)), media()).motion, `pair ${tone}`).toBe('none');
    }
  });

  it('an active bar never has a sheen (DV-5): a plain lane does not move', () => {
    expect(lv(single(UNKNOWN, 'active'), file()).motion).toBe('none');
    expect(lv(pair(lane(known(0.5), 'active'), lane(known(0.5), 'active')), media()).motion).toBe('none');
  });

  it('the form of the view is the form of the model, for all five forms', () => {
    const models: LaneModel[] = [NONE, single(EMPTY, 'waiting'), pair(lane(EMPTY, 'waiting'), lane(EMPTY, 'waiting')), merge(2), segments([0], null, 'waiting')];
    for (const model of models) expect(lv(model, media()).form).toBe(model.form);
  });
});

describe('laneView over laneModel (the property row of 6.1)', () => {
  const KINDS: Array<['media' | 'file', Quality | null]> = [
    ['media', BEST],
    ['media', MAX_720],
    ['media', AUDIO_M4A],
    ['media', null],
    ['file', null],
    ['file', BEST],
  ];
  const SIZES: Array<[number, number | null]> = [
    [0, null],
    [50, 200],
    [300, 200],
  ];
  const LIVES: Array<JobLive | undefined> = [
    undefined,
    makeLive(),
    makeLive({ stream: 'video' }),
    makeLive({ stream: 'audio' }),
    makeLive({ stream: 'muxed' }),
    makeLive({ segments: [1, 0.5, 0], connections: 3 }),
  ];

  const all: Array<[Job, JobLive | undefined]> = [];
  for (const state of STATES) {
    for (const [kind, quality] of KINDS) {
      for (const [bytesDone, bytesTotal] of SIZES) {
        for (const live of LIVES) all.push([makeJob({ state, kind, quality, baseName: kind === 'file' ? null : 'Video', bytesDone, bytesTotal }), live]);
      }
    }
  }

  it('covers 8 states x 6 kinds x 3 sizes x 6 live entries', () => {
    expect(all).toHaveLength(8 * 6 * 3 * 6);
  });

  it('every row of the product: rows by form, motion by form and tone, scales in 0..1, labels by the rule', () => {
    for (const [job, live] of all) {
      deepFreeze(job);
      if (live !== undefined) deepFreeze(live);
      const model = laneModel(job, live);
      const v = laneView(model, job);
      const where = `${job.state} ${job.kind} ${JSON.stringify(job.quality)} ${job.bytesDone}/${String(job.bytesTotal)} ${JSON.stringify(live)}`;
      expect(v.form, where).toBe(model.form);
      expect(v.rows.length, where).toBe(model.form === 'none' ? 0 : model.form === 'pair' ? 2 : 1);
      expect(v.motion, where).toBe(model.form === 'merge' ? 'zip' : model.form === 'segments' && model.tone === 'active' ? 'sheen' : 'none');
      for (const row of v.rows) {
        if (row.kind !== 'bar') continue;
        expect(Number.isFinite(row.scale), where).toBe(true);
        expect(row.scale, where).toBeGreaterThanOrEqual(0);
        expect(row.scale, where).toBeLessThanOrEqual(1);
        if (row.percent !== null) expect(Number.isInteger(row.percent) && row.percent >= 0 && row.percent <= 100, where).toBe(true);
        expect(row.percent === null, where).toBe(row.fill === 'unknown' || row.fill === 'empty');
      }
      if (model.form === 'single') {
        const row = v.rows[0] as BarView;
        const [label, color] = job.kind === 'file' ? ['file', 'v'] : job.quality?.kind === 'audio' ? ['audio', 'a'] : ['part', 'v'];
        expect([row.label, row.color], where).toEqual([label, color]);
        expect([row.tone, row.fill], where).toEqual([model.tone, model.fill.kind]);
      }
      if (model.form === 'pair') expect((v.rows as BarView[]).map((r) => r.label), where).toEqual(['video', 'audio']);
      if (model.form === 'segments') {
        const row = v.rows[0] as MapView;
        expect(row.scales.length, where).toBe(model.cells.length);
        expect(row.complete, where).toBe(row.scales.filter((s) => s === 1).length);
        expect(row.connections, where).toBe(model.connections);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.2 kindIcon

describe('kindIcon (6.2)', () => {
  const TABLE: Array<[string, Job, IconName]> = [
    ['file, done', file({ state: 'done' }), 'check'],
    ['media, done', media({ state: 'done' }), 'check'],
    ['file, downloading', file({ state: 'downloading' }), 'file'],
    ['file, failed', file({ state: 'failed' }), 'file'],
    ['media, quality best', media({ quality: BEST }), 'film'],
    ['media, quality max 720', media({ quality: MAX_720 }), 'film'],
    ['media, quality null', media({ quality: null }), 'film'],
    ['media, quality audio mp3, downloading', media({ quality: AUDIO_MP3, state: 'downloading' }), 'music'],
    ['media, quality audio mp3, done', media({ quality: AUDIO_MP3, state: 'done' }), 'check'],
    ['media, skipped', media({ state: 'skipped' }), 'film'],
  ];

  it.each(TABLE)('%s: %s', (_label, job, expected) => {
    expect(kindIcon(job)).toBe(expected);
  });

  it('first match wins, for every state, kind and quality (derived): done, then file, then audio, then film', () => {
    const qualities: Array<Quality | null> = [null, BEST, MAX_720, AUDIO_M4A, AUDIO_MP3];
    for (const state of STATES) {
      for (const kind of ['media', 'file'] as const) {
        for (const quality of qualities) {
          const job = makeJob({ state, kind, quality });
          const expected: IconName = state === 'done' ? 'check' : kind === 'file' ? 'file' : quality?.kind === 'audio' ? 'music' : 'film';
          expect(kindIcon(job), `${state} ${kind} ${JSON.stringify(quality)}`).toBe(expected);
        }
      }
    }
  });

  it('a file job with an audio quality is a file (kind file comes before the audio test)', () => {
    expect(kindIcon(file({ quality: AUDIO_M4A, state: 'downloading' }))).toBe('file');
  });

  it('gives an icon that exists, and none that mirrors under RTL', () => {
    for (const [, job] of TABLE) {
      expect(ICON_NAMES).toContain(kindIcon(job));
      expect(MIRRORED_ICONS.has(kindIcon(job))).toBe(false);
    }
    for (const state of STATES) {
      for (const kind of ['media', 'file'] as const) {
        for (const quality of [null, BEST, AUDIO_MP3]) {
          const icon = kindIcon(makeJob({ state, kind, quality }));
          expect(ICON_NAMES).toContain(icon);
          expect(MIRRORED_ICONS.has(icon)).toBe(false);
        }
      }
    }
  });

  it('does not change its argument', () => {
    const job = deepFreeze(media({ quality: AUDIO_MP3, state: 'downloading' }));
    const before = structuredClone(job);
    kindIcon(job);
    expect(job).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.3 the flash rule

describe('flashStart (6.3)', () => {
  it.each(['downloading', 'merging', 'paused', 'failed', 'queued'] as const)('%s to done: play when the window is visible, hold when it is hidden', (prev) => {
    expect(flashStart(prev, 'done', false)).toBe('play');
    expect(flashStart(prev, 'done', true)).toBe('hold');
  });

  it('done to done: none, hidden or not', () => {
    expect(flashStart('done', 'done', false)).toBe('none');
    expect(flashStart('done', 'done', true)).toBe('none');
  });

  it.each([
    ['done', 'failed'],
    ['downloading', 'failed'],
    ['queued', 'queued'],
    ['downloading', 'skipped'],
  ] as const)('%s to %s: none, hidden or not', (prev, next) => {
    expect(flashStart(prev, next, false)).toBe('none');
    expect(flashStart(prev, next, true)).toBe('none');
  });

  it('derived: all 64 pairs of states x both hidden values: none unless prev is not done and next is done, then play or hold by hidden', () => {
    for (const prev of STATES) {
      for (const next of STATES) {
        for (const hidden of [false, true]) {
          const expected: FlashStart = prev !== 'done' && next === 'done' ? (hidden ? 'hold' : 'play') : 'none';
          expect(flashStart(prev, next, hidden), `${prev} to ${next}, hidden ${String(hidden)}`).toBe(expected);
        }
      }
    }
  });

  it('derived: the three answers exist, and every non-finish gives none', () => {
    const answers = new Set<FlashStart>();
    for (const prev of STATES) for (const next of STATES) for (const hidden of [false, true]) answers.add(flashStart(prev, next, hidden));
    expect([...answers].sort()).toEqual(['hold', 'none', 'play']);
  });
});

describe('flashLate (6.3)', () => {
  describe.each([
    ['B = FLASH_LATE_MS', FLASH_LATE_MS],
    ['the literal bound 1000', 1000],
  ])('with %s', (_name, B) => {
    it.each([
      ['0', 0, true],
      ['B - 1', B - 1, true],
      ['B (the boundary plays)', B, true],
      ['B + 1', B + 1, false],
      ['NaN', Number.NaN, false],
      ['Infinity', Number.POSITIVE_INFINITY, false],
      ['-5 (a monotonic clock cannot give it; it is not rejected)', -5, true],
    ])('elapsed %s: %s', (_label, elapsed, expected) => {
      expect(flashLate(elapsed, B)).toBe(expected);
    });

    it('B + 0.5 is late and B - 0.5 is not (the boundary is exactly <=)', () => {
      expect(flashLate(B + 0.5, B)).toBe(false);
      expect(flashLate(B - 0.5, B)).toBe(true);
    });
  });

  it('derived: "true exactly when elapsedMs is not NaN and elapsedMs <= boundMs", over a grid that includes NaN, both infinities, zeros and a bound of 0, a negative bound, NaN and Infinity', () => {
    const values = [Number.NaN, Number.NEGATIVE_INFINITY, -1e9, -5, -1, -0, 0, 0.5, 1, 999, 1000, 1001, 9999, 10000, 10001, 1e9, Number.POSITIVE_INFINITY];
    for (const elapsed of values) {
      for (const bound of values) {
        const expected = !Number.isNaN(elapsed) && elapsed <= bound;
        expect(flashLate(elapsed, bound), `elapsed ${String(elapsed)}, bound ${String(bound)}`).toBe(expected);
      }
    }
  });

  it('a bound of 0 plays only at elapsed 0 or less: that is option F-V, which the owner has to pick by name', () => {
    expect(flashLate(0, 0)).toBe(true);
    expect(flashLate(1, 0)).toBe(false);
  });

  it('a NaN bound plays nothing, an infinite bound plays everything that is not NaN', () => {
    expect(flashLate(0, Number.NaN)).toBe(false);
    expect(flashLate(1e12, Number.POSITIVE_INFINITY)).toBe(true);
    expect(flashLate(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(true);
    expect(flashLate(Number.NaN, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('FLASH_LATE_MS (6.3, Q-C4-2)', () => {
  it('is exactly 10000, the owner\'s 10 s', () => {
    expect(FLASH_LATE_MS).toBe(10000);
  });

  it('is a finite number greater than 0 (a bound of 0 is option F-V, not this option)', () => {
    expect(typeof FLASH_LATE_MS).toBe('number');
    expect(Number.isFinite(FLASH_LATE_MS)).toBe(true);
    expect(FLASH_LATE_MS).toBeGreaterThan(0);
  });

  it('plays at the bound and not one millisecond after it', () => {
    expect(flashLate(FLASH_LATE_MS, FLASH_LATE_MS)).toBe(true);
    expect(flashLate(FLASH_LATE_MS + 1, FLASH_LATE_MS)).toBe(false);
  });
});
