import { createHomeExample } from '../../scripts/read-example-project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from '../../server/index.mjs';
import { serializeProject } from '../../lib/project/model';
import { FileGrants } from '../../electron/file-grants.cjs';
import { createBlankProject } from '../../lib/project/blank';
import { attachOnlineFootprint } from '../../lib/library/project-assets';
import { parseSExpr } from '../../lib/kicad/sexpr';
import {
  validateComponentStepBodies,
  type ComponentStepBody,
} from '../../lib/assembly/component-step';
import { componentStepGeometry } from '../../server/model-cad-kernel.mjs';
test('component model routes require the service token, reject foreign origins and bound request shape', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'openpe-component-route-'));
  const server = await startServer({ dataDir: root });
  try {
    const post = (route: string, headers: Record<string, string>, body: unknown) =>
      fetch(server.base + '/api/' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    for (const route of [
      'component-model',
      'component-model/library',
      'component-model/draw',
      'library-package',
    ]) {
      assert.equal((await post(route, {}, {})).status, 401);
      assert.equal(
        (
          await post(
            route,
            { 'X-OpenPE-Token': server.token, Origin: 'https://foreign.invalid' },
            {},
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await post(
            route,
            { 'X-OpenPE-Token': server.token },
            { path: 'C:/private.step', url: 'https://foreign.invalid/model.step' },
          )
        ).status,
        422,
      );
    }
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});

const solids: ComponentStepBody[] = [
  { kind: 'box', position: { x: -1.5, y: 1, z: 1 }, size: { x: 2, y: 4, z: 2 }, rotation: 90 },
  {
    kind: 'cylinder',
    position: { x: 1, y: 0, z: -0.5 },
    size: { x: 0.2, y: 0.2, z: 1 },
    rotation: 0,
  },
];

test('component STEP preserves the mounting plane, independent solids and sub-mm leads', () => {
  const geometry = componentStepGeometry(solids);
  assert.match(geometry, /Box\(volume0\) = \{-1,-2,-1,2,4,2\};/);
  assert.match(geometry, /Rotate .*90\*Pi\/180.*solid0.*\nTranslate \{-1.5,1,1\}.*solid0/);
  assert.match(geometry, /Cylinder\(volume1\) = \{0,0,-0.5,0,0,1,0.1,2\*Pi\};/);
  assert.match(geometry, /Translate \{1,0,-0.5\}.*solid1/);
  assert.doesNotMatch(geometry, /Coherence|Boolean/);
  const copy = validateComponentStepBodies(solids);
  copy[0].size.x = 10;
  assert.equal(solids[0].size.x, 2);
  const box = solids[0];
  for (const invalid of [
    [],
    Array(65).fill(box),
    [{ ...box, rotation: 361 }],
    [{ ...box, rotationX: 361 }],
    [{ ...box, rotationY: -361 }],
    [{ ...box, bore: 0.1 }],
    [{ ...solids[1], bore: 0 }],
    [{ ...solids[1], bore: 0.181 }],
    [{ ...solids[1], bore: '0.1' }],
    [{ ...box, kind: 'cylinder' }],
    [{ ...box, kind: 'box); SystemCall("ignored");' }],
    [{ ...box, position: { ...box.position, z: Infinity } }],
    [{ ...box, size: { ...box.size, x: 0.001 } }],
    [{ ...box, size: { ...box.size, script: 'ignored' } }],
  ]) {
    assert.throws(() => validateComponentStepBodies(invalid));
    assert.throws(() => componentStepGeometry(invalid));
  }
});

test('component STEP cuts the local bore before rotating Z, Y, X and placing the ring', () => {
  const ring = { ...solids[1], rotation: 17, rotationX: -90, rotationY: 35, bore: 0.18 };
  assert.deepEqual(validateComponentStepBodies([ring]), [ring]);
  const geometry = componentStepGeometry([ring, solids[0]]);
  assert.match(geometry, /Cylinder\(tool0\) = \{0,0,-0.51,0,0,1.02,0.09,2\*Pi\};/);
  assert.match(geometry, /ring0\(\) = BooleanDifference.*solid0\(\).*tool0.*Delete/);
  const sequence = [
    'BooleanDifference',
    'Rotate {{0,0,1}, {0,0,0}, 17*Pi/180} { Volume{ring0()}; }',
    'Rotate {{0,1,0}, {0,0,0}, 35*Pi/180} { Volume{ring0()}; }',
    'Rotate {{1,0,0}, {0,0,0}, -90*Pi/180} { Volume{ring0()}; }',
    'Translate {1,0,-0.5} { Volume{ring0()}; }',
    'volume1 = newv;',
  ];
  let previous = -1;
  for (const statement of sequence) {
    const index = geometry.indexOf(statement);
    assert.ok(index > previous, statement);
    previous = index;
  }
});

test('drawing route validates before CAD, verifies STEP bytes, and only stages a portable path', async (t) => {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, 'component-draw-'));
  const fixture = await readFile(
    'resources/example-catalog/footprints/models/Diode_SMD.3dshapes/D_MicroMELF.step',
    'latin1',
  );
  const calls: string[] = [];
  const server = await startServer({
    dataDir: root,
    componentStepRunner: async (source: string) => {
      calls.push(source);
      if (calls.length === 1) throw new Error('private CAD log');
      // Retain the STEP header and application context, with no tessellatable solids.
      if (calls.length === 2)
        return Buffer.from(fixture.slice(0, fixture.indexOf('#3 =')) + 'ENDSEC;\nEND-ISO-10303-21;');
      return Buffer.from(
        fixture.replace('2017-04-30T14:24:33', `2026-01-01T00:00:0${calls.length}`),
        'latin1',
      );
    },
  });
  t.after(async () => {
    await server.close();
    assert.equal(path.relative(root, await realpath(root)), '');
    await rm(root, { recursive: true, force: true });
  });
  const post = (body: unknown) =>
    fetch(server.base + '/api/component-model/draw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-OpenPE-Token': server.token },
      body: JSON.stringify(body),
    });
  for (const input of [
    { bodies: [] },
    { bodies: solids, path: 'foreign.step' },
    { bodies: solids, name: '../foreign' },
    { bodies: solids, name: 'foreign\n' },
    { bodies: [{ ...solids[0], code: 'ignored' }] },
  ])
    assert.equal((await post(input)).status, 422);
  assert.equal(calls.length, 0);
  const failure = await post({ bodies: solids });
  assert.equal(failure.status, 422);
  assert.doesNotMatch(await failure.text(), /private CAD log/);
  assert.equal((await post({ bodies: solids })).status, 422);
  const success = await post({ bodies: solids });
  assert.equal(success.status, 200);
  const selection = await success.json();
  assert.deepEqual(Object.keys(selection), ['path']);
  assert.match(selection.path, /^\$\{KIPRJMOD\}\/models\/[a-f0-9]{64}\.step$/);
  assert.deepEqual(await (await post({ bodies: solids })).json(), selection);
  const named = await (await post({ bodies: solids, name: 'Panel-Model' })).json();
  assert.equal(named.path, selection.path.replace('/models/', '/models/Panel-Model-'));
  assert.deepEqual(
    await server.componentModels.read(named.path),
    await server.componentModels.read(selection.path),
  );
  assert.deepEqual(calls, Array(5).fill(componentStepGeometry(solids)));
});

