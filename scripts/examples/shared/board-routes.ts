import assert from 'node:assert/strict';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { child, children, quote, type SExpr } from '../../../lib/kicad/sexpr';
import { omit, uuid } from './kicad';

type XY = [number, number];
const nm = (p: SExpr): XY => [Math.round(+p[1] * 1e6), Math.round(+p[2] * 1e6)];
function set(p: SExpr, [x, y]: XY) {
  p.splice(1, 2, String(x / 1e6), String(y / 1e6));
}

// Move every arm of the same junction together, never a via or pad. Rounding
// errors in the imported diagonals are 1 .. 100 nm. Avoid tiny patch tracks.
const junctions: Record<string, [XY, XY][]> = {
  'boost-pfc': [
    [
      [177.51223, 54.30132],
      [177.51223, 54.30133],
    ],
  ],
  'usb-c-buck-boost': [
    [
      [125.0737, 162.155],
      [125.0738, 162.155],
    ],
    [
      [108.7415, 106.3714],
      [108.74145, 106.37145],
    ],
  ],
  'bldc-inverter': [
    [
      [144.4404, 126.034],
      [144.4404, 126.0339],
    ],
    [
      [146.2444, 124.23],
      [146.2443, 124.23],
    ],
  ],
  'battery-balancer': [
    [
      [229.2, 145.71723],
      [229.2, 145.717229],
    ],
  ],
};

// ACF uses 45 degree sweeps. Intersect the two tangent directions in
// integer board units, choosing the bend on the side of the arc midpoint.
function replaceSweep(board: SExpr, arc: SExpr) {
  const [a, m, b] = ['start', 'mid', 'end'].map((key) => nm(child(arc, key)!));
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    length = Math.min(Math.abs(dx), Math.abs(dy));
  assert.ok(
    length > 0 && Math.abs(Math.max(Math.abs(dx), Math.abs(dy)) - length * (1 + Math.SQRT2)) < 200,
    uuid(arc),
  );
  const x = Math.sign(dx) * length,
    y = Math.sign(dy) * length;
  const bends: XY[] = [
    [a[0] + x, a[1] + y],
    [b[0] - x, b[1] - y],
  ];
  const distance = ([u, v]: XY) => Math.hypot(u - m[0], v - m[1]);
  const corner = distance(bends[0]) < distance(bends[1]) ? bends[0] : bends[1];
  const first = omit(arc, ['mid']);
  first[0] = 'segment';
  const last = structuredClone(first);
  set(child(first, 'end')!, corner);
  set(child(last, 'start')!, corner);
  child(last, 'uuid')![1] = quote(nativeIdentity(uuid(arc) + ':exit'));
  board.splice(board.indexOf(arc), 1, first, last);
}

// Positions refer to free bends in the pinned boards, not pad entrances,
// via centres or T branches. Trim back both legs by the same amount.
const mitres: Record<string, [number, number, number][]> = {
  'usb-c-buck-boost': [
    [107.5067, 142.32, 0.3],
    [107.5067, 133.68, 0.16],
    [150.3267, 105.575, 0.12],
    [104.075, 121.6733, 0.3],
    [167, 103.4267, 0.09],
    [185.0767, 120.1, 0.5],
    [185.0767, 108.9, 0.5],
    [142.775, 163.0733, 0.2],
    [151.225, 163.0733, 0.3],
    [150.575, 164.6267, 0.3],
    [155.9933, 139.95, 0.24],
    [110.1983, 102.76, 0.35],
    [121.905, 120.2267, 0.3],
    [127.7733, 112.92, 0.22],
    [118.095, 120.2267, 0.16],
    [127.7733, 118, 0.22],
    [110.2733, 118, 0.3],
    [112.2267, 116.73, 0.3],
  ],
  'bldc-inverter': [
    [110.4483, 102.06, 0.6],
    [164.0156, 136.8762, 0.3],
    [113.5267, 103.33, 0.3],
    [114.4483, 104.6, 0.12],
    [114.4483, 107.14, 0.25],
    ...[0, 18, 36].flatMap((step): [number, number, number][] => [
      [153.65, 118.1567 + step, 0.8],
      [153.65, 111.8433 + step, 0.8],
      [150.7146, 108.1542 + step, 0.5],
    ]),
  ],
  'battery-balancer': [279.2, 280.79, 272.79, 271.21].map((x) => [x, 107.41, 0.18]),
  'synchronous-sepic': [[178.6, 71.4, 2]],
};

