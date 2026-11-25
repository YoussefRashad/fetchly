import { LOGO_SHAPES, strokePath } from '../../../shared/logo';

interface Props {
  size?: number;
  className?: string;
}

/** The Fetchly mark, drawn back to front from the shared shapes. Its colours are its own, and it does not mirror under RTL. */
export function LogoMark({ size = 24, className }: Props) {
  return (
    <svg
      className={className ? `logo-mark ${className}` : 'logo-mark'}
      viewBox="0 0 256 256"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {LOGO_SHAPES.map((shape, i) =>
        shape.kind === 'rect' ? (
          <rect key={i} x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.radius} fill={shape.fill} />
        ) : shape.kind === 'stroke' ? (
          <path key={i} d={strokePath(shape)} fill="none" stroke={shape.color} strokeWidth={shape.width} strokeLinecap="round" />
        ) : (
          <polygon key={i} points={shape.points.map(([x, y]) => `${x},${y}`).join(' ')} fill={shape.fill} />
        ),
      )}
    </svg>
  );
}
