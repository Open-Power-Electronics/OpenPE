import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogModels,
  catalogModelFor,
  catalogSimulationFields,
  catalogPinsMatch,
} from '../lib/catalog-models';
import { simulationModelReferenceForFile } from '../lib/simulation-models';
import {
  checkedCatalogBinding,
  componentModelReference,
  resolveHeadlessComponent,
  transientSupportHint,
} from '../scripts/headless-components.mjs';
import { downloadCatalogSource, prepareCatalogLibrary } from '../server/catalog-model-store.mjs';
import {
  familyMeasurementEvidence,
  measurementLimitsForModels,
} from '../server/simulation-model-evidence.mjs';

test('each order code has one reviewed terminal mapping and a portable file', () => {
  const keys = new Set();
  const ids = new Set();
  for (const item of catalogModels) {
    assert(!ids.has(item.id), item.id);
    ids.add(item.id);
    const file = catalogSimulationFields(item)['Sim.Library'];
    assert.deepEqual(simulationModelReferenceForFile(file), {
      id: item.id,
      file,
      sha256: item.modelSha256,
    });
    assert(item.packages.length && item.mpns.length);
    for (const mpn of item.mpns) {
      const key = item.manufacturer + '/' + mpn;
      assert(!keys.has(key), key);
      keys.add(key);
      assert.equal(catalogModelFor(mpn, item.manufacturer), item);
    }
    assert.equal(new Set(item.pins).size, item.pins.length);
    assert.deepEqual(Object.keys(item.pinNames).sort(), [...item.pins].sort());
    const pins = Object.fromEntries(item.pins.map((n) => [n, item.pinNames[n]![0]]));
    assert(catalogPinsMatch(item, pins), item.id);
    assert(!catalogPinsMatch(item, { ...pins, [item.pins[0]]: 'UNKNOWN' }), item.id);
    assert(!catalogPinsMatch(item, { ...pins, XX: 'NC' }), item.id);
    for (const pin of item.openCircuitPins ?? []) assert(item.pins.includes(pin));
    for (const n of Object.keys(item.unusedPins ?? {})) {
      assert(!item.pins.includes(n));
      assert(!catalogPinsMatch(item, { ...pins, [n]: 'OUT' }));
    }
    for (const channel of item.roles.channels ?? [item.roles]) {
      for (const pin of channel.inputs ?? []) assert(item.pins.includes(pin));
      if (channel.output) assert(item.pins.includes(channel.output));
    }
  }
});

test('right family alone cannot authorize a different package or polarity', async () => {
  const p = {
    id: 'JLCPCB:C12345',
    manufacturer: 'Texas Instruments',
    mpn: 'LM5001MAX/NOPB',
    package: 'SOIC-8',
    description: 'DC-DC converter',
  };
  const unavailable = async () => {
    throw new Error('No symbol');
  };
  const signal = new AbortController().signal;
  const controller = await resolveHeadlessComponent(p, unavailable, signal);
  assert.equal(componentModelReference(controller)?.id, 'reference-lm5001');
  await assert.rejects(
    resolveHeadlessComponent({ ...p, package: 'SOT-23-6' }, unavailable, signal),
    { code: 'PACKAGE_MISMATCH' },
  );
  const diode = {
    ...p,
    mpn: 'MBRS360T3G',
    manufacturer: 'ON Semiconductor',
    package: 'SMC',
    description: 'Schottky Diode 60V 3A SMC',
  };
  assert.equal(transientSupportHint(diode).origin, 'manufacturer_file');
  assert.equal(checkedCatalogBinding(diode, { '1': 'A', '2': 'K' }).model?.id, 'catalog-mbrs360t3');
  assert.equal(checkedCatalogBinding(diode, { '1': 'K', '2': 'A' }).code, 'PIN_MAP_MISMATCH');
  await assert.rejects(resolveHeadlessComponent(diode, unavailable, signal), /No symbol/);
});

test('NC aliases and independent channels do not authorize additional connections', () => {
  const p = { mpn: 'INA240A1PWR', manufacturer: 'Texas Instruments (TI)', package: 'TSSOP-8' };
  const pins = {
    '1': 'NC',
    '2': 'IN+',
    '3': 'IN-',
    '4': 'GND',
    '5': 'VS',
    '6': 'REF2',
    '7': 'REF1',
    '8': 'OUT',
  };
  assert.deepEqual(checkedCatalogBinding(p, pins).model?.pins, ['8', '2', '3', '7', '6', '5', '4']);
  assert.equal(checkedCatalogBinding(p, { ...pins, '1': 'FB' }).code, 'PIN_MAP_MISMATCH');
  const dual = catalogModelFor('LM358PWR', p.manufacturer)!;
  assert.deepEqual(dual.roles.channels, [
    { inputs: ['3', '2'], output: '1' },
    { inputs: ['5', '6'], output: '7' },
  ]);
  assert(!catalogModelFor('LM358APWR', p.manufacturer));
});

