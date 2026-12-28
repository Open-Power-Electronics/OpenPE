import type { Point, Wire } from '../circuit';
import { bindKernel } from './bindings';

const signatures = {
  schematic_input: ['words'],
  schematic_contacts: ['wires', 'unique', 'remaining'],
  schematic_output: [],
} as const;

type ContactSink = {
  coincident(index: number, previous: number): void;
  spend(count: number): void;
  contact(index: number, wire: number): void;
};

const invalid = () => new Error('Invalid schematic contact calculation.');

export function createSchematicKernel(exports: WebAssembly.Exports) {
  const wasm = bindKernel(exports, signatures);

  function contacts(
    wires: readonly Wire[],
    points: readonly Point[],
    first: number,
    unique: boolean,
    remaining: number,
    sink: ContactSink,
  ) {
    const count = points.length - first;
    // Only the current sheet is eligible. The compiler puts both endpoints
    // of every wire in its anchor list, followed by pins and annotations.
    if (count < 64 || count > 30_000 || wires.length > 10_000) return false;
    if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > 10_000_000)
      throw invalid();
    for (let i = first; i < points.length; i++) {
      const { x, y } = points[i];
      if (!(Math.abs(x) <= 1e9 && Math.abs(y) <= 1e9)) return false;
    }
    const words = 5 * wires.length + 2 * count;
    const address = wasm.schematic_input(words);
    if (!address) throw invalid();
    const data = new Float64Array(wasm.memory.buffer, address, words);
    let at = 0;
    for (const { a, b } of wires) {
      data[at++] = a.x;
      data[at++] = a.y;
      data[at++] = b.x;
      data[at++] = b.y;
      // Use exactly the length from the TypeScript distance predicate.
      data[at++] = Math.hypot(b.x - a.x, b.y - a.y);
    }
    for (let i = first; i < points.length; i++) {
      data[at++] = points[i].x;
      data[at++] = points[i].y;
    }
    const size = wasm.schematic_contacts(wires.length, Number(unique), remaining);
    if (size < 3 || size > 3 * count + remaining) throw invalid();
    const start = wasm.schematic_output();
    if (!start) throw invalid();
    // A trace callback may run another query on this instance.
    const rows = new Uint16Array(wasm.memory.buffer, start, size).slice();
    at = 0;
    for (let i = first; i < points.length; i++) {
      if (at + 3 > rows.length) throw invalid();
      const previous = rows[at++];
      const charge = rows[at++];
      const hits = rows[at++];
      if (previous > i - first || charge > wires.length || hits > charge || at + hits > size)
        throw invalid();
      if (previous) {
        sink.coincident(i, first + previous - 1);
        if (unique) {
          if (charge) throw invalid();
          continue;
        }
      }
      sink.spend(charge);
      let last = -1;
      for (let j = 0; j < hits; j++) {
        const wire = rows[at++];
        if (wire <= last || wire >= wires.length) throw invalid();
        sink.contact(i, wire);
        last = wire;
      }
    }
    if (at !== size) throw invalid();
    return true;
  }

  return { contacts };
}
