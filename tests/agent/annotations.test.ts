import { createHomeExample } from '../../scripts/read-example-project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../fixtures/temporary-directory';
import { annotationFixture } from '../fixtures/annotation';
import { readAgentFiles } from '../../components/agent/read-agent-files';
import {
  validateAnnotations,
  annotationContext,
  validateLayoutAnnotationContext,
} from '../../lib/agent/annotations';
import { captureAnnotationSelection } from '../../components/drawing/annotation-selection';
import {
  capturePCBAnnotationSelection,
  layoutAnnotationContext,
  pcbAnnotationFingerprint,
} from '../../lib/pcb/annotations';
import { exampleProject } from '../../lib/project/example';
import { newModelCadObject, type ModelCAD } from '../../lib/assembly/cad/geometry';
import { ownProject } from '../../lib/project/immutable';
import { fieldId } from '../../lib/schematic/edit';
import { validateAgentFiles, type AgentFile } from '../../lib/agent/files';
import { validateAgentFiles as validateServiceFiles } from '../../server/generated/agent-file-format.mjs';
import { chatRequestHistory, createSession, restoreSessions } from '../../lib/agent/chat-sessions';
import {
  validateAnnotations as validateServiceAnnotations,
  validateLayoutAnnotationContext as validateServiceLayoutContext,
} from '../../server/generated/annotation-format.mjs';
import { runAgent, makePrompt } from '../../server/agent/service.mjs';
import { startServer } from '../../server/index.mjs';
import { layoutCanvasPoint } from '../../components/layout/LayoutCamera';

test('annotation selection captures immutable identities and properties without editing project data', () => {
  const project = exampleProject();
  const original = structuredClone(project);
  const part = project.schematic.parts[0];
  const snapshot = captureAnnotationSelection(project.schematic, [
    part.id,
    fieldId(part.id, 'Value'),
    project.schematic.wires[0].id,
  ]);
  assert.deepEqual(project, original);
  assert.equal(snapshot.elements[0].properties.Reference, part.ref);
  assert.equal(snapshot.elements[1].properties['Component ID'], part.id);
  assert.equal(snapshot.elements[2].kind, 'wire');
  part.value = 'changed';
  assert.equal(snapshot.elements[0].properties.Value, original.schematic.parts[0].value);
  assert.throws(() => captureAnnotationSelection(project.schematic, []), /Select between/);
  assert.throws(
    () => captureAnnotationSelection(project.schematic, [crypto.randomUUID()]),
    /no longer exists/,
  );
});

test('layout annotations capture PCB identities and physical properties without changing the project', () => {
  const project = exampleProject();
  const board = project.pcb!;
  const before = structuredClone(project);
  const snapshot = capturePCBAnnotationSelection(board, project.schematic, [
    board.footprints[0].id,
    board.footprints[0].pads[0].id,
    board.tracks[0].id,
    board.vias[0].id,
    board.graphics[0].id,
    board.zones[0].id,
    board.footprints[0].graphics[0].id,
  ]);
  assert.equal(snapshot.target, 'layout');
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.boardId, board.id);
  assert.deepEqual(
    snapshot.elements.map((element) => element.kind),
    ['footprint', 'pad', 'track', 'via', 'graphic', 'zone', 'graphic'],
  );
  assert.equal(snapshot.elements[0].properties['Component ID'], board.footprints[0].symbolId);
  assert.equal(snapshot.elements[1].properties['Net ID'], board.footprints[0].pads[0].netId);
  assert.equal(snapshot.elements[2].properties.Layer, 'F.Cu');
  assert.equal(snapshot.elements[5].properties.Fill, 'Unfilled');
  assert.deepEqual(project, before);
  assert.equal(
    pcbAnnotationFingerprint(structuredClone(board), structuredClone(project.schematic)),
    snapshot.basis,
  );
  board.tracks[0].width += 0.1;
  assert.notEqual(pcbAnnotationFingerprint(board, project.schematic), snapshot.basis);
  assert.equal(snapshot.elements[2].properties['Width (mm)'], String(before.pcb!.tracks[0].width));
  board.tracks[0].width -= 0.1;
  project.schematic.parts[0].ref = 'R99';
  assert.notEqual(pcbAnnotationFingerprint(board, project.schematic), snapshot.basis);
  assert.throws(
    () => capturePCBAnnotationSelection(board, project.schematic, [project.schematic.parts[0].id]),
    /no longer exists/,
  );
  assert.throws(
    () => capturePCBAnnotationSelection(board, project.schematic, []),
    /Select between/,
  );
});

