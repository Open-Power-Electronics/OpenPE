import {
  componentStepBodyLimit,
  validateComponentStepBodies,
  type ComponentStepBody,
} from './component-step';
import type { Footprint } from './pcb';
import { footprintPoint } from './pcb-layout';

export type SolidOperation =
  | { kind: 'seat' | 'mirrorX' | 'mirrorY' }
  | { kind: 'alignPad'; padId: string }
  | { kind: 'array'; copies: number; spacing: ComponentStepBody['position'] };

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Support distance along Z after the kernel's Rx * Ry * Rz rotation.
 * A concentric through hole does not remove the outer support circle. */
function halfHeight(body: ComponentStepBody) {
  const x = radians(body.rotationX ?? 0),
    y = radians(body.rotationY ?? 0),
    z = radians(body.rotation);
  const a = Math.sin(x),
    b = Math.cos(x) * Math.sin(y),
    c = Math.cos(x) * Math.cos(y);
  const axial = body.size.z * Math.abs(c);
  const transverse =
    body.kind === 'cylinder'
      ? body.size.x * Math.hypot(a, b)
      : body.size.x * Math.abs(a * Math.sin(z) - b * Math.cos(z)) +
        body.size.y * Math.abs(a * Math.cos(z) + b * Math.sin(z));
  return Number(((axial + transverse) / 2).toFixed(12));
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
      body.position.z = halfHeight(body);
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
      // Reflect both frames to keep a right-handed pose for these symmetric solids.
      const x = operation.kind === 'mirrorX';
      const axis = x ? 'x' : 'y';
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
