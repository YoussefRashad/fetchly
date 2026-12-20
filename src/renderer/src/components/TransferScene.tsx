import { useLayoutEffect, useRef } from 'react';
import { createScene, type SceneProps } from '../model/scene';
import { paintScene } from '../scenePainter';

function attach(canvas: HTMLCanvasElement) {
  const surface = canvas.parentElement;
  const ctx = canvas.getContext('2d');
  if (!surface || !ctx) return;

  const scene = createScene({
    now: () => performance.now(),
    request: callback => requestAnimationFrame(callback),
    cancel: id => cancelAnimationFrame(id),
  }, frame => paintScene(ctx, frame));

  const theme = window.matchMedia('(prefers-color-scheme: dark)');
  let props: SceneProps;
  let context = !ctx.isContextLost();
  let focused = document.hasFocus();
  let intersecting = false;
  let width = 0, height = 0;

  function refresh() {
    scene.update({
      ...props, context, width, height, focused, intersecting, dark: theme.matches,
      visible: document.visibilityState === 'visible',
      dpr: window.devicePixelRatio,
    });
  }

  const resize = new ResizeObserver(([entry]) => {
    if (!entry) return;
    ({ width, height } = entry.contentRect);
    refresh();
  });
  const visibility = new IntersectionObserver(entries => {
    intersecting = entries.at(-1)?.isIntersecting ?? false;
    refresh();
  });
  resize.observe(canvas);
  visibility.observe(canvas);

  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  theme.addEventListener('change', refresh, options);
  document.addEventListener('visibilitychange', refresh, options);
  window.addEventListener('resize', refresh, options);
  window.addEventListener('focus', () => { focused = true; refresh(); }, options);
  window.addEventListener('blur', () => { focused = false; refresh(); }, options);
  canvas.addEventListener('contextlost', () => { context = false; refresh(); }, options);
  canvas.addEventListener('contextrestored', () => { context = true; refresh(); }, options);
  surface.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || !focused || props.reduced || props.modal || !props.speed) return;
    const rect = canvas.getBoundingClientRect();
    scene.point(2 * (event.clientX - rect.left) / rect.width - 1, 2 * (event.clientY - rect.top) / rect.height - 1);
  }, options);
  surface.addEventListener('pointerleave', () => scene.point(0, 0), options);

  return {
    update(next: SceneProps) {
      props = next;
      refresh();
    },
    dispose() {
      scene.dispose();
      listeners.abort();
      resize.disconnect();
      visibility.disconnect();
    },
  };
}

export function TransferScene({ view, speed, reduced, modal }: SceneProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof attach>>(undefined);

  useLayoutEffect(() => {
    try {
      if (canvas.current) scene.current = attach(canvas.current);
    } catch {
      // A 2D context can be unavailable. Summary text is rendered independently.
      return;
    }
    return () => {
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, []);
  useLayoutEffect(() => {
    scene.current?.update({ view, speed, reduced, modal });
  }, [view, speed, reduced, modal]);

  return (
    <canvas ref={canvas} className="transfer-scene" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
  );
}