function bevelBends(board: SExpr, stem: string) {
  const tracks = children(board, 'segment');
  for (const [x, y, length] of mitres[stem] ?? []) {
    const ends = tracks.flatMap((track) =>
      ['start', 'end'].flatMap((key) => {
        const tip = child(track, key)!;
        if (+tip[1] !== x || Math.abs(+tip[2] - y) > 1e-8) return [];
        const other = child(track, key === 'start' ? 'end' : 'start')!;
        const dx = +other[1] - x,
          dy = +other[2] - Number(tip[2]);
        assert.ok((!dx || !dy) && Math.abs(dx + dy) > length);
        const pt: XY = [
          Math.round((x + Math.sign(dx) * length) * 1e6),
          Math.round((y + Math.sign(dy) * length) * 1e6),
        ];
        return [{ track, tip, pt }];
      }),
    );
    assert.equal(ends.length, 2, stem + ' ' + [x, y]);
    const [a, b] = ends;
    for (const key of ['layer', 'net', 'width', 'locked'])
      assert.deepEqual(child(a.track, key), child(b.track, key));
    const link = structuredClone(a.track);
    child(link, 'uuid')![1] = quote(
      nativeIdentity(uuid(a.track) + ':bevel:' + x + ':' + y.toFixed(6)),
    );
    set(a.tip, a.pt);
    set(b.tip, b.pt);
    set(child(link, 'start')!, a.pt);
    set(child(link, 'end')!, b.pt);
    board.splice(board.indexOf(a.track) + 1, 0, link);
  }
}

// Intersect the existing diagonal and straight run directly through
// sub-width jogs. The neighbouring conductors retain their IDs.
const jogs: Record<string, [XY, XY, XY][]> = {
  'usb-c-buck-boost': [
    [
      [116.825, 120.2267],
      [116.7774, 120.2267],
      [116.825, 120.1791],
    ],
    [
      [144.725, 157.2983],
      [144.8342, 157.2983],
      [144.725, 157.4075],
    ],
  ],
  'bldc-inverter': [
    [
      [121.6762, 162.53],
      [121.6763, 162.53],
      [121.6763, 162.5301],
    ],
    [
      [122.1376, 161.2897],
      [122.1375, 161.2897],
      [122.1375, 161.2896],
    ],
  ],
  'llc-converter': [
    [
      [117.675, 88.111246],
      [117.675, 88.11],
      [117.676246, 88.11],
    ],
    [
      [110.765, 98.417062],
      [110.782328, 98.417062],
      [110.765, 98.43439],
    ],
  ],
};
function removeJogs(board: SExpr, stem: string) {
  for (const [a, b, p] of jogs[stem] ?? []) {
    const moved: SExpr[] = [];
    for (const s of children(board, 'segment')) {
      const tips = ['start', 'end']
        .map((k) => child(s, k)!)
        .filter((t) => [a, b].some(([x, y]) => +t[1] === x && +t[2] === y));
      if (tips.length === 2) board.splice(board.indexOf(s), 1);
      if (tips.length === 1) moved.push(tips[0]);
    }
    assert.equal(moved.length, 2);
    for (const t of moved) t.splice(1, 2, ...p.map(String));
  }
}

