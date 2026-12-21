import { describe, expect, it, vi } from 'vitest';
import { cues, SoundSession, type SoundSink } from '../../src/renderer/src/model/sound';
import * as studio from '../../src/renderer/src/model/studio';

const custom = { accent: 'plum', background: 'dots', scene: 'ember', pack: 'glass' } as const;
const initial = { accent: 'blue', background: 'plain', scene: 'original', pack: 'classic' };

it('keeps all preview cues in a stable order', () => {
  expect(cues).toEqual(['pause', 'resume', 'finish']);
});

describe('Studio profile', () => {
  it('persists just the four preferences, never an audio unlock or other application data', () => {
    const set = vi.fn();
    const input = { ...custom, enabled: true, unrelated: 'discard' };
    expect(studio.saveStudio(input, set)).toBe(true);
    expect(set).toHaveBeenCalledOnce();
    const [key, value] = set.mock.calls[0]!;
    expect(key).toBe('fetchly.studio.v1');
    expect(JSON.parse(value)).toEqual(custom);
    expect(studio.loadStudio(k => k === key ? value : null)).toEqual(custom);
  });

  it.each([null, '[]', 'null', '{', '"text"', 'x'.repeat(2048),
    ...[{ enabled: true }, { pack: ['glass'] }, { accent: 'constructor' }, { background: 'url()' },
      { scene: 'invalid' }, { pack: null }].map(p => JSON.stringify({ ...custom, ...p })),
  ])('rejects unknown or malformed settings %#', value => {
    expect(studio.loadStudio(() => value)).toEqual(initial);
  });

  it('isolates unavailable profile storage and reports a failed write', () => {
    const blocked = () => { throw new Error(); };
    expect(studio.loadStudio(blocked)).toEqual(initial);
    expect(studio.saveStudio(custom, blocked)).toBe(false);
  });
});

function session() {
  const sink = { resume: vi.fn<SoundSink['resume']>(async () => {}), play: vi.fn(), stop: vi.fn(), dispose: vi.fn() };
  const active = vi.fn(() => true);
  const sound = new SoundSession(sink, active, () => () => {}, vi.fn(), () => 0);
  return { sound, sink, active };
}

describe('Studio audio', () => {
  it('never unlocks a muted session for a preview or plays in the background', async () => {
    const { sound, active, sink } = session();
    await sound.preview('pause', 'glass');
    expect(sink.resume).not.toHaveBeenCalled();
    await sound.toggle();
    active.mockReturnValue(false);
    await sound.preview('pause', 'glass');
    expect(sink.play).not.toHaveBeenCalled();
    active.mockReturnValue(true);
    await sound.preview('resume', 'wood');
    expect(sink.play.mock.calls).toEqual([['resume', 'wood']]);
  });

  it.each(['mute', 'background', 'cancel', 'dispose', 'replace'])('invalidates a pending preview on %s', async reason => {
    const { sound, sink } = session();
    await sound.toggle();
    let resume!: () => void;
    sink.resume.mockImplementationOnce(() => new Promise(resolve => { resume = resolve; }));
    const pending = sound.preview('finish', 'wood');
    if (reason === 'mute') await sound.toggle();
    if (reason === 'background') sound.background();
    if (reason === 'cancel') sound.endPreview();
    if (reason === 'dispose') sound.dispose();
    if (reason === 'replace') await sound.preview('pause', 'glass');
    resume();
    await pending;
    expect(sink.play.mock.calls).toEqual(reason === 'replace' ? [['pause', 'glass']] : []);
  });

  it('stops the previous preview before starting another and silences failed previews', async () => {
    const { sound, sink } = session();
    await sound.toggle();
    await sound.preview('finish', 'wood');
    sink.play.mockRejectedValueOnce(new Error());
    await sound.preview('pause', 'classic');
    expect(sink.stop).toHaveBeenCalledTimes(2);
    expect(sink.stop.mock.invocationCallOrder[0]).toBeLessThan(sink.play.mock.invocationCallOrder[1]!);
    await sound.preview('resume', 'glass');
    expect(sink.play.mock.calls).toEqual([['finish', 'wood'], ['pause', 'classic']]);
  });
});
