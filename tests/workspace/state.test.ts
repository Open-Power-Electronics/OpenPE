import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../fixtures/temporary-directory';
import { createProject, parseProject, serializeProject } from '../../lib/project/model';
import { createProjectAdmissions, type RecoveryAdmission } from '../../lib/project/admission';
import { isOwnedProject } from '../../lib/project/immutable';
import { createPart, emptyCircuit } from '../../lib/circuit';
import {
  restoreKeptConversations as restoreServiceConversations,
  restoreWorkspace as restoreServiceWorkspace,
} from '../../server/generated/workspace-format.mjs';
import { createSession } from '../../lib/agent/chat-sessions';
import {
  defaultAgentPreferences,
  encodeKeptConversations,
  encodeWorkspaceRecovery,
  restoreKeptConversations,
  restoreWorkspace,
  type DocumentState,
} from '../../lib/workspace-state';
import { startServer } from '../../server/index.mjs';
import { retainRecoverySource } from '../../server/recovery-sources';
const { FileGrants } = createRequire(import.meta.url)('../../electron/file-grants.cjs');

function document(title: string): DocumentState {
  const project = createProject(emptyCircuit());
  project.schematic.title = title;
  project.extensions['org.openpe.test'] = { title };
  const session = createSession(title + ' draft');
  return {
    id: crypto.randomUUID(),
    source: serializeProject(project),
    sourceDraft: null,
    dirty: false,
    filename: `${title}.kicad_pro`,
    sessions: [session],
    activeSessionId: session.id,
  };
}
test('workspace recovery keeps independent projects, invalid pending source and conversations', () => {
  const a = document('A'),
    b = document('B');
  a.sourceDraft = '{unfinished';
  const state = {
    version: 2,
    documents: [a, b],
    activeDocumentId: b.id,
    ...defaultAgentPreferences,
  };
  assert.deepEqual(restoreWorkspace(JSON.parse(JSON.stringify(state))), state);
  assert.equal(
    restoreWorkspace({ ...state, documents: [{ ...a, sourceDraft: '' }, b] }).documents[0]
      .sourceDraft,
    '',
  );
  for (const change of [
    { version: 3 },
    { activeDocumentId: 'missing' },
    { documents: [a, a] },
    { documents: [a, { ...b, sessions: a.sessions }] },
    { documents: [a, { ...b, source: '{invalid' }] },
    { documents: [a, { ...b, sourceDraft: 42 }] },
    { documents: [a, { ...b, dirty: 'false' }] },
  ])
    assert.throws(() => restoreWorkspace({ ...state, ...change }));
  assert.throws(
    () => restoreWorkspace({ ...a, messages: [], provider: 'claude' }),
    /Unsupported workspace version/,
  );
});

test('dirty recovery retains the accepted baseline without sacrificing unsaved drafts at the byte limit', () => {
  const saved = document('Saved circuit');
  const edited = parseProject(saved.source);
  edited.schematic.title = 'Edited circuit';
  const drafts = {
    ...saved,
    source: serializeProject(edited),
    sourceDraft: '未完成',
    dirty: true,
  };
  const state = {
    version: 2 as const,
    documents: [{ ...drafts, saveBaseline: saved.source }],
    activeDocumentId: saved.id,
    ...defaultAgentPreferences,
  };
  const roundTrip = JSON.parse(encodeWorkspaceRecovery(state));
  assert.deepEqual(restoreWorkspace(roundTrip), state);
  assert.deepEqual(restoreServiceWorkspace(roundTrip), state);
  const required = { ...state, documents: [drafts] };
  const maxBytes = Buffer.byteLength(JSON.stringify(required), 'utf8');
  assert.deepEqual(JSON.parse(encodeWorkspaceRecovery(state, maxBytes)), required);
  for (const invalid of [{ dirty: false }, { saveBaseline: '{invalid' }, { saveBaseline: null }]) {
    const corrupt = { ...state, documents: [{ ...state.documents[0], ...invalid }] };
    assert.throws(() => restoreWorkspace(corrupt));
    assert.throws(() => restoreServiceWorkspace(corrupt));
  }
});

