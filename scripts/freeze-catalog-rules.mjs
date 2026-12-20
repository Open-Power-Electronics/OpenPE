import { logicModels } from './catalog-logic.mjs';
// Original first-order, nominal SPICE templates. No vendor code or customer
// circuit enters these files. Coefficients are numeric, per placed instance.
// Run explicitly after a rule change. Host and portable files pin these bytes.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('../resources/', import.meta.url);
const registry = new URL('catalog-models-lock.json', root);
const entries = JSON.parse(await readFile(registry)).filter((m) => !m.rule && !m.nominalLogic);
const symbols = {
  d: ['D', 'DRAIN'],
  g: ['G', 'GATE'],
  s: ['S', 'SOURCE'],
  b: ['B', 'BASE'],
  e: ['E', 'EMITTER'],
  c: ['C', 'COLLECTOR'],
  hi: [
    'V+',
    'VCC+',
    'VDD+',
    'VCC',
    'VDD',
    'VCCP',
    'VS+',
    '+VS',
    'VS',
    'VCC/VDD',
    'VDD/VCC',
    'VCC/+VS',
  ],
  lo: [
    'GND',
    'V-',
    'VCC-',
    'VSS',
    '-VSS',
    'VEE',
    'VEE-',
    'VS-',
    '-VS',
    'VSS/GND',
    'GND/VEE',
    'GND/V-',
    'V-/GND',
    'GROUND',
  ],
  pi: [
    'IN+',
    '+IN',
    'VIN+',
    '+',
    'INP',
    '+INPUT',
    'INPUT+',
    'NON-INVERTING INPUT',
    'IP',
    '+IN1',
    'IN1+',
  ],
  mi: [
    'IN-',
    '-IN',
    'VIN-',
    '-',
    'INM',
    '-INPUT',
    'INPUT-',
    'INVERTING INPUT',
    'IM',
    '-IN1',
    'IN1-',
  ],
  o: ['OUT', 'VOUT', 'OUTPUT', 'Q', 'OUT1', 'VO', 'VO1', 'VOUT1', '1OUT'],
  a: ['A', '1A', 'A1', 'INA'],
  b2: ['B', '1B', 'B1', 'INB'],
  y: ['Y', '1Y', 'Y1', 'OUT', 'Z'],
  in: ['IN', 'VIN', 'VI', 'V_IN', 'INPUT', 'VIN(INPUT)', 'IN(VIN)', 'VIN/IN'],
  en: ['EN', 'ON', 'ENABLE'],
  an: ['A', 'ANODE', 'AN', 'ANOD', 'ANO', 'V-', 'GND'],
  ca: ['K', 'C', 'CATHODE', 'KA', 'CATH', 'CAT', 'KATHODE', 'V+'],
  common: ['COM', 'COMMON'],
  opencontact: ['NO', 'N.O.'],
  closedcontact: ['NC', 'N.C.'],
  control: ['IN', 'SEL'],
  rf: ['REF', 'R', 'VREF', 'REFIN', 'REFERENCE', 'REF INPUT'],
};
const spec = {
  uvmin: [0.5, 55],
  ulimit: [1, 1000],
  iqnom: [1e-9, 0.1],
  imax: [1e-6, 30],
  vnom: [0.2, 55],
  dropv: [0.0001, 10],
  ronval: [1e-5, 200],
  vgate: [0.5, 50],
  vtval: [0.05, 12],
  cinput: [1e-13, 1e-5],
  coutp: [1e-13, 1e-5],
  hfe: [2, 2500],
  ftval: [1e4, 2e10],
  verror: [0, 0.05],
  gbval: [1000, 2e9],
  srval: [10, 1e10],
  tpd: [1e-10, 0.01],
  gainv: [0.1, 2000],
  conval: [1e-13, 1e-8],
  tonval: [1e-10, 1e-5],
  toffval: [1e-10, 1e-5],
  iknee: [1e-9, 0.01],
  head: [0.001, 2],
  iol: [1e-6, 0.5],
};
// Only complete, unambiguously channel-labelled packages can use this
// template. Every channel gets its own dynamic state and the same rails.
function addArray(name, terms, params, lines, n) {
  const logic = terms.startsWith('a '),
    nodes = ['hi', 'lo'],
    channels = [],
    calls = [];
  const local = 'OPE_CELL_' + name.replaceAll('-', '_').toUpperCase() + '_' + n;
  const assignments = Object.entries(params)
    .map(([k, v]) => k + '=' + v)
    .join(' ');
  const forward = Object.keys(params)
    .map((k) => k + '={' + k + '}')
    .join(' ');
  for (let i = 1; i <= n; i++) {
    const letter = String.fromCharCode(64 + i),
      ia = 'pa' + i,
      ib = 'mb' + i,
      out = 'out' + i;
    nodes.push(ia, ib, out);
    symbols[ia] = logic
      ? [i + 'A', 'A' + i]
      : [
          i + 'IN+',
          'IN' + i + '+',
          'IN' + letter + '+',
          '+IN' + letter,
          'IN ' + letter + '+',
          letter + 'IN+',
          '+IN' + i,
          'VIN' + letter + '+',
          'VIN' + i + '+',
        ];
    symbols[ib] = logic
      ? [i + 'B', 'B' + i]
      : [
          i + 'IN-',
          'IN' + i + '-',
          'IN' + letter + '-',
          '-IN' + letter,
          'IN ' + letter + '-',
          letter + 'IN-',
          '-IN' + i,
          'VIN' + letter + '-',
          'VIN' + i + '-',
        ];
    symbols[out] = logic
      ? [i + 'Y', 'Y' + i]
      : [
          i + 'OUT',
          'OUT' + i,
          'OUT' + letter,
          'OUT ' + letter,
          'OUTPUT' + i,
          letter + 'OUT',
          'VOUT' + letter,
          'VOUT' + i,
        ];
    channels.push({
      inputs: [String(nodes.length - 2), String(nodes.length - 1)],
      output: String(nodes.length),
    });
    calls.push('X' + i + ' ' + ia + ' ' + ib + ' hi lo ' + out + ' ' + local + ' ' + forward);
  }
  add(name + '-x' + n, nodes.join(' '), params, { inputSupply: '1', ground: '2', channels }, [
    '.subckt ' + local + ' ' + terms + ' params: ' + assignments,
    ...lines.filter((l) => !l.startsWith('Bbias ')),
    '.ends ' + local,
    ...lines.filter((l) => l.startsWith('Bbias ')),
    ...calls,
  ]);
}

