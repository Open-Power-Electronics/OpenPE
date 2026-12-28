import { readExampleProject, createHomeExample } from '../../scripts/read-example-project';
import { circuitFor } from '../fixtures/power-examples';
import { scopeNets } from '../../scripts/examples/power/overviews';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homeExampleCatalog, homeExamples, homeReferences } from '../../lib/home-examples';
import { validExampleKey } from '../../lib/workspace-example';
import {
  parseProject,
  projectNativeFiles,
  projectFromNativeFiles,
  serializeProject,
} from '../../lib/project/model';
import { child, children, parseSExpr, quote, val } from '../../lib/kicad/sexpr';
import { schematicPolylines, schematicTexts } from '../../lib/schematic/text';
import {
  defaultTransient,
  simulationSupportError,
  buildSpiceDeck,
} from '../../plugins/spice-simulation/domain/spice';
import { modelCadFromProject } from '../../lib/assembly/cad/geometry';
import { arrangeExampleText } from '../../lib/example-layout';
import { parseCircuit, serializeCircuit } from '../../lib/circuit';
import { prepareEmcFlybackValues } from '../../scripts/examples/emc-flyback/values';
import { prepareEmcFlybackModelBindings } from '../../scripts/examples/emc-flyback/model-bindings';
import { prepareEmcFlybackTestbench } from '../../scripts/examples/emc-flyback/testbench';
import layout from '../../scripts/examples/emc-flyback/layout-data.json';
import { flybackLegends, flybackPackageId } from '../../scripts/examples/emc-flyback/layout';
import { partFields } from '../../lib/library/catalog';
import {
  projectSchematicSymbols,
  projectSchematicPages,
  projectComponentTags,
  setProjectComponentTags,
} from '../../lib/kicad/project';
import { tagEmcFlyback } from '../../scripts/examples/emc-flyback/tags';

test('EMC power and gate loops match the native example and keep their links in copies', () => {
  const project = readExampleProject('emc-flyback-demo');
  const settings = JSON.parse(readFileSync('examples/emc-flyback/emc-flyback.kicad_pro', 'utf8'));
  const tags = projectComponentTags(project.nativeFiles);
  assert.deepEqual(tags, JSON.parse(settings.text_variables.OPENPE_COMPONENT_TAGS).tags);
  assert.deepEqual(
    projectComponentTags(tagEmcFlyback(setProjectComponentTags(project, [])).nativeFiles),
    tags,
  );
  assert.deepEqual(
    tags.map(({ id, name, color }) => [id, name, color]),
    [
      ['flyback-primary-loop', 'Primary loop', '#ffac35'],
      ['flyback-gate-charge', 'Gate charge', '#60a5fa'],
      ['flyback-secondary-loop', 'Secondary loop', '#34d399'],
      ['flyback-rcd-clamp', 'RCD clamp', '#a78bfa'],
    ],
  );
  const members = (design: typeof project) => {
    const refs = new Map(projectSchematicSymbols(design).parts.map((part) => [part.id, part.ref]));
    const linked = new Set(design.pcb!.footprints.map((f) => f.symbolId));
    return projectComponentTags(design.nativeFiles).map(({ componentIds }) =>
      componentIds.map((id) => {
        assert.ok(refs.has(id));
        assert.ok(linked.has(id));
        return refs.get(id)!;
      }),
    );
  };
  const expected = members(project);
  assert.deepEqual(expected[0], ['C5', 'C6', 'T1', 'Q1', 'R4']);
  assert.deepEqual(expected[1], ['C8', 'C9', 'U1', 'RG', 'R5', 'Q1', 'R4']);
  assert.deepEqual(expected[2], ['T1', 'D3', 'D7', 'C20', 'C21']);
  assert.deepEqual(expected[3], ['T1', 'D2', 'C15']);
  const copy = createHomeExample('emc-flyback-demo');
  assert.deepEqual(members(projectFromNativeFiles(projectNativeFiles(copy))), expected);
});

