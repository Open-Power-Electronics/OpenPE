import { packageSymbol } from './catalog-package-symbol.mjs';
import { createLibraryPart, child, children, unitGraphics, val } from '../lib/library.ts';
import {
  catalogModelFor,
  catalogPinsMatch,
  catalogSimulationFields,
  catalogModels,
} from '../lib/catalog-models.ts';
import { createPart, emptyCircuit, pinPositions } from '../lib/circuit.ts';
import { createReferenceExample, referenceExamples } from '../lib/reference-examples.ts';
import { datasheetRecord } from '../lib/example-datasheets.ts';
import { partFields } from '../lib/library.ts';
import { simulationModelDefinitions } from '../server/simulation-model-format.mjs';
import { familyMeasurementEvidence } from '../server/simulation-model-evidence.mjs';
import { parameterModels, bindParameters, parameterPackage } from '../lib/catalog-rules.ts';
import { catalogPowerWatts } from './catalog-power.mjs';

const sheets = new Map();
const records = referenceExamples.map(({ id }) => datasheetRecord(id)).filter(Boolean);
const buck = 'reference-lm2596-to220-5-buck';

// These are symbol/model families for every project. They do not enumerate saleable parts.
export function referenceTemplate(example, ref, id) {
  if (!sheets.has(example)) sheets.set(example, createReferenceExample(example).schematic);
  const sheet = sheets.get(example);
  const part = sheet.parts.find((p) => p.ref === ref);
  return { id, part, library: sheet.libraries[part.libId] };
}

export function reviewedDatasheet(product) {
  const key = product.trim().toUpperCase();
  const row = records.find((r) => r.ic.family === key);
  return row
    ? {
        ic: row.ic,
        document: row.datasheet,
        parameters: row.parameters,
        ...familyMeasurementEvidence(row.ic.family),
      }
    : null;
}

export function reviewedFamilies(query = '') {
  return [
    ...records
      .filter((r) => r.ic.family.includes(query.trim().toUpperCase()))
      .map((r) => ({
        family: r.ic.family,
        variant: r.ic.datasheet_variant,
        package: r.ic.package,
        ...familyMeasurementEvidence(r.ic.family),
      })),
    ...catalogModels
      .filter((m) => m.family.toLowerCase().includes(query.trim().toLowerCase()))
      .map((m) => ({
        family: m.family,
        variant: m.mpns.join(', '),
        source: m.source,
        modelSha256: m.modelSha256,
        ...familyMeasurementEvidence(m.family, m.id),
      })),
  ];
}

function readUnit(text, units) {
  const pattern = new RegExp(
    '(?:^|[^A-Za-z0-9.])([0-9]+(?:[.][0-9]+)?)\\s*(meg|[pPnNuUµμmkKM]?)\\s*' +
      units +
      '(?![A-Za-z])',
    'g',
  );
  const scales = {
    '': 1,
    P: 1e-12,
    p: 1e-12,
    N: 1e-9,
    n: 1e-9,
    U: 1e-6,
    u: 1e-6,
    µ: 1e-6,
    μ: 1e-6,
    m: 1e-3,
    k: 1e3,
    K: 1e3,
    M: 1e6,
    meg: 1e6,
  };
  const values = [...text.matchAll(pattern)].map((m) => Number(m[1]) * scales[m[2]]);
  return values.length && values.every((v) => v === values[0]) ? values[0] : null;
}

