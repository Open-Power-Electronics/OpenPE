import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import { createPart, emptyCircuit, uid } from '../../lib/circuit';
import { createBlankProject } from '../../lib/project/blank';
import {
  assignComponentTags,
  componentTagGroups,
  editComponentTag,
  readComponentTags,
  reconcileComponentTags,
  taggedSymbolColors,
} from '../../lib/component-tags';
import {
  projectComponentTags,
  projectFromNativeFiles,
  projectNativeFiles,
  setProjectComponentTags,
} from '../../lib/kicad/project';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { createProject, parseProject } from '../../lib/project/model';
import { schematicTagContext } from '../../lib/schematic/drafting';

const systemTags = [
  { id: 'openpe:spice', name: '#SPICE', color: '#009fce', assigned: true, count: 2 },
  { id: 'openpe:pulsim', name: '#Pulsim', color: '#f05b3a', assigned: false, count: 0 },
];

function fixture() {
  const schematic = emptyCircuit();
  const first = createPart(schematic, 'NMOS', 25.4, 25.4);
  schematic.parts.push(first);
  schematic.parts.push(createPart(schematic, 'NMOS', 50.8, 25.4));
  const project = createProject(schematic);
  const tags = [{ id: uid(), name: '功率级', color: '#1244ef', componentIds: [first.id] }];
  const args = {
    partId: first.id,
    tagId: tags[0].id,
    assigned: true,
    name: tags[0].name,
    color: tags[0].color,
  };
  const expected = {
    tags: [
      ...systemTags,
      { id: tags[0].id, name: args.name, color: args.color, assigned: true, count: 1 },
    ],
  };
  return { project, tags, schematic, first, args, expected };
}

test('New parts and duplicates join Default once without restoring removed memberships', () => {
  const core = new ProjectCore(createBlankProject());
  const baseline = core.getNativeFiles();
  const sheet = structuredClone(core.getSnapshot().project!.schematic);
  const first = createPart(sheet, 'R', 25.4, 25.4);
  sheet.parts.push(first);
  core.replaceSchematic(sheet);
  const read = () => projectComponentTags(core.getNativeFiles());
  const initial = { id: 'default', name: 'Default', color: '#0aab86', componentIds: [first.id] };
  assert.deepEqual(read(), [initial]);
  assert.equal(core.getSnapshot().undoDepth, 1);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), baseline);
  assert.ok(core.redo());
  const edit = { tagId: 'default', partId: first.id };
  core.execute('part.tags', { ...edit, assigned: true, name: 'All parts', color: '#abcdef' });
  const duplicate = (x: number) => {
    const { selection } = core.execute('schematic.duplicate', {
      schematicId: sheet.id,
      ids: [first.id],
      delta: { x, y: 0 },
    }) as { selection: string[] };
    return selection[0];
  };
  const second = duplicate(25.4);
  core.execute('part.tags', { ...edit, assigned: false });
  const third = duplicate(50.8);
  assert.deepEqual(read(), [
    { ...initial, name: 'All parts', color: '#abcdef', componentIds: [second, third] },
  ]);
  core.execute('project.tags.delete', { tagId: 'default' });
  const cleared = core.getNativeFiles();
  assert.deepEqual(projectComponentTags(projectFromNativeFiles(cleared).nativeFiles), []);
  const fourth = duplicate(76.2);
  assert.deepEqual(read(), [{ ...initial, componentIds: [fourth] }]);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), cleared);
});

test('Default reuses an existing name and rejects overflow before publishing a component', () => {
  const { project, tags, schematic } = fixture();
  const existing = { ...tags[0], name: 'DEFAULT' };
  const next = structuredClone(schematic);
  const added = createPart(next, 'R', 76.2, 25.4);
  next.parts.push(added);
  const core = new ProjectCore(setProjectComponentTags(project, [existing]));
  core.replaceSchematic(next);
  assert.deepEqual(projectComponentTags(core.getNativeFiles()), [
    { ...existing, componentIds: [...existing.componentIds, added.id] },
  ]);
  const full = Array.from({ length: 128 }, (_, i) => ({ ...tags[0], id: String(i), name: 'Tag ' + i }));
  const limited = new ProjectCore(setProjectComponentTags(project, full));
  const before = limited.getSnapshot();
  assert.throws(() => limited.replaceSchematic(next), /at most 128/);
  assert.equal(limited.getSnapshot(), before);
});

