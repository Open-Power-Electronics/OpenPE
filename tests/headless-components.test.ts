import test from 'node:test';
import assert from 'node:assert/strict';
import { child, children, unitGraphics } from '../lib/library';
import {
  referenceTemplate,
  resolveHeadlessComponent,
  transientSupportHint,
} from '../scripts/headless-components.mjs';
import { createHeadlessProject } from '../scripts/headless-project.mjs';
import { compileInstrumentBench } from '../scripts/headless-instruments.mjs';

test('only a requested two-terminal catalog current inserts one signed series meter', async () => {
  const base = 'reference-lm2596-to220-5-buck';
  const device = {
    id: 'JLCPCB:C12345',
    mpn: 'BZX55C5V1-TR',
    manufacturer: 'Vishay Intertech',
    package: 'DO-35(DO-204AH)',
    description: 'Zener diode 5.1V 500mW',
  };
  // Test the 1=K, 2=A pin order with an in-memory two-terminal symbol.
  const { template } = await resolveHeadlessComponent(
    device,
    async () => ({ units: 1, symbol: referenceTemplate(base, 'D1', 'test').library }),
    AbortSignal.timeout(5000),
  );
  const session = createHeadlessProject({
    templates: [referenceTemplate(base, 'V1', 'src'), { kind: 'R' }, { kind: 'GND' }, template],
  });
  session.applyDesign([
    { ref: 'V1', template: 'src', x: 25.4, y: 50.8, value: '10.1', nets: { 1: 'VIN', 2: 'GND' } },
    { ref: 'R1', template: 'R', x: 50.8, y: 50.8, value: '1k', nets: { 1: 'VIN', 2: 'NODE' } },
    {
      ref: 'D1',
      template: device.id,
      x: 76.2,
      y: 50.8,
      value: device.mpn,
      nets: { 1: 'NODE', 2: 'GND' },
      fields: { MPN: device.mpn, Manufacturer: device.manufacturer },
    },
    { ref: '#PWR1', template: 'GND', x: 101.6, y: 50.8, nets: { 1: 'GND' } },
  ]);
  const bench = {
    stop: 0.0001,
    step: 5e-8,
    instruments: [{ kind: 'voltage', name: 'supply', ref: 'V1', value: 10.1 }],
  };
  const probe = { kind: 'current', ref: 'D1', name: 'stressI1' };
  const project = session.project();
  const initial = compileInstrumentBench(project, bench).deck.netlist;
  assert.doesNotMatch(initial, /vbranch/);
  const { deck, measurement } = compileInstrumentBench(project, {
    ...bench,
    stressProbes: [
      probe,
      { ...probe, name: 'stressI2', pin: '1', directed: true },
      { ...probe, name: 'stressI3', pin: '2', directed: true },
    ],
  });
  assert.equal(deck.netlist.match(/^vbranch/gm)?.length, 1);
  assert.match(deck.netlist, /^vbranch3 (n\d+) branch3 0\nX3 0 branch3 BZX5V1$/m);
  const currents = (fields: object) =>
    Object.fromEntries(Object.entries(fields).filter(([name]) => name.startsWith('stressI')));
  assert.deepEqual(currents(measurement.vectors), {
    stressI1: 'i(vbranch3)',
    stressI2: 'i(vbranch3)',
    stressI3: 'i(vbranch3)',
  });
  assert.deepEqual(currents(measurement.signs), { stressI1: 1, stressI2: 1, stressI3: -1 });
  assert.throws(
    () =>
      compileInstrumentBench(project, {
        ...bench,
        stressProbes: [{ ...probe, pin: '3', directed: true }],
      }),
    /No verified signed branch/,
  );
  assert.equal(compileInstrumentBench(project, bench).deck.netlist, initial);
});