// The contacts on a generated R symbol cannot establish the number of
// terminals on a physical shunt. Restrict high-risk parts to reviewed
// two-terminal constructions. Package codes alone (even 2512) are insufficient.
// Series construction and package codes are documented in LIBRARIES.md.
// The first capture, when present, is the physical case or the maker's
// case code. Resolve it against the supplier package before using an R.
const rttSizes = {
  '02': '0402',
  '03': '0603',
  '05': '0805',
  '06': '1206',
  12: '1210',
  20: '2010',
  25: '2512',
};
const twoTerminalShunts = [
  [
    /^Vishay(?: Intertech| Dale)?$/i,
    /^WSL(0603|0805|1206|2010|2512|2816)(?:R\d{4}|\dL\d{3})[FGJ]E[AH](?:18)?$/,
  ],
  [
    /^Vishay(?: Intertech| Dale)?$/i,
    /^WSLP(0603|0805|1206|2010|2512)(?:R\d{4}|\dL\d{3})[FGJ]E[AH]$/,
  ],
  [/^Vishay(?: Intertech| Dale)?$/i, /^WSR5R\d{4}FEA$/, /^4527$/],
  [/^Bourns$/i, /^CRA2512-FZ-R\d{3}ELF$/, /^2512$/],
  [/^Ohmite$/i, /^1[235]FR\d{3}E?T?$/, /^(?:Plugin,D[\d.]+xL[\d.]+mm|Axial)$/i],
  // RALEC LR explicitly encodes the terminal count after the hyphen.
  [/^RALEC$/i, /^LR(1206|2010|2512|2725|2728)-2[1-5ABC]R\d{3,5}[DFGJ][124A]$/],
  [/^RALEC$/i, /^RTT(02|03|05|06|12|20|25)R\d{2,3}[DFGJ]T[HPE]$/, rttSizes],
  [/^Ever Ohms Tech$/i, /^CR(0603|0805|1206|1210|1812|2010|2512)[FJ]R\d{3}(?:P05|E04)[RZ]$/],
  [/^Ever Ohms Tech$/i, /^MA(1206|2512|2725|2728|4527)\d{2}[FJ]R\d{3}FZ$/],
  [/^Yageo$/i, /^RL(0603|0805|1206|1210|2010|2512)[FJ][RK]-(?:07|7W)0R\d{1,3}L$/],
  [/^Yageo$/i, /^PE(0603|0805|1206|2010|2512)F[RK][EFM](?:07|47|7W|7T)0R\d{1,3}[LZ]$/],
  [/^Yageo$/i, /^PA2512FK[EF]7[TW]0R\d{1,3}E$/, /^2512$/],
  [/^TA-I Tech$/i, /^RLP25[FGJ]E[CDEG]M?R\d{3}$/, /^2512$/],
  [
    /^TA-I Tech$/i,
    /^RLM(10|12|20|25)[FJ][TE][CDEGS]M?R\d{3}$/,
    {
      10: '0805',
      12: '1206',
      20: '2010',
      25: '2512',
    },
  ],
  [
    /^UNI-ROYAL\(Uniroyal Elec\)$/i,
    /^(0603|0805|1206|1210|1812|2010|2512)(?:W[A2348]|1W|07)[FJ]\d{3}[KLMN]T[45]E$/,
  ],
  [
    /^UNI-ROYAL\(Uniroyal Elec\)$/i,
    /^MS(05|06|12)(?:W2|[12]W)[FJ]\d{3}[LMN]T[45]E$/,
    {
      '05': '0805',
      '06': '1206',
      12: '2512',
    },
  ],
  [
    /^Walsin Tech Corp$/i,
    /^WW(06|08|10|12|20|25)WR\d{3}[FJ]TL$/,
    {
      '06': '0603',
      '08': '0805',
      10: '1210',
      12: '1206',
      20: '2010',
      25: '2512',
    },
  ],
  [/^SEI\(Stackpole Elec\)$/i, /^CSNL(1206|2010|2512)FT\d{1,2}L\d{1,2}$/],
  [
    /^(?:PSA\(Prosperity Dielectrics\)|Prosperity Dielectrics)$/i,
    /^FMF(05|06|25)[FGJ][TP][DFHJ]R\d{3}-(?:L(?:HL?)?|BHL)$/,
    rttSizes,
  ],
  [/^Milliohm$/i, /^HoLLR2512-[23]W-[\d.]+mR-[125]%$/i, /^2512$/],
  [/^Milliohm$/i, /^HoRS3812-3W-[\d.]+mR-[125]%$/i, /^SMD,3\.1x4\.2mm$/i],
  [/^Milliohm$/i, /^HoRS3824-5W-[\d.]+mR-[125]%$/i, /^SMD,4\.2x6\.1mm$/i],
];

