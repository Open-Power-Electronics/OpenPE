import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectCore } from '../core/project-core';
import { installOpenPEKernel } from '../lib/kernel/runtime';
import { parseKiCadPCB } from '../lib/kicad/pcb';
import { calculatePCBFillContours } from '../lib/pcb/fill/preparation';
import {
  filledCopperPolygons,
  polygonArea,
  subtractPolygons,
  type Polygon,
} from '../lib/pcb/polygons';
import { readExampleProject } from './read-example-project';

// KiCad runs separately on copies. Never write into either the example
// library or the directory holding independently generated references.
const reference = process.argv[2];
if (!reference || process.argv.length !== 3)
  throw new Error('Pass the directory of KiCad 10 reference copies.');

const area = (pieces: Polygon[]) => pieces.reduce((sum, p) => sum + polygonArea(p), 0);

async function compare(id: string) {
  const project = readExampleProject(id);
  const core = new ProjectCore(project, {
    calculateCopper: async (plan) => calculatePCBFillContours(plan),
  });
  const source = () =>
    core.getNativeFiles().files.find((f) => f.name.endsWith('.kicad_pcb'))!.source;
  const before = source();
  await core.execute(
    'layout.fill',
    { boardId: project.pcb!.id },
    { signal: new AbortController().signal },
  );
  const written = source();
  assert.ok(core.undo());
  assert.equal(source(), before);
  const parse = (s: string) => parseKiCadPCB(s, project.schematic, id).board;
  const native = parse(readFileSync(join(reference, id, id + '.kicad_pcb'), 'utf8'));
  const actual = parse(written);
  const expected = filledCopperPolygons(native);
  const calculated = filledCopperPolygons(actual);
  assert.ok(expected.size > 0);
  assert.equal(expected.size, calculated.size);
  const zones = [...expected].map(([key, polygons]) => {
    const zone = actual.zones.find((z) => z.id === key);
    const other = native.zones.find((z) => z.id === key);
    const pieces = calculated.get(key);
    assert.ok(zone && other && pieces, 'Missing zone ' + key);
    assert.equal(zone.layer, other.layer);
    const net = actual.nets.find((n) => n.id === zone.netId)?.name;
    assert.equal(net, native.nets.find((n) => n.id === other.netId)?.name);
    return {
      key,
      net,
      layer: zone.layer,
      native: area(polygons),
      openpe: area(pieces),
      missing: area(subtractPolygons(polygons, pieces)),
      added: area(subtractPolygons(pieces, polygons)),
    };
  });
  const sum = (field: 'native' | 'openpe' | 'missing' | 'added') =>
    zones.reduce((s, z) => s + z[field], 0);
  return {
    id,
    native: sum('native'),
    openpe: sum('openpe'),
    missing: sum('missing'),
    added: sum('added'),
    zones,
  };
}

async function main() {
  installOpenPEKernel(new WebAssembly.Module(readFileSync('public/openpe-kernel.wasm')));
  const reports = [];
  for (const id of ['bldc-inverter', 'llc-converter', 'battery-balancer'])
    reports.push(await compare(id));
  console.log(JSON.stringify(reports, null, 2));
}
void main();
