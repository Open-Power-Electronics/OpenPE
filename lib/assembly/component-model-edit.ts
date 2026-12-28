import {
  componentStepBodyLimit,
  validateComponentStepBodies,
  type ComponentStepBody,
} from './component-step';
import type { Footprint } from '../pcb/board';
import { footprintPoint } from '../pcb/layout';
import type { ModelCadShape } from './cad/geometry';

export type SolidOperation =
  | { kind: 'seat' | 'mirrorX' | 'mirrorY' }
  | { kind: 'alignPad'; padId: string }
  | { kind: 'array'; copies: number; spacing: ComponentStepBody['position'] };

const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function canSeatComponentBody(body: ComponentStepBody) {
  // A Boolean's envelope can include air. A bevel may remove the lowest vertex.
  return body.kind !== 'boolean' && !body.edgeTreatment;
}

/** Negated lowest Z after the kernel's Rx * Ry * Rz rotation. */
function seatingHeight(body: ComponentStepBody) {
  if (!canSeatComponentBody(body))
    throw new Error('Set Center Z directly for a Boolean or edge-treated solid.');
  const x = radians(body.rotationX ?? 0),
    y = radians(body.rotationY ?? 0),
    z = radians(body.rotation);
  const a = Math.sin(x),
    b = Math.cos(x) * Math.sin(y),
    c = Math.cos(x) * Math.cos(y);
  const u = a * Math.sin(z) - b * Math.cos(z);
  const v = a * Math.cos(z) + b * Math.sin(z);
  const axial = (body.size.z * c) / 2;
  const round = (n: number) => Number(n.toFixed(12));
  if (body.kind === 'cylinder' || body.profile?.kind === 'circle') {
    const radial = Math.hypot(a, b) / 2;
    return round(
      Math.max(axial + body.size.x * radial, -axial + (body.topDiameterMm ?? body.size.x) * radial),
    );
  }
  const transverse =
    body.profile?.kind === 'polygon'
      ? Math.max(...body.profile.points.map((p) => -p.x * u - p.y * v))
      : (body.size.x * Math.abs(u) + body.size.y * Math.abs(v)) / 2;
  return round(Math.abs(axial) + transverse);
}

/** Reflect each local frame as well as the world frame. This keeps poses
 * right-handed and preserves the exact Boolean and polygon construction. */
function reflectShape(shape: ModelCadShape, axis: 'x' | 'y') {
  if (shape.profile?.kind === 'polygon') {
    for (const point of shape.profile.points) point[axis] = -point[axis] || 0;
  } else if (shape.edgeTreatment && (shape.kind === 'box' || shape.profile?.kind === 'rectangle')) {
    // Implicit rectangle vertices always start at (-w/2,-h/2). Reflection
    // reverses the traversal of each horizontal edge but keeps its cap.
    const first = axis === 'x' ? 1 : 3;
    shape.edgeTreatment.edges = shape.edgeTreatment.edges.map((id) => {
      const last = id.lastIndexOf(':') + 1;
      const mapped = first - Number(id.slice(last)) - Number(id.startsWith('profile:'));
      return id.slice(0, last) + ((mapped + 4) % 4);
    });
  }
  for (const operand of shape.boolean?.operands ?? []) {
    operand.position[axis] = -operand.position[axis] || 0;
    const other = axis === 'x' ? 'y' : 'x';
    operand.rotation[other] = -operand.rotation[other] || 0;
    operand.rotation.z = -operand.rotation.z || 0;
    reflectShape(operand.shape, axis);
  }
}

/** One complete local draft operation. No generated resource or document edit. */
export function transformComponentModel(
  footprint: Footprint | undefined,
  input: ComponentStepBody[],
  selected: number,
  operation: SolidOperation,
) {
  const bodies = validateComponentStepBodies(input);
  const body = bodies[selected];
  if (!Number.isInteger(selected) || !body) throw new Error('Select a solid in this drawing.');
  switch (operation.kind) {
    case 'seat':
      body.position.z = seatingHeight(body);
      break;
    case 'alignPad': {
      const pad = footprint?.pads.find((p) => p.id === operation.padId);
      if (!footprint || !pad) throw new Error('Choose a pad on this footprint.');
      const at = pad.drill && pad.drillOffset ? footprintPoint(pad, pad.drillOffset) : pad;
      body.position.x = at.x;
      body.position.y = (footprint.side === 'front' ? -at.y : at.y) || 0;
      break;
    }
    case 'mirrorX':
    case 'mirrorY': {
      const x = operation.kind === 'mirrorX';
      const axis = x ? 'x' : 'y';
      reflectShape(body, axis);
      body.position[axis] = -body.position[axis] || 0;
      if (x && body.rotationY) body.rotationY = -body.rotationY;
      if (!x && body.rotationX) body.rotationX = -body.rotationX;
      body.rotation = -body.rotation || 0;
      break;
    }
    case 'array': {
      const { copies, spacing } = operation;
      if (
        !Number.isInteger(copies) ||
        copies < 1 ||
        copies + bodies.length > componentStepBodyLimit
      )
        throw new Error(`Choose 1 to ${componentStepBodyLimit - bodies.length} copies.`);
      const axes = ['x', 'y', 'z'] as const;
      if (
        !axes.every((k) => Number.isFinite(spacing[k]) && Math.abs(spacing[k]) <= 2000) ||
        !axes.some((k) => spacing[k] !== 0)
      )
        throw new Error('Enter a nonzero spacing within ±2,000 mm.');
      let previous = body;
      for (let i = 1; i <= copies; i++) {
        const copy = structuredClone(body);
        for (const k of axes)
          if (spacing[k] !== 0)
            copy.position[k] = Number((body.position[k] + spacing[k] * i).toFixed(12));
        if (axes.every((k) => copy.position[k] === previous.position[k]))
          throw new Error('Choose a larger spacing for distinct copies.');
        bodies.push(copy);
        previous = copy;
      }
      selected = bodies.length - 1;
      break;
    }
    default:
      throw new Error('Unsupported solid operation.');
  }
  return { bodies: validateComponentStepBodies(bodies), selected };
}
