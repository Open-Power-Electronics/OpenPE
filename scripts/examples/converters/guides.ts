import type { Project } from '../../../lib/project/model';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeExampleFile } from '../shared/native-files';
import { publishPowerGuides } from '../power/project-guides';
export async function publish(
  m: { id: string; repo: string; revision: string; license: string; source: string },
  stem: string,
  title: string,
  pinned: Map<string, string>,
  extras: Map<string, string>,
  project: Project,
  inventory: string,
) {
  const src = m.repo + '/tree/' + m.revision;
  const notice = [
    title + ' | ' + m.license,
    src,
    'Design: ' + m.source,
    'Original license and attribution in LICENSE.txt.',
    'OpenPE changes include KiCad conversion, local libraries, test fixtures, model bindings, assembly fit bodies and editable enclosures. See docs/README.md for parts and simulation details.',
    'On 2026-12-28 OpenPE contributors revised the schematic layout, board finish and enclosure.',
    'On 2026-12-30 OpenPE contributors reshaped the enclosure around the fitted connectors and changed its colors.',
    ...(m.id === 'lt8710-sepic'
      ? ['On 2026-12-31 OpenPE contributors fitted a vented PMMA window over the power stage.']
      : []),
    ...(m.id === 'adp1074-forward'
      ? [
          'The ADP1074 board replaces 48 track arcs with tangent segments and regenerated copper fills.',
        ]
      : []),
    'Retain the KiCad contributor credits, library exception and any individual GPL model headers. https://www.kicad.org/libraries/license/',
    'Illustrative only. No safety, regulatory, electrical or manufacturing qualification.',
    '',
  ].join('\n');
  const items = new Map<string, string | Buffer>(extras);
  items.set('NOTICE.txt', notice);
  items.set('LICENSE.txt', pinned.get(m.license === '0BSD' ? 'LICENSE-0BSD.txt' : 'LICENSE')!);
  await publishPowerGuides(project, stem, inventory);
  for (const [name, file] of Object.entries({
    'KICAD-LIBRARIES.txt': 'public/licenses/kicad-libraries.txt',
    'KICAD-CREDITS.txt': 'resources/example-catalog/footprints/CREDITS.md',
    'GPL-3.0-only.txt': 'public/licenses/pfc-boost-stm32/GPL-3.0-only.txt',
  }))
    items.set(name, await readFile(file));
  for (const [file, content] of items) {
    for (const base of [
      'examples',
      ...(['LICENSE.txt', 'NOTICE.txt'].includes(file) ? ['public/licenses'] : []),
    ]) {
      const dest =
        base === 'examples'
          ? path.join(base, stem, file.endsWith('.txt') ? 'LICENSES' : '', file)
          : path.join(base, m.id, file);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeExampleFile(dest, content);
    }
  }
}
