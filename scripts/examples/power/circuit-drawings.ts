import assert from 'node:assert/strict';
import { parseCircuitTree, pinPositions } from '../../../lib/circuit';
import { placeExampleField } from '../../../lib/example-layout';
import { child, num, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, ref, uuid } from '../shared/kicad';
import {
  coord,
  frame,
  junction,
  mm,
  moveElement,
  nodes,
  point,
  textAt,
  vertices,
  wire,
  type XY,
} from './drawings';

// The two original single-sheet drawings give each pin its own short
// labelled lead. Keep that lead for controls going off sheet. For connected
// sections require each new conductor to agree with the source pin names.
type Lead = {
  ref: string;
  marker: SExpr;
  stub?: SExpr;
  name: string;
  pin: number;
};
type Tag = { name: string; at: XY; side: 'left' | 'right' | 'rail' };
type Segment = { name: string; a: XY; b: XY };
const grid = (n: number) => Number(mm(n * 1.27));
const xy = ([x, y]: XY): XY => [grid(x), grid(y)];
const key = (p: XY) => p.join(',');
const between = (t: number, x: number, y: number) => t >= Math.min(x, y) && t <= Math.max(x, y);
const on = ([x, y]: XY, { a: [u, v], b: [r, s] }: Segment) => between(x, u, r) && between(y, v, s);

export class CircuitSheet {
  private readonly symbols = new Map<string, SExpr>();
  private readonly leads: Lead[] = [];
  private readonly placed = new Set<string>();
  private readonly segments: Segment[] = [];
  private readonly tags: Tag[] = [];
  private readonly pins = new Map<string, XY[]>();
  private readonly original: ReturnType<typeof parseCircuitTree>;
  private readonly id: string;
  constructor(private readonly sheet: SExpr) {
    this.id = uuid(sheet);
    this.original = parseCircuitTree(sheet);
    const markers = new Map<string, SExpr>();
    const stubs = new Map<string, SExpr>();
    for (const t of nodes(sheet)) {
      if (t[0] === 'symbol' && !ref(t).startsWith('#PWR')) {
        this.symbols.set(ref(t), t);
        continue;
      }
      if (t[0] === 'wire') {
        for (const p of vertices(t)) {
          assert.ok(!stubs.has(key(coord(p))));
          stubs.set(key(coord(p)), t);
        }
      } else if (
        ['global_label', 'hierarchical_label', 'no_connect', 'symbol'].includes(String(t[0]))
      ) {
        assert.ok(!markers.has(key(point(t))));
        if (t[0] === 'symbol') {
          const [x, y] = point(t);
          const p = field(t, 'Value');
          const yOffset = val(p, 2) === 'GND' ? grid(4) : grid(-3);
          placeExampleField(p, [x, Number(mm(y + yOffset))], num(child(t, 'at'), 3));
          const auto = child(t, 'fields_autoplaced');
          if (auto) t.splice(t.indexOf(auto), 1);
        }
        markers.set(key(point(t)), t);
      } else assert.ok(t[0] === 'text' || t[0] === 'rectangle', String(t[0]));
      sheet.splice(sheet.indexOf(t), 1);
    }
    for (const part of this.original.parts) {
      if (!this.symbols.has(part.ref)) continue;
      const seen = new Set<string>();
      const pins = pinPositions(part, this.original.libraries[part.libId]);
      for (const [pin, { x, y }] of pins.entries()) {
        const k = key([x, y]);
        if (seen.has(k)) continue; // stacked pads on a single electrical pin
        seen.add(k);
        const stub = stubs.get(k);
        const end = stub
          ? vertices(stub)
              .map(coord)
              .map(key)
              .find((t) => t !== k)!
          : k;
        const marker = markers.get(end);
        assert.ok(marker, part.ref + ' ' + k);
        assert.equal(!stub, marker[0] === 'no_connect');
        const name = marker[0] === 'symbol' ? val(field(marker, 'Value'), 2) : val(marker);
        this.leads.push({ ref: part.ref, marker, stub, name, pin });
        markers.delete(end);
      }
    }
    assert.equal(markers.size, 0);
    assert.equal(stubs.size, 2 * this.leads.filter((l) => l.stub).length);
  }

  // All drawing coordinates in the placement plans use a 50 mil grid.
  region(title: string, left: number, top: number, right: number, bottom: number) {
    const id = this.id + ':' + title;
    this.sheet.push(
      textAt(id, title, grid(left), grid(top), 2.3, true),
      frame(id, grid(left), grid(top), grid(right), grid(bottom)),
    );
  }

