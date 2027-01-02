import { readExampleProject } from '../../scripts/read-example-project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectCore } from '../../core/project-core';
import { materializedCircuitTree } from '../../lib/circuit';
import { exampleProject } from '../../lib/project/example';
import { projectFromNativeFiles, projectNativeFilesSnapshot } from '../../lib/kicad/project';
import { ownProjectData } from '../../lib/project/immutable';
import { projectNativeFiles, serializeProject } from '../../lib/project/model';
import { formatProjectJson, rememberNativeSourceJson } from '../../lib/project/json';
import {
  child,
  children,
  parseSExpr,
  primeSExprJsonChildren,
  quote,
  renderNativeSExpr,
  val,
  writeSExpr,
  writeSExprJsonPayload,
  type SExpr,
} from '../../lib/kicad/sexpr';

test('native fragment measurements include indentation and the final LF across cache changes', () => {
  const owned = ownProjectData<SExpr>([
    'footprint',
    quote('Ω中😀\n\\'),
    ['at', '0', '-0.000'],
    ['polygon', ['pts', ['xy', '1.0', '2']]],
  ]);
  const mutable = ['property', '"initial"'];
  const source: SExpr = ['root', mutable, owned, [], ['xy', '1', '2']];
  Object.freeze(source);
  for (const atom of [
    '"\ud800"',
    '"é😀"',
    '"\udfff"',
    '"raw\0control"',
    '"escaped\\u0000"',
    'ok',
  ]) {
    mutable[1] = atom;
    let node = source;
    for (let depth = 0; depth < 5; depth++) {
      primeSExprJsonChildren(node);
      const body = writeSExpr(structuredClone(node));
      const expected = body.includes('\0') ? undefined : Buffer.byteLength(body + '\n');
      assert.deepEqual(renderNativeSExpr(node), { body, textBytes: expected });
      assert.equal(writeSExprJsonPayload(node), JSON.stringify(body).slice(1, -1));
      node = ['nested', node];
    }
  }
  const bad = ownProjectData<SExpr>(['a', ['b', 'c\0d']]);
  primeSExprJsonChildren([bad]);
  assert.equal(renderNativeSExpr([bad]).textBytes, undefined);
  assert.equal(renderNativeSExpr(bad).textBytes, undefined);
});

test('regenerated schematic chunks retain exact fields, library order and destination instances', (t) => {
  const native = projectNativeFiles(exampleProject(), 'Filter.kicad_pro');
  const file = native.files.find((item) => item.name.endsWith('.kicad_sch'))!;
  file.source = file.source.replace('(kicad_sch', '(kicad_sch\n    ');
  const core = new ProjectCore(projectFromNativeFiles(native));
  const clean = core.getSnapshot();
  const block = () =>
    child(materializedCircuitTree(core.getSnapshot().project!.schematic), 'lib_symbols');
  const initial = block();
  assert.ok(initial);
  const check = () => {
    const snapshot = core.getSnapshot();
    const detached = structuredClone(snapshot.project!);
    assert.equal(snapshot.source, serializeProject(detached));
    assert.deepEqual(JSON.parse(snapshot.source).nativeFiles, projectNativeFiles(detached));
    for (const name of ['Filter', 'Renamed', 'Third', 'Fourth', 'Filter']) {
      const entry = name + '.kicad_pro';
      assert.deepEqual(
        projectNativeFiles(snapshot.project!, entry),
        projectNativeFiles(detached, entry),
      );
    }
  };
  check();
  const sheet = clean.project!.schematic;
  core.replaceSchematic({
    ...sheet,
    parts: sheet.parts.map((part, i) =>
      i ? part : { ...part, value: 'R Ω中😀\\\"\n', x: part.x + 1.27 },
    ),
  });
  assert.equal(block(), initial);
  check();
  const current = core.getSnapshot().project!;
  const board = current.pcb!;
  core.replaceBoard({
    ...board,
    footprints: board.footprints.map((item, i) =>
      i ? item : { ...item, libraryId: 'OpenPE:Different' },
    ),
  });
  const saved = core.getNativeFiles().files.find((item) => item.name === file.name)!;
  const symbol = children(parseSExpr(saved.source), 'symbol').find(
    (node) => val(child(node, 'uuid')) === board.footprints[0].symbolId,
  )!;
  const footprint = children(symbol, 'property').find((field) => val(field) === 'Footprint');
  assert.equal(val(footprint, 2), 'OpenPE:Different');
  check();
  core.replaceSchematic({
    ...current.schematic,
    libraries: Object.fromEntries(Object.entries(sheet.libraries).reverse()),
  });
  assert.notEqual(block(), initial);
  check();
  const revised = core.getSnapshot().project!;
  const packet = projectNativeFilesSnapshot(revised);
  assert.ok(core.undo());
  assert.ok(core.redo());
  assert.equal(projectNativeFilesSnapshot(revised), packet);
  assert.notEqual(core.getNativeFiles(), packet);
  // Exercise collection deterministically, including the renamed board
  // and a revision that regenerated both the root sheet and board.
  const collected = t.mock.method(WeakRef.prototype, 'deref', () => undefined);
  try {
    for (let i = 0; i < 3; i++) {
      assert.ok(core.undo());
      check();
    }
    assert.equal(core.getSnapshot().source, clean.source);
    assert.equal(
      core.getNativeFiles().files.find((item) => item.name === file.name)!.source,
      file.source,
    );
    for (let i = 0; i < 3; i++) {
      assert.ok(core.redo());
      check();
    }
    assert.ok(collected.mock.callCount() > 0);
  } finally {
    collected.mock.restore();
  }
});

