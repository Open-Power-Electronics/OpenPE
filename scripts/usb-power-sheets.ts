import { logicBuck, indicator, mounts, type CircuitSheet } from './power-circuit-drawings';

function bridge(d: CircuitSheet) {
  d.region('Four-switch buck-boost bridge', 16, 46, 222, 122);
  // Align the centre of both capacitor banks and L2 with the two switch
  // nodes. Each bank returns straight to the ground bus below the shunt.
  for (const [i, x] of [28, 38, 48, 58, 68].entries()) {
    d.part('C' + (24 + i), x, 77, 0);
    d.part('C' + (29 + i), x + 132, 77, 0);
    d.wire('VIN', [x, 58], [x, 74]);
    d.wire('VOUT', [x + 132, 58], [x + 132, 74]);
    for (const column of [x, x + 132]) d.wire('GND', [column, 80], [column, 110]);
  }
  d.wire('VIN', [22, 58], [89, 58], [89, 62]);
  d.port('VIN', 22, 58, 'left');
  d.part('Q2', 87, 66);
  d.part('Q3', 87, 88);
  d.wire('BB_SW1', [89, 70], [89, 84]);
  d.wire('BB_SW1', [85, 77], [111, 77]);
  d.port('BB_SW1', 85, 77, 'left');
  d.part('L2', 114, 77);
  d.caption('L2', 'Reference', 0, 2.7);
  d.wire('BB_SW2', [117, 77], [146, 77]);
  d.port('BB_SW2', 146, 77);
  d.wire('BB_SW2', [139, 70], [139, 84]);
  d.part('Q5', 137, 66);
  d.part('Q4', 137, 88);
  d.wire('VOUT', [139, 62], [139, 58], [210, 58]);
  d.port('VOUT', 210, 58);
  d.wire('BB_CS', [89, 92], [89, 95], [139, 95], [139, 92]);
  d.wire('BB_CS', [114, 95], [114, 100]);
  d.wire('BB_CS', [89, 95], [81, 95]);
  d.port('BB_CS', 81, 95, 'left');
  d.part('R25', 114, 103, 0);
  d.wire('GND', [114, 106], [114, 114]);
  d.wire('GND', [28, 110], [200, 110]);
  d.rail('GND', 114, 114);
}

export const usbDrawings: Record<string, (d: CircuitSheet) => void> = {
  'usb-input.kicad_sch': input,
  'power-bridge.kicad_sch': bridge,
  'output-switch.kicad_sch': output,
  'regulation.kicad_sch': regulation,
  'digital-control.kicad_sch': digital,
  'user-interface.kicad_sch': controls,
};

