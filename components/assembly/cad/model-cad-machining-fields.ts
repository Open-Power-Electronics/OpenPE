import {
  canRotateCut,
  patternCopies,
  profileAxes,
  profileCornerEdges,
  type MachiningProfile,
} from './model-cad-machining-sketch';
import type { CutPattern } from '@/lib/assembly/cad/cut-layout';
import { parseNumericInput } from '../../numeric-input';

function wallCorners({ kind, plane, edgeTreatment }: MachiningProfile) {
  if (kind !== 'rectangle' || plane === 'XY') return;
  if (!edgeTreatment) return 'lower';
  const { edges } = edgeTreatment;
  for (const all of [false, true]) {
    const ids = profileCornerEdges(plane, all);
    if (ids.length === edges.length && ids.every((id) => edges.includes(id)))
      return all ? 'all' : 'lower';
  }
}

export function cornerChoices(profile: MachiningProfile) {
  const wall = wallCorners(profile);
  const suffix = wall ? ' lower pair' : profile.edgeTreatment ? '' : ' all corners';
  const options = [
    { value: 'none', label: 'Sharp corners' },
    { value: 'fillet', label: 'Fillet' + suffix },
    { value: 'chamfer', label: 'Chamfer' + suffix },
  ];
  if (wall)
    options.push(
      { value: 'fillet-all', label: 'Fillet all corners' },
      { value: 'chamfer-all', label: 'Chamfer all corners' },
    );
  return options;
}

// The solid inspector and the sketch use the same local axes, dimensions
// and validation, including composite slots and countersinks.
export function fieldsFor(p: MachiningProfile) {
  const finish = p.edgeTreatment?.kind ?? 'none';
  return {
    u: String(p.u),
    v: String(p.v),
    width: String(p.width),
    height: String(p.height),
    offset: String(p.offset),
    depth: String(p.depth),
    angle: String(p.angle ?? 0),
    pattern: 'none' as 'none' | CutPattern['kind'],
    count: '2',
    stepU: '0',
    stepV: String(p.height + 2),
    pivotU: '0',
    pivotV: '0',
    taper: p.topDiameter === undefined ? '' : String(p.topDiameter),
    edge: wallCorners(p) === 'all' ? finish + '-all' : finish,
    distance: String(p.edgeTreatment?.distanceMm ?? 1),
    base: String(p.cone?.base ?? 8),
    top: String(p.cone?.top ?? 2),
    coneDepth: String(p.cone?.depth ?? 3),
    coneOffset: String(p.cone?.offset ?? p.offset),
  };
}
export type Fields = ReturnType<typeof fieldsFor>;
export type NumericField = Exclude<keyof Fields, 'edge' | 'pattern'>;
export function featureUnit(key: NumericField) {
  return key === 'angle' ? '°' : key === 'count' ? undefined : 'mm';
}
export function fieldNames(
  { kind, plane }: MachiningProfile,
  edge: Fields['edge'],
): Record<NumericField, string> {
  const [u, v, n] = profileAxes[plane].map((axis) => axis.toUpperCase());
  return {
    u: 'Center ' + u,
    v: (kind === 'notch' ? 'Root ' : 'Center ') + v,
    width:
      kind === 'slot'
        ? 'Length'
        : kind === 'circle' || kind === 'countersink'
          ? 'Diameter'
          : 'Width',
    height:
      kind === 'hexagon'
        ? 'Across flats'
        : kind === 'slot'
          ? 'Width'
          : kind === 'notch'
            ? 'Opening'
            : 'Height',
    offset: 'Center ' + n,
    depth: 'Depth',
    angle: 'Angle',
    count: 'Instances',
    stepU: 'Step ' + u,
    stepV: 'Step ' + v,
    pivotU: 'Pivot ' + u,
    pivotV: 'Pivot ' + v,
    base: 'Base Ø',
    top: 'End Ø',
    coneDepth: 'Taper depth',
    coneOffset: 'Taper Z',
    taper: 'Top Ø',
    distance: edge === 'fillet' || edge === 'fillet-all' ? 'Radius' : 'Distance',
  };
}
export function profileFor(source: MachiningProfile, fields: Fields): MachiningProfile {
  const { kind, plane } = source;
  const labels = fieldNames(source, fields.edge);
  const read = (key: NumericField) => parseNumericInput(fields[key], labels[key]);
  const u = read('u'),
    v = read('v');
  const width = kind === 'hexagon' ? (2 * read('height')) / Math.sqrt(3) : read('width');
  const height = kind === 'circle' || kind === 'countersink' ? width : read('height');
  const offset = read('offset'),
    depth = read('depth');
  const profile: MachiningProfile = { ...source, u, v, offset, width, height, depth };
  if (canRotateCut(source)) {
    const angle = read('angle');
    if (angle) profile.angle = angle;
    else delete profile.angle;
  }
  if (kind === 'countersink')
    profile.cone = {
      base: read('base'),
      top: read('top'),
      depth: read('coneDepth'),
      offset: read('coneOffset'),
    };
  if (kind === 'circle') {
    if (fields.taper.trim()) profile.topDiameter = read('taper');
    else delete profile.topDiameter;
  }
  if (kind === 'rectangle' || kind === 'circle') {
    const finish = fields.edge.replace(/-all$/, '');
    const all = finish !== fields.edge;
    if (finish === 'fillet' || finish === 'chamfer') {
      const wall = wallCorners(source);
      const keep = !wall || (wall === 'all') === all;
      profile.edgeTreatment = {
        kind: finish,
        distanceMm: read('distance'),
        edges:
          keep && source.edgeTreatment
            ? source.edgeTreatment.edges
            : kind === 'circle'
              ? ['profile:top:0']
              : profileCornerEdges(plane, all),
      };
    } else delete profile.edgeTreatment;
  }
  return profile;
}

export function copiesFor(profile: MachiningProfile, fields: Fields) {
  const kind = fields.pattern;
  if (kind === 'none') return [];
  const labels = fieldNames(profile, fields.edge);
  const read = (key: NumericField) => parseNumericInput(fields[key], labels[key]);
  const count = read('count');
  return patternCopies(
    profile,
    kind === 'linear'
      ? { kind, count, stepX: read('stepU'), stepY: read('stepV') }
      : { kind, count, centerX: read('pivotU'), centerY: read('pivotV') },
  );
}