test('Deleting a whole tag preserves components and other tags, with one GUI or Agent undo', async () => {
  const { project, tags, schematic } = fixture();
  const shared = {
    id: 'default',
    name: 'Default',
    color: '#ffc354',
    componentIds: schematic.parts.map(({ id }) => id),
  };
  const tagged = setProjectComponentTags(project, [shared, ...tags]);
  const gui = new ProjectCore(tagged);
  const agent = new ProjectCore(tagged);
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, agent);
  const command = 'project.tags.delete';
  const input = { tagId: shared.id };
  const before = gui.getNativeFiles();
  const snapshot = gui.getSnapshot();
  try {
    for (const invalid of [{}, { tagId: uid() }, { ...input, partId: shared.componentIds[0] }]) {
      assert.throws(() => gui.execute(command, invalid));
      assert.equal(gui.getSnapshot(), snapshot);
    }
    const result = gui.execute(command, input);
    assert.deepEqual(await host.execute(command, input, { actor: 'agent' }), result);
    const saved = gui.getNativeFiles();
    assert.deepEqual(agent.getNativeFiles(), saved);
    assert.equal(gui.getSnapshot().undoDepth, snapshot.undoDepth + 1);
    assert.deepEqual(projectComponentTags(saved), tags);
    assert.deepEqual(
      saved.files.filter(({ name }) => name !== saved.entry),
      before.files.filter(({ name }) => name !== before.entry),
    );
    const reopened = new ProjectCore(projectFromNativeFiles(saved));
    assert.deepEqual(projectComponentTags(reopened.getNativeFiles()), tags);
    assert.deepEqual(
      projectComponentTags(parseProject(gui.query('project.source') as string).nativeFiles),
      tags,
    );
    assert.throws(() => gui.execute(command, input), /no longer/);
    assert.ok(gui.undo());
    assert.ok(agent.undo());
    assert.deepEqual(gui.getNativeFiles(), before);
    assert.deepEqual(agent.getNativeFiles(), before);
    assert.throws(() => gui.execute(command, input, { expectedRevision: snapshot.revision }), /changed/);
    assert.ok(gui.redo());
    gui.execute(command, { tagId: tags[0].id });
    const cleared = gui.getNativeFiles().files.find(({ name }) => name === saved.entry)!;
    assert.equal(JSON.parse(cleared.source).text_variables?.OPENPE_COMPONENT_TAGS, undefined);
  } finally {
    dispose();
  }
});

test('Deleting an unresolved tag by ID still respects Source and close gates', () => {
  const { project, tags } = fixture();
  const core = new ProjectCore(setProjectComponentTags(project, [{ ...tags[0], componentIds: [uid()] }]));
  const remove = () => core.execute('project.tags.delete', { tagId: tags[0].id });
  core.updateNativeSource(core.getNativeFiles().entry, '{');
  assert.throws(remove, /Source/);
  core.discardSource();
  core.setEditingBlocked('Closing');
  assert.throws(remove, /Closing/);
  core.setEditingBlocked(null);
  remove();
  assert.deepEqual(projectComponentTags(core.getNativeFiles()), []);
});

test('Sheet tag assignment preserves existing groups, matches Agent bytes and undoes as one edit', async () => {
  const { project, schematic, first, args } = fixture();
  const gui = new ProjectCore(project);
  const agent = new ProjectCore(project);
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, agent);
  const partIds = schematic.parts.map((part) => part.id);
  const assignments = [
    { tagId: args.tagId, partIds },
    { tagId: 'switch', name: 'Switch', color: '#ffac28', partIds: [first.id] },
  ];
  const plan = { schematicId: schematic.id, assignments };
  const command = 'schematic.tags.assign';
  try {
    const revision = gui.getSnapshot().revision;
    for (const core of [gui, agent]) core.execute('part.tags', args);
    const original = gui.getSnapshot();
    const before = gui.getNativeFiles();
    assert.throws(() => gui.execute(command, plan, { expectedRevision: revision }), /changed/);
    for (const invalid of [
      { ...plan, schematicId: uid() },
      { ...plan, assignments: [] },
      { ...plan, assignments: [assignments[0], assignments[0]] },
      { ...plan, assignments: [{ ...assignments[0], color: '#112233' }] },
      ...[{ partIds: [uid()] }, { name: args.name }, { color: undefined }, { remove: true }].map(
        (change) => ({ ...plan, assignments: [assignments[0], { ...assignments[1], ...change }] }),
      ),
    ]) {
      assert.throws(() => gui.execute(command, invalid));
      assert.equal(gui.getSnapshot(), original);
    }
    const result = gui.execute(command, plan);
    assert.deepEqual(result, { revision: String(original.revision + 1), assigned: 2 });
    assert.deepEqual(await host.execute(command, plan, { actor: 'agent' }), result);
    const saved = gui.getNativeFiles();
    assert.deepEqual(agent.getNativeFiles(), saved);
    const query = { partId: first.id };
    const reopened = new ProjectCore(projectFromNativeFiles(saved));
    assert.deepEqual(reopened.query('part.tags.get', query), {
      tags: [
        ...systemTags,
        { id: args.tagId, name: args.name, color: args.color, assigned: true, count: 2 },
        { id: 'switch', name: 'Switch', color: '#ffac28', assigned: true, count: 1 },
      ],
    });
    const after = gui.getSnapshot();
    gui.execute(command, { ...plan, assignments: [assignments[0]] });
    assert.equal(gui.getSnapshot(), after);
    assert.ok(gui.undo());
    assert.deepEqual(gui.getNativeFiles(), before);
    gui.updateNativeSource(before.entry, '{');
    assert.throws(() => gui.execute(command, plan), /Source/);
  } finally {
    dispose();
  }
});