function regulation(d: CircuitSheet) {
  d.region('LM5176 control (U5)', 16, 46, 177, 136);
  d.part('U5', 128, 91);
  for (const [part, x, name, y] of [
    ['R19', 34, 'BB_EN', 81],
    ['C17', 44, 'BB_SS', 83],
    ['C19', 54, 'BB_COMP', 85],
    ['R16', 76, 'BB_MODE', 87],
    ['R14', 86, 'BB_RT', 89],
    ['C20', 96, 'BB_SLOPE', 93],
  ] as const) {
    d.part(part, x, 112, 0);
    d.wire(name, [x, y], [114, y]);
    d.wire(name, [x, y], [x, 109]);
    d.port(name, x, y, 'left');
    d.wire('GND', [x, 115], [x, 124]);
  }
  d.part('R15', 65, 103, 0);
  d.part('C18', 65, 115, 0);
  d.wire('BB_COMP', [65, 85], [65, 100]);
  d.wire('BB_COMPZ', [65, 106], [65, 112]);
  d.port('BB_COMPZ', 65, 109);
  d.wire('GND', [65, 118], [65, 124]);
  d.wire('GND', [34, 124], [126, 124]);
  for (const x of [122, 124, 126]) d.wire('GND', [x, 111], [x, 124]);
  d.wire('GND', [112, 124], [112, 128]);
  d.rail('GND', 112, 128);

  d.region('Voltage sense + VCC', 186, 46, 278, 136);
  d.part('R10', 252, 61, 270);
  d.part('R11', 220, 61, 270);
  d.part('C13', 235, 70, 0);
  d.wire('VIN', [255, 61], [265, 61]);
  d.port('VIN', 265, 61);
  d.wire('BB_VINP', [223, 61], [249, 61]);
  d.wire('BB_VINP', [235, 53], [235, 67]);
  d.port('BB_VINP', 235, 53, 'left');
  d.wire('U5_BB_VISNS', [210, 61], [217, 61]);
  d.port('U5_BB_VISNS', 210, 61, 'left');
  d.wire('GND', [235, 73], [235, 76]);
  d.rail('GND', 235, 76);
  d.part('C14', 198, 96, 0);
  d.wire('BB_VCC', [198, 85], [198, 93]);
  d.port('BB_VCC', 198, 85, 'left');
  d.wire('GND', [198, 99], [198, 103]);
  d.rail('GND', 198, 103);
  d.part('R24', 245, 90, 270);
  d.part('R17', 245, 112, 270);
  d.part('C23', 224, 98, 0);
  d.part('R18', 224, 120, 0);
  d.wire('VOUT', [248, 90], [266, 90]);
  d.port('VOUT', 266, 90);
  d.wire('VOUT', [258, 90], [258, 112], [248, 112]);
  d.wire('U5_BB_VOSNS', [217, 90], [242, 90]);
  d.port('U5_BB_VOSNS', 217, 90, 'left');
  d.wire('U5_BB_VOSNS', [224, 90], [224, 95]);
  d.wire('GND', [224, 101], [224, 104]);
  d.rail('GND', 224, 104);
  d.wire('BB_FB', [217, 112], [242, 112]);
  d.port('BB_FB', 217, 112, 'left');
  d.wire('BB_FB', [224, 112], [224, 117]);
  d.wire('GND', [224, 123], [224, 127]);
  d.rail('GND', 224, 127);

  d.region('Bootstrap supplies', 16, 148, 140, 196);
  for (const i of [0, 1]) {
    const x = 42 + i * 60;
    const boot = 'BB_BOOT' + (i + 1),
      sw = 'BB_SW' + (i + 1),
      kelvin = sw + 'K';
    d.part('D' + (2 + i), x + 11, 162);
    d.caption('D' + (2 + i), 'Value', 0, 3.2);
    d.part('C' + (15 + i), x, 172, 0);
    d.part('R' + (12 + i), x + 11, 182, 270);
    d.wire(boot, [x - 4, 162], [x + 8, 162]);
    d.wire(boot, [x, 162], [x, 169]);
    d.port(boot, x - 4, 162, 'left');
    d.wire('BB_VCC', [x + 14, 162], [x + 19, 162]);
    d.port('BB_VCC', x + 19, 162);
    d.wire(kelvin, [x, 175], [x, 182]);
    d.wire(kelvin, [x - 4, 182], [x + 8, 182]);
    d.port(kelvin, x - 4, 182, 'left');
    d.wire(sw, [x + 14, 182], [x + 19, 182]);
    d.port(sw, x + 19, 182);
  }
  d.region('Current filters', 148, 148, 278, 196);
  for (const i of [0, 1]) {
    const x = 172 + i * 64;
    const a = i ? 'VOUT' : 'BB_CS',
      b = i ? 'VOUT_SH' : 'GND';
    const pos = i ? 'BB_ISP' : 'U5_BB_CSP',
      neg = i ? 'BB_ISN' : 'U5_BB_CSN';
    d.part('R' + (20 + i * 2), x, 162, 90);
    d.part('R' + (21 + i * 2), x, 182, 90);
    d.part('C' + (21 + i), x + 11, 172, 0);
    d.wire(a, [x - 10, 162], [x - 3, 162]);
    d.port(a, x - 10, 162, 'left');
    d.wire(b, [x - 10, 182], [x - 3, 182]);
    if (i) d.port(b, x - 10, 182, 'left');
    else d.rail('GND', x - 10, 182);
    d.wire(pos, [x + 3, 162], [x + 21, 162]);
    d.wire(pos, [x + 11, 162], [x + 11, 169]);
    d.port(pos, x + 21, 162);
    d.wire(neg, [x + 3, 182], [x + 21, 182]);
    d.wire(neg, [x + 11, 175], [x + 11, 182]);
    d.port(neg, x + 21, 182);
  }
}

