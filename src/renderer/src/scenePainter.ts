import type { SceneFrame } from './model/scene';

type Brush = CanvasRenderingContext2D;

function pulse(ctx: Brush, { width, height, dark, sparse, amplitude, phase, yaw, tilt, view }: SceneFrame) {
  const ink = ctx.createLinearGradient(0, 0, width, 0);
  const blue = dark ? '#8584ff' : '#3b47d1';
  const aqua = dark ? '#53f2da' : '#00847f';
  ink.addColorStop(0, blue + '00');
  ink.addColorStop(0.25, blue);
  if (view === 'atlas') {
    // Let the waveform fade behind the projected stack in the center.
    ink.addColorStop(0.45, blue + '00');
    ink.addColorStop(0.55, aqua + '00');
  } else {
    ink.addColorStop(0.56, dark ? '#67caff' : '#057fd3');
  }
  ink.addColorStop(0.83, aqua);
  ink.addColorStop(1, aqua + '00');
  ctx.strokeStyle = ink;

  // The far edge is pinched toward the vanishing point, so overscan both ends.
  const rows = sparse ? 19 : 38;
  const steps = sparse ? 72 : Math.min(200, Math.max(100, Math.ceil(width / 4)));
  const lift = 0.245 + 0.11 * amplitude;
  for (let row = 0; row <= rows; row++) {
    const depth = row / rows - 0.5;
    const scale = 1 / (1 - depth * 0.35);
    ctx.lineWidth = (sparse ? 1.15 : 0.85) * scale;
    ctx.globalAlpha = (dark ? 0.32 : 0.25) + 0.42 * Math.cos(depth * Math.PI);
    ctx.beginPath();
    for (let step = 0; step <= steps; step++) {
      const u = 1.24 * step / steps - 0.12;
      const x = u + depth * yaw * 0.125;
      const field = 0.59 * Math.sin(11 * x + 4 * depth - 0.72 * phase)
        + 0.28 * Math.sin(16 * x - 4.5 * depth + 0.57 * phase)
        + 0.13 * Math.cos(27 * x + 5 * depth - 0.39 * phase);
      const y = depth * (0.33 + 0.06 * tilt) - lift * field;
      ctx.lineTo(width * (0.5 + (u - 0.5) * scale), height * (0.485 + 0.48 * Math.tanh(y * scale / 0.48)));
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// Chamfer the corners before projection, so that the bevels turn with the plates.
const rim = [
  [-0.84, -1], [0.84, -1], [1, -0.84], [1, 0.84],
  [0.84, 1], [-0.84, 1], [-1, 0.84], [-1, -0.84],
] as const;
const arrow = [
  [-0.13, -0.71], [0.13, -0.71], [0.13, 0.12], [0.36, -0.15], [0.52, 0.05],
  [0, 0.72], [-0.52, 0.05], [-0.36, -0.15], [-0.13, 0.12],
] as const;
interface Point { x: number; y: number; depth: number }

function polygon(ctx: Brush, points: Point[], fill: CanvasGradient | string, stroke: string) {
  ctx.beginPath();
  for (const point of points) ctx.lineTo(point.x, point.y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function atlas(ctx: Brush, { width, height, dark, sparse, phase, amplitude, yaw, tilt }: SceneFrame) {
  const unit = Math.min(width * 0.32, height * 0.315);
  const angle = 0.73 + yaw * 0.32 + 0.14 * Math.sin(phase * 0.52);
  const elevation = 0.49 + tilt * 0.13;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const up = Math.sin(elevation), forward = Math.cos(elevation);
  function project(x: number, y: number, z: number): Point {
    const depth = z * forward + y * up;
    const scale = unit / (1 - 0.08 * depth);
    return { x: x * scale, y: (z * up - y * forward) * scale, depth };
  }

  ctx.translate(width / 2, height * 0.49);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.85;
  ctx.save();
  ctx.translate(0, unit * 1.16);
  ctx.scale(1, 0.235);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.7 * unit);
  shadow.addColorStop(0, dark ? '#010935b0' : '#2c46b676');
  shadow.addColorStop(1, '#2346c400');
  ctx.fillStyle = shadow;
  ctx.fillRect(-2 * unit, -2 * unit, 4 * unit, 4 * unit);
  ctx.restore();

  const gap = 0.435 + 0.055 * amplitude * Math.sin(phase * 1.25);
  // With the eye always above the stack, upper plates occlude lower ones.
  // Sort the faces inside each plate separately, including the thin bevels.
  for (let layer = 0; layer < 4; layer++) {
    const level = (layer - 1.5) * gap + 0.035 * amplitude * Math.sin(phase);
    const corners = (y: number) => rim.map(([x, z]) => project(x * cos - z * sin, y, x * sin + z * cos));
    const top = corners(level + 0.079);
    const bottom = corners(level - 0.079);
    const cap = ctx.createLinearGradient(-unit, -unit, unit, unit);
    cap.addColorStop(0, layer === 3 ? '#85f5e5' : '#91ecf6df');
    cap.addColorStop(0.54, layer === 3 ? '#197ae8' : '#507af1ab');
    cap.addColorStop(1, '#3536bfec');
    const faces: { points: Point[]; fill: CanvasGradient | string; depth: number }[] = [
      { points: top, fill: cap, depth: level * up },
    ];
    for (let i = 0; i < top.length; i++) {
      const next = (i + 1) % top.length;
      const a = top[i]!, b = top[next]!, c = bottom[next]!, d = bottom[i]!;
      if ((b.x - a.x) * (d.y - a.y) >= (b.y - a.y) * (d.x - a.x)) continue;
      const fill = i % 2 ? '#9beeffbd' : i === 4 ? '#5ba0f9cf' : '#2339b2d4';
      faces.push({ points: [a, b, c, d], fill, depth: (a.depth + b.depth + c.depth + d.depth) / 4 });
    }
    faces.sort((a, b) => a.depth - b.depth);
    for (const face of faces) polygon(ctx, face.points, face.fill, '#ddfaff9c');
    if (!sparse) {
      const inset = top.map(p => ({ ...p, x: p.x * 0.92, y: p.y * 0.92 - level * unit * forward * 0.08 }));
      polygon(ctx, inset, '#ffffff08', '#e4ffff4a');
    }
    if (layer === 3) {
      polygon(ctx, arrow.map(([x, z]) => project(x, level + 0.1, z)), '#fff', '#efffff');
    }
  }
}

export function paintScene(ctx: Brush, frame: SceneFrame) {
  const { width, height, dpr } = frame;
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  if (ctx.canvas.width !== w) ctx.canvas.width = w;
  if (ctx.canvas.height !== h) ctx.canvas.height = h;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (frame.view === 'pulse') pulse(ctx, frame);
  else {
    if (width > height * 2.5) pulse(ctx, { ...frame, sparse: true });
    atlas(ctx, frame);
  }
}