test('workspace recovery preserves an explicit DeepSeek provider default for its exact model', () => {
  const base = {
    ...defaultAgentPreferences,
    version: 2,
    documents: [],
    activeDocumentId: null,
  };
  const model = '["deepseek-official","deepseek-v4-pro"]';
  const state = { ...base, deepseekReasoning: { model, value: '' } };
  for (const restore of [restoreWorkspace, restoreServiceWorkspace]) {
    assert.deepEqual(restore(state), state);
    assert.equal(Object.hasOwn(restore(base), 'deepseekReasoning'), false);
    for (const deepseekReasoning of [
      { model: '', value: '' },
      { model, value: 'invalid\u0000' },
      { model, value: 'a'.repeat(129) },
      { model, value: '', extra: true },
      { model },
    ])
      assert.throws(() => restore({ ...base, deepseekReasoning }), /Invalid saved DeepSeek/);
  }
});

test('recovery preserves clean projects, actual edits and pending Source independently', () => {
  const clean = document('Unedited example');
  const edited = { ...document('Edited project'), dirty: true };
  const draft = { ...document('Source draft'), sourceDraft: '{pending' };
  const workspace = {
    version: 2,
    documents: [clean, edited, draft],
    activeDocumentId: clean.id,
    ...defaultAgentPreferences,
  };
  const restored = restoreWorkspace(JSON.parse(JSON.stringify(workspace)));
  assert.equal(restored.documents[0].dirty, false);
  assert.equal(restored.documents[1].dirty, true);
  assert.equal(restored.documents[2].dirty, false);
  assert.equal(restored.documents[2].sourceDraft, '{pending');
  const { dirty: _dirty, ...legacy } = edited;
  assert.throws(
    () =>
      restoreWorkspace({
        ...workspace,
        documents: [legacy],
        activeDocumentId: legacy.id,
      }),
    /Invalid project modification state/,
  );
  assert.throws(() => restoreWorkspace(legacy), /Unsupported workspace version/);
});

test('current recovery rejects missing required fields instead of synthesizing saved state', () => {
  const saved = document('Complete recovery');
  const state = {
    version: 2,
    documents: [saved],
    activeDocumentId: saved.id,
    ...defaultAgentPreferences,
  };
  for (const field of ['dirty', 'sourceDraft', 'filename', 'sessions', 'activeSessionId']) {
    const missing = structuredClone(state);
    Reflect.deleteProperty(missing.documents[0], field);
    const before = structuredClone(missing);
    assert.throws(() => restoreWorkspace(missing), field);
    assert.deepEqual(missing, before);
  }
  for (const field of ['provider', 'effort', 'approvalMode', 'models']) {
    const missing = structuredClone(state);
    Reflect.deleteProperty(missing, field);
    assert.throws(() => restoreWorkspace(missing), field);
  }
  const missingModel = structuredClone(state);
  Reflect.deleteProperty(missingModel.models, 'pi');
  assert.throws(() => restoreWorkspace(missingModel), /Invalid saved Agent model/);
});

test('workspace restoration accepts typed simulation settings and rejects retired or duplicated sources without migration', () => {
  const settings = [
    ['seriesResistance', 'OpenPE.SeriesResistance'],
    ['initialVoltage', 'OpenPE.InitialVoltage'],
    ['coupling', 'OpenPE.Coupling'],
  ] as const;
  for (const [canonical, native] of settings) {
    const project = createProject();
    const part = createPart(project.schematic, 'C', 0, 0);
    part.fields = { ...part.fields, [native]: '50m', 'OpenPE.Note': 'Keep this note.' };
    project.schematic.parts.push(part);
    const recovered = { ...document('Simulation'), source: serializeProject(project) };
    const workspace = {
      version: 2,
      documents: [recovered],
      activeDocumentId: recovered.id,
      ...defaultAgentPreferences,
    };
    assert.equal(restoreWorkspace(workspace).documents[0].source, recovered.source);
    for (const duplicate of [false, true]) {
      const source = JSON.parse(recovered.source);
      const component = source.schematic.components[0];
      component.fields = { ...component.fields, [native]: '50m' };
      if (!duplicate) delete component.simulation[canonical];
      const invalid = {
        ...workspace,
        documents: [{ ...recovered, source: JSON.stringify(source), sourceDraft: '{pending' }],
      };
      const before = structuredClone(invalid);
      assert.throws(() => restoreWorkspace(invalid), /Invalid OpenPE project/);
      assert.deepEqual(invalid, before, 'Rejected recovery is not converted or rewritten.');
    }
  }
});
test('recovery validates local example flags without storing native paths', () => {
  const a = document('Example');
  // Use an allowlisted identity from the example manifest.
  a.exampleKey = 'example:reference-lm27761-wson8-pump';
  a.localExample = true;
  const state = {
    version: 2,
    documents: [a],
    activeDocumentId: a.id,
    ...defaultAgentPreferences,
  };
  assert.equal(restoreWorkspace(state).documents[0].localExample, true);
  assert.equal(
    restoreWorkspace({ ...state, documents: [{ ...a, localExample: false }] }).documents[0]
      .localExample,
    false,
  );
  assert.throws(() => restoreWorkspace({ ...state, documents: [{ ...a, localExample: 'true' }] }));
  assert.throws(() => restoreWorkspace({ ...state, documents: [{ ...a, exampleKey: null }] }));
  assert.equal('path' in restoreWorkspace(state).documents[0], false);
});

