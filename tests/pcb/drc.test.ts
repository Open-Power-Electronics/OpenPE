import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ProjectCore } from '../../core/project-core';
import { createPart, emptyCircuit, uid, type Circuit, type Point } from '../../lib/circuit';
import type { ComponentRuleDocument } from '../../lib/component-rules';
import { ownProjectData } from '../../lib/project/immutable';
import type { PadPlacementRuleDocument } from '../../lib/pad-placement-rules';
import { invalidatePCBFill, type BoardZone, type Footprint, type PCB } from '../../lib/pcb/board';
import { createEmptyPCB, flipPCBFootprint, padDrillPosition } from '../../lib/pcb/layout';
import {
  borrowFilledCopperPolygons,
  copperFillContour,
  filledCopperPolygons,
  intersectPolygons,
  pourIntersectsKeepout,
} from '../../lib/pcb/polygons';
import { fillCopperZones } from '../../lib/pcb/fill/solve';
import { defaultPCBDesignRules, runPCBDesignRules } from '../../lib/pcb/checks/drc';
import { projectFromNativeFiles } from '../../lib/kicad/project';
import {
  loadKiCadPCBDesignRuleLimits,
  workbenchPCBDesignRules,
  type DesignRuleSeverity,
  type PCBDesignRuleSeverities,
  type RuleCheckResult,
} from '../../lib/design-rule-checks';
import { readPCBDesignRuleSources } from '../../lib/pcb/clearance-sources';
import { createPCBRouter } from '../../lib/pcb/routing/router';

const rect = (a: number, b: number, c: number, d: number): Point[] => [
  { x: a, y: b },
  { x: c, y: b },
  { x: c, y: d },
  { x: a, y: d },
];
function outline(board: PCB, points = rect(-10, -10, 50, 40)) {
  board.graphics.push({
    id: uid(),
    layer: 'Edge.Cuts',
    kind: 'polygon',
    start: points[0],
    end: points.at(-1)!,
    points: points.slice(1, -1),
    width: 0.05,
  });
}
function fixture(): PCB {
  const board = createEmptyPCB();
  board.nets = [
    { id: uid(), name: 'OUT' },
    { id: uid(), name: 'GND' },
  ];
  outline(board);
  return board;
}
const track = (
  board: PCB,
  start: Point,
  end: Point,
  net = 0,
  layer: 'F.Cu' | 'B.Cu' = 'F.Cu',
  width = 0.4,
): PCB['tracks'][number] => ({
  id: uid(),
  start,
  end,
  netId: board.nets[net].id,
  layer,
  width,
});
function pad(board: PCB, x: number, y: number, net = 0): Footprint {
  const footprint: Footprint = {
    id: uid(),
    symbolId: null,
    libraryId: 'Test:Pad',
    reference: 'J1',
    x,
    y,
    rotation: 0,
    side: 'front',
    graphics: [],
    pads: [
      {
        id: uid(),
        number: '1',
        x: 0,
        y: 0,
        rotation: 0,
        shape: 'rect',
        size: { x: 2, y: 2 },
        type: 'smd',
        netId: board.nets[net].id,
      },
    ],
  };
  board.footprints.push(footprint);
  return footprint;
}
const zone = (board: PCB, points = rect(2, 2, 8, 8)): BoardZone => ({
  id: uid(),
  netId: board.nets[0].id,
  layer: 'F.Cu',
  outline: points,
  clearance: 0.25,
  minThickness: 0.2,
  thermalGap: 0.3,
  thermalBridge: 0.3,
});
const issues = (board: PCB, rule: string) =>
  runPCBDesignRules(board).issues.filter((issue) => issue.ruleId === rule);

function ruleComponent(schematic: Circuit, x: number) {
  const part = createPart(schematic, 'R', x, 0);
  part.fields = { ...part.fields, Footprint: 'Test:Pad' };
  schematic.parts.push(part);
  return part;
}

test('DRC checks each configured component gap and combines reciprocal distance limits', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const first = ruleComponent(schematic, 0);
  const second = ruleComponent(schematic, 12.7);
  const third = ruleComponent(schematic, 25.4);
  const firstFootprint = pad(board, 0, 0);
  firstFootprint.symbolId = first.id;
  const secondFootprint = pad(board, 3, 4);
  secondFootprint.symbolId = second.id;
  secondFootprint.side = 'back';
  const thirdFootprint = pad(board, 7, 0);
  thirdFootprint.symbolId = third.id;
  const distances: ComponentRuleDocument = {
    version: 1,
    bounds: { clearanceMm: 1 },
    rules: [
      { componentId: first.id, targetId: second.id, minimumMm: 3 },
      { componentId: second.id, targetId: first.id, maximumMm: 7 },
      { componentId: first.id, targetId: third.id, maximumMm: 5 },
    ],
  };
  const settings = {
    scopes: ['placement'] as const,
    severities: { 'pcb.component-distance': 'warning' } as const,
  };
  const check = () => runPCBDesignRules(board, settings, schematic, undefined, distances);
  let report = check();
  assert.deepEqual(report.checkedRules, [
    'pcb.component-clearance',
    'pcb.component-distance',
    'pcb.pad-distance',
  ]);
  assert.equal(report.issues.length, 1);
  assert.deepEqual(
    new Set(report.issues[0].objectIds),
    new Set([firstFootprint.id, secondFootprint.id]),
  );
  assert.deepEqual(report.issues[0].location, { x: 1.5, y: 2 });
  assert.equal(report.issues[0].severity, 'warning');
  assert.match(report.issues[0].message, /2\.2361 mm gap\. Keep away requires at least 3 mm/);
  secondFootprint.x = 6;
  secondFootprint.y = 0;
  thirdFootprint.x = 9;
  report = check();
  assert.equal(report.issues.length, 1);
  assert.match(report.issues[0].message, /7 mm gap\. Keep close requires at most 5 mm/);
  assert.ok(report.issues[0].objectIds.includes(thirdFootprint.id));
});

test('blank Keep away enforces project clearance even when the project-wide check is off', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const first = ruleComponent(schematic, 0);
  const second = ruleComponent(schematic, 12.7);
  const firstFootprint = pad(board, 0, 0);
  firstFootprint.symbolId = first.id;
  const secondFootprint = pad(board, 4, 0);
  secondFootprint.symbolId = second.id;
  const distances: ComponentRuleDocument = {
    version: 1,
    bounds: { clearanceMm: 3 },
    rules: [{ componentId: first.id, targetId: second.id, minimumMm: null }],
  };
  const check = (severities: PCBDesignRuleSeverities = {}) =>
    runPCBDesignRules(
      board,
      { scopes: ['placement'], severities },
      schematic,
      undefined,
      distances,
    );
  const local = check({ 'pcb.component-clearance': 'ignore', 'pcb.component-distance': 'warning' });
  assert.deepEqual(local.checkedRules, ['pcb.component-distance', 'pcb.pad-distance']);
  assert.equal(local.issues.length, 1);
  const [finding] = local.issues;
  assert.equal(finding.ruleId, 'pcb.component-distance');
  assert.equal(finding.severity, 'warning');
  assert.deepEqual(new Set(finding.objectIds), new Set([firstFootprint.id, secondFootprint.id]));
  assert.match(finding.message, /2 mm gap\. Keep away requires at least 3 mm/);
  assert.deepEqual(
    check().issues.map(({ ruleId }) => ruleId),
    ['pcb.component-distance'],
  );
  assert.deepEqual(
    check({ 'pcb.component-distance': 'ignore' }).issues.map(({ ruleId }) => ruleId),
    ['pcb.component-clearance'],
  );
});

test('project component clearance checks rotated courtyards across board faces without local rules', () => {
  const board = fixture();
  const first = pad(board, 0, 0);
  const second = pad(board, 3.5, 0);
  first.reference = 'J1';
  second.reference = 'J2';
  first.rotation = 90;
  second.side = 'back';
  const courtyard = (layer: 'F.CrtYd' | 'B.CrtYd', points: Point[]) => ({
    id: uid(),
    layer,
    kind: 'polygon' as const,
    start: points[0],
    end: points.at(-1)!,
    points: points.slice(1, -1),
    width: 0.1,
  });
  first.graphics = [courtyard('F.CrtYd', rect(-2, -1, 2, 1))];
  second.graphics = [courtyard('B.CrtYd', rect(-1, -1, 1, 1))];
  const check = (clearanceMm?: number, severity: DesignRuleSeverity = 'error') =>
    runPCBDesignRules(
      board,
      { severities: { 'pcb.component-clearance': severity } },
      undefined,
      undefined,
      { version: 1, bounds: clearanceMm === undefined ? {} : { clearanceMm }, rules: [] },
    );
  assert.ok(!check().issues.some(({ ruleId }) => ruleId === 'pcb.component-clearance'));
  assert.ok(!check(1.5).issues.some(({ ruleId }) => ruleId === 'pcb.component-clearance'));
  const report = check(1.6);
  const violations = report.issues.filter(({ ruleId }) => ruleId === 'pcb.component-clearance');
  assert.equal(violations.length, 1);
  assert.equal(violations[0].severity, 'error');
  assert.deepEqual(new Set(violations[0].objectIds), new Set([first.id, second.id]));
  assert.deepEqual(violations[0].location, { x: 1.75, y: 0 });
  assert.match(violations[0].message, /1\.5 mm gap and require at least 1\.6 mm/);
  assert.equal(report.complete, true);
  assert.equal(
    check(1.6, 'warning').issues.find(({ ruleId }) => ruleId === 'pcb.component-clearance')
      ?.severity,
    'warning',
  );
  const disabled = check(1.6, 'ignore');
  assert.ok(!disabled.checkedRules.includes('pcb.component-clearance'));
  assert.ok(!disabled.issues.some(({ ruleId }) => ruleId === 'pcb.component-clearance'));

  second.graphics = [
    {
      id: uid(),
      layer: 'B.CrtYd',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      width: 0.1,
    },
  ];
  const partial = check(1.6);
  assert.equal(partial.complete, false);
  assert.match(
    partial.issues.find(({ ruleId }) => ruleId === 'pcb.coverage')?.message ?? '',
    /Component clearance for J2 requires a measurable footprint outline/,
  );
  assert.ok(!partial.issues.some(({ ruleId }) => ruleId === 'pcb.component-clearance'));
});