test('Assembly solid annotations preserve CAD identity and appearance across later edits', () => {
  const project = exampleProject();
  const board = project.pcb!;
  const lid = { ...newModelCadObject(board, 'box'), name: 'Enclosure lid' };
  const cad: ModelCAD = { version: 1, objects: [lid] };
  const viewBasis = '100:200:300';
  const snapshot = capturePCBAnnotationSelection(
    board,
    project.schematic,
    [lid.id, board.footprints[0].id],
    undefined,
    { viewBasis, cad },
  );
  assert.equal(snapshot.target, 'object');
  assert.equal(snapshot.title, `${project.schematic.title} · Assembly`);
  assert.equal(snapshot.viewBasis, viewBasis);
  assert.equal(snapshot.basis, pcbAnnotationFingerprint(board, project.schematic));
  assert.deepEqual(
    snapshot.elements.map(({ id, kind }) => [id, kind]),
    [
      [lid.id, 'solid'],
      [board.footprints[0].id, 'footprint'],
    ],
  );
  assert.equal(snapshot.elements[0].label, 'Enclosure lid');
  assert.equal(snapshot.elements[0].properties.Material, 'aluminium');
  assert.deepEqual(JSON.parse(snapshot.elements[0].properties['Size (mm)']), lid.size);
  lid.material = 'pmma';
  assert.equal(snapshot.elements[0].properties.Material, 'aluminium');
  const accepted = {
    ...snapshot,
    comment: 'Make this lid clear acrylic.',
    image: annotationFixture().image,
  };
  const { viewBasis: _viewBasis, ...layoutFields } = accepted;
  const validators: ((annotations: unknown) => void)[] = [
    validateAnnotations,
    validateServiceAnnotations,
  ];
  for (const validate of validators) {
    validate([accepted]);
    assert.throws(
      () => validate([{ ...layoutFields, target: 'layout' }]),
      /Invalid annotated element/,
    );
  }
});

test('owned layout fingerprints reuse board bytes while tracking every drawn label and board edit', () => {
  const project = ownProject(exampleProject());
  const board = project.pcb!;
  const first = pcbAnnotationFingerprint(board, project.schematic);
  const schematic = structuredClone(project.schematic);
  schematic.parts[0].x += 1.27;
  schematic.title = 'A schematic-only title';
  assert.equal(pcbAnnotationFingerprint(board, schematic), first);
  const originalRef = schematic.parts[0].ref;
  const originalValue = schematic.parts[0].value;
  for (const edit of [
    () => {
      schematic.parts[0].ref = 'R99';
    },
    () => {
      schematic.parts[0].ref = originalRef;
      schematic.parts[0].value = '22k';
    },
    () => {
      schematic.parts[0].value = originalValue;
      schematic.id = crypto.randomUUID();
    },
  ]) {
    edit();
    const changed = pcbAnnotationFingerprint(board, schematic);
    assert.notEqual(changed, first);
    assert.equal(changed, pcbAnnotationFingerprint(structuredClone(board), schematic));
  }
  assert.equal(pcbAnnotationFingerprint(board, project.schematic), first);
  const edited = ownProject(
    {
      ...project,
      pcb: {
        ...board,
        tracks: board.tracks.map((track, index) =>
          index ? track : { ...track, width: track.width + 0.1 },
        ),
      },
    },
    project,
  );
  assert.notEqual(pcbAnnotationFingerprint(edited.pcb!, project.schematic), first);
  const caller = structuredClone(project);
  Object.freeze(caller.pcb);
  const baseline = pcbAnnotationFingerprint(caller.pcb!, caller.schematic);
  caller.pcb!.tracks[0].width += 0.1;
  assert.notEqual(pcbAnnotationFingerprint(caller.pcb!, caller.schematic), baseline);
  const context = layoutAnnotationContext(board, project.schematic);
  context.layers.reverse();
  context.counts.pads = 0;
  assert.deepEqual(layoutAnnotationContext(board, project.schematic).layers, board.layers);
  assert.ok(layoutAnnotationContext(board, project.schematic).counts.pads > 0);
});

