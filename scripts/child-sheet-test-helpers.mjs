import assert from 'node:assert/strict';

// An imported R/L sheet changes the project settings only by tagging its parts.
export function assertTaggedSheetImport(before, after, parts) {
  const expected = JSON.parse(before.files.find((file) => file.name === before.entry).source);
  const tags = expected.text_variables.OPENPE_COMPONENT_TAGS
    ? JSON.parse(expected.text_variables.OPENPE_COMPONENT_TAGS)
    : { version: 1, tags: [] };
  let group = tags.tags.find((tag) => tag.id === 'default');
  if (!group) {
    group = { id: 'default', name: 'Default', color: '#0aab86', componentIds: [] };
    tags.tags.push(group);
  }
  group.componentIds.push(...parts.map((part) => part.id));
  expected.text_variables.OPENPE_COMPONENT_TAGS = JSON.stringify(tags);
  assert.deepEqual(JSON.parse(after.files.find((file) => file.name === after.entry).source), expected);
  for (const file of before.files) {
    if (file.name === before.entry || file.name.endsWith('.kicad_sch')) continue;
    assert.deepEqual(after.files.find((item) => item.name === file.name), file);
  }
}