test('DRC marks unquantified and unplaced component distance rules incomplete', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const first = ruleComponent(schematic, 0);
  const second = ruleComponent(schematic, 12.7);
  const distances: ComponentRuleDocument = {
    version: 1,
    bounds: {},
    rules: [{ componentId: first.id, targetId: second.id, maximumMm: null }],
  };
  const firstFootprint = pad(board, 0, 0);
  firstFootprint.symbolId = first.id;
  const check = () => runPCBDesignRules(board, {}, schematic, undefined, distances);
  let report = check();
  assert.equal(report.complete, false);
  assert.match(
    report.issues.find(({ ruleId }) => ruleId === 'pcb.coverage')?.message ?? '',
    /requires two uniquely placed footprints/,
  );
  const secondFootprint = pad(board, 3, 4);
  secondFootprint.symbolId = second.id;
  report = check();
  assert.equal(report.complete, false);
  const coverage = report.issues.filter(({ ruleId }) => ruleId === 'pcb.coverage');
  assert.equal(coverage.length, 1);
  assert.match(coverage[0].message, /Set the maximum distance limit/);
  assert.deepEqual(
    new Set(coverage[0].objectIds),
    new Set([firstFootprint.id, secondFootprint.id]),
  );
  assert.ok(!report.issues.some(({ ruleId }) => ruleId === 'pcb.component-distance'));
});

test('pad placement DRC checks reciprocal XY copper gaps across board faces and honors severity', () => {
  const board = fixture();
  const first = pad(board, 0, 0);
  const second = pad(board, 4, 0, 1);
  second.reference = 'J2';
  second.side = 'back';
  second.pads[0].shape = 'circle';
  second.pads[0].locked = true;
  const padId = first.pads[0].id;
  const targetId = second.pads[0].id;
  const distances: PadPlacementRuleDocument = {
    version: 1,
    rules: [
      { padId, targetId, targetKind: 'pad', minimumMm: 3 },
      { padId: targetId, targetId: padId, targetKind: 'pad', maximumMm: 5 },
    ],
  };
  const check = (severity: DesignRuleSeverity = 'warning') =>
    runPCBDesignRules(
      board,
      { scopes: ['placement'], severities: { 'pcb.pad-distance': severity } },
      undefined,
      undefined,
      undefined,
      distances,
    );
  const firstReport = check();
  assert.equal(firstReport.issues.length, 1);
  const [firstIssue] = firstReport.issues;
  assert.equal(firstIssue.ruleId, 'pcb.pad-distance');
  assert.equal(firstIssue.severity, 'warning');
  assert.deepEqual(new Set(firstIssue.objectIds), new Set([padId, targetId]));
  assert.deepEqual(firstIssue.location, { x: 2, y: 0 });
  assert.match(firstIssue.message, /2 mm gap\. Keep away requires at least 3 mm/);
  second.x = 5;
  assert.deepEqual(check().issues, []);
  second.x = 8;
  const secondReport = check('error');
  assert.equal(secondReport.issues.length, 1);
  const [secondIssue] = secondReport.issues;
  assert.equal(secondIssue.severity, 'error');
  assert.match(secondIssue.message, /6 mm gap\. Keep close requires at most 5 mm/);
  const ignored = check('ignore');
  assert.equal(ignored.checkedRules.includes('pcb.pad-distance'), false);
  assert.deepEqual(ignored.issues, []);
});

test('pad placement DRC uses the rotated component envelope and its body fallback', () => {
  const board = fixture();
  const first = pad(board, 0, 0);
  const second = pad(board, 5, 0, 1);
  second.reference = 'J2';
  second.rotation = 90;
  const courtyard = rect(-1, -2, 1, 2);
  const padId = first.pads[0].id;
  second.graphics = [
    {
      id: uid(),
      layer: 'F.CrtYd',
      kind: 'polygon',
      start: courtyard[0],
      end: courtyard.at(-1)!,
      points: courtyard.slice(1, -1),
      width: 0.1,
    },
  ];
  const distances: PadPlacementRuleDocument = {
    version: 1,
    rules: [
      { padId, targetId: second.id, targetKind: 'footprint', minimumMm: 2.5 },
      { padId, targetId: first.id, targetKind: 'footprint', maximumMm: 0 },
    ],
  };
  const check = () =>
    runPCBDesignRules(board, { scopes: ['placement'] }, undefined, undefined, undefined, distances);
  const issues = check().issues;
  assert.equal(issues.length, 1);
  assert.equal(issues[0].ruleId, 'pcb.pad-distance');
  assert.deepEqual(issues[0].objectIds, [padId, second.id]);
  assert.match(issues[0].message, /J1 pad 1 and J2 have a 2 mm gap/);
  second.graphics = [];
  assert.deepEqual(check().issues, []);
  second.graphics = [
    { id: uid(), layer: 'F.CrtYd', start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, width: 0.1 },
  ];
  const partial = check();
  assert.equal(partial.issues.length, 1);
  assert.equal(partial.issues[0].ruleId, 'pcb.coverage');
  assert.deepEqual(partial.issues[0].objectIds, [padId, second.id]);
  assert.match(
    partial.issues[0].message,
    /J1 pad 1 and J2 requires a measurable copper land and footprint outline/,
  );
});

test('component-to-pad limits share a physical check with reciprocal pad-to-component rules', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const component = ruleComponent(schematic, 0);
  const footprint = pad(board, 0, 0);
  footprint.symbolId = component.id;
  const targetFootprint = pad(board, 4, 0, 1);
  targetFootprint.reference = 'J2';
  targetFootprint.side = 'back';
  const targetPad = targetFootprint.pads[0];
  const componentRules: ComponentRuleDocument = {
    version: 1,
    bounds: {},
    rules: [{ componentId: component.id, targetKind: 'pad', targetId: targetPad.id, minimumMm: 3 }],
  };
  const padRules: PadPlacementRuleDocument = {
    version: 1,
    rules: [
      {
        padId: targetPad.id,
        targetKind: 'footprint',
        targetId: footprint.id,
        minimumMm: 2.5,
        maximumMm: 5,
      },
    ],
  };
  const check = (severity: DesignRuleSeverity = 'warning') =>
    runPCBDesignRules(
      board,
      {
        scopes: ['placement'],
        severities: { 'pcb.component-distance': 'ignore', 'pcb.pad-distance': severity },
      },
      schematic,
      undefined,
      componentRules,
      padRules,
    );
  const minimum = check().issues;
  assert.equal(minimum.length, 1);
  assert.equal(minimum[0].ruleId, 'pcb.pad-distance');
  assert.equal(minimum[0].severity, 'warning');
  assert.deepEqual(minimum[0].objectIds, [targetPad.id, footprint.id]);
  assert.deepEqual(minimum[0].location, { x: 2, y: 0 });
  assert.match(minimum[0].message, /2 mm gap\. Keep away requires at least 3 mm/);
  targetFootprint.x = 6;
  assert.deepEqual(check().issues, []);
  targetFootprint.x = 8;
  const maximum = check().issues;
  assert.equal(maximum.length, 1);
  assert.match(maximum[0].message, /6 mm gap\. Keep close requires at most 5 mm/);
  assert.deepEqual(check('ignore').issues, []);
});

test('DRC checks reciprocal component routed limits independently of the Euclidean gap', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const first = ruleComponent(schematic, 0);
  const second = ruleComponent(schematic, 12.7);
  const firstFootprint = pad(board, 0, 0);
  const secondFootprint = pad(board, 6, 0);
  firstFootprint.symbolId = first.id;
  secondFootprint.symbolId = second.id;
  board.tracks.push(
    track(board, { x: 0, y: 0 }, { x: 0, y: 4 }),
    track(board, { x: 0, y: 4 }, { x: 6, y: 4 }),
    track(board, { x: 6, y: 4 }, { x: 6, y: 0 }),
  );
  const rules: ComponentRuleDocument = {
    version: 1,
    bounds: {},
    rules: [
      { componentId: first.id, targetId: second.id, minimumMm: 5, maximumRoutedMm: 10 },
      { componentId: second.id, targetId: first.id, maximumRoutedMm: 12 },
    ],
  };
  const check = (severity: DesignRuleSeverity = 'warning') =>
    runPCBDesignRules(
      board,
      { scopes: ['placement'], severities: { 'pcb.component-distance': severity } },
      schematic,
      undefined,
      rules,
    );
  const findings = check().issues;
  assert.equal(findings.length, 2);
  assert.ok(
    findings.every(
      ({ ruleId, severity, location }) =>
        ruleId === 'pcb.component-distance' &&
        severity === 'warning' &&
        location?.x === 3 &&
        location.y === 0,
    ),
  );
  assert.ok(findings.some(({ message }) => /4 mm gap.*at least 5 mm/.test(message)));
  assert.ok(findings.some(({ message }) => /14 mm routed distance.*at most 10 mm/.test(message)));
  assert.deepEqual(check('ignore').issues, []);
});

test('DRC shares mixed routed limits and reports disconnected copper as unmeasurable', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const component = ruleComponent(schematic, 0);
  const footprint = pad(board, 0, 0);
  footprint.symbolId = component.id;
  const targetFootprint = pad(board, 6, 0);
  targetFootprint.reference = 'J2';
  const targetPad = targetFootprint.pads[0];
  board.tracks.push(track(board, { x: 0, y: 0 }, { x: 6, y: 0 }));
  const componentRules: ComponentRuleDocument = {
    version: 1,
    bounds: {},
    rules: [
      {
        componentId: component.id,
        targetId: targetPad.id,
        targetKind: 'pad',
        minimumRoutedMm: 8,
      },
    ],
  };
  const padRules: PadPlacementRuleDocument = {
    version: 1,
    rules: [
      {
        padId: targetPad.id,
        targetId: footprint.id,
        targetKind: 'footprint',
        minimumRoutedMm: 7,
        maximumRoutedMm: null,
      },
    ],
  };
  const check = () => runPCBDesignRules(board, {}, schematic, undefined, componentRules, padRules);
  const connected = check().issues;
  assert.equal(connected.length, 1);
  assert.equal(connected[0].ruleId, 'pcb.pad-distance');
  assert.deepEqual(connected[0].objectIds, [targetPad.id, footprint.id]);
  assert.match(connected[0].message, /6 mm routed distance.*at least 8 mm/);

  board.tracks = [];
  const disconnected = check();
  assert.equal(disconnected.complete, false);
  assert.ok(!disconnected.issues.some(({ ruleId }) => ruleId === 'pcb.pad-distance'));
  const measurements = disconnected.issues.filter(({ ruleId }) => ruleId === 'pcb.coverage');
  assert.equal(measurements.length, 1);
  assert.deepEqual(measurements[0].objectIds, [targetPad.id, footprint.id]);
  assert.match(measurements[0].message, /Routed distance .* cannot be measured/);

  componentRules.rules[0].minimumRoutedMm = null;
  padRules.rules[0].minimumRoutedMm = null;
  assert.deepEqual(check(), runPCBDesignRules(board, {}, schematic));
});

