import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { compileADQuery } from '../lib/altium-query';
import {
  adRulesFor,
  adGap,
  adDimensions,
  adLayerAllowed,
  adPadTarget,
  adTrackTarget,
  compileAltiumRules,
  decodeAD,
  AD_KEY,
  type AdRule,
  type AdMetadata,
  type Target,
} from '../lib/altium-rules';
import { routeWholeBoard } from '../lib/board-autoroute';
import { createEmptyPCB } from '../lib/pcb-layout';
import { analyzePCBConnectivity } from '../lib/pcb-connectivity';
import { createPCBRouter } from '../lib/pcb-routing';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  serializeProject,
  parseProject,
} from '../lib/project';
import {
  pcbDRCRuleContext,
  pcbFillRuleContext,
  readPCBDesignRuleSourceTexts,
} from '../lib/pcb-clearance-sources';
import { fillCopperZones } from '../lib/pcb-polygons';
import { runPCBDesignRules } from '../lib/pcb-drc';
import type { Footprint } from '../lib/pcb';
const require = createRequire(import.meta.url);
const { prepareAltium } = require('../electron/altium/import.cjs');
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
test('whole-board routing orders nets, switches layers, checks dimensions and preserves the original', () => {
  const b = board(),
    before = structuredClone(b),
    ad = compile(rules);
  const results: string[] = [];
  const r = routeWholeBoard(
    { board: b, profile: ad.doc, preferred: 'F.Cu', allowVias: true },
    (step) => results.push(step.net),
  );
  assert.deepEqual(b, before);
  assert.equal(r.initial, 2);
  assert.equal(r.remaining, 0);
  assert.equal(r.connected, 2);
  assert.equal(results[0], 'HV_12');
  assert.equal(r.tracks[0].width, 0.55);
  assert.equal(r.tracks[0].netId, 'n');
  assert(r.vias.length === 2);
  assert(r.vias.every((v) => v.diameter === 0.85 && v.drill === 0.35));
  const routed = { ...b, tracks: r.tracks, vias: r.vias };
  assert.equal(analyzePCBConnectivity(routed).edges.length, 0);
  const again = routeWholeBoard({
    board: routed,
    profile: ad.doc,
    preferred: 'F.Cu',
    allowVias: true,
  });
  assert.equal(again.initial, 0);
  assert(!again.tracks.length && !again.vias.length);
});
test('a free pad pair on opposite faces needs a permitted through via and legal drill pair', () => {
  const b = board();
  b.footprints = [b.footprints[0], fp('R5', 42, 25, 'n', 'back')];
  const ad = compile(rules);
  const input = { board: b, profile: ad.doc, preferred: 'F.Cu' as const, allowVias: true };
  assert.equal(routeWholeBoard(input).vias.length, 1);
  assert.equal(routeWholeBoard({ ...input, allowVias: false }).remaining, 1);
  assert.equal(routeWholeBoard({ ...input, profile: { ...ad.doc, pairs: [] } }).remaining, 1);
  const forbid = compile([rule('RoutingLayers', "InNet('HV_12')", { 'BOTTOM LAYER_V5': 'FALSE' })]);
  assert(!adLayerAllowed(forbid, b, 'n', 'B.Cu'));
  assert.equal(routeWholeBoard({ ...input, profile: forbid.doc }).remaining, 1);
});
test('existing locked routing and hidden keepouts survive a partial plan and block an impossible one', () => {
  const b = board();
  b.tracks = [
    {
      id: 'existing',
      locked: true,
      netId: 'g',
      layer: 'F.Cu',
      width: 0.25,
      start: pt(25, 8),
      end: pt(25, 12),
    },
  ];
  const locked = structuredClone(b.tracks);
  const one = routeWholeBoard({ board: b, preferred: 'F.Cu', allowVias: false });
  assert.equal(one.connected, 1);
  assert.equal(one.skipped.length, 1);
  assert.deepEqual(b.tracks, locked);
  b.footprints = b.footprints.slice(0, 2);
  b.tracks = [];
  for (const layer of b.layers)
    b.zones.push({
      outline: rect(21, 0, 4, 50),
      layer,
      id: 'ko_' + layer,
      netId: null,
      keepout: { pads: false, copperpour: false, tracks: true, vias: true, footprints: false },
      clearance: 0,
      minThickness: 0.2,
      thermalBridge: 0.3,
      thermalGap: 0.3,
    });
  const stuck = routeWholeBoard({ board: b, preferred: 'F.Cu', allowVias: true });
  assert.equal(stuck.connected, 0);
  assert.equal(stuck.tracks.length + stuck.vias.length, 0);
  assert(stuck.skipped[0].reason);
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
test('unsupported routing predicates fail closed while disabled rules grant nothing', () => {
  const c = compileAltiumRules(
    [
      rule('Width', "WithinUnimplemented('x')", { MINLIMIT: '8mil' }),
      rule('RoutingLayers', 'Bad', { ENABLED: 'FALSE' }),
    ],
    meta,
  );
  assert.equal(c.matches.length, 0);
  assert.equal(c.warnings.length, 1);
  assert.throws(
    () =>
      routeWholeBoard({
        board: board(),
        preferred: 'F.Cu',
        allowVias: true,
        profile: decodeAD(c.encoded!).doc,
      }),
    /unsupported AD/,
  );
});
test('new AD project with unrelated names retains class-based width through native save and reload', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ad-auto-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const name = path.join(dir, 'Unrelated.PcbDoc');
  await writeFile(
    name,
    [
      '|RECORD=Board|UNITS=mm|VX0=0mm|VY0=0mm|VX1=50mm|VY1=0mm|VX2=50mm|VY2=50mm|VX3=0mm|VY3=50mm|LAYER1NEXT=32',
      '|RECORD=Net|ID=0|NAME=VDD_48',
      '|RECORD=Class|KIND=0|NAME=Supply|M0=VDD_48',
      ...[5, 25].flatMap((x, i) => [
        '|RECORD=Component|ID=' +
          i +
          '|LAYER=TOP|X=' +
          x +
          'mm|Y=10mm|PATTERN=QFN|SOURCEDESIGNATOR=Q' +
          (i + 1),
        '|RECORD=Pad|COMPONENT=' +
          i +
          '|NET=0|LAYER=TOP|NAME=1|X=' +
          x +
          'mm|Y=10mm|XSIZE=1mm|YSIZE=1mm|SHAPE=ROUND',
      ]),
      "|RECORD=DXPRule|RULEKIND=Width|NAME=Custom width|SCOPE1EXPRESSION=IsTrack And InNetClass('Supply') And Net Like 'VDD*'|PREFEREDWIDTH=.63mm|PRIORITY=1",
    ].join('\n'),
  );
  const { bundle } = await prepareAltium([name]);
  const pr = projectFromNativeFiles(bundle);
  const ad = adRulesFor(pcbDRCRuleContext(pr).projectSource)!;
  const out = routeWholeBoard({
    board: pr.pcb!,
    profile: ad.doc,
    preferred: 'F.Cu',
    allowVias: false,
    fill: pcbFillRuleContext(pr),
  });
  assert.equal(out.tracks.length, 1);
  const edited = { ...pr, pcb: { ...pr.pcb!, tracks: out.tracks } };
  const read = projectFromNativeFiles(
    projectNativeFiles(parseProject(serializeProject(edited)), bundle.entry),
  );
  assert.equal(read.pcb!.tracks[0].width, 0.63);
  assert.equal(analyzePCBConnectivity(read.pcb!).edges.length, 0);
  assert.equal(
    adDimensions(
      adRulesFor(pcbDRCRuleContext(read).projectSource)!,
      read.pcb!,
      read.pcb!.nets[0].id,
      'F.Cu',
    ).width,
    0.63,
  );
});
test('an offset pair with overlapping lands accepts a straight path without lowering setback', () => {
  const b = board();
  b.footprints = [fp('Q1', 8, 9, 'n'), fp('Q2', 8.35, 12, 'n')];
  const ad = compile([
    rule('RoutingCorners', 'All', {
      CORNERSTYLE: '45-Degree',
      MINSETBACK: '2.54mm',
      MAXSETBACK: '2.54mm',
    }),
  ]);
  const r = routeWholeBoard({ board: b, preferred: 'F.Cu', allowVias: false, profile: ad.doc });
  assert.equal(r.connected, 1);
  assert.equal(r.tracks.length, 1);
  assert.equal(r.tracks[0].start.x, r.tracks[0].end.x);
  assert.equal(analyzePCBConnectivity({ ...b, tracks: r.tracks }).edges.length, 0);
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
