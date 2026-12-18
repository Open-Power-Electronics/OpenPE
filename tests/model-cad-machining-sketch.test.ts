import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProject } from '../lib/project';
import { Vector3 } from 'three';
import { modelCadSketchFrame } from '../components/model-cad-sketch-scene';
import {
  sketchBoardDrills,
  snapDrill,
  sketchPoint,
  snapSketchTarget,
} from '../components/model-cad-sketch-snaps';
import {
  modelCadFromProject,
  modelCadGeometryKey,
  newModelCadObject,
  withModelCad,
} from '../lib/model-cad';
import { ProjectCore } from '../core/project-core';
import { projectFromNativeFiles } from '../lib/kicad-project';
import {
  machineModelCadSolid,
  modelCadMachining,
  updateMachinedSolid,
} from '../lib/model-cad-machining';
import { flybackMachiningSteps } from '../scripts/emc-flyback-model-cad';
import {
  changeProfilePlane,
  profileCornerEdges,
  profileGroups,
  profileCuts,
  withMachiningProfile,
  machiningOutlines,
  finishedSectionGuides,
  pickProfile,
  profileDimension,
  profileCutCount,
  profileGuides,
} from '../components/model-cad-machining-sketch';

const project = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
const objects = modelCadFromProject(project)!.objects;
const channel = modelCadMachining(objects.find((o) => o.name === 'Aluminium U-channel')!)!;
const cover = modelCadMachining(objects.find((o) => o.name === 'Transparent cover')!)!;