test('a two-pin template cannot certify its own physical terminal count', async () => {
  const resistor = {
    id: 'JLCPCB:C123',
    mpn: 'WSL2512R0100FEA',
    manufacturer: 'Vishay Intertech',
    package: '2512',
    description: '10mΩ 1W Current Sense Resistor',
  };
  const resolve = (p: typeof resistor) =>
    resolveHeadlessComponent(
      p,
      async () => assert.fail('Unexpected CAD lookup'),
      AbortSignal.timeout(5000),
    );
  for (const patch of [
    { mpn: 'WSL3637R0100FEA', package: '3637', description: '10mΩ 3W Chip Resistor' },
    { mpn: '13FPR020E', manufacturer: 'Ohmite', package: 'Axial' },
    { mpn: 'LVK12R020DER', manufacturer: 'Ohmite', package: '1206' },
    { mpn: 'PBV-R010-F1-0.5', manufacturer: 'Isabellenhuette', package: 'SIP-4' },
    { package: 'SMD-10P,6x4mm' },
    { description: 'Kelvin resistor 10mΩ' },
    { description: '3-terminal 10µF ceramic capacitor' },
    { description: '四端电阻器 10mΩ' },
    { description: '22µH power inductor', package: 'SMD-3P,27.9x19.8mm' },
  ]) {
    const p = { ...resistor, ...patch };
    assert.equal(transientSupportHint(p).status, 'no_registered_binding');
    await assert.rejects(resolve(p), { code: 'UNSUPPORTED_PASSIVE_TERMINALS' });
  }
  for (const patch of [
    { mpn: 'UNKNOWN', description: '10mΩ 1W Chip Resistor' },
    { mpn: 'UNKNOWN', description: '2Ω 4W Shunt Resistor' },
    { package: '3637' },
    { manufacturer: 'Other' },
    { mpn: 'WSL2512R0100FEA-SPECIAL' },
    { mpn: 'LR2512-43R010F4', manufacturer: 'RALEC' },
    { mpn: 'LR2512H-23R010F4', manufacturer: 'RALEC' },
    { mpn: 'FMF25FPHR010-LL', manufacturer: 'Prosperity Dielectrics' },
    { mpn: '73WL7R010J', manufacturer: 'CTS Electronic Components' },
  ]) {
    const p = { ...resistor, ...patch };
    assert.equal(transientSupportHint(p).status, 'no_registered_binding');
    await assert.rejects(resolve(p), { code: 'UNVERIFIED_SHUNT_TERMINALS' });
  }
  for (const patch of [
    {},
    { mpn: '13FR010E', manufacturer: 'Ohmite', package: 'Plugin,D5.2xL14.5mm' },
    { mpn: 'CRA2512-FZ-R010ELF', manufacturer: 'BOURNS' },
    { mpn: 'FMF06FTHR010-LH', manufacturer: 'PSA(Prosperity Dielectrics)', package: '1206' },
    { mpn: 'HORS3824-5W-10mR-1%', manufacturer: 'Milliohm', package: 'SMD,4.2x6.1mm' },
  ]) {
    const p = { ...resistor, ...patch };
    assert.equal(transientSupportHint(p).status, 'binding_candidate');
    const component = await resolve(p);
    assert.equal(component.value, '0.01');
    assert.deepEqual(Object.keys(component.pins), ['1', '2']);
  }
});

