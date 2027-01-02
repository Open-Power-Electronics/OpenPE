// Repeatable in-memory timings; never opens Electron, providers or a solver,
// reads application data, downloads resources or writes project files.
// Use node --expose-gc for retained history or fresh first edits.
import { readExampleFiles, readExampleProject } from '../read-example-project';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ProjectCore } from '../../core/project-core';
import { homeExampleCatalog } from '../../lib/home-examples';
import { installOpenPEKernel } from '../../lib/kernel/runtime';
import { prepareCleanBoardSource, serializeNativeProject } from '../../lib/kicad/project';
import { createNativeProjectDirtyChecker } from '../../lib/project/native-dirty';
import { importDocumentForAdmission, projectNativeFiles } from '../../lib/project/model';
import { participatesInSimulation } from '../../lib/simulation/participation';

const args = process.argv.slice(2);
const history = args[0] === '--history';
const firstEdit = args[0] === '--first-edit';
if (history || firstEdit) args.shift();
const filter = args[0] === 'all' ? '' : (args[0] ?? homeExampleCatalog[0].id);
const samples = Number(args[1] ?? (history ? 60 : 8));
assert.ok(
  Number.isInteger(samples) && samples >= 1 && samples <= 100 && args.length <= 2,
  'Usage: project-runtime.ts [--history | --first-edit] [example filter | all] [samples: 1-100]',
);
const cases = homeExampleCatalog.filter((entry) => entry.id.includes(filter));
assert.ok(cases.length, 'No Home project matched the requested filter.');
const round = (value: number) => Math.round(value * 10000) / 10000;

function nextPosition(part: { x: number; y: number }) {
  return { x: Number((part.x + 1.27).toFixed(4)), y: part.y };
}

async function retainedHeap() {
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(global.gc, 'Use node --expose-gc for this measurement.');
  global.gc();
  return process.memoryUsage().heapUsed;
}

function stateDigest(source: string, files: ReturnType<ProjectCore['getNativeFiles']>) {
  return createHash('sha256')
    .update(source, 'utf16le')
    .update(JSON.stringify(files), 'utf16le')
    .digest('hex');
}

async function measureFirstEdit(id: string) {
  const native = readExampleFiles(id);
  const expected = new Map<string, string>();
  // The next collection runs after the previous Core and undo stack leave scope.
  function run(sample: number, edit: 'title' | 'move', prepared: boolean) {
    const opening = performance.now();
    const source = serializeNativeProject(native);
    const core = new ProjectCore(importDocumentForAdmission(source), {
      nativeEntryName: native.entry,
    });
    const { project } = core.getSnapshot();
    assert.ok(project);
    const original = core.getNativeFiles();
    const dirty = createNativeProjectDirtyChecker();
    assert.equal(dirty(project, source, native.entry), false);
    const sheet = project.schematic;
    const part = sheet.parts.find((item) => !item.ref.startsWith('#'));
    assert.ok(part);
    const idle = performance.now();
    let slices = 0;
    if (prepared) for (const _ of prepareCleanBoardSource(project)) slices++;
    const start = performance.now();
    if (edit === 'title')
      core.commitProject({
        ...project,
        schematic: { ...sheet, title: 'Changed benchmark schematic' },
      });
    else
      core.execute('part.properties', {
        schematicId: sheet.id,
        partId: part.id,
        position: nextPosition(part),
      });
    const snapshot = core.getSnapshot();
    const files = core.getNativeFiles();
    const changed = dirty(snapshot.project, source, native.entry);
    const end = performance.now();
    assert.ok(changed);
    assert.equal(snapshot.undoDepth, 1);
    const hash = stateDigest(snapshot.source, files);
    if (expected.has(edit)) assert.equal(hash, expected.get(edit));
    else expected.set(edit, hash);
    assert.ok(core.undo());
    assert.equal(core.getSnapshot().source, source);
    assert.equal(dirty(core.getSnapshot().project, source, native.entry), false);
    assert.deepEqual(core.getNativeFiles(), original);
    assert.ok(core.redo());
    assert.equal(core.getSnapshot().source, snapshot.source);
    assert.equal(dirty(core.getSnapshot().project, source, native.entry), true);
    assert.deepEqual(core.getNativeFiles(), files);
    console.log(
      JSON.stringify({
        id,
        operation: 'first edit',
        sample,
        edit,
        prepared,
        slices,
        hash,
        openMs: round(idle - opening),
        preparationMs: round(start - idle),
        editMs: round(end - start),
      }),
    );
  }
  for (let sample = 0; sample < samples; sample++) {
    for (const edit of ['title', 'move'] as const) {
      for (const prepared of sample % 2 ? [true, false] : [false, true]) {
        await retainedHeap();
        run(sample, edit, prepared);
      }
    }
  }
}

