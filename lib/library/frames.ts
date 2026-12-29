/** Consume a single authenticated library stream. Scan each received chunk
 * once, even when the final mesh or PNG spans many chunks. */
export async function readLibraryFrames(
  response: Response,
  signal: AbortSignal,
  maxFrameLength: number,
  onFrame: (frame: Record<string, unknown>) => void,
) {
  if (!response.body || response.headers.get('content-type')?.split(';')[0] !== 'application/x-ndjson')
    throw new Error('Invalid library stream.');
  const reader = response.body
    .pipeThrough(new TextDecoderStream('utf-8', { fatal: true }), { signal })
    .getReader();
  let pending = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) throw new Error('Library stream ended before the results arrived.');
      let start = 0;
      for (;;) {
        const end = value.indexOf('\n', start);
        const part = value.slice(start, end < 0 ? undefined : end);
        if (pending.length + part.length > maxFrameLength)
          throw new Error('Library response is too large.');
        pending += part;
        if (end < 0) break;
        signal.throwIfAborted();
        const frame = JSON.parse(pending);
        if (!frame || typeof frame !== 'object' || Array.isArray(frame))
          throw new Error('Invalid library response.');
        if (frame.type === 'result' || frame.type === 'error') {
          // Consume EOF before releasing the reader. Cancelling just after
          // the final newline otherwise aborts completed Chromium requests.
          if (end + 1 !== value.length || !(await reader.read()).done)
            throw new Error('Unexpected data after the final library frame.');
          signal.throwIfAborted();
          if (frame.type === 'result' && Object.hasOwn(frame, 'result')) return frame.result;
          if (frame.type === 'error' && typeof frame.error === 'string')
            throw Object.assign(
              new Error(frame.error.slice(0, 4000)),
              typeof frame.code === 'string' && frame.code.length <= 128 ? { code: frame.code } : {},
            );
          throw new Error('Invalid final library frame.');
        }
        onFrame(frame);
        pending = '';
        start = end + 1;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
