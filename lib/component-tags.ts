import type { Circuit, Part } from './circuit';

import { participatesInSimulation } from './simulation-participation';

export const SPICE_TAG = 'openpe:spice';
export const PULSIM_TAG = 'openpe:pulsim';
export const isSystemTag = (id: string) => id === SPICE_TAG || id === PULSIM_TAG;

export function pulsimTag(componentIds: string[] = []): ComponentTag {
  return { id: PULSIM_TAG, name: 'Pulsim', color: '#b65acd', componentIds };
}

// System labels and highlight colors are presentation metadata. Keep native records unchanged.
export function simulationTags(parts: Part[], stored: ComponentTag[]): ComponentTag[] {
  return [
    {
      id: SPICE_TAG,
      name: '#SPICE',
      color: '#009fce',
      componentIds: parts.filter(participatesInSimulation).map((p) => p.id),
    },
    {
      id: PULSIM_TAG,
      name: '#Pulsim',
      color: '#f05b3a',
      componentIds: stored.find((t) => t.id === PULSIM_TAG)?.componentIds ?? [],
    },
    ...stored.filter((t) => t.id !== PULSIM_TAG),
  ];
}

export const MAX_COMPONENT_TAGS = 128;
export const MAX_TAG_MEMBERSHIPS = 4096;
export const MAX_TAG_NAME = 64;

export type ComponentTag = {
  id: string;
  name: string;
  color: string;
  componentIds: string[];
};

export function defaultComponentTag(): ComponentTag {
  return { id: 'default', name: 'Default', color: '#0aab86', componentIds: [] };
}

function tagRecord(input: unknown, keys: string[]) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !keys.includes(key))
  )
    throw new Error('Invalid component tag settings.');
  return input as Record<string, unknown>;
}

function validText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= max &&
    value.trim() === value &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

export function readComponentTags(input: unknown): ComponentTag[] {
  const { version, tags } = tagRecord(input, ['version', 'tags']);
  if (version !== 1 || !Array.isArray(tags) || tags.length > MAX_COMPONENT_TAGS)
    throw new Error('Use version 1 and at most ' + MAX_COMPONENT_TAGS + ' component tags.');
  const ids = new Set<string>();
  const names = new Set<string>();
  let total = 0;
  return tags.map((tag) => {
    const { id, name, color, componentIds } = tagRecord(tag, [
      'id',
      'name',
      'color',
      'componentIds',
    ]);
    if (!validText(id, 200) || ids.has(id)) throw new Error('Use a unique ID for each tag.');
    ids.add(id);
    if (!validText(name, MAX_TAG_NAME))
      throw new Error('Enter a tag name of 1–64 characters without leading or trailing spaces.');
    const key = name.normalize().toLowerCase();
    if (
      id === SPICE_TAG ||
      key === 'spice' ||
      (id === PULSIM_TAG ? name !== 'Pulsim' || color !== pulsimTag().color : key === 'pulsim')
    )
      throw new Error('SPICE and Pulsim are reserved system tags.');
    if (names.has(key)) throw new Error('Use a different name for each tag.');
    names.add(key);
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))
      throw new Error('Choose a six-digit HEX color for each tag.');
    if (!Array.isArray(componentIds) || (total += componentIds.length) > MAX_TAG_MEMBERSHIPS)
      throw new Error(
        'Use at most ' + MAX_TAG_MEMBERSHIPS + ' component assignments across all tags.',
      );
    if (
      componentIds.some((member) => !validText(member, 200)) ||
      new Set(componentIds).size !== componentIds.length
    )
      throw new Error('Choose each component only once per tag.');
    return { id, name, color, componentIds: [...componentIds] };
  });
}

// Share a tag across distinct units of the same symbol. Conflicting references
// stay independently addressable. Footprints always use their native symbolId.
export function tagComponents(parts: Circuit['parts']) {
  const groups = new Map<string, Part[]>();
  for (const part of parts) {
    const group = groups.get(part.ref);
    if (group) group.push(part);
    else groups.set(part.ref, [part]);
  }
  const owners = new Map<string, Part>();
  for (const group of groups.values()) {
    const shared =
      group.length > 1 &&
      group.every((part) => part.libId === group[0].libId) &&
      new Set(group.map((part) => part.unit ?? 1)).size === group.length;
    const first = group.reduce((a, b) => ((a.unit ?? 1) <= (b.unit ?? 1) ? a : b));
    for (const part of group) owners.set(part.id, shared ? first : part);
  }
  return owners;
}

export type TagEdit = {
  partId: string;
  tagId: string;
  assigned: boolean;
  name?: string;
  color?: string;
};

export type TagAssignment = Pick<TagEdit, 'tagId' | 'name' | 'color'> & { partIds: string[] };

/** Add memberships from one sheet. Validate the complete plan before publishing any tag. */
export function assignComponentTags(
  parts: Part[],
  sheet: Circuit,
  tags: ComponentTag[],
  assignments: TagAssignment[],
) {
  const owners = tagComponents(parts);
  const local = new Set(sheet.parts.map((part) => part.id));
  const next = new Map(tags.map((tag) => [tag.id, tag]));
  const seen = new Set<string>();
  let assigned = 0;
  let requested = 0;
  for (const { tagId, partIds, name, color } of assignments) {
    if (seen.has(tagId)) throw new Error('Group all assignments for each tag in one row.');
    seen.add(tagId);
    requested += partIds.length;
    if (requested > MAX_TAG_MEMBERSHIPS)
      throw new Error('Too many component assignments in one plan.');
    let tag = next.get(tagId);
    if (tag) {
      if (name !== undefined || color !== undefined)
        throw new Error('Assign an existing tag by ID only. Its name and color are shared.');
    } else {
      if (!name || !color) throw new Error('A new tag requires a name and a color.');
      tag = { id: tagId, name, color, componentIds: [] };
    }
    const componentIds = [...tag.componentIds];
    const members = new Set(componentIds.map((id) => owners.get(id)?.id ?? id));
    for (const partId of partIds) {
      if (!local.has(partId)) throw new Error('Choose a component on the current schematic sheet.');
      const owner = tagOwner(owners, partId);
      if (members.has(owner.id)) continue;
      members.add(owner.id);
      componentIds.push(owner.id);
      assigned++;
    }
    next.set(tagId, { ...tag, componentIds });
  }
  return {
    assigned,
    tags: assigned ? readComponentTags({ version: 1, tags: [...next.values()] }) : tags,
  };
}