test('component-to-pad preferences carry no threshold and numeric rules require both endpoints', () => {
  const board = fixture();
  const schematic = emptyCircuit();
  const component = ruleComponent(schematic, 0);
  const target = pad(board, 4, 0).pads[0];
  const check = (minimumMm: number | null, targetId = target.id) =>
    runPCBDesignRules(board, {}, schematic, undefined, {
      version: 1,
      bounds: {},
      rules: [
        { componentId: component.id, targetKind: 'pad', targetId, minimumMm, maximumMm: null },
      ],
    });
  assert.deepEqual(check(null), runPCBDesignRules(board, {}, schematic));
  const unplaced = check(3);
  assert.equal(unplaced.complete, false);
  assert.equal(unplaced.issues.length, 1);
  assert.equal(unplaced.issues[0].ruleId, 'pcb.coverage');
  assert.deepEqual(unplaced.issues[0].objectIds, [target.id]);
  assert.match(unplaced.issues[0].message, /requires a uniquely placed footprint/);
  const placed = pad(board, 0, 0, 1);
  placed.symbolId = component.id;
  const missing = check(3, uid());
  assert.equal(missing.complete, false);
  assert.equal(missing.issues.length, 1);
  assert.match(
    missing.issues[0].message,
    /requires a measurable copper land and footprint outline/,
  );
  const self = check(3, placed.pads[0].id);
  assert.equal(self.complete, false);
  assert.equal(self.issues.length, 1);
  assert.match(self.issues[0].message, /a pad on another footprint/);
});

test('blank pad rules remain preferences and numeric pad rules require measurable copper', () => {
  const board = fixture();
  const first = pad(board, 0, 0);
  const second = pad(board, 4, 0, 1);
  second.reference = 'J2';
  second.pads[0].layers = ['F.Mask'];
  const padId = first.pads[0].id;
  const targetId = second.pads[0].id;
  const base = runPCBDesignRules(board);
  assert.equal(base.complete, true);
  const check = (minimumMm: number | null) =>
    runPCBDesignRules(board, {}, undefined, undefined, undefined, {
      version: 1,
      rules: [{ padId, targetId, targetKind: 'pad', minimumMm, maximumMm: null }],
    });
  assert.deepEqual(check(null), base);
  const numeric = check(3);
  assert.equal(numeric.complete, false);
  assert.equal(numeric.issues.length, 1);
  const [coverage] = numeric.issues;
  assert.equal(coverage.ruleId, 'pcb.coverage');
  assert.deepEqual(new Set(coverage.objectIds), new Set([padId, targetId]));
  assert.match(coverage.message, /requires two measurable copper lands/);
});

test('numeric pad placement bounds near a rounded contour report uncertain coverage', () => {
  const board = fixture();
  const first = pad(board, 0, 0);
  const second = pad(board, 4, 0, 1);
  first.pads[0].shape = 'roundrect';
  first.pads[0].roundrectRatio = 0.25;
  const report = runPCBDesignRules(board, {}, undefined, undefined, undefined, {
    version: 1,
    rules: [
      { padId: first.pads[0].id, targetId: second.pads[0].id, targetKind: 'pad', minimumMm: 2 },
    ],
  });
  assert.equal(report.complete, false);
  assert.deepEqual(
    report.issues.map(({ ruleId }) => ruleId),
    ['pcb.geometry-limit'],
  );
  assert.match(report.issues[0].message, /too close to the minimum to resolve/);
});

test('DRC and checked routing use a footprint clearance unless the pad explicitly overrides it', () => {
  const board = fixture();
  const footprint = pad(board, 8, 8);
  footprint.copperClearance = 0.75;
  const route = track(board, { x: 5, y: 9.6 }, { x: 11, y: 9.6 }, 1);
  board.tracks.push(route);
  const settings = { scopes: ['clearance'] as const, clearance: 0.2, useKiCadClearance: true };
  const checkedRoute = () =>
    createPCBRouter(
      { ...board, tracks: [] },
      { layer: 'F.Cu', netId: route.netId, width: route.width, clearance: 0.2 },
    ).validate([route.start, route.end]);
  assert.match(runPCBDesignRules(board, settings).issues[0].message, /pad or footprint override/);
  assert.ok(checkedRoute());
  footprint.pads[0].copperClearance = 0;
  assert.deepEqual(runPCBDesignRules(board, settings).issues, []);
  assert.equal(checkedRoute(), '');
});

test('copper-to-hole checks retain nearby findings and order with thousands of distant pairs', () => {
  const board = fixture();
  const drill = (x: number, y: number) => {
    const footprint = pad(board, x, y);
    const hole = footprint.pads[0];
    Object.assign(hole, {
      type: 'np_thru_hole',
      shape: 'circle',
      netId: null,
      drill: 0.2,
      size: { x: 0.2, y: 0.2 },
    });
    return hole.id;
  };
  const upper = drill(0.75, 0.4);
  for (let i = 0; i < 1300; i++) drill(i * 3, 20);
  const lower = drill(0.25, -0.4);
  board.tracks = Array.from({ length: 1600 }, (_, i) =>
    track(board, { x: i * 3, y: 0 }, { x: i * 3 + 1, y: 0 }),
  );
  const report = runPCBDesignRules(board, { scopes: ['holes'] });
  assert.deepEqual(
    report.issues.map(({ ruleId, objectIds }) => [ruleId, objectIds]),
    [
      ['pcb.copper-hole', [board.tracks[0].id, upper]],
      ['pcb.copper-hole', [board.tracks[0].id, lower]],
    ],
  );
  assert.equal(report.truncated, false);
});

test('saved copper borrowing reuses exact owned contours and detaches public geometry', () => {
  const board = fixture();
  const pour = zone(board);
  pour.filledPolygons = [{ points: rect(2, 2, 8, 8) }];
  board.zones.push(pour);
  const basis = ownProjectData(board);
  const first = borrowFilledCopperPolygons(basis).get(pour.id)!;
  assert.equal(borrowFilledCopperPolygons(basis, board.nets[0].id).get(pour.id), first);
  assert.equal(borrowFilledCopperPolygons(basis, board.nets[1].id).size, 0);
  assert.equal(borrowFilledCopperPolygons(board, board.nets[1].id).size, 0);
  const edited = ownProjectData(
    { ...basis, tracks: [track(basis, { x: 10, y: 5 }, { x: 20, y: 5 })] },
    basis,
  );
  assert.equal(borrowFilledCopperPolygons(edited).get(pour.id), first);
  assert.ok(Object.isFrozen(first[0].outer[0]));
  const detached = filledCopperPolygons(basis).get(pour.id)!;
  assert.deepEqual(detached, first);
  detached[0].outer[0].x += 1;
  assert.notDeepEqual(detached, first);

  const changed = ownProjectData(
    { ...basis, zones: [{ ...basis.zones[0], filledPolygons: [{ points: rect(2, 2, 4, 4) }] }] },
    basis,
  );
  assert.notDeepEqual(borrowFilledCopperPolygons(changed).get(pour.id), first);
  const callerFrozen = Object.freeze(board);
  const previous = borrowFilledCopperPolygons(callerFrozen).get(pour.id);
  pour.filledPolygons = [{ points: rect(2, 2, 3, 3) }];
  assert.notDeepEqual(borrowFilledCopperPolygons(callerFrozen).get(pour.id), previous);
  assert.deepEqual(borrowFilledCopperPolygons(basis).get(pour.id), first);
});

test('foreign-net contact is a short only on common copper layers; same-net contact is legal', () => {
  const board = fixture();
  board.tracks = [
    track(board, { x: 0, y: 5 }, { x: 10, y: 5 }),
    track(board, { x: 5, y: 0 }, { x: 5, y: 10 }, 1),
  ];
  assert.equal(issues(board, 'pcb.short').length, 1);
  board.tracks[1].layer = 'B.Cu';
  assert.equal(issues(board, 'pcb.short').length, 0);
  board.tracks[1].layer = 'F.Cu';
  board.tracks[1].netId = board.nets[0].id;
  const report = runPCBDesignRules(board);
  assert.equal(report.issues.length, 0);
  assert.equal(report.complete, true);
});

test('clearance uses trace widths and accepts the exact configured gap, while zero still checks shorts', () => {
  const board = fixture();
  board.tracks = [
    track(board, { x: 0, y: 0 }, { x: 10, y: 0 }),
    track(board, { x: 0, y: 0.53 }, { x: 10, y: 0.53 }, 1),
  ];
  assert.equal(issues(board, 'pcb.clearance').length, 1);
  board.tracks[1].start.y = board.tracks[1].end.y = 0.55;
  assert.equal(issues(board, 'pcb.clearance').length, 0);
  board.tracks[1].start.y = board.tracks[1].end.y = 0.3;
  assert.equal(
    runPCBDesignRules(board, { clearance: 0 }).issues.filter((i) => i.ruleId === 'pcb.short')
      .length,
    1,
  );
});

test('KiCad board limits can be overridden and a size-only report skips unrelated rules', () => {
  const limits = loadKiCadPCBDesignRuleLimits(
    JSON.stringify({
      board: {
        design_settings: {
          rules: { min_clearance: 0.1, min_via_diameter: 0.5, min_through_hole_diameter: 0.3 },
        },
      },
      net_settings: { classes: [{ name: 'Default', clearance: 0.23 }] },
    }),
  );
  assert.equal(limits.clearance, 0.1);
  assert.equal(limits.minThroughHole, 0.3);
  assert.equal(limits.minViaDiameter, 0.5);
  assert.throws(
    () =>
      loadKiCadPCBDesignRuleLimits(
        '{"board":{"design_settings":{"rules":{"min_via_diameter":"0.5"}}}}',
      ),
    /min_via_diameter/,
  );
  const board = fixture();
  board.graphics = [];
  board.vias = [
    { id: uid(), x: 5, y: 5, diameter: 0.499999, drill: 0.29, netId: board.nets[0].id },
  ];
  const footprint = pad(board, 5, 5, 1);
  footprint.pads[0].type = 'np_thru_hole';
  footprint.pads[0].drill = 0.2;
  board.zones = [zone(board)];
  const before = structuredClone(board);
  const report = runPCBDesignRules(board, { ...limits, scopes: ['dimensions'], minAnnularRing: 0 });
  assert.equal(report.complete, false);
  assert.deepEqual(
    report.issues.map((issue) => issue.ruleId),
    ['pcb.pad-drill', 'pcb.via-drill', 'pcb.via-diameter'],
  );
  assert.ok(!report.checkedRules.includes('pcb.outline'));
  const adjusted = runPCBDesignRules(board, {
    ...limits,
    scopes: ['dimensions'],
    minAnnularRing: 0,
    minViaDiameter: 0.499999,
    minThroughHole: 0.2,
  });
  assert.deepEqual(adjusted.issues, []);
  assert.deepEqual(board, before);
});