test('Sheet tag context and assignments resolve a shared unit without allowing off-sheet IDs', () => {
  const { schematic, first, tags, args } = fixture();
  const unit = { ...first, unit: 2, id: uid() };
  const parts = [...schematic.parts, unit];
  const sheet = { ...schematic, parts: [unit] };
  const context = schematicTagContext(sheet, parts, tags);
  assert.deepEqual(
    context.components.items.map((row) => [row[0], row[5]]),
    [[unit.id, [args.tagId]]],
  );
  const row = { tagId: 'new', name: 'Bridge', color: '#aabbcc', partIds: [unit.id] };
  const { assigned, tags: next } = assignComponentTags(parts, sheet, tags, [row]);
  assert.equal(assigned, 1);
  assert.deepEqual(next[1].componentIds, [first.id]);
  assert.throws(
    () => assignComponentTags(parts, sheet, tags, [{ ...row, partIds: [first.id] }]),
    /sheet/,
  );
});

test('Component Setup commits tags once with matching GUI and Agent native bytes, history and recovery', async () => {
  const { project, tags, args, expected } = fixture();
  const board = createEmptyPCB();
  project.pcb = board;
  const native = projectNativeFiles(project);
  const file = native.files.find(({ name }) => name === native.entry)!;
  const settings = JSON.parse(file.source);
  settings.text_variables = { ...settings.text_variables, OWNER: 'preserved' };
  file.source = JSON.stringify(settings);
  const gui = new ProjectCore(projectFromNativeFiles(native));
  const agent = new ProjectCore(projectFromNativeFiles(native));
  const before = gui.getNativeFiles();
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, agent);
  const query = { partId: args.partId };
  try {
    assert.deepEqual(await host.query('part.tags.get', query), { tags: systemTags });
    assert.deepEqual(agent.getNativeFiles(), before);
    const result = gui.execute('part.tags', args);
    assert.deepEqual(await host.execute('part.tags', args, { actor: 'agent' }), result);
    assert.deepEqual(await host.query('part.tags.get', query, { actor: 'agent' }), expected);
    const saved = gui.getNativeFiles();
    assert.deepEqual(agent.getNativeFiles(), saved);
    assert.deepEqual(
      saved.files.filter((item) => item.name !== saved.entry),
      before.files.filter((item) => item.name !== before.entry),
    );
    const updated = JSON.parse(saved.files.find((item) => item.name === saved.entry)!.source);
    assert.equal(updated.text_variables.OWNER, 'preserved');
    assert.deepEqual(updated.board, settings.board);
    assert.deepEqual(JSON.parse(updated.text_variables.OPENPE_COMPONENT_TAGS), {
      version: 1,
      tags,
    });
    assert.equal(gui.getSnapshot().undoDepth, 1);
    const snapshot = gui.getSnapshot();
    gui.execute('part.tags', args);
    assert.equal(gui.getSnapshot(), snapshot);
    const reopened = new ProjectCore(projectFromNativeFiles(saved));
    assert.deepEqual(reopened.query('part.tags.get', query), expected);
    assert.deepEqual(
      new ProjectCore(parseProject(gui.query('project.source') as string)).query(
        'part.tags.get',
        query,
      ),
      expected,
    );
    assert.ok(gui.undo());
    assert.deepEqual(gui.getNativeFiles(), before);
    assert.ok(gui.redo());
    assert.deepEqual(gui.getNativeFiles(), saved);
    gui.execute('part.tags', { ...query, tagId: args.tagId, assigned: false });
    assert.deepEqual(gui.query('part.tags.get', query), { tags: systemTags });
    const cleared = gui.getNativeFiles().files.find((item) => item.name === saved.entry)!;
    assert.deepEqual(JSON.parse(cleared.source).text_variables, { ...settings.text_variables });
  } finally {
    dispose();
  }
});

