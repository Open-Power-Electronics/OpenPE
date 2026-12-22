import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseProject } from '../lib/project';
import sources from '../lib/reference-examples.json';
import { reduceCopperNetwork } from '../plugins/layout-parasitics/domain/connection-simplification';
import { extractLayoutParasiticsNetwork } from '../plugins/layout-parasitics/domain/network';
import Connections from '../plugins/layout-parasitics/renderer/LayoutParasiticsConnections';
import {
  arrangeConnectionNodes,
  connectionPath,
  diagramWidth,
} from '../plugins/layout-parasitics/renderer/connection-diagram';

test('LM5001 VIN connections retain the board orientation and all four reduced branches', () => {
  const { pcb: board, schematic } = parseProject(sources['reference-lm5001-soic8-boost']);
  assert.ok(board);
  const net = board.nets.find((net) => net.name === '/VIN');
  assert.ok(net);
  const network = extractLayoutParasiticsNetwork(board, schematic, { netId: net.id });
  const reduced = reduceCopperNetwork(network);
  const html = renderToStaticMarkup(createElement(Connections, { board, network, reduced }));
  const labels = new Map(
    Array.from(
      html.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>([^<]+)<\/text>/g),
      ([, x, y, name]) => [name, { x: Number(x), y: Number(y) }] as const,
    ),
  );
  assert.equal(labels.size, 5);
  const j = labels.get('J1.1')!;
  const l = labels.get('L1.1')!;
  const c = labels.get('C1.1')!;
  const u = labels.get('U1.2')!;
  const r = labels.get('R1.2')!;
  assert.ok(j.x < c.x && c.x < l.x && j.y < c.y && l.y < c.y);
  assert.ok(Math.abs(c.x - u.x) < 1 && c.y < u.y);
  assert.ok(r.x > u.x && r.y > u.y);
  const visibleLength = (a: typeof j, b: typeof j) => {
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    // Each of these four-character labels has a 48 × 20 box.
    return Math.hypot(dx, dy) * (1 - Math.min(48 / dx, 20 / dy));
  };
  const wires = [
    visibleLength(j, c),
    visibleLength(l, c),
    visibleLength(c, u),
    visibleLength(u, r),
  ];
  assert.ok(Math.min(...wires) > 0 && Math.max(...wires) - Math.min(...wires) < 1e-6);
  assert.equal(reduced.branches.length, 4);
  assert.equal(html.match(/<path /g)?.length, 4);
  assert.equal(html.match(/<td>/g)?.length, 8);
  assert.doesNotMatch(html, /<(?:p|small)[ >]/);
});

test('terminal spacing ignores PCB distance and selection order', () => {
  const place = (distance: number, reverse: boolean) => {
    const labels = new Map([
      ['a', { name: 'C1.1', position: { x: 0, y: 1 } }],
      ['b', { name: 'J10.10', position: { x: distance, y: 1 } }],
    ]);
    const layout = arrangeConnectionNodes(labels, [
      reverse ? { from: 'b', to: 'a' } : { from: 'a', to: 'b' },
    ]);
    assert.ok(layout);
    const a = layout.points.get('a')!;
    const b = layout.points.get('b')!;
    assert.equal(a.y, b.y);
    assert.ok(a.x < b.x);
    return b.x - a.x - (a.width + b.width) / 2;
  };
  assert.equal(place(0.5, false), place(100, true));
});

test('crowded pads stay legible within the diagram independently of input order', () => {
  const labels = new Map(
    Array.from({ length: 10 }, (_, i) => {
      const name = 'C' + i + '.1';
      return [name, { name, position: { x: i % 2, y: i === 9 ? 50 : 0 } }] as const;
    }),
  );
  const edges = [...labels.keys()].slice(1).map((to) => ({ from: 'C0.1', to }));
  const layout = arrangeConnectionNodes(labels, edges);
  assert.ok(layout);
  assert.deepEqual(arrangeConnectionNodes(new Map([...labels].reverse()), edges), layout);
  const points = [...layout.points.values()];
  assert.equal(points.length, labels.size);
  for (const [i, a] of points.entries()) {
    assert.ok(a.x - a.width / 2 >= 0 && a.x + a.width / 2 <= diagramWidth);
    assert.ok(a.y >= 10 && a.y + 10 <= layout.height);
    for (const b of points.slice(i + 1))
      assert.ok(Math.abs(a.x - b.x) > (a.width + b.width) / 2 || Math.abs(a.y - b.y) > 20);
  }
});

test('a connection across an unrelated pad detours while a clear branch stays straight', () => {
  const labels = new Map(
    ['left', 'middle', 'right'].map((name, x) => [name, { name, position: { x, y: 0 } }] as const),
  );
  const diagram = arrangeConnectionNodes(labels, [
    { from: 'left', to: 'middle' },
    { from: 'middle', to: 'right' },
  ]);
  assert.ok(diagram);
  const { points } = diagram;
  const left = points.get('left')!;
  const middle = points.get('middle')!;
  const right = points.get('right')!;
  assert.equal(
    connectionPath(points, 'left', 'middle'),
    `M ${left.x} ${left.y} L ${middle.x} ${middle.y}`,
  );
  const path = connectionPath(points, 'left', 'right');
  assert.ok(
    path.startsWith(`M ${left.x} ${left.y} L `) && path.endsWith(` L ${right.x} ${right.y}`),
  );
  assert.ok((path.match(/ L /g)?.length ?? 0) > 1);
});
