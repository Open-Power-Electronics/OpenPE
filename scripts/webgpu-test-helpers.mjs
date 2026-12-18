import assert from 'node:assert/strict';

// Browser-only observation. Count every prohibited request, including requests
// that returned null. Record the device configured on the actual canvas.
export function observeGraphicsContexts() {
  const stats = { webgpu: 0, webglRequests: 0, configured: 0 };
  const attached = new WeakMap();
  window.graphicsContexts = { stats, attached };
  for (const prototype of [HTMLCanvasElement.prototype, globalThis.OffscreenCanvas?.prototype]) {
    if (!prototype) continue;
    const context = prototype.getContext;
    prototype.getContext = function (kind, ...args) {
      if (/^(experimental-)?webgl2?$/i.test(kind)) stats.webglRequests++;
      const result = context.call(this, kind, ...args);
      if (kind === 'webgpu' && result) stats.webgpu++;
      return result;
    };
  }
  if (!globalThis.GPUCanvasContext) return;
  const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    const texture = getCurrentTexture.call(this);
    const token = attached.get(this.canvas);
    if (token) token.frames++;
    return texture;
  };
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (descriptor) {
    configure.call(this, descriptor);
    stats.configured++;
    const token = { device: descriptor.device, lost: false, frames: 0 };
    attached.set(this.canvas, token);
    token.device.lost.then(() => {
      token.lost = true;
    });
  };
}

export async function verifyGraphicsContexts(page, requireGPU = true) {
  const stats = await page.evaluate(() => window.graphicsContexts.stats);
  assert.equal(stats.webglRequests, 0, 'OpenPE must never request WebGL.');
  if (requireGPU) assert.ok(stats.webgpu && stats.configured, 'Expected a WebGPU canvas.');
  return stats;
}

/** Confirm an active swap chain and, optionally, recover it on the same DOM node. */
export async function verifyPreviewCanvas(page, locator, { loss = false } = {}) {
  await locator.waitFor();
  const canvas = await locator.elementHandle();
  await page.waitForFunction((node) => {
    const gpu = window.graphicsContexts.attached.get(node);
    return gpu?.frames && !gpu.lost && node.dataset.presentationBackend === 'webgpu';
  }, canvas);
  if (loss) {
    await canvas.evaluate((node) => {
      const current = window.graphicsContexts.attached.get(node);
      node.priorPreviewDevice = current.device;
      current.device.destroy();
    });
    await page.waitForFunction((node) => {
      const gpu = window.graphicsContexts.attached.get(node);
      return (
        node.isConnected &&
        gpu?.frames &&
        !gpu.lost &&
        gpu.device !== node.priorPreviewDevice &&
        node.dataset.viewportBackend === 'webgpu' &&
        node.dataset.presentationBackend === 'webgpu'
      );
    }, canvas);
    await canvas.evaluate((node) => {
      delete node.priorPreviewDevice;
    });
  }
  await canvas.dispose();
  return verifyGraphicsContexts(page);
}
