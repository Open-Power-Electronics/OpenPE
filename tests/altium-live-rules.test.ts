import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createEmptyPCB } from '../lib/pcb-layout';
import type { PCB, Footprint, BoardZone } from '../lib/pcb';
import {
  adRulesFor,
  adLayerAllowed,
  adZoneSettings,
  compileAltiumRules,
  decodeAD,
  AD_KEY,
  type AdRule,
  type AdMetadata,
  type AdRules,
} from '../lib/altium-rules';
import {
  adFanoutRule,
  adRouteQueue,
  prepareADConnection,
  prepareADFanout,
  adCornerPath,
} from '../lib/altium-routing';
import { probeSites, evaluateProbe } from '../lib/altium-checks';
import { runPCBDesignRules } from '../lib/pcb-drc';
import { fillCopperZones } from '../lib/pcb-polygons';
import {
  readPCBDesignRuleSourceTexts,
  pcbDRCRuleContext,
  pcbFillRuleContext,
} from '../lib/pcb-clearance-sources';
import { resolvePCBDesignRules } from '../lib/design-rule-checks';
import { checkPCBGeometry } from '../lib/pcb-rule-check';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  parseProject,
  serializeProject,
} from '../lib/project';
import { executeLayout, queryLayout } from '../core/layout-commands';

const require = createRequire(import.meta.url);
const { prepareAltium, publishAltium } = require('../electron/altium/import.cjs');
const { readNativeProject } = require('../electron/native-project.cjs');
const rule = (kind: string, props: AdRule = {}): AdRule => ({
  RULEKIND: kind,
  NAME: kind,
  PRIORITY: '1',
  ENABLED: 'TRUE',
  SCOPE1EXPRESSION: 'All',
  SCOPE2EXPRESSION: 'All',
  ...props,
});
const metadata = (): AdMetadata => ({
  components: {},
  polygons: {},
  testpoints: {},
  via: { width: 0.2, gap: 0.15, diameter: 0.6, drill: 0.3 },
  layerNames: { 'F.Cu': 'TOP', 'B.Cu': 'BOTTOM' },
  classes: {},
  pairs: [['F.Cu', 'B.Cu']],
  origin: { x: 0, y: 0 },
});
function policy(rules: AdRule[], extra: Partial<AdMetadata> = {}) {
  const result = compileAltiumRules(rules, { ...metadata(), ...extra });
  assert.deepEqual(result.warnings, []);
  return decodeAD(result.encoded!);
}
const source = (ad: AdRules) =>
  JSON.stringify({ text_variables: { [AD_KEY]: JSON.stringify(ad.doc) } });