test('owned native JSON chunks preserve Unicode and surrogate boundaries through indentation eviction', (t) => {
  const node = ownProjectData<SExpr>([
    'root',
    ['text', quote('é中😀\\"\r\n\t\u2028\u2029')],
    ['raw', '\ud800'],
    ['raw', '\udfff'],
    ['nested', ['raw', '\ud800\udfff']],
  ]);
  const expected = new Map(
    [0, 1, 2, 3, 4, 8].map((depth) => [
      depth,
      JSON.stringify(writeSExpr(node, depth)).slice(1, -1),
    ]),
  );
  const stringify = JSON.stringify;
  let calls = 0;
  const mocked = t.mock.method(JSON, 'stringify', (value: unknown, ...args: unknown[]) => {
    calls++;
    return Reflect.apply(stringify, JSON, [value, ...args]);
  });
  try {
    for (const depth of [0, 1, 2])
      assert.equal(writeSExprJsonPayload(node, depth), expected.get(depth));
    assert.equal(calls, 3);
    assert.equal(writeSExprJsonPayload(node, 1), expected.get(1));
    assert.equal(calls, 3, 'An exact owned node/depth retains its encoded chunk.');
    assert.equal(writeSExprJsonPayload(node, 3), expected.get(3));
    assert.equal(calls, 4);
    assert.equal(writeSExprJsonPayload(node, 0), expected.get(0));
    assert.equal(calls, 5, 'The fourth indentation variant evicts an earlier one.');
  } finally {
    mocked.mock.restore();
  }
  for (const depth of [8, 2, 0, 4, 1]) {
    const root = [...node];
    primeSExprJsonChildren(root, depth);
    assert.equal(writeSExprJsonPayload(root, depth), expected.get(depth));
    assert.equal(writeSExprJsonPayload(structuredClone(node), depth), expected.get(depth));
  }
});

test('mutable and caller-frozen syntax follows changed descendants after chunk preparation', () => {
  const nested: SExpr = ['text', quote('Original')];
  const node: SExpr = ['root', nested];
  Object.freeze(node);
  primeSExprJsonChildren(node);
  const before = writeSExprJsonPayload(node);
  nested[1] = quote('Changed é😀\ud800');
  const after = writeSExprJsonPayload(node);
  assert.notEqual(after, before);
  assert.equal(after, JSON.stringify(writeSExpr(node)).slice(1, -1));
});

test('owned file encoders are one-shot, discarded on format-cache hits and retryable after failure', () => {
  const file = ownProjectData({ name: 'Current.kicad_pcb', source: 'é😀\\"\n'.repeat(512) });
  const expected = formatProjectJson(structuredClone(file));
  let calls = 0;
  rememberNativeSourceJson(file, () => {
    calls++;
    return JSON.stringify(file.source);
  });
  assert.equal(formatProjectJson(file), expected);
  assert.equal(formatProjectJson(file), expected);
  assert.equal(calls, 1);
  rememberNativeSourceJson(file, () => {
    throw new Error('A cached format must discard this encoder without running it.');
  });
  assert.equal(formatProjectJson(file), expected);
  const nested = { child: { child: file } };
  assert.equal(formatProjectJson(nested), formatProjectJson(structuredClone(nested)));

  const retry = ownProjectData({ ...file, name: 'Retry.kicad_pcb' });
  rememberNativeSourceJson(retry, () => {
    calls++;
    throw new Error('Injected encoding failure');
  });
  assert.throws(() => formatProjectJson(retry), /Injected encoding failure/);
  assert.equal(formatProjectJson(retry), formatProjectJson(structuredClone(retry)));
  assert.equal(calls, 2, 'A failed encoder is not invoked again on retry.');
  for (const caller of [{ ...file }, Object.freeze({ ...file, name: 'Caller.kicad_pcb' })]) {
    rememberNativeSourceJson(caller, () => {
      throw new Error('Unowned encoder must not run.');
    });
    assert.equal(formatProjectJson(caller), formatProjectJson(structuredClone(caller)));
  }
});