function passiveTerminals(product, passive) {
  const text = [product.description, product.category, product.package].join(' ');
  if (
    /\b(?:kelvin|(?:three|four|[3-9]|[1-9]\d+)[\s-]*(?:terminal|pin|wire|lead|pad)s?)\b|(?:^|[\s,-])(?:[3-9]|[1-9]\d+)P\b|(?:三|四|[3-9])(?:端|脚|线)|开尔文/i.test(
      text,
    ) ||
    /\b(?:SIP|DIP)[ -]?(?:[3-9]|[1-9]\d+)\b/i.test(product.package) ||
    /^(?:WSL3637|1[347]FPR)/i.test(product.mpn) ||
    (/^Ohmite$/i.test(product.manufacturer) && /^LVK/i.test(product.mpn))
  )
    return {
      code: 'UNSUPPORTED_PASSIVE_TERMINALS',
      reason: 'The terminal configuration conflicts with a two-pin passive model.',
    };
  if (
    passive.ref === 'R1' &&
    (passive.value < 1 || /current[\s-]*sense|shunt|采样|分流|检流/i.test(text)) &&
    !twoTerminalShunts.some(([maker, part, packages]) => {
      if (!maker.test(product.manufacturer)) return false;
      const match = part.exec(product.mpn);
      if (!match) return false;
      if (packages instanceof RegExp) return packages.test(product.package);
      const size = packages ? packages[match[1]] : match[1];
      return Boolean(size) && product.package === size;
    })
  )
    return {
      code: 'UNVERIFIED_SHUNT_TERMINALS',
      reason:
        'No reviewed two-terminal mapping for this low-resistance or current-sense part and package.',
    };
  return null;
}

function passiveBinding(product) {
  const d = product.description ?? '';
  if (
    /array|network|dual|bridge|transformer|coupled|common.mode|trimmer|potentiometer|thermistor|varistor|current.sense amplifier/i.test(
      d,
    )
  )
    return null;
  if (/\b(?:resistors?|res)\b|电阻器/i.test(d)) {
    const value = readUnit(d, '(?:Ω|[Oo][Hh][Mm][Ss]?)');
    if (value > 0) return { ref: 'R1', value, model: 'Ideal resistor using catalog resistance' };
  }
  if (/capacitor|电容|\bCAP\b/i.test(d)) {
    const value = readUnit(d, '(?:F|[Ff][Aa][Rr][Aa][Dd][Ss]?)');
    if (value > 0) {
      if (/alum(?:inum|inium)?\b|electrolytic|铝电解/i.test(d))
        return {
          ref: 'C1',
          value,
          model: 'Polarized capacitor, family ESR approximation 50 mΩ',
          series: 0.05,
        };
      if (/ceramic|\bCAP\s+CER\b|MLCC|chip capacitor|\b(?:C0G|X[5-8][GRST])\b|陶瓷/i.test(d))
        return {
          kind: 'C',
          value,
          model: 'Ceramic capacitor, family ESR approximation 10 mΩ',
          series: 0.01,
        };
    }
  }
  if (/inductor|电感|\bIND\b/i.test(d)) {
    const value = readUnit(
      d.replace(/(\d)\s*MH\b/g, '$1 mH'),
      '(?:H|[Hh][Ee][Nn][Rr](?:[Yy]|[Ii][Ee][Ss]))',
    );
    // NextPCB's uppercase inductor DCR field uses MOHM for milliohms.
    // Explicit MΩ, megohms and resistor values retain their own SI meaning.
    const resistance = readUnit(d.replace(/(\d)\s*MOHMS?\b/g, '$1 mΩ'), '(?:Ω|[Oo][Hh][Mm][Ss]?)');
    if (value > 0)
      return {
        ref: 'L1',
        value,
        series: resistance ?? 0,
        model: resistance
          ? 'Inductor with catalog winding resistance'
          : 'Ideal inductor; winding resistance unavailable',
      };
  }
  if (
    /schottky|肖特基/i.test(d) &&
    /\b(?:SMA|SMB|SMC|SOD[- ]?(?:123|323)|DO-214[A-Z]*)\b/i.test(d + ' ' + product.package)
  )
    return { ref: 'D1', model: 'Generic single Schottky diode approximation, pin 1 cathode' };
  return null;
}

function controllerBinding(product) {
  if (!/^Texas Instruments(?:\s*\(TI\))?$/i.test(product.manufacturer)) return null;
  const mpn = product.mpn.toUpperCase().replace(/\/NOPB$/, '');
  // Accept certified electrical variants only. Orderable suffixes and alternative packages
  // must not silently select a numerically similar controller.
  return records.find(({ ic }) => {
    const exact = ic.schematic_value.toUpperCase();
    if (exact === mpn && /^(LM2596T-ADJ|LM2598T-ADJ)$/.test(exact)) return true;
    const packages = {
      LM2598: /^LM2598T-ADJ$/,
      LMR12010: /^LMR12010XMK(?:X|E)?$/,
      LM25017: /^LM25017SD(?:X|E)?$/,
      LM27761: /^LM27761DSG[RT]$/,
      TPS61046: /^TPS61046YFF[RT]$/,
      LM5001: /^LM5001MA(?:X)?$/,
      LM2735: /^LM2735YMM(?:X)?$/,
      LMR70503: /^LMR70503TM(?:X)?$/,
    };
    return packages[ic.family]?.test(mpn) ?? false;
  });
}

