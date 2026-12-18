import { observeGraphicsContexts, verifyGraphicsContexts } from './webgpu-test-helpers.mjs';
// Browser-side instrumentation only. Desktop runs observe submissions and
// buffer permissions without changing usage flags or asking for any pixels.
// Optical fixtures may explicitly request copies of selected storage buffers.
export function observeModelViewport({ capture = false } = {}) {
  const commands = new WeakMap(),
    contexts = new WeakMap();
  const paints = new Map(),
    buffers = new Map(),
    textures = new Map();
  const stats = {
    devices: 0,
    canvasFrames: 0,
    readBuffers: 0,
    reads: 0,
    transfers: 0,
    submits: {},
  };
  const entry = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = entry.call(this, type, ...args);
    if (context && type === 'webgpu') contexts.set(this, { type, context });
    return context;
  };
  window.modelGPUProbe = {
    stats,
    buffers,
    textures,
    inspect(canvas) {
      const current = contexts.get(canvas);
      if (!current) throw new Error('No observed Assembly drawing context.');
      const { type, context } = current;
      const result = { ...stats, actual: type, ...canvas.closest('.pcb-model-canvas')?.dataset };
      if (!(context instanceof GPUCanvasContext)) throw new Error('Expected a WebGPU canvas.');
      result.renderer = ['WebGPU', stats.vendor, stats.architecture, stats.description]
        .filter(Boolean)
        .join(' ');
      const token = window.graphicsContexts?.attached.get(canvas);
      result.sameDevice =
        window.testAssemblyContext === context &&
        token?.device === window.testAssemblyDevice &&
        !token?.lost;
      return result;
    },
    async read(label) {
      const device = window.testAssemblyDevice;
      const source = paints.get(label);
      if (!capture || !device || !source) throw new Error('No fixture storage for ' + label);
      const stage = device.createBuffer({
        label: 'Test readback',
        size: source.size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      try {
        const batch = device.createCommandEncoder();
        batch.copyBufferToBuffer(source, 0, stage, 0, source.size);
        device.queue.submit([batch.finish()]);
        await stage.mapAsync(GPUMapMode.READ);
        return stage.getMappedRange().slice(0);
      } finally {
        if (stage.mapState === 'mapped') stage.unmap();
        stage.destroy();
      }
    },
  };
  if (!navigator.gpu) return;
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (descriptor) {
    const device = await request.call(this, descriptor);
    if (descriptor?.label !== 'OpenPE 3D') return device;
    stats.devices++;
    window.testAssemblyDevice = device;
    stats.vendor = this.info?.vendor;
    stats.architecture = this.info?.architecture;
    stats.description = this.info?.description;
    const create = device.createBuffer.bind(device);
    const encode = device.createCommandEncoder.bind(device);
    const submit = device.queue.submit.bind(device.queue);
    device.createCommandEncoder = (desc) => {
      const encoder = encode(desc);
      const finish = encoder.finish.bind(encoder);
      encoder.finish = (arg) => {
        const command = finish(arg);
        if (desc?.label) commands.set(command, desc.label);
        return command;
      };
      return encoder;
    };
    device.queue.submit = (list) => {
      for (const command of list) {
        const name = commands.get(command);
        if (name) stats.submits[name] = (stats.submits[name] ?? 0) + 1;
      }
      return submit(list);
    };
    const tracked = (map, resource, label) => {
      map.set(resource, label);
      const destroy = resource.destroy.bind(resource);
      resource.destroy = () => {
        if (paints.get(label) === resource) paints.delete(label);
        map.delete(resource);
        destroy();
      };
    };
    if (capture) {
      const texture = device.createTexture.bind(device);
      device.createTexture = (desc) => {
        const item = texture(desc);
        tracked(textures, item, desc.label);
        return item;
      };
    }
    device.createBuffer = (desc) => {
      const snapshot =
        capture &&
        [
          'Assembly resolve',
          'Test radiance',
          'Assembly guide normals',
          'Assembly guide colours',
          'Assembly reconstruction',
        ].includes(desc.label);
      const item = create(
        snapshot ? { ...desc, usage: desc.usage | GPUBufferUsage.COPY_SRC } : desc,
      );
      // The half-float RGBA resolve buffer has eight bytes per working pixel.
      if (desc.label === 'Assembly resolve') stats.resolvePixels = item.size / 8;
      if (snapshot) paints.set(desc.label, item);
      if (capture) tracked(buffers, item, desc.label);
      if (desc.usage & GPUBufferUsage.MAP_READ) {
        stats.readBuffers++;
        const map = item.mapAsync.bind(item);
        item.mapAsync = (...args) => {
          stats.reads++;
          return map(...args);
        };
      }
      return item;
    };
    return device;
  };
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (desc) {
    if (desc.device === window.testAssemblyDevice) {
      window.testAssemblyContext = this;
      const texture = GPUCanvasContext.prototype.getCurrentTexture.bind(this);
      this.getCurrentTexture = () => {
        stats.canvasFrames++;
        return texture();
      };
    }
    return configure.call(this, desc);
  };
  const copy = GPUCommandEncoder.prototype.copyTextureToBuffer;
  GPUCommandEncoder.prototype.copyTextureToBuffer = function (...args) {
    stats.transfers++;
    return copy.apply(this, args);
  };
}

// Verify the context installed on the actual editing surface and its device.
export async function observeEditingBackend(page) {
  await page.addInitScript(observeGraphicsContexts);
  await page.addInitScript(observeModelViewport);
  return async () => {
    // The canvas is attached before shader warmup finishes.
    await page.locator('.pcb-model-canvas[data-presentation-backend] canvas').waitFor();
    const view = await page
      .locator('.pcb-model-canvas canvas')
      .evaluate((canvas) => window.modelGPUProbe.inspect(canvas));
    await verifyGraphicsContexts(page);
    if (
      view.actual !== 'webgpu' ||
      view.viewportBackend !== 'webgpu' ||
      view.presentationBackend !== 'webgpu' ||
      !view.sameDevice ||
      !view.submits['Assembly edit'] ||
      !view.canvasFrames ||
      view.readBuffers ||
      view.reads ||
      view.transfers
    )
      throw Error('Unexpected Assembly editing path ' + JSON.stringify(view));
    return view.actual;
  };
}