test('EMC native passive values separate specifications and retain them through native round trips', () => {
  const project = createHomeExample('emc-flyback-demo');
  const original = parseCircuit(
    readFileSync(
      'resources/example-catalog/sources/emc-flyback/design/emc_flyback.kicad_sch',
      'utf8',
    ),
  );
  const native = projectNativeFiles(project, 'emc-flyback.kicad_pro');
  const reopened = projectFromNativeFiles(native);
  const board = parseSExpr(native.files.find((file) => file.name.endsWith('.kicad_pcb'))!.source);
  const all = circuitFor(reopened);
  for (const before of original.parts.filter((part) => /^[RCL]\d+$/.test(part.ref))) {
    const [nominal, ...details] = before.value.split(/\s+/);
    const after = all.parts.find((part) => part.ref === before.ref)!;
    assert.equal(after.value, nominal, before.ref);
    if (details.length)
      assert.equal(partFields(after).Specifications, details.join(' '), before.ref);
    const footprint = children(board, 'footprint').find((fp) =>
      children(fp, 'property').some(
        (field) => val(field) === 'Reference' && val(field, 2) === before.ref,
      ),
    )!;
    const field = (name: string) =>
      children(footprint, 'property').find((node) => val(node) === name);
    assert.equal(val(field('Value'), 2), nominal, before.ref);
    if (details.length)
      assert.equal(val(field('Specifications'), 2), details.join(' '), before.ref);
  }
  assert.equal(all.parts.find((part) => part.ref === 'L2')!.value, '10uH');
  assert.equal(simulationSupportError(all), '');
});

test('EMC annotation layout changes only instance field placement and preserves the full SPICE deck', () => {
  const circuit = parseCircuit(
    readFileSync(
      'resources/example-catalog/sources/emc-flyback/design/emc_flyback.kicad_sch',
      'utf8',
    ),
  );
  prepareEmcFlybackValues(circuit);
  prepareEmcFlybackModelBindings(circuit);
  prepareEmcFlybackTestbench(circuit);
  const before = structuredClone(circuit);
  const deck = buildSpiceDeck(circuit, defaultTransient(circuit));
  arrangeExampleText(circuit, 'emc-flyback-demo');
  const withoutPlacement = (value: unknown): unknown => {
    if (!Array.isArray(value)) return value;
    if (value[0] === 'property' && ['Reference', 'Value'].includes(val(value))) {
      return value
        .filter((item) => !Array.isArray(item) || item[0] !== 'at')
        .map((item) =>
          Array.isArray(item) && item[0] === 'effects'
            ? item.filter((effect) => !Array.isArray(effect) || effect[0] !== 'justify')
            : item,
        );
    }
    return value.map(withoutPlacement);
  };
  assert.deepEqual(circuit.libraries, before.libraries);
  assert.deepEqual(
    withoutPlacement(parseSExpr(serializeCircuit(circuit))),
    withoutPlacement(parseSExpr(serializeCircuit(before))),
  );
  assert.deepEqual(buildSpiceDeck(circuit, defaultTransient(circuit)), deck);
});

test('Home features EMC Flyback and keeps the charge pump in the additional examples', () => {
  assert.equal(homeReferences.length, 9);
  assert.deepEqual(
    homeExamples.slice(0, 2).map((entry) => entry.id),
    ['emc-flyback-demo', 'pfc-boost-stm32'],
  );
  assert.equal(homeExampleCatalog.length, 18);
  assert.ok(homeExamples.some((entry) => entry.id === 'emc-flyback-demo'));
  assert.ok(homeReferences.some((entry) => entry.id === 'reference-lm27761-wson8-pump'));
  assert.ok(validExampleKey('example:reference-lm27761-wson8-pump'));
  assert.ok(validExampleKey('example:emc-flyback-demo'));
});

