import assert from 'node:assert/strict';
import { placeExampleField } from '../../../lib/example-layout';
import { coord, moveElement, nodes, point, signal, vertices, wire } from './drawings';
import { child, children, num, quote, val, type SExpr } from '../../../lib/kicad/sexpr';
import { field, ref, uuid } from '../shared/kicad';

const mm = (value: number) => Number(value.toFixed(4));
type Shift = (x: number, y: number) => [number, number];

function move(point: SExpr, dx: number, dy: number) {
  point[1] = String(mm(num(point) + dx));
  point[2] = String(mm(num(point, 2) + dy));
}

// Move the instance and all its fields together. Wire points and junctions
// use the identical coordinate map. Embedded library geometry stays intact.
function spaceSheet(sheet: SExpr, shift: Shift) {
  for (const tag of ['symbol', 'text', 'junction', 'hierarchical_label', 'no_connect']) {
    for (const node of children(sheet, tag)) {
      const at = child(node, 'at')!;
      const delta = shift(num(at), num(at, 2));
      move(at, ...delta);
      for (const property of children(node, 'property')) {
        const point = child(property, 'at');
        if (point) move(point, ...delta);
      }
    }
  }
  for (const wire of children(sheet, 'wire'))
    for (const point of children(child(wire, 'pts')!, 'xy'))
      move(point, ...shift(num(point), num(point, 2)));
}

function columns(symbol: SExpr, refX: number, valueX: number, yOffset: number) {
  const at = child(symbol, 'at')!,
    x = num(at),
    y = num(at, 2),
    angle = num(at, 3);
  placeExampleField(field(symbol, 'Reference'), [mm(x + refX), mm(y + yOffset)], angle);
  placeExampleField(field(symbol, 'Value'), [mm(x + valueX), mm(y + yOffset)], angle);
  const automatic = child(symbol, 'fields_autoplaced');
  if (automatic) symbol.splice(symbol.indexOf(automatic), 1);
}

// Put all three harnesses on the same row. The terminal pitch is 2.54 mm
// and the fuse pitch is 5.08 mm. Stagger the elbows in reverse order so
// adjacent taps neither intersect nor share a segment.
export function spaceCellFuses(sheet: SExpr) {
  const fuses = new Map<number, SExpr>();
  const outputs = new Map<string, SExpr>();
  const place = (node: SExpr, x: number, y: number) => {
    const [u, v] = point(node);
    moveElement(node, x - u, y - v);
  };
  const columnsX = [105.41, 195.58, 285.75];
  const top = 50.8;
  const bank = (y: number) => (y < 129.54 ? 0 : y < 186.69 ? 1 : 2);
  const output = columnsX[2] + 30.48;
  for (const node of nodes(sheet)) {
    if (node[0] === 'wire') {
      // Retain the pin escape wiring around the two rows of J401.
      const keep = vertices(node).every((p) => num(p) < 275.59 && num(p, 2) < 129.54);
      if (keep) moveElement(node, 25.4 - 229.87, top - 81.28);
      else sheet.splice(sheet.indexOf(node), 1);
    } else if (node[0] === 'junction') {
      if (point(node)[0] === 368.3)
        place(node, output - 10.16, top + (point(node)[1] > 200 ? 81.28 : 0));
      else sheet.splice(sheet.indexOf(node), 1);
    } else if (node[0] === 'hierarchical_label') {
      outputs.set(val(node), node);
    } else if (node[0] === 'symbol' && /^F4\d\d$/.test(ref(node))) {
      fuses.set(Number(ref(node).slice(1)) - 401, node);
    } else if (node[0] === 'text' && val(node) === 'Optional connector') {
      const i = bank(point(node)[1]);
      place(node, columnsX[i] - 45.72, top - 24.13);
    } else if (point(node)[0] > 360) {
      const [x, y] = point(node);
      const low = y > 200;
      place(node, x - 378.46 + output, top + (low ? 81.28 : 0) + y - (low ? 236.22 : 195.58));
    } else {
      const i = bank(point(node)[1]);
      moveElement(node, i ? columnsX[i] - 45.72 - 265.43 : 25.4 - 229.87, top - 81.28 - 57.15 * i);
      if (i && node[0] === 'symbol') {
        place(field(node, 'Reference'), columnsX[i] - 45.72, top - 16.51);
        place(field(node, 'Value'), columnsX[i] - 45.72, top - 19.05);
      }
    }
  }
  assert.equal(fuses.size, 51);
  assert.equal(outputs.size, 15);
  for (const [i, x] of columnsX.entries()) {
    for (let j = 0; j < 17; j++) {
      const fuse = fuses.get(i * 17 + j)!;
      const key = uuid(fuse);
      const y = top + j * 5.08;
      const pin = top + j * 2.54;
      const bend = x - 17.78 - j * 1.27;
      const start = i
        ? x - 40.64
        : 25.4 + (j % 2 ? 33.02 - 1.27 * Math.ceil(j / 2) : 1.27 * (j / 2));
      place(fuse, x, y);
      columns(fuse, -7.62, 11.43, -1.905);
      if (j) {
        sheet.push(
          wire(key + ':pin', start, pin, bend, pin),
          wire(key + ':turn', bend, pin, bend, y),
        );
      }
      sheet.push(wire(key + ':in', j ? bend : start, y, x - 3.81, y));
      const name = j === 0 ? '+BATT' : j === 16 ? 'GND' : 'cell' + (16 - j);
      if (i === 2 && (j === 0 || j === 16)) {
        const tap = output - 10.16;
        sheet.push(
          wire(key + ':out', x + 3.81, y, tap, y),
          wire(key + ':power', tap, y, output, y),
          wire(key + ':flag', tap, y, tap, y + (j ? 1.27 : -1.27)),
        );
      } else {
        const end = i === 2 ? output : x + 19.05;
        sheet.push(wire(key + ':out', x + 3.81, y, end, y));
        if (i === 2) place(outputs.get(name)!, end, y);
        else if (j === 0 || j === 16) sheet.push(signal(key, 'global_label', name, end, y, 1));
        else sheet.push(signal(key, 'hierarchical_label', name, end, y, 1, 'output'));
      }
    }
  }
}