test(
  'component STEP generation is bounded and cancelled on disconnect or shutdown',
  { timeout: 30_000 },
  async (t) => {
    const parent = path.resolve('test-results');
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(path.join(parent, 'component-draw-'));
    const started = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<void>();
    const active: AbortSignal[] = [];
    const server = await startServer({
      dataDir: root,
      componentStepRunner: async (_source: string, signal = new AbortController().signal) => {
        active.push(signal);
        if (active.length === 2) started.resolve();
        return new Promise<never>((_, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              disconnected.resolve();
              reject(signal.reason);
            },
            { once: true },
          );
        });
      },
    });
    t.after(async () => {
      await server.close();
      assert.equal(path.relative(root, await realpath(root)), '');
      await rm(root, { recursive: true, force: true });
    });
    const draw = (signal?: AbortSignal) =>
      fetch(server.base + '/api/component-model/draw', {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OpenPE-Token': server.token },
        body: JSON.stringify({ bodies: solids }),
      });
    const control = new AbortController();
    const first = draw(control.signal);
    const second = draw();
    await started.promise;
    const busy = await draw();
    assert.equal(busy.status, 422);
    assert.match(await busy.text(), /busy/);
    control.abort();
    await assert.rejects(first, { name: 'AbortError' });
    await disconnected.promise;
    assert.equal(active.filter((s) => s.aborted).length, 1);
    await server.close();
    assert.equal((await second).status, 422);
    assert.equal(active.length, 2);
    assert.ok(active.every((s) => s.aborted));
  },
);