function digital(d: CircuitSheet) {
  d.region('ESP32-S3 + reset (U4)', 16, 46, 178, 138);
  d.part('U4', 105, 93);
  d.part('R9', 49, 67, 0);
  d.part('C12', 49, 95, 0);
  d.part('SW2', 32, 75, 180);
  d.legend('SW2', 0, -4, 0, 5);
  d.part('SW1', 70, 95);
  d.caption('SW1', 'Value', 0, 3);
  d.wire('EN', [36, 75], [93, 75]);
  d.wire('EN', [49, 70], [49, 92]);
  d.wire('EN', [58, 75], [58, 69]);
  d.port('EN', 58, 69);
  d.wire('IO0', [93, 79], [66, 79], [66, 95]);
  d.port('IO0', 66, 79, 'left');
  d.wire('3V3', [49, 64], [49, 58], [161, 58]);
  d.wire('3V3', [105, 71], [105, 58]);
  d.wire('3V3', [88, 58], [88, 54]);
  d.rail('3V3', 88, 54);
  d.wire('GND', [28, 75], [23, 75], [23, 122], [161, 122]);
  d.wire('GND', [49, 98], [49, 122]);
  d.wire('GND', [74, 95], [78, 95], [78, 122]);
  d.wire('GND', [105, 115], [105, 122]);
  d.wire('GND', [88, 122], [88, 128]);
  d.rail('GND', 88, 128);
  for (const [name, x] of [
    ['C10', 146],
    ['C11', 161],
  ] as const) {
    d.part(name, x, 93, 0);
    d.wire('3V3', [x, 58], [x, 90]);
    d.wire('GND', [x, 96], [x, 122]);
  }
}

function controls(d: CircuitSheet) {
  d.region('Rotary encoder (SW3)', 16, 46, 144, 106);
  d.part('SW3', 86, 76);
  d.wire('3V3', [38, 57], [119, 57]);
  d.wire('3V3', [86, 57], [86, 53]);
  d.rail('3V3', 86, 53);
  d.wire('GND', [38, 95], [119, 95]);
  d.wire('GND', [86, 82], [86, 99]);
  d.rail('GND', 86, 99);
  for (const [i, x] of [38, 60, 119].entries()) {
    const name = ['ENC_A', 'ENC_B', 'ENC_SW'][i],
      y = i === 0 ? 74 : 78;
    d.part('R' + (35 + i), x, 66, 0);
    d.part('C' + (39 + i), x, 86, 0);
    d.wire('3V3', [x, 57], [x, 63]);
    d.wire(name, [x, 69], [x, 83]);
    d.wire('GND', [x, 89], [x, 95]);
    if (i === 2) {
      d.wire(name, [92, y], [129, y]);
      d.port(name, 129, y);
    } else {
      d.wire(name, [x - 7, y], [80, y]);
      d.port(name, x - 7, y, 'left');
    }
  }
  d.region('OLED + I²C (J3)', 152, 46, 226, 106);
  d.part('J3', 216, 77);
  d.caption('J3', 'Value', 0, 7);
  d.wire('3V3', [180, 64], [194, 64]);
  d.wire('3V3', [187, 64], [187, 57]);
  d.rail('3V3', 187, 57);
  for (const [i, name] of ['I2C_SCL', 'I2C_SDA'].entries()) {
    const x = 180 + 14 * i,
      y = 79 + 2 * i;
    d.part('R' + (38 + i), x, 70, 0);
    d.wire('3V3', [x, 64], [x, 67]);
    d.wire(name, [x, 73], [x, y]);
    d.wire(name, [167, y], [212, y]);
    d.port(name, 167, y, 'left');
  }

  d.region('Status LEDs', 16, 119, 92, 172);
  indicator(d, 36, 146, 'R41', 'D8', 'LED_PD');
  indicator(d, 72, 146, 'R42', 'D9', 'LED_OUT');
  d.region('Power flags', 100, 119, 226, 172);
  for (const [i, n] of [85, 87, 88, 89, 90, 91, 92, 93].entries())
    d.part('#FLG0' + n, 118 + (i % 4) * 30, 131 + Math.floor(i / 4) * 20);
}