/** Widen the two NTC arrays and the filter bank without stretching symbols. */
export function spaceThermistorInputs(sheet: SExpr) {
  spaceSheet(sheet, (x, y) => {
    let dx = 0;
    if (x > 177.8 && y > 160) {
      dx = Math.min(7, Math.round((x - 177.8) / 7.62)) * 7.62;
      if (x >= 241.3 && y >= 180.34) dx += Math.min(8, 1 + Math.round((x - 241.3) / 8.89)) * 11.43;
      if (x >= 327.66) dx += 12.7;
    }
    return [dx + 38.1, x === 316.23 && y === 182.88 ? 58.42 : 63.5];
  });
  for (const part of children(sheet, 'symbol')) {
    const name = ref(part);
    if (/^R2(0[3-9]|10|19|2[0-6])$/.test(name)) {
      const at = child(part, 'at')!,
        x = num(at),
        y = num(at, 2);
      placeExampleField(field(part, 'Reference'), [mm(x + 5.715), mm(y - 0.635)], 0);
      placeExampleField(field(part, 'Value'), [mm(x + 6.985), mm(y + 2.54)], 0);
    }
    if (/^R21[1-8]$/.test(name)) columns(part, 8.255, -8.255, -1.27);
    if (/^C21[0-7]$/.test(name)) {
      const at = child(part, 'at')!,
        x = num(at),
        y = num(at, 2);
      placeExampleField(field(part, 'Reference'), [mm(x + 6.35), mm(y - 0.635)], 0);
      placeExampleField(field(part, 'Value'), [mm(x + 10.16), mm(y + 2.54)], 0);
    }
    if (/^#PWR1[2-9]$/.test(name)) {
      const at = child(part, 'at')!;
      placeExampleField(field(part, 'Value'), [mm(num(at) + 6.35), mm(num(at, 2) + 0.635)], 90);
    }
  }
}

export function spaceSupplyInputs(sheet: SExpr) {
  // Keep the 8.8 V controller fixed and make room for the voltage ratings
  // between the four capacitor leads and the separate return at x=179.07.
  spaceSheet(sheet, (x) => [
    x <= 134.62
      ? -29.21
      : x === 152.4
        ? -25.4
        : x === 168.91
          ? -20.32
          : x === 179.07 || x === 187.96
            ? -8.89
            : 0,
    0,
  ]);
  for (const part of children(sheet, 'symbol')) {
    if (!/^C60[3-6]$/.test(ref(part))) continue;
    const at = child(part, 'at')!;
    placeExampleField(field(part, 'Value'), [mm(num(at) + 11.43), mm(num(at, 2) + 2.54)], 0);
  }
}

