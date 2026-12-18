import { bakeRenderImages, type ModelImagesRequest } from './model-render-images';

self.onmessage = ({ data }: MessageEvent<ModelImagesRequest>) => {
  try {
    const reply = bakeRenderImages(data);
    const transfer: ArrayBuffer[] = [];
    if (reply.sky) transfer.push(reply.sky.pixels.buffer);
    for (const entry of reply.maps) if (entry) transfer.push(entry.data.buffer);
    self.postMessage(reply, { transfer });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Studio surface preparation failed.',
    });
  }
};
