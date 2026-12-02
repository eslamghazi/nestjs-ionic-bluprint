import type { CSSProperties } from 'react';

interface Props {
  /** Shape: a text line, a block, or a circle (avatars). */
  variant?: 'line' | 'rect' | 'circle';
  width?: CSSProperties['width'];
  height?: CSSProperties['height'];
  className?: string;
}

/** Placeholder block. Decorative: the container that loads should carry `aria-busy`. */
export function Skeleton({ variant = 'line', width, height, className = '' }: Props) {
  const shape = variant === 'circle' ? 'rounded-full' : variant === 'rect' ? 'rounded-xl' : 'rounded';
  const size: CSSProperties = {
    width: width ?? (variant === 'circle' ? 40 : '100%'),
    height: height ?? (variant === 'line' ? '1rem' : variant === 'circle' ? 40 : 96),
  };
  return <div aria-hidden="true" style={size} className={`bg-surface-2 motion-safe:animate-pulse ${shape} ${className}`} />;
}

/** A paragraph: `lines` bars, the last one shorter. */
export function SkeletonText({ lines = 3 }: { lines?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} width={i === lines - 1 && lines > 1 ? '60%' : '100%'} />
      ))}
    </div>
  );
}

/** Rows of cells for list/table screens. */
export function SkeletonRows({ rows = 5, cols = 3 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} className="border-t border-line" aria-hidden="true">
          {Array.from({ length: cols }, (_, c) => (
            <td key={c} className="px-3 py-3">
              <Skeleton />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