test('EMC clean native bytes and changed Core Source remain exact through chunk encoding and rejection', () => {
  const input = readExampleProject('emc-flyback-demo');
  assert.ok(input.nativeFiles);
  const original = input.nativeFiles.files.find((file) => file.name.endsWith('.kicad_pcb'))!;
  original.source = original.source
    .replace('(kicad_pcb', '(kicad_pcb\n  ')
    .replace('(descr "', '(descr "Encoded metadata é😀 ');
  const core = new ProjectCore(input, { nativeEntryName: 'Managed.kicad_pro' });
  const clean = core.getSnapshot();
  assert.equal(
    projectNativeFiles(clean.project!).files.find((file) => file.name === original.name)!.source,
    original.source,
  );
  assert.equal(clean.undoDepth, 0);
  const selectedId = clean.project!.pcb!.tracks.find((track) => !track.locked)!.id;
  for (let step = 0; step < 4; step++) {
    const board = core.getSnapshot().project!.pcb!;
    assert.equal(
      core.replaceBoard({
        ...board,
        tracks: board.tracks.map((track) =>
          track.id === selectedId
            ? {
                ...track,
                start: { ...track.start, y: track.start.y + 0.125 },
                end: { ...track.end, y: track.end.y + 0.125 },
              }
            : track,
        ),
      }),
      true,
    );
    const snapshot = core.getSnapshot();
    const detached = structuredClone(snapshot.project!);
    assert.equal(snapshot.source, serializeProject(detached));
    assert.deepEqual(projectNativeFiles(snapshot.project!), projectNativeFiles(detached));
    assert.deepEqual(core.getNativeFiles(), projectNativeFiles(detached, 'Managed.kicad_pro'));
    const encoded = JSON.parse(snapshot.source);
    const file = encoded.nativeFiles.files.find((file: { name: string }) =>
      file.name.endsWith('.kicad_pcb'),
    );
    assert.match(file.source, /Encoded metadata é😀/);
    assert.deepEqual(Object.keys(file).sort(), ['name', 'source']);
    assert.equal(serializeProject(snapshot.project!), snapshot.source);
  }
  const accepted = core.getSnapshot();
  assert.throws(
    () => core.commitProject({ ...accepted.project!, id: accepted.project!.pcb!.id }),
    /duplicate UUID/,
  );
  assert.equal(core.getSnapshot(), accepted);
  assert.throws(
    () =>
      serializeProject(
        ownProjectData({
          ...accepted.project!,
          extensions: { oversized: 'x'.repeat(48_000_000) },
        }),
      ),
    /48 MB/,
  );
  assert.equal(core.getSnapshot(), accepted);
  core.undo();
  assert.equal(
    core.getSnapshot().source,
    serializeProject(structuredClone(core.getSnapshot().project!)),
  );
  core.redo();
  assert.equal(core.getSnapshot().project, accepted.project);
  assert.equal(core.getSnapshot().source, accepted.source);
  // A new branch after undo must rebuild replaced pour trees and merge
  // the retained metadata just like an independent writer.
  core.undo();
  const prior = core.getSnapshot().project!;
  const board = prior.pcb!;
  core.replaceBoard({
    ...board,
    tracks: board.tracks.map((track) =>
      track.id === selectedId ? { ...track, width: track.width + 0.01 } : track,
    ),
  });
  const branch = core.getSnapshot();
  assert.equal(branch.redoDepth, 0);
  assert.equal(branch.source, serializeProject(structuredClone(branch.project!)));
  assert.deepEqual(
    core.getNativeFiles(),
    projectNativeFiles(structuredClone(branch.project!), 'Managed.kicad_pro'),
  );
});