// Reference symbols already carry the reviewed package pin map. A supplier
// spelling must describe that same package before we reuse the symbol.
const controllerPackages = {
  LM2596: ['TO220-5', 'TO-220-5(T)'],
  LM2598: ['TO220-7'],
  LMR12010: ['TSOT-23-6', 'SOT-23-THIN-6'],
  LM25017: ['WSON-8-EP(4X4)'],
  LM27761: ['WFDFN-8-EP(2X2)', 'WSON-8-EP(2X2)'],
  TPS61046: ['DSBGA-6'],
  LMR70503: ['DSBGA-8'],
  LM2735: ['MSOP-8-EP'],
};

// Manufacturer family tables apply to any live part with the matching identity.
// The electrical working limit is bounded by both the package and rated power.
export function reviewedResistorRating(product, resistanceOhms, listedPowerW) {
  if (!(Number.isFinite(resistanceOhms) && resistanceOhms > 0)) return null;
  let row, source;
  if (['KOA', 'KOA Speer Electronics'].includes(product.manufacturer)) {
    const code = /^RN73H(1E|2A|2B|2E)[A-Z]/.exec(product.mpn)?.[1];
    row = { '1E': [0.063, 50], '2A': [0.125, 150], '2B': [0.25, 200], '2E': [0.25, 200] }[code];
    source = 'https://www.koaspeer.com/pdfs/RN73H.pdf';
  } else if (product.manufacturer === 'Stackpole Electronics') {
    const code = /^RSMF(12|1|2|3|5)[FGJ]/.exec(product.mpn)?.[1];
    row = { 12: [0.5, 250], 1: [1, 350], 2: [2, 350], 3: [3, 500], 5: [5, 1000] }[code];
    source = 'https://www.seielect.com/catalog/sei-rsf_rsmf.pdf';
  }
  if (!row) return null;
  const [standardPowerW, maximumWorkingV] = row;
  const powerW =
    Number.isFinite(listedPowerW) && listedPowerW > 0
      ? Math.min(standardPowerW, listedPowerW)
      : standardPowerW;
  return {
    powerW,
    voltageV: Math.min(maximumWorkingV, Math.sqrt(powerW * resistanceOhms)),
    source,
  };
}

export function checkedCatalogBinding(product, pins) {
  const candidate = catalogModelFor(product.mpn, product.manufacturer);
  if (!candidate) {
    const rules = parameterModels(product);
    if (!rules.length) return { model: null };
    if (!parameterPackage(product.package, pins))
      return { model: null, code: 'PACKAGE_UNVERIFIED' };
    const model = bindParameters(rules, product.parameter_model.values, pins);
    return model ? { model } : { model: null, code: 'PIN_MAP_MISMATCH' };
  }
  if (!candidate.packages.includes(product.package?.trim().toUpperCase()))
    return { model: null, code: 'PACKAGE_UNVERIFIED' };
  if (!catalogPinsMatch(candidate, pins)) return { model: null, code: 'PIN_MAP_MISMATCH' };
  return { model: candidate };
}
// This is a discovery hint. Only resolveHeadlessComponent verifies physical pins.
export function manufacturerProduct(product) {
  if (!/^Texas Instruments(?:\s*\(TI\))?$/i.test(product.manufacturer)) return null;
  const sku = product.mpn.toUpperCase(),
    known = controllerBinding(product);
  const groups = [
    [/^INA240A[1-4](?:D|PW)[RT]?$/, 'INA240'],
    [/^INA180A[1-4]IDBV[RT]$/, 'INA180'],
    [/^INA181A[1-4]IDBV[RT]$/, 'INA181'],
    [/^LM5146RGY[RT]$/, 'LM5146'],
    [/^LM4040(?:[AC]IM3X?-2\.5|CIM3X?-5\.0)\/NOPB$/, 'LM4040-N'],
    [/^LM2596T-5\.0\/NOPB$/, 'LM2596'],
    [/^TPS7A16(?:50|01)DGN[RT]?$/, 'TPS7A16'],
    [/^TPS7A4901DGN[RT]?$/, 'TPS7A49'],
    [/^TPS76301DBV[RT]$/, 'TPS763'],
    [/^TPS73201DBV[RT]$/, 'TPS732'],
  ];
  return (
    groups.find(([pattern]) => pattern.test(sku))?.[1] ??
    known?.ic.family ??
    catalogModelFor(sku, product.manufacturer)?.family ??
    null
  );
}
export function transientSupportHint(product) {
  const binding = catalogModelFor(product.mpn, product.manufacturer);
  const controller = controllerBinding(product);
  if (!binding && !controller && parameterModels(product).length)
    return { status: 'binding_candidate', origin: 'parameter_rule' };
  const primitive = !binding && !controller && passiveBinding(product);
  if (primitive) {
    const issue = passiveTerminals(product, primitive);
    if (issue) return { status: 'no_registered_binding', ...issue };
  }
  if (binding || controller || primitive)
    return {
      status: 'binding_candidate',
      origin: binding
        ? binding.bundled
          ? 'openpe_approximation'
          : 'manufacturer_file'
        : controller
          ? 'reviewed_controller'
          : 'parameter_rule',
      family: binding?.family ?? controller?.ic.family,
    };
  return { status: 'no_registered_binding', scope: 'locally registered transient models' };
}