function add(name, terms, params, roles, lines) {
  if (['opamp', 'cmp-open', 'cmp-push', 'and', 'nand', 'or', 'nor', 'xor'].includes(name))
    for (const n of [2, 4]) addArray(name, terms, params, lines, n);
  const ports = terms.split(' '),
    id = 'catalog-rule-' + name;
  const subcircuit = 'OPE_RULE_' + name.toUpperCase().replaceAll('-', '_');
  const file = id + '.lib';
  const keys = Object.keys(params);
  if (!keys.every((k) => spec[k] && params[k] >= spec[k][0] && params[k] <= spec[k][1]))
    throw Error('invalid default ' + id);
  const bytes = [
    '* OpenPE nominal ' + name + ' parameter rule. Limited transient approximation.',
    '.subckt ' +
      subcircuit +
      ' ' +
      terms +
      ' params: ' +
      keys.map((k) => k + '=' + params[k]).join(' '),
    ...lines,
    '.ends ' + subcircuit,
    '',
  ].join('\n');
  awaitables.push(writeFile(new URL('catalog-compact-models/' + file, root), bytes));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  entries.push({
    id,
    family: 'OpenPE ' + name,
    manufacturer: '',
    mpns: [],
    packages: [],
    source: 'OpenPE/scripts/freeze-catalog-rules.mjs',
    archive: null,
    file,
    sha256,
    modelSha256: sha256,
    subcircuit,
    pins: ports.map((_, i) => String(i + 1)),
    pinNames: Object.fromEntries(ports.map((n, i) => [i + 1, symbols[n]])),
    unusedPins: {},
    roles,
    voltage: null,
    bundled: true,
    rule: { defaults: params, bounds: Object.fromEntries(keys.map((k) => [k, spec[k]])) },
  });
}
const awaitables = [];
for (const p of [false, true]) {
  // Low-VDS conductance at the stated gate bias. Four-terminal intrinsic
  // device, bulk tied to source, explicit body diode and lumped capacitances.
  const sign = p ? '-' : '';
  add(
    p ? 'pmos' : 'nmos',
    'd g s',
    { ronval: 0.05, vtval: 2, vgate: 10, cinput: 1e-9, coutp: 1e-10, ulimit: 40 },
    { ratedPair: ['1', '3'] },
    [
      '.model omos ' +
        (p ? 'pmos' : 'nmos') +
        '(level=1 vto={' +
        sign +
        'vtval} kp={1/(ronval*(vgate-vtval))} lambda=0.001)',
      '.model obody d(is=1e-12 n=1.15 rs={ronval})',
      'Mcore d g s s omos w=1u l=1u',
      'Dbody ' + (p ? 'd s' : 's d') + ' obody',
      'Cin g s {cinput}',
      'Cout d s {coutp}',
      'Rgs g s 1e10',
    ],
  );
  add(p ? 'pnp' : 'npn', 'c b e', { hfe: 100, ftval: 1e8, ulimit: 40 }, { ratedPair: ['1', '3'] }, [
    '.model objt ' +
      (p ? 'pnp' : 'npn') +
      '(is=1e-14 bf={hfe} tf={1/(6.2831853*ftval)} vaf=100 tr=10n)',
    'Qcore c b e objt',
  ]);
}
const supply = { inputSupply: '1', ground: '2', output: '3' };
const bias = 'Bbias hi lo I={iqnom*min(1,max(0,v(hi,lo)/uvmin))}';
for (const enabled of [false, true]) {
  add(
    enabled ? 'reg-en' : 'reg',
    'in lo o' + (enabled ? ' en' : ''),
    { vnom: 3.3, dropv: 0.3, imax: 0.5, iqnom: 5e-5, ulimit: 12 },
    supply,
    [
      'Btarget tgt lo V={min(vnom,max(0,v(in,lo)-dropv))' +
        (enabled ? '*min(1,max(0,(v(en,lo)-0.5)/0.7))' : '') +
        '}',
      'Rloop tgt ref 1k',
      'Cloop ref lo 1n',
      'Bpass in o I={min(imax,max(0,min(v(in,o),v(ref,o))*imax/0.02))}',
      'Bbias in lo I={iqnom*min(1,max(0,v(in,lo)))}',
      'Rout o lo 10meg',
      ...(enabled ? ['Ren en lo 10meg'] : []),
    ],
  );
}
add('ref-series', 'in lo o', { vnom: 2.5, uvmin: 3, ulimit: 6, iqnom: 1e-4, imax: 0.01 }, supply, [
  'Btarget tgt lo V={min(vnom,max(0,v(in,lo)-uvmin+vnom))}',
  'Rloop tgt ref 1k',
  'Cloop ref lo 1n',
  'Bpass in o I={min(imax,max(0,min(v(in,o),v(ref,o))*imax/0.003))}',
  'Bbias in lo I={iqnom*min(1,max(0,v(in,lo)))}',
  'Rout o lo 10meg',
]);
for (const adj of [false, true])
  add(
    adj ? 'ref-adj' : 'ref-shunt',
    'ca an' + (adj ? ' rf' : ''),
    { vnom: 2.495, imax: 0.1, iknee: 0.001, ulimit: 36 },
    { ratedPair: ['1', '2'], ...(adj && { feedback: '3' }) },
    [
      'Bshunt ca an I={min(imax,max(0,iknee+2*(v(' +
        (adj ? 'rf' : 'ca') +
        ',an)-vnom)))*min(1,max(0,v(ca,an)/vnom))}',
      'Rleak ca an 100meg',
      'Cref ca an 10p',
      ...(adj ? ['Rref rf an 10meg'] : []),
    ],
  );