test('layout attachments remain versioned, bounded and distinct from schematic annotations through recovery', () => {
  const project = exampleProject();
  const schematic = annotationFixture();
  const layout = {
    ...annotationFixture(),
    ...capturePCBAnnotationSelection(project.pcb!, project.schematic, [project.pcb!.tracks[0].id]),
  };
  const session = { ...createSession(), annotations: [layout, schematic] };
  const state = { sessions: [session], activeSessionId: session.id };
  assert.deepEqual(restoreSessions(JSON.parse(JSON.stringify(state))), state);
  for (const validate of [validateAnnotations, validateServiceAnnotations]) {
    assert.doesNotThrow(() => validate([layout, schematic]));
    for (const bad of [
      { ...layout, target: undefined },
      { ...layout, version: undefined },
      { ...layout, version: 2 },
      { ...layout, boardId: undefined },
      { ...layout, boardId: '../private' },
      { ...layout, target: 'schematic' },
      { ...layout, elements: schematic.elements },
      { ...schematic, elements: layout.elements },
    ])
      assert.throws(() => validate([bad]));
    const bounds = { x: 10, y: 20, width: 30, height: 40 };
    assert.doesNotThrow(() =>
      validate([
        {
          ...layout,
          ...capturePCBAnnotationSelection(project.pcb!, project.schematic, [], {
            kind: 'rectangle',
            bounds,
          }),
          bounds,
        },
      ]),
    );
  }
  const context = annotationContext([layout])[0];
  assert.equal(context.target, 'layout');
  assert.equal(context.boardId, project.pcb!.id);
  assert.equal('image' in context, false);
  assert.match(
    makePrompt({ prompt: 'Review board', context: {}, annotations: [layout] }),
    /supported edit operations affect schematics only/,
  );
});

test('Assembly captures retain PCB identity, screen view and immutable images through conversation recovery', () => {
  const project = exampleProject();
  const object = {
    ...annotationFixture(),
    ...capturePCBAnnotationSelection(
      project.pcb!,
      { ...project.schematic, title: 'A'.repeat(4096) },
      [project.pcb!.footprints[0].id],
      undefined,
      { viewBasis: '10:123:456' },
    ),
  };
  assert.equal(object.title.length, 4096);
  assert.ok(object.title.endsWith(' · Assembly'));
  const session = { ...createSession(), annotations: [object] };
  const state = { sessions: [session], activeSessionId: session.id };
  assert.deepEqual(restoreSessions(JSON.parse(JSON.stringify(state))), state);
  for (const validate of [validateAnnotations, validateServiceAnnotations]) {
    assert.doesNotThrow(() => validate([object]));
    for (const bad of [
      { ...object, viewBasis: undefined },
      { ...object, viewBasis: '../camera' },
      { ...object, target: 'layout' },
      { ...object, boardId: undefined },
      { ...object, elements: annotationFixture().elements },
    ])
      assert.throws(() => validate([bad]));
  }
  const context = annotationContext([object])[0];
  assert.equal(context.target, 'object');
  assert.equal(context.viewBasis, object.viewBasis);
  assert.equal('image' in context, false);
  assert.match(
    makePrompt({ prompt: 'Review 3D', context: {}, annotations: [object] }),
    /screen coordinates/,
  );
});

