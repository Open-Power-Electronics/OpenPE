import { isLoadingProgress, type LoadingProgress } from '../loading-progress';
import { readLibraryFrames } from './frames';

export type PreviewProgress = (progress?: LoadingProgress) => void;
export const previewAccept = 'application/x-ndjson, application/json';

export async function readPreviewResponse(
  response: Response,
  signal: AbortSignal,
  onProgress?: PreviewProgress,
) {
  const type = response.headers.get('content-type')?.split(';')[0];
  if (type !== 'application/x-ndjson') return response.json();
  let count = 0;
  return readLibraryFrames(response, signal, 384 * 1024 * 1024, (frame) => {
    // Two transfer attempts, each with at most 101 percentage changes and a reset.
    if (++count > 204) throw new Error('Too many preview updates.');
    if (frame.type === 'pending') onProgress?.();
    else if (frame.type === 'progress' && isLoadingProgress(frame) && frame.total <= 32 * 1024 * 1024)
      onProgress?.({ completed: frame.completed, total: frame.total });
    else throw new Error('Invalid preview transfer progress.');
  });
}
