import HomeBackdrop from './HomeBackdrop';
import Logo from './Logo';
import type { LibrarySearchProgress } from '@/lib/library-search';

export type LoadingStatus = { label: string; heading?: string; detail?: string };

export function LoadingProgress({
  label,
  progress: { completed, total },
  showLabel = true,
}: {
  label: string;
  progress: LibrarySearchProgress;
  showLabel?: boolean;
}) {
  return (
    <span className="loading-progress">
      {showLabel && (
        <span className="loading-caption" aria-hidden="true">
          {label}
        </span>
      )}
      <span className="loading-caption" aria-hidden="true">
        {completed} / {total} loaded
      </span>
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
  label = 'Loading workspace',
  heading,
  detail,
  panel = false,
  progress,
}: Partial<LoadingStatus> & {
  panel?: boolean;
  progress?: LibrarySearchProgress | null;
}) {
  return (
    <div
      className={panel ? 'panel-loading' : 'loading-screen'}
      role="status"
      aria-label={label}
      aria-description={heading && detail ? `${heading} ${detail}` : (heading ?? detail)}
    >
      <HomeBackdrop />
      <span className="loading-content">
        <span className="loading-mark" aria-hidden="true">
          <Logo size={80} />
          <span className="loading-signal" />
        </span>
        <span className="loading-details">
          <strong className="loading-title">
            <span>{heading ?? label}</span>
            {detail && (
              <>
                {' '}
                <span>{detail}</span>
              </>
            )}
          </strong>
          {heading && <span className="loading-caption">{label}</span>}
          {progress && <LoadingProgress label={label} progress={progress} showLabel={false} />}
        </span>
      </span>
    </div>
  );
}
