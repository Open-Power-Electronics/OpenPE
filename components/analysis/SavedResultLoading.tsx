import LoadingSignal from '../LoadingSignal';

export type SavedResultLoadingStage = 'reading' | 'preparing';

export default function SavedResultLoading({
  analysis,
  stage,
}: {
  analysis: 'spice' | 'thermal' | 'power';
  stage: SavedResultLoadingStage;
}) {
  const message =
    stage === 'reading'
      ? analysis === 'spice'
        ? 'Loading saved SPICE results…'
        : analysis === 'power'
          ? 'Loading saved Pulsim results…'
          : 'Loading saved thermal results…'
      : analysis !== 'thermal'
        ? 'Preparing saved waveforms…'
        : 'Preparing temperature view…';
  return (
    <span
      className="analysis-saved-loading"
      role="status"
      aria-label={message}
      data-saved-result-loading={stage}
    >
      <LoadingSignal />
      <span className="analysis-saved-loading-message" title={message}>
        {message}
      </span>
    </span>
  );
}