// Leave space for the crossed DNP bodies and their pin numbers. Align both
// columns of optional links on the same baseline in every cell channel.
export function alignBalanceOptions(sheet: SExpr) {
  for (const note of children(sheet, 'text')) {
    if (val(note) === 'Populate if cell not used') note[1] = quote('Fit if unused');
    if (val(note) === 'DNP if cell not used') note[1] = quote('DNP if unused');
  }
  const links = children(sheet, 'symbol').filter(
    (item) =>
      /^R3\d\d$/.test(ref(item)) &&
      val(field(item, 'Value'), 2) === '0R' &&
      val(child(item, 'dnp')) === 'yes',
  );
  assert.ok(links.length > 0);
  for (const link of links) {
    const at = child(link, 'at')!;
    const x = num(at),
      y = num(at, 2);
    const angle = num(at, 3);
    assert.equal(angle % 180, 0);
    for (const [key, dy] of [
      ['Reference', -1.397],
      ['Value', 1.397],
    ] as const)
      placeExampleField(field(link, key), [mm(x - 5.715), mm(y + dy)], angle);
  }
}

// Return the NTC connector above the divider bank. Each GPIO has one
// explicit three-way junction at the resistor lead and a separate filter
// column. Crossings along the eight return tracks are not junctions.
export function routeMonitorInputs(sheet: SExpr) {
  const unit = 1.27;
  const grid = (v: number) => Math.round(v / unit);
  const capacitorX = (i: number) => 126 + 13 * i;
  const returnX = (i: number) => 232 + 3 * i;
  const rise = 80;
  const lift = 65;
  for (const note of children(sheet, 'text')) {
    const caption = val(note);
    if (caption.startsWith('Populate resistor only when NTC'))
      note[1] = quote(caption.includes('not used') ? 'Fit without NTC' : 'Fit with NTC');
    if (caption === 'Populate capacitor only when NTC not used') {
      note[1] = quote('Fit without NTC');
      moveElement(note, -105 * unit, -lift * unit);
    }
  }
  spaceSheet(sheet, (x, y) => {
    const column = grid(x),
      row = grid(y);
    if (column >= 332) return [-70 * unit, -rise * unit];
    if (column < 220 || row < 177) return [0, 0];
    const i = (325 - column) / 15;
    assert.ok(Number.isInteger(i) && i >= 0 && i < 8);
    if (row >= 200) return [(capacitorX(i) - column) * unit, -lift * unit];
    assert.equal(row, 177 + 3 * i);
    return [(returnX(i) - column) * unit, -rise * unit];
  });
  for (const part of children(sheet, 'symbol')) {
    if (/^C21[0-7]$/.test(ref(part))) moveElement(field(part, 'Value'), -unit, 0);
  }
  // Complete the two bends at each displaced junction. The third lead
  // already runs straight to its series resistor.
  const segments = children(sheet, 'wire');
  for (let i = 0; i < 8; i++) {
    const row = 177 + 3 * i,
      lead = row - rise,
      turn = returnX(i),
      cap = capacitorX(i);
    const key = 'bq79616:ntc:' + i;
    const atTap = (v: SExpr) => grid(num(v)) === turn && grid(num(v, 2)) === lead;
    const attached = segments.map(vertices).filter((ends) => ends.some(atTap));
    assert.equal(attached.length, 3);
    for (const ends of attached) {
      const tap = ends.find(atTap)!;
      const [x, y] = coord(ends.find((v) => v !== tap)!).map(grid);
      if (y === row) tap[2] = String(mm(row * unit));
      else if (x === cap) tap[1] = String(mm(cap * unit));
      else assert.deepEqual([x, y], [262, lead]);
    }
    sheet.push(
      wire(key + ':return', turn * unit, row * unit, turn * unit, lead * unit),
      wire(key + ':filter', cap * unit, lead * unit, turn * unit, lead * unit),
    );
  }
}
