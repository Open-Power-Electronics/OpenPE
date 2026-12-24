import { logicBuck, indicator, mounts, type CircuitSheet } from './power-circuit-drawings';

function phase(d: CircuitSheet, index: number) {
  const phase = 'UVW'[index];
  const driver = 'U' + (4 + index),
    vb = driver + '_VB',
    ho = driver + '_HO',
    lo = driver + '_LO';
  const sw = 'PHASE_' + phase,
    sense = 'ISENSE_' + phase,
    shunt = 'LSS_' + phase;
  const c = (i: number) => 'C' + (17 + index * 5 + i);
  const r = (i: number) => 'R' + (3 + index * 3 + i);
  d.region('Phase ' + phase + ' half bridge + current sense', 16, 46, 196, 149);
  d.part(driver, 52, 90);
  d.part('D' + (index + 2), 65, 66);
  d.caption(driver, 'Reference', 3.5, -11);
  d.caption('D' + (index + 2), 'Reference', 0, 3.2);
  d.part(c(1), 28, 80, 0);
  d.wire('12V', [26, 66], [62, 66]);
  d.port('12V', 26, 66, 'left');
  d.wire('12V', [28, 66], [28, 77]);
  d.wire('12V', [52, 66], [52, 80]);
  d.wire('GND', [28, 83], [28, 134]);
  d.wire('GND', [52, 100], [52, 134]);
  d.part(c(0), 82, 74, 0);
  d.wire(vb, [68, 66], [87, 66]);
  d.port(vb, 87, 66);
  d.wire(vb, [58, 84], [72, 84], [72, 66]);
  d.wire(vb, [82, 66], [82, 71]);
  d.wire(ho, [58, 86], [112, 86]);
  d.wire(ho, [98, 86], [98, 80]);
  d.port(ho, 98, 80);
  d.wire(lo, [58, 96], [92, 96], [92, 108], [112, 108]);
  d.wire(lo, [92, 108], [92, 114]);
  d.port(lo, 92, 114);

  d.part('Q' + (1 + 2 * index), 116, 86);
  d.part('Q' + (2 + 2 * index), 116, 108);
  d.wire('VM', [118, 82], [118, 66], [174, 66]);
  d.port('VM', 174, 66);
  d.part(c(2), 145, 74, 0);
  d.part(c(3), 159, 74, 0);
  for (const x of [145, 159]) {
    d.wire('VM', [x, 66], [x, 71]);
    d.wire('GND', [x, 77], [x, 82]);
  }
  d.wire('GND', [145, 82], [159, 82], [159, 85]);
  d.rail('GND', 159, 85);
  d.wire(sw, [118, 90], [118, 104]);
  d.wire(sw, [58, 94], [142, 94]);
  d.wire(sw, [82, 77], [82, 94]);
  d.port(sw, 142, 94);

  d.part(r(0), 118, 125, 0);
  d.part(r(1), 148, 117, 90);
  d.part(r(2), 164, 107, 0);
  d.part(c(4), 164, 125, 0);
  d.wire(shunt, [118, 112], [118, 122]);
  d.wire(shunt, [108, 117], [145, 117]);
  d.port(shunt, 108, 117, 'left');
  d.rail('3V3', 164, 101);
  d.wire('3V3', [164, 101], [164, 104]);
  d.wire(sense, [151, 117], [175, 117]);
  d.wire(sense, [164, 110], [164, 122]);
  d.port(sense, 175, 117);
  d.wire('GND', [28, 134], [164, 134], [164, 128]);
  d.wire('GND', [118, 128], [118, 138]);
  d.rail('GND', 118, 138);
}

export const bldcDrawings: Record<string, (d: CircuitSheet) => void> = {
  'dc-bus.kicad_sch': bus,
  'motor-control.kicad_sch': controller,
  'motor-interface.kicad_sch': motorInterface,
  'phase-u.kicad_sch': (d) => phase(d, 0),
  'phase-v.kicad_sch': (d) => phase(d, 1),
  'phase-w.kicad_sch': (d) => phase(d, 2),
};