test('reviewed shunts require the complete series code and the corresponding physical case', async () => {
  for (const [manufacturer, mpn, pkg, milliohms] of [
    ['Vishay Intertech', 'WSL25121L000FEA18', '2512', 1],
    ['Vishay Dale', 'WSLP2010R0100FEA', '2010', 10],
    ['Vishay', 'WSR5R0100FEA', '4527', 10],
    ['RALEC', 'LR2512-23R010F4', '2512', 10],
    ['RALEC', 'RTT05R010FTP', '0805', 10],
    ['Ever Ohms Tech', 'CR2512FR200E04R', '2512', 200],
    ['Ever Ohms Tech', 'MA452750FR010FZ', '4527', 10],
    ['YAGEO', 'RL2512FK-070R2L', '2512', 200],
    ['YAGEO', 'PE0603FRF070R05L', '0603', 50],
    ['YAGEO', 'PA2512FKE7T0R01E', '2512', 10],
    ['TA-I Tech', 'RLP25FEGR010', '2512', 10],
    ['TA-I Tech', 'RLM10FTSMR010', '0805', 10],
    ['UNI-ROYAL(Uniroyal Elec)', '25121WF100LT4E', '2512', 100],
    ['UNI-ROYAL(Uniroyal Elec)', 'MS05W2F200MT5E', '0805', 20],
    ['Walsin Tech Corp', 'WW08WR010FTL', '0805', 10],
    ['SEI(Stackpole Elec)', 'CSNL2512FT10L0', '2512', 10],
    ['PSA(Prosperity Dielectrics)', 'FMF06FTHR003-BHL', '1206', 3],
  ] as const) {
    const product = {
      id: 'JLCPCB:C123',
      manufacturer,
      mpn,
      package: pkg,
      description: `${milliohms}mΩ Resistor`,
    };
    const resolve = (p: Record<keyof typeof product, string>) =>
      resolveHeadlessComponent(
        p,
        async () => assert.fail('Unexpected CAD lookup'),
        AbortSignal.timeout(5000),
      );
    assert.equal(transientSupportHint(product).status, 'binding_candidate', mpn);
    const component = await resolve(product);
    assert.equal(Number(component.value), milliohms / 1000);
    assert.deepEqual(Object.keys(component.pins), ['1', '2']);
    for (const patch of [{ manufacturer: 'Other' }, { mpn: mpn + '-X' }, { package: '1218' }]) {
      const candidate = { ...product, ...patch };
      assert.equal(transientSupportHint(candidate).status, 'no_registered_binding', mpn);
      await assert.rejects(resolve(candidate), { code: 'UNVERIFIED_SHUNT_TERMINALS' });
    }
    await assert.rejects(resolve({ ...product, description: product.description + ' Kelvin' }), {
      code: 'UNSUPPORTED_PASSIVE_TERMINALS',
    });
  }
});

test('resistor power fractions retain the numerator and reject conflicting ratings', async () => {
  for (const [power, expected] of [
    ['1/3 W', 1 / 3],
    ['3 / 4 W', 0.75],
    ['¾W', 0.75],
    ['1/16W 62.5mW', 0.0625],
    ['1/4 Watt (250mW)', 0.25],
    ['1/0W', null],
    ['1/4W and 0.5W', null],
  ] as const) {
    const component = await resolveHeadlessComponent(
      {
        id: 'JLCPCB:C123',
        manufacturer: 'Maker',
        mpn: 'R10K',
        package: '1206',
        description: '10kΩ ' + power + ' Chip Resistor',
      },
      async () => assert.fail('Unexpected CAD lookup'),
      AbortSignal.timeout(5000),
    );
    assert.equal(component.powerRatingW, expected, power);
  }
});

test('uppercase supplier MH and MOHM give a millihenry choke and its winding resistance', async () => {
  const p = await resolveHeadlessComponent(
    {
      id: 'NextPCB:1044_1140-332K-RC',
      mpn: '1140-332K-RC',
      manufacturer: 'Bourns',
      description: 'FIXED IND 3.3MH 1.9A 773 MOHM TH',
      package: 'Radial',
    },
    async () => {
      throw Error('A passive identity has a native template');
    },
    new AbortController().signal,
  );
  assert.equal(Number(p.value), 0.0033);
  assert.equal(p.series, 0.773);
});

