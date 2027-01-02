import { readExampleFiles } from '../../scripts/read-example-project';
import powerModels from '../../resources/power-models-lock.json';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ProjectCore } from '../../core/project-core';
import { createStepParserPool } from '../../server/library/service.mjs';
import { portableExampleModelBytes } from '../../server/example-footprints.mjs';
import type { RuleCheckResult } from '../../lib/design-rule-checks';
import { homeExamples, homeExampleNativePath } from '../../lib/home-examples';
import {
  projectAssemblyMaskColor,
  projectComponentTags,
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
  projectSchematicSymbols,
  type KiCadProjectFiles,
} from '../../lib/kicad/project';
import { modelCadBoardBounds, modelCadFromProject } from '../../lib/assembly/cad/geometry';
import { modelCadMachining, updateMachinedSolid } from '../../lib/assembly/cad/machining';
import { nativeIdentity } from '../../lib/kicad/project-identity';
import { hardwareLicense } from '../../scripts/examples/power/project-guides';
import { powerEnclosure } from '../../scripts/examples/power/enclosures';
import {
  profileGroups,
  withMachiningProfile,
} from '../../components/assembly/cad/model-cad-machining-sketch';
import { fieldsFor, profileFor } from '../../components/assembly/cad/model-cad-machining-fields';
import { bareAssemblyPackage } from '../../lib/pcb/models';
import { padPosition } from '../../lib/pcb/layout';
import { placementFootprintReference } from '../../lib/placement-rule-targets';
import { pcbPinKey, schematicPCBPhysicalNets } from '../../lib/pcb/sync';
import { child, children, parseSExpr, val } from '../../lib/kicad/sexpr';
import { manifests, readPinned } from '../../scripts/examples/power/models';
import assets from '../../resources/example-catalog/power-assets.json';

const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');
const native = async (id: string): Promise<KiCadProjectFiles> =>
  readNativeProject(path.resolve(homeExampleNativePath(id)));
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const snapshot = (bundle: KiCadProjectFiles) =>
  Object.fromEntries(bundle.files.map((f) => [f.name, [f.encoding ?? 'utf8', digest(f.source)]]));

test('featured routes use exact horizontal, vertical and 45 degree copper on the native grid', async () => {
  for (const { id, file } of homeExamples) {
    const bundle = await native(id);
    const tree = parseSExpr(bundle.files.find((f) => f.name === file + '.kicad_pcb')!.source);
    assert.equal(children(tree, 'arc').length, 0, id);
    const tracks = children(tree, 'segment');
    assert.ok(tracks.length, id);
    for (const s of tracks) {
      const delta = (i: number) =>
        Math.abs(
          Math.round(Number(val(child(s, 'start'), i)) * 1e6) -
            Math.round(Number(val(child(s, 'end'), i)) * 1e6),
        );
      const x = delta(1),
        y = delta(2);
      assert.ok((x || y) && (!x || !y || x === y), id + ' ' + val(child(s, 'uuid')));
    }
  }
});

test('ADP1074 refills its planes around 150 fixed teardrops without editing any via or losing native undo', async () => {
  const project = projectFromNativeFiles(await native('adp1074-forward'));
  const core = new ProjectCore(project);
  const board = core.getSnapshot().project!.pcb!;
  const original = core.getNativeFiles();
  const fixed = (pcb: typeof board) => pcb.zones.filter((z) => z.teardrop);
  assert.equal(fixed(board).length, 150);
  assert.ok(board.vias.some((v) => v.removeUnusedLayers));
  core.execute('layout.fill', { boardId: board.id });
  const result = core.getSnapshot().project!.pcb!;
  assert.deepEqual(fixed(result), fixed(board));
  assert.deepEqual(result.vias, board.vias);
  assert.equal(core.getSnapshot().undoDepth, 1);
  const reopened = projectFromNativeFiles(core.getNativeFiles()).pcb!;
  assert.deepEqual(fixed(reopened), fixed(board));
  assert.deepEqual(reopened.vias, board.vias);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), original);
});