function bus(d: CircuitSheet) {
  d.region('DC input + 12 V gate supply', 16, 46, 202, 96);
  d.part('J1', 31, 69);
  d.part('D1', 45, 70);
  d.legend('D1', 3, -1, 3, 1, 'left');
  d.part('C1', 60, 70, 0);
  d.part('C2', 75, 70, 0);
  d.part('FB1', 106, 60);
  d.caption('FB1', 'Reference', 0, 4);
  d.caption('J1', 'Value', 0, 5);
  d.part('U2', 151, 60);
  d.part('C7', 130, 70, 0);
  d.part('C8', 174, 70, 0);
  d.wire('VM', [27, 69], [22, 69], [22, 60], [103, 60]);
  d.wire('VM', [87, 60], [87, 53]);
  d.port('VM', 87, 53);
  d.wire('GND', [27, 71], [22, 71], [22, 83], [174, 83]);
  for (const x of [45, 60, 75, 130, 174]) {
    d.wire(x < 100 ? 'VM' : x === 130 ? 'VM_F' : '12V', [x, 60], [x, 67]);
    d.wire('GND', [x, 73], [x, 83]);
  }
  d.wire('VM_F', [109, 60], [145, 60]);
  d.wire('VM_F', [120, 60], [120, 53]);
  d.port('VM_F', 120, 53);
  d.wire('GND', [151, 66], [151, 83]);
  d.wire('GND', [106, 83], [106, 87]);
  d.rail('GND', 106, 87);
  d.wire('12V', [157, 60], [187, 60]);
  d.port('12V', 187, 60);
  d.region('3.3 V logic supply', 16, 109, 152, 171);
  logicBuck(d, 66, 133, 'VM_F');
  d.region('Power LED', 161, 109, 202, 171);
  indicator(d, 181, 139, 'R16', 'D5');
  d.region('Power flags', 16, 184, 133, 209);
  for (const [i, name] of ['#FLG074', '#FLG076', '#FLG077', '#FLG078'].entries())
    d.part(name, [33, 53, 72, 90][i], 194);
  d.region('M3 mounting holes', 142, 184, 202, 209);
  mounts(d, 154, 198);
}

function motorInterface(d: CircuitSheet) {
  d.region('Motor output (J3)', 16, 46, 93, 89);
  d.part('J3', 66, 66);
  d.caption('J3', 'Value', 0, 5);
  d.region('Magnetic encoder (U7)', 102, 46, 190, 115);
  d.part('U7', 145, 80);
  d.part('C32', 117, 80, 0);
  d.wire('3V3', [145, 66], [145, 60], [117, 60], [117, 77]);
  d.wire('3V3', [129, 60], [129, 56]);
  d.rail('3V3', 129, 56);
  d.wire('GND', [145, 94], [145, 100], [117, 100], [117, 83]);
  d.wire('GND', [129, 100], [129, 104]);
  d.rail('GND', 129, 104);
  d.region('Bus voltage', 16, 102, 93, 169);
  d.part('R13', 39, 121, 0);
  d.part('R14', 39, 144, 0);
  d.part('C34', 55, 144, 0);
  d.wire('VM_F', [39, 118], [39, 113]);
  d.port('VM_F', 39, 113, 'left');
  d.wire('VM_SENSE', [39, 124], [39, 141]);
  d.wire('VM_SENSE', [39, 132], [69, 132]);
  d.wire('VM_SENSE', [55, 132], [55, 141]);
  d.port('VM_SENSE', 69, 132);
  d.wire('GND', [39, 147], [39, 154], [55, 154], [55, 147]);
  d.wire('GND', [47, 154], [47, 158]);
  d.rail('GND', 47, 158);
  d.region('NTC input', 102, 128, 190, 169);
  d.part('R15', 131, 146, 90);
  d.part('TH1', 157, 146, 90);
  d.legend('TH1', 0, -5, 0, -3);
  d.wire('3V3', [120, 146], [128, 146]);
  d.rail('3V3', 120, 146);
  d.wire('TEMP', [134, 146], [154, 146]);
  d.wire('TEMP', [144, 146], [144, 155]);
  d.port('TEMP', 144, 155);
  d.wire('GND', [160, 146], [172, 146]);
  d.rail('GND', 172, 146);
}

