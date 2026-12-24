import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compileADQuery } from '../lib/altium-query';
import {
  adGap,
  adDimensions,
  adPadTarget,
  adTrackTarget,
  compileAltiumRules,
  decodeAD,
  AD_KEY,
  type AdRule,
  type AdMetadata,
  type Target,
} from '../lib/altium-rules';
import { createEmptyPCB } from '../lib/pcb-layout';
import { createPCBRouter } from '../lib/pcb-routing';
import { readPCBDesignRuleSourceTexts } from '../lib/pcb-clearance-sources';
import { fillCopperZones } from '../lib/pcb-polygons';
import { runPCBDesignRules } from '../lib/pcb-drc';
import type { Footprint } from '../lib/pcb';
const require = createRequire(import.meta.url);
const meta: AdMetadata = {
  origin: { x: 0, y: 50 },
  units: 'mil',
  pairs: [['F.Cu', 'B.Cu']],
  layerNames: { 'F.Cu': 'TOP', 'B.Cu': 'BOTTOM' },
  layerLabels: { 'F.Cu': 'Signal A' },
  classes: { 'net:power': ['hv_12'], 'component:sensors': ['u1'] },
  components: { U1: { ref: 'U1', height: 1.2, pinCount: 8 } },
  parameters: { U1: { group: 'Input' } },
  polygons: {},
  testpoints: {},
  via: { width: 0.25, gap: 0.15, diameter: 0.65, drill: 0.3 },
};
const rule = (kind: string, scope: string, fields: AdRule = {}): AdRule => ({
  RULEKIND: kind,
  NAME: kind + ' scoped',
  SCOPE1EXPRESSION: scope,
  SCOPE2EXPRESSION: 'All',
  PRIORITY: '1',
  ...fields,
});
const compile = (items: AdRule[]) => {
  const c = compileAltiumRules(items, meta);
  assert.deepEqual(c.warnings, []);
  return decodeAD(c.encoded!);
};
const pt = (x: number, y: number) => ({ x, y });
const rect = (x: number, y: number, w: number, h: number) => [
  pt(x, y),
  pt(x + w, y),
  pt(x + w, y + h),
  pt(x, y + h),
];
function fp(
  id: string,
  x: number,
  y: number,
  netId: string,
  side: 'front' | 'back' = 'front',
): Footprint {
  return {
    id,
    x,
    y,
    symbolId: null,
    reference: id,
    rotation: 0,
    libraryId: 'AD:SOIC-8',
    side,
    graphics: [],
    pads: [
      {
        id: id + '1',
        number: '1',
        netId,
        type: 'smd',
        shape: 'rect',
        rotation: 0,
        x: 0,
        y: 0,
        size: pt(1, 1),
        layers: side === 'front' ? ['F.Cu', 'F.Mask'] : ['B.Cu', 'B.Mask'],
      },
    ],
  };
}
function board() {
  const b = createEmptyPCB();
  b.nets = [
    { name: 'HV_12', id: 'n' },
    { name: 'DATA_N', id: 'g' },
  ];
  b.graphics = rect(0, 0, 50, 50).map((start, i, a) => ({
    id: 'line' + i,
    layer: 'Edge.Cuts',
    width: 0.05,
    start,
    end: a[(i + 1) % 4],
  }));
  b.footprints = [
    fp('U1', 8, 25, 'n'),
    fp('U2', 42, 25, 'n'),
    fp('U3', 25, 8, 'g'),
    fp('U4', 25, 42, 'g'),
  ];
  return b;
}
const widthRule = rule(
  'Width',
  "IsTrack AND (InNetClass('Power') OR Net Like 'V*') AND NOT (OnLayer('Bottom Layer') OR Net = 'VSS')",
  { PREFEREDWIDTH: '.55mm', MINLIMIT: '.4mm', MAXLIMIT: '.7mm' },
);
const priority = rule('RoutingPriority', "Net Like 'HV_??' AND NOT InNet('HV_ZZ')", {
  ROUTINGPRIORITY: '96',
});
const viaRule = rule('RoutingVias', "IsVia AND Net Like 'DATA*'", {
  WIDTH: '.85mm',
  HOLEWIDTH: '.35mm',
});
const specialGap = rule('Clearance', "InNetClass('Power') And (IsTrack Or IsPad)", {
  SCOPE2EXPRESSION: "Not InNet('HV_12')",
  GAP: '.6mm',
  NETSCOPE: 'DifferentNets',
});
const rules = [
  widthRule,
  priority,
  viaRule,
  specialGap,
  rule('RoutingLayers', 'All', { 'TOP LAYER_V5': 'TRUE', 'BOTTOM LAYER_V5': 'TRUE' }),
  rule('LayerPairs', 'All', { ENFORCE: 'TRUE' }),
];
test('AD grammar handles nested queries, arithmetic, layer aliases, quoted escapes and units', () => {
  const target: Target = { type: 'track', width: 0.254, length: 12.7, net: 'HV_12', layer: 'F.Cu' };
  const matches = (s: string) => compileADQuery(s)(target, meta);
  for (const s of [
    "IsTrack && (InNetClass('POWER') || Net Like 'SW*') && !IsVia",
    'Not (IsPad Or IsVia) And Width >= 10mil And Width <= .254mm',
    'AsMM(Width) Between 0.20 And 0.26 And AsMils(TraceLength) = 500',
    'Width = 10 AND (AsMM(Width)*2 + 1) = 1.508',
    "OnLayer('Signal A') Xor Layer = 'Bottom Layer'",
    "Net In ('SIG', 'HV_12') And Width Not Between 12 And 14",
    "LowerCase(Net) Like 'hv_??' And Net Not Like 'HV_1A'",
    'False Or True And True',
    "(IsArc Or IsTrack) And (OnLayer('Top Layer'))",
  ])
    assert(matches(s), s);
  assert(!matches('IsPad Or IsVia And IsTrack'));
  assert(!matches("Not (PadName = 'x')"));
  assert(compileADQuery("Net = 'A''B'")({ ...target, net: "A'B" }, meta));
  assert(compileADQuery('Width = .254')(target, { ...meta, units: 'mm' }));
  for (const s of [
    'IsTrack And',
    "IsTrack Or Unknown('x')",
    'Not Unsupported',
    '(IsVia',
    '((All)) extra',
    "HasPad('a', 'b')",
    'Width > Infinity',
    '('.repeat(50) + 'IsTrack' + ')'.repeat(50),
  ])
    assert.throws(() => compileADQuery(s), s);
});
test('actual owner, class, parameter, pad and XY values drive the compiled policy', () => {
  const b = board(),
    ad = compile(rules);
  const pad = adPadTarget(ad, b, b.footprints[0], b.footprints[0].pads[0]);
  assert(
    compileADQuery(
      "IsSMDPad And InComponentClass('Sensors') And HasFootprint('SOIC*') And CompPinCount >= 6 And PadName = '1' And HasParameter('GROUP', 'In*') And AsMM(X) = 8 And AsMM(Y) = 25",
    )(pad, ad.doc),
  );
  assert(!compileADQuery("HasParameter('GROUP','Output')")(pad, ad.doc));
  assert.equal(adDimensions(ad, b, 'n', 'F.Cu').width, 0.55);
  assert.equal(adDimensions(ad, b, 'n', 'B.Cu').width, 0.25);
  assert.equal(adDimensions(ad, b, 'g', 'F.Cu').diameter, 0.85);
  const t = adTrackTarget(ad, b, {
    id: 't',
    start: pt(1, 2),
    end: pt(4, 6),
    layer: 'F.Cu',
    netId: 'g',
    width: 0.3,
  });
  assert.equal(adGap(ad, pad, t).gap, 0.6);
  assert.equal(adGap(ad, t, pad).gap, 0.6);
  assert.equal(adGap(ad, t, t).gap, 0);
});
test('scoped clearance changes obstacle checking, DRC and actual fill vertices', () => {
  const b = board();
  b.footprints = b.footprints.slice(0, 2);
  const ad = compile([specialGap, widthRule]);
  const projectSource = JSON.stringify({ text_variables: { [AD_KEY]: JSON.stringify(ad.doc) } });
  b.tracks = [
    { id: 'a', start: pt(5, 10), end: pt(25, 10), netId: 'n', width: 0.25, layer: 'F.Cu' },
    { id: 'b', start: pt(5, 10.6), end: pt(25, 10.6), netId: 'g', width: 0.25, layer: 'F.Cu' },
  ];
  const report = runPCBDesignRules(
    b,
    {},
    undefined,
    readPCBDesignRuleSourceTexts(b, projectSource),
  );
  assert(report.issues.some((i) => i.ruleId === 'ad.width'));
  assert(
    report.issues.some(
      (i) => i.ruleId === 'pcb.clearance' && i.message.includes('Clearance scoped'),
    ),
  );
  const candidate = { netId: 'g', layer: 'F.Cu' as const, clearance: 0.15, width: 0.25 };
  assert.equal(createPCBRouter(b, candidate).validate([pt(7, 10.6), pt(24, 10.6)]), '');
  assert(createPCBRouter(b, { ...candidate, ad }).validate([pt(7, 10.6), pt(24, 10.6)]));
  b.tracks = [b.tracks[0]];
  b.zones = [
    {
      id: 'z',
      netId: 'g',
      outline: rect(2, 2, 44, 44),
      layer: 'F.Cu',
      clearance: 0.15,
      minThickness: 0.1,
      thermalGap: 0.25,
      thermalBridge: 0.25,
      fillEnabled: true,
      islandRemovalMode: 1,
    },
  ];
  const common = fillCopperZones(b, 0.15),
    scoped = fillCopperZones(b, 0.15, { projectSource });
  assert.notDeepEqual(common.zones[0].filledPolygons, scoped.zones[0].filledPolygons);
});
test('AD property decoding preserves an OR branch in both query fields and the next property', () => {
  const { properties } = require('../electron/altium/records.cjs');
  const r = properties(
    Buffer.from("|SCOPE1EXPRESSION=IsVia||Net='HV_12'|SCOPE2EXPRESSION=IsPad || IsArc|GAP=3mil"),
  );
  assert(compileADQuery(r.SCOPE1EXPRESSION)({ net: 'HV_12', type: 'track' }, meta));
  assert(compileADQuery(r.SCOPE2EXPRESSION)({ type: 'arc' }, meta));
  assert.equal(r.GAP, '3mil');
});