test('recovery keeps an opaque project identity and refuses anything else in its place', () => {
  const located = {
    ...document('Located'),
    projectKey: `recent:${'0a'.repeat(32)}`,
    savedDigest: '1b'.repeat(32),
  };
  const unlocated = document('Unlocated');
  const state = {
    version: 2,
    documents: [located, unlocated],
    activeDocumentId: located.id,
    ...defaultAgentPreferences,
  };
  for (const restore of [restoreWorkspace, restoreServiceWorkspace]) {
    const restored = restore(JSON.parse(JSON.stringify(state)));
    assert.deepEqual(restored, state);
    assert.equal(Object.hasOwn(restored.documents[1], 'projectKey'), false);
    assert.equal(Object.hasOwn(restored.documents[1], 'savedDigest'), false);
    for (const projectKey of [
      null,
      '',
      'recent:',
      `recent:${'0a'.repeat(31)}`,
      `recent:${'0A'.repeat(32)}`,
      `example:${'0a'.repeat(32)}`,
      `recent:${'0a'.repeat(32)}\n`,
      path.resolve('design.kicad_pro'),
      [located.projectKey],
    ]) {
      const invalid = { ...state, documents: [{ ...located, projectKey }, unlocated] };
      const before = structuredClone(invalid);
      assert.throws(() => restore(invalid), /Invalid saved project identity/);
      assert.deepEqual(invalid, before);
    }
    for (const savedDigest of [
      null,
      '',
      '1b'.repeat(31),
      '1B'.repeat(32),
      `${'1b'.repeat(32)}\n`,
      [located.savedDigest],
    ]) {
      const invalid = { ...state, documents: [{ ...located, savedDigest }, unlocated] };
      assert.throws(() => restore(invalid), /Invalid saved project digest/);
    }
  }
});

test('kept conversations use the recovery session rules and skip untouched projects', () => {
  const session = { ...createSession('Draft'), name: 'Loop gain', pinned: true as const };
  const state = { sessions: [createSession(), session], activeSessionId: session.id };
  const content = encodeKeptConversations(state)!;
  for (const restore of [restoreKeptConversations, restoreServiceConversations])
    assert.deepEqual(restore(JSON.parse(content)), state);
  assert.equal(
    encodeKeptConversations({ ...state, sessions: [state.sessions[0]] }),
    null,
    'An untouched conversation is not worth a file.',
  );
  const kept = JSON.parse(content);
  for (const invalid of [
    null,
    [],
    { ...kept, version: 2 },
    { ...kept, path: '/design/supply.kicad_pro' },
    { version: 1, sessions: kept.sessions },
    { ...kept, sessions: [] },
    { ...kept, activeSessionId: 'missing' },
    { ...kept, sessions: [{ ...session, messages: [{ id: 'bad', role: 'other', text: '' }] }] },
  ])
    assert.throws(() => restoreKeptConversations(invalid));
});

test('workspace restoration rejects retired schematic tab fields without rewriting them', () => {
  const a = document('Tabs');
  for (const field of [
    { activeSchematicId: JSON.parse(a.source).schematic.id },
    { closedSchematicIds: [] },
  ]) {
    const state = {
      version: 2,
      documents: [{ ...a, ...field }],
      activeDocumentId: a.id,
      ...defaultAgentPreferences,
    };
    const original = structuredClone(state);
    assert.throws(() => restoreWorkspace(state), /Unsupported project recovery field/);
    assert.deepEqual(state, original);
  }
});