test('EMC editable copies retain native KiCad 10 geometry, independent IDs, notes and device links', () => {
  const a = createHomeExample('emc-flyback-demo'),
    b = createHomeExample('emc-flyback-demo');
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.schematic.id, b.schematic.id);
  const cadA = modelCadFromProject(a)!,
    cadB = modelCadFromProject(b)!;
  assert.equal(Object.hasOwn(a.extensions, 'org.openpe.enclosure'), false);
  assert.equal(cadA.objects.length, 33);
  assert.notEqual(cadA.objects[0].id, cadB.objects[0].id);
  assert.equal(new Set([...cadA.objects, ...cadB.objects].map((body) => body.id)).size, 66);
  const drawing = circuitFor(a);
  assert.equal(a.schematic.parts.length, 150);
  assert.equal(projectSchematicPages(a).length, 1);
  assert.equal(
    children(a.schematic.original!, 'polyline').filter(
      (line) => children(child(line, 'pts')!, 'xy').length === 5,
    ).length,
    7,
  );
  assert.equal(children(a.schematic.original!, 'sheet').length, 0);
  assert.equal(drawing.parts.length, 150);
  assert.equal(a.pcb!.footprints.length, 88);
  assert.equal(a.pcb!.tracks.length, 340);
  assert.equal(a.pcb!.vias.length, 155);
  const q = drawing.parts.find((p) => p.ref === 'Q1')!;
  assert.ok(a.pcb!.footprints.some((fp) => fp.symbolId === q.id));
  assert.ok(schematicPolylines(a.schematic.original).length > 0);
  assert.ok(schematicTexts(a.schematic.original).some((t) => t.bold));
  assert.ok(drawing.parts.some((part) => partFields(part).Datasheet?.startsWith('https://')));
  assert.ok(!schematicTexts(a.schematic.original).some((t) => /^7\./.test(t.text)));
  assert.equal(simulationSupportError(drawing), '');
  assert.equal(defaultTransient(drawing).stop, 0.01);
  const parsed = parseProject(serializeProject(a));
  assert.deepEqual(schematicTexts(parsed.schematic.original), schematicTexts(a.schematic.original));
  const bundle = projectNativeFiles(parsed, 'flyback.kicad_pro');
  assert.equal(
    val(
      child(parseSExpr(bundle.files.find((f) => f.name.endsWith('.kicad_sch'))!.source), 'version'),
    ),
    '20260306',
  );
  const board = parseSExpr(bundle.files.find((f) => f.name.endsWith('.kicad_pcb'))!.source);
  assert.equal(val(child(board, 'version')), '20260206');
  const segments = children(board, 'segment');
  assert.equal(segments.filter((n) => val(child(n, 'locked')) === 'yes').length, 134);
  for (const net of ['/SNA', '/SNB'])
    assert.equal(segments.filter((n) => val(child(n, 'net')) === net).length, 1, net);
  for (const segment of segments) {
    const [start, end] = ['start', 'end'].map((key) =>
      [1, 2].map((i) => Math.round(Number(val(child(segment, key), i)) * 1e6)),
    );
    const dx = Math.abs(end[0] - start[0]);
    const dy = Math.abs(end[1] - start[1]);
    assert.ok((dx || dy) && (!dx || !dy || dx === dy), val(child(segment, 'uuid')));
  }
  const nativeCopy = projectFromNativeFiles(bundle);
  assert.equal(nativeCopy.pcb!.footprints.length, 88);
  assert.equal(Object.hasOwn(nativeCopy.extensions, 'org.openpe.enclosure'), false);
  assert.deepEqual(modelCadFromProject(nativeCopy), cadA);
  const settings = JSON.parse(
    bundle.files.find((file) => file.name.endsWith('.kicad_pro'))!.source,
  );
  assert.ok(!('OPENPE_ENCLOSURE' in settings.text_variables));
  assert.equal(settings.text_variables.OPENPE_MODEL_CAD, undefined);
  assert.equal(bundle.files.find((f) => f.encoding === 'fcstd')?.name, 'flyback.FCStd');
});

