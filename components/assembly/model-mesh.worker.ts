import { decodeModelBuffers, type MeshReply } from './model-mesh-transfer';

// One immutable response per worker. No URL, host connection or project state.
self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const { meshes, transfer } = decodeModelBuffers(new TextDecoder().decode(data));
    self.postMessage({ meshes } satisfies MeshReply, { transfer });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Unable to decode the component mesh.',
    } satisfies MeshReply);
  }
};
