import { routePanel } from './example-routing';
import assert from 'node:assert/strict';
import { child, children, num, quote, type SExpr, val } from '../lib/sexpr';
import { field, ref, uuid } from './example-kicad';
import {
  bounds,
  coord,
  inside,
  section,
  moveElement,
  newPage,
  nodes,
  point,
  setPageGeometry,
  signal,
  trimSymbols,
  vertices,
  wire,
  type Box,
  type Page,
  type XY,
} from './power-drawings';
import { plans, type Overview } from './power-sheet-plans';
import { prepareLLCLeads } from './llc-converter-sheets';
import { CircuitSheet } from './power-circuit-drawings';
import { usbDrawings } from './usb-power-sheets';
import { bldcDrawings } from './bldc-power-sheets';
import { inlineBench, outputTap } from './power-testbench';
import { inverterSheet, usbSections } from './power-frames';

const llc = 'llc-converter';
const areas = (sheet: SExpr, stem: string): Box[] => {
  if (stem === llc)
    return [
      [0, 14, 204, 106],
      [204, 14, 420, 106],
      [0, 106, 420, 179],
      [0, 179, 275, 237.5],
      [0, 237.5, 275, 288],
      [275, 179, 430, 288],
    ];
  return children(sheet, 'rectangle').map((r) => [
    ...coord(child(r, 'start')!),
    ...coord(child(r, 'end')!),
  ]);
};

function moveArea(root: SExpr, stem: string, boxes: Box[], pages: Page[]) {
  const plan = plans[stem];
  const hit = (xy: XY) => boxes.findIndex((box) => inside(xy, box));
  const owners = boxes.map((box, section) => {
    const i = plan.pages.findIndex((p) => p.sections.includes(section));
    assert.ok(i >= 0, stem + ' section ' + section);
    const page = pages[i];
    if (stem !== llc) return { page, dx: 0, dy: 0 };
    // Place the protection comparators below the auxiliary converters.
    const x = 20.32,
      y = 58.42 + (section === 4 ? 73.66 : 0);
    const dx = x - box[0],
      dy = y - box[1];
    return { page, dx, dy };
  });
  for (const node of nodes(root)) {
    const kind = node[0];
    if (kind === 'rectangle' || kind === 'polyline') continue;
    if (kind === 'sheet') {
      assert.equal(stem, llc);
      for (const pin of children(node, 'pin')) {
        const [x, y] = point(pin),
          id = hit([x, y]);
        const { page, dx, dy } = owners[id];
        const port = signal(
          uuid(pin),
          'hierarchical_label',
          val(pin),
          x + dx,
          y + dy,
          1,
          'passive',
        );
        if (val(pin) === 'GND') {
          child(port, 'at')![3] = '90';
        }
        page.drawing.push(port);
      }
      continue;
    }
    const source = kind === 'wire' ? coord(vertices(node)[0]) : point(node);
    const section = hit(source);
    if (kind === 'text') {
      // Only the harness captions live with the original off-board parts.
      if (stem !== llc || section !== 5 || val(node).startsWith('Glossary')) continue;
    }
    assert.ok(section >= 0, stem + ' ' + kind + ' ' + source.join(','));
    if (kind === 'wire') assert.equal(hit(coord(vertices(node)[1])), section, stem + ' split wire');
    const { page, dx, dy } = owners[section];
    if (dx || dy) moveElement(node, dx, dy);
    page.drawing.push(node);
  }
  if (stem === llc) for (const page of pages) prepareLLCLeads(page);
}

export function portsFor(stem: string, page: Page) {
  const sheet = page.drawing;
  const rails = new Set(
    children(sheet, 'symbol')
      .filter((t) => ref(t).startsWith('#'))
      .map((t) => val(field(t, 'Value'), 2)),
  );
  const pages = page.ports.flat();
  const contacts = new Set(children(sheet, 'hierarchical_label').map((t) => val(t)));
  const locals = new Set(children(sheet, 'label').map((t) => val(t)));
  for (const node of children(sheet, 'global_label')) {
    const name = val(node);
    if (stem === 'battery-balancer' && page.file === 'cells.kicad_sch' && name === '+BATT')
      continue;
    if (!pages.includes(name)) continue;
    node[0] = 'hierarchical_label';
    child(node, 'shape')![1] = 'passive';
    for (const key of ['fields_autoplaced', 'property'])
      for (const item of children(node, key)) node.splice(node.indexOf(item), 1);
    contacts.add(name);
  }
  // Local net aliases let the original wiring retain its measured label
  // positions. Supply symbols are global by design. Each port still has a
  // native wire and its own matching parent pin.
  const links = pages.filter((name) => name && !contacts.has(name));
  if (!links.length) return;
  const [left, , right, bottom] = bounds(sheet);
  const count = Math.max(2, Math.floor((right - left + 10) / 48));
  const y0 = bottom + 7.62;
  const base = uuid(sheet) + ':signals';
  for (const [i, name] of links.entries()) {
    const x = left + (i % count) * 48.26,
      y = y0 + 5.08 + Math.floor(i / count) * 5.08;
    assert.ok(rails.has(name) || locals.has(name), stem + ' ' + page.title + ' ' + name);
    const key = base + ':' + name;
    const end = x + 13.97;
    const local = locals.has(name);
    sheet.push(
      signal(key, 'hierarchical_label', name, x, y, 0),
      wire(key, x, y, end, y),
      signal(key, local ? 'label' : 'global_label', name, end, y, local ? 0 : 1),
    );
  }
}