function tagOwner(owners: Map<string, Part>, partId: string) {
  const owner = owners.get(partId);
  if (!owner) throw new Error('Choose a current schematic component for the tag.');
  return {
    id: owner.id,
    matches: (id: string) => owners.get(id)?.id === owner.id,
  };
}

// Resolve only live components for display. Native tags retain any unavailable IDs.
export function componentTagGroups(parts: Part[], tags: ComponentTag[]) {
  const owners = tagComponents(parts);
  const resolved = tags.map((tag) => {
    const members = new Set<string>();
    for (const id of tag.componentIds) {
      const owner = owners.get(id);
      if (owner) members.add(owner.id);
    }
    return { ...tag, componentIds: [...members] };
  });
  return { owners, tags: resolved };
}

export function tagMemberIds(parts: Part[], tag: ComponentTag) {
  const owners = tagComponents(parts);
  const members = new Set(tag.componentIds.map((id) => owners.get(id)?.id ?? id));
  return new Set(
    parts.filter((part) => members.has(owners.get(part.id)!.id)).map((part) => part.id),
  );
}

export function componentTagState(parts: Part[], tags: ComponentTag[], partId: string) {
  const groups = componentTagGroups(parts, tags);
  const owner = tagOwner(groups.owners, partId);
  return groups.tags.map(({ id, name, color, componentIds }) => ({
    id,
    name,
    color,
    assigned: componentIds.includes(owner.id),
    count: componentIds.length,
  }));
}
export type ComponentTagOption = ReturnType<typeof componentTagState>[number];

export function editComponentTag(parts: Part[], tags: ComponentTag[], edit: TagEdit) {
  const owner = tagOwner(tagComponents(parts), edit.partId);
  const tag = tags.find(({ id }) => id === edit.tagId);
  const assigned = tag?.componentIds.some(owner.matches);
  const changes = edit.name !== undefined || edit.color !== undefined;
  if (!tag) {
    if (!edit.assigned || !edit.name || !edit.color)
      throw new Error('A new tag requires a name and a color.');
    return readComponentTags({
      version: 1,
      tags: [
        ...tags,
        {
          id: edit.tagId,
          name: edit.name,
          color: edit.color,
          componentIds: [owner.id],
        },
      ],
    });
  }
  if (changes && (!assigned || !edit.assigned))
    throw new Error('Edit a tag only while it is assigned to this component.');
  if (assigned === edit.assigned && !changes) return tags;
  const componentIds = edit.assigned
    ? assigned
      ? tag.componentIds
      : [...tag.componentIds, owner.id]
    : tag.componentIds.filter((id) => !owner.matches(id));
  const next = componentIds.length
    ? tags.map((item) =>
        item === tag
          ? { ...tag, name: edit.name ?? tag.name, color: edit.color ?? tag.color, componentIds }
          : item,
      )
    : tags.filter((item) => item !== tag);
  return readComponentTags({ version: 1, tags: next });
}

export function reconcileComponentTags(before: Part[], after: Part[], tags: ComponentTag[]) {
  if (
    before === after ||
    (before.length === after.length && before.every((part, i) => part.id === after[i].id))
  )
    return tags;
  const previous = tagComponents(before);
  const current = tagComponents(after);
  // A new unit of a surviving component keeps its existing membership, even
  // when the new unit becomes the lowest-numbered owner.
  const added = new Set<string>();
  for (const owner of current.values()) added.add(owner.id);
  const surviving = new Map<string, string>();
  for (const [id, part] of previous) {
    const next = current.get(id);
    if (next) {
      surviving.set(part.id, next.id);
      added.delete(next.id);
    }
  }
  const initial = defaultComponentTag();
  const target =
    tags.find((tag) => tag.id === initial.id) ??
    tags.find((tag) => tag.name.normalize().toLowerCase() === initial.name.toLowerCase());
  let changed = added.size > 0;
  const result = tags.flatMap((tag) => {
    const assign = tag === target && added.size > 0;
    if (!assign && tag.componentIds.every((id) => !previous.has(id) || current.has(id)))
      return [tag];
    changed = true;
    const members = new Set<string>();
    for (const id of tag.componentIds) {
      const owner = previous.get(id);
      const next = current.has(id) || !owner ? id : surviving.get(owner.id);
      if (next) members.add(next);
    }
    if (assign) for (const id of added) members.add(id);
    return members.size ? [{ ...tag, componentIds: [...members] }] : [];
  });
  if (added.size && !target) result.push({ ...initial, componentIds: [...added] });
  return changed ? result : tags;
}

export function taggedSymbolColors(
  { owners }: ReturnType<typeof componentTagGroups>,
  tag: ComponentTag,
) {
  const colors = new Map<string, string>();
  const members = new Set(tag.componentIds);
  for (const [id, owner] of owners) {
    if (members.has(owner.id)) colors.set(id, tag.color);
  }
  return colors;
}