function controller(d: CircuitSheet) {
  d.region('Motor control (U3)', 16, 46, 192, 132);
  d.part('U3', 105, 89);
  d.part('Y1', 46, 89);
  d.legend('Y1', 0, -6, 0, -4);
  d.part('C15', 34, 101, 0);
  d.part('C16', 58, 101, 0);
  d.wire('U3_OSC_IN', [95, 77], [34, 77], [34, 98]);
  d.wire('U3_OSC_IN', [34, 89], [43, 89]);
  d.port('U3_OSC_IN', 34, 77, 'left');
  d.wire('U3_OSC_OUT', [95, 79], [58, 79], [58, 98]);
  d.wire('U3_OSC_OUT', [49, 89], [58, 89]);
  d.port('U3_OSC_OUT', 58, 79, 'left');
  d.wire('GND', [46, 93], [46, 118]);
  for (const [part, x, signal, y] of [
    ['C14', 68, 'NRST', 73],
    ['R2', 80, 'DRV_EN', 89],
    ['R1', 90, 'U3_BOOT0', 95],
  ] as const) {
    d.part(part, x, 101, 0);
    d.wire(signal, [95, y], [x, y], [x, 98]);
    d.port(signal, x, y, 'left');
  }
  for (const x of [34, 58, 68, 80, 90]) d.wire('GND', [x, 104], [x, 118]);

  for (const x of [103, 105, 107]) d.wire('3V3', [x, 67], [x, 57]);
  for (const x of [105, 107]) d.wire('GND', [x, 109], [x, 118]);
  d.wire('3V3', [103, 57], [179, 57]);
  d.wire('3V3', [125, 57], [125, 53]);
  d.rail('3V3', 125, 53);
  d.wire('GND', [34, 118], [179, 118]);
  d.wire('GND', [125, 118], [125, 123]);
  d.rail('GND', 125, 123);
  for (let i = 0; i < 5; i++) {
    const x = 139 + 10 * i;
    d.part('C' + (9 + i), x, 89, 0);
    d.wire('3V3', [x, 57], [x, 86]);
    d.wire('GND', [x, 92], [x, 118]);
  }
  d.region('SWD (J2)', 200, 46, 264, 132);
  d.part('J2', 228, 85);
  d.wire('GND', [226, 97], [226, 104], [228, 104], [228, 97]);
  d.wire('GND', [227, 104], [227, 109]);
  d.rail('GND', 227, 109);

  d.region('CAN + termination (U8)', 16, 145, 192, 215);
  d.part('U8', 54, 178);
  d.part('C33', 27, 181, 0);
  d.legend('C33', 2, 0, 2, 2, 'left');
  d.wire('3V3', [27, 178], [27, 160], [54, 160], [54, 170]);
  d.wire('3V3', [41, 160], [41, 156]);
  d.rail('3V3', 41, 156);
  d.wire('GND', [27, 184], [27, 200], [54, 200], [54, 186]);
  d.wire('GND', [41, 200], [41, 204]);
  d.rail('GND', 41, 204);
  d.part('R12', 92, 160, 90);
  d.part('SW1', 115, 160);
  d.caption('SW1', 'Value', 0, 5);
  d.wire('U8_CANH', [64, 176], [171, 176]);
  d.port('U8_CANH', 171, 176);
  d.wire('U8_CANL', [64, 180], [171, 180]);
  d.port('U8_CANL', 171, 180);
  d.wire('U8_CANH', [80, 176], [80, 160], [89, 160]);
  d.wire('U8_TERM', [95, 160], [111, 160]);
  d.wire('U8_TERM', [101, 160], [101, 153]);
  d.port('U8_TERM', 101, 153);
  d.wire('U8_CANL', [119, 158], [129, 158], [129, 180]);
  for (const [name, y] of [
    ['J4', 158],
    ['J5', 192],
  ] as const) {
    d.part(name, 157, y);
    d.legend(name, 4, -1, 4, 1, 'left');
    d.wire('U8_CANH', [140, 176], [140, y - 2], [153, y - 2]);
    d.wire('U8_CANL', [145, 180], [145, y], [153, y]);
    d.wire('GND', [153, y + 2], [150, y + 2], [150, y + 8], [157, y + 8], [157, y + 6]);
    d.wire('GND', [153, y + 8], [153, y + 11]);
    d.rail('GND', 153, y + 11);
  }

  d.region('Status LEDs', 200, 145, 264, 215);
  indicator(d, 218, 179, 'R17', 'D6', 'LED_STAT');
  indicator(d, 248, 179, 'R18', 'D7', 'LED_CAN');
}