function input(d: CircuitSheet) {
  d.region('USB-C input + PD', 16, 46, 242, 134);
  d.part('J1', 40, 91);
  d.part('U1', 127, 93);
  d.part('U2', 84, 107);
  d.caption('U1', 'Value', 5.5, 18);
  d.legend('U2', 5, -5, 5, -2.8);
  d.part('D1', 26, 68);
  d.legend('D1', 3, -1, 3, 1, 'left');
  d.part('R8', 79, 58, 90);
  d.part('C1', 109, 66, 0);
  d.wire('VBUS', [52, 79], [68, 79], [68, 58]);
  d.wire('VBUS', [26, 65], [26, 58], [76, 58]);
  d.wire('VBUS', [68, 69], [63, 69]);
  d.port('VBUS', 63, 69, 'left');
  d.wire('PD_VDD', [82, 58], [125, 58], [125, 75]);
  d.wire('PD_VDD', [109, 58], [109, 63]);
  d.wire('PD_VDD', [97, 58], [97, 53]);
  d.port('PD_VDD', 97, 53);
  d.wire('GND', [109, 69], [109, 73]);
  d.rail('GND', 109, 73);

  d.wire('CC1', [52, 83], [115, 83]);
  d.wire('CC1', [111, 83], [111, 85], [115, 85]);
  d.wire('CC1', [84, 83], [84, 77]);
  d.port('CC1', 84, 77);
  d.wire('CC2', [52, 85], [70, 85], [70, 89], [115, 89]);
  d.wire('CC2', [111, 89], [111, 91], [115, 91]);
  d.wire('CC2', [75, 89], [75, 95]);
  d.port('CC2', 75, 95);
  d.wire('USB_DP', [52, 93], [58, 93], [58, 107], [80, 107]);
  d.wire('USB_DP', [52, 95], [58, 95]);
  d.wire('USB_DM', [52, 89], [64, 89], [64, 109], [80, 109]);
  d.wire('USB_DM', [52, 91], [64, 91]);
  // The flow-through ESD package has two pads for each data net.
  d.wire('USB_DP', [70, 107], [70, 101]);
  d.port('USB_DP', 70, 101);
  d.wire('USB_DM', [70, 109], [70, 115]);
  d.port('USB_DM', 70, 115);
  d.wire('GND', [26, 71], [26, 122], [127, 122], [127, 111]);
  for (const x of [34, 40]) d.wire('GND', [x, 109], [x, 122]);
  d.wire('GND', [84, 113], [84, 122]);
  d.wire('GND', [100, 122], [100, 126]);
  d.rail('GND', 100, 126);

  d.part('C2', 168, 67, 0);
  d.part('C3', 150, 69, 0);
  d.wire('J1_PD_VREG12', [131, 75], [131, 55], [168, 55], [168, 64]);
  d.port('J1_PD_VREG12', 168, 55);
  d.wire('J1_PD_VREG27', [133, 75], [133, 62], [150, 62], [150, 66]);
  d.port('J1_PD_VREG27', 150, 62);
  d.wire('GND', [168, 70], [168, 75], [150, 75], [150, 72]);
  d.wire('GND', [159, 75], [159, 78]);
  d.rail('GND', 159, 78);

  d.part('R4', 168, 87, 270);
  d.part('Q1', 208, 87);
  d.part('R5', 184, 69, 90);
  d.part('C5', 201, 69, 90);
  d.legend('C5', 0, -5, 0, -3);
  d.part('R3', 188, 103, 180);
  d.part('R2', 171, 111, 90);
  d.wire('J1_PD_ENSNK', [139, 87], [165, 87]);
  d.wire('J1_PD_ENSNK', [141, 87], [141, 82]);
  d.port('J1_PD_ENSNK', 141, 82);
  d.wire('J1_PD_GATE', [171, 87], [204, 87]);
  d.wire('J1_PD_GATE', [177, 87], [177, 69], [181, 69]);
  d.wire('J1_PD_GATE', [188, 87], [188, 100]);
  d.wire('J1_PD_GATE', [193, 87], [193, 95]);
  d.port('J1_PD_GATE', 193, 95);
  d.wire('J1_PD_MILLER', [187, 69], [198, 69]);
  d.wire('J1_PD_MILLER', [192, 69], [192, 58]);
  d.port('J1_PD_MILLER', 192, 58);
  d.wire('VIN', [204, 69], [229, 69]);
  d.wire('VIN', [210, 69], [210, 83]);
  d.port('VIN', 229, 69);
  d.wire('J1_PD_DISCH', [139, 95], [155, 95], [155, 111], [168, 111]);
  d.port('J1_PD_DISCH', 155, 95);
  d.wire('VIN', [174, 111], [224, 111], [224, 69]);
  d.wire('VBUS', [188, 106], [188, 120], [210, 120], [210, 91]);
  d.wire('VBUS', [188, 120], [181, 120]);
  d.rail('VBUS', 181, 120);

  d.region('Discharge and bias', 250, 46, 316, 134);
  d.part('R1', 268, 66, 0);
  d.part('C4', 268, 86, 0);
  d.wire('VBUS', [268, 63], [268, 57]);
  d.rail('VBUS', 268, 57);
  d.wire('J1_PD_VSDISCH', [268, 69], [268, 83]);
  d.wire('J1_PD_VSDISCH', [268, 76], [278, 76]);
  d.port('J1_PD_VSDISCH', 278, 76);
  d.wire('GND', [268, 89], [268, 92]);
  d.rail('GND', 268, 92);
  d.part('R6', 268, 112, 0);
  d.part('R7', 298, 112, 0);

  d.region('3.3 V supply', 16, 147, 156, 214);
  logicBuck(d, 67, 173, 'VBUS');
  d.region('Power LED', 164, 147, 206, 214);
  indicator(d, 183, 181, 'R40', 'D7');
  d.region('M3 mounting holes', 214, 147, 316, 214);
  mounts(d, 243, 166);
}