test('EMC enclosure includes a bent channel, vented cover and source mounting hardware', () => {
  const project = createHomeExample('emc-flyback-demo');
  const [channel, cover, ...hardware] = modelCadFromProject(project)!.objects;
  assert.equal(channel.kind, 'boolean');
  assert.equal(channel.material, 'aluminium');
  assert.deepEqual(channel.size, { x: 112, y: 94, z: 33 });
  assert.deepEqual(channel.position, { x: 100, y: 88, z: 4.7 });
  assert.equal(cover.kind, 'boolean');
  assert.equal(cover.material, 'pmma');
  assert.equal(cover.opacity, 0.28);
  assert.equal(cover.color, '#E9EDEE');
  assert.equal(channel.color, '#45494D');
  for (const body of hardware) {
    const color = body.name.startsWith('Rubber foot')
      ? '#191B1D'
      : /^MH[1-4] stand-off$/.test(body.name)
        ? '#343739'
        : '#C8CCCF';
    assert.equal(body.color, color, body.name);
  }
  assert.deepEqual(cover.size, { x: 112, y: 94, z: 3 });
  assert.deepEqual(cover.position, { x: 100, y: 88, z: 22.7 });
  for (const [pattern, count] of [
    [/stand-off$/, 5],
    [/pillar$/, 4],
    [/pan head$/, 9],
    [/countersunk head$/, 9],
    [/Rubber foot/, 4],
  ] as const)
    assert.equal(hardware.filter((body) => pattern.test(body.name)).length, count);
  assert.equal(hardware.find((body) => body.name === 'MH5 stand-off')!.material, 'aluminium');
  const mounts = project.pcb!.footprints.filter((fp) => fp.libraryId.startsWith('MountingHole:'));
  assert.equal(mounts.length, 5);
  assert.equal(hardware.filter((body) => body.footprintId).length, 15);
  for (const fp of mounts) {
    const ref =
      fp.reference ??
      projectSchematicSymbols(project).parts.find((part) => part.id === fp.symbolId)!.ref;
    const linked = hardware.filter((body) => body.footprintId === fp.id);
    assert.deepEqual(
      linked.map((body) => body.name),
      [ref + ' stand-off', ref + ' countersunk head', ref + ' pan head'],
    );
    assert.ok(linked.every(({ position }) => position.x === fp.x && position.y === fp.y));
    assert.deepEqual(
      linked.map(({ position }) => position.z),
      [-4.8, -11.05, 1.7],
    );
    assert.equal(fp.models?.length, 1);
    assert.equal(fp.models![0].path, '${KIPRJMOD}/models/M3_8mm_StandOff_Assembly.step');
  }
});