const analog = { inputSupply: '3', ground: '4', inputs: ['1', '2'], output: '5' };
const nominal = { uvmin: 2.7, ulimit: 5.5, iqnom: 0.0005 };
const ampfront = [bias, 'Rdiff pi mi 1g', 'Rpi pi lo 1g', 'Rmi mi lo 1g'];
const stage = [
  'Bwant target lo V={min(max(0,v(hi,lo)-head),max(head,v(state,lo)))*min(1,max(0,v(hi,lo)/uvmin))}',
  'Bpu hi o I={min(imax,max(0,min(v(hi,o),v(target,o))/10))}',
  'Bpd o lo I={min(imax,max(0,min(v(o,lo),v(o,target))/10))}',
  'Rout o lo 100meg',
  'Cout o lo 2p',
];
add(
  'opamp',
  'pi mi hi lo o',
  { ...nominal, imax: 0.02, verror: 0.0001, gbval: 1e6, srval: 5e5, head: 0.05 },
  analog,
  [
    ...ampfront,
    'Bgm lo state I={1n*min(srval,max(-srval,6.2831853*gbval*(v(pi,mi)+verror)))}',
    'Rg state lo {1e5/(6.2831853*gbval*1n)}',
    'Cg state lo 1n',
    'Blim state lo I={min(0,v(state,lo))+max(0,v(state,hi))}',
    ...stage,
  ],
);
for (const ref of [false, true])
  add(
    ref ? 'sense-ref' : 'sense',
    'pi mi hi lo o' + (ref ? ' rf' : ''),
    { ...nominal, imax: 0.01, verror: 0.000025, gbval: 3e5, srval: 1e6, head: 0.05, gainv: 50 },
    analog,
    [
      ...ampfront,
      ...(ref ? ['Rref rf lo 1meg'] : []),
      'Bsignal target0 lo V={min(max(0,v(hi,lo)),max(0,gainv*(v(pi,mi)+verror)' +
        (ref ? '+v(rf,lo)' : '') +
        '))}',
      'Bgm lo state I={1n*min(srval,max(-srval,6.2831853*gbval*v(target0,state)))}',
      'Cg state lo 1n',
      'Rg state lo 1g',
      ...stage,
    ],
  );
