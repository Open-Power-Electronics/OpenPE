import { installOpenPEKernel } from '../../../lib/kernel/runtime';
import type { ModelGeometryInput, ModelGeometryReply } from './model-render-geometry';
import { packStudioTriangles } from './model-render-triangles';

self.onmessage = ({ data }: MessageEvent<ModelGeometryInput | WebAssembly.Module>) => {
  if (!Array.isArray(data)) return installOpenPEKernel(data);
  try {
    const result = packStudioTriangles(data);
    self.postMessage(result satisfies ModelGeometryReply, {
      transfer: Object.values(result).map((array) => array.buffer),
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Render geometry preparation failed.',
    } satisfies ModelGeometryReply);
  }
};