test('saved-zone clearance is applied to its fill only when selected', () => {
  const board = fixture();
  const outline = rect(2, 2, 8, 8);
  board.zones = [{ ...zone(board, outline), filledPolygons: [{ points: outline }] }];
  board.tracks = [track(board, { x: 2, y: 8.4 }, { x: 8, y: 8.4 }, 1)];
  const settings = { clearance: 0.15, scopes: ['clearance'] as const };
  assert.deepEqual(runPCBDesignRules(board, settings).issues, []);
  const report = runPCBDesignRules(board, { ...settings, useZoneClearance: true });
  assert.deepEqual(
    report.issues.map((issue) => issue.ruleId),
    ['pcb.clearance'],
  );
  assert.match(report.issues[0].message, /requires 0\.25 mm/);
  assert.equal(report.complete, false);
  assert.deepEqual(
    runPCBDesignRules(board, {
      ...settings,
      useZoneClearance: true,
      clearanceOverrides: [{ key: `zone:${board.zones[0].id}`, clearance: 0.25, enabled: false }],
    }).issues,
    [],
  );
});

test('whole-name net-class wildcards select clearances and reject ambiguous assignments', () => {
  const pcb = fixture();
  pcb.nets[0].name = '/Control.A/AC2';
  pcb.tracks = [
    track(pcb, { x: 0, y: 0 }, { x: 8, y: 0 }),
    track(pcb, { x: 0, y: 0.7 }, { x: 8, y: 0.7 }, 1),
  ];
  const report = (...patterns: string[]) => {
    const entry = 'wildcards.kicad_pro';
    const source = JSON.stringify({
      net_settings: {
        classes: [
          { name: 'Default', clearance: 0.2 },
          { name: 'Power', clearance: 0.5 },
        ],
        netclass_patterns: patterns.map((pattern) => ({
          pattern,
          netclass: pattern === '*' ? 'Default' : 'Power',
        })),
      },
    });
    const sources = readPCBDesignRuleSources({
      pcb,
      nativeFiles: { entry, files: [{ name: entry, source }] },
    });
    return runPCBDesignRules(pcb, { useKiCadClearance: true }, undefined, sources);
  };
  for (const pattern of ['/Control.A/AC*', '*/AC?', '*trol.A*', '/Control.A/AC2*']) {
    const result = report(pattern, '*AC2');
    assert.equal(result.complete, true);
    assert.match(report(pattern).issues[0].message, /net class Power/);
  }
  for (const pattern of ['AC*', '*/AC', '*/AC??', '/ControlXA/*', '*/ac?'])
    assert.deepEqual(report(pattern).issues, []);
  for (const result of [
    report('*AC2', '*'),
    report('*AC2', pcb.nets[0].name, '*'),
    report('AC\\*'),
  ]) {
    assert.equal(result.complete, false);
    assert.ok(result.issues.some((i) => i.ruleId === 'pcb.unsupported-clearance-rule'));
  }
});

test('native net-class limits and overrides participate in clearance checks', () => {
  const pcb = fixture();
  pcb.tracks = [
    track(pcb, { x: 0, y: 0 }, { x: 8, y: 0 }),
    track(pcb, { x: 0, y: 0.7 }, { x: 8, y: 0.7 }, 1),
  ];
  const entry = 'test.kicad_pro';
  const nativeFiles = {
    entry,
    files: [
      {
        name: entry,
        source: JSON.stringify({
          net_settings: {
            classes: [
              { name: 'Default', clearance: 0.2 },
              { name: 'Power', clearance: 0.5 },
            ],
            netclass_patterns: [{ pattern: 'OUT', netclass: 'Power' }],
          },
        }),
      },
    ],
  };
  const sources = readPCBDesignRuleSources({ pcb, nativeFiles });
  const settings = { useKiCadClearance: true };
  assert.match(
    runPCBDesignRules(pcb, settings, undefined, sources).issues[0].message,
    /requires 0\.5 mm \(net class Power\)/,
  );
  assert.deepEqual(
    runPCBDesignRules(
      pcb,
      {
        ...settings,
        clearanceOverrides: [{ key: 'class:Power', clearance: 0.25 }],
      },
      undefined,
      sources,
    ).issues,
    [],
  );
  const unsupported = readPCBDesignRuleSources({
    pcb,
    nativeFiles: {
      entry,
      files: [
        ...nativeFiles.files,
        {
          name: 'test.kicad_dru',
          source:
            '(version 1) (rule custom (constraint clearance (min 1mm)) (condition "A.Layer == \'F.Cu\'"))',
        },
      ],
    },
  });
  const partial = runPCBDesignRules(pcb, settings, undefined, unsupported);
  assert.equal(partial.complete, false);
  assert.ok(partial.notes.some((note) => note.includes('Unsupported KiCad rule')));
});

test('independent unassigned copper is reported as unknown contact rather than silently treated as one net', () => {
  const board = fixture();
  pad(board, 5, 5).pads[0].netId = null;
  pad(board, 5.5, 5).pads[0].netId = null;
  const report = runPCBDesignRules(board);
  assert.equal(report.complete, false);
  assert.ok(
    report.issues.some((i) => i.ruleId === 'pcb.unassigned-copper' && i.severity === 'warning'),
  );
});

test('drill spacing uses actual round holes across nets and respects its independent switch', () => {
  const board = fixture();
  const part = pad(board, 5, 5);
  part.pads[0].type = 'np_thru_hole';
  part.pads[0].drill = 0.8;
  const viaId = uid();
  board.vias = [{ id: viaId, x: 5.8, y: 5, diameter: 0.6, drill: 0.4, netId: board.nets[1].id }];
  const settings = { scopes: ['holes'] as const, copperToHole: 0, holeToHole: 0.21 };
  const report = runPCBDesignRules(board, settings);
  assert.deepEqual(
    report.issues.map((issue) => issue.ruleId),
    ['pcb.hole-spacing'],
  );
  assert.deepEqual(new Set(report.issues[0].objectIds), new Set([part.pads[0].id, viaId]));
  assert.match(report.issues[0].message, /0\.2 mm; requires 0\.21 mm/);
  const spacingOnly = runPCBDesignRules(board, {
    ...settings,
    severities: { 'pcb.copper-hole': 'ignore' },
  });
  assert.deepEqual(spacingOnly.issues, report.issues);
  assert.deepEqual(runPCBDesignRules(board, { ...settings, holeToHole: 0.2 }).issues, []);
  const disabled = runPCBDesignRules(board, {
    ...settings,
    severities: { 'pcb.hole-spacing': 'ignore' },
  });
  assert.deepEqual(disabled.issues, []);
  assert.deepEqual(disabled.checkedRules, ['pcb.copper-hole', 'pcb.holes-co-located']);
});

test('co-located round drills use physical centres, common spans and independent severity', () => {
  const board = fixture();
  const part = pad(board, 5, 5);
  const hole = part.pads[0];
  Object.assign(hole, { type: 'np_thru_hole', drill: 0.8, drillOffset: { x: 0.25, y: 0 } });
  const via = { id: uid(), x: 5.250499, y: 5, diameter: 0.6, drill: 0.4, netId: board.nets[1].id };
  board.vias = [via];
  const settings = {
    scopes: ['holes'] as const,
    severities: { 'pcb.copper-hole': 'ignore' as const },
    holeToHole: 0,
  };
  const [coLocated] = runPCBDesignRules(board, settings).issues;
  assert.equal(coLocated.ruleId, 'pcb.holes-co-located');
  assert.equal(coLocated.severity, 'warning');
  assert.deepEqual(coLocated.objectIds, [hole.id, via.id].sort());
  assert.equal(runPCBDesignRules(board, { ...settings, holeToHole: 0.2 }).issues.length, 1);
  assert.deepEqual(
    runPCBDesignRules(board, {
      ...settings,
      holeToHole: 0.2,
      severities: { ...settings.severities, 'pcb.holes-co-located': 'ignore' },
    }).issues,
    [],
  );
  via.x = 5.2505;
  assert.deepEqual(runPCBDesignRules(board, settings).issues, []);
  assert.equal(
    runPCBDesignRules(board, { ...settings, holeToHole: 0.2 }).issues[0].ruleId,
    'pcb.hole-spacing',
  );

  board.layers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];
  board.footprints = [];
  board.vias = [
    { ...via, span: { kind: 'blind', start: 'F.Cu', end: 'In1.Cu' } },
    { ...via, id: uid(), span: { kind: 'blind', start: 'In2.Cu', end: 'B.Cu' } },
  ];
  assert.deepEqual(runPCBDesignRules(board, settings).issues, []);
});

test('hole clearance reaches the far end of a rotated, offset slot', () => {
  const board = fixture();
  const part = pad(board, 5, 5);
  part.rotation = 90;
  Object.assign(part.pads[0], {
    type: 'np_thru_hole',
    netId: null,
    shape: 'oval',
    size: { x: 4, y: 0.8 },
    drill: 0.8,
    drillSlot: { axis: 'x', length: 4 },
    drillOffset: { x: 0.5, y: 0 },
  });
  const viaId = uid();
  board.vias = [{ id: viaId, x: 5, y: 2.2, diameter: 0.5, drill: 0.4, netId: board.nets[1].id }];
  const report = runPCBDesignRules(board, {
    scopes: ['holes'],
    copperToHole: 0.1,
    holeToHole: 0.2,
  });
  assert.deepEqual(report.issues.map((issue) => issue.ruleId).sort(), [
    'pcb.copper-hole',
    'pcb.hole-spacing',
  ]);
  assert.ok(report.issues.every((issue) => issue.objectIds.includes(viaId)));
});