test('layout chat context is a strictly bounded summary without geometry or executable fields', () => {
  const project = exampleProject();
  const context = layoutAnnotationContext(project.pcb!, project.schematic);
  assert.equal(context.counts.pads, 4);
  assert.equal(context.counts.graphics, 5);
  assert.equal(context.basis, pcbAnnotationFingerprint(project.pcb!, project.schematic));
  assert.ok(JSON.stringify(context).length < 500);
  for (const validate of [validateLayoutAnnotationContext, validateServiceLayoutContext]) {
    assert.doesNotThrow(() => validate(undefined));
    assert.doesNotThrow(() => validate(context));
    for (const bad of [
      { ...context, version: 2 },
      { ...context, tracks: project.pcb!.tracks },
      { ...context, path: 'C:\\private' },
      { ...context, layers: ['F.Cu'] },
      { ...context, thickness: NaN },
      { ...context, counts: { ...context.counts, pads: -1 } },
      { ...context, counts: { ...context.counts, pads: 4_000_001 } },
      { ...context, counts: { ...context.counts, pads: undefined } },
    ])
      assert.throws(() => validate(bad));
  }
});

test('bounded annotation snapshots survive session recovery and reject paths, URLs, malformed PNGs and unknown fields', () => {
  const annotation = annotationFixture();
  const oversizedChunk = Buffer.from(annotation.image.dataUrl.split(',')[1], 'base64');
  // The first chunk after the PNG signature and IHDR is IDAT. Its length is unsigned.
  oversizedChunk.writeUInt32BE(0x80000000, 33);
  const invalidChunkLength = {
    ...annotation,
    image: {
      ...annotation.image,
      dataUrl: `data:image/png;base64,${oversizedChunk.toString('base64')}`,
    },
  };
  const session = { ...createSession('Unsent draft'), annotations: [annotation] };
  session.messages.push({
    id: 'sent',
    role: 'user',
    text: 'Previous message',
    annotations: [annotation],
  });
  const state = { sessions: [session, createSession()], activeSessionId: session.id };
  assert.deepEqual(restoreSessions(JSON.parse(JSON.stringify(state))), state);
  assert.equal('image' in annotationContext([annotation])[0], false);
  for (const validate of [validateAnnotations, validateServiceAnnotations]) {
    assert.doesNotThrow(() => validate([annotation]));
    assert.throws(() => validate([invalidChunkLength]), /Unsupported annotation PNG data/);
    const circuit = createHomeExample('reference-lm2598-to220-7-buck').schematic;
    const source = circuit.parts.find((part) => part.ref === 'V1')!;
    const captured = captureAnnotationSelection(circuit, [fieldId(source.id, 'Sim.Params')]);
    assert.doesNotThrow(() => validate([{ ...annotation, ...captured }]));
    for (const value of [
      { ...annotation, image: { ...annotation.image, dataUrl: 'https://example.com/image.png' } },
      { ...annotation, image: { ...annotation.image, path: 'C:\\secret.png' } },
      { ...annotation, image: { ...annotation.image, width: 1601 } },
      { ...annotation, image: { ...annotation.image, width: 2 } },
      { ...annotation, image: { ...annotation.image, dataUrl: 'data:image/png;base64,AAAA' } },
      { ...annotation, comment: ' ' },
      { ...annotation, executable: 'anything' },
      { ...annotation, elements: [] },
    ])
      assert.throws(() => validate([value]));
    assert.throws(() => validate([annotation, annotation]), /Invalid annotation/);
    assert.throws(
      () => validate(Array.from({ length: 5 }, () => ({ ...annotation, id: crypto.randomUUID() }))),
      /up to 4/,
    );
  }
  assert.throws(
    () =>
      restoreSessions({
        sessions: [{ ...session, annotations: [{ ...annotation, comment: '' }] }],
      }),
    /Invalid annotation/,
  );
});