test('ADP1074 retains teardrops and gives T1 a clear courtyard and disjoint STEP solids', async (t) => {
  const project = projectFromNativeFiles(await native('adp1074-forward'));
  const board = project.pcb!;
  assert.equal(board.arcTracks?.length ?? 0, 0);
  assert.equal(board.zones.filter((zone) => zone.teardrop).length, 150);
  const report = (await new ProjectCore(project).query('layout.drc', {
    boardId: board.id,
  })) as RuleCheckResult;
  assert.ok(report.checkedRules.includes('pcb.courtyard-overlap'));
  assert.equal(report.truncated, false);
  assert.deepEqual(
    report.issues.filter((issue) => issue.ruleId.startsWith('pcb.courtyard-')),
    [],
  );

  const fp = board.footprints.find((part) => part.libraryId === 'OpenPE_ACF:PL160X9-102L')!;
  assert.equal(fp.models?.length, 1);
  const bytes = await portableExampleModelBytes(fp.libraryId, fp.models![0].path);
  assert.ok(bytes);
  const pool = createStepParserPool({ timeoutMs: 120000 });
  t.after(() => pool.close());
  const { meshes } = await pool.run(bytes);
  const boxes: [number, number][][] = [];
  for (const mesh of meshes) {
    const points = mesh.attributes.position.array;
    const box: [number, number][] = [];
    for (let axis = 0; axis < 3; axis++) {
      let low = Infinity,
        high = -Infinity;
      for (let i = axis; i < points.length; i += 3) {
        low = Math.min(points[i], low);
        high = Math.max(points[i], high);
      }
      assert.ok(high > low);
      box.push([low, high]);
    }
    // Axis-aligned solids can meet on a face, never across a volume.
    for (const previous of boxes)
      assert.ok(
        box.some(
          ([lo, hi], axis) =>
            Math.min(hi, previous[axis][1]) - Math.max(lo, previous[axis][0]) < 1e-6,
        ),
        'Intersecting T1 solids',
      );
    boxes.push(box);
  }
  assert.equal(boxes.filter((box) => box[2][0] === 0).length, 11);
  assert.deepEqual(
    [0, 1, 2].map((axis) => [
      Math.min(...boxes.map((b) => b[axis][0])),
      Math.max(...boxes.map((b) => b[axis][1])),
    ]),
    [
      [-11.685, 11.685],
      [-10.415, 10.415],
      [0, 9.14],
    ],
  );
});

test('linked footprints point at the final drawing and sheet instance', async () => {
  for (const { id, file } of homeExamples) {
    const { files } = await native(id);
    const tree = (name: string) => parseSExpr(files.find((f) => f.name === name)!.source);
    const root = file + '.kicad_sch';
    const paths = new Map([['', [root, '/']]]);
    for (const sheet of children(tree(root), 'sheet')) {
      const field = (key: string) =>
        val(
          children(sheet, 'property').find((n) => val(n) === key),
          2,
        );
      paths.set(val(child(sheet, 'uuid')), [field('Sheetfile'), '/' + field('Sheetname') + '/']);
    }
    const symbols = new Map<string, Set<string>>();
    for (const [name] of paths.values()) {
      symbols.set(name, new Set(children(tree(name), 'symbol').map((n) => val(child(n, 'uuid')))));
    }
    for (const fp of children(tree(file + '.kicad_pcb'), 'footprint')) {
      const link = val(child(fp, 'path'));
      if (!link) continue; // Board-only hardware and logos.
      const sheet = val(child(fp, 'sheetfile'));
      const parts = link.split('/');
      const symbol = parts.pop()!;
      assert.deepEqual(
        [sheet, val(child(fp, 'sheetname'))],
        paths.get(parts.slice(1).join('/')),
        file + ' ' + link,
      );
      assert.ok(symbols.get(sheet)?.has(symbol), file + ' ' + link);
    }
  }
});