test('only a complete workspace can hand off exact owned snapshots to reopened projects', () => {
  const a = document('One');
  const b = document('Two');
  a.source = '\n' + a.source;
  a.sourceDraft = 'unfinished';
  a.dirty = true;
  a.saveBaseline = b.source;
  const state = {
    version: 2,
    documents: [a, b],
    activeDocumentId: b.id,
    ...defaultAgentPreferences,
  };
  const checked = new Map<string, RecoveryAdmission>();
  for (const invalid of [
    { documents: [a, { ...b, source: '{' }] },
    { documents: [{ ...a, saveBaseline: '{' }, b] },
    { documents: [a, { ...b, sessions: a.sessions, activeSessionId: a.activeSessionId }] },
    { approvalMode: 'unsupported' },
  ]) {
    assert.throws(() => restoreWorkspace({ ...state, ...invalid }, checked));
    assert.equal(checked.size, 0);
  }
  const restored = restoreWorkspace(structuredClone(state), checked);
  assert.deepEqual(restored, state);
  assert.equal(checked.size, 2);
  const slots = createProjectAdmissions();
  const originalParse = JSON.parse;
  const reads: string[] = [];
  const parse = mock.method(JSON, 'parse', (...args: Parameters<typeof JSON.parse>) => {
    if (args[0] === a.source || args[0] === b.source) reads.push(args[0]);
    return originalParse(...args);
  });
  try {
    for (const { id, source } of [b, a]) {
      const entry = checked.get(id)!;
      assert.ok(Object.isFrozen(entry));
      const project = slots.restore(id, source, entry);
      assert.ok(isOwnedProject(project));
      assert.ok(Object.isFrozen(project.schematic));
      assert.equal(slots.get(id, source), project);
      assert.equal(serializeProject(project), source.trimStart());
    }
    assert.deepEqual(reads, []);
    slots.restore(a.id, a.source, checked.get(a.id));
    slots.restore(b.id, b.source, checked.get(b.id));
    assert.deepEqual(reads, [a.source, b.source]);
    restoreWorkspace(state, checked);
    reads.length = 0;
    slots.restore(a.id, b.source, checked.get(b.id));
    slots.restore(b.id, b.source, checked.get(b.id));
    slots.restore(a.id, a.source, Object.freeze({ ...checked.get(a.id)! }));
    assert.deepEqual(reads, [b.source, b.source, a.source]);
  } finally {
    parse.mock.restore();
  }
  // Disk contents may change, even after the host has reopened a known location.
  restoreWorkspace(state, checked);
  assert.equal(slots.restore(b.id, a.source, checked.get(b.id)).schematic.title, 'One');
  assert.throws(() => slots.restore(b.id, '{', checked.get(a.id)));
  assert.equal(slots.get(b.id, a.source)?.schematic.title, 'One');
  assert.deepEqual(restored, state);
});

test('repeated recovery reuses source validation while checking every live envelope', () => {
  const a = document('Cached recovery');
  const state = {
    version: 2,
    documents: [a],
    activeDocumentId: a.id,
    ...defaultAgentPreferences,
  };
  const originalParse = JSON.parse;
  let imports = 0;
  const parse = mock.method(JSON, 'parse', (...args: Parameters<typeof JSON.parse>) => {
    if (args[0] === a.source) imports++;
    return originalParse(...args);
  });
  try {
    const first = restoreWorkspace(structuredClone(state));
    first.documents[0].sessions[0].draft = 'changed-returned-session';
    const updated = structuredClone(state);
    updated.documents[0].sessions[0].draft = 'new composer draft';
    updated.documents[0].sourceDraft = '{unfinished';
    const next = restoreWorkspace(updated).documents[0];
    assert.equal(next.sessions[0].draft, 'new composer draft');
    assert.equal(next.sourceDraft, '{unfinished');
    assert.equal(imports, 1, 'Identical validated source is imported only once.');
    for (const change of [
      { dirty: 'false' },
      { sourceDraft: 42 },
      { exampleKey: 'example:unregistered' },
      { localExample: true, exampleKey: null },
      { sessions: [{ ...a.sessions[0], messages: [{ id: 'bad', role: 'other', text: '' }] }] },
      { sessions: [{ ...a.sessions[0], annotations: [{}] }] },
    ])
      assert.throws(() => restoreWorkspace({ ...state, documents: [{ ...a, ...change }] }));
    assert.throws(() => restoreWorkspace({ ...state, activeDocumentId: crypto.randomUUID() }));
    assert.throws(() => restoreWorkspace({ ...state, documents: [a, a] }));
    assert.throws(() =>
      restoreWorkspace({ ...state, documents: [a, { ...a, id: crypto.randomUUID() }] }),
    );
    assert.equal(imports, 1, 'Envelope and session rejection does not reimport unchanged source.');
  } finally {
    parse.mock.restore();
  }
});

