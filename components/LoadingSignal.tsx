import type { CSSProperties } from 'react';
import { isLoadingProgress, type LoadingProgress } from '@/lib/loading-progress';
import Logo from './Logo';

type Props = { size?: number } & (
  | { progress?: undefined; label?: never }
  | { progress?: LoadingProgress; label: string }
);

export default function LoadingSignal({ size = 16, label, progress }: Props) {
  const mark = <Logo size={size} loading />;
  if (!isLoadingProgress(progress)) return mark;
  return (
    <span
      className="loading-determinate"
      style={{ '--loading-fraction': progress.completed / progress.total } as CSSProperties}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={progress.total}
      aria-valuenow={progress.completed}
    >
      {mark}
    </span>
  );
}