const pt = (x: number, y: number) => ({ x, y });
const rect = (x: number, y: number, w: number, h: number) => [
  pt(x, y),
  pt(x + w, y),
  pt(x + w, y + h),
  pt(x, y + h),
];
function fp(id: string, x: number, y: number, netId = 'n'): Footprint {
  return {
    id,
    x,
    y,
    symbolId: null,
    libraryId: id,
    reference: id,
    side: 'front',
    rotation: 0,
    graphics: [],
    pads: [
      {
        id: id + 'p',
        x: 0,
        y: 0,
        rotation: 0,
        number: '1',
        netId,
        shape: 'rect',
        type: 'smd',
        size: pt(1, 1),
        layers: ['F.Cu', 'F.Mask'],
      },
    ],
  };
}
function board() {
  const b = createEmptyPCB();
  b.nets = [
    { name: 'SIG', id: 'n' },
    { name: 'GND', id: 'g' },
  ];
  b.graphics = rect(0, 0, 50, 50).map((start, i, a) => ({
    id: 'line' + i,
    layer: 'Edge.Cuts',
    width: 0.05,
    start,
    end: a[(i + 1) % 4],
  }));
  b.footprints = [fp('R1', 8, 10), fp('R2', 17, 16)];
  return b;
}
const zone = (): BoardZone => ({
  id: 'z',
  netId: 'n',
  outline: rect(2, 2, 42, 42),
  layer: 'F.Cu',
  clearance: 0.18,
  minThickness: 0.1,
  thermalGap: 0.25,
  thermalBridge: 0.25,
  fillEnabled: true,
});
function inspect(b: PCB, ad: AdRules) {
  const result = runPCBDesignRules(b, {}, undefined, readPCBDesignRuleSourceTexts(b, source(ad)));
  assert(!result.truncated);
  assert(!result.issues.some((i) => i.ruleId === 'pcb.geometry-limit'), result.notes.join(' '));
  return result;
}
const has = (b: PCB, ad: AdRules, id: string) => inspect(b, ad).issues.some((i) => i.ruleId === id);
const trace = (x: number, y: number, u: number, v: number, net = 'n') => ({
  id: crypto.randomUUID(),
  netId: net,
  start: pt(x, y),
  end: pt(u, v),
  width: 0.2,
  layer: 'F.Cu' as const,
});
test('unpoured polygon, open stub, unrouted net and short use live board geometry', () => {
  const ad = policy([
    rule('UnpouredPolygon'),
    rule('NetAntennae', { NETANTENNAETOLERANCE: '.2mm' }),
    rule('UnRoutedNet', { NAME: 'missing link' }),
    rule('ShortCircuit', { ALLOWED: 'FALSE', NAME: 'no bridges' }),
  ]);
  const b = board();
  b.zones = [zone()];
  b.tracks = [trace(8, 10, 15, 10), trace(12, 5, 12, 15, 'g')];
  const initial = inspect(b, ad);
  assert(initial.issues.some((i) => i.ruleId === 'ad.unpoured-polygon'));
  assert(initial.issues.some((i) => i.ruleId === 'ad.net-antennae'));
  assert(
    initial.issues.some((i) => i.ruleId === 'pcb.unrouted' && i.message.includes('missing link')),
  );
  assert(initial.issues.some((i) => i.ruleId === 'pcb.short' && i.message.includes('no bridges')));
  b.tracks = [trace(8, 10, 17, 16)];
  const fixed = fillCopperZones(b, 0.15);
  const result = inspect(fixed, ad);
  for (const id of ['pcb.short', 'pcb.unrouted', 'ad.net-antennae', 'ad.unpoured-polygon'])
    assert(!result.issues.some((i) => i.ruleId === id), id);
  b.tracks = [trace(8, 10, 8.12, 10)];
  assert(!has(b, ad, 'ad.net-antennae'));
});
test('silk edge and solder mask constraints measure actual front/back artwork', () => {
  const ad = policy([
    rule('SilkToBoardRegionClearance', { NAME: 'silk boundary' }),
    rule('SilkToSolderMaskClearance', {
      SCOPE1EXPRESSION: 'IsPad',
      MINSILKSCREENTOMASKGAP: '0.2mm',
      CLEARANCETOEXPOSEDCOPPER: 'TRUE',
    }),
  ]);
  const b = board();
  b.graphics.push({
    id: 'silk',
    layer: 'F.SilkS',
    width: 0.12,
    start: pt(-1, 10),
    end: pt(9, 10),
  });
  const first = inspect(b, ad);
  assert(
    first.issues.some((i) => i.ruleId === 'pcb.silk-edge' && i.message.includes('silk boundary')),
  );
  assert(first.issues.some((i) => i.ruleId === 'ad.silk-to-mask'));
  b.graphics[b.graphics.length - 1] = { ...b.graphics.at(-1)!, start: pt(2, 4), end: pt(6, 4) };
  assert(!has(b, ad, 'ad.silk-to-mask'));
  assert(!has(b, ad, 'pcb.silk-edge'));
});
test('layer pairs, height and routing layer violations clear on corrected inputs and block new routes', () => {
  const rules = [
    rule('LayerPairs', { ENFORCE: 'TRUE' }),
    rule('Height', { MINHEIGHT: '0.5mm', MAXHEIGHT: '2mm' }),
    rule('RoutingLayers', { 'TOP LAYER_V5': 'FALSE', 'BOTTOM LAYER_V5': 'TRUE' }),
  ];
  const b = board();
  b.layers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];
  b.vias = [
    {
      id: 'via',
      x: 20,
      y: 20,
      netId: 'n',
      diameter: 0.6,
      drill: 0.3,
      span: { kind: 'blind', start: 'F.Cu', end: 'In1.Cu' },
    },
  ];
  b.tracks = [trace(4, 5, 10, 5)];
  const ad = policy(rules, {
    components: {
      R1: { ref: 'R1', height: 3, pinCount: 1 },
      R2: { ref: 'R2', height: 1, pinCount: 1 },
    },
  });
  for (const id of ['ad.layer-pairs', 'ad.routing-layers', 'ad.height']) assert(has(b, ad, id), id);
  assert(!adLayerAllowed(ad, b, 'n', 'F.Cu'));
  assert.throws(
    () => queryLayout(b, 'layout.route.preview', { boardId: b.id, netId: 'n', layer: 'F.Cu' }, ad),
    /disallowed/,
  );
  assert.throws(
    () =>
      executeLayout(
        b,
        'layout.route',
        { boardId: b.id, netId: 'n', legs: [{ layer: 'F.Cu' }] },
        { ad },
      ),
    /disallowed/,
  );
  b.vias[0].span = undefined;
  b.tracks[0].layer = 'B.Cu';
  ad.doc.components.R1.height = 1.9;
  for (const id of ['ad.layer-pairs', 'ad.routing-layers', 'ad.height'])
    assert(!has(b, ad, id), id);
});
for (const method of ['assembly', 'fabrication'] as const)
  test(
    method + ' probe style, side, grid, coverage, prohibition and multiplicity are independent',
    () => {
      const style = rule(method + 'Testpoint', {
        MINSIZE: '.8mm',
        MAXSIZE: '1.2mm',
        MINHOLESIZE: '0mm',
        MAXHOLESIZE: '.5mm',
        ALLOWSIDETOP: 'TRUE',
        ALLOWSIDEBOTTOM: 'FALSE',
        USEGRID: 'TRUE',
        TESTPOINTGRID: '1mm',
        GRIDTOLERANCE: '0.01mm',
        TESTPOINTUNDERCOMPONENT: 'TRUE',
      });
      const usage = rule(method + 'TestPointUsage', {
        SCOPE1EXPRESSION: "InNet('SIG')",
        VALID: '0',
        ALLOWMULTIPLE: 'FALSE',
      });
      const b = board(),
        ad = policy([style, usage]);
      const key = 'ad.' + method + '-testpoint',
        coverage = 'ad.' + method + '-coverage';
      assert(has(b, ad, coverage));
      ad.doc.testpoints.R1p = { [method]: ['front'] };
      assert(!has(b, ad, coverage));
      assert(!has(b, ad, key));
      b.footprints[0].x += 0.2;
      assert(has(b, ad, key));
      b.footprints[0].x -= 0.2;
      b.footprints[0].pads[0].size.x = 0.5;
      assert(has(b, ad, key));
      b.footprints[0].pads[0].size.x = 1;
      ad.doc.testpoints.R2p = { [method]: ['front'] };
      assert(has(b, ad, coverage));
      const forbidden = policy([style, { ...usage, VALID: '1' }], {
        testpoints: ad.doc.testpoints,
      });
      assert(has(b, forbidden, key));
      const site = probeSites(b, ad)[0];
      assert.match(evaluateProbe(ad, method, { ...site, side: 'back' }).reason, /side/);
      assert.match(evaluateProbe(ad, method, { ...site, hole: 0.9 }).reason, /hole/);
    },
  );