test('silkscreen geometry and visible text dimensions run as separate configurable checks', () => {
  const board = fixture();
  const part = pad(board, 0, 0);
  const stroke = {
    id: uid(),
    layer: 'F.SilkS' as const,
    start: { x: 1, y: 1 },
    end: { x: 5, y: 1 },
    width: 0.1,
  };
  part.graphics = [stroke];
  const neighbour = { ...stroke, id: uid(), start: { x: 1, y: 1.2 }, end: { x: 5, y: 1.2 } };
  const text = {
    id: uid(),
    layer: 'F.SilkS' as const,
    kind: 'text' as const,
    width: 0,
    start: { x: 12, y: 8 },
    end: { x: 12, y: 8 },
    text: { value: 'A', size: { x: 0.5, y: 0.6 }, thickness: 0.07, rotation: 0 },
  };
  board.graphics.push(neighbour, { ...neighbour, id: uid(), layer: 'B.SilkS' }, text, {
    ...text,
    id: uid(),
    text: { ...text.text, hidden: true },
  });
  const settings = {
    scopes: ['silkscreen'] as const,
    minSilkClearance: 0.15,
    minTextHeight: 0.8,
    minTextThickness: 0.08,
  };
  const report = runPCBDesignRules(board, settings);
  assert.deepEqual(report.issues.map(({ ruleId }) => ruleId).sort(), [
    'pcb.silk-clearance',
    'pcb.silk-text-height',
    'pcb.silk-text-thickness',
  ]);
  assert.match(
    report.issues.find(({ ruleId }) => ruleId === 'pcb.silk-clearance')!.message,
    /0\.1 mm/,
  );
  const reconfigured = runPCBDesignRules(board, {
    ...settings,
    severities: { 'pcb.silk-clearance': 'ignore', 'pcb.silk-text-height': 'warning' },
  });
  assert.deepEqual(
    reconfigured.issues.map(({ ruleId, severity }) => [ruleId, severity]),
    [
      ['pcb.silk-text-height', 'warning'],
      ['pcb.silk-text-thickness', 'error'],
    ],
  );
  assert.ok(!reconfigured.checkedRules.includes('pcb.silk-clearance'));
});

test('silkscreen checks clip at the outer edge and cutouts and honor the requested gap', () => {
  const board = fixture();
  outline(board, rect(10, 10, 12, 12));
  const silk = (start: Point, end: Point) => ({
    id: uid(),
    layer: 'F.SilkS' as const,
    start,
    end,
    width: 0.1,
  });
  const edgeStroke = silk({ x: -11, y: 2 }, { x: -9, y: 2 });
  const outside = silk({ x: -10.15, y: 4 }, { x: -10.15, y: 6 });
  const outsideOverlap = silk({ x: -10.03, y: 5 }, { x: -10.03, y: 6 });
  const close = silk({ x: -9.85, y: 4 }, { x: -9.85, y: 6 });
  const cutoutStroke = silk({ x: 9, y: 11 }, { x: 11, y: 11 });
  board.graphics.push(edgeStroke, outside, outsideOverlap, close, cutoutStroke);
  const settings = { scopes: ['silkscreen'] as const };
  const edgeFindings = (config = {}) =>
    runPCBDesignRules(board, { ...settings, ...config }).issues.filter(
      ({ ruleId }) => ruleId === 'pcb.silk-edge',
    );
  assert.deepEqual(
    edgeFindings().map(({ objectIds }) => objectIds),
    [[edgeStroke.id], [outsideOverlap.id], [cutoutStroke.id]],
  );
  assert.deepEqual(
    edgeFindings({ minSilkClearance: 0.15 }).map(({ objectIds }) => objectIds),
    [[edgeStroke.id], [outsideOverlap.id], [close.id], [cutoutStroke.id]],
  );
  assert.equal(
    edgeFindings().every(({ severity }) => severity === 'warning'),
    true,
  );
  assert.deepEqual(edgeFindings({ severities: { 'pcb.silk-edge': 'ignore' } }), []);

  const openEdge = {
    ...edgeStroke,
    id: uid(),
    layer: 'Edge.Cuts' as const,
    start: { x: -10, y: 0 },
    end: { x: -10, y: 8 },
  };
  board.graphics = [openEdge, edgeStroke, outside];
  const partial = runPCBDesignRules(board);
  assert.equal(partial.complete, false);
  assert.ok(partial.issues.some(({ ruleId }) => ruleId === 'pcb.outline'));
  assert.deepEqual(
    partial.issues
      .filter(({ ruleId }) => ruleId === 'pcb.silk-edge')
      .map(({ objectIds }) => objectIds),
    [[edgeStroke.id]],
  );
  assert.ok(!partial.checkedRules.includes('pcb.copper-edge'));
});

test('circular pad/via contacts and minimum rings do not depend on polygon sample angles', () => {
  const board = fixture();
  const a = pad(board, 5, 5);
  a.pads[0].shape = 'circle';
  a.pads[0].size = { x: 0.6, y: 0.6 };
  a.pads[0].type = 'thru_hole';
  a.pads[0].drill = 0.3;
  const angle = Math.PI / 24;
  const b = pad(board, 5 + 0.599 * Math.cos(angle), 5 + 0.599 * Math.sin(angle), 1);
  b.pads[0].shape = 'circle';
  b.pads[0].size = { x: 0.6, y: 0.6 };
  assert.equal(issues(board, 'pcb.annular-ring').length, 0);
  assert.equal(issues(board, 'pcb.short').length, 1);
});

test('pad checks use transformed shape and explicit copper layers rather than axis-aligned package bounds', () => {
  const board = fixture();
  const f = pad(board, 10, 10);
  f.rotation = 90;
  f.side = 'back';
  f.pads[0].x = 2;
  f.pads[0].size = { x: 4, y: 1 };
  f.pads[0].layers = ['B.Cu'];
  board.tracks = [track(board, { x: 9.3, y: 6 }, { x: 9.3, y: 10 }, 1, 'B.Cu', 0.2)];
  assert.equal(issues(board, 'pcb.clearance').length, 1);
  board.tracks[0].layer = 'F.Cu';
  assert.equal(issues(board, 'pcb.clearance').length, 0);
  board.tracks[0].layer = 'B.Cu';
  board.tracks[0].start.x = board.tracks[0].end.x = 8;
  assert.equal(issues(board, 'pcb.clearance').length, 0);
});

test('NPTH holes have no copper but enforce all-layer hole clearance, including same-labelled nets', () => {
  const board = fixture();
  const f = pad(board, 5, 5);
  f.pads[0].type = 'np_thru_hole';
  f.pads[0].drill = 1;
  board.tracks = [track(board, { x: 5.7, y: 3 }, { x: 5.7, y: 7 }, 0, 'B.Cu', 0.2)];
  assert.equal(issues(board, 'pcb.copper-hole').length, 1);
  assert.equal(issues(board, 'pcb.short').length, 0);
  board.tracks[0].start.x = board.tracks[0].end.x = 6;
  assert.equal(issues(board, 'pcb.copper-hole').length, 0);
});

test('same-net plated holes accept legal routing anchors but foreign nets remain blocked on other layers', () => {
  const board = fixture();
  const f = pad(board, 5, 5);
  f.pads[0].type = 'thru_hole';
  f.pads[0].drill = 0.8;
  f.pads[0].layers = ['F.Cu'];
  board.tracks = [track(board, { x: 5, y: 5 }, { x: 8, y: 5 }, 0, 'B.Cu')];
  assert.equal(issues(board, 'pcb.copper-hole').length, 0);
  board.tracks[0].netId = board.nets[1].id;
  assert.equal(issues(board, 'pcb.copper-hole').length, 1);
  assert.equal(issues(board, 'pcb.short').length, 0);
});

test('track width, via drill and offset plated annular rings use configurable minimums', () => {
  const board = fixture();
  board.tracks = [track(board, { x: 0, y: 0 }, { x: 5, y: 0 }, 0, 'F.Cu', 0.1)];
  board.vias = [
    { id: uid(), x: 15, y: 5, diameter: 0.6, drill: 0.08, netId: board.nets[0].id },
    { id: uid(), x: 20, y: 5, diameter: 0.4, drill: 0.35, netId: board.nets[0].id },
  ];
  const f = pad(board, 30, 10);
  f.rotation = 90;
  f.pads[0].type = 'thru_hole';
  f.pads[0].drill = 0.3;
  f.pads[0].drillOffset = { x: 0.85, y: 0 };
  const report = runPCBDesignRules(board);
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.track-width').length, 1);
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.via-drill').length, 1);
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.annular-ring').length, 2);
  assert.deepEqual(padDrillPosition(f, f.pads[0]), { x: 30, y: 9.15 });
  assert.equal(
    runPCBDesignRules(board, {
      minTrackWidth: 0,
      minThroughHole: 0,
      minAnnularRing: 0,
    }).issues.filter((i) =>
      ['pcb.track-width', 'pcb.via-drill', 'pcb.annular-ring'].includes(i.ruleId),
    ).length,
    0,
  );
});

test('via edge checks distinguish a cutout in the drill from a cutout within the annulus', () => {
  const check = (x: number) => {
    const board = fixture();
    board.vias.push({ id: uid(), x: 8, y: 8, diameter: 6, drill: 3, netId: board.nets[0].id });
    outline(board, rect(x - 0.1, 7.9, x + 0.1, 8.1));
    const report = runPCBDesignRules(board);
    assert.ok(report.complete);
    return report.issues.filter((issue) => issue.ruleId === 'pcb.copper-edge');
  };
  assert.equal(check(8).length, 0);
  assert.equal(check(10.2).length, 1);
  assert.equal(check(5.8).length, 1);
});

