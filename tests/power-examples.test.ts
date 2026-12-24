import powerModels from '../resources/power-models-lock.json';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ProjectCore } from '../core/project-core';
import type { RuleCheckResult } from '../lib/design-rule-checks';
import { homeExamples, homeReferences, homeExampleNativePath } from '../lib/home-examples';
import {
  projectComponentTags,
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
  projectSchematicSymbols,
  type KiCadProjectFiles,
} from '../lib/kicad-project';
import { modelCadFromProject } from '../lib/model-cad';
import { modelCadMachining, updateMachinedSolid } from '../lib/model-cad-machining';
import { nativeIdentity } from '../lib/kicad-project-identity';
import { powerEnclosure } from '../scripts/power-enclosures';
import { profileGroups, withMachiningProfile } from '../components/model-cad-machining-sketch';
import { fieldsFor, profileFor } from '../components/model-cad-machining-fields';
import { bareAssemblyPackage } from '../lib/pcb-models';
import { padPosition } from '../lib/pcb-layout';
import { placementFootprintReference } from '../lib/placement-rule-targets';
import { pcbPinKey, schematicPCBPhysicalNets } from '../lib/pcb-sync';
import { child, children, parseSExpr, val } from '../lib/sexpr';
import power from '../lib/power-examples.json';
import { manifests, readPinned } from '../scripts/power-example-models';
import assets from '../resources/example-catalog/power-assets.json';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const native = async (id: string): Promise<KiCadProjectFiles> =>
  readNativeProject(path.resolve(homeExampleNativePath(id)));
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const snapshot = (bundle: KiCadProjectFiles) =>
  Object.fromEntries(bundle.files.map((f) => [f.name, [f.encoding ?? 'utf8', digest(f.source)]]));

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

test('featured enclosures keep their license, provenance, clear covers and connector openings', async () => {
  const finishes = {
    'emc-flyback-demo': ['#326897', '#BEE5EC'],
    'pfc-boost-stm32': ['#DEDACB', '#F5DEC2'],
    'usb-c-buck-boost': ['#167F85', '#BBEAE4'],
    'bldc-inverter': ['#343C48', '#D3DFED'],
    'battery-balancer': ['#246552', '#CAF0D5'],
    'llc-converter': ['#CD7041', '#EDE4D9'],
    'dc-electronic-load': ['#24364D', '#BEE5EC'],
  };
  for (const { id, title, directory } of [
    ...homeExamples,
    ...homeReferences.filter((e) => !e.bench),
  ]) {
    const folder = path.join('examples', directory);
    const license = await readFile(path.join(folder, 'LICENSE.txt'), 'utf8');
    const notice = await readFile(path.join(folder, 'NOTICE.txt'), 'utf8');
    assert.match(
      license,
      /CERN Open Hardware Licence Version 2|Attribution(?:-ShareAlike)? 4\.0 International/,
    );
    assert.ok(notice.includes(title) && notice.includes('https://github.com/'), title);
    const bundle = await native(id);
    const project = projectFromNativeFiles(bundle);
    assert.equal(project.name, title);
    const solids = modelCadFromProject(project)!.objects;
    const panels = solids.filter((o) => o.material === 'pmma');
    assert.equal(panels.length, 1);
    const [panel] = panels;
    assert.deepEqual([solids[0].color, panel.color], finishes[id as keyof typeof finishes]);
    assert.equal(panel.size.z, 3);
    assert.equal(panel.opacity, 0.28);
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
    assert.ok(connectors.length >= 3);
    const machining = modelCadMachining(panel)!;
    assert.ok(machining.cuts.length >= connectors.length);
    assert.deepEqual(machining.labels, panel.labels);
    if (id === 'dc-electronic-load') {
      const labels = panel.labels!.map((l) => l.text);
      assert.ok(labels.includes(title.toUpperCase()));
      const ports = labels.map((text) => text.split(' ')[0]).filter((ref) => /^J\d+$/.test(ref));
      assert.deepEqual(ports.sort(), connectors.sort(), id);
    } else {
      assert.equal(panel.labels, undefined, title);
    }
  }
});

test('all six assemblies reopen as editable profiles, including angled vents and wall windows', async () => {
  const patterns = new Map<string, number[]>([
    ['emc-flyback-demo', [0, 0, 0, 0, 0]],
    ['pfc-boost-stm32', [0, 45, 90, 135, 180, 225, 270, 315]],
    ['usb-c-buck-boost', [-55, -55, -55, -55, -55, -55]],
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
      if (body.material !== 'pmma') continue;
      const slots = groups.filter((g) => g.profile.kind === 'slot');
      assert.deepEqual(
        slots.map((g) => g.profile.angle ?? 0),
        patterns.get(id),
        id,
      );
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
      await readFile(path.join(root, 'LICENSE.txt')),
      upstream.get(manifest.license),
    );
    for (const [file, bytes] of upstream)
      if (file.startsWith('LICENSES/') || file.match(/^transformer\/ETD39_.*\.(step|stl)$/))
        assert.deepEqual(await readFile(path.join(root, file)), bytes, file);
    for (const file of ['LICENSE.txt', 'NOTICE.txt'])
      assert.deepEqual(
        await readFile(path.join(root, file)),
        await readFile(path.join('public/licenses', manifest.id, file)),
        file,
      );
    const notice = await readFile(path.join(root, 'NOTICE.txt'), 'utf8');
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
      counts: [120, 908, 208],
      pages: 7,
      nets: 71,
      gaps: Array<string>(4).fill('pcb.keepout-footprint'),
    },
    'bldc-inverter': { counts: [87, 734, 167], pages: 1, nets: 52, gaps: [] },
    'battery-balancer': {
      counts: [198, 1316, 368],
      pages: 7,
      nets: 114,
      gaps: ['pcb.unsupported-clearance-rule', ...Array<string>(8).fill('pcb.unsupported-copper')],
    },
    'dc-electronic-load': { counts: [37, 105, 0], pages: 1, nets: 22, gaps: [] },
    'llc-converter': {
      counts: [209, 748, 1129],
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
      const bundled = power[id as keyof typeof power] as KiCadProjectFiles;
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
      if (id !== 'dc-electronic-load') {
        for (const file of bundle.files.filter((f) => f.name.endsWith('.kicad_sch'))) {
          const sheet = parseSExpr(file.source);
          const frames = children(sheet, 'rectangle');
          assert.ok(frames.length > 0, file.name);
          assert.equal(children(sheet, 'polyline').length, 0, file.name);
          for (const frame of frames)
            assert.equal(val(child(child(frame, 'stroke')!, 'type')), 'dash', file.name);
          const bench = id === 'battery-balancer' ? 'testbench' : id;
          if (file.name === bench + '.kicad_sch')
            assert.equal(
              children(sheet, 'text').filter((t) => val(t) === 'SIMULATION TESTBENCH (virtual)')
                .length,
              1,
              file.name,
            );
        }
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
      assert.ok(project.name, 'The native example supplies the enclosure project name.');
      const rebuilt = powerEnclosure(project, id, project.name, byRef, (key) =>
        nativeIdentity(id + ':' + key),
      );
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
          copy.files.find((f) => f.name === 'Synchronous Rectification.kicad_sch')!.source,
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
          assert.deepEqual(await readFile(path.join('examples', id, name)), pins.get(source), name);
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
          parseSExpr(bundle.files.find((f) => f.name === 'cells.kicad_sch')!.source),
          'symbol',
        ).filter((n) => val(child(n, 'lib_id')) === 'Device:Fuse');
        assert.equal(fuses.length, 51);
      }
    },
  );
}