const fanoutRules = ['IsBGA', 'IsLCC', 'IsSOIC', '(CompPinCount < 5)', 'All'].map((query, i) =>
  rule('FanoutControl', {
    NAME: 'Fanout_' + i,
    SCOPE1EXPRESSION: query,
    PRIORITY: String(i + 1),
    FANOUTSTYLE: 'Auto',
    FANOUTDIRECTION: i === 3 ? 'OutThenIn' : 'Alternating',
    VIAGRID: '.1mm',
    BGAVIAMODE: 'Centered',
    BGADIR: 'Out',
  }),
);
for (const [index, family] of ['BGA', 'LCC', 'SOIC', 'small', 'default'].entries())
  test('fanout selects ' + family + ' priority and creates checked copper and a via', () => {
    const b = board(),
      f = b.footprints[0];
    f.libraryId = family;
    f.pads[0].x = 1.5;
    f.pads[0].y = 1.5;
    const ad = policy([...fanoutRules].reverse(), {
      components: { R1: { ref: 'R1', pinCount: index === 3 ? 2 : 8 } },
    });
    assert.equal(adFanoutRule(ad, f)?.NAME, 'Fanout_' + index);
    const plan = prepareADFanout(b, ad, f, f.pads[0]);
    assert.equal(plan.board.tracks.length, 1);
    assert.equal(plan.board.vias.length, 1);
    assert.equal(plan.board.vias[0].netId, 'n');
    assert.equal(b.vias.length, 0);
    assert.equal(plan.board.tracks[0].end.x, plan.board.vias[0].x);
    assert.equal(plan.board.tracks[0].end.y, plan.board.vias[0].y);
  });
