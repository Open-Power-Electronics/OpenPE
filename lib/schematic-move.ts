import { snap, type Circuit, type Point } from './circuit';
import {
  moveSelection,
  rerouteSelectionConnections,
  selectedField,
  transformSelection,
} from './schematic-edit';
import { SchematicConnectionConflict } from './schematic-connectivity';
import { samePoint } from './wiring';

export type SchematicMoveOperation = 'rotate' | 'rotateReverse' | 'mirrorX' | 'mirrorY';

/**
 * Build the complete floating pose from the original document. The returned
 * document is also the commit payload, including IDs allocated by connected drag.
 * The source is an immutable transaction snapshot for the gesture's lifetime.
 */
export function previewSchematicMove(
  source: Circuit,
  ids: readonly string[],
  anchor: Point,
  target: Point,
  operations: readonly SchematicMoveOperation[] = [],
  connected = false,
): Circuit {
  if (![anchor.x, anchor.y, target.x, target.y].every(Number.isFinite))
    throw new Error('The movement position must contain finite coordinates.');
  const owners = new Set(ids),
    selection = [...owners].filter((id) => {
      const field = selectedField(id);
      return !field || !owners.has(field.id);
    });
  let posed = source;
  for (const operation of operations)
    posed = transformSelection(posed, selection, operation, anchor, true);
  posed = moveSelection(
    posed,
    selection,
    { x: target.x - anchor.x, y: target.y - anchor.y },
    false,
    true,
  );
  return connected ? rerouteSelectionConnections(source, posed, selection, true) : posed;
}

/** Prepare a displayable pose for a connected sheet gesture from its original drawing. */
export function previewSchematicSheetDrag(
  source: Circuit,
  ids: readonly string[],
  anchor: Point,
  requested: Point,
  operations: readonly SchematicMoveOperation[],
  guide = anchor,
): { position: Point; preview: Circuit; blocked: boolean } {
  const previewAt = (position: Point) =>
    previewSchematicMove(source, ids, anchor, position, operations, true);
  try {
    return { position: requested, preview: previewAt(requested), blocked: false };
  } catch (error) {
    if (!(error instanceof SchematicConnectionConflict)) throw error;

    const checked = new Map<string, Circuit | null>([[`${requested.x},${requested.y}`, null]]);
    const probe = (position: Point) => {
      const key = `${position.x},${position.y}`;
      if (!checked.has(key)) {
        try {
          checked.set(key, previewAt(position));
        } catch (failure) {
          if (!(failure instanceof SchematicConnectionConflict)) throw failure;
          checked.set(key, null);
        }
      }
      const preview = checked.get(key);
      return preview ? { position, preview } : null;
    };
    const start = probe(guide) ?? probe(anchor);
    if (!start) throw error;
    let best = start;
    const from = start.position;
    const span = Math.max(Math.abs(requested.x - from.x), Math.abs(requested.y - from.y));
    const steps = Math.ceil(span / 1.27 - 1e-8);
    const interpolate = (a: number, b: number, fraction: number) =>
      Math.min(Math.max(a, b), Math.max(Math.min(a, b), snap(a + (b - a) * fraction)));
    const atStep = (step: number) => probe({
      x: interpolate(from.x, requested.x, step / steps),
      y: interpolate(from.y, requested.y, step / steps),
    });
    let upper = steps;
    let lower = 0;
    // Test the nearest grid steps first, including across narrow isolated conflicts.
    for (let attempt = 0; upper > 1 && attempt < 3; attempt++) {
      const candidate = atStep(--upper);
      if (candidate) {
        best = candidate;
        lower = upper;
        break;
      }
    }
    for (let attempt = 0; upper - lower > 1 && attempt < 8; attempt++) {
      const step = Math.floor((lower + upper) / 2);
      const candidate = atStep(step);
      if (candidate) {
        best = candidate;
        lower = step;
      } else upper = step;
    }
    // Keep an available axis moving along the obstruction on diagonal requests.
    const distance = ({ x, y }: Point) => Math.hypot(requested.x - x, requested.y - y);
    for (const position of [
      { x: requested.x, y: best.position.y },
      { x: best.position.x, y: requested.y },
    ]) {
      if (samePoint(position, best.position) || distance(position) >= distance(best.position)) continue;
      best = probe(position) ?? best;
    }
    return { ...best, blocked: true };
  }
}