test('host rejects tampered inputs and cross-origin redirects before model preparation', async () => {
  const id = 'catalog-mbrs340t3';
  for (const name of [
    id,
    'catalog-lm358-pw',
    'catalog-csd19536kcs',
    'catalog-bzx55c5v1',
    'unknown',
  ])
    assert.throws(() => prepareCatalogLibrary(name, Buffer.from('test')), /digest differs/);
  const signal = new AbortController().signal;
  let requests = 0;
  await assert.rejects(
    downloadCatalogSource(id, signal, async () => {
      requests++;
      return Response.redirect('https://other.example.invalid/vendor');
    }),
    /approved manufacturer origin/,
  );
  assert.equal(requests, 1);
  await assert.rejects(
    downloadCatalogSource(id, signal, async () => new Response(new Uint8Array(128 * 1024 + 1))),
    /Oversized/,
  );
});

test('a common model does not authorize another order code, pad or package', () => {
  const manufacturer = 'Texas Instruments (TI)';
  const a = catalogModelFor('TPD1E10B06DPYR', manufacturer)!;
  const b = catalogModelFor('TPD1E10B06DYAR', manufacturer)!;
  assert.equal(a.modelSha256, b.modelSha256);
  assert.notEqual(a.id, b.id);
  const pins = { '1': '1', '2': '2' };
  const product = { mpn: a.mpns[0], manufacturer, package: a.packages[0] };
  assert.equal(checkedCatalogBinding(product, pins).model, a);
  assert.equal(
    checkedCatalogBinding({ ...product, package: b.packages[0] }, pins).code,
    'PACKAGE_UNVERIFIED',
  );
  assert.equal(checkedCatalogBinding(product, { '1': 'K', '2': 'A' }).code, 'PIN_MAP_MISMATCH');
  assert(!catalogModelFor('TPD1E10B06DPYT', manufacturer));
  assert(!catalogModelFor('IRFP460PBF', 'Infineon'));
  assert(!catalogModelFor('INA293A1IDBVR', manufacturer));
  assert(!catalogModelFor('LM358BIDR', manufacturer));
  assert.equal(catalogModelFor('LM339DR', manufacturer)?.id, 'catalog-lm339-d');
  assert(!catalogModelFor('LM339BDR', manufacturer));
  assert(!catalogModelFor('OPA320AIDBVR', manufacturer));
  assert(catalogModelFor('OPA320AQDBVRQ1', manufacturer));
  const and = catalogModelFor('SN74LVC1G11DBVR', manufacturer)!;
  const sc70 = catalogModelFor('SN74LVC1G11DCKR', manufacturer)!;
  assert.equal(and.modelSha256, sc70.modelSha256);
  assert.equal(
    checkedCatalogBinding(
      { mpn: and.mpns[0], manufacturer, package: 'SC-70-6' },
      { 1: 'A', 2: 'GND', 3: 'B', 4: 'Y', 5: 'VCC', 6: 'C' },
    ).code,
    'PACKAGE_UNVERIFIED',
  );
  const shunt = catalogModelFor('INA199A1DCKR', manufacturer)!;
  const symbol = Object.fromEntries(shunt.pins.map((p) => [p, shunt.pinNames[p]![0]]));
  assert(catalogPinsMatch(shunt, symbol));
  [symbol['4'], symbol['5']] = [symbol['5'], symbol['4']];
  assert(!catalogPinsMatch(shunt, symbol));
});

test('model limitations follow exact catalog identity and file bytes', () => {
  const device = catalogModels.find((m) => m.family === 'AMC1300')!;
  const pick = (m: typeof device) =>
    measurementLimitsForModels([{ id: m.id, sha256: m.modelSha256 }]);
  const limits = pick(device);
  assert.deepEqual(limits.map((l) => l.metric).sort(), ['accuracy', 'dielectric_strength']);
  assert.deepEqual(familyMeasurementEvidence(device.family, device.id).measurementLimits, limits);
  assert.deepEqual(pick({ ...device, modelSha256: 'changed' }), []);
  const manufacturer = 'Texas Instruments (TI)';
  const high = catalogModelFor('LM4040CIM3-5.0/NOPB', manufacturer)!;
  const low = catalogModelFor('LM4040CIM3-2.5/NOPB', manufacturer)!;
  const a = catalogModelFor('LM4040AIM3-2.5/NOPB', manufacturer)!;
  assert.equal(new Set([high, low, a].map((r) => r.modelSha256)).size, 3);
  assert(!catalogModelFor('LM4040A25IDBZR', manufacturer));
  for (const m of [high, low, a]) assert.equal(pick(m)[0].code, 'UNMODELED_THIRD_PAD');
  assert.equal(pick(catalogModelFor('LM358DR', manufacturer)!)[0].code, 'SEPARATE_CHANNEL_MODELS');
  for (const m of catalogModels.filter((m) => m.family === 'TPD1E10B06')) {
    assert.equal(pick(m)[0].modelId, m.id);
    assert.deepEqual(familyMeasurementEvidence(m.family, m.id).measurementLimits, pick(m));
  }
});

test('fixed-voltage buck keeps its own identity and the input power restriction', () => {
  const item = catalogModels.find((m) => m.id === 'catalog-lm2596-5')!;
  assert.equal(
    measurementLimitsForModels([{ id: item.id, sha256: item.modelSha256 }])[0]?.metric,
    'efficiency',
  );
  assert.deepEqual(measurementLimitsForModels([{ id: item.id, sha256: 'changed' }]), []);
});