test('recovery metadata reuse matches exact source and never accepts or retains failed imports', () => {
  const a = document('Exact recovery source');
  const state = {
    version: 2,
    documents: [a],
    activeDocumentId: a.id,
    ...defaultAgentPreferences,
  };
  const originalParse = JSON.parse;
  const imports = new Map<string, number>();
  const parse = mock.method(JSON, 'parse', (...args: Parameters<typeof JSON.parse>) => {
    imports.set(args[0], (imports.get(args[0]) ?? 0) + 1);
    return originalParse(...args);
  });
  try {
    restoreWorkspace(state);
    for (const invalid of [
      '{unfinished',
      JSON.stringify({ ...originalParse(a.source), format: 'unsupported-format' }),
      JSON.stringify({ ...originalParse(a.source), unsupported: true }),
    ]) {
      const changed = { ...state, documents: [{ ...a, source: invalid }] };
      assert.throws(() => restoreWorkspace(changed));
      assert.throws(() => restoreWorkspace(changed));
      assert.equal(imports.get(invalid), 2, 'Every failed import is checked again.');
    }
    const differentlySpaced = a.source + '\n';
    restoreWorkspace({ ...state, documents: [{ ...a, source: differentlySpaced }] });
    assert.equal(
      imports.get(differentlySpaced),
      1,
      'Even equivalent JSON has a distinct source key.',
    );
    restoreWorkspace(state);
    assert.equal(
      imports.get(a.source),
      1,
      'Rejected source cannot poison the earlier valid entry.',
    );
  } finally {
    parse.mock.restore();
  }
});

test('reused recovery metadata retains explicit example identity and filename', () => {
  const manifest = createRequire(import.meta.url)('../../resources/example-catalog/manifest.json');
  const example = manifest.examples[0];
  const project = createProject();
  project.name = example.title;
  project.schematic.title = 'Independent schematic';
  project.extensions['org.openpe.example'] = { id: example.id };
  const a = {
    ...document('Inferred example'),
    source: serializeProject(project),
    filename: `${example.id}.kicad_pro`,
  };
  const state = {
    version: 2,
    documents: [a],
    activeDocumentId: a.id,
    ...defaultAgentPreferences,
  };
  for (let repeat = 0; repeat < 2; repeat++) {
    const recovered = restoreWorkspace(state).documents[0];
    assert.equal(recovered.exampleKey, undefined);
    assert.equal(recovered.filename, `${example.id}.kicad_pro`);
    const explicit = restoreWorkspace({
      ...state,
      documents: [{ ...a, exampleKey: null, filename: 'User filename.kicad_pro' }],
    }).documents[0];
    assert.equal(explicit.exampleKey, null);
    assert.equal(explicit.filename, 'User filename.kicad_pro');
  }
});

test('host recovery compares every UTF-16 unit including at block boundaries within a byte budget', () => {
  const text = 'a'.repeat(512 * 1024 - 1) + '\ud83d\ude80\ud800x\udc00';
  const stored = retainRecoverySource(text, 16_000_000);
  assert.ok(stored && typeof stored !== 'string');
  assert.ok(stored.bytes < text.length * 2);
  assert.ok(stored.matches(text));
  assert.ok(!stored.matches(text + ' '));
  assert.ok(!stored.matches(text.replace('\ud800', '\ufffd')));
  assert.ok(!stored.matches(text.slice(0, -1) + '\udc01'));
  assert.ok(!stored.matches('b' + text.slice(1)));
  assert.equal(retainRecoverySource(text, 1), undefined);
  const unicode = '\u03a9\u4e2d\u6587\ud83d\ude80'.repeat(160_000);
  const packed = retainRecoverySource(unicode, 16_000_000);
  assert.ok(packed && typeof packed !== 'string');
  assert.ok(packed.matches(unicode));
  assert.ok(!packed.matches(unicode.slice(0, -2) + '\ud83d\ude81'));
  const short = '\u7535'.repeat(190_000);
  const block = retainRecoverySource(short, 50_000);
  assert.ok(block && typeof block !== 'string' && block.matches(short));
  assert.ok(!block.matches(short.substring(1) + '\u6d41'));
});