test('missing, open and self-intersecting board outlines leave explicit incomplete reports', () => {
  const board = fixture();
  board.graphics = [];
  let report = runPCBDesignRules(board);
  assert.equal(report.complete, false);
  assert.equal(report.issues[0].ruleId, 'pcb.outline');
  board.graphics = [
    { id: uid(), layer: 'Edge.Cuts', width: 0.05, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
  ];
  assert.match(runPCBDesignRules(board).issues[0].message, /open|ambiguous/);
  board.graphics = [];
  outline(board, [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
    { x: 10, y: 0 },
  ]);
  report = runPCBDesignRules(board);
  assert.equal(report.complete, false);
  assert.ok(report.issues.some((i) => i.ruleId === 'pcb.outline'));
});

test('copper-to-edge checks include cutouts, outside copper and trace widths', () => {
  const board = fixture();
  board.graphics = [];
  outline(board, rect(0, 0, 20, 20));
  outline(board, rect(8, 8, 12, 12));
  board.tracks = [
    track(board, { x: 2, y: 0.3 }, { x: 5, y: 0.3 }, 0, 'F.Cu', 0.2),
    track(board, { x: 9, y: 10 }, { x: 11, y: 10 }),
  ];
  assert.equal(issues(board, 'pcb.copper-edge').length, 2);
  assert.equal(
    runPCBDesignRules(board, { copperToEdge: 0.1 }).issues.filter(
      (i) => i.ruleId === 'pcb.copper-edge',
    ).length,
    1,
  );
});

test('arc edges resolve saved fills and clearance violations on either side of the limit', () => {
  const board = fixture();
  const start = { x: 0, y: 0 },
    end = { x: 20, y: 0 };
  board.graphics = [
    { id: uid(), layer: 'Edge.Cuts', kind: 'arc', start, mid: { x: 10, y: -10 }, end, width: 0.05 },
    { id: uid(), layer: 'Edge.Cuts', start: end, end: start, width: 0.05 },
  ];
  const pour = zone(board, rect(9, -10, 11, -8));
  board.zones = [pour];
  const check = (gap: number, minimum: number) => {
    pour.filledPolygons = [{ points: rect(9.99, -10 + gap, 10.01, -9) }];
    return runPCBDesignRules(board, { copperToEdge: minimum });
  };
  for (const minimum of [0, 0.25]) {
    const pass = check(minimum + 0.0005, minimum);
    assert.equal(pass.complete, true);
    assert.deepEqual(pass.issues, []);
    const fail = check(minimum - 0.0005, minimum);
    assert.equal(fail.complete, true);
    assert.deepEqual(
      fail.issues.map((i) => i.ruleId),
      ['pcb.copper-edge'],
    );
  }
  const unresolved = check(0.25001, 0.25);
  assert.equal(unresolved.complete, false);
  assert.deepEqual(
    unresolved.issues.map((i) => i.ruleId),
    ['pcb.geometry-limit'],
  );
});

test('native cubic outlines check edge clearance and report unresolved threshold distances', () => {
  const board = fixture();
  board.graphics = [];
  const corners = rect(0, 0, 20, 20);
  board.graphics.push({
    id: uid(),
    layer: 'Edge.Cuts',
    kind: 'curve',
    start: corners[0],
    points: [
      { x: 0, y: -8 },
      { x: 20, y: -8 },
    ],
    end: corners[1],
    width: 0.05,
  });
  for (let i = 1; i < corners.length; i++)
    board.graphics.push({
      id: uid(),
      layer: 'Edge.Cuts',
      start: corners[i],
      end: corners[(i + 1) % corners.length],
      width: 0.05,
    });
  // At t = 0.5 the curve is (10, -6) with a horizontal tangent.
  const close = track(board, { x: 10, y: -5.7 }, { x: 10, y: -5.5 }, 0, 'F.Cu', 0.2);
  const safe = track(board, { x: 10, y: -5.5 }, { x: 10, y: -5.3 }, 0, 'F.Cu', 0.2);
  const outside = track(board, { x: 10, y: -6.5 }, { x: 10, y: -6.4 }, 0, 'F.Cu', 0.2);
  board.tracks = [close, safe, outside];
  const report = runPCBDesignRules(board);
  assert.equal(report.complete, true);
  assert.deepEqual(
    report.issues
      .filter((issue) => issue.ruleId === 'pcb.copper-edge')
      .map((issue) => issue.objectIds),
    [[close.id], [outside.id]],
  );

  const threshold = track(board, { x: 10, y: -5.6498 }, { x: 10, y: -5.4 }, 0, 'F.Cu', 0.2);
  board.tracks = [threshold];
  const partial = runPCBDesignRules(board);
  assert.equal(partial.complete, false);
  assert.deepEqual(
    partial.issues.map((issue) => [issue.ruleId, issue.objectIds]),
    [['pcb.geometry-limit', [threshold.id]]],
  );
});

test('saved Edge.Cuts zones are technical artwork and cannot define physical board material', () => {
  const board = fixture();
  const artwork = zone(board, rect(2, 2, 8, 8));
  artwork.layer = 'Edge.Cuts';
  artwork.netId = null;
  artwork.fillEnabled = true;
  artwork.filledPolygons = [{ points: artwork.outline }];
  board.zones = [artwork];
  board.tracks = [track(board, { x: 4.5, y: 5 }, { x: 5.5, y: 5 }, 1, 'F.Cu', 0.2)];
  const report = runPCBDesignRules(board);
  assert.equal(report.complete, true);
  assert.deepEqual(report.issues, []);

  board.graphics = [];
  const missing = runPCBDesignRules(board);
  assert.equal(missing.complete, false);
  assert.deepEqual(
    missing.issues.map((issue) => issue.ruleId),
    ['pcb.outline'],
  );
});

test('board edge checks retain an offset plated drill outside its pad bounds', () => {
  const board = fixture();
  board.graphics = [];
  outline(board, rect(0, 0, 20, 20));
  const [drilled] = pad(board, 5, 5).pads;
  drilled.type = 'thru_hole';
  drilled.drill = 1;
  drilled.drillOffset = { x: -4.9, y: 0 };
  assert.deepEqual(
    issues(board, 'pcb.copper-edge').map((issue) => issue.objectIds),
    [[drilled.id]],
  );
});

test('zero edge separation allows a true boundary touch but rejects polygon crossings through a concave notch', () => {
  const board = fixture();
  board.graphics = [];
  outline(board, rect(0, 0, 20, 20));
  pad(board, 19, 10);
  assert.equal(
    runPCBDesignRules(board, { copperToEdge: 0 }).issues.filter(
      (i) => i.ruleId === 'pcb.copper-edge',
    ).length,
    0,
  );
  board.footprints = [];
  board.graphics = [];
  outline(board, [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 20 },
    { x: 12, y: 20 },
    { x: 12, y: 8 },
    { x: 8, y: 8 },
    { x: 8, y: 20 },
    { x: 0, y: 20 },
  ]);
  const z = zone(board, rect(5, 10, 15, 12));
  z.filledPolygons = [{ points: z.outline }];
  board.zones = [z];
  assert.equal(
    runPCBDesignRules(board, { copperToEdge: 0 }).issues.filter(
      (i) => i.ruleId === 'pcb.copper-edge',
    ).length,
    1,
  );
});

test('zone outlines never become copper; saved native fills and holes are checked without refilling', () => {
  const board = fixture();
  const z = zone(board);
  board.zones = [z];
  board.tracks = [track(board, { x: 4.5, y: 5 }, { x: 5.5, y: 5 }, 1, 'F.Cu', 0.2)];
  let report = runPCBDesignRules(board);
  assert.equal(report.complete, false);
  assert.ok(report.issues.some((i) => i.ruleId === 'pcb.unfilled-zone'));
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.short').length, 0);
  z.filledPolygons = [
    { points: copperFillContour({ outer: z.outline, holes: [rect(4, 4, 6, 6)] }) },
  ];
  report = runPCBDesignRules(board);
  assert.deepEqual(
    report.issues,
    [],
    'The saved fill hole remains empty without a blanket warning.',
  );
  assert.equal(report.complete, true);
  board.tracks[0].end.x = 7;
  report = runPCBDesignRules(board);
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.short').length, 1);
  assert.equal(report.complete, true);
  assert.ok(report.issues.every((i) => i.severity === 'error'));
  z.filledPolygons = [];
  report = runPCBDesignRules(board);
  assert.deepEqual(
    report.issues,
    [],
    'An empty completed fill has no copper or missing-fill warning.',
  );
  assert.equal(report.complete, true);
});

test('copper edits warn after fill invalidation and refilling clears the warning', () => {
  const board = fixture();
  const z = zone(board);
  z.filledPolygons = [{ points: z.outline }];
  board.zones = [z];
  board.tracks = [track(board, { x: 3, y: 3 }, { x: 4, y: 3 })];
  assert.equal(runPCBDesignRules(board).complete, true);
  const changed = structuredClone(board);
  changed.tracks[0].end.x = 5;
  const invalidated = invalidatePCBFill(board, changed);
  assert.equal(invalidated.zones[0].filledPolygons, undefined);
  const before = structuredClone(invalidated);
  const report = runPCBDesignRules(invalidated);
  assert.equal(report.complete, false);
  assert.deepEqual(
    report.issues.map((issue) => issue.ruleId),
    ['pcb.unfilled-zone'],
  );
  assert.deepEqual(invalidated, before, 'Checking never refills or changes invalidated geometry.');
  const refilled = runPCBDesignRules(fillCopperZones(invalidated));
  assert.equal(refilled.complete, true);
  assert.deepEqual(refilled.issues, []);
});

test('indexed polygon checks retain boundary crossings even when neither polygon contains the other’s vertices', () => {
  const board = fixture();
  const a = zone(board, rect(2, 4, 8, 6));
  const b = zone(board, rect(4, 2, 6, 8));
  b.netId = board.nets[1].id;
  a.filledPolygons = [{ points: a.outline }];
  b.filledPolygons = [{ points: b.outline }];
  board.zones = [a, b];
  assert.equal(issues(board, 'pcb.short').length, 1);
});

test('bounded keepout clipping agrees with full integer intersections at holes, slivers and exterior bends', () => {
  const outer = [
    { x: -16, y: -8 },
    { x: -9, y: -11 },
    { x: -10, y: -8 },
    { x: -3, y: -11 },
    { x: 12, y: -9 },
    { x: 9, y: -4 },
    { x: 13, y: 4 },
    { x: 8, y: 4 },
    { x: 11, y: 12 },
    { x: 5, y: 9 },
    { x: -5, y: 12 },
    { x: -13, y: 7 },
    { x: -10, y: 4 },
    { x: -14, y: -1 },
  ];
  const hole = [
    { x: -7, y: -4 },
    { x: -2, y: -5 },
    { x: 5, y: -4 },
    { x: 6, y: 5 },
    { x: 0, y: 7 },
    { x: -6, y: 4 },
  ];
  for (const x of [-16, -13, -10, -6, -2, 0, 4.9999, 5, 5.0001, 10, 12])
    for (const y of [-12, -6, -4.0001, -4, -1, 2, 4, 7, 10]) {
      const clip = [{ outer: rect(x, y, x + 2, y + 2), holes: [] }];
      for (const subject of [
        { outer, holes: [hole] },
        { outer: outer.toReversed(), holes: [hole.toReversed()] },
      ]) {
        const before = structuredClone(subject);
        const expected = intersectPolygons([subject], clip).length > 0;
        const actual = pourIntersectsKeepout(
          subject,
          clip,
          { minX: x, minY: y, maxX: x + 2, maxY: y + 2 },
          4,
          () => {},
        );
        assert.equal(actual, expected, `Keepout at ${x},${y}`);
        assert.deepEqual(subject, before);
      }
    }
});