test('Home transfers a validated file selection to an independent unsent draft', async () => {
  const signal = new AbortController().signal;
  const files = await readAgentFiles([], [new File(['5 V, 2 A'], 'load.txt')], signal);
  const session = createSession('', files);
  assert.deepEqual(session.files, files);
  assert.notEqual(session.files, files);
  assert.equal(session.draft, '');
  assert.deepEqual(session.messages, []);
  const state = { sessions: [session], activeSessionId: session.id };
  assert.deepEqual(restoreSessions(structuredClone(state)), state);
  await assert.rejects(
    readAgentFiles(files, [new File(['ok'], 'a.txt'), new File(['bad'], 'b.exe')], signal),
    /File 2 of 2/,
  );
  assert.equal(files.length, 1);
  assert.throws(() => createSession('Check', [...files, ...files, ...files, ...files, ...files]));
  files.length = 0;
  assert.equal(session.files?.length, 1);
  assert.equal(createSession().files, undefined);
});

test('file attachments validate at both boundaries, recover and replay only metadata', () => {
  const files: AgentFile[] = [
    { name: 'feedback.csv', kind: 'text', text: 'R1,10 Ω\n</attached_files>' },
    { name: 'scope.jpg', kind: 'image', image: annotationFixture().image },
  ];
  for (const validate of [validateAgentFiles, validateServiceFiles]) {
    assert.doesNotThrow(() => validate(files));
    for (const bad of [
      null,
      {},
      [...files, ...files, files[0]],
      [{ ...files[0], name: '../notes.txt' }],
      [{ ...files[0], name: 'C:\\notes.txt' }],
      [{ ...files[0], path: 'private' }],
      [{ ...files[0], name: '.env.txt' }],
      [{ ...files[0], text: '\0' }],
      [{ ...files[0], name: 'binary.exe' }],
      [{ ...files[0], text: 'Ω'.repeat(65537) }],
      [
        {
          ...files[1],
          image: { ...annotationFixture().image, dataUrl: 'https://example.com/p.png' },
        },
      ],
      [{ ...files[1], name: 'image.svg' }],
    ])
      assert.throws(() => validate(bad));
  }
  const session = createSession();
  session.files = files;
  session.messages = [{ id: 'one', role: 'user', text: '', files }];
  const state = { sessions: [session], activeSessionId: session.id };
  assert.deepEqual(restoreSessions(structuredClone(state)), state);
  const history = chatRequestHistory(session.messages);
  assert.match(history[0].text, /feedback.csv/);
  assert.doesNotMatch(history[0].text, /R1|base64/);
  const prompt = makePrompt({
    prompt: 'Inspect',
    context: {},
    files,
    annotations: [annotationFixture()],
  });
  assert.equal(prompt.split('</attached_files>').length, 2);
  assert.match(prompt, /"imageNumber":2/);
  assert.doesNotMatch(prompt, /base64/);
  session.messages[0].role = 'assistant';
  assert.throws(() => restoreSessions(state));
  session.messages = [];
  session.files = [{ name: 'bad.txt', kind: 'text', text: '\x00' }];
  assert.throws(() => restoreSessions(state));
});

test('Codex and Claude transports receive real image blocks with the matching comment and selected properties', async (t) => {
  const annotation = annotationFixture();
  for (const provider of ['codex', 'claude'] as const) {
    const cwd = await temporaryDirectory(t, 'annotations');
    const events: any[] = [];
    const result = await runAgent(
      provider,
      {
        prompt: 'Review',
        context: { title: 'Fixture' },
        history: [],
        effort: 'high',
        model: 'fixture-model',
        annotations: [annotation],
        files: [
          { kind: 'text', name: 'sample.txt', text: 'File fixture Ω' },
          { kind: 'image', name: 'sample.png', image: annotation.image },
        ],
      },
      cwd,
      (e) => events.push(e),
      new AbortController().signal,
      {
        resolve: async () => ({
          file: process.execPath,
          args: [path.resolve('tests/fixtures/agent-cli.mjs'), `${provider}-annotations`],
          env: process.env,
        }),
      },
    );
    assert.equal(result.outcome, 'completed', JSON.stringify(events));
    const input = JSON.parse(await readFile(path.join(cwd, 'annotation-input.json'), 'utf8'));
    if (provider === 'codex') assert.equal(input[1].url, annotation.image.dataUrl);
    else assert.equal(input.message.content[1].source.data, annotation.image.dataUrl.split(',')[1]);
    assert.match(JSON.stringify(input), new RegExp(annotation.elements[0].id));
    const blocks = provider === 'codex' ? input : input.message.content;
    assert.equal(blocks[2].type, 'image');
    assert.match(blocks[0].text, /File fixture Ω/);
    assert.doesNotMatch(blocks[0].text, /data:image/);
  }
});

