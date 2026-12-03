// Opt-in real-solver regression for the pinned LM2596 and LM2598 PSpice libraries.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { controllerModelSources } from '../server/reference-model-format.mjs';
import { runSimulation } from '../plugins/spice-simulation/host/spice.mjs';

const cases = [
  // TI SNVS124G, Figure 9-11: 20 V in, 5 V / 2 A out, L=32 µH, C=220 µF, ESR=50 mΩ.
  { id: 'lm2596-5', vin: 20, load: 2.5, inductance: '32u', out: 5, fixed: true },
  { id: 'reference-lm2598-adj', vin: 12, load: 10, inductance: '68u', out: 5, fixed: false },
];
for (const c of cases) {
  const model = controllerModelSources.find((m) => m.id === c.id);
  const bytes = await readFile(
    new URL(
      `../resources/example-catalog/simulation/models/${model.id}-${model.modelSha256}.lib`,
      import.meta.url,
    ),
  );
  const traces = [
    { label: 'Output', unit: 'V', vector: 'v(out)' },
    { label: 'Switch', unit: 'V', vector: 'v(sw)' },
    { label: 'Inductor', unit: 'A', vector: 'i(l1)' },
  ];
  const stop = 0.003;
  const deck = {
    modelIds: [model.id],
    compatibility: 'ps',
    stop,
    traces,
    assumptions: [],
    netlist: [
      'TI buck reference check',
      '.temp 25',
      '.options itl4=50 reltol=0.005 method=gear',
      '.include example-model-0.lib',
      '.model RECT D(Is=1u N=1.05 Rs=.02)',
      `VIN in 0 ${c.vin}`,
      ...(c.fixed
        ? ['XU in out sw 0 0 LM2596_5P0_TRANS']
        : [
            'XU in fb sw 0 del ss flag LM2598_ADJ_TRANS',
            'Rtop out fb 3090',
            'Rbot fb 0 1000',
            'Css ss 0 100n IC=3',
            'Cdelay del 0 100n',
            'Rflag out flag 4700',
          ]),
      'D1 0 sw RECT',
      'RL sw coil .04',
      `L1 coil out ${c.inductance}`,
      'RESR out cap .05',
      'COUT cap 0 220u IC=0',
      `RLOAD out 0 ${c.load}`,
      '.save v(out) v(sw) i(l1)',
      '.control',
      'set wr_singlescale',
      'set wr_vecnames',
      'set numdgt=15',
      `tran 5e-8 ${stop} 0 2e-7 uic`,
      'linearize',
      'wrdata waveforms.txt v(out) v(sw) i(l1)',
      'quit',
      '.endc',
      '.end',
      '',
    ].join('\n'),
  };
  const result = await runSimulation(deck, AbortSignal.timeout(90000), async (id) => {
    assert.equal(id, model.id);
    return bytes;
  });
  assert.ok(Math.abs(result.time.at(-1) - stop) < 1e-10);
  const [out, sw, il] = result.traces.map((t) => t.values);
  const edges = [];
  for (let i = 1; i < sw.length; i++) {
    const threshold = 0.75 * c.vin;
    if (result.time[i] < stop - 0.0005 || sw[i - 1] >= threshold || sw[i] < threshold) continue;
    edges.push(i);
  }
  assert.ok(edges.length >= 2);
  const hz = (edges.length - 1) / (result.time[edges.at(-1)] - result.time[edges[0]]);
  assert.ok(hz >= 127000 && hz <= 173000, `${model.id} switching frequency ${hz} Hz`);
  const settled = out.slice(edges[0], edges.at(-1));
  const meanV = settled.reduce((a, b) => a + b) / settled.length;
  assert.ok(Math.abs(meanV / c.out - 1) < 0.04, `${model.id} output ${meanV} V`);
  const medianPp = (values) => {
    const spans = edges
      .slice(1)
      .map((end, i) => {
        const cycle = values.slice(edges[i], end + 1);
        return Math.max(...cycle) - Math.min(...cycle);
      })
      .sort((a, b) => a - b);
    return spans[Math.floor(spans.length / 2)];
  };
  const rippleV = medianPp(out),
    rippleA = medianPp(il);
  if (c.fixed) {
    // Broad read-off bands for Figure 9-11's scope trace, not production limits.
    assert.ok(rippleV >= 0.03 && rippleV <= 0.065, `Output ripple ${rippleV} V`);
    assert.ok(rippleA >= 0.65 && rippleA <= 1.05, `Inductor ripple ${rippleA} A`);
  }
  console.log(
    JSON.stringify({
      model: model.id,
      stop,
      meanV,
      frequencyHz: hz,
      cycleRippleV: rippleV,
      cycleRippleA: rippleA,
    }),
  );
}