test('a resolved identity supplies values and pin metadata to one atomic transaction', async () => {
  const id = 'NextPCB:8475_TEST';
  const product = {
    id,
    mpn: 'TEST',
    manufacturer: 'Yageo',
    description: 'RES 4.02K OHM 1% 1/8W 0805',
    package: '0805',
  };
  const part = await resolveHeadlessComponent(
    product,
    async () => {
      throw Error('Unexpected CAD read');
    },
    new AbortController().signal,
  );
  assert.equal(part.value, '4020');
  const session = createHeadlessProject({});
  const instance = {
    ref: 'R1',
    template: id,
    value: part.value,
    x: 25.4,
    y: 25.4,
    nets: { 1: 'A', 2: 'B' },
  };
  const accepted = session.applyDesign([instance], [part.template]);
  assert.throws(() => session.applyDesign([instance]), /Unknown part template/);
  assert.equal(session.inspect().revision, accepted.revision);
});
test('a matching MPN from another manufacturer cannot inherit a reviewed controller binding', async () => {
  const product = {
    id: 'NextPCB:9190_LM2596T-ADJ',
    mpn: 'LM2596T-ADJ',
    manufacturer: 'HGSEMI',
    description: 'DC-DC converter',
    package: 'TO220-5',
  };
  await assert.rejects(
    resolveHeadlessComponent(
      product,
      async () => {
        throw Error('This component has no native KiCad symbol.');
      },
      new AbortController().signal,
    ),
    { code: 'COMPONENT_SYMBOL_UNAVAILABLE' },
  );
});

test('uppercase SI prefixes on catalog capacitors retain real capacitance and voltage ratings', async () => {
  const item = await resolveHeadlessComponent(
    {
      id: 'NextPCB:1_STORAGE',
      mpn: 'STORAGE',
      manufacturer: 'Supplier',
      description: 'CAP ALUM 10000UF 20% 63V SNAP',
      package: 'SNAP',
    },
    async () => {
      throw Error('Unexpected CAD lookup');
    },
    new AbortController().signal,
  );
  assert.equal(item.capacitanceF, 0.01);
  assert.equal(item.voltageRatingV, 63);
  assert.equal(item.polarized, true);
});

test('coincident pins of one native symbol can share a net and cannot silently short two nets', () => {
  const template = structuredClone(
    referenceTemplate('reference-lm2596-to220-5-buck', 'R1', 'stack'),
  );
  const pins = unitGraphics(template.library, 1).flatMap((unit) => children(unit, 'pin'));
  const a = child(pins[0], 'at')!,
    b = child(pins[1], 'at')!;
  b[1] = a[1];
  b[2] = a[2];
  const session = createHeadlessProject({ templates: [template] });
  const p = { ref: 'R1', template: 'stack', x: 25.4, y: 25.4, nets: { 1: 'COMMON', 2: 'COMMON' } };
  const obs = session.applyDesign([p]);
  assert.deepEqual(
    obs.pins.map((pin) => pin.net),
    ['COMMON', 'COMMON'],
  );
  assert.throws(
    () => session.applyDesign([{ ...p, nets: { 1: 'VIN', 2: 'VOUT' } }]),
    /Stacked pins/,
  );
  assert.equal(session.inspect().revision, obs.revision);
});

test('catalog inductor DCR, megaohm resistors and X7S ceramic values keep their units', async () => {
  const resolve = (mpn: string, description: string) =>
    resolveHeadlessComponent(
      { id: 'NextPCB:1_' + mpn, mpn, manufacturer: 'Test', description, package: '0805' },
      async () => {
        throw Error('Unexpected symbol lookup');
      },
      new AbortController().signal,
    );
  assert.equal((await resolve('L', 'FIXED IND 220UH 2A 79.2MOHM')).series, 0.0792);
  assert.equal((await resolve('R', 'RES 2 MOHM 1% 0805')).value, '2000000');
  const cap = await resolve('C', 'CAP CER 10UF 25V X7S');
  assert.equal(cap.value, '0.00001');
  assert.equal(cap.series, 0.01);
  assert.equal(cap.voltageRatingV, 25);
});

