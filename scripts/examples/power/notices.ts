import assert from 'node:assert/strict';
import { hardwareLicense } from './project-guides';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { manifests } from './models';
import { writeExampleFile } from '../shared/native-files';

const changes: Record<string, string[]> = {
  'llc-converter': [
    'On 2026-12-24 OpenPE contributors added the windowed tower sleeve, lower',
    'pan, top collar and graded cover vents to the editable enclosure.',
    'DCDC v9-4r0, tag v9-4r00. Original design by Rootthecause / Liv.',
    'The child sheets group input, resonant switching, synchronous rectification,',
    'control, bias and harness functions. U11 uses the fitted 14-pin package and',
    'C4 uses a 15 mm disc. OpenPE changed the nearby copper, placements and case',
    'opening positions. The three gate clamps use unidirectional T15 symbols.',
    'The harness sheet omits three third-party datasheet extracts. The channel',
    'guide and accessory groups are OpenPE additions. The custom package field',
    'OPENPE_ASSEMBLY marks the bare PCB sites with no installed component.',
    'The board retains four layers, the original rule file and all through vias.',
    'The two ground bridges are native net ties. The GND pours have distinct',
    'priorities. One-spoke pads use solid connections. The timing and bias routes',
    'and positions of Q4, R6, R44, R45, R47 and R48 were adjusted for clearance.',
    'A section of the internal 12 V trace is now 0.8 mm. C20-C24 use separate',
    '2.35 mm wide lands. Two vias moved slightly at the transformer and fan control.',
    'KiCad refilled the copper. Courtyards, legends, drawing dimensions and five',
    'mounting references changed. The original DRC exclusion list was cleared.',
    'T1 pin 1 and J5 pin 2 use solid copper connections. This connects all eight',
    'vias isolated by the former thermal reliefs. Via and drill locations at these',
    'lands are unchanged. The dangling-via check is enabled. Pour boundaries near',
    'R72, NT1 and F2 were set back to retain the larger saved zone clearances.',
    'The project library contains the front view of each fitted package variant.',
    'The transformer STEP is from the release. Standard KiCad models retain the',
    'source poses, including scaled envelopes. The LLC_*.step studies are original',
    'approximations of the fitted packages. Their editable geometry is in sources/.',
    'The transformer/ directory contains unmodified bobbin and isolator STEP and',
    'STL files from the same commit under CERN-OHL-W-2.0. OpenPE contributors',
    'added the T1 winding sheet and inspection record on 2026-12-23. Keep the',
    'source notice and license with these files. See docs/T1-WINDING.md for details.',
    'DNP sites, solder bridges, net ties, test pads and markings have no body.',
    'The rear J6 and J7 options share the J1 input. J4 is upstream of the J5 fuse.',
    'HIGH VOLTAGE. For unpowered inspection only. See docs/upstream/UPSTREAM-BUILD-NOTES.md,',
    'including the resonant capacitor failure report. No isolation, current rating,',
    'clearance, cooling, fit, power or safety claims have been verified by OpenPE.',
  ],
  'usb-c-buck-boost': [
    'On 2026-12-24 OpenPE contributors split the housing at a recessed waist,',
    'angled the vents, added a fluted dial and sleeve for SW3, and opened',
    'the rear wall around the projecting U4 antenna.',
    'The PD Brick circuit and routed four-layer board were designed with the HeyPCB method.',
    'The original USB receptacle and encoder VRML envelopes are supplied alongside editable',
    'prism geometry and STEP conversions. Project packages retain the actual USB, terminal',
    'and ESP32 geometry, including the antenna keepout. The case provides access to USB-C,',
    'the output screws, OLED, boot and reset switches and encoder. No firmware is supplied.',
    'Upstream reports no fabrication, assembly or power-on tests.',
  ],
  'bldc-inverter': [
    'On 2026-12-24 OpenPE contributors added a clipped housing, two fin rails',
    'and paired angled slots in the cover. Thermal performance is unverified.',
    'The Spinner circuit and routed four-layer board were designed with the HeyPCB method.',
    'The original terminal VRML envelopes are supplied alongside editable prism geometry',
    'and STEP conversions. The switch and terminal footprints preserve the board variants.',
    'Case openings provide access to the supply, motor, SWD, CAN and termination switch.',
    'Upstream reports no fabrication, assembly or power-on tests. No firmware is supplied.',
  ],
  'battery-balancer': [
    'On 2026-12-24 OpenPE contributors added a low carrier with strap slots,',
    'two open bridges, harness cutouts and a hexagonal cover vent pattern.',
    'The main sheet contains the mounting holes. Five hardware sheets and the cell',
    'testbench share its hierarchy. Eight copper layers and original custom rules remain.',
    'OpenPE_Balancer uses the fitted low-silkscreen variants for the converter and inductor',
    'symbol defaults. Cover openings expose the cell, temperature and communication headers.',
    'The cell-harness drawing fans out to a 5.08 mm fuse pitch. The temperature-input',
    'drawing spreads the divider and filter banks. Pin connectivity is unchanged.',
    'OpenPE changed the 44 signal contact holes on J201, J401, J501 and J502 to',
    '0.70 mm in the project libraries and layout. The 2 mm pitch and pad centres remain.',
    'The plated H1-H4 mounts each use one isolated node for all nine pads numbered 1.',
    'Eight satellite pads per mount have 1.02 mm lands around 0.5 mm drills. Copper was',
    'refilled in KiCad. The fitted cell connector is J401. J402 and J403 are off-board',
    'alternatives, not additional pack connections. See the original assembly conditions.',
    'This monitoring unit requires external supervision and is not a standalone protector.',
    'See UPSTREAM-NOTICE.md and LIBRARY-NOTICE.md for the original component library.',
  ],
};

