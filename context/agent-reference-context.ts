import { maxAgentReferences, validReference, type DesignReference } from '../lib/agent/references';
import { displayPartReference } from '../lib/library/catalog';
import type { SheetPage } from '../lib/schematic/hierarchy';
import { schematicNetIndex } from '../lib/schematic/net-highlight';

export type ReferenceContext = DesignReference & {
  sheetName: string;
} & ({ value: string } | { componentCount: number } | { wireCount: number });

type Target = {
  reference: ReferenceContext;
  objectIds: string[];
  memberIds?: string[];
};

/** The net index's numeric keys change with drawing order. Bind each sheet occurrence
 * to its name and an actual member, never to a transient connectivity index. */
export function designTargets(pages: readonly SheetPage[], includeNets = true) {
  const targets: Target[] = [];
  let index;
  let netError: string | undefined;
  if (includeNets) {
    try {
      index = schematicNetIndex(pages);
    } catch (error) {
      netError = 'Net references unavailable. ' + (error as Error).message;
    }
  }
  const owners = new Map<string, SheetPage>();
  for (const page of pages) {
    const { circuit, name } = page;
    const sheetId = circuit.id;
    const sheetName = name.slice(0, 256);
    for (const part of circuit.parts) {
      targets.push({
        reference: {
          kind: 'component',
          sheetId,
          sheetName,
          id: part.id,
          label: displayPartReference(part, circuit.libraries[part.libId]),
          value: part.value.slice(0, 256),
        },
        objectIds: [part.id],
      });
    }
    targets.push({
      reference: {
        kind: 'sheet',
        sheetId,
        sheetName,
        id: sheetId,
        label: name,
        componentCount: circuit.parts.length,
      },
      objectIds: [],
    });
    if (index)
      for (const item of [
        ...circuit.labels,
        ...circuit.wires,
        ...circuit.junctions,
        ...circuit.parts,
      ])
        owners.set(item.id, page);
  }
  if (index) {
    for (const net of index.nets) {
      const { markers, wires, symbols } = index.whole(net.id);
      const members = new Map<SheetPage, string[]>();
      for (const id of [...markers, ...wires, ...symbols]) {
        const page = owners.get(id)!;
        const ids = members.get(page) ?? [];
        ids.push(id);
        members.set(page, ids);
      }
      for (const [{ circuit, name }, ids] of members) {
        const geometry = ids.filter((id) => !symbols.has(id));
        targets.push({
          reference: {
            kind: 'net',
            id: ids[0],
            label: net.name,
            sheetId: circuit.id,
            sheetName: name.slice(0, 256),
            wireCount: ids.filter((id) => wires.has(id)).length,
          },
          objectIds: geometry.length ? geometry : ids,
          memberIds: ids,
        });
      }
    }
  }
  return { targets: targets.filter((target) => validReference(target.reference)), netError };
}

export function matchesDesignReference(
  ref: DesignReference,
  current: DesignReference,
  memberIds?: readonly string[],
) {
  return (
    ref.kind === current.kind &&
    ref.sheetId === current.sheetId &&
    ref.label === current.label &&
    (memberIds ? memberIds.includes(ref.id) : ref.id === current.id)
  );
}

export function resolveDesignTargets(
  pages: readonly SheetPage[],
  refs: readonly DesignReference[],
) {
  if (!Array.isArray(refs) || refs.length > maxAgentReferences || !refs.every(validReference))
    throw new Error('Invalid design references in the message.');
  const { targets, netError } = designTargets(
    pages,
    refs.some((ref) => ref.kind === 'net'),
  );
  if (netError) throw new Error(netError);
  return refs.map((ref) => {
    const matches = targets.filter(({ reference, memberIds }) =>
      matchesDesignReference(ref, reference, memberIds),
    );
    if (matches.length !== 1)
      throw new Error(
        `@${ref.label} is no longer available on this sheet. Remove or reselect the reference.`,
      );
    const [target] = matches;
    // Refresh the description and selection without replacing the chosen member.
    return { ...target, reference: { ...target.reference, id: ref.id } };
  });
}

/** Admit only the exact bounded projection from the validated submission. */
export function validateReferenceContext(pages: readonly SheetPage[], refs: ReferenceContext[]) {
  const targets = resolveDesignTargets(pages, refs);
  for (const [i, { reference }] of targets.entries()) {
    const item = refs[i];
    if (
      Object.keys(item).length !== Object.keys(reference).length ||
      Object.entries(reference).some(
        ([key, value]) => item[key as keyof ReferenceContext] !== value,
      )
    )
      throw new Error('Invalid design reference context.');
  }
}