  part(name: string, x: number, y: number, angle?: number) {
    const t = this.symbols.get(name);
    assert.ok(t && !this.placed.has(name), name);
    this.placed.add(name);
    const original = this.original.parts.find((p) => p.ref === name)!;
    const dx = grid(x) - original.x,
      dy = grid(y) - original.y;
    moveElement(t, dx, dy);
    const rotation = angle ?? original.rotation;
    child(t, 'at')![3] = String(rotation);
    this.pins.set(
      name,
      pinPositions(
        { ...original, x: grid(x), y: grid(y), rotation },
        this.original.libraries[original.libId],
      ).map(({ x, y }) => [x, y]),
    );
    for (const lead of this.leads.filter((l) => l.ref === name)) {
      moveElement(lead.marker, dx, dy);
      if (lead.stub) moveElement(lead.stub, dx, dy);
    }
    if (angle !== undefined) {
      if (rotation % 180 === 0) this.legend(name, 2, -1, 2, 1, 'left');
      else this.legend(name, 0, -4, 0, -2);
    } else if (name.startsWith('Q')) this.caption(name, 'Reference', 5, -2.5);
    else if (name.startsWith('H')) this.legend(name, 0, -5, 0, -2.5);
  }

  legend(name: string, rx: number, ry: number, vx: number, vy: number, align?: 'left' | 'right') {
    this.caption(name, 'Reference', rx, ry, align);
    this.caption(name, 'Value', vx, vy, align);
  }

  caption(name: string, k: 'Reference' | 'Value', u: number, v: number, align?: 'left' | 'right') {
    const t = this.symbols.get(name)!;
    assert.ok(this.placed.has(name), name);
    const [x, y] = point(t);
    const angle = num(child(t, 'at'), 3);
    const auto = child(t, 'fields_autoplaced');
    if (auto) t.splice(t.indexOf(auto), 1);
    placeExampleField(
      field(t, k),
      [Number(mm(x + grid(u))), Number(mm(y + grid(v))), align],
      angle,
    );
  }

  wire(name: string, ...points: XY[]) {
    const path = points.map(xy);
    assert.ok(path.length >= 2, name);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i];
      assert.ok((a[0] === b[0]) !== (a[1] === b[1]), name + ' ' + key(a) + ' to ' + key(b));
      this.segments.push({ name, a, b });
    }
  }
  port(name: string, x: number, y: number, side: 'left' | 'right' = 'right') {
    this.tags.push({ name, at: xy([x, y]), side });
  }
  rail(name: string, x: number, y: number) {
    this.tags.push({ name, at: xy([x, y]), side: 'rail' });
  }

  finish() {
    assert.deepEqual(
      [...this.symbols.keys()].filter((name) => !this.placed.has(name)),
      [],
    );
    const terminals = new Map<string, { point: XY; branches: number; name: string }>();
    const join = (p: XY, name: string, count: number) => {
      const current = terminals.get(key(p));
      assert.ok(
        !current || current.name === name,
        name + ' joins ' + current?.name + ' at ' + key(p),
      );
      terminals.set(key(p), { point: p, branches: (current?.branches ?? 0) + count, name });
    };
    for (const { a, b, name } of this.segments) {
      join(a, name, 0);
      join(b, name, 0);
    }
    // A crossing of two runs assigned to the same signal is a four-way
    // junction. A crossover between unrelated signals stays unconnected.
    for (const h of this.segments.filter((s) => s.a[1] === s.b[1]))
      for (const v of this.segments.filter((s) => s.a[0] === s.b[0] && s.name === h.name)) {
        const p: XY = [v.a[0], h.a[1]];
        if (on(p, h) && on(p, v)) join(p, h.name, 0);
      }
    const markers = new Map<string, SExpr[]>();
    for (const lead of this.leads) {
      const { marker, stub, name } = lead;
      const pin = this.pins.get(lead.ref)![lead.pin];
      const hits = this.segments.filter((s) => on(pin, s));
      if (!hits.length) {
        const end = key(point(marker));
        if (stub) {
          const points = vertices(stub).map(coord).map(key);
          assert.ok(points.includes(key(pin)) && points.includes(end), lead.ref + ' lost ' + name);
          this.sheet.push(stub);
        } else assert.equal(end, key(pin));
        this.sheet.push(marker);
        continue;
      }
      assert.ok(
        stub && hits.every((s) => s.name === name),
        lead.ref + ' ' + name + ' at ' + key(pin) + ' on ' + hits.map((t) => t.name),
      );
      join(pin, name, 1);
      const group = markers.get(name) ?? [];
      group.push(marker);
      markers.set(name, group);
    }
    for (const { name, at, side } of this.tags) {
      join(at, name, 0);
      const available = markers.get(name) ?? [];
      const i = available.findIndex((t) => (t[0] === 'symbol') === (side === 'rail'));
      assert.ok(i >= 0, 'Missing ' + name + ' ' + side + ' at ' + key(at));
      const [m] = available.splice(i, 1);
      const old = point(m);
      moveElement(m, at[0] - old[0], at[1] - old[1]);
      if (side !== 'rail') {
        child(m, 'at')![3] = side === 'left' ? '180' : '0';
        child(child(m, 'effects')!, 'justify')![1] = side === 'left' ? 'right' : 'left';
      }
      this.sheet.push(m);
    }

    // Split runs at real terminals, preserving crossings without a dot.
    const written = new Set<string>();
    for (const seg of this.segments) {
      const line = [...terminals.values()]
        .filter((t) => on(t.point, seg))
        .sort((a, b) => a.point[0] - b.point[0] || a.point[1] - b.point[1]);
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1],
          b = line[i];
        assert.equal(a.name, seg.name, seg.name + ' at ' + key(a.point));
        assert.equal(b.name, seg.name, seg.name + ' at ' + key(b.point));
        const id = this.id + ':' + seg.name + ':' + key(a.point) + '/' + key(b.point);
        assert.ok(!written.has(id), id);
        written.add(id);
        this.sheet.push(wire(id, ...a.point, ...b.point));
        a.branches++;
        b.branches++;
      }
    }
    for (const { point: p, branches, name } of terminals.values()) {
      if (branches >= 3) this.sheet.push(junction(this.id + ':' + name + ':' + key(p), ...p));
      assert.ok(
        branches >= 2 || this.tags.some((t) => key(t.at) === key(p)),
        name + ' open at ' + key(p),
      );
    }
  }
}