export function prepareBoardRoutes(board: SExpr, stem: string) {
  const segments = children(board, 'segment');
  for (const [[x, y], [u, v]] of junctions[stem] ?? []) {
    const ends = segments
      .flatMap((s) => [child(s, 'start')!, child(s, 'end')!])
      .filter((p) => +p[1] === x && +p[2] === y);
    assert.ok(ends.length >= 2, stem + ' junction ' + [x, y]);
    for (const p of ends) p.splice(1, 2, String(u), String(v));
  }
  if (stem === 'llc-converter') {
    // Three shoulders keep the full 0.8 mm route clear of both plated holes.
    const link = segments.find((s) => uuid(s) === '43ef36a3-e077-51ea-ae47-f2f90123046c')!;
    const points: XY[] = [
      [139270000, 82340000],
      [139580000, 82030000],
      [139970000, 82030000],
      [140120000, 81880000],
      [140250000, 81880000],
      [140420000, 81710000],
      [140740000, 81710000],
      [140950000, 81500000],
    ];
    board.splice(
      board.indexOf(link),
      1,
      ...points.slice(1).map((p, i) => {
        const part = structuredClone(link);
        set(child(part, 'start')!, points[i]);
        set(child(part, 'end')!, p);
        if (i) child(part, 'uuid')![1] = quote(nativeIdentity(uuid(link) + ':shoulder:' + i));
        return part;
      }),
    );
    // Keep the 4 mm bottom copper landing at T1, but join the incoming
    // conductor directly instead of leaving a zero-length disk.
    const landing = segments.find((s) => uuid(s) === 'd2f563df-ee80-4f91-8ad1-671908fd0274')!;
    set(child(landing, 'start')!, [131654680, 91840320]);
    set(child(landing, 'end')!, [131990000, 91505000]);
  }
  if (stem === 'active-clamp-forward') {
    const arcs = children(board, 'arc');
    assert.equal(arcs.length, 48);
    for (const a of arcs) replaceSweep(board, a);
  }
  if (stem === 'bldc-inverter') {
    // Bring the ground leg onto the existing branch, removing the 25 µm offset.
    const stub = segments.find(
      (s) => +child(s, 'start')![1] === 113.5267 && +child(s, 'end')![1] === 113.5517,
    )!;
    assert.ok(stub);
    board.splice(board.indexOf(stub), 1);
    for (const s of segments)
      for (const key of ['start', 'end']) {
        const p = child(s, key)!;
        if (+p[1] === 113.5517 && [103.33, 104.6].includes(+p[2])) p[1] = '113.5267';
      }
  }
  if (stem === 'usb-c-buck-boost') {
    // Terminate on the two In2.Cu via centres without 100 nm vertical stubs.
    for (const [x, y, vy, bend] of [
      [127.6365, 117.3733, 117.3734, 129.1883],
      [165.6249, 135.8931, 135.893, 165.4854],
    ]) {
      const via = children(board, 'via').find(
        (n) => +child(n, 'at')![1] === x && +child(n, 'at')![2] === vy,
      );
      assert.ok(via);
      for (const s of segments) {
        const a = child(s, 'start')!,
          b = child(s, 'end')!;
        if (+a[1] === x && +a[2] === y && +b[1] === x && +b[2] === vy) {
          board.splice(board.indexOf(s), 1);
          continue;
        }
        for (const tip of [a, b])
          if (+tip[2] === y && (+tip[1] === x || +tip[1] === bend)) {
            if (+tip[1] === bend) tip[1] = String(+(bend + y - vy).toFixed(4));
            tip[2] = String(vy);
          }
      }
    }
  }
  removeJogs(board, stem);
  bevelBends(board, stem);
  assert.equal(children(board, 'arc').length, 0);
  for (const s of children(board, 'segment')) {
    const [x, y] = nm(child(s, 'start')!),
      [u, v] = nm(child(s, 'end')!);
    assert.ok(
      (x !== u || y !== v) && (x === u || y === v || Math.abs(x - u) === Math.abs(y - v)),
      stem + ' ' + uuid(s),
    );
  }
}