test('large saved contours retain hole semantics and finish within the unchanged geometry budget', () => {
  const board = fixture();
  const ring = (radius: number) =>
    Array.from({ length: 2000 }, (_, i) => ({
      x: 15 + radius * Math.cos((i * Math.PI) / 1000),
      y: 15 + radius * Math.sin((i * Math.PI) / 1000),
    }));
  const z = zone(board, ring(6));
  z.filledPolygons = [{ points: copperFillContour({ outer: z.outline, holes: [ring(2)] }) }];
  board.zones = [z];
  board.tracks = [track(board, { x: 14.5, y: 15 }, { x: 15.5, y: 15 }, 1)];
  const before = structuredClone(board);
  let report = runPCBDesignRules(board);
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.short').length, 0);
  assert.ok(!report.issues.some((i) => i.ruleId === 'pcb.geometry-limit'));
  assert.deepEqual(board, before);
  board.tracks[0].end.x = 18;
  report = runPCBDesignRules(board);
  assert.equal(report.issues.filter((i) => i.ruleId === 'pcb.short').length, 1);
  assert.ok(!report.issues.some((i) => i.ruleId === 'pcb.geometry-limit'));
});

test('footprint-owned saved fills and keepouts use world transforms and per-layer/per-object flags', () => {
  const board = fixture();
  const f = pad(board, 10, 10);
  f.pads = [];
  f.rotation = 90;
  const z = zone(board, rect(0, 0, 2, 2));
  z.filledPolygons = [{ points: z.outline }];
  f.zones = [z];
  board.tracks = [track(board, { x: 11, y: 8.5 }, { x: 11, y: 9.5 }, 1)];
  assert.equal(issues(board, 'pcb.short').length, 1);
  z.keepout = { tracks: true, vias: false, pads: false, copperpour: false, footprints: false };
  assert.equal(issues(board, 'pcb.keepout').length, 1);
  board.tracks[0].layer = 'B.Cu';
  assert.equal(issues(board, 'pcb.keepout').length, 0);
});

test('native circular rule areas use the full circle for track contact and saved-pour clearance', () => {
  const board = fixture();
  const keepout = zone(board, [
    { x: 4, y: 6 },
    { x: 8, y: 6 },
  ]);
  keepout.netId = null;
  keepout.nativeCircularOutline = true;
  keepout.clearance = 0.4;
  keepout.keepout = { tracks: true, vias: false, pads: false, copperpour: true, footprints: false };
  const inside = track(board, { x: 5.8, y: 7.9 }, { x: 6.2, y: 7.9 }, 0, 'F.Cu', 0.2);
  const outside = track(board, { x: 5.8, y: 8.11 }, { x: 6.2, y: 8.11 }, 0, 'F.Cu', 0.2);
  const otherLayer = { ...inside, id: uid(), layer: 'B.Cu' as const };
  const pour = zone(board);
  pour.filledPolygons = [{ points: rect(5.97, 8.25, 6.03, 8.35) }];
  board.tracks = [inside, outside, otherLayer];
  board.zones = [keepout, pour];

  const before = structuredClone(board);
  const checked = runPCBDesignRules(board);
  assert.equal(checked.complete, true);
  assert.deepEqual(
    checked.issues.map((issue) => [issue.ruleId, issue.objectIds]),
    [
      ['pcb.keepout', [inside.id, keepout.id]],
      ['pcb.keepout', [pour.id, keepout.id]],
    ],
  );
  assert.deepEqual(board, before);

  pour.filledPolygons = [{ points: rect(5.97, 8.45, 6.03, 8.55) }];
  assert.deepEqual(
    issues(board, 'pcb.keepout').map((issue) => issue.objectIds),
    [[inside.id, keepout.id]],
  );
  pour.filledPolygons = [{ points: rect(5.97, 8.3997, 6.03, 8.49) }];
  const partial = runPCBDesignRules(board);
  assert.equal(partial.complete, false);
  assert.ok(
    partial.issues.some(
      (issue) => issue.ruleId === 'pcb.geometry-limit' && issue.objectIds[0] === pour.id,
    ),
  );
});

test('rotated footprint rule areas retain native arc bulges and flag unresolved contact', () => {
  const board = fixture();
  const footprint = pad(board, 10, 10);
  footprint.pads = [];
  footprint.rotation = 90;
  const keepout = zone(board, rect(4, 4, 8, 6));
  keepout.netId = null;
  keepout.nativeOutlineArcs = [{ vertex: 2, mid: { x: 6, y: 8 } }];
  keepout.keepout = {
    tracks: true,
    vias: false,
    pads: false,
    copperpour: false,
    footprints: false,
  };
  footprint.zones = [keepout];
  const inside = track(board, { x: 17.8, y: 3.8 }, { x: 17.8, y: 4.2 }, 0, 'F.Cu', 0.2);
  const outside = track(board, { x: 18.2, y: 3.8 }, { x: 18.2, y: 4.2 }, 0, 'F.Cu', 0.2);
  board.tracks = [inside, outside];
  const checked = runPCBDesignRules(board);
  assert.equal(checked.complete, true);
  assert.deepEqual(
    checked.issues.map((issue) => [issue.ruleId, issue.objectIds]),
    [['pcb.keepout', [inside.id, keepout.id]]],
  );

  const threshold = track(board, { x: 18.1003, y: 4 }, { x: 18.1003, y: 4.2 }, 0, 'F.Cu', 0.2);
  board.tracks = [threshold];
  const partial = runPCBDesignRules(board);
  assert.equal(partial.complete, false);
  assert.deepEqual(
    partial.issues.map((issue) => [issue.ruleId, issue.objectIds]),
    [['pcb.geometry-limit', [threshold.id, keepout.id]]],
  );
});

test('unrouted results use physical connectivity across track layers and plated vias', () => {
  const board = fixture();
  pad(board, 0, 0);
  pad(board, 10, 0).side = 'back';
  board.tracks = [
    track(board, { x: 0, y: 0 }, { x: 5, y: 0 }),
    track(board, { x: 5, y: 0 }, { x: 10, y: 0 }, 0, 'B.Cu'),
  ];
  assert.equal(issues(board, 'pcb.unrouted').length, 1);
  board.vias = [{ id: uid(), x: 5, y: 0, diameter: 0.8, drill: 0.4, netId: board.nets[0].id }];
  assert.equal(issues(board, 'pcb.unrouted').length, 0);
});

test('pour keepouts allow shared boundaries and holes but reject actual filled-area overlap', () => {
  const board = fixture();
  const keepout = zone(board, rect(4, 4, 6, 6));
  keepout.clearance = 0;
  keepout.keepout = {
    tracks: false,
    vias: false,
    pads: false,
    copperpour: true,
    footprints: false,
  };
  const pour = zone(board);
  board.zones = [keepout, pour];
  for (const [polygon, expected] of [
    [{ outer: rect(2, 4, 4, 6), holes: [] }, 0],
    [{ outer: rect(2, 2, 4, 4), holes: [] }, 0],
    [{ outer: rect(2, 4, 4.01, 6), holes: [] }, 1],
    [{ outer: rect(2, 4, 4.0002, 6), holes: [] }, 1],
    [{ outer: rect(4.5, 4.5, 4.5001, 4.5001), holes: [] }, 1],
    [{ outer: rect(2, 4.5, 8, 5.5), holes: [] }, 1],
    [{ outer: rect(4.5, 4.5, 5.5, 5.5), holes: [] }, 1],
    [{ outer: rect(2, 2, 8, 8), holes: [] }, 1],
    [{ outer: rect(2, 2, 8, 8), holes: [keepout.outline] }, 0],
  ] as [{ outer: Point[]; holes: Point[][] }, number][]) {
    pour.filledPolygons = [{ points: copperFillContour(polygon) }];
    const before = structuredClone(board);
    assert.equal(issues(board, 'pcb.keepout').length, expected);
    assert.deepEqual(board, before);
  }
  keepout.clearance = 0.5;
  pour.filledPolygons = [{ points: rect(2, 4, 3.5, 6) }];
  assert.equal(issues(board, 'pcb.keepout').length, 0);
  pour.filledPolygons = [{ points: rect(2, 4, 3.6, 6) }];
  assert.equal(issues(board, 'pcb.keepout').length, 1);
  keepout.layer = 'B.Cu';
  pour.filledPolygons = [{ points: rect(4.5, 4.5, 5.5, 5.5) }];
  assert.equal(issues(board, 'pcb.keepout').length, 0);
  keepout.layer = 'F.Cu';
  keepout.keepout.copperpour = false;
  assert.equal(issues(board, 'pcb.keepout').length, 0);
});

test('pour keepouts tolerate coordinate rounding along a shared sloped boundary', () => {
  const board = fixture();
  const a = { x: 8.575314, y: 5.026666 };
  const b = { x: 9.74, y: 5.18 };
  const keepout = zone(board, [a, b, { x: b.x, y: 4 }]);
  keepout.clearance = 0;
  keepout.keepout = {
    tracks: false,
    vias: false,
    pads: false,
    copperpour: true,
    footprints: false,
  };
  const pour = zone(board);
  pour.filledPolygons = [
    {
      points: [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b, { x: b.x, y: 6 }],
    },
  ];
  board.zones = [keepout, pour];
  const before = structuredClone(board);
  assert.deepEqual(issues(board, 'pcb.keepout'), []);
  assert.deepEqual(board, before);

  // A narrow pour well inside the keepout must still fail, regardless of area.
  pour.filledPolygons = [{ points: rect(9.5, 4.5, 9.5001, 4.5001) }];
  assert.equal(issues(board, 'pcb.keepout').length, 1);

  keepout.holes = [rect(9, 4.5, 9.6, 5)];
  pour.filledPolygons = [{ points: keepout.holes[0] }];
  assert.deepEqual(issues(board, 'pcb.keepout'), []);
  pour.filledPolygons = [{ points: rect(8.9998, 4.5, 9.6, 5) }];
  assert.equal(issues(board, 'pcb.keepout').length, 1);
});

