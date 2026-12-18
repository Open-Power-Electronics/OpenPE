import {
  profileAxes,
  profileCornerEdges,
  type MachiningProfile,
} from './model-cad-machining-sketch';
import { parseNumericInput } from './numeric-input';

// The solid inspector and the sketch use the same local axes, dimensions
// and validation, including composite slots and countersinks.
export function fieldsFor(p: MachiningProfile) {
  return {
    u: String(p.u),
    v: String(p.v),
    width: String(p.width),
    height: String(p.height),
    offset: String(p.offset),
    depth: String(p.depth),
    taper: p.topDiameter === undefined ? '' : String(p.topDiameter),
    edge: p.edgeTreatment?.kind ?? 'none',
    distance: String(p.edgeTreatment?.distanceMm ?? 1),
    base: String(p.cone?.base ?? 8),
    top: String(p.cone?.top ?? 2),
    coneDepth: String(p.cone?.depth ?? 3),
    coneOffset: String(p.cone?.offset ?? p.offset),
  };
}
export type Fields = ReturnType<typeof fieldsFor>;
export type NumericField = Exclude<keyof Fields, 'edge'>;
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
    base: 'Base Ø',
    top: 'End Ø',
    coneDepth: 'Taper depth',
    coneOffset: 'Taper Z',
    taper: 'Top Ø',
    distance: edge === 'fillet' ? 'Radius' : 'Distance',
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
    if (fields.edge === 'fillet' || fields.edge === 'chamfer')
      profile.edgeTreatment = {
        kind: fields.edge,
        distanceMm: read('distance'),
        edges: source.edgeTreatment?.edges ??
          (kind === 'circle' ? ['profile:top:0'] : profileCornerEdges(plane)),
      };
    else delete profile.edgeTreatment;
  }
  return profile;
}
