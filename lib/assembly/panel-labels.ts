import type {
  ModelCadObject,
  ModelCadOperand,
  ModelCadShape,
  modelCadOperandBounds,
} from './cad/geometry';
import { pcbStrokeText } from '../pcb/stroke-text';

export type PanelLabel = {
  text: string;
  x: number;
  y: number;
  heightMm: number;
  rotation: 0 | 90 | 180 | 270;
};

// A difference keeps the stock frame. A union or intersection can move it.
export function supportsPanelLabels(shape: ModelCadShape): boolean {
  while (shape.boolean?.operation === 'difference') {
    const target = shape.boolean.operands[0];
    if (
      Object.values(target.rotation).some(Boolean) ||
      Object.values(target.position).some((n) => Math.abs(n) > 1e-6)
    )
      return false;
    shape = target.shape;
  }
  return shape.kind === 'box' || shape.profile?.kind === 'rectangle';
}

/** The drawing and admission check share the exact stroke bounds and margins. */
export function panelLegend(label: PanelLabel) {
  const h = label.heightMm;
  const lines = pcbStrokeText(
    {
      value: label.text,
      size: { x: h * 0.88, y: h },
      thickness: h * 0.16,
      rotation: label.rotation,
    },
    { x: 0, y: 0 },
  );
  if ('unsupported' in lines) throw new Error('Unsupported panel label ' + lines.unsupported + '.');
  if (!lines.paths.length) throw new Error('Enter a terminal name.');
  const points = lines.paths.flat();
  function axis(key: 'x' | 'y', padding: number) {
    const values = points.map((p) => p[key]);
    const min = Math.min(...values),
      max = Math.max(...values);
    return { center: (min + max) / 2, span: max - min + padding * h };
  }
  const vertical = label.rotation === 90 || label.rotation === 270;
  const x = axis('x', vertical ? 1 : 1.5);
  const y = axis('y', vertical ? 1.5 : 1);
  return {
    x: label.x,
    y: label.y,
    width: x.span,
    height: y.span,
    stroke: lines.width,
    paths: lines.paths.map((path) =>
      path.map((p) => ({
        x: p.x - x.center + label.x,
        y: p.y - y.center + label.y,
      })),
    ),
  };
}

// Use conservative tool envelopes at the printing plane. Walk the union
// groups created by the machining editor so a row of vents does not exclude
// the solid material between slots. Tilted cutters keep their full envelope.
function printObstacles(body: ModelCadObject, boundsOf: typeof modelCadOperandBounds) {
  const top = body.size.z / 2;
  const obstacles: { x: number; y: number; width: number; height: number }[] = [];
  function tool(operand: ModelCadOperand, offset = { x: 0, y: 0, z: 0 }) {
    const { position, rotation, shape } = operand;
    const at = { x: position.x + offset.x, y: position.y + offset.y, z: position.z + offset.z };
    if (shape.boolean?.operation === 'union' && !Object.values(rotation).some(Boolean)) {
      for (const child of shape.boolean.operands) tool(child, at);
      return;
    }
    const { min, max } = boundsOf({ ...operand, position: at });
    if (max.z >= top - 1e-6 && min.z <= top + 1e-6)
      obstacles.push({
        x: (min.x + max.x) / 2,
        y: (min.y + max.y) / 2,
        width: max.x - min.x,
        height: max.y - min.y,
      });
  }
  let stock: ModelCadShape = body;
  for (;;) {
    for (const { edges, distanceMm: d } of stock.finishes ?? [])
      for (const { min, max } of edges)
        if (max.z + d >= top)
          obstacles.push({
            x: (min.x + max.x) / 2,
            y: (min.y + max.y) / 2,
            width: max.x - min.x + 2 * d,
            height: max.y - min.y + 2 * d,
          });
    if (!stock.boolean) break;
    tool(stock.boolean.operands[1]);
    stock = stock.boolean.operands[0].shape;
  }
  if (stock.edgeTreatment) {
    const { edges, distanceMm: d } = stock.edgeTreatment;
    const w = body.size.x,
      h = body.size.y;
    for (const [i, [sx, sy]] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].entries()) {
      if (edges.includes('side:' + i))
        obstacles.push({ x: (sx * (w - d)) / 2, y: (sy * (h - d)) / 2, width: d, height: d });
      if (edges.includes('profile:top:' + i))
        obstacles.push(
          i % 2
            ? { x: (sx * (w - d)) / 2, y: 0, width: d, height: h }
            : { x: 0, y: (sy * (h - d)) / 2, width: w, height: d },
        );
    }
  }
  return obstacles;
}

export function validatePanelLabels(body: ModelCadObject, boundsOf: typeof modelCadOperandBounds) {
  if (!supportsPanelLabels(body))
    throw new Error('Panel labels require rectangular stock with a fixed local top face.');
  const bounds = body.labels!.map(panelLegend);
  const obstacles = printObstacles(body, boundsOf);
  for (const [i, label] of bounds.entries()) {
    if (
      Math.abs(label.x) + label.width / 2 > body.size.x / 2 ||
      Math.abs(label.y) + label.height / 2 > body.size.y / 2
    )
      throw new Error('Move label ' + (i + 1) + ' inside the panel or reduce its height.');
    const overlaps = (other: (typeof obstacles)[number]) =>
      Math.abs(label.x - other.x) < (label.width + other.width) / 2 &&
      Math.abs(label.y - other.y) < (label.height + other.height) / 2;
    const other = bounds.findIndex((rect, index) => index < i && overlaps(rect));
    if (other >= 0)
      throw new Error(
        `Panel labels ${other + 1} and ${i + 1} overlap. Move one or reduce its height.`,
      );
    if (obstacles.some(overlaps))
      throw new Error('Move label ' + (i + 1) + ' away from the cut or finished edge.');
  }
}
