import assert from 'node:assert/strict';
import { child, children, type SExpr, val } from '../../../lib/kicad/sexpr';
import { ref } from '../shared/kicad';
import type { Page } from './drawings';
import { setProperty } from './sourcing';
import models from '../../../resources/power-models-lock.json';

const sequence = (count: number) =>
  Array.from({ length: count }, (_, i) => String(i + 1)).join(' ');
type Settings = { text_variables?: Record<string, string> };
type Fields = Record<string, string>;

// The same ordered pin list covers all units of one physical device. Pins
// tied externally remain in the connectivity check even if they share a port.
function bindings(profile: string, file: string) {
  const result = new Map<string, Fields>();
  const set = (refs: string, fields: Fields) => {
    for (const id of refs.split(' ')) result.set(id, { ...result.get(id), ...fields });
  };
  const use = (refs: string, name: string, pins: string | number = 2) => {
    const ordered = typeof pins === 'string' ? pins : sequence(pins);
    set(refs, {
      'Sim.Device': 'SUBCKT',
      'Sim.Library': file,
      'Sim.Name': 'PE_' + name,
      'Sim.Pins': ordered
        .split(' ')
        .map((pin, i) => pin + '=' + (i + 1))
        .join(' '),
    });
  };
  const charge = (refs: string, voltage: number) =>
    set(refs, { 'OpenPE.InitialVoltage': String(voltage) });
  const flux = (refs: string, current: number) =>
    set(refs, { 'OpenPE.InitialCurrent': String(current) });
  const series = (refs: string, ohms: number) =>
    set(refs, { 'OpenPE.SeriesResistance': String(ohms) });
  switch (profile) {
    case 'synchronous-buck':
      use('D1 D2', 'SCHOTTKY', 'C A');
      use('Q1 Q3', 'LV_NMOS', '5 4 1');
      use('U1', 'LM5116', 21);
      charge('C5', 0);
      series('C11 C12 C13 C14', 0.028);
      series('L1', 0.027);
      series('C1', 0.085);
      break;
    case 'active-clamp-forward':
      use('D1 D3 D4 D6 D7 D8', 'SIGNAL');
      use('D2 D10', 'Z11');
      use('D5 D9', 'SCHOTTKY');
      use('Q1 Q2 Q4', 'LV_NMOS', '5 4 1');
      use('Q3', 'CLAMP_P', '1 3 4');
      use('Q5', 'NPN', 3);
      use('T1', 'PLANAR', '2 4 7 11 1 6');
      use('U1', 'ADP1074', 26);
      use('R3 R7 R11 R21 R26', 'JUMPER');
      charge('C25', 0);
      series('L1', 2);
      series('L2', 0.016);
      series('C6 C7 C8 C9 C12 C13', 0.036);
      series('C10', 0.08);
      break;
    case 'synchronous-sepic':
      use('D1', 'TVS40');
      use('D2 D3 D4', 'LED');
      use('JP1', 'OPEN');
      use('L1', 'COUPLED', 4);
      use('Q1', 'LV_NMOS', '5 4 1');
      use('Q2', 'SEPIC_P', '5 4 1');
      use('R3 R4', 'KELVIN', 4);
      use('RV1', 'EN_ADJ', '2 3');
      use('RV2', 'FB_ADJ', '2 3');
      use('RV3', 'FREQ_ADJ', '2 3');
      use('U1', 'LT8710', 21);
      use('U2 U3', 'INDICATOR');
      charge('C22', 0);
      series('C1 C7 C8', 0.012);
      series('C11 C12 C13', 0.055);
      break;
    case 'boost-pfc':
      use('D1 D2 D3', 'CLAMP', 3);
      use('D5 D6', 'SIGNAL');
      use('D15', 'FAST');
      use('D16', 'BRIDGE', 4);
      use('D17 D18 D19', 'SCHOTTKY');
      // Physical 1 = common, 2/5 = coil, 3 = NO, 4 = NC. The library takes NO first.
      use('K1 K2', 'RELAY', '3 2 1 4 5');
      use('PS1', 'AUX12', 4);
      use('Q3', 'HV_NMOS', '2 1 3');
      use('Q4 Q5 Q6', 'NPN', 3);
      use('U1', 'QUAD', 14);
      use('U2', 'OC', 5);
      use('U3', 'TC4427', '2 3 4 5 6 7');
      use('U4', 'REG_5V', '3 2 1');
      use('U5', 'HC00', 14);
      use('U6', 'AND', 5);
      // A1 has a single on-module regulator. J7.20 and J5.3 share +3V3.
      use('J7', 'REG_3V3', '18 20 19');
      use('J5', 'PFC', '1 3 5 6 7 8 9 14');
      charge('C1 C2 C6 C7 C8 C26 C29 C31 C33', 12);
      charge('C32', 5);
      charge('C34', 3.3);
      charge('C4', 2.75);
      charge('C11 C12 C17', -380);
      charge('C23 C24', 380);
      series('C23 C24', 0.15);
      series('L1', 0.65);
      break;
    case 'usb-c-buck-boost':
      use('D1 D6', 'TVS24');
      use('D4', 'Z12');
      use('D2 D3 D5', 'SCHOTTKY');
      use('D7 D8 D9', 'LED');
      use('Q1', 'PMOS', '2 1 3');
      use('Q2 Q3 Q4 Q5', 'LV_NMOS', '5 4 1');
      use('Q6', 'OUTPUT', '5 4 1');
      use('Q7', 'AUX_NMOS', '3 1 2');
      use('SW1 SW2', 'OPEN');
      use('SW3', 'ENCODER', 'A B C S1 S2');
      use('U1', 'STUSB', '2 4 6 7 8 9 10 16 18 19 21 23 24');
      use('U2', 'ESD', '1 2 3 5');
      use('U3', 'AP63203', 6);
      use('U4', 'ESP', '1 2 3 18 20 22 38 39');
      use('U5', 'LM5176', 28);
      use('U6', 'DAC', 5);
      use('U7', 'INA', '6 7 8 9 10');
      use('U8', 'GATE_BOOST', 5);
      charge('C1 C4 C6 C13 C24 C25 C26 C27 C28 C36', 15);
      charge('C2', 1.2);
      charge('C3', 2.7);
      charge('C5', -12.25);
      charge('C7', 4.5);
      charge('C8 C9 C10 C11 C12 C34 C35 C39 C40 C41', 3.3);
      charge('C14', 7.5);
      charge('C15 C16', 7.15);
      charge('C17', 1);
      charge('C18 C19', 1.5);
      charge('C22', 0.01);
      charge('C23 C29 C30 C31 C32 C33 C38', 12);
      charge('C37', 25.6);
      flux('L2', 1);
      series('L1 L2', 0.014);
      series('L3', 0.15);
      series('C28 C33', 0.04);
      break;
    case 'bldc-inverter':
      use('D1', 'TVS24');
      use('D2 D3 D4', 'SCHOTTKY');
      use('D5 D6 D7', 'LED');
      use('FB1', 'BEAD');
      use('Q1 Q2 Q3 Q4 Q5 Q6', 'LV_NMOS', '5 4 1');
      use('SW1', 'JUMPER');
      use('TH1', 'NTC10');
      use('Y1', 'XTAL', '1 3');
      use('U1', 'AP63203', 6);
      use('U2', 'REG_12V', '3 1 2');
      use('U3', 'SPWM', '1 4 5 6 8 12 13 16 18 19 20 21 22 25 27 28 29');
      use('U4 U5 U6', 'IR2104', 8);
      use('U7', 'ANGLE', '1 2 4 6 7 8');
      use('U8', 'CAN', '1 2 3 4 6 7');
      charge('C1 C2 C3 C7 C19 C20 C24 C25 C29 C30', 24);
      charge('C4', 4.5);
      charge('C5 C6 C9 C10 C11 C12 C13 C14 C32 C33', 3.3);
      charge('C8 C18 C23 C28', 12);
      charge('C17 C22 C27', 11.6);
      series('C1 C2', 0.04);
      series('L1', 0.025);
      break;
    case 'battery-balancer':
      use('D501 D502 D503 D504', 'TVS15');
      use('D601', 'Z12');
      use('Q201', 'NPN', '1 3 2');
      use('T501 T502', 'ISOLATION', 6);
      use('U201', 'BQ79616', 65);
      use('U601', 'LTC3639', '1 3 5 6 7 8 9 10 11 12 14');
      series('L601', 0.86);
      break;
    case 'llc-converter':
      use('D1 D3 D4 D5 D6 D7', 'LED');
      use('D2 D10 D17 D18', 'SIGNAL');
      use('D8 D15 D16', 'CDSOD323_T15');
      use('D9 D13', 'SCHOTTKY');
      use('D11 D12 D14', 'FAST');
      use('FB1', 'BEAD');
      use('J2', 'FAN');
      use('J3 NT1 NT2 JP1', 'JUMPER');
      use('J8', 'PTC39');
      use('TH2', 'PTC1');
      use('Q1 Q2 Q5 Q6 Q7', 'AUX_NMOS', '3 1 2');
      use('Q3', 'HV_NMOS', '2 1 3');
      use('Q4', 'PRECHARGE', '2 1 3');
      use('Q8 Q9', 'SR_MOS', '5 4 1');
      use('Q10 Q11', 'SIC', '8 1 3 2');
      use('RV1', 'DEADTIME', 3);
      use('RV2', 'FREQUENCY', 3);
      use('T1', 'ETD39', 5);
      use('U1', 'ISOBIAS', '1 2 5 7');
      use('U2', 'REG_9V', '3 2 1');
      use('U3', 'MP4541', 8);
      use('U4', 'TLV61048', 5);
      use('U5 U8', 'NCP4305', 8);
      use('U6', 'OTP', 8);
      use('U10', 'BYPASS', 8);
      use('U14', 'DUAL', 8);
      use('U7', 'TL431', 3);
      use('U9', 'OPTO', 4);
      use('U11', 'DRIVER', '1 2 3 4 5 6 9 10 11 12 13 14');
      use('U12', 'UCC25600', 8);
      use('U13', 'REF33', 3);
      charge('C1', -500);
      charge('C5', 9);
      charge('C8 C54 C_start1', 3.7);
      charge('C11 C13', 24.17);
      charge('C20 C21 C22 C23 C24', 24.25);
      charge('C12', -3.7);
      charge('C14 C17', -5);
      charge('C15 C49 C53', -24.17);
      charge('C16', -2.7);
      charge('C18 C25 C27 C31', 12);
      charge('C19', -6.4);
      charge('C26 C29', -5.4);
      charge('C28', -2.1);
      charge('C30', -1.08);
      charge('C32', 2.43);
      charge('C33', 15);
      charge('C34 C35', 325);
      charge('C36 C37', 175);
      charge('C40 C45', -14.4);
      charge('C41', -13.9);
      charge('C42', 2.5);
      charge('C43', 4);
      charge('C46', 14.4);
      charge('C47', 8.3);
      charge('C48', -2.8);
      flux('L2', 5);
      series('C_start1', 0.15);
      series('C11 C13', 0.025);
      series('C20 C21 C22 C23 C24', 0.012);
      series('L1 L3', 0.06);
      series('L2', 0.006);
      break;
    default:
      assert.fail('Unreviewed power circuit ' + profile);
  }
  return result;
}