export function componentModelReference(component) {
  const library = partFields(component.template.part)['Sim.Library'];
  if (!component.binding && !library) return null;
  const id =
    component.binding?.id ??
    (library === 'OpenPE:lm2596-adj-derived' ? 'lm2596-5' : library?.replace(/^TI:/, ''));
  const ref = simulationModelDefinitions.find((m) => m.id === id || m.file === library);
  if (!ref)
    throw Object.assign(new Error('No executable transient binding for ' + component.product.mpn), {
      code: 'UNSUPPORTED_MODEL',
    });
  return ref;
}

export async function resolveHeadlessComponent(product, readSymbol, signal) {
  const id = product.id;
  const known = controllerBinding(product);
  let template, value, model, series;
  if (known) {
    const pkg = product.package?.trim().toUpperCase();
    if (pkg !== known.ic.package && !controllerPackages[known.ic.family]?.includes(pkg))
      throw Object.assign(
        new Error('The listed package does not match the reviewed controller symbol.'),
        {
          code: 'PACKAGE_MISMATCH',
        },
      );
    template = referenceTemplate(known.example.id, known.ic.reference, id);
    model =
      known.ic.family === 'LM2596'
        ? 'OpenPE adjustable derivative of the verified fixed 5 V TI model'
        : 'Reviewed OpenPE controller binding for ' + known.ic.schematic_value;
  } else {
    // A specific model always needs the supplier symbol. Never downgrade an
    // incompatible package/pinout to a generic diode or passive template.
    const passive =
      catalogModelFor(product.mpn, product.manufacturer) || parameterModels(product).length
        ? null
        : passiveBinding(product);
    if (passive) {
      const issue = passiveTerminals(product, passive);
      if (issue) throw Object.assign(new Error(issue.reason), { code: issue.code });
      if (passive.kind === 'C') {
        const circuit = emptyCircuit();
        const part = createPart(circuit, 'C', 0, 0);
        template = { id, part, library: circuit.libraries[part.libId] };
      } else {
        template = referenceTemplate(buck, passive.ref, id);
      }
      value =
        passive.value === undefined ? undefined : String(Number(passive.value.toPrecision(12)));
      model = passive.model;
      series = passive.series;
    } else {
      let detail;
      try {
        detail = await readSymbol({ identity: id, signal });
      } catch (error) {
        if (/no native KiCad symbol|symbol unit|ambiguous symbol/i.test(error.message))
          throw Object.assign(new Error(error.message), {
            code: 'COMPONENT_SYMBOL_UNAVAILABLE',
            product,
          });
        throw error;
      }
      if (
        detail.units !== 1 &&
        !catalogModelFor(product.mpn, product.manufacturer) &&
        !parameterModels(product).length
      )
        throw Object.assign(new Error('Use a supported single-unit symbol.'), {
          code: 'COMPONENT_SYMBOL_UNAVAILABLE',
          product,
        });
      const library = packageSymbol(detail, id);
      const part = createLibraryPart(emptyCircuit(), library, 0, 0);
      template = { id, part, library };
      model = null;
    }
  }
  const definitions = unitGraphics(template.library, template.part.unit ?? 1).flatMap((unit) =>
    children(unit, 'pin'),
  );
  const pins = Object.fromEntries(
    definitions.map((pin) => [val(child(pin, 'number')), val(child(pin, 'name'))]),
  );
  const anchors = new Map();
  for (const [i, position] of pinPositions(template.part, template.library).entries()) {
    const key = position.x.toFixed(4) + ',' + position.y.toFixed(4);
    if (!anchors.has(key)) anchors.set(key, new Set());
    anchors.get(key).add(val(child(definitions[i], 'number')));
  }
  const stackedPins = [...anchors.values()].filter((p) => p.size > 1).map((p) => [...p]);
  const qualified = checkedCatalogBinding(product, pins);
  if (
    qualified.model &&
    ((qualified.model.rule && definitions.length !== Object.keys(pins).length) ||
      definitions.some((pin) => pins[val(child(pin, 'number'))] !== val(child(pin, 'name'))))
  )
    throw Object.assign(new Error('The same physical pin has conflicting terminal names.'), {
      code: 'PIN_MAP_MISMATCH',
    });
  const binding = qualified.model;
  if (binding) {
    template.part.fields = {
      ...template.part.fields,
      ...catalogSimulationFields(binding),
      'OpenPE.ModelSource': 'external',
    };
    model =
      (binding.rule
        ? 'OpenPE nominal catalog-parameter approximation '
        : binding.bundled
          ? 'OpenPE nominal datasheet approximation '
          : binding.recipe
            ? 'Adapted manufacturer SPICE model '
            : 'Pinned manufacturer SPICE model ') + binding.subcircuit;
  }
  const cap = Boolean(model?.toLowerCase().includes('capacitor'));
  const listedV = readUnit(product.description ?? '', '(?:V|[Vv]olts?)');
  const desc = product.description ?? '';
  const powerRatingW = catalogPowerWatts(desc);
  // Yageo RC-series maximum working voltages from the manufacturer's RC_L data sheet.
  const rc = /^RC(0603|0805|1206)FR-/.exec(product.mpn);
  const working =
    product.manufacturer === 'Yageo' && rc ? { '0603': 75, '0805': 150, 1206: 200 }[rc[1]] : null;
  // CRA2512-FZ 3 W working voltage follows sqrt(rated power times resistance).
  const shunt = product.manufacturer === 'Bourns' && /^CRA2512-FZ-/.test(product.mpn);
  const resistorRating = model?.includes('resistor')
    ? reviewedResistorRating(product, Number(value), powerRatingW)
    : null;
  const icMax = known?.parameters?.input_voltage_absolute_maximum?.values?.max;
  const voltageRatingV = known
    ? (icMax ?? null)
    : (binding?.voltage ??
      (listedV > 0
        ? listedV
        : (resistorRating?.voltageV ??
          working ??
          (shunt && Number(value) > 0 ? Math.sqrt(3 * Number(value)) : null))));
  const ratedPin = known
    ? Object.keys(pins).find((k) => /^(?:VIN|V_IN|IN)$/i.test(pins[k]))
    : undefined;
  return {
    template,
    product,
    pins,
    stackedPins,
    ...(qualified.code && { modelIssue: qualified.code }),
    model,
    ...familyMeasurementEvidence(known?.ic.family ?? binding?.family, binding?.id),
    value,
    series,
    voltageRatingV,
    ratedPin: ratedPin ?? binding?.roles.inputSupply,
    ratedPair: binding?.roles.ratedPair,
    groundPin:
      binding?.roles.ground ??
      (known ? Object.keys(pins).find((k) => /^(?:GND|PGND|AGND)$/i.test(pins[k])) : null),
    powerRatingW: resistorRating?.powerW ?? (powerRatingW || (shunt ? 3 : null)),
    ratingSource: resistorRating?.source ?? null,
    componentClass: /zener/i.test(desc) ? 'zener' : null,
    binding: binding
      ? {
          id: binding.id,
          source: binding.source,
          sha256: binding.modelSha256,
          pinOrder: binding.pins,
          roles: binding.roles,
          ...(binding.parameters && { parameters: binding.parameters }),
          ...(binding.recipe && {
            recipe: binding.recipe,
            inputSha256: binding.memberSha256 ?? binding.sha256,
          }),
        }
      : null,
    capacitanceF: cap ? Number(value) : null,
    polarized: model?.startsWith('Polarized') === true,
  };
}
