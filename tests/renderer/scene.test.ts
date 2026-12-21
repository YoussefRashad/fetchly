import { describe, expect, it } from 'vitest';
import { createScene, sceneMode, sceneSpeed, type SceneInput, type SceneFrame } from '../../src/renderer/src/model/scene';

const active: SceneInput = {
  visible: true, focused: true, intersecting: true, modal: false, context: true, reduced: false,
  view: 'pulse', speed: 2 ** 20, dark: false, width: 520, height: 116, dpr: 3,
};

function fixture() {
  let now = 0, next = 0, cost = 1;
  const draws: SceneFrame[] = [];
  const pending = new Map<number, (time: number) => void>();
  const clock = {
    now: () => now,
    request(callback: (time: number) => void) {
      const id = next++;
      pending.set(id, callback);
      return id;
    },
    cancel(id: number) { pending.delete(id); },
  };
  function mount() {
    const scene = createScene(clock, frame => {
      if (cost < 0) throw new Error('lost');
      draws.push(frame);
      now += cost;
    });
    scene.update(active);
    return scene;
  }
  function tick(ms = 34) {
    now += ms;
    const callbacks = [...pending.values()];
    pending.clear();
    for (const cb of callbacks) cb(now);
  }
  return { scene: mount(), pending, draws, tick, mount, setCost: (ms: number) => { cost = ms; } };
}

describe('scene policy', () => {
  it.each([NaN, -1, -Infinity, Infinity, 0])('treats %s as idle', speed => {
    expect(sceneSpeed(speed)).toBe(0);
    expect(sceneMode({ ...active, speed })).toBe('static');
  });
  it('keeps finite extreme speeds bounded and responds to normal speeds', () => {
    expect(sceneSpeed(Number.MAX_VALUE)).toBe(1);
    expect(sceneSpeed(active.speed)).toBeGreaterThan(0);
    expect(sceneSpeed(active.speed)).toBeLessThan(sceneSpeed(active.speed * 10));
    expect(sceneMode(active)).toBe('animate');
  });
  it.each([
    { visible: false }, { intersecting: false }, { context: false }, { width: 0 }, { height: 0 },
  ])('never paints while off %o, even in reduced motion', reason => {
    const { scene, pending, draws } = fixture();
    const input = { ...active, ...reason, reduced: true };
    expect(sceneMode(input)).toBe('off');
    scene.update(input);
    expect(draws).toHaveLength(0);
    expect(pending.size).toBe(0);
  });
  it.each([{ focused: false }, { modal: true }, { reduced: true }, { speed: 0 }])(
    'shows a still frame without a pending callback %o', reason => {
      const { scene, pending, draws } = fixture();
      const input = { ...active, ...reason };
      expect(sceneMode(input)).toBe('static');
      scene.update(input);
      scene.point(0.5, -1);
      scene.update(input);
      expect(pending.size).toBe(0);
      expect(draws).toHaveLength(1);
      scene.update({ ...input, view: 'atlas', dark: true });
      expect(draws.at(-1)).toMatchObject({ view: 'atlas', dark: true, yaw: 0, tilt: 0 });
      expect(pending.size).toBe(0);
    },
  );
});

describe('scene lifetime', () => {
  it('coalesces rapid resizes, caps DPR and throttles paints to 30 fps', () => {
    const { scene, pending, draws, tick } = fixture();
    for (let width = 1; width <= 800; width++) scene.update({ ...active, width });
    expect(pending.size).toBe(1);
    tick();
    expect(draws).toHaveLength(1);
    expect(draws[0]).toMatchObject({ width: 800, dpr: 2 });
    for (let i = 0; i < 100; i++) tick(5);
    expect(draws.length).toBeGreaterThan(10);
    expect(draws.length).toBeLessThanOrEqual(16);
  });
  it('keeps a steady 30 fps with a display clock rounded to 0.1 ms', () => {
    const { tick, draws, setCost } = fixture();
    setCost(0);
    for (let i = 0; i < 120; i++) tick(i % 3 === 1 ? 16.6 : 16.7);
    expect(draws).toHaveLength(60);
  });
  it('slows speed changes, bounds pointer movement and clamps time after long gaps', () => {
    const { scene, tick, draws } = fixture();
    tick();
    const first = draws[0]!;
    scene.update({ ...active, speed: Number.MAX_VALUE });
    scene.point(99, -99);
    tick();
    const second = draws[1]!;
    expect(second.amplitude).toBeGreaterThan(first.amplitude);
    expect(second.amplitude).toBeLessThan(1);
    expect(second.yaw).toBeGreaterThan(0);
    expect(second.tilt).toBeLessThan(0);
    tick(60000);
    const last = draws.at(-1)!;
    expect(last.phase - second.phase).toBeLessThan(0.2);
    expect(last.yaw).toBeLessThanOrEqual(1);
    expect(last.tilt).toBeGreaterThanOrEqual(-1);
  });
  it('halts on hide or context loss, resumes without catch-up and ignores stale callbacks after disposal', () => {
    const { scene, mount, tick, pending, draws } = fixture();
    tick();
    const first = draws[0]!;
    for (const reason of [{ visible: false }, { context: false }, { intersecting: false }]) {
      scene.update({ ...active, ...reason });
      expect(pending.size).toBe(0);
      tick(60000);
      scene.update(active);
      tick();
      expect(draws.at(-1)!.phase - first.phase).toBeLessThan(0.2);
    }
    const [late] = [...pending.values()];
    const count = draws.length;
    scene.dispose();
    expect(pending.size).toBe(0);
    const next = mount();
    late!(1000);
    expect(pending.size).toBe(1);
    expect(draws).toHaveLength(count);
    next.dispose();
    expect(pending.size).toBe(0);
  });
  it('drops density then stops on sustained excessive draw cost', () => {
    const { setCost, tick, pending, draws, scene } = fixture();
    setCost(10);
    for (let i = 0; i < 60; i++) tick();
    expect(draws[0]!.sparse).toBe(false);
    expect(draws.at(-1)!.sparse).toBe(true);
    scene.update({ ...active, speed: 99 });
    expect(pending.size).toBe(0);
  });
  it('does not permanently punish a single slow frame', () => {
    const { setCost, tick, pending, draws } = fixture();
    setCost(20);
    tick();
    setCost(1);
    for (let i = 0; i < 60; i++) tick();
    expect(draws.at(-1)!.sparse).toBe(false);
    expect(pending.size).toBe(1);
  });
  it('contains paint errors and never loops on failure', () => {
    const { tick, setCost, scene, pending } = fixture();
    setCost(-1);
    expect(() => tick()).not.toThrow();
    scene.update(active);
    expect(pending.size).toBe(0);
  });
});