export function bindPowerModels(
  stem: string,
  pages: Pick<Page, 'drawing'>[],
  board: SExpr,
  settings: Settings,
) {
  const { file } = models.projects[stem as keyof typeof models.projects];
  (settings.text_variables ??= {}).OPENPE_SIMULATION_MODELS = JSON.stringify([file]);
  const definitions = bindings(stem, file);
  const footprints = new Map(children(board, 'footprint').map((fp) => [ref(fp), fp]));
  const used = new Set<string>();
  for (const page of pages)
    for (const part of children(page.drawing, 'symbol')) {
      const id = ref(part);
      if (id.startsWith('#')) continue;
      const fields = definitions.get(id) ?? {};
      const excluded =
        val(child(part, 'dnp')) === 'yes' ||
        (stem === 'boost-pfc' && id === 'A1') ||
        (!fields['Sim.Name'] && /^(?:J\d|H\d|TP\d|MB\d|T1\.|TH1$|M1$|F1\.)/.test(id));
      const active = child(part, 'exclude_from_sim')!;
      assert.ok(active, id);
      active[1] = excluded ? 'yes' : 'no';
      if (excluded) {
        assert.ok(!definitions.has(id), id);
        continue;
      }
      if (definitions.has(id)) used.add(id);
      if (!fields['Sim.Name']) {
        if (/^F\d+$/.test(id)) {
          Object.assign(fields, {
            'Sim.Device': 'SUBCKT',
            'Sim.Name': id === 'F3' ? 'PE_POWER_FUSE' : 'PE_FUSE',
            'Sim.Library': file,
            'Sim.Pins': '1=1 2=2',
          });
        } else if (/^(?:[RCL]\d+|C_start1)$/.test(id)) {
          Object.assign(fields, { 'Sim.Device': id[0], 'Sim.Pins': '1=+ 2=-' });
        } else assert.match(id, /^[VI]\d+$/);
      }
      const fp = footprints.get(id);
      for (const [key, value] of Object.entries(fields)) {
        setProperty(part, key, value);
        if (fp) setProperty(fp, key, value);
      }
    }
  for (const id of definitions.keys()) assert.ok(used.has(id), id);
}