async function measureHistory(id: string) {
  const core = new ProjectCore(readExampleProject(id));
  const { project, source } = core.getSnapshot();
  assert.ok(project);
  const filename = projectNativeFiles(project).entry;
  core.setNativeEntryName(filename);
  const dirty = createNativeProjectDirtyChecker();
  const partId = project.schematic.parts.find((part) => !part.ref.startsWith('#'))?.id;
  assert.ok(partId);

  // Consume the full text as a Source view would. Only keep digests here so
  // the benchmark itself cannot retain a copy of every historical document.
  const digest = (index: number) => {
    const snapshot = core.getSnapshot();
    const files = core.getNativeFiles();
    assert.equal(files.entry, filename);
    assert.equal(dirty(snapshot.project, source, filename), index > 0);
    return stateDigest(snapshot.source, files);
  };
  const expected = [digest(0)];
  const baseline = await retainedHeap();
  for (let edit = 1; edit <= samples; edit++) {
    const schematic = core.getSnapshot().project!.schematic;
    const part = schematic.parts.find((item) => item.id === partId)!;
    core.execute('part.properties', {
      schematicId: schematic.id,
      partId,
      position: nextPosition(part),
    });
    assert.equal(core.getSnapshot().undoDepth, Math.min(60, edit));
    expected.push(digest(edit));
    assert.notEqual(expected[edit], expected[edit - 1]);
  }
  const edited = await retainedHeap();
  const steps = core.getSnapshot().undoDepth;
  for (let i = samples - 1; i >= samples - steps; i--) {
    assert.ok(core.undo());
    assert.equal(digest(i), expected[i], `Undo changed the state at edit ${i}.`);
  }
  assert.equal(core.undo(), false);
  for (let i = samples - steps + 1; i <= samples; i++) {
    assert.ok(core.redo());
    assert.equal(digest(i), expected[i], `Redo changed the state at edit ${i}.`);
  }
  assert.equal(core.redo(), false);
  const replayed = await retainedHeap();
  assert.equal(core.getSnapshot().undoDepth, steps);
  console.log(
    JSON.stringify({
      id,
      operation: 'retained history after component moves',
      samples,
      steps,
      node: process.version,
      heapUsedBytes: { baseline, edited, replayed },
      retainedBytes: edited - baseline,
      trace: createHash('sha256').update(expected.join('')).digest('hex'),
    }),
  );
}

