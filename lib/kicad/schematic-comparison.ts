import { fmt, type Circuit } from '../circuit';
import { isOwnedCircuit, isOwnedProject, isOwnedProjectNode } from '../project/immutable';
import type { Project } from '../project/model';
import { toProjectDocument, type ProjectDocument } from '../project/document';
import { MAX_PROJECT_BYTES } from '../project/size-limits';
import type { SExpr } from './sexpr';

const ownedNativeSchematicFingerprints = new WeakMap<Circuit, string>();
type NativeComponent = NonNullable<ProjectDocument['schematic']['components']>[number];
const ownedNormalizedComponents = new WeakMap<NativeComponent, NativeComponent>();

function nativeFieldLayout(layout: SExpr[]): SExpr[] {
  const effects = layout.filter((node) => node[0] === 'effects');
  if (effects.length !== 1) return layout;
  const outer = layout.filter((node) => node[0] === 'hide');
  const inner = effects[0].filter(
    (node) => node === 'hide' || (Array.isArray(node) && node[0] === 'hide'),
  );
  if (outer.length + inner.length !== 1) return layout;
  const hidden = outer.length ? outer[0] : inner[0];
  if (hidden !== 'hide' && (!Array.isArray(hidden) || hidden.length !== 2 || hidden[1] !== 'yes'))
    return layout;
  return [
    ...layout
      .filter((node) => node !== outer[0])
      .map((node) => (node === effects[0] ? node.filter((item) => item !== inner[0]) : node)),
    ['hide', 'yes'],
  ];
}

/** Normalize only the field layout of this exact canonical component. */
function nativeComponent(component: NativeComponent) {
  if (!component.fieldLayout) return component;
  const cached = ownedNormalizedComponents.get(component);
  if (cached) return cached;
  const defaultLayout = JSON.stringify([
    ['at', String(component.position.x), String(component.position.y), '0'],
    ['effects', ['font', ['size', '1.27', '1.27']]],
    ['hide', 'yes'],
  ]);
  const fieldLayout = { ...component.fieldLayout };
  for (const [name, layout] of Object.entries(component.fieldLayout)) {
    const normalized = nativeFieldLayout(layout);
    if (JSON.stringify(normalized) === defaultLayout) delete fieldLayout[name];
    else fieldLayout[name] = normalized;
  }
  const result: NativeComponent = { ...component, fieldLayout };
  if (!Object.keys(fieldLayout).length) delete result.fieldLayout;
  if (isOwnedProjectNode(component)) ownedNormalizedComponents.set(component, result);
  return result;
}

// Global labels carry native properties such as Intersheetrefs. The writer
// moves their single hide marker just as it does for component fields.
function nativeNetwork(net: NonNullable<ProjectDocument['schematic']['nets']>[number]) {
  const drawing = net.schematic;
  if (!drawing?.labels) return net;
  const labels = drawing.labels.map((label) => {
    if (!label.kicad) return label;
    const kicad = label.kicad.map((item) => {
      if (item[0] !== 'property') return item;
      const layout = item.slice(3);
      if (!layout.every(Array.isArray)) return item;
      const normalized = nativeFieldLayout(layout);
      return normalized === layout ? item : [...item.slice(0, 3), ...normalized];
    });
    return { ...label, kicad };
  });
  return { ...net, schematic: { ...drawing, labels } };
}

// The writer emits parts in order, rounding only their x and y coordinates.
// A subprecision move can leave every native field unchanged.
function differsInTitleOrPlacement(before: Circuit, after: Circuit): boolean {
  if (before.title !== after.title || before.parts.length !== after.parts.length) return true;
  for (let i = 0; i < before.parts.length; i++) {
    const a = before.parts[i];
    const b = after.parts[i];
    if (
      (a.x !== b.x && fmt(a.x) !== fmt(b.x)) ||
      (a.y !== b.y && fmt(a.y) !== fmt(b.y)) ||
      a.rotation !== b.rotation
    )
      return true;
  }
  return false;
}

/** Normalize hidden fields without changing the saved or working sheet.
 * When comparing against an original, a definite mismatch needs no encoding. */
export function nativeSchematicFingerprint(project: Project, circuit: Circuit): string;
export function nativeSchematicFingerprint(
  project: Project,
  circuit: Circuit,
  original: Circuit,
): string | undefined;
export function nativeSchematicFingerprint(project: Project, circuit: Circuit, original?: Circuit) {
  const owned = isOwnedProject(project) && isOwnedCircuit(circuit);
  const cached = owned ? ownedNativeSchematicFingerprints.get(circuit) : undefined;
  if (cached !== undefined) return cached;
  const { schematic, libraries } = toProjectDocument(
    { ...project, schematic: circuit, pcb: null },
    true,
  );
  // Projection rejects duplicate fields and simulation flags. Even a moved
  // component must pass those checks before we can rule out equality.
  if (original && owned && differsInTitleOrPlacement(original, circuit)) return undefined;
  const fingerprint = JSON.stringify([
    {
      ...schematic,
      components: schematic.components?.map(nativeComponent),
      nets: schematic.nets?.map(nativeNetwork),
    },
    libraries,
  ]);
  if (owned && fingerprint.length <= MAX_PROJECT_BYTES)
    ownedNativeSchematicFingerprints.set(circuit, fingerprint);
  return fingerprint;
}