export function splitSheets(stem: string, title: string, root: SExpr, other?: SExpr) {
  const plan = plans[stem];
  const sections = areas(root, stem);
  const library = children(child(root, 'lib_symbols')!, 'symbol');
  const pages = plan.pages.map((item, k) => {
    const page = newPage(root, stem, k + 2, item.title, item.filename, item.ports);
    if (!item.sections.length) {
      assert.ok(other);
      page.drawing = other;
      page.block = child(root, 'sheet')!;
      const link = child(child(child(page.block, 'instances')!, 'project')!, 'path')!;
      child(link, 'page')![1] = quote(String(page.index));
    }
    return page;
  });
  if (other) {
    for (const node of [
      ...children(other, 'hierarchical_label'),
      ...children(child(root, 'sheet')!, 'pin'),
    ]) {
      const names: Record<string, string> = { '3': 'SEC_3', '5': 'SEC_5', Rect_GND: 'GND' };
      assert.ok(names[val(node)]);
      node[1] = quote(names[val(node)]);
    }
  }
  moveArea(root, stem, sections, pages);
  // Drop only the moved top-level records. Keep root metadata and identity.
  for (const node of nodes(root)) root.splice(root.indexOf(node), 1);
  const custom =
    stem === 'usb-c-buck-boost' ? usbDrawings : stem === 'bldc-inverter' ? bldcDrawings : null;
  for (const page of pages) {
    if (page.drawing !== other) {
      trimSymbols(page.drawing, library);
    }
    if (custom) {
      const drawing = new CircuitSheet(page.drawing);
      custom[page.file](drawing);
      drawing.finish();
    }
    if (stem === 'bldc-inverter') continue;
    if (stem === llc && page === pages[1]) outputTap(page.drawing);
    if (page.file !== 'power-bridge.kicad_sch')
      routePanel(page.file.slice(0, -10), nodes(page.drawing));
    if (stem === 'usb-c-buck-boost') usbSections(page);
    portsFor(stem, page);
  }
  trimSymbols(root, library);
  if (stem === 'bldc-inverter') return inverterSheet(root, pages);
  drawOverview(root, title, pages, plan, stem);
  return pages;
}

export function drawOverview(
  root: SExpr,
  title: string,
  pages: Page[],
  plan: Overview,
  stem: string,
) {
  const width = 50.8,
    height = 35.56;
  inlineBench(root, stem, 10, 10, 239, 53);
  root.push(
    ...section(stem + ':stage', '1. POWER STAGE', 12.7, 55 * 1.27, 303.53, 98 * 1.27),
    ...section(stem + ':control', '2. CONTROL + INTERFACES', 12.7, 100 * 1.27, 303.53, 143 * 1.27),
  );
  const joined = new Set<SExpr>();
  const linkCount = (name: string) => pages.filter((p) => p.ports.flat().includes(name)).length;
  for (const [i, page] of pages.entries()) {
    const x = 35.56 + (i % 3) * 96.52,
      y = 1.27 * (64 + Math.floor(i / 3) * 45);
    setPageGeometry(page, x, y, width, height, 3.81);
    root.push(page.block);
  }
  for (const [i, page] of pages.entries()) {
    const next = pages[i + 1];
    for (const pin of children(page.block, 'pin')) {
      if (joined.has(pin)) continue;
      const name = val(pin),
        [x, y] = point(pin),
        side = num(child(pin, 'at'), 3) === 0 ? 1 : 0;
      assert.ok(linkCount(name) >= 2, title + ' ' + page.title + ' unmatched signal ' + name);
      const own = uuid(pin);
      const partner =
        side && i % 3 < 2
          ? children(next.block, 'pin').find(
              (p) => val(p) === name && point(p)[1] === y && num(child(p, 'at'), 3) === 180,
            )
          : undefined;
      const scoped = plan.local?.includes(name);
      if (partner) {
        const end = point(partner)[0];
        root.push(wire(own, x, y, end, y));
        if (name !== 'GND') {
          const mode = scoped ? 'label' : 'global_label';
          root.push(signal(own, mode, name, x + 16.51, y, 1));
        }
        joined.add(partner);
        continue;
      }
      const end = x + (side ? 1 : -1) * (scoped ? 17.78 : 3.81);
      root.push(
        wire(own, x, y, end, y),
        signal(own, scoped ? 'label' : 'global_label', name, end, y, scoped ? 1 - side : side),
      );
    }
  }
}
