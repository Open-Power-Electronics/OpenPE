import { serializeCircuit, snap, type Circuit } from './circuit';
import { partFields } from './library/catalog';
import { child, children, num, parseSExpr, val, type SExpr } from './kicad/sexpr';

type Placement = [x: number, y: number, align?: 'left' | 'right'];

// Curated Home example instance fields, checked against rendered glyphs and wiring.
const homeLayouts: Record<
  string,
  Record<string, Partial<Record<'Reference' | 'Value', Placement>>>
> = {
  'emc-flyback-demo': {
    I1: { Value: [383.54, -19.05, 'right'] },
    '#PWR088': { Value: [78.74, 63.5] },
    '#PWR089': { Value: [86.36, 63.5] },
    '#PWR090': { Value: [99.06, 73.66] },
    '#PWR091': { Value: [106.68, 69.85] },
    '#PWR093': { Value: [134.62, 63.5] },
    '#PWR094': { Value: [148.59, 63.5] },
    '#PWR095': { Value: [162.56, 63.5] },
    '#PWR096': { Value: [165.1, 93.98] },
    '#PWR099': { Value: [259.08, 111.76] },
    '#PWR100': { Value: [237.49, 120.65] },
    '#PWR101': { Value: [326.39, 110.49] },
    '#PWR102': { Value: [317.5, 114.3] },
    '#PWR103': { Value: [330.2, 120.65] },
    '#PWR104': { Value: [269.24, 68.58] },
    '#PWR105': { Value: [300.99, 83.82] },
    '#PWR106': { Value: [314.96, 83.82] },
    '#PWR107': { Value: [328.93, 83.82] },
    '#PWR108': { Value: [342.9, 83.82] },
    '#PWR109': { Value: [356.87, 83.82] },
    '#PWR110': { Value: [370.84, 93.98] },
    '#PWR111': { Value: [383.54, 96.52] },
    '#PWR114': { Value: [33.02, 157.48] },
    '#PWR115': { Value: [50.8, 157.48] },
    '#PWR117': { Value: [68.58, 157.48] },
    '#PWR118': { Value: [83.82, 157.48] },
    '#PWR119': { Value: [78.74, 175.26] },
    '#PWR120': { Value: [93.98, 170.18] },
    '#PWR121': { Value: [88.9, 185.42] },
    '#PWR122': { Value: [109.22, 195.58] },
    '#PWR123': { Value: [127, 182.88] },
    '#PWR124': { Value: [142.24, 185.42] },
    '#PWR126': { Value: [203.2, 198.12] },
    '#PWR127': { Value: [238.76, 193.04] },
    '#PWR128': { Value: [254, 167.64] },
    '#PWR129': { Value: [294.64, 156.21] },
    '#PWR130': { Value: [302.26, 158.75] },
    '#PWR131': { Value: [317.5, 173.99] },
    '#PWR132': { Value: [317.5, 184.15] },
    '#PWR133': { Value: [350.52, 176.53] },
    '#PWR134': { Value: [297.18, 198.12] },
    '#PWR135': { Value: [62.23, 86.36] },
    '#PWR136': { Value: [132.08, 116.84] },
    '#PWR137': { Value: [144.78, 116.84] },
    '#PWR138': { Value: [157.48, 116.84] },
    '#PWR139': { Value: [170.18, 116.84] },
    C14: { Value: [320.04, 120.14] },
    C15: { Value: [194.31, 54.61, 'right'], Reference: [201.93, 50.8, 'right'] },
    C17: { Value: [290.83, 65.53] },
    C18: { Value: [303.53, 78.74, 'left'] },
    C19: { Value: [318.77, 77.47, 'left'] },
    C23: { Value: [322.58, 170.94] },
    C24: { Reference: [325.755, 174.07], Value: [322.58, 181.1] },
    CASE: { Value: [300.99, 113.03] },
    CHAS: { Reference: [170.18, 103.63] },
    CM1: { Value: [74.93, 35.56, 'right'], Reference: [67.31, 33.02, 'left'] },
    CM2: { Value: [69.85, 82.55] },
    CS: { Reference: [81.28, 103.63] },
    D2: { Value: [241.3, 62.23, 'left'] },
    D5: { Value: [170.18, 86.36, 'right'] },
    D6: { Value: [378.46, 86.36, 'right'] },
    DM: { Value: [128.27, 35.56, 'right'], Reference: [118.11, 38.1, 'left'] },
    DRAIN: { Reference: [55.88, 103.63] },
    GATE: { Reference: [68.58, 103.63] },
    HS: { Reference: [93.98, 103.63] },
    J1: { Reference: [22.86, 54.61] },
    J2: { Reference: [22.86, 69.85] },
    J3: { Value: [391.16, 74.93] },
    J4: { Value: [391.16, 92.71] },
    J5: { Value: [304.8, 194.31] },
    L2: { Reference: [124.46, 48.77] },
    MH1: { Reference: [330.2, 181.61] },
    MH2: { Reference: [347.98, 181.61] },
    MH3: { Reference: [365.76, 181.61] },
    MH4: { Reference: [383.54, 181.61] },
    MH5: { Reference: [284.48, 91.44] },
    PGND1: { Reference: [132.08, 103.63] },
    PGND2: { Reference: [144.78, 103.63] },
    Q1: { Reference: [243.84, 98.42, 'left'] },
    R3: { Reference: [153.67, 169.42] },
    R9: { Value: [203.2, 54.61, 'right'], Reference: [209.55, 50.8, 'right'] },
    R10: { Value: [213.995, 57.15, 'right'], Reference: [220.98, 50.8, 'right'] },
    R11: { Reference: [262.89, 101.6, 'left'], Value: [262.89, 104.14, 'left'] },
    R20: { Value: [233.68, 57.15, 'right'], Reference: [231.14, 50.8, 'right'] },
    RG: { Value: [196.85, 107.95] },
    SGND: { Reference: [157.48, 103.63] },
    U3: { Value: [236.855, 187.96, 'right'] },
    U4: { Value: [241.3, 163.83] },
    VBUS: { Reference: [106.68, 103.63] },
    VOUT: { Reference: [119.38, 103.63] },
    YPS: { Value: [341.63, 172.72] },
  },
  // Reference fields are offsets from the symbol so they follow the converter wiring.
  'reference-tps61046-bga6-boost': {
    TP1: {
      Reference: [-2.54, 1.27, 'right'],
      Value: [-2.54, 3.81, 'right'],
    },
    C2: {
      Reference: [3.81, 0, 'left'],
      Value: [3.81, 2.54, 'left'],
    },
    C3: {
      Reference: [3.81, 0, 'left'],
      Value: [3.81, 2.54, 'left'],
    },
  },
  'reference-lm2735-msop8-sepic': {
    C3: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
    L2: {
      Reference: [1.27, -1.27, 'left'],
      Value: [1.27, 1.27, 'left'],
    },
  },
  'reference-lm25017-wson8-flybuck': {
    L1: {
      Reference: [0, -7.62],
      Value: [0, -5.08],
    },
    R4: {
      Reference: [-1.27, 5.08],
      Value: [-1.27, 7.62],
    },
    C1: {
      Reference: [3.81, -7.62, 'left'],
      Value: [3.81, -5.08, 'left'],
    },
    R2: {
      Reference: [2.54, 0, 'left'],
      Value: [2.54, 2.54, 'left'],
    },
    R3: {
      Reference: [0, -7.62],
      Value: [0, -5.08],
    },
    R1: {
      Reference: [2.54, -1.27, 'left'],
      Value: [2.54, 1.27, 'left'],
    },
    C6: {
      Reference: [-5.08, -5.08, 'right'],
      Value: [-5.08, -2.54, 'right'],
    },
    D1: {
      Reference: [3.81, -6.35],
      Value: [3.81, -3.81],
    },
  },
  'reference-lm5001-soic8-boost': {
    R1: {
      Reference: [2.54, -1.27, 'left'],
      Value: [2.54, 1.27, 'left'],
    },
    R2: {
      Reference: [2.54, -1.27, 'left'],
      Value: [2.54, 1.27, 'left'],
    },
    R5: {
      Reference: [2.54, -1.27, 'left'],
      Value: [2.54, 1.27, 'left'],
    },
    R6: {
      Reference: [2.54, -1.27, 'left'],
      Value: [2.54, 1.27, 'left'],
    },
    R3: {
      Reference: [2.54, -1.27, 'left'],
      Value: [2.54, 1.27, 'left'],
    },
    C2: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
  },
  'reference-lmr12010-sot236-buck': {
    C2: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
    C4: {
      Reference: [3.81, 1.27, 'left'],
      Value: [3.81, 3.81, 'left'],
    },
  },
  'reference-lmr70503-bga8-buckboost': {
    C3: {
      Reference: [3.81, 0, 'left'],
      Value: [3.81, 2.54, 'left'],
    },
    C2: {
      Reference: [3.81, 0, 'left'],
      Value: [3.81, 2.54, 'left'],
    },
    C4: {
      Reference: [3.81, 0, 'left'],
      Value: [3.81, 2.54, 'left'],
    },
    '#PWR05': {
      Value: [3.81, 0, 'left'],
    },
  },
  'reference-lm2598-to220-7-buck': {
    R2: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
    R3: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
    R4: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
    C5: {
      Reference: [3.81, -1.27, 'left'],
      Value: [3.81, 1.27, 'left'],
    },
    C4: {
      Reference: [6.35, -1.27, 'left'],
      Value: [6.35, 1.27, 'left'],
    },
  },
};