export async function publishNotices(
  manifest: (typeof manifests)[number],
  title: string,
  pinned: Map<string, Buffer>,
  assets: Map<string, Buffer>,
) {
  const { id, repository, commit, license, author, spdx, kicad } = manifest;
  const sourceNotice = [
    title + ' | Hardware source and modification notice',
    '',
    'Original work by ' + author,
    repository + '/tree/' + commit,
    'Original design path  ' + manifest.source + '.kicad_pro',
    'SPDX-License-Identifier: ' + spdx,
    '',
    'OpenPE contributors modified the design on 2026-12-22. Changes include native',
    'project and sheet links, schematic annotations, local libraries and model paths,',
    'component groups and an editable enclosure with printed terminal labels.',
    'On 2026-12-23 OpenPE contributors grouped the circuits by function and',
    'added a transient testbench, matched ordering information and native',
    'SPICE bindings. See docs/README.md for the operating assumptions.',
    'The OpenPE-authored standalone SPICE library uses Apache-2.0. See',
    'LICENSE-OpenPE.txt and retain the separate JLCEDA-NOTICE.txt attribution.',
    'On 2026-12-24 OpenPE contributors removed all print from the transparent cover.',
    ...changes[id],
    'On 2026-12-28 OpenPE contributors organized the schematic sheets, aligned the copper routes to 45-degree increments, refilled zones and revised the enclosure and mask finish.',
    'On 2026-12-30 OpenPE contributors reshaped the enclosure around the fitted connectors and changed its colors.',
    ...(id === 'usb-c-buck-boost'
      ? ['On 2026-12-31 OpenPE contributors fitted a vented PMMA window over the power bridge.']
      : []),
    '',
    'The modified hardware and enclosure are distributed under ' + spdx + '.',
    'See ' + hardwareLicense(id) + '. The project includes the editable KiCad design and the',
    'OpenPE Assembly document (.FCStd). Preserve the author and license notices,',
    'identify further changes and provide corresponding source as required.',
    ...(spdx === 'CERN-OHL-S-2.0' || spdx === 'CERN-OHL-W-2.0'
      ? [
          'The original link identifies only the upstream design. Supply the complete',
          'modified source, including the enclosure and fit model sources, or a compliant',
          'Source Location for your version when conveying a Product. Available Components',
          'remain subject to their own terms.',
        ]
      : []),
    '',
    'Standard symbols, footprints and package models by the KiCad library contributors.',
    'CC BY-SA 4.0 with the KiCad design exception. See KICAD-LIBRARIES.txt and',
    'KICAD-CREDITS.txt. Preserve all original STEP headers and exceptions.',
    'https://www.kicad.org/libraries/license/',
    'https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/' + kicad,
  ];
  const gpl: Record<string, string> = {
    'usb-c-buck-boost': 'D_SMB and TDSON-8-1',
    'bldc-inverter': 'D_SMA and TDSON-8-1',
    'llc-converter': 'CP_Radial_D12.5mm_P5.00mm, CP_Radial_D8.0mm_P3.50mm and D_SMA',
  };
  if (gpl[id]) {
    sourceNotice.push(
      'The STEP headers for ' + gpl[id] + ' specify',
      'GPL-3.0-or-later with the included exception. See GPL-3.0-only.txt for the v3 terms.',
    );
    assets.set(
      'GPL-3.0-only.txt',
      await readFile('public/licenses/pfc-boost-stm32/GPL-3.0-only.txt'),
    );
  }
  sourceNotice.push(
    '',
    'Supplied without warranty for design study. The enclosure is illustrative.',
    'No electrical, insulation, thermal, mechanical or production qualification is implied.',
    '',
  );
  assets.set('NOTICE.txt', Buffer.from(sourceNotice.join('\n')));
  assets.set('LICENSE.txt', pinned.get(license)!);
  assets.set('KICAD-LIBRARIES.txt', await readFile('public/licenses/kicad-libraries.txt'));
  assets.set(
    'KICAD-CREDITS.txt',
    await readFile('resources/example-catalog/footprints/CREDITS.md'),
  );
  if (id === 'llc-converter') {
    assets.set('docs/upstream/UPSTREAM-BUILD-NOTES.md', pinned.get('v9-4_build_notes.md')!);
    assets.set('docs/upstream/UPSTREAM-README.md', pinned.get('README.md')!);
    assets.set(
      'docs/upstream/UPSTREAM-TRANSFORMER.md',
      pinned.get('transformer/transformer_README.md')!,
    );
    assets.set('docs/upstream/UPSTREAM-BOM.csv', pinned.get('kicad/production/PCBA/full_bom.csv')!);
    for (const piece of ['prim', 'sek', 'transformer_isolator'])
      for (const type of ['step', 'stl']) {
        const file = 'transformer/ETD39_' + piece + '.' + type;
        assets.set(file, pinned.get(file)!);
      }
    for (const file of ['T1-WINDING.md', 'T1-INSPECTION.csv'])
      assets.set('docs/' + file, await readFile('resources/example-catalog/' + file));
  }
  if (id === 'battery-balancer') {
    assets.set('UPSTREAM-NOTICE.md', pinned.get('NOTICE.md')!);
    assets.set('LIBRARY-NOTICE.md', pinned.get('design/kicad-libraries/README.md')!);
    for (const [name, bytes] of pinned) if (name.startsWith('LICENSES/')) assets.set(name, bytes);
  }
  for (const [file, bytes] of assets) {
    // The upstream balancer already includes its hardware license under its SPDX name.
    if (id === 'battery-balancer' && file === 'LICENSE.txt') {
      assert.deepEqual(bytes, assets.get('LICENSES/' + hardwareLicense(id)));
    } else {
      const target = path.join('examples', id, file.includes('/') ? file : 'LICENSES/' + file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeExampleFile(target, bytes);
    }
    if (['LICENSE.txt', 'NOTICE.txt', 'UPSTREAM-NOTICE.md', 'LIBRARY-NOTICE.md'].includes(file)) {
      const licenseFile = path.join('public/licenses', id, file);
      await mkdir(path.dirname(licenseFile), { recursive: true });
      await writeExampleFile(licenseFile, bytes);
    }
  }
}