test('EMC enclosure exists only in Model CAD, outside PCB footprints and project footprint libraries', () => {
  const project = createHomeExample('emc-flyback-demo');
  const original = parseSExpr(
    readFileSync(
      'resources/example-catalog/sources/emc-flyback/design/emc_flyback.kicad_pcb',
      'utf8',
    ),
  );
  const generated = parseSExpr(readFileSync('examples/emc-flyback/emc-flyback.kicad_pcb', 'utf8'));
  const reference = (footprint: ReturnType<typeof parseSExpr>) => {
    const property = children(footprint, 'property').find((node) => val(node) === 'Reference');
    return property
      ? val(property, 2)
      : val(
          children(footprint, 'fp_text').find((node) => val(node) === 'reference'),
          2,
        );
  };
  for (const ref of ['MECH1', 'MECH2']) {
    const before = children(original, 'footprint').find((fp) => reference(fp) === ref)!,
      after = children(generated, 'footprint').find((fp) => reference(fp) === ref);
    assert.ok(before, 'Original upstream enclosure evidence remains pinned.');
    assert.equal(children(before, 'pad').length, 0);
    assert.equal(after, undefined);
    assert.equal(
      project.pcb!.footprints.some((fp) => fp.reference === ref),
      false,
    );
  }
  const native = projectNativeFiles(project);
  assert.equal(
    native.files.some((file) =>
      /(?:Case_UChannel_revD|Cover_PMMA_revD)\.kicad_mod$/.test(file.name),
    ),
    false,
  );
  for (const name of ['Case_UChannel_revD', 'Cover_PMMA_revD'])
    assert.equal(
      existsSync(`examples/emc-flyback/footprints/emc-flyback.pretty/${name}.kicad_mod`),
      false,
    );
  assert.equal(modelCadFromProject(project)!.objects.length, 33);
  const before = parseSExpr(
    readFileSync('tests/fixtures/emc-track-drag-kicad10-source.kicad_pcb', 'utf8'),
  );
  const placements = new Map(Object.entries(layout.placements));
  for (const fp of children(before, 'footprint')) {
    const position = placements.get(reference(fp));
    if (position) child(fp, 'at')!.splice(1, 2, ...position.map(String));
    if (/^MH[1-5]$/.test(reference(fp)))
      fp.push([
        'model',
        quote('${KIPRJMOD}/models/M3_8mm_StandOff_Assembly.step'),
        ['offset', ['xyz', '0', '0', '0']],
        ['scale', ['xyz', '1', '1', '1']],
        ['rotate', ['xyz', '0', '0', '0']],
      ]);
  }
  const tracks = new Map<string, { points: number[][]; additionalIds?: string[] }>(
    Object.entries(layout.tracks),
  );
  for (const segment of children(before, 'segment')) {
    const id = val(child(segment, 'uuid'));
    if (layout.removedTracks.includes(id)) {
      before.splice(before.indexOf(segment), 1);
      continue;
    }
    const route = tracks.get(id);
    if (!route) continue;
    const { points, additionalIds = [] } = route;
    const expectedLegs = [id, ...additionalIds].map((legId, index) => {
      const leg = structuredClone(segment);
      child(leg, 'uuid')![1] = quote(legId);
      child(leg, 'start')!.splice(1, 2, ...points[index].map(String));
      child(leg, 'end')!.splice(1, 2, ...points[index + 1].map(String));
      return leg;
    });
    before.splice(before.indexOf(segment), 1, ...expectedLegs);
  }
  const withoutCasesOrFills = (board: ReturnType<typeof parseSExpr>) =>
    board
      .filter(
        (node) =>
          !Array.isArray(node) ||
          node[0] !== 'footprint' ||
          !['MECH1', 'MECH2'].includes(reference(node)),
      )
      .map((node) =>
        Array.isArray(node) && node[0] === 'zone'
          ? node.filter((item) => !Array.isArray(item) || item[0] !== 'filled_polygon')
          : node,
      );
  scopeNets('emc-flyback', before, {});
  flybackLegends(before);
  for (const fp of children(before, 'footprint')) fp[1] = quote(flybackPackageId(val(fp)));
  // The assembly, sourcing and schematic links are checked on their own.
  // Compare the remaining PCB records including copper, models and all pads.
  for (const image of [before, generated])
    for (const fp of children(image, 'footprint')) {
      for (const key of ['path', 'sheetfile', 'sheetname', 'property'])
        for (const item of children(fp, key)) {
          if (key === 'property' && ['Reference', 'Value'].includes(val(item))) continue;
          fp.splice(fp.indexOf(item), 1);
        }
      const attr = child(fp, 'attr');
      if (attr && ['C17', 'R12'].includes(reference(fp)) && !attr.includes('dnp')) attr.push('dnp');
    }
  const expected = withoutCasesOrFills(before);
  const actual = withoutCasesOrFills(generated);
  assert.equal(actual.length, expected.length);
  for (const [index, record] of expected.entries())
    assert.deepEqual(actual[index], record, `Unexpected change to native PCB record ${index}.`);
});

test('native schematic note outlines reject unsupported or malformed geometry', () => {
  const source = parseSExpr(readFileSync('examples/emc-flyback/emc-flyback.kicad_sch', 'utf8'));
  const line = children(source, 'polyline')[0];
  child(child(line, 'pts')!, 'xy')![1] = 'NaN';
  assert.throws(() => schematicPolylines(source), /Unsupported schematic polyline/);
});