// Reciprocal, finite-resistance SPDT. The control pole reaches the switch
// threshold at the specified turn-on or turn-off time for a full logic step.
// Con is the lumped on capacitance. Charge injection and protection are absent.
add(
  'spdt',
  'common closedcontact opencontact control hi lo',
  { uvmin: 1.8, ulimit: 5.5, ronval: 5, conval: 15e-12, tonval: 30e-9, toffval: 20e-9 },
  { inputSupply: '5', ground: '6', inputs: ['2', '3', '4'], output: '1' },
  [
    '.model spath sw(ron={ronval} roff=1e10 vt=0.5 vh=0.001)',
    'Rin control lo 1g',
    'Ridle hi lo 10meg',
    'Ccommon common lo {conval/2}',
    'Bsel sel lo V={0.5+0.5*tanh(20*(v(control,lo)-v(hi,lo)/2))}',
    ...['closedcontact', 'opencontact'].flatMap((node, i) => {
      const d = 'v(d' + i + ',q' + i + ')';
      return [
        'Ben' +
          i +
          ' d' +
          i +
          ' lo V={min(1,max(0,v(hi,lo)/uvmin))*(' +
          (i ? '' : '1-') +
          'v(sel,lo))}',
        'Btim' +
          i +
          ' lo q' +
          i +
          ' I={0.69314718p*(max(0,' +
          d +
          ')/tonval+min(0,' +
          d +
          ')/toffval)}',
        'Ctim' + i + ' q' + i + ' lo 1p',
        'Cpath' + i + ' ' + node + ' lo {conval/2}',
        'Spath' + i + ' common ' + node + ' q' + i + ' lo spath',
      ];
    }),
  ],
);
function digital(pull) {
  return [
    'Rdelay logic qd 1k',
    'Cdelay qd lo {tpd/693.14718}',
    ...(pull ? ['Bup hi o I={min(iol,max(0,v(hi,o)/15))*min(1,max(0,v(qd,lo)))}'] : []),
    'Bdn o lo I={min(iol,max(0,v(o,lo)/15))*min(1,max(0,1-v(qd,lo)))*min(1,max(0,v(hi,lo)/uvmin))}',
    'Rout o lo 1g',
    'Cout o lo 1p',
  ];
}
for (const push of [false, true])
  add(
    push ? 'cmp-push' : 'cmp-open',
    'pi mi hi lo o',
    { ...nominal, verror: 0.001, tpd: 1e-7, iol: 0.01 },
    analog,
    [...ampfront, 'Bdecision logic lo V={0.5+0.5*tanh((v(pi,mi)+verror)*1000)}', ...digital(push)],
  );
for (const [gate, formula] of Object.entries({
  and: 'min(v(ix,lo),v(iy,lo))',
  or: 'max(v(ix,lo),v(iy,lo))',
  nand: '1-min(v(ix,lo),v(iy,lo))',
  nor: '1-max(v(ix,lo),v(iy,lo))',
  xor: 'abs(v(ix,lo)-v(iy,lo))',
}))
  add(gate, 'a b2 hi lo y', { ...nominal, tpd: 5e-9, iol: 0.008 }, { ...analog }, [
    bias,
    'Ra a lo 1g',
    'Rb b2 lo 1g',
    'Ba ix lo V={0.5+0.5*tanh(20*(v(a,lo)-v(hi,lo)/2))}',
    'Bb iy lo V={0.5+0.5*tanh(20*(v(b2,lo)-v(hi,lo)/2))}',
    'Blogic logic lo V={' + formula + '}',
    ...digital(true).map((l) => l.replace(/\bo\b/g, 'y')),
  ]);
logicModels((metadata, netlist) => {
  const file = metadata.id + '.lib',
    sha256 = createHash('sha256').update(netlist).digest('hex');
  entries.push({
    ...metadata,
    nominalLogic: true,
    bundled: true,
    archive: null,
    file,
    sha256,
    modelSha256: sha256,
  });
  awaitables.push(writeFile(new URL('catalog-compact-models/' + file, root), netlist));
});
await Promise.all(awaitables);
await writeFile(registry, JSON.stringify(entries, null, 2) + '\n');
