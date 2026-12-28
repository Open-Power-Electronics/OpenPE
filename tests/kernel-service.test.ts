import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { appendFile, copyFile, glob, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { prepareStudioTriangles } from '../components/assembly/render/model-render-job';
import { createPCBDisplaySession } from '../components/layout/pcb-commit-fill';
import { ownProjectData } from '../lib/project/immutable';
import { deferSExprParser, parseNativeSExpr } from '../lib/kernel/kicad';
import {
  assemblyKernel,
  installOpenPEKernel,
  layoutKernel,
  schematicKernel,
} from '../lib/kernel/runtime';
import { startServer } from '../server/index.mjs';
import {
  awaitOpenPEKernel,
  configureOpenPEKernel,
  prepareOpenPEKernel,
} from '../components/openpe-kernel';
import { copperBoard } from './fixtures/copper-fill';
import { kernel, readKernelBytes } from './fixtures/kernel';
import { temporaryDirectory } from './fixtures/temporary-directory';

test('release hosts verify the shared kernel and nested Rust sources without rebuilding', async (t) => {
  const cwd = await temporaryDirectory(t, 'kernel-receipt');
  const copy = async (file: string) => {
    const target = path.join(cwd, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(file, target);
    return target;
  };
  const verify = (valid: boolean) => {
    const run = spawnSync(
      process.execPath,
      [path.resolve('scripts/build-openpe-kernel.mjs'), '--verify'],
      {
        cwd,
        windowsHide: true,
        encoding: 'utf8',
        env: { SystemRoot: process.env.SystemRoot, PATH: cwd, NODE_ENV: 'test' },
      },
    );
    assert.ifError(run.error);
    if (valid) assert.equal(run.status, 0, run.stderr);
    else {
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /shared OpenPE kernel is missing or does not match/);
    }
  };

  for (const file of ['rust-toolchain.toml', 'rust/Cargo.toml', 'rust/Cargo.lock'])
    await copy(file);
  for await (const file of glob('rust/**/*.rs', { exclude: ['rust/target/**'] })) await copy(file);
  const artifact = await copy('public/openpe-kernel.wasm');
  verify(false);
  const receipt = await copy('rust/target/openpe-kernel.sha256');
  const nested = 'rust/layout/triangulation/mod.rs';
  const local = path.join(cwd, nested);
  await writeFile(local, (await readFile(nested, 'utf8')).replace(/\r?\n/g, '\r\n'));
  await writeFile(path.join(cwd, 'rust/target/generated.rs'), '// Not a source input.');
  verify(true);
  await appendFile(local, '\n');
  verify(false);
  await copy(nested);
  await appendFile(artifact, 'x');
  verify(false);
  assert.deepEqual(await readFile(artifact), Buffer.concat([readKernelBytes(), Buffer.from('x')]));
  assert.deepEqual(await readFile(receipt), await readFile('rust/target/openpe-kernel.sha256'));
});

test('only the fixed compiler worker gets Wasm compilation on the production origin', async (t) => {
  const dataDir = await temporaryDirectory(t, 'kernel');
  const service = await startServer({ dataDir, staticDir: path.resolve('public') });
  try {
    const compiler = '/openpe-kernel-worker.js';
    const asset = '/openpe-kernel.wasm';
    const fetchAs = (url: string, destination: string, origin = service.base) =>
      fetch(service.base + url, { headers: { 'Sec-Fetch-Dest': destination, Origin: origin } });
    const policy = (response: Response) => response.headers.get('content-security-policy') ?? '';
    const worker = await fetchAs(compiler, 'worker');
    assert.equal(worker.status, 200);
    assert.match(worker.headers.get('vary') ?? '', /Sec-Fetch-Dest/i);
    assert.match(policy(worker), /script-src 'wasm-unsafe-eval'; connect-src 'self'/);
    assert.doesNotMatch(policy(worker), /'unsafe-eval'|'unsafe-inline'/);
    assert.equal(await worker.text(), await readFile('public' + compiler, 'utf8'));
    for (const dest of ['script', 'document', 'sharedworker', 'empty']) {
      const ordinary = await fetchAs(compiler, dest);
      assert.match(policy(ordinary), /default-src 'self'/);
      assert.doesNotMatch(policy(ordinary), /unsafe-eval/);
      await ordinary.body?.cancel();
    }
    const response = await fetchAs(asset, 'worker');
    assert.equal(response.status, 200);
    assert.doesNotMatch(policy(response), /unsafe-eval/);
    assert.match(response.headers.get('content-type') ?? '', /^application\/wasm/);
    const module = await WebAssembly.compileStreaming(response);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    assert.equal((await fetchAs(compiler, 'worker', 'https://foreign.invalid')).status, 403);
  } finally {
    await service.close();
  }
});

test('empty or rejected inputs cannot advertise an earlier result or a dangling address', () => {
  const { exports } = new WebAssembly.Instance(kernel);
  const { memory } = exports;
  assert.ok(memory instanceof WebAssembly.Memory);
  const call = (name: string, ...args: number[]) => {
    const run = exports[name];
    assert.ok(typeof run === 'function', name);
    return run(...args) as number;
  };
  for (const name of [
    'assembly_indices',
    'assembly_nodes',
    'assembly_order',
    'schematic_output',
    'layout_output',
    'layout_coordinates',
    'kicad_sexpr_output',
  ])
    assert.equal(call(name), 0, name);

  const parse = (input: string) => {
    const address = call('kicad_sexpr_input', input.length);
    assert.ok(address);
    new Uint16Array(memory.buffer, address, input.length).set(
      Array.from(input, (letter) => letter.charCodeAt(0)),
    );
    return call('kicad_sexpr_parse', 0, 1, 100, 0);
  };
  assert.ok(parse('(net 1)') > 0);
  assert.ok(call('kicad_sexpr_output'));
  assert.ok(parse('(net 1') < 0);
  assert.equal(call('kicad_sexpr_output'), 0);

  const address = call('layout_reserve', 6);
  assert.ok(address);
  new Float64Array(memory.buffer, address, 6).set([0, 0, 1, 0, 0, 1]);
  assert.equal(call('layout_triangulate', 0), 3);
  assert.ok(call('layout_output'));
  assert.ok(call('layout_triangulate', 1) < 0);
  assert.equal(call('layout_output'), 0);

  assert.ok(call('schematic_input', 2));
  assert.equal(call('schematic_contacts', 0, 0, 0), 3);
  assert.ok(call('schematic_output'));
  assert.ok(call('schematic_contacts', 0, 0, 10_000_001) < 0);
  assert.equal(call('schematic_output'), 0);
  assert.equal(call('schematic_input', 110_001), 0);
  assert.ok(call('schematic_contacts', 0, 0, 0) < 0);

  assert.ok(call('assembly_mesh', 3, 1));
  assert.equal(call('assembly_tree'), 1);
  assert.ok(call('assembly_nodes') && call('assembly_order'));
  new Uint32Array(memory.buffer, call('assembly_indices'), 3)[1] = 3;
  assert.ok(call('assembly_tree') < 0);
  assert.equal(call('assembly_nodes'), 0);
  assert.equal(call('assembly_order'), 0);
  assert.ok(call('assembly_mesh', 3, 0));
  assert.equal(call('assembly_indices'), 0);
  assert.equal(call('assembly_surface', 1.6, 0, 0, 0), 0);
  new Float64Array(memory.buffer, call('assembly_transform'), 16).set(new THREE.Matrix4().elements);
  assert.ok(call('assembly_surface', 1.6, 0, 0, 0));
  assert.ok(call('assembly_mesh', 3, 0));
  assert.equal(call('assembly_surface', 1.6, 0, 0, 0), 0);
  assert.equal(call('assembly_mesh', 0, 1), 0);
  assert.equal(call('assembly_indices'), 0);
});

test('cancelling one calculation leaves another Workbench free to use the compiled code', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  const created: Compiler[] = [];
  class Compiler {
    stopped = false;
    onmessage?: (event: { data: WebAssembly.Module }) => void;
    constructor(readonly url: string) {
      created.push(this);
    }
    terminate() {
      this.stopped = true;
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: Compiler });
  const warm = prepareOpenPEKernel();
  const first = new AbortController();
  const cancelled = awaitOpenPEKernel(first.signal);
  first.abort(new Error('Closed project'));
  await assert.rejects(cancelled, /Closed project/);
  assert.equal(created.length, 1);
  assert.equal(created[0].url, '/openpe-kernel-worker.js');
  assert.equal(created[0].stopped, false);
  const next = awaitOpenPEKernel(new AbortController().signal);
  created[0].onmessage!({ data: kernel });
  await Promise.all([warm, next]);
  assert.equal(created[0].stopped, true);
  assert.equal(created.length, 1);
  const packets: unknown[] = [];
  const recordInput = () =>
    ({
      postMessage(value: unknown) {
        packets.push(value);
      },
      terminate() {},
    }) as unknown as Worker;
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  scene.add(mesh);
  const job = prepareStudioTriangles(scene, new THREE.Object3D(), recordInput);
  assert.equal(packets.length, 2);
  assert.equal(packets[0], kernel);
  assert.ok(Array.isArray(packets[1]));
  job.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();

  await t.test(
    'full-board and zones-only display workers get the module before their input',
    async () => {
      const source = copperBoard();
      source.zones[0].filledPolygons = [{ points: source.zones[0].outline }];
      for (const field of ['board', 'zones']) {
        if (field === 'zones') source.tracks[0].netId = '';
        packets.length = 0;
        const channel = createPCBDisplaySession(recordInput);
        const pending = channel.open(ownProjectData(source), t.signal);
        channel.dispose();
        await pending;
        assert.equal(packets.length, 2);
        assert.equal(packets[0], kernel);
        assert.ok(packets[1] && typeof packets[1] === 'object' && field in packets[1]);
      }
    },
  );

  let posted: unknown,
    stopped = false;
  const worker = {
    postMessage(value: unknown) {
      posted = value;
    },
    terminate() {
      stopped = true;
    },
  };
  configureOpenPEKernel(worker as unknown as Worker);
  assert.equal(posted, kernel);
  assert.equal(stopped, false);
  worker.postMessage = () => {
    throw new Error('Clone failed');
  };
  assert.throws(() => configureOpenPEKernel(worker as unknown as Worker), /Clone failed/);
  assert.equal(stopped, true);
});