test('catalog subcircuits require exact manufacturer, identity and physical port correspondence', async () => {
  const { catalogModelFor, catalogPinsMatch, catalogSimulationFields } =
    await import('../lib/catalog-models');
  const part = catalogModelFor('OPA197IDBVR', 'Texas Instruments (TI)')!;
  assert.ok(part);
  assert.equal(catalogModelFor('OPA197IDBVR', 'Another manufacturer'), undefined);
  assert.equal(
    catalogPinsMatch(part, { '1': 'OUT', '2': 'V-', '3': 'IN+', '4': 'IN-', '5': 'V+' }),
    true,
  );
  assert.equal(
    catalogPinsMatch(part, { '1': 'OUT', '2': 'V-', '3': 'IN-', '4': 'IN+', '5': 'V+' }),
    false,
  );
  assert.equal(catalogSimulationFields(part)['Sim.Pins'], '3=1 4=2 5=3 2=4 1=5');
});

test('resistor manufacturer series bounds are distinct from the bench voltage', async () => {
  const { reviewedResistorRating } = await import('../scripts/headless-components.mjs');
  const shunt = reviewedResistorRating(
    { mpn: 'RSMF2JTR220', manufacturer: 'Stackpole Electronics' },
    0.22,
    2,
  );
  assert.equal(shunt?.voltageV, Math.sqrt(0.44));
  const input = reviewedResistorRating(
    { mpn: 'RN73H2BTTD1003B25', manufacturer: 'KOA' },
    100000,
    0.25,
  );
  assert.equal(input?.voltageV, Math.sqrt(25000));
  assert.equal(
    reviewedResistorRating({ mpn: 'RSMF2JTR220', manufacturer: 'Other' }, 0.22, 2),
    null,
  );
  assert.equal(
    reviewedResistorRating({ mpn: 'RSMF25JTR220', manufacturer: 'Stackpole Electronics' }, 0.22, 2),
    null,
  );
});

test('signed C and L probes retain their physical direction across an internal series resistor', () => {
  const base = 'reference-lm2596-to220-5-buck';
  for (const model of ['C', 'L']) {
    for (const [withSeries, groundFirst] of [
      [false, false],
      [true, false],
      [true, true],
    ]) {
      const session = createHeadlessProject({
        templates: [
          referenceTemplate(base, 'V1', 'src'),
          { kind: 'R' },
          referenceTemplate(base, model + '1', 'passive'),
          { kind: 'GND' },
        ],
      });
      const ref = model + '1';
      session.applyDesign([
        { ref: 'V1', template: 'src', x: 25.4, y: 50.8, value: '5', nets: { 1: 'VIN', 2: 'GND' } },
        { ref: 'R1', template: 'R', x: 50.8, y: 50.8, value: '1k', nets: { 1: 'VIN', 2: 'NODE' } },
        {
          ref,
          template: 'passive',
          x: 76.2,
          y: 50.8,
          value: model === 'C' ? '100n' : '10u',
          nets: groundFirst ? { 1: 'GND', 2: 'NODE' } : { 1: 'NODE', 2: 'GND' },
          fields: { 'OpenPE.SeriesResistance': withSeries ? '0.01' : '0' },
        },
        { ref: '#PWR1', template: 'GND', x: 101.6, y: 50.8, nets: { 1: 'GND' } },
      ]);
      const project = session.project(),
        bench = {
          stop: 0.0001,
          step: 5e-8,
          instruments: [{ kind: 'voltage', name: 'supply', ref: 'V1', value: 5 }],
        };
      const probe = { kind: 'current', ref, directed: true };
      const original = compileInstrumentBench(project, bench);
      const a = compileInstrumentBench(project, {
        ...bench,
        stressProbes: [
          { ...probe, pin: '1', name: 'stressI1' },
          { ...probe, pin: '2', name: 'stressI2' },
        ],
      });
      assert.equal(/^RSER2 /m.test(a.deck.netlist), withSeries);
      const physical = (netlist: string) =>
        netlist.split('\n').filter((l) => /^(?:RSER|[RCL][0-9])/.test(l));
      assert.deepEqual(physical(a.deck.netlist), physical(original.deck.netlist));
      const native = model === 'C' ? '@c3[i]' : 'i(l3)';
      assert.deepEqual(a.measurement.vectors, {
        ...original.measurement.vectors,
        stressI1: native,
        stressI2: native,
      });
      assert.deepEqual(a.measurement.signs, {
        ...original.measurement.signs,
        stressI1: 1,
        stressI2: -1,
      });
      assert.throws(
        () =>
          compileInstrumentBench(project, {
            ...bench,
            stressProbes: [{ ...probe, pin: '3', name: 'stressI3' }],
          }),
        /pin|terminal|No verified signed branch/i,
      );
    }
  }
});