test('area and freehand annotations are bounded conversation snapshots, including empty schematic areas', () => {
  const annotation = annotationFixture();
  const bounds = { x: -10, y: 20, width: 40, height: 30 };
  const rectangle = { ...annotation, elements: [], bounds, markup: { kind: 'rectangle', bounds } };
  const freehand = {
    ...rectangle,
    markup: {
      kind: 'freehand',
      points: [
        { x: -10, y: 20 },
        { x: 30, y: 50 },
      ],
    },
  };
  for (const validate of [validateAnnotations, validateServiceAnnotations]) {
    assert.doesNotThrow(() => validate([rectangle]));
    assert.doesNotThrow(() => validate([freehand]));
    for (const bad of [
      { ...rectangle, bounds: { ...bounds, width: 0 } },
      { ...rectangle, bounds: { ...bounds, x: Infinity } },
      { ...rectangle, bounds: { ...bounds, path: 'private' } },
      { ...rectangle, bounds: undefined },
      { ...freehand, markup: { kind: 'freehand', points: [{ x: 0, y: 0 }] } },
      { ...freehand, markup: { kind: 'freehand', points: Array(513).fill({ x: 0, y: 0 }) } },
      {
        ...freehand,
        markup: {
          kind: 'freehand',
          points: [
            { x: NaN, y: 0 },
            { x: 1, y: 1 },
          ],
        },
      },
      { ...freehand, markup: { kind: 'script', code: 'anything' } },
    ])
      assert.throws(() => validate([bad]));
  }
  const project = exampleProject();
  const before = structuredClone(project);
  const snapshot = captureAnnotationSelection(project.schematic, [], { kind: 'rectangle', bounds });
  bounds.x = 99;
  assert.equal(snapshot.markup?.kind === 'rectangle' && snapshot.markup.bounds.x, -10);
  assert.deepEqual(project, before);
});

