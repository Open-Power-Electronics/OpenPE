// Build-only transcription of the pinned KiCad 5 single sheet and symbol cache.
// KiCad 10's headless schematic upgrader does not accept this legacy file.
import assert from 'node:assert/strict';
import { child, children, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { at, identity, junction, mm, signal, stroke, wire } from '../power/drawings';
import { uuid } from '../shared/kicad';

// Preserve the board-specific design limits. The current KiCad defaults
// would apply 0.2 mm clearance to a board designed with 0.127 mm.
export function sepicSettings(source: string) {
  function block(name: string) {
    const body = source.split('[' + name + ']')[1].split('[')[0];
    const values = new Map(
      body
        .trim()
        .split(/\r?\n/)
        .map((line) => line.split('=') as [string, string]),
    );
    return (key: string) => {
      const n = Number(values.get(key));
      assert.ok(Number.isFinite(n), key);
      return n;
    };
  }
  const board = block('pcbnew'),
    net = block('pcbnew/Netclasses/Default');
  return {
    meta: { version: 1 },
    schematic: {},
    board: {
      design_settings: {
        rules: {
          min_track_width: board('MinTrackWidth'),
          min_via_diameter: board('MinViaDiameter'),
          min_through_hole_diameter: board('MinViaDrill'),
          min_hole_to_hole: board('MinHoleToHole'),
          min_copper_edge_clearance: board('CopperEdgeClearance'),
          min_microvia_diameter: board('MinMicroViaDiameter'),
          min_microvia_drill: board('MinMicroViaDrill'),
        },
        track_widths: Array.from({ length: 10 }, (_, i) => board('TrackWidth' + (i + 1))),
      },
    },
    net_settings: {
      classes: [
        {
          name: 'Default',
          clearance: net('Clearance'),
          track_width: net('TrackWidth'),
          via_diameter: net('ViaDiameter'),
          via_drill: net('ViaDrill'),
          microvia_diameter: net('uViaDiameter'),
          microvia_drill: net('uViaDrill'),
          diff_pair_width: net('dPairWidth'),
          diff_pair_gap: net('dPairGap'),
          diff_pair_via_gap: net('dPairViaGap'),
        },
      ],
    },
  };
}

const mil = (x: string | number) => +mm(Number(x) * 0.0254);
const point = (tag: string, x: string | number, y: string | number) => [
  tag,
  mm(mil(x)),
  mm(mil(y)),
];
const font = (size = '50') => ['effects', ['font', point('size', size, size)]];
const fields = ['Reference', 'Value', 'Footprint', 'Datasheet'];
const types: Record<string, string> = {
  P: 'passive',
  I: 'input',
  O: 'output',
  w: 'power_out',
  W: 'power_in',
  C: 'open_collector',
};
const directions: Record<string, number> = { R: 0, U: 90, L: 180, D: 270 };

function cachedSymbols(cache: string) {
  const result = new Map<string, SExpr>();
  for (const match of cache.matchAll(/^DEF (.+)\n([\s\S]*?)^ENDDEF/gm)) {
    const [name, prefix, , offset, numbers, names, , , mode] = match[1].split(/\s+/);
    const key = name.replace(
      /^(Transistor_FET|Reference_Current|Connector_Generic|[A-Za-z]+)_/,
      '$1:',
    );
    const device = key.split(':')[1];
    const shape: SExpr = ['symbol', quote(device + '_1_1')];
    const lib: SExpr = [
      'symbol',
      quote(key),
      ...(mode === 'P' ? [['power']] : []),
      ...(numbers === 'N' ? [['pin_numbers', ['hide', 'yes']]] : []),
      ['pin_names', ['offset', mm(mil(offset))], ...(names === 'N' ? [['hide', 'yes']] : [])],
      ['exclude_from_sim', 'no'],
      ['in_bom', 'yes'],
      ['on_board', 'yes'],
      ...fields.map((f, i) => [
        'property',
        quote(f),
        quote([prefix, device, '', ''][i]),
        at(0, 0),
        ...(i > 1 ? [['hide', 'yes']] : []),
        font(),
      ]),
      shape,
    ];
    for (const row of match[2].split('\nDRAW\n')[1].split('\nENDDRAW')[0].trim().split('\n')) {
      const [k, ...a] = row.trim().split(/\s+/);
      if (k === 'X') {
        const [label, pin, x, y, len, dir, sz, ns, , , role, style] = a;
        assert.ok(types[role] && Object.hasOwn(directions, dir));
        shape.push([
          'pin',
          types[role],
          'line',
          at(mil(x), mil(y), directions[dir]),
          ['length', mm(mil(len))],
          ...(style === 'N' ? [['hide', 'yes']] : []),
          ['name', quote(label), font(ns)],
          ['number', quote(pin), font(sz)],
        ]);
        continue;
      }
      const style = (idx: number) => [
        stroke(mil(a[idx])),
        [
          'fill',
          ['type', a[idx + 1] === 'N' ? 'none' : a[idx + 1] === 'F' ? 'outline' : 'background'],
        ],
      ];
      if (k === 'P')
        shape.push([
          'polyline',
          [
            'pts',
            ...Array.from({ length: Number(a[0]) }, (_, j) =>
              point('xy', a[4 + 2 * j], a[5 + 2 * j]),
            ),
          ],
          stroke(mil(a[3])),
          [
            'fill',
            ['type', a.at(-1) === 'N' ? 'none' : a.at(-1) === 'F' ? 'outline' : 'background'],
          ],
        ]);
      else if (k === 'S')
        shape.push([
          'rectangle',
          point('start', a[0], a[1]),
          point('end', a[2], a[3]),
          ...style(6),
        ]);
      else if (k === 'C')
        shape.push(['circle', point('center', a[0], a[1]), ['radius', mm(mil(a[2]))], ...style(5)]);
      else {
        assert.equal(k, 'A');
        const theta = ((Number(a[3]) + Number(a[4])) * Math.PI) / 3600;
        shape.push([
          'arc',
          point('start', a[9], a[10]),
          point(
            'mid',
            Number(a[0]) + Number(a[2]) * Math.cos(theta),
            Number(a[1]) + Number(a[2]) * Math.sin(theta),
          ),
          point('end', a[11], a[12]),
          ...style(7),
        ]);
      }
    }
    result.set(key, lib);
  }
  assert.equal(result.size, 22);
  return result;
}

export function sepicSheet(source: string, cache: string, stem: string) {
  const libs = cachedSymbols(cache.replaceAll('\r', ''));
  const root: SExpr = [
    'kicad_sch',
    ['version', '20260101'],
    ['generator', quote('openpe')],
    identity(stem),
    ['paper', '"A4"'],
    ['lib_symbols', ...libs.values()],
  ];
  const angles: Record<string, [number, string?]> = {
    '1,0,0,-1': [0],
    '-1,0,0,1': [180],
    '0,-1,-1,0': [90],
    '0,1,1,0': [270],
    '-1,0,0,-1': [0, 'y'],
    '1,0,0,1': [0, 'x'],
    '0,-1,1,0': [90, 'x'],
  };
  const lines = source.replaceAll('\r', '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const key = stem + ':' + i;
    const row = lines[i];
    if (row === '$Comp') {
      const end = lines.indexOf('$EndComp', i);
      const [_, name, ref] = lines[i + 1].split(' ');
      const lib = libs.get(name)!;
      assert.ok(lib, name);
      const [, x, y] = lines[i + 3].split(' ');
      const [angle, mirror] = angles[lines[end - 1].trim().split(/\s+/).join(',')];
      const part: SExpr = [
        'symbol',
        ['lib_id', quote(name)],
        at(mil(x), mil(y), angle),
        ...(mirror ? [['mirror', mirror]] : []),
        ['unit', '1'],
        ['exclude_from_sim', 'no'],
        ['in_bom', 'yes'],
        ['on_board', 'yes'],
        ['dnp', 'no'],
        identity(key),
      ];
      for (const line of lines.slice(i + 4, end - 2)) {
        const m = /^F (\d+) "(.*)" ([HV])\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\w)/.exec(line);
        assert.ok(m, line);
        const [, index, value, axis, px, py, size, hidden, align] = m;
        const fx: SExpr = font(size);
        if (align !== 'C') fx.push(['justify', align === 'L' ? 'left' : 'right']);
        part.push([
          'property',
          quote(fields[+index] ?? 'Source field ' + index),
          quote(value),
          at(mil(px), mil(py), ((axis === 'H' ? 0 : 90) + angle) % 180),
          ...(+hidden ? [['hide', 'yes']] : []),
          fx,
        ]);
      }
      for (const pin of children(child(lib, 'symbol')!, 'pin')) {
        const no = val(child(pin, 'number'));
        part.push(['pin', quote(no), identity(key + ':' + no)]);
      }
      part.push([
        'instances',
        [
          'project',
          quote(stem),
          ['path', quote('/' + uuid(root)), ['reference', quote(ref)], ['unit', '1']],
        ],
      ]);
      root.push(part);
      i = end;
    } else if (row.startsWith('Wire Wire Line')) {
      const [x, y, a, b] = lines[++i].trim().split(/\s+/).map(mil);
      root.push(wire(key, x, y, a, b));
    } else if (/^(Connection|NoConn|Text Label) /.test(row)) {
      const [, , x, y] = row.trim().split(/\s+/);
      if (row.startsWith('Text')) root.push(signal(key, 'label', lines[++i], mil(x), mil(y), 1));
      else if (row.startsWith('Connection')) root.push(junction(key, mil(x), mil(y)));
      else root.push(['no_connect', point('at', x, y), identity(key)]);
    }
  }
  root.push(['sheet_instances', ['path', '"/"', ['page', '"1"']]]);
  assert.equal(children(root, 'wire').length, 191);
  return root;
}