test('both the renderer and the deferred host parser reject imported memory', () => {
  // (module (import "m" "x" (memory 1)))
  const foreign = new WebAssembly.Module(
    Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 2, 8, 1, 1, 109, 1, 120, 2, 0, 1),
  );
  assert.throws(() => installOpenPEKernel(foreign), /Invalid OpenPE kernel imports/);
  const source = '(board)'.padEnd(4096);
  deferSExprParser(() => foreign);
  assert.throws(() => parseNativeSExpr(source, 2), /Invalid OpenPE kernel imports/);
  deferSExprParser(() => kernel);
  assert.deepEqual(parseNativeSExpr(source, 2), ['board']);
});

test('missing or incompatible functions cannot replace any active domain', () => {
  const bytes = readKernelBytes();
  const names = WebAssembly.Module.exports(kernel)
    .filter(({ kind }) => kind === 'function')
    .map(({ name }) => name);
  assert.ok(names.every((name) => /^(?:kicad|schematic|layout|assembly)_/.test(name)));
  installOpenPEKernel(kernel);
  const active = [schematicKernel, layoutKernel, assemblyKernel];
  function rejected(copy: Uint8Array<ArrayBuffer>) {
    const incomplete = new WebAssembly.Module(copy);
    assert.throws(() => installOpenPEKernel(incomplete), /Invalid OpenPE kernel export/);
    assert.equal(schematicKernel, active[0]);
    assert.equal(layoutKernel, active[1]);
    assert.equal(assemblyKernel, active[2]);
    assert.deepEqual(parseNativeSExpr('(ok)'.padEnd(4096), 2), ['ok']);
  }
  for (const name of names) {
    // Rename one export in a private copy without changing any function.
    const copy = Uint8Array.from(bytes);
    copy[bytes.indexOf(name)] = '_'.charCodeAt(0);
    rejected(copy);
  }
  // Keep the entire export set but swap functions accepting one and four arguments.
  const input = 'kicad_sexpr_input';
  const parse = 'kicad_sexpr_parse';
  const copy = Uint8Array.from(bytes);
  copy.set(Buffer.from(input), bytes.indexOf(parse));
  copy.set(Buffer.from(parse), bytes.indexOf(input));
  rejected(copy);
});
