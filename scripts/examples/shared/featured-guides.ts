import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import manufacturer from '../../../resources/example-catalog/footprints/emc-flyback/manifest.json';
import { modelCadBoardBounds, modelCadFromProject } from '../../../lib/assembly/cad/geometry';
import { children, parseSExpr, val } from '../../../lib/kicad/sexpr';
import type { Project } from '../../../lib/project/model';
import powerModels from '../../../resources/power-models-lock.json';
import portable from '../../../server/portable-example-assets.mjs';
import { ref, uuid } from './kicad';

const assets = portable.models as Record<string, { file: string; sha256: string }>;
const mm = (value: number) => Number(value.toFixed(3));

function stepSource(file: string) {
  if (file.includes('.3dshapes/')) return 'KiCad · ' + file.slice('footprints/models/'.length);
  if (file.startsWith('sources/')) return 'Upstream · ' + file.slice('sources/'.length);
  if (file === 'footprints/models/DKX_F103_2x20_Inverted.step') return 'sources/pfc-module-step.ts';
  assert.match(file, /^footprints\/models\/[^/]+\.step$/);
  return file.replace('footprints/models/', 'sources/').replace(/\.step$/, '.geo');
}

function mountingGuide(project: Project, stem: string, refs: Map<string, string>) {
  const pcb = project.pcb!;
  const { minX, minY, maxX, maxY } = modelCadBoardBounds(pcb);
  const bodies = modelCadFromProject(project)!.objects;
  const [tray, cover] = bodies;
  assert.match(tray.name, /tray$/);
  assert.match(cover.name, /cover$/);
  const mounts = new Map<string, string[]>();
  for (const body of bodies) {
    if (!body.footprintId) continue;
    const id = body.footprintId;
    const label = refs.get(id);
    assert.ok(label && body.name.startsWith(label + ' '), body.name);
    const parts = mounts.get(id) ?? [];
    parts.push(body.name.slice(label.length + 1));
    mounts.set(id, parts);
  }
  const sites = mounts.size
    ? Array.from(mounts, ([id, parts]) => {
        const fp = pcb.footprints.find((part) => part.id === id)!;
        return { name: refs.get(id)!, x: fp.x, y: fp.y, detail: parts.join(', ') };
      })
    : bodies
        .filter((body) => body.name.endsWith('saddle'))
        .map(({ name, position, size }) => ({
          name,
          x: position.x,
          y: position.y,
          detail: mm(size.x) + ' × ' + mm(size.y) + ' × ' + mm(size.z),
        }));
  assert.ok(sites.length, stem);
  const size = ({ size: { x, y, z } }: typeof tray) => [x, y, z].map(mm).join(' × ');
  return [
    `Open [${stem}.kicad_pro](../${stem}.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [${stem}.FCStd](../${stem}.FCStd).`,
    `The PCB outline spans ${mm(maxX - minX)} × ${mm(maxY - minY)} mm. Board thickness is ${mm(pcb.thickness)} mm.`,
    '',
    `The ${tray.name.toLowerCase()} spans ${size(tray)} mm and the ${cover.name.toLowerCase()} spans ${size(cover)} mm (X × Y × Z).`,
    '',
    mounts.size
      ? 'Each row locates a mounting hole and lists the Assembly solids linked to that footprint.'
      : 'The board rests on edge saddles. Each row locates a saddle centre, which can lie outside the PCB outline. These positions are not drill targets.',
    'Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.',
    '',
    '| Support | X | Y | ' + (mounts.size ? 'Linked solids' : 'Saddle X × Y × Z (mm)') + ' |',
    '| --- | ---: | ---: | --- |',
    ...sites.map(
      ({ name, x, y, detail }) => `| ${name} | ${mm(x - minX)} | ${mm(y - minY)} | ${detail} |`,
    ),
    '',
    'Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.',
    '',
  ].join('\n');
}