test('cutting a sketch extrusion keeps its native profile, orientation, finishes and link through save and undo', () => {
  const boardId = project.pcb!.id;
  for (const kind of ['rectangle', 'circle'] as const) {
    const stock = newModelCadObject(project.pcb!, 'extrusion');
    stock.profile = { kind };
    stock.rotation = { x: 90, y: 15, z: -5 };
    stock.edgeTreatment = { kind: 'chamfer', distanceMm: 0.5, edges: ['profile:top:0'] };
    stock.footprintId = project.pcb!.footprints[0].id;
    const core = new ProjectCore(withModelCad(project, { version: 1, objects: [stock] }));
    const before = core.getNativeFiles();
    const part = modelCadMachining(stock)!;
    assert.deepEqual(updateMachinedSolid(stock, part), stock);
    part.cuts.push({
      center: { x: 1, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      shape: { kind: 'cylinder', diameterMm: 3, heightMm: 12 },
    });
    const next = updateMachinedSolid(stock, part);
    assert.deepEqual(next.boolean!.operands[0].shape, {
      kind: 'extrusion',
      size: stock.size,
      profile: { kind },
      edgeTreatment: stock.edgeTreatment,
    });
    assert.equal(next.footprintId, stock.footprintId);
    assert.equal(next.id, stock.id);
    assert.deepEqual(next.rotation, stock.rotation);
    assert.deepEqual(modelCadMachining(next), part);
    core.acceptPreparedModelCadGeometry(next, modelCadGeometryKey(next));
    core.execute('modelCad.machine', { boardId, mode: 'update', part });
    const saved = core.getNativeFiles();
    assert.deepEqual(modelCadFromProject(projectFromNativeFiles(saved))!.objects, [next]);
    assert.equal(core.getSnapshot().undoDepth, 1);
    core.undo();
    assert.deepEqual(core.getNativeFiles(), before);
    core.redo();
    assert.deepEqual(core.getNativeFiles(), saved);
    assert.deepEqual(updateMachinedSolid(next, { ...part, cuts: [] }), stock);
  }
  const polygon = newModelCadObject(project.pcb!, 'extrusion');
  polygon.profile = {
    kind: 'polygon',
    points: [
      { x: -10, y: -10 },
      { x: 10, y: -10 },
      { x: 0, y: 10 },
    ],
  };
  assert.equal(modelCadMachining(polygon), null);
});

test('horizontal drawing attracts real PCB drill centers without rounding them to the half-millimeter grid', () => {
  const drills = sketchBoardDrills(project.pcb!, project.schematic);
  const origin = { x: 47, y: 41, z: -8.8 };
  const xy = modelCadSketchFrame('XY', origin);
  const point = new Vector3(53.93, -53.8, 50);
  const hit = snapDrill(point, xy, drills, 0.2)!;
  assert.match(hit.snapLabel!, /^MH1 · Ø3\.2 mm$/);
  assert.match(snapDrill(new Vector3(69.74, -90.68, 0), xy, drills, 0.1)!.snapLabel!, /^Q1 /);
  assert.deepEqual(sketchPoint(hit), { x: 6.8, y: 12.8 });
  assert.deepEqual(sketchPoint({ x: 6.8, y: 12.8 }), { x: 7, y: 13 });
  assert.equal(snapDrill(point, xy, drills, 0.1), null);
  assert.equal(snapDrill(point, modelCadSketchFrame('YZ', origin), drills, 0.2), null);
  const rotated = modelCadSketchFrame('XY', { x: 0, y: 0, z: 0 }, [
    { position: origin, rotation: { x: 0, y: 0, z: 90 } },
  ]);
  assert.deepEqual(sketchPoint(snapDrill(point, rotated, drills, 0.2)!), { x: 12.8, y: -6.8 });
});

test('all EMC solids retain their exact nested native shapes and footprint links on reopening the machining sketches', () => {
  assert.equal(objects.length, 33);
  for (const body of objects) {
    const original = modelCadMachining(body)!;
    let part = original;
    const groups = profileGroups(original);
    assert.equal(
      groups.reduce((sum, g) => sum + g.count, 0),
      1 + original.cuts.length,
    );
    for (const group of groups) {
      assert.equal(profileCutCount(group.profile.kind), group.count);
      part = withMachiningProfile(part, group, structuredClone(group.profile));
      const paths = machiningOutlines(groups, group);
      const outline = finishedSectionGuides(paths);
      const selected = paths.filter((p) => p.role === 'selected');
      assert.ok(outline.length > 0);
      assert.equal(outline.length, 2 * selected.reduce((sum, p) => sum + p.points.length, 0));
      assert.ok(
        outline.every((p) => p.z === 0),
        'Finish keeps the active section planar.',
      );
      assert.deepEqual(
        outline.filter((_, i) => i % 2 === 0).map(({ x, y }) => ({ x, y })),
        selected.flatMap(({ points }) => points),
      );
      const guide = profileGuides(group.profile, group.profile.offset);
      assert.ok(guide.length > 0 && guide.length % 2 === 0);
      assert.ok(guide.every((p) => Object.values(p).every(Number.isFinite)));
    }
    assert.deepEqual(updateMachinedSolid(body, part), body);
  }
});

test('drawing profiles from the EMC dimensions reconstructs each original cutter in order', () => {
  const parts = flybackMachiningSteps(
    { x: 100, y: 88 },
    1.6,
    'openpe',
    (name) => objects.find((o) => o.name === name)!.id,
  );
  for (const part of parts) {
    const [blank, ...cuts] = profileGroups(part);
    assert.deepEqual(profileCuts(blank.profile), [{ ...part.stock, rotation: part.rotation }]);
    assert.deepEqual(
      cuts.flatMap((g) => profileCuts(g.profile)),
      part.cuts,
    );
    let next = { ...part, cuts: part.cuts.slice(0, 0) };
    for (const g of cuts) next = withMachiningProfile(next, { ...g, count: 0 }, g.profile);
    assert.deepEqual(machineModelCadSolid(next), machineModelCadSolid(part));
  }
});

test('cover profiles expose four bores and five round-ended slots with selectable outlines and a common center', () => {
  const groups = profileGroups(cover);
  assert.deepEqual(
    groups.map((g) => g.row),
    [0, 1, 2, 3, 4, 5, 8, 11, 14, 17],
  );
  const slot = groups[5];
  assert.equal(slot.profile.kind, 'slot');
  assert.deepEqual(profileDimension(slot.profile).size, { x: 20, y: 3 });
  const paths = machiningOutlines(groups, groups[0]);
  assert.equal(paths.length, 10);
  assert.equal(pickProfile(paths, { x: -35, y: -35.5 }, 0.1)?.row, slot.row);
  assert.equal(pickProfile(paths, { x: -45, y: -42.5 }, 1.8)?.row, 1);
  assert.equal(pickProfile(paths, { x: 0, y: 0 }, 1), undefined);
  const updated = withMachiningProfile(cover, slot, { ...slot.profile, v: -34 });
  assert.deepEqual(
    updated.cuts.slice(4, 7).map((c) => c.center.y),
    [-34, -34, -34],
  );
  assert.deepEqual(updated.cuts.slice(7), cover.cuts.slice(7));
  assert.deepEqual(updated.cuts.slice(0, 4), cover.cuts.slice(0, 4));
  assert.throws(() => profileCuts({ ...slot.profile, width: 3 }), /Slot length/);
  const altered = structuredClone(cover);
  altered.cuts[6].center.x += 0.0001;
  assert.equal(profileGroups(altered).filter((g) => g.profile.kind === 'slot').length, 4);
});

test('measurement snaps only to analytical slot, notch and fillet targets, never arc display samples', () => {
  const vent = profileGroups(cover)[5];
  const path = machiningOutlines([], vent);
  const { u, v } = vent.profile;
  assert.deepEqual(snapSketchTarget({ x: u + 8.6, y: v }, 0.2, path), {
    x: u + 8.5,
    y: v,
    snapLabel: 'Center',
  });
  assert.deepEqual(snapSketchTarget({ x: u - 8.6, y: v - 1.6 }, 0.2, path), {
    x: u - 8.5,
    y: v - 1.5,
    snapLabel: 'Vertex',
  });
  const sample = path[0].points[20];
  assert.equal(snapSketchTarget(sample, 0.2, path), sample);
  const groups = profileGroups(channel),
    opening = groups.find((g) => g.profile.kind === 'notch')!;
  const root = { x: opening.profile.u, y: opening.profile.v };
  assert.deepEqual(snapSketchTarget(root, 0.1, machiningOutlines([], opening)), {
    ...root,
    snapLabel: 'Center',
  });
  const section = machiningOutlines([], groups[0]);
  assert.equal(section[0].targets.vertices.length, 6);
  assert.equal(section[0].targets.centers.length, 3);
  assert.equal(snapSketchTarget(section[0].points[4], 0.01, section).snapLabel, undefined);
  assert.equal(snapSketchTarget(section[0].points[0], 0.01, section).snapLabel, 'Vertex');
});

test('a YZ hexagon preserves across-flats dimensions along Y after the native rotation', () => {
  const blank = profileGroups(
    modelCadMachining(objects.find((o) => o.name === 'MH1 stand-off')!)!,
  )[0];
  const p = changeProfilePlane(blank.profile, 'YZ');
  const points = machiningOutlines([], { ...blank, profile: p })[0].points;
  assert.equal(profileCuts(p)[0].rotation.y, 90);
  assert.equal(Math.max(...points.map(({ x }) => x)) - Math.min(...points.map(({ x }) => x)), 5.5);
  assert.equal(
    Math.max(...points.map(({ y }) => y)) - Math.min(...points.map(({ y }) => y)),
    11 / Math.sqrt(3),
  );
});

test('channel exposes two rounded sections, nine countersinks, five open side slots and the Q1 drill', () => {
  const groups = profileGroups(channel);
  assert.deepEqual(
    groups.map((g) => g.profile.kind),
    [
      'rectangle',
      'rectangle',
      ...Array(9).fill('countersink'),
      ...Array(5).fill('notch'),
      'circle',
    ],
  );
  for (const g of groups.slice(0, 2)) {
    assert.equal(g.profile.plane, 'XZ');
    assert.deepEqual(g.profile.edgeTreatment!.edges, profileCornerEdges('XZ'));
    assert.deepEqual(profileCuts(changeProfilePlane(g.profile, 'XY')), profileCuts(g.profile));
    assert.equal(withMachiningProfile(channel, g, changeProfilePlane(g.profile, 'XY')), channel);
  }
  const countersink = groups[2].profile;
  const circles = machiningOutlines([], groups[2]);
  const atRadius = (r: number) =>
    pickProfile(circles, { x: countersink.u + r, y: countersink.v }, 0.01)!;
  assert.equal(atRadius(1.7).row, atRadius(4.25).row);
  assert.equal(atRadius(1.7).dimension.size.x, 3.4);
  assert.equal(atRadius(4.25).dimension.size.x, 8.5);
  assert.equal(atRadius(4.25).dimension.driven, 'width');
  const cone = countersink.cone!;
  const guide = profileGuides(countersink, 0);
  for (const [z, d] of [
    [cone.offset - cone.depth / 2, cone.base],
    [cone.offset + cone.depth / 2, cone.top],
  ]) {
    // At the entry face the bore and the large taper rim share a plane.
    const rim = guide
      .filter((p) => p.z === z)
      .map((p) => Math.hypot(p.x - countersink.u, p.y - countersink.v));
    assert.ok(rim.some((radius) => Math.abs(radius - d / 2) < 1e-8));
    assert.ok(
      rim.every(
        (radius) =>
          Math.abs(radius - d / 2) < 1e-8 || Math.abs(radius - countersink.width / 2) < 1e-8,
      ),
    );
  }
  const side = groups[11];
  assert.deepEqual(
    machiningOutlines(groups, side).map((p) => p.row),
    [0, 1, 22, 24, 20],
  );
  assert.deepEqual(
    machiningOutlines(groups, groups[14]).map((p) => p.row),
    [0, 1, 28, 26],
  );
  const moved = withMachiningProfile(channel, side, { ...side.profile, u: -28 });
  assert.deepEqual(
    moved.cuts.slice(19, 21).map((c) => c.center.y),
    [-28, -28],
  );
  assert.equal(moved.cuts[19].rotation.y, 90);
  assert.throws(
    () => withMachiningProfile(channel, { ...side, count: 0, row: 31 }, side.profile),
    /31-cut/,
  );
  const bad = structuredClone(channel);
  bad.cuts[20].center.z -= 0.001;
  assert.equal(profileGroups(bad).filter((g) => g.profile.kind === 'notch').length, 4);
  bad.cuts[19].rotation.y = 70;
  assert.ok(!profileGroups(bad).some((g) => g.row === 20));
});
