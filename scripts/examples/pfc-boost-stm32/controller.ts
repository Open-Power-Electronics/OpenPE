import assert from 'node:assert/strict';
import { child, children, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { ref } from '../shared/kicad';

// A1 is a plug-in assembly. J5 and J7 own the physical pins and the
// controller model. Keep a single off-board ordering reference in the BOM.
export function addPfcController(sheet: SExpr, path: string, instance: string) {
  const name = 'PFC_Boost:DKX_F103';
  const x = 186.69,
    y = 104.14;
  const rectangle = (x1: number, y1: number, x2: number, y2: number): SExpr => [
    'rectangle',
    ['start', x1.toFixed(3), y1.toFixed(3)],
    ['end', x2.toFixed(3), y2.toFixed(3)],
    ['stroke', ['width', '0.2'], ['type', 'default']],
    ['fill', ['type', 'none']],
  ];
  const body: SExpr = [
    'symbol',
    quote('DKX_F103_0_1'),
    rectangle(-16.002, 6.858, 16.002, -6.858),
    rectangle(-16.51, 2.54, -12.7, -2.54),
    rectangle(-2.54, 2.54, 2.54, -2.54),
  ];
  for (const side of [-1, 1])
    for (let i = 0; i < 20; i++) {
      const px = (i - 9.5) * 1.524,
        py = side * 4.572;
      body.push(rectangle(px - 0.4, py + 0.4, px + 0.4, py - 0.4));
    }
  const properties = (library: boolean) =>
    [
      ['Reference', library ? 'A' : 'A1', -10.16],
      ['Value', 'LCKFB-DKX-STM32F103C8T6', 10.16],
      ['Footprint', '', 0],
      ['Datasheet', '', 0],
      ['Description', 'External controller on J5 and J7, module component face down', 0],
    ].map(([key, text, dy]): SExpr => [
      'property',
      quote(String(key)),
      quote(String(text)),
      ['at', String(library ? 0 : x), String(library ? -Number(dy) : y + Number(dy)), '0'],
      ['effects', ['font', ['size', '1.27', '1.27']]],
      ...(dy ? [] : [['hide', 'yes']]),
    ]);
  child(sheet, 'lib_symbols')!.push([
    'symbol',
    quote(name),
    ['exclude_from_sim', 'yes'],
    ['in_bom', 'yes'],
    ['on_board', 'no'],
    ...properties(true),
    body,
  ]);
  sheet.push([
    'symbol',
    ['lib_id', quote(name)],
    ['at', String(x), String(y), '0'],
    ['unit', '1'],
    ['body_style', '1'],
    ['exclude_from_sim', 'yes'],
    ['in_bom', 'yes'],
    ['on_board', 'no'],
    ['in_pos_files', 'no'],
    ['dnp', 'no'],
    ['uuid', quote(instance)],
    ...properties(false),
    [
      'instances',
      [
        'project',
        quote('pfc-boost-stm32'),
        ['path', quote(path), ['reference', quote('A1')], ['unit', '1']],
      ],
    ],
  ]);
}

// C22396880, structure drawing on page 3. Count both sockets away from
// USB-C. With the module facing down, J7 follows pins 1..20 and J5 40..21.
const sockets = [
  [
    'J5',
    'GND GND 3V3 RESET PB11 PB10 PB1 PB0 PA7 PA6 PA5 PA4 PA3 PA2 PA1 PA0 PC15 PC14 PC13 VBAT',
    'GND_311V GND_311V +3V3 NC RELAY_ON_OFF RELAY_INRUSH SENSE_VIN SENSE_VOUT SENSE_IL NC NC NC NC PFC_PWM NC NC NC NC NC NC',
  ],
  [
    'J7',
    'PB12 PB13 PB14 PB15 PA8 PA9 PA10 PA11 PA12 PA15 PB3 PB4 PB5 PB6 PB7 PB8 PB9 5V GND 3V3',
    'PB12 NC NC NC NC NC NC NC NC PA15 PB3 PB4 PB5 NC NC PB8 PB9 +5V GND_311V +3V3',
  ],
] as const;

export function controllerPinout(board: SExpr) {
  const rows = ['Module,Order code,Module pin,Module signal,Socket,Socket pin,Carrier net'];
  for (const [socket, signals, nets] of sockets) {
    const connector = children(board, 'footprint').find((t) => ref(t) === socket)!;
    const origin = child(connector, 'at')!;
    assert.equal(num(origin), socket === 'J5' ? 162.21 : 177.45);
    assert.equal(num(origin, 2), 103.375);
    assert.equal(num(origin, 3), 0);
    const pads = children(connector, 'pad').filter((t) => val(t));
    assert.equal(pads.length, 20);
    const labels = signals.split(' '),
      expected = nets.split(' ');
    assert.equal(labels.length, pads.length);
    assert.equal(expected.length, pads.length);
    for (let i = 0; i < 20; i++) {
      const n = i + 1;
      const pad = pads.find((t) => val(t) === String(n))!;
      const position = child(pad, 'at')!;
      assert.ok(Math.abs(num(position, 2) - (i - 9.5) * 2.54) < 1e-6);
      const net = val(child(pad, 'net')).replace(/^\//, '');
      const connection = net.startsWith('unconnected-') ? 'NC' : net;
      assert.equal(connection, expected[i], socket + '.' + n);
      rows.push(
        ['A1', 'C22396880', socket === 'J5' ? 40 - i : n, labels[i], socket, n, connection].join(
          ',',
        ),
      );
    }
  }
  return Buffer.from(rows.join('\n') + '\n');
}