test('unsaved grants preview exact pinned and imported models without authorizing project files', async (t) => {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, 'component-preview-'));
  const grants = new FileGrants();
  const server = await startServer({
    dataDir: root,
    componentModelFiles: { resolve: (id: string) => grants.location(id) },
  });
  t.after(async () => {
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  const project = createHomeExample('reference-lm25017-wson8-flybuck');
  const footprint = project.pcb!.footprints.find((item) =>
    item.libraryId.startsWith('Package_SON:WSON-8-1EP'),
  )!;
  const pinnedPath = footprint.models![0].path;
  // Each request exercises a distinct grant. Large model serialization can
  // outlive the previous loopback connection's keep-alive window.
  const headers = {
    'Content-Type': 'application/json',
    'X-OpenPE-Token': server.token,
    Connection: 'close',
  };
  const request = (fileId: string) =>
    fetch(server.base + '/api/component-model', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: serializeProject(project), fileId, footprintId: footprint.id, index: 0 }),
    });
  const unsaved = grants.create();
  const pinned = await request(unsaved);
  assert.equal(pinned.status, 200);
  assert.ok((await pinned.json()).meshes.length);

  footprint.models![0].path = pinnedPath.replace('/models/', '/other/');
  const unknown = await request(unsaved);
  assert.equal(unknown.status, 422);
  assert.match((await unknown.json()).error, /Save the project/);

  const projectFile = path.resolve(
    'examples/references/lm25017-wson8-flybuck/lm25017-wson8-flybuck.kicad_pro',
  );
  footprint.models![0].path = pinnedPath;
  const savedGrant = grants.create();
  grants.assign(savedGrant, projectFile);
  const saved = await request(savedGrant);
  assert.equal(saved.status, 200);
  assert.ok((await saved.json()).meshes.length);

  const imported = await server.componentModels.importFile(
    path.join(path.dirname(projectFile), pinnedPath.slice('${KIPRJMOD}/'.length)),
    new AbortController().signal,
  );
  footprint.models![0].path = imported.path;
  const cached = await request(unsaved);
  assert.equal(cached.status, 200);
  assert.ok((await cached.json()).meshes.length);
  const packageId = 'JLCPCB:C7593';
  const withLocalPackage = attachOnlineFootprint(createBlankProject(), {
    id: packageId,
    projectAssets: true,
    footprint: parseSExpr(`(footprint "C7593" (model "${imported.path}"))`),
  });
  const previewPackage = (selector: object) =>
    fetch(server.base + '/api/component-model', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: serializeProject(withLocalPackage), fileId: unsaved, index: 0, ...selector }),
    });
  const packagePreview = await previewPackage({ libraryId: packageId });
  assert.equal(packagePreview.status, 200);
  assert.ok((await packagePreview.json()).meshes.length);
  assert.equal((await previewPackage({ libraryId: 'JLCPCB:C9999' })).status, 422);
  assert.equal((await previewPackage({ libraryId: packageId, footprintId: footprint.id })).status, 422);
  grants.release(unsaved);
  const revoked = await request(unsaved);
  assert.equal(revoked.status, 422);
  assert.match((await revoked.json()).error, /no file access grant/);
  assert.equal((await previewPackage({ libraryId: packageId })).status, 422);
});
