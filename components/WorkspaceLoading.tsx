import HomeBackdrop from './HomeBackdrop';
import Logo from './Logo';
import type { LibrarySearchProgress } from '@/lib/library-search';

export type LoadingStatus = { label: string; detail?: string };

export function LoadingProgress({
  label,
  progress: { completed, total },
  showCaption = true,
}: {
  label: string;
  progress: LibrarySearchProgress;
  showCaption?: boolean;
}) {
  return (
    <span className="loading-progress">
      {showCaption && (
        <>
          <span className="loading-caption" aria-hidden="true">
            {label}
          </span>
          <span className="loading-caption" aria-hidden="true">
            {completed} / {total} loaded
          </span>
        </>
      )}
      <span
        className="determinate-progress"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
      >
        <span style={{ width: `${(completed / total) * 100}%` }} />
      </span>
    </span>
  );
}

export default function WorkspaceLoading({
  label,
  detail,
  panel = false,
  progress,
}: LoadingStatus & {
  panel?: boolean;
  progress?: LibrarySearchProgress | null;
}) {
  const description = [progress && `${progress.completed} / ${progress.total} loaded`, detail]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      className={panel ? 'panel-loading' : 'loading-screen'}
      role="status"
      aria-label={label}
      aria-description={description || undefined}
    >
      <HomeBackdrop />
      <span className="loading-content">
        <span className="loading-mark" aria-hidden="true">
          <Logo size={80} />
          <span className="loading-signal" />
        </span>
        <span className="loading-message">
          <span className="loading-caption loading-status" title={label}>
            {label}
          </span>
          {description && (
            <span className="loading-caption" title={description}>
              {description}
            </span>
          )}
        </span>
        {progress && <LoadingProgress label={label} progress={progress} showCaption={false} />}
      </span>
    </div>
  );
}