function output(d: CircuitSheet) {
  d.region('Gate bias (U8)', 16, 46, 142, 120);
  d.part('R32', 37, 79, 90);
  d.part('U8', 67, 81);
  d.part('C36', 48, 94, 0);
  d.part('L3', 67, 62, 90);
  d.part('D5', 93, 62);
  d.caption('D5', 'Reference', 0, 3.2);
  d.part('R33', 100, 75, 0);
  d.part('R34', 100, 96, 0);
  d.part('C37', 117, 91, 0);
  d.wire('VIN', [27, 79], [34, 79]);
  d.port('VIN', 27, 79, 'left');
  d.wire('VG_IN', [40, 79], [61, 79]);
  d.wire('VG_IN', [55, 79], [55, 62], [64, 62]);
  d.wire('VG_IN', [55, 79], [55, 83], [61, 83]);
  d.wire('VG_IN', [48, 79], [48, 91]);
  d.port('VG_IN', 55, 67, 'left');
  d.wire('Q6_VG_SW', [70, 62], [90, 62]);
  d.wire('Q6_VG_SW', [73, 79], [83, 79], [83, 62]);
  d.port('Q6_VG_SW', 83, 70);
  d.wire('VGATE', [96, 62], [129, 62]);
  d.wire('VGATE', [100, 62], [100, 72]);
  d.wire('VGATE', [117, 62], [117, 88]);
  d.port('VGATE', 129, 62);
  d.wire('Q6_VG_FB', [73, 83], [100, 83]);
  d.wire('Q6_VG_FB', [100, 78], [100, 93]);
  d.port('Q6_VG_FB', 100, 83);
  for (const [x, y] of [
    [48, 97],
    [67, 87],
    [100, 99],
    [117, 94],
  ])
    d.wire('GND', [x, y], [x, 107]);
  d.wire('GND', [48, 107], [117, 107]);
  d.wire('GND', [83, 107], [83, 111]);
  d.rail('GND', 83, 111);

  d.region('Output switch + protection (Q6, Q7)', 150, 46, 302, 120);
  d.part('R29', 185, 73, 90);
  d.part('R30', 190, 84, 0);
  d.part('R31', 168, 88, 0);
  d.part('Q6', 225, 73);
  d.part('Q7', 188, 98);
  d.part('D4', 207, 83, 270);
  d.legend('D4', 3, -1, 3, 1, 'left');
  d.part('C38', 246, 99, 0);
  d.part('D6', 259, 99);
  d.legend('D6', 3, -1, 3, 1, 'left');
  d.part('J2', 282, 91);
  d.caption('J2', 'Value', 0, 5);
  d.wire('VGATE', [166, 73], [182, 73]);
  d.port('VGATE', 166, 73, 'left');
  d.wire('OUT_G', [188, 73], [221, 73]);
  d.wire('OUT_G', [190, 73], [190, 81]);
  d.wire('OUT_G', [207, 73], [207, 80]);
  d.wire('OUT_G', [204, 73], [204, 64]);
  d.port('OUT_G', 204, 64);
  d.wire('Q6_OUT_PD', [190, 87], [190, 94]);
  d.port('Q6_OUT_PD', 190, 91);
  d.wire('3V3', [168, 85], [168, 81]);
  d.rail('3V3', 168, 81);
  d.wire('OUT_OFF', [162, 98], [184, 98]);
  d.wire('OUT_OFF', [168, 91], [168, 98]);
  d.port('OUT_OFF', 162, 98, 'left');
  d.wire('VOUT_SH', [227, 56], [227, 69]);
  d.port('VOUT_SH', 227, 56);
  d.wire('OUT_P', [227, 77], [227, 91]);
  d.wire('OUT_P', [207, 86], [207, 91], [278, 91]);
  d.wire('OUT_P', [252, 91], [252, 82]);
  d.port('OUT_P', 252, 82);
  for (const x of [246, 259]) {
    d.wire('OUT_P', [x, 91], [x, 96]);
    d.wire('GND', [x, 102], [x, 108]);
  }
  d.wire('GND', [190, 102], [190, 108], [273, 108], [273, 93], [278, 93]);
  d.wire('GND', [226, 108], [226, 112]);
  d.rail('GND', 226, 112);

  d.region('Output current (R27, U7)', 16, 133, 156, 200);
  d.part('R27', 49, 146, 90);
  d.part('R28', 76, 159, 90);
  d.part('U7', 102, 165);
  d.caption('U7', 'Value', 5.5, -9);
  d.part('C35', 134, 167, 0);
  d.wire('VOUT', [33, 146], [46, 146]);
  d.port('VOUT', 33, 146, 'left');
  d.wire('VOUT_SH', [52, 146], [76, 146]);
  d.port('VOUT_SH', 76, 146);
  d.wire('VOUT_SH', [62, 146], [62, 159], [73, 159]);
  d.wire('U7_INA_VBUS', [79, 159], [94, 159]);
  d.wire('U7_INA_VBUS', [85, 159], [85, 151]);
  d.port('U7_INA_VBUS', 85, 151, 'left');
  d.wire('3V3', [102, 155], [102, 146], [134, 146], [134, 164]);
  d.wire('3V3', [118, 146], [118, 142]);
  d.rail('3V3', 118, 142);
  d.wire('GND', [102, 175], [102, 186], [134, 186], [134, 170]);
  d.wire('GND', [118, 186], [118, 190]);
  d.rail('GND', 118, 190);

  d.region('Feedback DAC (U6)', 164, 133, 302, 200);
  d.part('U6', 221, 165);
  d.part('R26', 267, 165, 90);
  d.part('C34', 181, 165, 0);
  d.wire('3V3', [181, 162], [181, 146], [221, 146], [221, 159]);
  d.wire('3V3', [200, 146], [200, 142]);
  d.rail('3V3', 200, 142);
  d.wire('GND', [181, 168], [181, 186], [221, 186], [221, 171]);
  d.wire('GND', [200, 186], [200, 190]);
  d.rail('GND', 200, 190);
  d.wire('U6_DAC_OUT', [229, 165], [264, 165]);
  d.wire('U6_DAC_OUT', [241, 165], [241, 156]);
  d.port('U6_DAC_OUT', 241, 156);
  d.wire('BB_FB', [270, 165], [284, 165]);
  d.port('BB_FB', 284, 165);
}
