import { describe, expect, it } from 'vitest';
import type { JobState } from '../../src/shared/types';
import { wholeJobFraction } from '../../src/shared/progress';
import { allowedVerbs } from '../../src/renderer/src/format';
import { summary } from '../../src/renderer/src/model/summary';
import { makeJob, makeLive } from '../helpers';
import { canRun, dockDelay, dockDrop, dockRows, speedChange } from '../../src/renderer/src/model/dock';

const running = makeJob({ id: 'a', state: 'downloading', speed: 5120, bytesTotal: null });
const paused = makeJob({ id: 'b', state: 'paused', speed: 300, bytesDone: 41, bytesTotal: 100 });
const probing = makeJob({ id: 'c', state: 'probing', bytesTotal: null });
const merging = makeJob({ id: 'd', state: 'merging' });
const failed = makeJob({ id: 'e', state: 'failed' });
const waiting = makeJob({ id: 'f', state: 'queued' });

describe('live Dock', () => {
  const states = {
    queued: 'hidden', probing: 'active', downloading: 'active', paused: 'paused',
    merging: 'active', done: 'hidden', failed: 'hidden', skipped: 'hidden',
  } satisfies Record<JobState, 'active' | 'paused' | 'hidden'>;
  it.each(Object.entries(states))('agrees with the summary on %s and shows only active or paused rows', (state, expected) => {
    const jobs = [makeJob({ state: state as JobState })];
    const dock = dockRows({ jobs }, allowedVerbs);
    expect(summary(jobs).active).toBe(expected === 'active' ? 1 : 0);
    expect(dock.active).toBe(expected === 'active' ? 1 : 0);
    expect(dock.rows).toHaveLength(expected === 'hidden' ? 0 : 1);
    expect(dock.more).toBe(0);
  });

  it('reports current stream progress even when the whole video job is less complete', () => {
    const clip = makeJob({ kind: 'media', quality: { kind: 'best' }, state: 'downloading', bytesDone: 55, bytesTotal: 100 });
    const live = makeLive({ stream: 'video' });
    expect(wholeJobFraction(clip, live)).toBeCloseTo(0.4675);
    const current = dockRows({ jobs: [clip], live: { [clip.id]: live } }, allowedVerbs);
    expect(current.rows[0]).toMatchObject({ progress: 55, role: 'video' });
    expect(dockRows({ jobs: [clip] }, allowedVerbs).rows[0]?.progress).toBe(55);
  });

  it('keeps active rows ahead of paused rows, counts the overflow and excludes waiting or failed rows', () => {
    const view = dockRows({ jobs: [paused, waiting, running, failed, probing, merging] }, allowedVerbs);
    expect(view.rows.map(row => row.job.id)).toEqual(['a', 'c', 'd']);
    expect(view).toMatchObject({ more: 1, speed: 5120, active: 3 });
    expect(view.rows.map(row => row.verb)).toEqual(['pause', 'pause', null]);
    expect(view.rows[0]?.progress).toBeNull();
    expect(dockRows({ jobs: [waiting, failed] }, allowedVerbs).rows).toEqual([]);
    expect(dockRows({ jobs: [paused] }, allowedVerbs)).toMatchObject({ speed: 0, active: 0, rows: [{ progress: 41, verb: 'resume' }] });
  });

  it('does not resume an interrupted job, pause a queued job or follow a removed row to its replacement', () => {
    const interrupted = { ...paused, interrupted: true };
    expect(dockRows({ jobs: [interrupted] }, allowedVerbs).rows[0]?.verb).toBeNull();
    expect(canRun([interrupted], 'b', 'resume', allowedVerbs)).toBe(false);
    expect(canRun([waiting], 'f', 'pause', allowedVerbs)).toBe(false);
    expect(canRun([probing], 'a', 'pause', allowedVerbs)).toBe(false);
    expect(canRun([{ ...running, state: 'paused' }], 'a', 'pause', allowedVerbs)).toBe(false);
    expect(canRun([paused, probing, running], 'a', 'pause', allowedVerbs)).toBe(true);
  });

  it('only asks for confirmation for a different valid preset, preserving a custom value', () => {
    expect(speedChange(1200, 1200)).toBe(false);
    expect(speedChange(1200, 0)).toBe(true);
    expect(speedChange(0, 2048)).toBe(true);
    expect(speedChange(5120, 5120)).toBe(false);
    expect(speedChange(0, 1200)).toBe(false);
  });
});

describe('Dock timers', () => {
  const outside = { hover: false, pinned: false, focused: false, dragging: false, pending: false, error: false };
  it('expands on hover and auto-collapses only after leaving', () => {
    expect(dockDelay(false, { ...outside, hover: true })).toBe(250);
    expect(dockDelay(false, outside)).toBeNull();
    expect(dockDelay(true, outside)).toBe(1500);
  });
  it.each(['hover', 'pinned', 'focused', 'dragging', 'pending', 'error'])('suspends collapse for %s', key => {
    expect(dockDelay(true, { ...outside, [key]: true })).toBeNull();
  });
});

describe('Dock drop', () => {
  const text = 'https://example.org/a?x=1#file';
  it('declines file drops even with text and ignores HTML-only drops', () => {
    expect(dockDrop(true, text, text)).toBe('empty');
    expect(dockDrop(false, '', '')).toBe('empty');
    expect(dockDrop(false, '', text)).toEqual({ text, uriList: false });
  });
  it('bounds URI comments before filtering, rejecting oversized drops even with valid fallback text', () => {
    expect(dockDrop(false, '#' + 'é'.repeat(32768) + '\n' + text, text)).toBe('limit');
    expect(dockDrop(false, '#comment only', '')).toBe('empty');
    expect(dockDrop(false, '#a\r\n' + text, 'other')).toEqual({ text: '#a\r\n' + text, uriList: true });
    expect(dockDrop(false, '', (text + '\n').repeat(51))).toBe('limit');
  });
});