test('generated recovery reuses large validated text but rejects changed tails, drafts and baselines', () => {
  const a = document('Pressure');
  const b = document('Packed');
  a.source += ' '.repeat(5_000_000);
  b.source += ' '.repeat(4_000_000);
  const state = {
    version: 2,
    documents: [a, b],
    activeDocumentId: b.id,
    ...defaultAgentPreferences,
  };
  const originalParse = JSON.parse;
  let imports = 0;
  const parse = mock.method(JSON, 'parse', (...args: Parameters<typeof JSON.parse>) => {
    if (args[0] === b.source) imports++;
    return originalParse(...args);
  });
  try {
    assert.deepEqual(restoreServiceWorkspace(state), state);
    b.sessions[0].draft = 'Updated after the first write';
    const changed = b.source.slice(0, -1) + '#';
    for (const bad of [
      { source: changed },
      { sourceDraft: 42 },
      { dirty: true, saveBaseline: changed },
    ])
      assert.throws(() => restoreServiceWorkspace({ ...state, documents: [a, { ...b, ...bad }] }));
    assert.deepEqual(restoreServiceWorkspace(state), state);
    assert.equal(imports, 1);
  } finally {
    parse.mock.restore();
  }
});

test('recovery metadata reuse evicts old sources by entry count and retained character budget', () => {
  const a = document('Bounded recovery cache');
  const restore = (doc: DocumentState) =>
    restoreWorkspace({
      version: 2,
      documents: [doc],
      activeDocumentId: doc.id,
      ...defaultAgentPreferences,
    });
  const originalParse = JSON.parse;
  let targetImports = 0;
  const parse = mock.method(JSON, 'parse', (...args: Parameters<typeof JSON.parse>) => {
    if (args[0] === a.source) targetImports++;
    return originalParse(...args);
  });
  try {
    restore(a);
    restore(a);
    assert.equal(targetImports, 1);
    for (let index = 0; index < 24; index++) restore(document(`Other cached source ${index}`));
    restore(a);
    assert.equal(targetImports, 2, 'Old metadata is evicted when the entry budget is exceeded.');
    for (let index = 0; index < 9; index++)
      restore({ ...a, source: a.source + ' '.repeat(1_000_000 + index) });
    restore(a);
    assert.equal(
      targetImports,
      3,
      'Large exact source keys evict old entries below the count limit.',
    );
  } finally {
    parse.mock.restore();
  }
});

test('native grants isolate destinations, deduplicate opens and reject cross-project overwrites', () => {
  const grants = new FileGrants();
  const a = grants.create(path.resolve('a.kicad_pro'));
  const b = grants.create();
  assert.notEqual(a, b);
  assert.equal(grants.get(b), null);
  assert.equal(grants.create(path.resolve('a.kicad_pro')), a);
  assert.throws(() => grants.get(path.resolve('a.kicad_pro')));
  assert.throws(() => grants.assign(b, path.resolve('a.kicad_pro')));
  grants.assign(b, path.resolve('b.kicad_pro'));
  assert.equal(grants.get(a), path.resolve('a.kicad_pro'));
  grants.release(a);
  assert.throws(() => grants.get(a));
  assert.equal(grants.get(b), path.resolve('b.kicad_pro'));
  const recovered = grants.create();
  assert.equal(grants.get(recovered), null, 'Recovery never restores a filesystem grant.');
  grants.clear();
  assert.throws(() => grants.get(b), 'Renderer reload revokes old grants.');
  assert.equal(grants.get(grants.create()), null);
});
test('repeated imports reuse their editor without granting writes to the source', () => {
  const grants = new FileGrants();
  const source = path.resolve('import.kicad_sch');
  const id = grants.createImport(source);
  assert.equal(grants.createImport(source), id);
  assert.equal(grants.findOpen(source), id);
  assert.equal(grants.get(id), null);
  assert.equal(grants.find(source), undefined);
  grants.assign(id, path.resolve('import.kicad_pro'));
  assert.equal(grants.findOpen(source), id);
  assert.equal(grants.findOpen(path.resolve('import.kicad_pro')), id);
  grants.release(id);
  assert.equal(grants.findOpen(source), undefined);
  const reopened = grants.createImport(source);
  assert.notEqual(reopened, id);
  grants.clear();
  assert.equal(grants.findOpen(source), undefined);
});

