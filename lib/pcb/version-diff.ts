import type { Project } from '../project/model';
import { projectSchematicSymbols } from '../kicad/project';
import type { PCB } from './board';

export type LayoutChange = 'added' | 'removed' | 'changed';
type Item = { id: string; netId?: string | null };
type Nets = Map<string, string>;

// Native nets are named. Private net identities can differ after a fresh parse,
// including inside pads and local zones. Compare the actual assignments.
function sameRecord(a: unknown, b: unknown, left: Nets, right: Nets): boolean {
  if (a === b && (left === right || !a || typeof a !== 'object')) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, i) => sameRecord(value, b[i], left, right));
  }
  const old = a as Record<string, unknown>,
    next = b as Record<string, unknown>;
  for (const key of Object.keys(old)) {
    const x = old[key],
      y = next[key];
    if (key === 'netId' && typeof x === 'string' && typeof y === 'string') {
      if ((left.get(x) ?? x) !== (right.get(y) ?? y)) return false;
    } else if (!sameRecord(x, y, left, right)) return false;
  }
  return Object.keys(next).every((key) => next[key] === undefined || Object.hasOwn(old, key));
}

function netNames(board: PCB | null) {
  return new Map(board?.nets.map((item) => [item.id, item.name]));
}

function captions(project: Project) {
  const parts = new Map(projectSchematicSymbols(project).parts.map((part) => [part.id, part]));
  return new Map(
    project.pcb?.footprints.map((item) => {
      const part = parts.get(item.symbolId ?? '');
      return [item.id, { ref: part?.ref ?? item.reference, value: part?.value ?? item.value }];
    }),
  );
}

export function compareLayoutVersions(before: Project, after: Project) {
  const a = before.pcb,
    b = after.pcb;
  const changes = new Map<string, LayoutChange>();
  const references = new Set<string>(),
    nets = new Set<string>();
  const left = netNames(a);
  const right = a?.nets === b?.nets ? left : netNames(b);
  const oldLabels = captions(before),
    newLabels = captions(after);
  function compare(old: Item[] = [], next: Item[] = [], packages = false) {
    const items = new Map(old.map((item) => [item.id, item]));
    function note(item: Item, names: Nets) {
      const net = item.netId && names.get(item.netId);
      if (net) nets.add(net);
      if (packages) {
        const ref = newLabels.get(item.id)?.ref ?? oldLabels.get(item.id)?.ref;
        if (ref) references.add(ref);
      }
    }
    for (const item of next) {
      const previous = items.get(item.id);
      if (previous) {
        items.delete(item.id);
        if (
          sameRecord(previous, item, left, right) &&
          (!packages || sameRecord(oldLabels.get(item.id), newLabels.get(item.id), left, right))
        )
          continue;
        note(previous, left);
      }
      changes.set(item.id, previous ? 'changed' : 'added');
      note(item, right);
    }
    for (const item of items.values()) {
      changes.set(item.id, 'removed');
      note(item, left);
    }
  }
  compare(a?.footprints, b?.footprints, true);
  compare(a?.tracks, b?.tracks);
  compare(a?.arcTracks, b?.arcTracks);
  compare(a?.vias, b?.vias);
  compare(a?.zones, b?.zones);
  compare(a?.graphics, b?.graphics);
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const change of changes.values()) counts[change]++;
  return { changes, counts, references: [...references], nets: [...nets] };
}