// Use the native design and reviewed model catalog only. Local models/ may
// also contain unrelated files or results from earlier work.
export async function featuredModelNotes(project: Project, stem: string) {
  if (stem === 'emc-flyback') return flybackNotes();
  const files = project.nativeFiles!.files;
  const board = parseSExpr(files.find((f) => f.name === stem + '.kicad_pcb')!.source);
  const refs = new Map(children(board, 'footprint').map((fp) => [uuid(fp), ref(fp)]));
  const usage = new Map<string, Set<string>>();
  function include(link: string, reference?: string) {
    const match = /^\$\{KIPRJMOD\}\/models\/([^/]+\.step)$/.exec(link);
    assert.ok(match && Object.hasOwn(assets, match[1]), link);
    const name = match[1];
    const parts = usage.get(name) ?? new Set<string>();
    if (reference) parts.add(reference);
    usage.set(name, parts);
  }
  for (const fp of project.pcb!.footprints) {
    assert.ok(refs.has(fp.id), fp.libraryId);
    for (const model of fp.models ?? []) include(model.path, refs.get(fp.id));
  }
  // The balancer retains an off-board connector only in its package library.
  for (const file of files.filter((f) => f.name.endsWith('.kicad_mod')))
    for (const model of children(parseSExpr(file.source), 'model')) include(val(model));
  const steps = [...usage.keys()].sort().map((name) => {
    const asset = assets[name];
    const references = [...usage.get(name)!].sort((a, b) =>
      a.localeCompare(b, 'en', { numeric: true }),
    );
    return {
      file: 'models/' + name,
      sha256: asset.sha256,
      source: stepSource(asset.file),
      references,
    };
  });
  const spice = powerModels.projects[stem as keyof typeof powerModels.projects];
  assert.ok(spice && steps.length, stem);
  const manifest = {
    version: 1,
    models: Object.fromEntries(
      steps.map((model) => [stem + '/' + model.file.slice('models/'.length), model]),
    ),
    spice,
  };
  const sources = [
    'Keep `models/` beside `' +
      stem +
      '.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.',
    'The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.',
    '',
    '### Electrical model',
    '',
    'See [Transient simulation](#transient-simulation) for the scope of `' +
      spice.file +
      '` and [SOURCING.csv](SOURCING.csv) for the fitted parts.',
    '',
    '### Package geometry',
    '',
    'KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).',
    ...(steps.some((m) => m.source.startsWith('sources/'))
      ? [
          'Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.',
        ]
      : []),
    'See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.',
    '',
    '| STEP file in `models/` | PCB references | Source |',
    '| --- | --- | --- |',
    ...steps.map(
      ({ file, references, source }) =>
        `| \`${file.slice('models/'.length)}\` | ${references.join(', ') || 'Library only'} | \`${source}\` |`,
    ),
    '',
  ].join('\n');
  return { sources, mounting: mountingGuide(project, stem, refs), manifest: () => manifest };
}

const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

// Keep the manufacturer's reviewed inputs immutable. The installed inventory
// records the combined guide and the original terms at their published paths.
async function flybackNotes() {
  const notes = new Map<string, string>();
  for (const { file, sha256: expected } of manufacturer.licenses) {
    const bytes = await readFile('resources/example-catalog/footprints/emc-flyback/' + file);
    assert.equal(sha256(bytes), expected, file);
    notes.set(file, bytes.toString('utf8'));
  }
  const body = (file: string) => notes.get(file)!.replace(/^# .*\n\n/, '');
  const license = 'WURTH-KICAD-LICENSE.txt';
  const file = 'LICENSES/' + license;
  return {
    sources: body('MODEL-SOURCES.md').replace('](' + license + ')', '](../' + file + ')'),
    mounting: body('MOUNTING-HARDWARE.md'),
    manifest: (guide: string) => ({
      ...manufacturer,
      models: Object.fromEntries(
        Object.entries(manufacturer.models).map(([id, model]) => [id, { ...model, license: file }]),
      ),
      licenses: [
        { file: 'docs/README.md', sha256: sha256(guide) },
        { file, sha256: sha256(notes.get(license)!) },
      ],
    }),
  };
}