test('reveal locations use live grants and follow Save as without granting imported-source writes', () => {
  const grants = new FileGrants();
  const original = path.resolve('source.kicad_sch');
  const id = grants.createImport(original);
  assert.equal(grants.location(id), original);
  assert.equal(grants.get(id), null);
  assert.equal(grants.location(grants.create()), null);
  assert.throws(() => grants.location(original), /no file access grant/);
  assert.throws(() => grants.location({ path: original }), /no file access grant/);
  const saved = path.resolve('saved.kicad_pro');
  grants.assign(id, saved);
  assert.equal(grants.location(id), saved);
  const moved = path.resolve('saved-as.kicad_pro');
  grants.assign(id, moved);
  assert.equal(grants.location(id), moved);
  grants.release(id);
  assert.throws(() => grants.location(id), /no file access grant/);
  const reopened = grants.createImport(original);
  grants.clear();
  assert.throws(() => grants.location(reopened), /no file access grant/);
});

test('a recovered project saved elsewhere leaves its original free to open', () => {
  const grants = new FileGrants();
  const original = path.resolve('original.kicad_pro');
  const id = grants.createImport(original, 'digest');
  assert.equal(grants.location(id), original);
  assert.equal(grants.get(id), null);
  assert.equal(grants.isRecovered(id), true);
  grants.assign(id, original);
  assert.equal(grants.get(id), original, 'Choosing the original again is a normal destination.');
  assert.equal(grants.isRecovered(id), false);
  grants.dropChanged([original], 'another digest');
  assert.equal(grants.findOpen(original), id, 'A saved project keeps its file.');
  const copy = path.resolve('copy.kicad_pro');
  grants.assign(id, copy);
  assert.equal(grants.location(id), copy);
  assert.equal(grants.findOpen(copy), id);
  assert.equal(grants.findOpen(original), undefined);
  assert.notEqual(grants.create(original), id);
});

test('a recovered project lets go of its files once they have another digest', () => {
  const grants = new FileGrants();
  const project = path.resolve('supply.kicad_pro');
  const board = path.resolve('board.kicad_pcb');
  const sheet = path.resolve('sheet.kicad_sch');
  const recovered = grants.createImport(project, 'first');
  const standalone = grants.createImport(board, 'second');
  const imported = grants.createImport(sheet);
  grants.dropChanged([project], 'first');
  grants.dropChanged([path.resolve('other.kicad_pro')], 'changed');
  assert.equal(grants.findOpen(project), recovered, 'Unchanged or unrelated files change nothing.');
  assert.equal(grants.isRecovered(recovered), true);

  // The board can be part of a project created next to it since.
  grants.dropChanged([project, board, sheet], 'changed');
  for (const [id, file] of [
    [recovered, project],
    [standalone, board],
  ]) {
    assert.equal(grants.findOpen(file), undefined);
    assert.equal(grants.location(id), null);
    assert.equal(grants.get(id), null, 'The project itself stays open.');
    assert.equal(grants.isRecovered(id), false);
  }
  assert.equal(grants.findOpen(sheet), imported, 'An ordinary import keeps its source.');
  const opened = grants.create(project);
  assert.notEqual(opened, recovered);
  grants.setProjectFiles(opened, [project, board]);

  const again = grants.createImport(path.resolve('again.kicad_pro'), 'digest');
  grants.release(again);
  assert.equal(grants.isRecovered(again), false);
});