export function placeExampleField(field: SExpr, [x, y, align]: Placement, angle: number) {
  const at = child(field, 'at');
  if (at) at.splice(1, at.length - 1, String(x), String(y), String(angle % 180));
  const effects = child(field, 'effects');
  if (effects) {
    const justify = child(effects, 'justify');
    if (justify && align) justify.splice(1, justify.length - 1, align);
    else if (justify) effects.splice(effects.indexOf(justify), 1);
    else if (align) effects.push(['justify', align]);
  }
}

export function arrangeExampleText(d: Circuit, id: string) {
  if (id.startsWith('reference-') || id === 'emc-flyback-demo') {
    const layout = homeLayouts[id];
    if (!layout) return;
    const instances = new Map(
      children(parseSExpr(serializeCircuit(d)), 'symbol').map((symbol) => [
        val(child(symbol, 'uuid')),
        symbol,
      ]),
    );
    for (const part of d.parts) {
      const pairedTerminal = id === 'reference-lmr12010-sot236-buck' && /^J[1-4]$/.test(part.ref);
      const upperTerminal = part.ref === 'J1' || part.ref === 'J3';
      const referencePulseSource =
        id.startsWith('reference-') &&
        part.ref === 'V1' &&
        partFields(part)['Sim.Type'] === 'PULSE';
      const positions = referencePulseSource
        ? { Value: [snap(part.x + 6.35), snap(part.y - 11.43), 'left'] as Placement }
        : pairedTerminal
          ? {
              Reference: [part.x + 2.54, part.y + (upperTerminal ? -7.62 : 5.08)] as Placement,
              Value: [part.x + 2.54, part.y + (upperTerminal ? -5.08 : 7.62)] as Placement,
            }
          : layout[part.ref];
      if (!positions) continue;
      part.raw ??= instances.get(part.id);
      for (const name of ['Reference', 'Value'] as const) {
        const position = positions[name];
        if (!position) continue;
        const field = children(part.raw!, 'property').find((property) => val(property) === name);
        if (!field) throw new Error(`${id}: missing ${part.ref} ${name} field.`);
        if (id.startsWith('reference-') && !referencePulseSource && !pairedTerminal) {
          const at = child(part.raw!, 'at');
          const [dx, dy, align] = position;
          placeExampleField(
            field,
            [+(num(at) + dx).toFixed(4), +(num(at, 2) + dy).toFixed(4), align],
            part.rotation,
          );
        } else placeExampleField(field, position, part.rotation);
      }
    }
    if (d.original) {
      const parts = new Map(d.parts.map((part) => [part.id, part]));
      for (let i = 0; i < d.original.length; i++) {
        const node = d.original[i];
        if (!Array.isArray(node) || node[0] !== 'symbol') continue;
        const raw = parts.get(val(child(node, 'uuid')))?.raw;
        if (raw) d.original[i] = structuredClone(raw);
      }
    }
    return;
  }
}
