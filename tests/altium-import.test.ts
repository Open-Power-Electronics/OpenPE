import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, rm, readdir, link } from 'node:fs/promises';
import {
  parseProject,
  serializeProject,
  projectFromNativeFiles,
  projectNativeFiles,
} from '../lib/project';
import { pinPositions } from '../lib/circuit';
import { projectSchematicPages } from '../lib/kicad-project';

const require = createRequire(import.meta.url);
const { prepareAltium, publishAltium } = require('../electron/altium/import.cjs');
const { readNativeProject } = require('../electron/native-project.cjs');
const cfb = require('cfb');
const sch = [
  '|HEADER=Protel for Windows - Schematic Capture Ascii File Version 5.0',
  '|RECORD=31|CUSTOMX=1169|CUSTOMY=827',
  '|RECORD=1|LIBREFERENCE=AD_R|LOCATION.X=100|LOCATION.Y=100|CURRENTPARTID=1',
  '|RECORD=34|OWNERINDEX=1|TEXT=R1|LOCATION.X=102|LOCATION.Y=108',
  '|RECORD=41|OWNERINDEX=1|NAME=Comment|TEXT=1k|LOCATION.X=102|LOCATION.Y=90',
  '|RECORD=2|OWNERINDEX=1|OWNERPARTID=1|DESIGNATOR=1|NAME=A|LOCATION.X=90|LOCATION.Y=100|PINLENGTH=10|PINCONGLOMERATE=34|ELECTRICAL=4',
  '|RECORD=13|OWNERINDEX=1|OWNERPARTID=1|LOCATION.X=90|LOCATION.Y=100|CORNER.X=110|CORNER.Y=100',
  '|RECORD=27|LOCATIONCOUNT=3|X1=80|Y1=100|X2=60|Y2=100|X3=60|Y3=90',
  '|RECORD=17|TEXT=GND|LOCATION.X=60|LOCATION.Y=90',
  '|RECORD=4|TEXT=abc|%UTF8%TEXT=驱动部分|LOCATION.X=100|LOCATION.Y=135',
].join('\r\n');
const pcb = [
  '|RECORD=Board|VX0=0mil|VY0=0mil|VX1=2000mil|VY1=0mil|VX2=2000mil|VY2=2000mil|VX3=0mil|VY3=2000mil|LAYER1NEXT=39|LAYER39NEXT=2|LAYER2NEXT=32',
  '|RECORD=Net|ID=0|NAME=GND',
  '|RECORD=Component|ID=0|LAYER=TOP|X=1000mil|Y=1000mil|ROTATION=90|PATTERN=0603|SOURCEDESIGNATOR=R1',
  '|RECORD=Pad|COMPONENT=0|NET=0|LAYER=TOP|NAME=1|X=1000mil|Y=1050mil|XSIZE=28mil|YSIZE=32mil|SHAPE=RECTANGLE|ROTATION=90',
  '|RECORD=Via|NET=0|X=850mil|Y=1050mil|STARTLAYER=TOP|ENDLAYER=BOTTOM|DIAMETER=26mil|HOLESIZE=12mil',
  '|RECORD=Track|LAYER=MID1|NET=0|X1=1000mil|Y1=1050mil|X2=850mil|Y2=1050mil|WIDTH=10mil',
  '|RECORD=Polygon|NET=0|LAYER=PLANE1|VX0=25mil|VY0=25mil|VX1=500mil|VY1=500mil|VX2=25mil|VY2=500mil',
].join('\r\n');
async function fixture(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-ad-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const project = path.join(dir, '电源.PrjPcb'),
    board = path.join(dir, 'Main.PcbDoc'),
    sheet = path.join(dir, '图.schdoc');
  await writeFile(
    project,
    '[Document1]\r\nDocumentPath=图.schdoc\r\n[Document2]\r\nDocumentPath=Main.PcbDoc\r\n[Document3]\r\nDocumentPath=Ignored.SchLib',
  );
  await writeFile(board, pcb);
  await writeFile(sheet, sch);
  return { dir, project, board, sheet };
}
test('Altium project matches native pins, layer order and paths through Save and repeated imports', async (t) => {
  const { dir, project, board, sheet } = await fixture(t);
  const { bundle, stats } = await prepareAltium([project]);
  const model = projectFromNativeFiles(bundle);
  const component = model.schematic.parts[0];
  assert.equal(component.ref, 'R1');
  assert.equal(component.value, '1k');
  assert.equal(model.schematic.wires.length, 2);
  assert.deepEqual(
    pinPositions(component, model.schematic.libraries[component.libId])[0],
    model.schematic.wires[0].a,
  );
  assert.equal(model.schematic.wires[0].a.x, 20.32);
  assert.equal(stats.linked, 1);
  assert.deepEqual(model.pcb!.layers, ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
  assert.equal(model.pcb!.tracks[0].layer, 'In2.Cu');
  assert.equal(model.pcb!.zones![0].layer, 'In1.Cu');
  assert.equal(model.pcb!.footprints[0].symbolId, component.id);
  assert.equal(model.pcb!.footprints[0].pads[0].x, 1.27);
  assert.equal(model.pcb!.vias.length, 1);
  const native = projectNativeFiles(parseProject(serializeProject(model)), bundle.entry);
  const first = await publishAltium(dir, native, () => {});
  assert.equal(projectFromNativeFiles(await readNativeProject(first)).pcb!.tracks.length, 1);
  const before = await readFile(first);
  const second = await publishAltium(dir, bundle, () => {});
  assert.notEqual(first, second);
  assert.deepEqual(await readFile(first), before);
  assert.equal(await readFile(board, 'utf8'), pcb);
  assert.equal(await readFile(sheet, 'utf8'), sch);
});
test('standalone AD files, multiple sheets and selected pairs remain editable', async (t) => {
  const { dir, board, sheet } = await fixture(t);
  const another = path.join(dir, 'Second.SchDoc');
  await writeFile(another, sch.replace('TEXT=R1', 'TEXT=R2'));
  for (const list of [[board], [sheet], [sheet, board], [board, another, sheet]]) {
    const imported = await prepareAltium(list);
    const project = parseProject(serializeProject(projectFromNativeFiles(imported.bundle)));
    assert.equal(Boolean(project.pcb), list.includes(board));
    if (list.includes(sheet)) assert.match(JSON.stringify(imported.bundle), /驱动部分/);
    if (list.length === 3) assert.equal(projectSchematicPages(project).length, 3);
  }
});
function block(data: Buffer) {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  return Buffer.concat([header, data]);
}
function container(entries: Record<string, Buffer>) {
  const data = cfb.utils.cfb_new();
  for (const [key, bytes] of Object.entries(entries)) cfb.utils.cfb_add(data, key, bytes);
  return cfb.write(data, { type: 'buffer' });
}
test('binary AD CFB streams use indexed records, fixed units and bounded block sizes', async (t) => {
  const { sheet, board } = await fixture(t);
  const stream = (rows: string[]) =>
    Buffer.concat(rows.map((row) => block(Buffer.from(row + '\0'))));
  await writeFile(sheet, container({ FileHeader: stream(sch.split('\r\n')) }));
  const track = Buffer.alloc(49);
  track[0] = 1;
  track[1] = 4;
  track.writeUInt16LE(65535, 5);
  track.writeUInt16LE(65535, 7);
  track.writeInt32LE(10000000, 13);
  track.writeInt32LE(11000000, 21);
  track.writeInt32LE(100000, 29);
  const entries = {
    'Board6/Data': stream([pcb.split('\r\n')[0]]),
    'Nets6/Data': stream(['|NAME=GND']),
    'Tracks6/Data': Buffer.concat([Buffer.from([4]), block(track)]),
  };
  await writeFile(board, container(entries));
  const project = projectFromNativeFiles((await prepareAltium([sheet, board])).bundle);
  assert.equal(project.schematic.parts[0].ref, 'R1');
  assert.equal(project.pcb!.tracks[0].width, 0.254);
  await writeFile(
    board,
    container({ ...entries, 'Tracks6/Data': Buffer.from([4, 255, 255, 255, 0]) }),
  );
  await assert.rejects(prepareAltium([board]), /truncated/);
});
test('AD picker rejects escaping, linked, mixed or ambiguous inputs and rolls back revoked publication', async (t) => {
  const { dir, sheet, board, project } = await fixture(t);
  for (const unsafe of [
    '..\\outside.PcbDoc',
    'C:\\input.SchDoc',
    '\\\\server\\share\\test.SchDoc',
    '/absolute.PcbDoc',
  ]) {
    await writeFile(project, '[Document1]\nDocumentPath=' + unsafe);
    await assert.rejects(prepareAltium([project]), /inside/);
  }
  await assert.rejects(prepareAltium([sheet, project]), /mix/);
  const other = path.join(dir, 'duplicate.PcbDoc');
  await writeFile(other, pcb);
  await assert.rejects(prepareAltium([board, other]), /one PcbDoc/);
  const { bundle } = await prepareAltium([sheet, board]);
  let calls = 0;
  const before = await readdir(dir);
  await assert.rejects(
    publishAltium(dir, bundle, () => {
      if (++calls === 3) throw new Error('revoked');
    }),
    /revoked/,
  );
  assert.deepEqual(await readdir(dir), before);
  await link(board, path.join(dir, 'linked.PcbDoc'));
  await assert.rejects(prepareAltium([board]), /linked/);
});
test('imports isolated No ERC, manual apertures, plane rules and source evidence without overwriting a project', async (t) => {
  const { dir, project, sheet, board } = await fixture(t);
  const sheetBytes =
    sch.replace(
      '|RECORD=27',
      '|RECORD=2|OWNERINDEX=1|OWNERPARTID=1|DESIGNATOR=2|LOCATION.X=110|LOCATION.Y=100|PINLENGTH=10|PINCONGLOMERATE=32\r\n|RECORD=27',
    ) + '\r\n|RECORD=22|LOCATION.X=120|LOCATION.Y=100|ISACTIVE=T|SUPPRESSALL=T';
  const boardBytes =
    pcb.replace(
      'SHAPE=RECTANGLE',
      'SHAPE=RECTANGLE|SOLDERMASKEXPANSIONMODE=Manual|SOLDERMASKEXPANSION_MANUAL=2mil|PASTEMASKEXPANSIONMODE=Manual|PASTEMASKEXPANSION_MANUAL=-100mil',
    ) +
    '\r\n|RECORD=DXPRule|RULEKIND=Clearance|ENABLED=TRUE|GAP=8mil\r\n|RECORD=DXPRule|RULEKIND=PlaneClearance|CLEARANCE=15mil\r\n|RECORD=DXPRule|RULEKIND=FanoutControl|SCOPE1EXPRESSION=IsBGA';
  await writeFile(sheet, sheetBytes);
  await writeFile(board, boardBytes);
  const output = await prepareAltium([project]);
  const path1 = await publishAltium(dir, output.bundle, () => {}, output);
  const folder = path.dirname(path1);
  const native = projectFromNativeFiles(await readNativeProject(path1));
  assert.equal(native.schematic.noConnects?.length, 1);
  const pad = native.pcb!.footprints[0].pads[0];
  assert.equal(pad.solderMaskMargin, 0.0508);
  assert.equal(native.pcb!.zones[0].clearance, 0.381);
  assert.equal(
    JSON.parse(await readFile(path1, 'utf8')).board.design_settings.rules.min_clearance,
    0.2032,
  );
  const report = JSON.parse(
    await readFile(path.join(folder, 'Altium', 'import-report.json'), 'utf8'),
  );
  assert.equal(report.rules.length, 3);
  assert.deepEqual(report.rules[2].mapped, [{ field: 'RULEKIND', to: 'Fanout tool' }]);
  assert.equal(report.noERC[0].mode, 'no_connect');
  assert.equal(await readFile(path.join(folder, 'Altium', 'Main.PcbDoc'), 'utf8'), boardBytes);
  assert.equal(await readFile(path.join(folder, 'Altium', '图.schdoc'), 'utf8'), sheetBytes);
  assert.deepEqual(
    await readFile(path.join(folder, 'Altium', path.basename(project))),
    await readFile(project),
  );
  const before = await readdir(dir);
  let calls = 0;
  await assert.rejects(
    publishAltium(
      dir,
      output.bundle,
      () => {
        if (++calls === 7) throw new Error('cancelled');
      },
      output,
    ),
    /cancelled/,
  );
  assert.deepEqual(await readdir(dir), before);
});
test('binary embedded package models and mechanical artwork are validated and portable', async (t) => {
  const { dir, board } = await fixture(t);
  const { deflateSync } = require('node:zlib');
  const { createHash } = require('node:crypto');
  const { extrusion } = require('../electron/altium/extrusion.cjs');
  const step = extrusion(
    [
      [0, 0],
      [1, 0],
      [1, 2],
      [0, 2],
    ],
    0,
    2,
  );
  const hash = createHash('sha256').update(step).digest('hex');
  const prop = (s: string) => block(Buffer.from(s + '\0'));
  function primitive(kind: number, s: string) {
    const head = Buffer.alloc(18);
    head[0] = 66;
    head[1] = 4;
    head.writeUInt16LE(65535, 3);
    head.writeUInt16LE(65535, 5);
    const points = Buffer.alloc(4 + 64);
    points.writeUInt32LE(4);
    [0, 0, 10000, 0, 10000, 10000, 0, 10000].forEach((n, i) => points.writeDoubleLE(n, 4 + i * 8));
    return Buffer.concat([Buffer.from([kind]), block(Buffer.concat([head, prop(s), points]))]);
  }
  const entries = {
    'Board6/Data': prop(pcb.split('\r\n')[0]),
    'Components6/Data': prop('|SOURCEDESIGNATOR=C3|PATTERN=Test|X=1mil|Y=2mil|LAYER=TOP'),
    'Regions6/Data': primitive(11, 'KIND=1'),
    'Models/Data': prop('EMBED=TRUE|ID=solid|NAME=..\\ignored.step'),
    'Models/0': deflateSync(step),
    'ComponentBodies6/Data': primitive(
      12,
      'MODELID=solid|MODEL.MODELTYPE=1|MODEL.2D.X=1mil|MODEL.2D.Y=2mil|MODEL.3D.DZ=5mil',
    ),
  };
  await writeFile(board, container(entries));
  const out = await prepareAltium([board]);
  const location = await publishAltium(dir, out.bundle, () => {}, out);
  const read = projectFromNativeFiles(await readNativeProject(location));
  const model = read.pcb!.footprints[0].models![0];
  assert.equal(model.path, '${KIPRJMOD}/models/' + hash + '.step');
  assert.equal(model.offset.z, 0.127);
  assert.deepEqual(
    await readFile(path.join(path.dirname(location), 'models', hash + '.step')),
    step,
  );
  assert.equal(out.stats.mechanicalCutouts, 1);
  assert.match(
    await readFile(path.join(path.dirname(location), 'Main.kicad_pcb'), 'utf8'),
    /fp_poly[\s\S]+?\(fill no\).+?\(layer "User\.10"\)/,
  );
  const before = await readdir(dir);
  out.models.get(hash)[0] ^= 1;
  await assert.rejects(
    publishAltium(dir, out.bundle, () => {}, out),
    /attachment/,
  );
  assert.deepEqual(await readdir(dir), before);
});
test('ASCII cached copper preserves the source hole and never treats it as a board cut', async (t) => {
  const { board } = await fixture(t);
  const data =
    pcb +
    '\r\n|RECORD=Region|LAYER=PLANE1|POLYGON=0|MAINCONTOURVERTEXCOUNT=3|MVX0=300000|MVY0=300000|MVX1=4900000|MVY1=4900000|MVX2=300000|MVY2=4900000|HOLECOUNT=1|HOLE0VERTEXCOUNT=3|H0VX0=350000|H0VY0=2000000|H0VX1=600000|H0VY1=3000000|H0VX2=350000|H0VY2=3000000';
  await writeFile(board, data);
  const result = await prepareAltium([board]);
  const model = projectFromNativeFiles(result.bundle);
  assert.equal(result.stats.savedFills, 1);
  assert.equal(model.pcb!.zones[0].filledPolygons!.length, 1);
  assert.ok(model.pcb!.zones[0].filledPolygons![0].points.length > 6);
});