test('priority, shortest topology and corner setback drive a concrete route proposal', () => {
  const b = board();
  const ad = policy([
    rule('RoutingPriority', { SCOPE1EXPRESSION: "InNet('SIG')", ROUTINGPRIORITY: '90' }),
    rule('RoutingTopology', { TOPOLOGY: 'Shortest' }),
    rule('RoutingCorners', { CORNERSTYLE: '45-Degree', MINSETBACK: '1mm', MAXSETBACK: '1mm' }),
  ]);
  const edge = {
    id: 'a',
    netId: 'n',
    startPadId: 'R1p',
    endPadId: 'R2p',
    start: pt(8, 10),
    end: pt(17, 16),
  };
  const queue = adRouteQueue(b, ad, [
    { ...edge, id: 'b', netId: 'g', end: pt(8, 11) },
    { ...edge, id: 'c', end: pt(40, 40) },
    edge,
  ]);
  assert.deepEqual(
    queue.map((q) => q.edge.id),
    ['a', 'c', 'b'],
  );
  const plan = prepareADConnection(b, ad, queue[0].edge, 'F.Cu');
  assert.deepEqual(plan.points, [edge.start, pt(16, 10), pt(17, 11), edge.end]);
  assert.equal(plan.board.tracks.length, 3);
  assert.equal(
    adCornerPath(edge.start, edge.end, rule('RoutingCorners', { CORNERSTYLE: '90-Degree' })).length,
    3,
  );
});
test('named polygon overrides generic clearance and connection policy changes real fill vertices', () => {
  const b = board();
  b.zones = [zone()];
  b.footprints.push(fp('R3', 13, 12, 'g'));
  const named = rule('Clearance', { SCOPE1EXPRESSION: "InNamedPolygon('BUS')", GAP: '1.4mm' });
  const general = rule('Clearance', { SCOPE1EXPRESSION: 'InPolygon', GAP: '.3mm', PRIORITY: '2' });
  const thermal = rule('PolygonConnect', {
    CONNECTSTYLE: 'Relief',
    AIRGAPWIDTH: '.5mm',
    RELIEFCONDUCTORWIDTH: '.42mm',
    RELIEFENTRIES: '4',
    POLYGONRELIEFANGLE: '90 Angle',
  });
  const run = (name: string, mode: string) => {
    const ad = policy([general, named, { ...thermal, CONNECTSTYLE: mode }], {
      polygons: { z: { name, kind: 'polygon' } },
    });
    const settings = adZoneSettings(ad, b, b.zones[0])!;
    assert.equal(settings.zone.clearance, name === 'BUS' ? 1.4 : 0.3);
    const n = fillCopperZones(b, 0.1, { projectSource: source(ad) });
    assert.ok(n.zones[0].filledPolygons?.length);
    return n.zones[0];
  };
  const regular = run('return', 'Relief'),
    hp = run('BUS', 'Relief'),
    direct = run('BUS', 'Direct');
  assert.equal(hp.thermalGap, 0.5);
  assert.equal(hp.thermalBridge, 0.42);
  assert.equal(direct.padConnection, 'yes');
  assert.notDeepEqual(regular.filledPolygons, hp.filledPolygons);
  assert.notDeepEqual(hp.filledPolygons, direct.filledPolygons);
});
test('a new unrelated ASCII import reopens with runtime rules and DRC independent of the archive', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'ad-rules-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'independent.PcbDoc');
  await writeFile(
    file,
    [
      '|RECORD=Board|VX0=0mil|VY0=0mil|VX1=1000mil|VY1=0mil|VX2=1000mil|VY2=1000mil|VX3=0mil|VY3=1000mil|LAYER1NEXT=32|LAYERPAIR0LOW=TOP|LAYERPAIR0HIGH=BOTTOM',
      '|RECORD=Net|ID=0|NAME=SIG',
      '|RECORD=Track|LAYER=TOP|X1=100mil|Y1=100mil|X2=200mil|Y2=100mil|WIDTH=8mil|NET=0',
      '|RECORD=DXPRule|RULEKIND=RoutingLayers|NAME=Test|TOP LAYER_V5=FALSE',
      '|RECORD=DXPRule|RULEKIND=NetAntennae|NAME=Detect|NETANTENNAETOLERANCE=1mil',
      "|RECORD=DXPRule|RULEKIND=Clearance|NAME=Name|GAP=9mil|SCOPE1EXPRESSION=InNamedPolygon('EX')",
    ].join('\r\n'),
  );
  const imported = await prepareAltium([file]);
  const entry = await publishAltium(folder, imported.bundle, () => {}, imported);
  const reopened = projectFromNativeFiles(await readNativeProject(entry));
  const saved = projectFromNativeFiles(
    projectNativeFiles(parseProject(serializeProject(reopened)), reopened.nativeFiles!.entry),
  );
  const json = await readFile(entry, 'utf8');
  const ad = adRulesFor(json)!;
  assert.equal(ad.doc.rules.length, 3);
  assert(adRulesFor(pcbFillRuleContext(saved).projectSource)?.has('Clearance'));
  const report = checkPCBGeometry({
    board: saved.pcb!,
    settings: resolvePCBDesignRules({}),
    schematic: saved.schematic,
    clearance: pcbDRCRuleContext(saved),
  });
  assert(report.issues.some((i) => i.ruleId === 'ad.routing-layers'));
  assert(report.issues.some((i) => i.ruleId === 'ad.net-antennae'));
  const other = compileAltiumRules(
    [
      rule('FanoutControl', { SCOPE1EXPRESSION: 'IsUnknownPredicate' }),
      rule('Height', { ENABLED: 'FALSE' }),
    ],
    metadata(),
  );
  assert.equal(other.matches.length, 0);
  assert.equal(other.warnings.length, 1);
});
test('a project with no matching plane keeps its plane policies available after later assignment', () => {
  const b = board();
  b.zones = [zone()];
  const rules = [
    rule('PlaneClearance', { CLEARANCE: '.8mm' }),
    rule('PlaneConnect', {
      PLANECONNECTSTYLE: 'Relief',
      RELIEFAIRGAP: '.48mm',
      RELIEFCONDUCTORWIDTH: '.35mm',
      RELIEFENTRIES: '4',
    }),
    rule('PolygonConnect', { CONNECTSTYLE: 'Direct' }),
  ];
  const regular = policy(rules);
  assert.equal(adZoneSettings(regular, b, b.zones[0])?.zone.padConnection, 'yes');
  const plane = policy(rules, { polygons: { z: { kind: 'plane', name: 'Power' } } });
  const filled = fillCopperZones(b, 0.15, { projectSource: source(plane) }).zones[0];
  assert.equal(filled.thermalGap, 0.48);
  assert.equal(filled.thermalBridge, 0.35);
  assert.equal(filled.clearance, 0.8);
  assert.equal(filled.padConnection, undefined);
  assert.ok(filled.filledPolygons?.length);
});