test('courtyard DRC checks rotated closed contours on their own layer and allows shared edges', () => {
  const board = fixture();
  const a = pad(board, 10, 10);
  const b = pad(board, 10, 13);
  a.reference = 'U1';
  b.reference = 'U2';
  a.rotation = 90;
  const courtyard = (points: Point[]): Footprint['graphics'] =>
    points.map((start, index) => ({
      id: uid(),
      layer: 'F.CrtYd',
      width: 0.05,
      start,
      end: points[(index + 1) % points.length],
    }));
  a.graphics = courtyard(rect(-2, -1, 2, 1));
  b.graphics = courtyard(rect(-1, -1, 1, 1));
  assert.deepEqual(issues(board, 'pcb.courtyard-overlap'), []);
  b.y = 12.5;
  b.locked = true;
  const overlap = issues(board, 'pcb.courtyard-overlap');
  assert.equal(overlap.length, 1);
  assert.equal(overlap[0].severity, 'error');
  assert.deepEqual(new Set(overlap[0].objectIds), new Set([a.id, b.id]));
  assert.match(overlap[0].message, /U1 and U2.*F\.CrtYd/);
  assert.ok(overlap[0].location!.y >= 11.5 && overlap[0].location!.y <= 12);
  delete b.locked;
  board.footprints[1] = flipPCBFootprint(b);
  assert.deepEqual(issues(board, 'pcb.courtyard-overlap'), []);
  board.footprints[0] = flipPCBFootprint(a);
  assert.match(issues(board, 'pcb.courtyard-overlap')[0].message, /B\.CrtYd/);

  a.graphics.pop();
  board.footprints[0] = a;
  const malformed = runPCBDesignRules(board);
  assert.equal(malformed.complete, false);
  assert.deepEqual(
    malformed.issues
      .filter((issue) => issue.ruleId === 'pcb.courtyard-malformed')
      .map((issue) => [issue.severity, issue.objectIds]),
    [['error', [a.id]]],
  );
});

test('courtyards preserve independent contours and cutouts and reject crossing outlines', () => {
  const board = fixture();
  const a = pad(board, 10, 10);
  const b = pad(board, 10, 10);
  const shape = (points: Point[]): Footprint['graphics'][number] => ({
    id: uid(),
    layer: 'F.CrtYd',
    kind: 'polygon',
    start: points[0],
    end: points.at(-1)!,
    points: points.slice(1, -1),
    width: 0.05,
  });
  a.graphics = [shape(rect(-4, -4, 4, 4)), shape(rect(-2, -2, 2, 2)), shape(rect(6, 6, 8, 8))];
  b.graphics = [shape(rect(-1, -1, 1, 1))];
  assert.deepEqual(issues(board, 'pcb.courtyard-overlap'), []);
  b.x += 7;
  b.y += 7;
  assert.equal(issues(board, 'pcb.courtyard-overlap').length, 1);
  const [p, q, r, s] = rect(-4, -4, 4, 4);
  a.graphics[0] = shape([p, r, q, s]);
  assert.equal(issues(board, 'pcb.courtyard-malformed').length, 1);
});

test('native EMC Flyback uses conditional clearance precedence and accepts session overrides', async () => {
  const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');
  const filename = 'examples/emc-flyback/emc-flyback.kicad_pro';
  const native = await readNativeProject(filename);
  const project = projectFromNativeFiles(native);
  const board = project.pcb!;
  const core = new ProjectCore(project);
  const before = core.getSnapshot();
  const boardId = board.id;
  const nativeClearanceSettings = {
    ...workbenchPCBDesignRules,
    useZoneClearance: true,
    useKiCadClearance: true,
  };
  const report = (await core.query('layout.drc', {
    boardId,
    settings: nativeClearanceSettings,
  })) as RuleCheckResult;
  assert.equal(report.complete, true);
  assert.equal(report.truncated, false);
  assert.deepEqual(report.issues, []);
  const changed = (await core.query('layout.drc', {
    boardId,
    settings: {
      ...nativeClearanceSettings,
      clearanceOverrides: [
        { key: 'rule:low-voltage primary pairs (<= 13 V apart)', clearance: 0.3 },
      ],
    },
  })) as RuleCheckResult;
  assert.equal(changed.complete, true);
  assert.ok(
    changed.issues.some(
      ({ message, objectIds }) =>
        objectIds.includes('68276903-6104-4936-a5c5-7975a08ac27c') &&
        /0\.2004 mm; requires 0\.3 mm \(rule low-voltage/.test(message),
    ),
  );
  const disabledRule = (await core.query('layout.drc', {
    boardId,
    settings: {
      ...nativeClearanceSettings,
      clearanceOverrides: [
        { key: 'rule:low-voltage primary pairs (<= 13 V apart)', clearance: 0.2, enabled: false },
      ],
    },
  })) as RuleCheckResult;
  assert.ok(
    disabledRule.issues.some(
      ({ message, objectIds }) =>
        objectIds.includes('68276903-6104-4936-a5c5-7975a08ac27c') &&
        /0\.2004 mm; requires 0\.4 mm \(zone PGND/.test(message),
    ),
  );
  const runWorkbench = (clearance: number) =>
    core.query('layout.drc', {
      boardId,
      settings: { ...workbenchPCBDesignRules, clearance },
    }) as Promise<RuleCheckResult>;
  const workbench = await runWorkbench(0.15);
  assert.equal(workbench.complete, true);
  assert.deepEqual(workbench.issues, []);
  const tighter = await runWorkbench(0.21);
  assert.ok(
    tighter.issues.some(
      ({ message, objectIds }) =>
        objectIds.includes('68276903-6104-4936-a5c5-7975a08ac27c') &&
        /0\.2004 mm; requires 0\.21 mm\.$/.test(message),
    ),
  );
  assert.equal(core.getSnapshot(), before);
  assert.deepEqual(await readNativeProject(filename), native);
});

test('EMC Flyback explicit single/all refill retains native clearance compliance and whole-project undo', async () => {
  const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');
  const filename = 'examples/emc-flyback/emc-flyback.kicad_pro';
  const native = await readNativeProject(filename);
  const project = projectFromNativeFiles(native);
  const core = new ProjectCore(project);
  const board = project.pcb!;
  const original = core.getNativeFiles();
  const pgnd = board.nets.find((net) => net.name === 'PGND')!;
  const target = board.zones.find((zone) => zone.netId === pgnd.id && zone.layer === 'B.Cu')!;
  for (const args of [{ boardId: board.id, zoneId: target.id }, { boardId: board.id }]) {
    core.execute('layout.fill', args);
    assert.equal(core.getSnapshot().undoDepth, 1);
    const report = (await core.query('layout.drc', { boardId: board.id })) as RuleCheckResult;
    assert.equal(report.complete, true, report.notes.join('\n'));
    assert.deepEqual(
      report.issues,
      [],
      'Refilling must not introduce the 0.4021 mm / P_HV 0.6 mm failure.',
    );
    const saved = core.getNativeFiles();
    const reopened = new ProjectCore(projectFromNativeFiles(saved));
    const roundTrip = (await reopened.query('layout.drc', {
      boardId: board.id,
    })) as RuleCheckResult;
    assert.equal(roundTrip.complete, true);
    assert.deepEqual(roundTrip.issues, []);
    core.undo();
    assert.deepEqual(core.getNativeFiles(), original);
    core.redo();
    assert.deepEqual(core.getNativeFiles(), saved);
    core.undo();
  }
  assert.deepEqual(
    await readNativeProject(filename),
    native,
    'The regression never writes the real example.',
  );
});

test('EMC Flyback DRC completes after moving a track and refreshing saved fills', async () => {
  const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');
  const native = await readNativeProject('examples/emc-flyback/emc-flyback.kicad_pro');
  const project = projectFromNativeFiles(native);
  const board = project.pcb!;
  const core = new ProjectCore(project);
  core.execute('layout.move', {
    boardId: board.id,
    selection: [{ kind: 'track', id: '1d86d449-e059-45b0-ae66-5414983dc04d' }],
    delta: { x: 0, y: 0.1 },
  });
  const moved = core.getSnapshot();
  assert.notDeepEqual(
    moved.project!.pcb!.zones.map((zone) => zone.filledPolygons),
    board.zones.map((zone) => zone.filledPolygons),
  );
  const report = (await core.query('layout.drc', { boardId: board.id })) as RuleCheckResult;
  assert.equal(report.complete, true, report.notes.join('\n'));
  assert.ok(!report.issues.some((issue) => issue.ruleId === 'pcb.unfilled-zone'));
  assert.deepEqual(await core.query('layout.drc', { boardId: board.id }), report);
  assert.equal(core.getSnapshot(), moved);
});

test('checks are deterministic and never change board geometry or fills', () => {
  const board = fixture();
  const z = zone(board);
  z.filledPolygons = [{ points: z.outline }];
  board.zones = [z];
  board.tracks = [track(board, { x: 3, y: 4 }, { x: 6, y: 4 }, 1)];
  const before = structuredClone(board);
  const first = runPCBDesignRules(board);
  assert.deepEqual(runPCBDesignRules(board), first);
  assert.deepEqual(board, before);
});

test('threshold validation rejects unknown, non-finite and out-of-range inputs', () => {
  const board = fixture();
  assert.equal(defaultPCBDesignRules.clearance, 0.15);
  for (const config of [
    { clearance: -1 },
    { minThroughHole: Infinity },
    { copperToEdge: 1001 },
    { unknown: 1 },
    null,
    [],
  ])
    assert.throws(() => runPCBDesignRules(board, config as never), /valid|threshold/);
});

test('issue and geometry budgets return partial reports instead of claiming a clean board', () => {
  const board = fixture();
  board.tracks = Array.from({ length: 1002 }, () =>
    track(board, { x: 0, y: 0 }, { x: 1, y: 0 }, 0, 'F.Cu', 0.1),
  );
  let report = runPCBDesignRules(board);
  assert.equal(report.issues.length, 1000);
  assert.equal(report.truncated, true);
  assert.equal(report.complete, false);
  assert.ok(report.notes.every((note) => !note.includes('1000-issue report limit')));
  board.tracks = Array.from({ length: 2100 }, () => track(board, { x: 0, y: 0 }, { x: 1, y: 0 }));
  report = runPCBDesignRules(board);
  assert.equal(report.complete, false);
  assert.ok(report.notes.some((note) => note.includes('geometry work limit')));
});