test('featured enclosures keep their finishes, license and unprinted covers', async () => {
  const finishes = {
    'lm5116-buck': ['#343434', '#BEBEBE', 'pmma', '#3d4f5b'],
    'adp1074-forward': ['#282828', '#F1F1F1', 'plastic', '#262b30'],
    'lt8710-sepic': ['#B2B2B2', '#3A3A3A', 'plastic', '#4c4d40'],
    'emc-flyback-demo': ['#45494D', '#E9EDEE', 'pmma', '#344d48'],
    'pfc-boost-stm32': ['#E4E4E4', '#252525', 'plastic', '#363f4a'],
    'usb-c-buck-boost': ['#555555', '#F3F3F3', 'plastic', '#295356'],
    'bldc-inverter': ['#202020', '#494949', 'aluminium', '#4d3d40'],
    'battery-balancer': ['#414141', '#E8E8E8', 'pmma', '#39463c'],
    'llc-converter': ['#DADADA', '#CDCDCD', 'pmma', '#444157'],
  };
  for (const { id, title, directory } of homeExamples) {
    const folder = path.join('examples', directory);
    const license = await readFile(
      path.join(folder, 'LICENSES', hardwareLicense(directory)),
      'utf8',
    );
    const notice = await readFile(path.join(folder, 'LICENSES', 'NOTICE.txt'), 'utf8');
    assert.match(
      license,
      id === 'lt8710-sepic'
        ? /Permission to use, copy, modify, and\/or distribute/
        : ['lm5116-buck', 'adp1074-forward'].includes(id)
          ? /^MIT License/
          : /CERN Open Hardware Licence Version 2|Attribution(?:-ShareAlike)? 4\.0 International/,
    );
    assert.ok(notice.includes(title) && notice.includes('https://github.com/'), title);
    const bundle = await native(id);
    const project = projectFromNativeFiles(bundle);
    assert.equal(project.name, title);
    const solids = modelCadFromProject(project)!.objects;
    const panels = solids.filter((o) => o.name.endsWith(' cover'));
    assert.equal(panels.length, 1);
    const [panel] = panels;
    assert.deepEqual(
      [solids[0].color, panel.color, panel.material, projectAssemblyMaskColor(project.nativeFiles)],
      finishes[id as keyof typeof finishes],
    );
    assert.equal(panel.size.z, 3);
    assert.equal(panel.opacity, panel.material === 'pmma' ? 0.28 : 1);
    if (id !== 'emc-flyback-demo')
      for (const body of solids) assert.match(body.color!, /^#([0-9A-F]{2})\1\1$/, body.name);
    const parts = projectSchematicSymbols(project).parts;
    const connectors = project
      .pcb!.footprints.map((fp) =>
        placementFootprintReference(
          fp,
          parts.find((p) => p.id === fp.symbolId),
        ),
      )
      .filter(
        (ref) =>
          ref &&
          /^J\d+$/.test(ref) &&
          !(id === 'pfc-boost-stm32' && (ref === 'J5' || ref === 'J7')),
      );
    if (['lm5116-buck', 'adp1074-forward', 'lt8710-sepic'].includes(id))
      assert.equal(connectors.length, 2);
    else assert.ok(connectors.length >= 3);
    const machining = modelCadMachining(panel)!;
    assert.deepEqual(machining.labels, panel.labels);
    assert.equal(panel.labels, undefined, title);
  }
});

test('inspection panels sit over through openings in opaque lids', async () => {
  for (const [id, name, width, depth, openingX, openingY] of [
    ['pfc-boost-stm32', 'Controller hatch', 35, 60, 23, 46],
    ['usb-c-buck-boost', 'Power bridge window', 60, 42, 56, 38],
    ['lt8710-sepic', 'Power stage window', 102, 50, 98, 46],
  ] as const) {
    const project = projectFromNativeFiles(await native(id));
    const solids = modelCadFromProject(project)!.objects;
    const lid = solids.find((body) => body.name.endsWith(' cover'))!;
    const clear = solids.filter((body) => body.opacity < 1);
    assert.deepEqual(clear.map((body) => body.name), [name], id);
    const [panel] = clear;
    assert.equal(panel.material, 'pmma');
    assert.equal(panel.opacity, 0.28);
    assert.deepEqual(panel.size, { x: width, y: depth, z: 2 });
    const aligned = modelCadMachining(lid)!.cuts.filter(
      ({ center }) =>
        lid.position.x + center.x === panel.position.x &&
        lid.position.y + center.y === panel.position.y,
    );
    const profiles = aligned.map(({ shape, center }) => {
      assert.equal(shape.kind, 'box');
      return [shape.size.x, shape.size.y, shape.size.z, center.z];
    });
    const opening = [openingX, openingY, 6, 0];
    if (id === 'pfc-boost-stm32') {
      assert.deepEqual(profiles, [opening]);
      assert.equal(panel.position.z - 1, lid.position.z + 1.5);
    } else {
      assert.deepEqual(profiles, [opening, [width + 0.4, depth + 0.4, 3, 1]]);
      assert.equal(panel.position.z + 1, lid.position.z + 1.5);
    }
    if (id === 'lt8710-sepic') {
      const bezel = solids.find((body) => body.name === 'Adjustment bezel')!;
      const holes = (body: typeof panel, diameter: number) =>
        modelCadMachining(body)!
          .cuts.filter(({ shape }) => shape.kind === 'cylinder' && shape.diameterMm === diameter)
          .map(({ center }) => [body.position.x + center.x, body.position.y + center.y]);
      const adjustments = holes(panel, 4.6);
      assert.equal(adjustments.length, 3);
      assert.deepEqual(adjustments, holes(bezel, 7));
    }
  }
});

test('connector approaches stay open through every case layer, rail and post', async () => {
  // Board-relative mm, checked against the fitted STEP envelopes. Each rectangle
  // reaches the outside edge and must remain clear of case material above Z.
  // J5/J7 on PFC are internal module sockets. LLC J6/J7 are not fitted.
  type Access = [refs: string, left: number, rear: number, right: number, front: number, z: number];
  const approaches: Record<string, Access[]> = {
    'pfc-boost-stm32': [
      ['J1', -12, 37, 13, 51, 0.5],
      ['J10', 88, 70, 112, 84, 0.5],
      ['J14 J2 J11', 43, 92, 91, 107, 1],
    ],
    'usb-c-buck-boost': [
      ['J1', -9, 31, 7, 45, -1.5],
      ['SW2', -9, 21, 6, 28, 1],
      ['J2', 83, 32, 109, 46, 1],
      ['SW1 J3', 43, -9, 70, 13, 1],
    ],
    'bldc-inverter': [
      ['J4 J5 SW1', -8, 22, 8, 52, 0],
      ['J2', 10, -18, 18, 9, 1],
      ['J1', 29, 51, 43, 84, 1],
      ['J3', 68, 24, 92, 42, 1],
    ],
    'battery-balancer': [
      ['J401', -6, 14, 11, 48, 1],
      ['J201', 42, -6, 71, 9, 1],
      ['J501 J502', 88, 14, 105, 48, 1],
    ],
    'llc-converter': [
      ['J1', 8, -8, 23, 9, 7],
      ['J2 J3 J8', 57, -8, 74, 19, 7],
      ['J5', 75, 29, 94, 47, 7],
      ['J4', 74, 47, 79, 62, 7],
    ],
    'lm5116-buck': [
      ['J1', 4, 60, 17, 81, 1],
      ['J2', 23, 60, 36, 81, 1],
    ],
    'adp1074-forward': [
      ['J1', 3, 36, 14, 54, 1],
      ['J2', 46, -10, 56, 8, 1],
    ],
    'lt8710-sepic': [['J1 J2', 10, 30, 45, 60, 1]],
  };
  for (const [id, paths] of Object.entries(approaches)) {
    const project = projectFromNativeFiles(await native(id));
    const { minX, minY } = modelCadBoardBounds(project.pcb!);
    for (const body of modelCadFromProject(project)!.objects) {
      const { position, size, rotation } = body;
      assert.deepEqual(rotation, { x: 0, y: 0, z: 0 });
      const cuts = modelCadMachining(body)!.cuts;
      for (const [refs, left, rear, right, front, z] of paths) {
        // Clip the access volume to the stock in its local frame. A single
        // convex through-cut containing all corners proves the overlap empty.
        const x0 = Math.max(-size.x / 2, minX + left - position.x);
        const x1 = Math.min(size.x / 2, minX + right - position.x);
        const y0 = Math.max(-size.y / 2, minY + rear - position.y);
        const y1 = Math.min(size.y / 2, minY + front - position.y);
        const z0 = Math.max(-size.z / 2, z - position.z);
        if (x0 >= x1 || y0 >= y1 || z0 >= size.z / 2) continue;
        const open = cuts.some(({ shape, rotation, center }) => {
          if (shape.kind !== 'box' || rotation.x || rotation.y || rotation.z) return false;
          if (center.z - shape.size.z / 2 > z0 || center.z + shape.size.z / 2 < size.z / 2)
            return false;
          const edge = shape.edgeTreatment;
          if (edge && (edge.kind !== 'fillet' || edge.edges.some((e) => !e.startsWith('side:'))))
            return false;
          const r = edge?.distanceMm ?? 0;
          const dx = Math.max(center.x - x0, x1 - center.x) - shape.size.x / 2;
          const dy = Math.max(center.y - y0, y1 - center.y) - shape.size.y / 2;
          return Math.hypot(Math.max(0, dx + r), Math.max(0, dy + r)) <= r + 1e-6;
        });
        assert.ok(open, id + ' ' + refs + ' blocked by ' + body.name);
      }
    }
  }
});

test('all nine assemblies reopen as editable profiles, including angled vents and wall windows', async () => {
  const patterns = new Map<string, number[]>([
    ['lm5116-buck', [0, 0, 0, 0, 0, 0]],
    ['adp1074-forward', [64, 64, 64, 64, 64, 64]],
    ['lt8710-sepic', [90, 90, 90, 90, 90, 90, 90]],
    ['emc-flyback-demo', [0, 0, 0, 0, 0]],
    ['pfc-boost-stm32', [0, 45, 90, 135, 180, 225, 270, 315]],
    ['usb-c-buck-boost', Array<number>(14).fill(0)],
    ['bldc-inverter', [26, -26, 26, -26, 26, -26]],
    ['battery-balancer', []],
    ['llc-converter', [90, 90, 90, 90, 90, 90]],
  ]);
  for (const { id } of homeExamples) {
    const project = projectFromNativeFiles(await native(id));
    const solids = modelCadFromProject(project)!.objects;
    for (const body of solids) {
      const original = modelCadMachining(body)!;
      const groups = profileGroups(original);
      assert.equal(
        groups.reduce((sum, g) => sum + g.count, 0),
        1 + original.cuts.length,
        body.name,
      );
      let part = original;
      for (const group of groups) {
        const p = profileFor(group.profile, fieldsFor(group.profile));
        part = withMachiningProfile(part, group, p);
      }
      assert.deepEqual(updateMachinedSolid(body, part), body, body.name);
      const vented =
        id === 'usb-c-buck-boost' || id === 'lt8710-sepic'
          ? body.name.endsWith(' window')
          : body.name.endsWith(' cover');
      if (!vented) continue;
      const slots = groups.filter((g) => g.profile.kind === 'slot');
      const vent =
        id === 'pfc-boost-stm32' ? [11, 3] : id === 'usb-c-buck-boost' ? [23, 2.6] : null;
      const angles = vent
        ? original.cuts
            .filter(
              ({ shape }) =>
                shape.kind === 'box' && shape.size.x === vent[0] && shape.size.y === vent[1],
            )
            .map(({ rotation }) => rotation.z)
        : slots.map((g) => g.profile.angle ?? 0);
      assert.deepEqual(angles, patterns.get(id), id);
      if (id === 'battery-balancer')
        assert.equal(groups.filter((g) => g.profile.kind === 'hexagon').length, 19);
      if (id === 'llc-converter')
        assert.deepEqual(
          slots.map((g) => g.profile.width),
          [14, 21, 28, 28, 21, 14],
        );
    }
  }
});

test('LLC connector pins distinguish the unfused tap and switched outputs', async () => {
  const project = projectFromNativeFiles(await native('llc-converter'));
  const board = project.pcb!;
  const parts = projectSchematicSymbols(project).parts;
  const footprints = new Map(
    board.footprints.map((fp) => [
      placementFootprintReference(
        fp,
        parts.find((p) => p.id === fp.symbolId),
      ),
      fp,
    ]),
  );
  const pad = (ref: string, pin: number) => {
    const fp = footprints.get(ref)!;
    const terminal = fp.pads.find((p) => p.number === String(pin))!;
    const net = board.nets.find((n) => n.id === terminal.netId)!.name;
    return { ...padPosition(fp, terminal), net };
  };
  for (const [ref, pin, signal] of [
    ['J1', 1, '-HV_in'],
    ['J1', 2, 'unconnected-(J1-Pad2)'],
    ['J1', 3, '+HV_in'],
    ['J2', 1, 'Net-(J2-Pin_1)'],
    ['J2', 2, 'Net-(J2-Pin_2)'],
    ['J4', 1, '24V_TP'],
    ['J4', 2, 'GND'],
    ['J5', 1, pad('F3', 2).net],
    ['J5', 2, 'GND'],
  ] as const)
    assert.equal(pad(ref, pin).net, signal, ref + ' pin ' + pin);
  assert.equal(pad('J4', 1).net, pad('F3', 1).net);
  assert.notEqual(pad('J4', 1).net, pad('J5', 1).net);
  assert.ok(pad('J3', 2).x < pad('J3', 1).x);
  assert.equal(pad('J3', 2).net, '+3V7');
  assert.equal(pad('J3', 1).net, 'Net-(C_start1-+)');
  assert.ok(pad('J8', 1).x < pad('J8', 2).x);
  assert.equal(pad('J8', 1).net, '+12V_sw');
  assert.equal(pad('J8', 2).net, 'Net-(J8-Pin_2)');
  for (const pin of [1, 2]) {
    assert.equal(pad('J6', pin).net, pad('J1', 1).net);
    assert.equal(pad('J7', pin).net, pad('J1', 3).net);
  }
});

test('all 44 balancer contacts retain their fitted nets, row order and 2 mm pitch', async () => {
  const project = projectFromNativeFiles(await native('battery-balancer'));
  const board = project.pcb!;
  const parts = projectSchematicSymbols(project).parts;
  const ref = new Map(
    board.footprints.map((fp) => [
      placementFootprintReference(
        fp,
        parts.find((p) => p.id === fp.symbolId),
      ),
      fp,
    ]),
  );
  const checkPitch = (port: string, rows: number, xStep: number, yStep: number) => {
    const connector = ref.get(port)!;
    const pins = connector.pads.filter((p) => p.number);
    assert.equal(pins.length, rows * 2);
    for (const pad of pins) {
      const index = Number(pad.number) - 1;
      const along = 2 * (index % rows) - (rows - 1);
      const across = index < rows ? 1 : -1;
      const position = padPosition(connector, pad);
      assert.ok(Math.abs(position.x - connector.x - (along * xStep - across * yStep)) < 1e-5, port);
      assert.ok(Math.abs(position.y - connector.y - (along * yStep + across * xStep)) < 1e-5, port);
    }
    return pins;
  };
  for (const pad of checkPitch('J201', 8, 1, 0)) {
    const pin = Number(pad.number);
    if (pin > 8) {
      assert.equal(board.nets.find((n) => n.id === pad.netId)!.name, 'GND');
      continue;
    }
    const divider = ref.get('R' + (210 + pin))!;
    assert.equal(divider.pads.find((p) => p.number === '2')!.netId, pad.netId);
    const input = divider.pads.find((p) => p.number === '1')!;
    assert.equal(board.nets.find((n) => n.id === input.netId)!.name, 'Net-(U201-GPIO' + pin + ')');
  }
  for (const [port, pair] of [
    ['J501', ['HP', 'HN']],
    ['J502', ['LN', 'LP']],
  ] as const) {
    for (const pad of checkPitch(port, 2, 0, 1)) {
      const net = board.nets.find((n) => n.id === pad.netId)!.name;
      const pin = Number(pad.number);
      if (pin <= 2) assert.equal(net, '/Isolated link/ISO_COM' + pair[pin - 1]);
      else assert.ok(net.startsWith('unconnected-'));
    }
  }
  for (const pad of checkPitch('J401', 10, 0, -1)) {
    const pin = Number(pad.number);
    const net = board.nets.find((n) => n.id === pad.netId)!.name;
    if ([10, 19, 20].includes(pin)) {
      assert.ok(net.startsWith('unconnected-'));
      continue;
    }
    const cell = pin <= 9 ? 2 * (pin - 1) : 2 * (pin - 11) + 1;
    assert.equal(net, 'STACK_' + String(cell).padStart(2, '0'));
    const fuse = ref.get('F' + (417 - cell))!;
    assert.ok(fuse.pads.some((p) => p.netId === pad.netId));
    const tap = fuse.pads.find((p) => p.netId !== pad.netId)!;
    const signal = board.nets.find((n) => n.id === tap.netId)!.name;
    assert.equal(signal, cell === 0 ? 'GND' : cell === 16 ? '+BATT' : '/Balancing/cell' + cell);
  }
});

test('pinned source and license bytes, shared STEP assets and local model links agree', async () => {
  for (const manifest of manifests) {
    const upstream = await readPinned(manifest);
    const root = path.join('examples', manifest.id);
    assert.deepEqual(
      await readFile(path.join(root, 'LICENSES', hardwareLicense(manifest.id))),
      upstream.get(manifest.license),
    );
    for (const [file, bytes] of upstream)
      if (file.startsWith('LICENSES/') || file.match(/^transformer\/ETD39_.*\.(step|stl)$/))
        assert.deepEqual(await readFile(path.join(root, file)), bytes, file);
    for (const file of ['LICENSE.txt', 'NOTICE.txt'])
      assert.deepEqual(
        await readFile(
          path.join(root, 'LICENSES', file === 'LICENSE.txt' ? hardwareLicense(manifest.id) : file),
        ),
        await readFile(path.join('public/licenses', manifest.id, file)),
        file,
      );
    const notice = await readFile(path.join(root, 'LICENSES', 'NOTICE.txt'), 'utf8');
    for (const word of [manifest.spdx, manifest.author, manifest.commit, manifest.source])
      assert.ok(notice.includes(word), manifest.id + ' ' + word);
    for (const [name, sha] of Object.entries(manifest.models))
      assert.equal(
        digest(await readFile(path.join('resources/example-catalog/footprints/models', name))),
        sha,
        name,
      );
  }
  for (const [name, source] of Object.entries(assets.models))
    assert.equal(
      digest(await readFile(path.join('resources/example-catalog', source.file))),
      source.sha256,
      name,
    );
  for (const pkg of assets.footprints) {
    for (const m of pkg.models) {
      assert.match(m.path, /^\$\{KIPRJMOD\}\/models\/[^\\/]+\.step$/i);
      assert.ok(Object.hasOwn(assets.models, path.basename(m.path)));
    }
  }
});

const expected: Record<string, { counts: number[]; pages: number; nets: number; gaps: string[] }> =
  {
    'usb-c-buck-boost': {
      counts: [120, 922, 208],
      pages: 7,
      nets: 71,
      gaps: Array<string>(4).fill('pcb.keepout-footprint'),
    },
    'bldc-inverter': { counts: [87, 745, 167], pages: 1, nets: 52, gaps: [] },
    'battery-balancer': {
      counts: [198, 1320, 368],
      pages: 7,
      nets: 114,
      gaps: ['pcb.unsupported-clearance-rule', ...Array<string>(8).fill('pcb.unsupported-copper')],
    },
    'llc-converter': {
      counts: [209, 752, 1129],
      pages: 7,
      nets: 101,
      gaps: ['pcb.unsupported-clearance-rule'],
    },
  };

for (const [id, { counts, pages, nets, gaps }] of Object.entries(expected)) {
  test(
    id +
      ' retains physical nets, native routing, enclosure links and rule coverage through Save as',
    async () => {
      const bundle = await native(id);
      const published = snapshot(bundle);
      const bundled = readExampleFiles(id);
      const immutable = powerModels.projects[id as keyof typeof powerModels.projects];
      // The browser template carries the model identity. Only the original
      // can contain the separate immutable library, checked by its hash.
      const expectedSnapshot = snapshot(bundled);
      if (immutable) {
        assert.ok(!Object.hasOwn(expectedSnapshot, immutable.file));
        expectedSnapshot[immutable.file] = ['utf8', immutable.sha256];
      }
      assert.deepEqual(expectedSnapshot, published);
      const project = projectFromNativeFiles(bundle);
      const drawing = projectSchematicSymbols(project);
      const hierarchy = projectSchematicPages(project);
      assert.equal(hierarchy.length, pages);
      for (const file of bundle.files.filter((f) => f.name.endsWith('.kicad_sch'))) {
        const sheet = parseSExpr(file.source);
        const frames = children(sheet, 'rectangle');
        assert.ok(frames.length > 0, file.name);
        assert.equal(children(sheet, 'polyline').length, 0, file.name);
        for (const frame of frames)
          assert.equal(val(child(child(frame, 'stroke')!, 'type')), 'dash', file.name);
        const bench = id === 'battery-balancer' ? 'sheets/testbench' : id;
        if (file.name === bench + '.kicad_sch')
          assert.equal(
            children(sheet, 'text').filter((t) => val(t) === 'SIMULATION TESTBENCH (virtual)')
              .length,
            1,
            file.name,
          );
      }
      assert.equal(projectComponentTags(bundle).length, 3);
      const board = project.pcb!;
      assert.deepEqual([board.footprints.length, board.tracks.length, board.vias.length], counts);
      const bodies = modelCadFromProject(project)!.objects;
      const llc = id === 'llc-converter';
      const byRef = new Map(
        board.footprints.map((fp) => [
          placementFootprintReference(
            fp,
            drawing.parts.find((p) => p.id === fp.symbolId),
          ),
          fp.id,
        ]),
      );
      const rebuilt = powerEnclosure(project, id, byRef, (key) => nativeIdentity(id + ':' + key));
      assert.deepEqual(bodies, rebuilt.objects);
      const noBody = new Set([
        'R3',
        'R4',
        'R14',
        'R20',
        'C2',
        'C3',
        'C7',
        'C10',
        'C38',
        'C55',
        'J6',
        'J7',
        'TP1',
        'TP2',
        'TP3',
        'TP4',
        'TP5',
        'TP6',
        'NT1',
        'NT2',
        'JP1',
      ]);
      const groups = new Map<string, Set<string>>();
      for (const fp of board.footprints) {
        const part = drawing.parts.find((p) => p.id === fp.symbolId);
        const ref = placementFootprintReference(fp, part);
        const linked = bodies.filter((o) => o.footprintId === fp.id);
        if (llc) {
          const pkg = assets.footprints.find((e) => e.id === fp.libraryId)!;
          assert.equal(
            bareAssemblyPackage(parseSExpr(pkg.footprint!)),
            noBody.has(ref) || /^LOGO[1-7]$/.test(ref),
            ref,
          );
        }
        if (/^H[1-4]$/.test(ref) || (llc && ref === 'H5')) {
          assert.equal(linked.length, 5);
          for (const solid of linked) {
            assert.ok(Math.abs(solid.position.x - fp.x) < 1e-5);
            assert.ok(Math.abs(solid.position.y - fp.y) < 1e-5);
          }
        } else if (llc && (noBody.has(ref) || /^LOGO[1-7]$/.test(ref))) {
          assert.equal(linked.length, 0);
          assert.equal(fp.models?.length ?? 0, 0, ref);
          assert.equal(!!part, noBody.has(ref), ref);
        } else {
          assert.equal(linked.length, 0);
          assert.equal(fp.models?.length, 1, ref);
          assert.ok(part, ref);
        }
        for (const pad of fp.pads) {
          if (!pad.netId || !pad.number) continue;
          const group = groups.get(pad.netId) ?? new Set<string>();
          group.add(pcbPinKey(ref, pad.number));
          groups.set(pad.netId, group);
        }
      }
      const physical = [...groups.values()].filter((g) => g.size > 1);
      assert.equal(physical.length, nets);
      const connections = schematicPCBPhysicalNets(drawing, hierarchy);
      assert.deepEqual(
        physical.map((g) => [...g].sort().join(',')).sort(),
        connections.map((n) => [...n.pins].sort().join(',')).sort(),
      );
      const core = new ProjectCore(project);
      const erc = (await core.query('schematic.erc', {
        schematicId: project.schematic.id,
      })) as RuleCheckResult;
      const drc = (await core.query('layout.drc', { boardId: board.id })) as RuleCheckResult;
      assert.ok(erc.complete);
      assert.deepEqual(erc.issues, []);
      assert.equal(drc.complete, !gaps.length);
      assert.equal(drc.truncated, false);
      assert.deepEqual(
        drc.issues.filter((i) => i.severity === 'error'),
        [],
      );
      assert.deepEqual(drc.issues.map((i) => i.ruleId).sort(), gaps);
      assert.deepEqual(snapshot(projectNativeFiles(project)), published);
      const copy = projectNativeFiles(project, 'Bench.kicad_pro');
      assert.ok(
        copy.files.some((file) => file.name === 'Bench.FCStd' && file.encoding === 'fcstd'),
      );
      const reopened = projectFromNativeFiles(copy);
      assert.equal(projectSchematicPages(reopened).length, pages);
      assert.deepEqual(modelCadFromProject(reopened)!.objects, bodies);
      assert.deepEqual(projectComponentTags(copy), projectComponentTags(bundle));
      const links = (files: KiCadProjectFiles) =>
        files.files
          .filter((file) => file.name.endsWith('.kicad_mod'))
          .flatMap((file) => children(parseSExpr(file.source), 'model').map((model) => val(model)))
          .sort();
      assert.deepEqual(links(copy), links(bundle));
      if (llc) {
        assert.ok(links(copy).some((link) => link.endsWith('/ETD39 Transformer v9-3.step')));
        assert.equal(board.footprints.filter((fp) => fp.models?.length).length, 176);
        assert.equal(board.layers.length, 4);
        const settings = JSON.parse(copy.files.find((file) => file.name === copy.entry)!.source);
        const design = settings.board.design_settings;
        assert.deepEqual(design.drc_exclusions, []);
        assert.equal(design.rule_severities.via_dangling, 'warning');
        assert.equal(design.rule_severities.clearance, 'error');
        assert.equal(design.rule_severities.hole_clearance, 'error');
        assert.equal(settings.erc.rule_severities.power_pin_not_driven, 'error');
        const rectifier = parseSExpr(
          copy.files.find((f) => f.name === 'sheets/Synchronous Rectification.kicad_sch')!.source,
        );
        assert.equal(children(rectifier, 'image').length, 0);
        const notes = children(rectifier, 'text').map((t) => val(t));
        for (const channel of ['T1 pin 3   /   U8 and Q9', 'T1 pin 5   /   U5 and Q8'])
          assert.ok(notes.includes(channel));
        const pins = await readPinned(manifests.find((m) => m.id === id)!);
        for (const [name, source] of [
          ['UPSTREAM-BOM.csv', 'kicad/production/PCBA/full_bom.csv'],
          ['UPSTREAM-BUILD-NOTES.md', 'v9-4_build_notes.md'],
          ['UPSTREAM-README.md', 'README.md'],
          ['UPSTREAM-TRANSFORMER.md', 'transformer/transformer_README.md'],
        ])
          assert.deepEqual(
            await readFile(path.join('examples', id, 'docs/upstream', name)),
            pins.get(source),
            name,
          );
        assert.equal(
          copy.files.find((f) => f.name === 'Bench.kicad_dru')!.source,
          pins.get('kicad/DCDCv9-4.kicad_dru')!.toString(),
        );
      }
      if (id === 'battery-balancer') {
        assert.ok(links(copy).some((link) => link.includes('JST_XH_B20B-')));
        const rules = bundle.files.find((f) => f.name === id + '.kicad_dru')!;
        assert.equal(copy.files.find((f) => f.name === 'Bench.kicad_dru')!.source, rules.source);
        const fuses = children(
          parseSExpr(bundle.files.find((f) => f.name === 'sheets/cells.kicad_sch')!.source),
          'symbol',
        ).filter((n) => val(child(n, 'lib_id')) === 'Device:Fuse');
        assert.equal(fuses.length, 51);
      }
    },
  );
}
