import type { View } from './presentation';

export interface SceneProps {
  view: View;
  speed: number;
  reduced: boolean;
  modal: boolean;
}

interface Surface {
  width: number;
  height: number;
  dpr: number;
  dark: boolean;
  view: View;
}

export interface SceneInput extends SceneProps, Surface {
  visible: boolean;
  focused: boolean;
  intersecting: boolean;
  context: boolean;
}

export interface SceneFrame extends Surface {
  phase: number;
  amplitude: number;
  yaw: number;
  tilt: number;
  sparse: boolean;
}

// Compress bytes per second to a visual range. Do not round or feed it back into the figures.
export function sceneSpeed(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return Math.min(1, Math.log1p(speed / 524288) / Math.log(65));
}

export function sceneMode(input: SceneInput): 'off' | 'static' | 'animate' {
  if (!input.context || !input.visible || !input.intersecting || input.width <= 0 || input.height <= 0) return 'off';
  if (input.reduced || !input.focused || input.modal || !sceneSpeed(input.speed)) return 'static';
  return 'animate';
}

interface Clock {
  now(): number;
  request(tick: (now: number) => void): number;
  cancel(id: number): void;
}

const interval = 1000 / 30;
const bound = (value: number) => Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0;

/** One controller per mounted surface. Only this controller requests frames. */
export function createScene(clock: Clock, draw: (frame: SceneFrame) => void) {
  let input: SceneInput;
  let pending: number | null = null;
  let last: number | null = null;
  let deadline = 0;
  let still = false, disposed = false;
  let phase = 0, amplitude = 0, yaw = 0, tilt = 0, x = 0, y = 0;
  let samples = 0, overBudget = 0, sparse = false, exhausted = false;

  function paint() {
    const { width, height, dpr, dark, view } = input;
    const start = clock.now();
    try {
      draw({ width, height, dpr: Math.min(2, dpr), dark, view, phase, amplitude, yaw, tilt, sparse });
    } catch {
      // Decoration must not take down the figures or retry every tick.
      disposed = true;
      return;
    }
    if (still) return;

    // A window of 30 samples tolerates one slow draw before p95 reaches the 8 ms limit.
    if (clock.now() - start >= 8) overBudget++;
    if (++samples === 30) {
      if (overBudget > 1) {
        exhausted = sparse;
        sparse = true;
      }
      samples = overBudget = 0;
    }
  }

  function schedule() {
    if (pending !== null || disposed || exhausted) return;
    const id = clock.request(now => {
      if (id !== pending || disposed) return;
      pending = null;
      // Anchor deadlines to the display clock. Allow timestamp rounding at 60 Hz,
      // without accumulating early draws or chasing missed frames after a stall.
      if (last === null || (now >= deadline - 0.5 && now - last >= interval * 0.8)) {
        deadline = (last === null || now - deadline >= interval ? now : deadline) + interval;
        const dt = last === null ? 0 : Math.min(0.08, (now - last) / 1000);
        last = now;
        const ease = 1 - Math.exp(-dt * 8);
        amplitude += (sceneSpeed(input.speed) - amplitude) * ease;
        yaw += (x - yaw) * ease;
        tilt += (y - tilt) * ease;
        phase += dt * (0.32 + amplitude * 1.25);
        paint();
      }
      schedule();
    });
    pending = id;
  }

  function stop() {
    if (pending !== null) clock.cancel(pending);
    pending = last = null;
    x = y = yaw = tilt = 0;
  }

  function update(next: SceneInput) {
    if (disposed) return;
    const prev = input;
    input = next;
    const mode = sceneMode(next);
    if (mode === 'animate' && !exhausted) {
      still = false;
      if (last === null) amplitude = sceneSpeed(next.speed);
      schedule();
      return;
    }

    stop();
    if (mode === 'off') {
      still = false;
      return;
    }
    // Freeze the composition even as progress snapshots continue to change.
    if (still && prev.view === next.view && prev.dark === next.dark && prev.width === next.width &&
        prev.height === next.height && prev.dpr === next.dpr) return;
    still = true;
    amplitude = sceneSpeed(next.speed);
    paint();
  }

  return {
    update,
    point(horizontal: number, vertical: number) {
      if (pending === null) return;
      x = bound(horizontal);
      y = bound(vertical);
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
}