if (firstEdit) {
  const bytes = await readFile(new URL('../../public/openpe-kernel.wasm', import.meta.url));
  installOpenPEKernel(await WebAssembly.compile(bytes));
}
for (const entry of cases) {
  if (firstEdit) {
    await measureFirstEdit(entry.id);
    continue;
  }
  if (history) {
    await measureHistory(entry.id);
    continue;
  }
  // Retain fixture identifiers so each checkout receives identical input bytes.
  const openingStart = performance.now();
  const core = new ProjectCore(readExampleProject(entry.id));
  console.log(
    JSON.stringify({
      id: entry.id,
      operation: 'create and validate',
      firstMs: round(performance.now() - openingStart),
    }),
  );
  const { project, source: baseline } = core.getSnapshot();
  assert.ok(project);
  const editStart = performance.now();
  core.commitProject({
    ...project,
    schematic: { ...project.schematic, title: 'Changed benchmark schematic' },
  });
  console.log(
    JSON.stringify({
      id: entry.id,
      operation: 'validated edit',
      firstMs: round(performance.now() - editStart),
    }),
  );
  const edited = core.getSnapshot().project!;
  const filename = projectNativeFiles(project).entry;
  core.setNativeEntryName(filename);
  const nativeProjectDirty = createNativeProjectDirtyChecker();
  assert.equal(nativeProjectDirty(project, baseline, filename), false);

  const measure = (operation: string, run: () => unknown) => {
    const firstStart = performance.now();
    const first = run();
    const firstMs = performance.now() - firstStart;
    const timings: number[] = [];
    for (let index = 0; index < samples; index++) {
      const start = performance.now();
      const result = run();
      timings.push(performance.now() - start);
      assert.deepEqual(result, first, 'Repeated operations must retain the complete result.');
    }
    timings.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        id: entry.id,
        operation,
        samples,
        firstMs: round(firstMs),
        medianMs: round(timings[Math.floor(samples / 2)]),
        minMs: round(timings[0]),
      }),
    );
  };

  measure('native files with destination', () => projectNativeFiles(project, filename));
  measure('native files with default name', () => projectNativeFiles(project));
  measure('edited project dirty state', () => nativeProjectDirty(edited, baseline, filename));

  // Fresh edits expose main-thread work hidden by repeated reads of one cached
  // snapshot. Include the native Source and dirty reads performed by Workbench.
  const edits: { commitMs: number; nativeMs: number; dirtyMs: number; totalMs: number }[] = [];
  const partId = project.schematic.parts.find((part) => !part.ref.startsWith('#'))?.id;
  assert.ok(partId, 'The example has a component to move.');
  for (let index = 0; index < samples; index++) {
    const before = core.getSnapshot().project!;
    const start = performance.now();
    core.replaceSchematic({
      ...before.schematic,
      parts: before.schematic.parts.map((part) =>
        part.id === partId ? { ...part, ...nextPosition(part) } : part,
      ),
    });
    const committed = performance.now();
    const native = core.getNativeFiles();
    const derived = performance.now();
    const dirty = nativeProjectDirty(core.getSnapshot().project, baseline, filename);
    const end = performance.now();
    assert.equal(dirty, true);
    assert.equal(native.entry, filename);
    assert.equal(core.getSnapshot().undoDepth, Math.min(60, index + 2));
    edits.push({
      commitMs: committed - start,
      nativeMs: derived - committed,
      dirtyMs: end - derived,
      totalMs: end - start,
    });
  }
  const median = (key: keyof (typeof edits)[number]) =>
    round(edits.map((edit) => edit[key]).sort((a, b) => a - b)[Math.floor(samples / 2)]);
  console.log(
    JSON.stringify({
      id: entry.id,
      operation: 'fresh component edits with native Source and dirty state',
      samples,
      medianMs: median('totalMs'),
      commitMs: median('commitMs'),
      nativeMs: median('nativeMs'),
      dirtyMs: median('dirtyMs'),
    }),
  );

  for (const operation of ['property pose edits', 'participation edits', 'unchanged properties']) {
    const timings: number[] = [];
    for (let index = 0; index < samples; index++) {
      const before = core.getSnapshot();
      const part = before.project!.schematic.parts.find((part) => part.id === partId)!;
      const unchanged = operation === 'unchanged properties';
      const input = {
        schematicId: before.project!.schematic.id,
        partId,
        ...(operation === 'property pose edits'
          ? { position: nextPosition(part) }
          : operation === 'participation edits'
            ? { included: !participatesInSimulation(part) }
            : {}),
      };
      const start = performance.now();
      core.execute(
        operation === 'participation edits' ? 'part.participation' : 'part.properties',
        input,
      );
      const native = core.getNativeFiles();
      const dirty = nativeProjectDirty(core.getSnapshot().project, baseline, filename);
      timings.push(performance.now() - start);
      assert.equal(native.entry, filename);
      assert.equal(dirty, true);
      if (unchanged) assert.equal(core.getSnapshot(), before);
      else {
        assert.equal(core.getSnapshot().revision, before.revision + 1);
        assert.equal(core.getSnapshot().undoDepth, Math.min(60, before.undoDepth + 1));
      }
    }
    timings.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        id: entry.id,
        operation: `Core ${operation} with native Source and dirty state`,
        samples,
        medianMs: round(timings[Math.floor(samples / 2)]),
        minMs: round(timings[0]),
      }),
    );
  }
}