test('grounded loads share their branch meter across a resistance schedule and capacitor', () => {
  const session = createHeadlessProject({
    templates: [
      referenceTemplate('reference-lm2596-to220-5-buck', 'V1', 'src'),
      { kind: 'R' },
      { kind: 'GND' },
    ],
  });
  session.applyDesign([
    { ref: 'V1', template: 'src', x: 25.4, y: 50.8, value: '5', nets: { 1: 'VIN', 2: 'GND' } },
    { ref: 'R1', template: 'R', x: 50.8, y: 50.8, value: '100', nets: { 1: 'VIN', 2: 'NODE' } },
    { ref: 'R2', template: 'R', x: 76.2, y: 50.8, value: '100', nets: { 1: 'NODE', 2: 'GND' } },
    { ref: '#PWR1', template: 'GND', x: 101.6, y: 50.8, nets: { 1: 'GND' } },
  ]);
  const project = session.project();
  const bench = (load: object) => ({
    stop: 0.0001,
    step: 5e-8,
    instruments: [
      { kind: 'voltage', name: 'supply', ref: 'V1', value: 5 },
      { kind: 'resistance', name: 'load', ref: 'R2', ...load },
    ],
  });
  const compile = (load: object) => compileInstrumentBench(project, bench(load));
  const pwl = [
    [0, 100],
    [20e-6, 100],
    [40e-6, 300],
    [60e-6, 300],
    [80e-6, 100],
  ];
  const dynamic = compile({ pwl, parallelF: 1e-9 });
  assert.match(dynamic.deck.netlist, /Vohmsmeter1 ohmsmeter1 0 PWL\(0 100 0.00002 100 0.00004 300/);
  assert.match(
    dynamic.deck.netlist,
    /Bmeter1 meter1 0 I=\{V\(meter1\)\/max\(1e-6,V\(ohmsmeter1\)\)\}/,
  );
  assert.match(dynamic.deck.netlist, /Cmeter1 meter1 0 1e-9/);
  assert.equal(Reflect.get(dynamic.measurement.vectors, 'loadA'), 'i(vmeter1)');
  assert.equal(Reflect.get(dynamic.measurement.signs, 'loadA'), 1);
  assert.match(compile({ value: 100, parallelF: 1e-9 }).deck.netlist, /Rmeter1 meter1 0 100/);
  assert.doesNotMatch(compile({ value: 100 }).deck.netlist, /Cmeter1|ohmsmeter1/);
  assert.throws(() => compile({ value: 100, pwl }), /Choose/);
  for (const invalid of [
    [[0, 1]],
    [
      [0, 5],
      [0, 1],
    ],
    [
      [0, 20],
      [1e-6, 0],
    ],
    [
      [0, 1],
      [1e-5, Infinity],
    ],
    [
      [0, 5],
      [0.001, 5],
    ],
    [
      [0, 5],
      [1e-5, '10'],
    ],
    [
      [0, 5],
      [1e-5, 1, 2],
    ],
    Array.from({ length: 513 }, (_, i) => [i * 1e-7, 1]),
  ])
    assert.throws(() => compile({ pwl: invalid }), /PWL|Non-finite|transitions/);
  for (const parallelF of [0, Infinity, 1e-13, 1e-2, '1n'])
    assert.throws(() => compile({ pwl, parallelF }), /capacitance|Non-finite/);
  assert.throws(() => compile({ kind: 'current', pwl }), /PWL/);
  assert.throws(() => compile({ kind: 'probe', parallelF: 1e-9 }), /capacitance/);
});