test('grant cleanup tolerates retries and revoked IDs without weakening save authorization', () => {
  const grants = new FileGrants();
  const untitled = grants.create();
  const savedPath = path.resolve('still-open.kicad_pro');
  const saved = grants.create(savedPath);
  grants.release(untitled);
  assert.doesNotThrow(() => grants.release(untitled), 'Repeated close cleanup is harmless.');
  assert.doesNotThrow(() => grants.release('missing-grant'));
  assert.throws(() => grants.release(null), /Invalid file access grant/);
  assert.equal(grants.get(saved), savedPath, 'Other projects retain their destinations.');
  assert.throws(() => grants.get(untitled), /no file access grant/);
  assert.throws(() => grants.assign(untitled, savedPath), /no file access grant/);
  grants.clear();
  const recovered = grants.create();
  assert.doesNotThrow(() => grants.release(saved), 'Late cleanup after reload can finish.');
  assert.equal(grants.get(recovered), null);
  assert.throws(() => grants.get(saved), /no file access grant/);
});

test('multi-project recovery validates every project before atomic writes and removes only the closed project', async (t) => {
  const dir = await temporaryDirectory(t, 'workspace');
  const service = await startServer({ dataDir: dir });
  const headers = {
    'X-OpenPE-Token': service.token,
    'Content-Type': 'application/json',
  };
  const a = document('A'),
    b = document('B');
  a.sourceDraft = '{unfinished';
  const state = {
    version: 2,
    documents: [a, b],
    activeDocumentId: a.id,
    ...defaultAgentPreferences,
  };
  const post = (value: unknown) =>
    fetch(service.base + '/api/state', {
      method: 'POST',
      headers,
      body: JSON.stringify(value),
    });
  try {
    assert.equal((await post(state)).status, 200);
    const saved = await readFile(path.join(dir, 'openpe-workspace-v2.json'), 'utf8');
    assert.equal((await post({ ...state, documents: [a, { ...b, source: '{}' }] })).status, 400);
    assert.equal(await readFile(path.join(dir, 'openpe-workspace-v2.json'), 'utf8'), saved);
    const remaining = { ...state, documents: [b], activeDocumentId: b.id };
    assert.equal((await post(remaining)).status, 200);
    assert.deepEqual(
      await (await fetch(service.base + '/api/state', { headers })).json(),
      remaining,
    );
  } finally {
    await service.close();
  }
});

test('renderer and service recovery preserve conversation flags and reject an archived active session', () => {
  const doc = document('Conversation state');
  const archived = {
    ...createSession('Archived draft'),
    name: 'Reviewed conversation',
    pinned: true as const,
    archived: true as const,
  };
  doc.sessions.push(archived);
  const state = {
    version: 2,
    documents: [doc],
    activeDocumentId: doc.id,
    ...defaultAgentPreferences,
  };
  for (const restore of [restoreWorkspace, restoreServiceWorkspace]) {
    assert.deepEqual(restore(JSON.parse(JSON.stringify(state))), state);
    assert.throws(
      () => restore({ ...state, documents: [{ ...doc, activeSessionId: archived.id }] }),
      /cannot be archived/,
    );
    assert.throws(
      () =>
        restore({
          ...state,
          documents: [{ ...doc, sessions: [doc.sessions[0], { ...archived, pinned: false }] }],
        }),
      /Invalid saved sessions/,
    );
  }
});

test('renderer and service retain project pins independently of documents and conversation pins', () => {
  const a = document('A');
  const b = { ...document('B'), pinned: true as const };
  b.sessions[0].pinned = true;
  b.sourceDraft = '{pending';
  const state = {
    version: 2,
    documents: [a, b],
    activeDocumentId: a.id,
    ...defaultAgentPreferences,
  };
  const before = structuredClone(state);
  for (const restore of [restoreWorkspace, restoreServiceWorkspace]) {
    const restored = restore(JSON.parse(JSON.stringify(state)));
    assert.deepEqual(restored, state);
    assert.equal(restored.activeDocumentId, a.id);
    assert.equal(restored.documents[1].dirty, false);
    assert.equal(restored.documents[1].sessions[0].pinned, true);
    assert.equal(restored.documents[1].sourceDraft, '{pending');
    assert.deepEqual(
      restored.documents.map((item) => item.id),
      [a.id, b.id],
    );
    const { pinned: _pinned, ...unpinned } = b;
    assert.deepEqual(restore({ ...state, documents: [a, unpinned] }).documents, [a, unpinned]);
    for (const pinned of [false, null, 1, 'true', {}])
      assert.throws(
        () => restore({ ...state, documents: [a, { ...b, pinned }] }),
        /Invalid saved project pin state/,
      );
  }
  assert.deepEqual(state, before, 'Recovery validation does not mutate caller-owned data.');
});