test('Component tags validate Source, stale, close and target gates and follow deletion in one undo', () => {
  const { project, tags, schematic, first, args } = fixture();
  const core = new ProjectCore(project);
  const revision = core.getSnapshot().revision;
  core.execute('part.tags', args);
  const saved = core.getNativeFiles();
  assert.throws(() => core.execute('part.tags', args, { expectedRevision: revision }), /changed/);
  const file = saved.files.find(({ name }) => name === saved.entry)!;
  const settings = JSON.parse(file.source);
  settings.text_variables.OPENPE_COMPONENT_TAGS = JSON.stringify({
    version: 1,
    tags: [...tags, ...tags],
  });
  core.updateNativeSource(saved.entry, JSON.stringify(settings));
  assert.equal(core.applySource(), null);
  assert.match(core.getSnapshot().sourceError, /tag/i);
  assert.throws(() => core.execute('part.tags', args), /Source/);
  core.discardSource();
  core.setEditingBlocked('Closing');
  assert.throws(() => core.execute('part.tags', args), /Closing/);
  core.setEditingBlocked(null);
  for (const invalid of [
    { extra: true },
    { name: ' ' },
    { name: 'bad\nname' },
    { color: 'red' },
    { partId: uid() },
    { assigned: false },
    { name: 'another', partId: schematic.parts[1].id },
  ])
    assert.throws(() => core.execute('part.tags', { ...args, ...invalid }));
  assert.deepEqual(core.getNativeFiles(), saved);
  core.execute('schematic.delete', { schematicId: schematic.id, ids: [first.id] });
  assert.deepEqual(core.query('part.tags.get', { partId: schematic.parts[1].id }), {
    tags: [{ ...systemTags[0], count: 1 }, systemTags[1]],
  });
  assert.equal(core.getSnapshot().undoDepth, 2);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), saved);
});

test('Assigning another component, editing shared color and removing one membership preserve the others', () => {
  const { project, args, expected, schematic } = fixture();
  const core = new ProjectCore(project);
  const first = { partId: args.partId };
  const second = { partId: schematic.parts[1].id };
  core.execute('part.tags', args);
  assert.deepEqual(core.query('part.tags.get', second), {
    tags: [...systemTags, { ...expected.tags[2], assigned: false }],
  });
  core.execute('part.tags', { ...second, tagId: args.tagId, assigned: true });
  const shared = core.getNativeFiles();
  core.execute('part.tags', {
    ...second,
    tagId: args.tagId,
    assigned: true,
    name: 'Shared',
    color: '#113355',
  });
  assert.deepEqual(core.query('part.tags.get', first), {
    tags: [...systemTags, { ...expected.tags[2], name: 'Shared', color: '#113355', count: 2 }],
  });
  core.undo();
  assert.deepEqual(core.getNativeFiles(), shared);
  core.execute('part.tags', { ...second, tagId: args.tagId, assigned: false });
  assert.deepEqual(core.query('part.tags.get', first), expected);
});