test('Layout coordinate capture strips browser point serialization before freehand attachment transport', () => {
  class BrowserPoint {
    constructor(
      private readonly horizontal: number,
      private readonly vertical: number,
    ) {}
    get x() {
      return this.horizontal;
    }
    get y() {
      return this.vertical;
    }
    matrixTransform(matrix: DOMMatrix) {
      return new BrowserPoint(
        matrix.a * this.x + matrix.c * this.y + matrix.e,
        matrix.b * this.x + matrix.d * this.y + matrix.f,
      );
    }
    toJSON() {
      return { x: this.x, y: this.y, z: 0, w: 1 };
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'DOMPoint');
  Object.defineProperty(globalThis, 'DOMPoint', { configurable: true, value: BrowserPoint });
  try {
    const transform = {
      inverse: () => ({ a: 0.5, b: 0, c: 0, d: 0.5, e: 1, f: 2 }),
    } as unknown as DOMMatrix;
    const view = { x: -10, y: 20, width: 100 };
    const events = [
      { clientX: 101.25, clientY: 202.5 },
      { clientX: 105.75, clientY: 208.5 },
    ];
    const fallback = new BrowserPoint(7.125, 9.875);
    const project = exampleProject();
    for (const presented of [undefined, null, view]) {
      const points = events.map((event) =>
        layoutCanvasPoint(event, transform, fallback, presented, view),
      );
      assert.deepEqual(points, [
        { x: 51.625, y: 103.25 },
        { x: 53.875, y: 106.25 },
      ]);
      const annotation = {
        ...annotationFixture(),
        ...capturePCBAnnotationSelection(project.pcb!, project.schematic, [], {
          kind: 'freehand',
          points,
        }),
        bounds: { x: 51.625, y: 103.25, width: 2.25, height: 3 },
      };
      const transported = JSON.parse(JSON.stringify([annotation]));
      assert.doesNotThrow(() => validateAnnotations(transported));
      assert.doesNotThrow(() => validateServiceAnnotations(transported));
      assert.deepEqual(Object.keys(transported[0].markup.points[0]), ['x', 'y']);
      // The service remains strict; callers cannot broaden the point protocol.
      transported[0].markup.points[0].z = 0;
      transported[0].markup.points[0].w = 1;
      assert.throws(() => validateServiceAnnotations(transported), /Unsupported annotation field/);
    }
    assert.deepEqual(layoutCanvasPoint(events[0], null, fallback, view, view), {
      x: 7.125,
      y: 9.875,
    });
    const snap = (value: number) => Math.round(value * 2) / 2;
    assert.deepEqual(layoutCanvasPoint(events[0], transform, fallback, view, view, snap), {
      x: 51.5,
      y: 103.5,
    });
    assert.deepEqual(
      layoutCanvasPoint(events[0], transform, fallback, view, { x: 0, y: 10, width: 200 }),
      { x: 123.25, y: 176.5 },
    );
  } finally {
    if (original) Object.defineProperty(globalThis, 'DOMPoint', original);
    else Reflect.deleteProperty(globalThis, 'DOMPoint');
  }
});

test('HTTP rejects invalid attachments before starting any agent and forwards valid snapshots', async (t) => {
  const received: any[] = [];
  const dataDir = await temporaryDirectory(t, 'annotation-http');
  const service = await startServer({
    dataDir,
    agentRunner: async (_provider, request) => {
      received.push(request);
      return { outcome: 'completed' };
    },
  });
  try {
    const annotation = annotationFixture();
    const body = {
      sessionId: 'annotation-session',
      provider: 'codex',
      prompt: 'Review',
      context: {},
      history: [],
      annotations: [annotation],
    };
    const post = (value: unknown) =>
      fetch(service.base + '/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OpenPE-Token': service.token },
        body: JSON.stringify(value),
      });
    assert.equal(
      (
        await post({
          ...body,
          annotations: [
            { ...annotation, image: { ...annotation.image, dataUrl: 'file:///private.png' } },
          ],
        })
      ).status,
      400,
    );
    assert.equal(received.length, 0);
    const files = [{ name: 'notes.md', kind: 'text', text: 'Test Ω' }];
    assert.equal((await post({ ...body, files: [{ ...files[0], path: '/private' }] })).status, 400);
    assert.equal(received.length, 0);
    const result = await post({ ...body, files });
    assert.equal(result.status, 200);
    await result.text();
    assert.deepEqual(received[0].annotations, [annotation]);
    assert.deepEqual(received[0].files, files);
    const project = exampleProject();
    const layout = layoutAnnotationContext(project.pcb!, project.schematic);
    assert.equal(
      (await post({ ...body, context: { layout: { ...layout, path: '/private' } } })).status,
      400,
    );
    assert.equal(received.length, 1);
    const pcbAnnotation = {
      ...annotation,
      ...capturePCBAnnotationSelection(project.pcb!, project.schematic, [
        project.pcb!.footprints[0].id,
      ]),
    };
    const layoutResult = await post({ ...body, context: { layout }, annotations: [pcbAnnotation] });
    assert.equal(layoutResult.status, 200);
    await layoutResult.text();
    assert.deepEqual(received[1].context.layout, layout);
    assert.deepEqual(received[1].annotations, [pcbAnnotation]);
  } finally {
    await service.close();
  }
});