// The two boards use the same AP63203 circuit. The USB board straps EN
// to the supply, while the inverter retains the original no-connect.
export function logicBuck(d: CircuitSheet, x: number, y: number, input: 'VBUS' | 'VM_F') {
  const usb = input === 'VBUS';
  const sw = usb ? 'BUCK_SW' : 'FB1_SW',
    bst = usb ? 'BUCK_BST' : 'FB1_BST';
  const c = (i: number) => 'C' + ((usb ? 6 : 3) + i);
  d.part(usb ? 'U3' : 'U1', x, y);
  d.part(c(0), x - 24, y + 10, 0);
  d.wire(input, [x - 32, y - 2], [x - 8, y - 2]);
  d.port(input, x - 32, y - 2, 'left');
  d.wire(input, [x - 24, y - 2], [x - 24, y + 7]);
  if (usb) d.wire(input, [x - 16, y - 2], [x - 16, y + 2], [x - 8, y + 2]);
  d.wire('GND', [x - 24, y + 13], [x - 24, y + 23]);
  d.wire('GND', [x, y + 6], [x, y + 23]);

  d.part(c(1), x + 20, y + 6, 90);
  d.legend(c(1), 0, 3.8, 0, 6.1);
  d.wire(bst, [x + 8, y], [x + 14, y], [x + 14, y + 6], [x + 17, y + 6]);
  d.port(bst, x + 14, y);
  d.part('L1', x + 32, y - 2, 90);
  d.wire(sw, [x + 8, y - 2], [x + 29, y - 2]);
  d.wire(sw, [x + 25, y - 2], [x + 25, y + 6], [x + 23, y + 6]);
  d.wire(sw, [x + 21, y - 2], [x + 21, y - 10]);
  d.port(sw, x + 21, y - 10);
  d.wire(
    '3V3',
    [x + 8, y + 2],
    [x + 11, y + 2],
    [x + 11, y + 16],
    [x + 41, y + 16],
    [x + 41, y - 2],
  );
  d.wire('3V3', [x + 35, y - 2], [x + 68, y - 2]);
  d.port('3V3', x + 68, y - 2);
  for (const [i, column] of [x + 50, x + 62].entries()) {
    d.part(c(i + 2), column, y + 10, 0);
    d.wire('3V3', [column, y - 2], [column, y + 7]);
    d.wire('GND', [column, y + 13], [column, y + 23]);
  }
  d.wire('GND', [x - 24, y + 23], [x + 62, y + 23]);
  d.wire('GND', [x + 31, y + 23], [x + 31, y + 26]);
  d.rail('GND', x + 31, y + 26);
}

// A board indicator retains its named anode node and original polarity.
export function indicator(
  d: CircuitSheet,
  x: number,
  y: number,
  resistor: string,
  diode: string,
  control = '3V3',
) {
  const led = diode + '_LED_A';
  d.part(resistor, x, y - 6, 0);
  d.part(diode, x, y + 6, 90);
  d.legend(diode, 3, -1, 3, 1, 'left');
  d.wire(control, [x, y - 12], [x, y - 9]);
  if (control === '3V3') d.rail(control, x, y - 12);
  else d.port(control, x, y - 12);
  d.wire(led, [x, y - 3], [x, y + 3]);
  d.port(led, x, y, 'left');
  d.wire('GND', [x, y + 9], [x, y + 12]);
  d.port('GND', x, y + 12, 'left');
}

export function mounts(d: CircuitSheet, x: number, y: number) {
  for (let i = 0; i < 4; i++) d.part('H' + (i + 1), x + i * 12, y);
}