test('Only system tags survive clearing custom tags, including after clearing and undo', () => {
  const { project, tags, schematic, args, first } = fixture();
  const core = new ProjectCore(project);
  const query = { partId: first.id };
  const read = () => core.query('part.tags.get', query);
  assert.deepEqual(read(), { tags: systemTags });
  assert.equal(core.getSnapshot().undoDepth, 0);
  core.execute('part.tags', args);
  const other = { ...args, name: 'Switches', tagId: uid() };
  core.execute('part.tags', other);
  core.execute('part.tags', { ...query, tagId: args.tagId, assigned: false });
  const remaining = {
    tags: [
      ...systemTags,
      { id: other.tagId, name: other.name, color: other.color, assigned: true, count: 1 },
    ],
  };
  assert.deepEqual(read(), remaining);
  core.execute('part.tags', { ...query, tagId: other.tagId, assigned: false });
  assert.deepEqual(read(), { tags: systemTags });
  core.undo();
  assert.deepEqual(read(), remaining);

  const unit = { ...first, unit: 2, id: uid() };
  const copy = { ...first, ref: 'Q3', id: uid() };
  const parts = [...schematic.parts, unit, copy];
  const all = componentTagGroups(parts, []);
  assert.deepEqual(all.tags, []);
  const grouped = componentTagGroups(parts, tags);
  assert.deepEqual(grouped.tags, tags);
  const colors = taggedSymbolColors(grouped, grouped.tags[0]);
  assert.deepEqual([...colors.keys()], [first.id, unit.id]);
});

test('Tags share multi-unit identity and only the selected tag colors the units', () => {
  const { tags, first } = fixture();
  const second = { ...first, unit: 2, id: uid() };
  const parts = [second, first];
  const other = {
    ...tags[0],
    name: 'Switch',
    id: uid(),
    color: '#aa0033',
    componentIds: [second.id],
  };
  const prepared = editComponentTag(parts, tags, {
    partId: second.id,
    tagId: other.id,
    assigned: true,
    name: other.name,
    color: other.color,
  });
  assert.deepEqual(prepared[1].componentIds, [first.id]);
  const groups = componentTagGroups(parts, prepared);
  assert.deepEqual(
    [...taggedSymbolColors(groups, groups.tags[1]).values()],
    [other.color, other.color],
  );
  assert.equal(taggedSymbolColors(groups, groups.tags[0]).get(second.id), tags[0].color);
  const unchanged = [other];
  assert.equal(reconcileComponentTags(parts, [...parts], unchanged), unchanged);
  assert.deepEqual(reconcileComponentTags(parts, [second], tags)[0].componentIds, [second.id]);
  assert.deepEqual(reconcileComponentTags(parts, [], tags), []);
  assert.deepEqual(reconcileComponentTags([second], parts, []), []);
  assert.deepEqual(reconcileComponentTags([], parts, [other])[1].componentIds, [first.id]);
  assert.throws(
    () => readComponentTags({ version: 1, tags: [other, { ...other, id: uid(), name: 'SWITCH' }] }),
    /different name/,
  );
  assert.throws(() => readComponentTags({ version: 2, tags }), /version 1/);
  assert.throws(() => readComponentTags({ version: 1, tags, extra: true }), /Invalid/);
});

test('Simulation tags are independent, permanent, undoable and share native bytes with Agent', async () => {
  const { project, first, schematic } = fixture();
  const gui = new ProjectCore(project);
  const agent = new ProjectCore(project);
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, agent);
  const query = { partId: first.id };
  const before = gui.getNativeFiles();
  try {
    for (const { id: tagId } of systemTags) {
      assert.throws(() => gui.execute('project.tags.delete', { tagId }), /System tags/);
      assert.throws(
        () => gui.execute('part.tags', { ...query, tagId, assigned: true, name: 'Custom' }),
        /System tags/,
      );
    }
    for (const [tagId, assigned] of [
      ['openpe:spice', false],
      ['openpe:pulsim', true],
    ] as const) {
      const input = { ...query, tagId, assigned };
      gui.execute('part.tags', input);
      await host.execute('part.tags', input, { actor: 'agent' });
      assert.deepEqual(agent.getNativeFiles(), gui.getNativeFiles());
    }
    const saved = gui.getNativeFiles();
    const restored = new ProjectCore(projectFromNativeFiles(saved));
    assert.deepEqual(restored.query('part.tags.get', query), {
      tags: [
        { ...systemTags[0], assigned: false, count: 1 },
        { ...systemTags[1], assigned: true, count: 1 },
      ],
    });
    const result = gui.execute('schematic.tags.assign', {
      schematicId: schematic.id,
      assignments: [
        { tagId: 'openpe:spice', partIds: [first.id] },
        { tagId: 'openpe:pulsim', partIds: [schematic.parts[1].id] },
      ],
    });
    assert.deepEqual(result, { revision: String(gui.getSnapshot().revision), assigned: 2 });
    assert.ok(gui.undo());
    assert.deepEqual(gui.getNativeFiles(), saved);
    gui.undo();
    gui.undo();
    assert.deepEqual(gui.getNativeFiles(), before);
  } finally {
    dispose();
  }
});
