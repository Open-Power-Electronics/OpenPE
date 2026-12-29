import type { LoadingProgress } from '@/lib/loading-progress';
import HomeBackdrop from './home/HomeBackdrop';
import LoadingSignal from './LoadingSignal';

export type LoadingStatus = { label: string; detail?: string; progress?: LoadingProgress };

export default function WorkspaceLoading({
  label,
  detail,
  progress,
  panel = false,
}: LoadingStatus & { panel?: boolean }) {
  return (
    <div
      className={panel ? 'panel-loading' : 'loading-screen'}
      role="status"
      aria-label={label}
      aria-description={detail || undefined}
    >
      <HomeBackdrop />
      <span className="loading-content">
        <LoadingSignal size={80} label={label} progress={progress} />
        <span className="loading-message">
          <span className="loading-caption loading-status" title={label}>
            {label}
          </span>
          {detail && (
            <span className="loading-caption" title={detail}>
              {detail}
            </span>
          )}
        </span>
      </span>
    </div>
  );
}
