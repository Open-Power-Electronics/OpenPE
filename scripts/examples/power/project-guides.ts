// SPDX-License-Identifier: Apache-2.0
// Developer-only companion files. The application opens original native data.
import assert from 'node:assert/strict';
import path from 'node:path';
import type { Project } from '../../../lib/project/model';
import { featuredModelNotes } from '../shared/featured-guides';
import { mkdir, readFile } from 'node:fs/promises';
import { writeExampleFile } from '../shared/native-files';
import manifest from '../../../resources/example-catalog/home-manifest.json';
import catalog from '../../../resources/example-catalog/power-sourcing.json';
import powerModels from '../../../resources/power-models-lock.json';

type Guide = {
  timing: string;
  experiment: string[];
  selection: string[];
};
const studies = {
  'synchronous-buck':
    'The 24 V bench uses a 15 Ω load and a 0.2 A step from 2 to 2.5 ms. Read the output across J2 pins 2 and 1. The source 33UH1 becomes L1 (33 µH). Q3 pad 5 denotes the shared 5–8 drain. C5 is increased from 470 nF to 680 nF to slow startup. The 200 kHz controller approximates the soft start, UVLO, gate drives and FB loop. The original 0.75 A fuse selection is inconsistent with a 120 W load. The fuse model is a resistance. Do not infer a 10 A rating from this study.',
  'active-clamp-forward':
    'The 48 V fixture drives the parallel primary. The secondary uses a 2.5 Ω load and a 0.5 A step from 2 to 2.5 ms. The assumed effective transformer ratio is 5:1, with 94.5 µH magnetizing inductance and a separate bias winding. Observe the active clamp, forward transfer and L2 current. The secondary is measured relative to GNDA. A 250 kHz PWM approximation replaces the internal isolators, timing and protection.',
  'synchronous-sepic':
    'The 9 V bench drives two coupled 6.8 µH windings (k = 0.98). R3 and R4 are 10 mΩ Kelvin shunts. RV2 contributes 108.9 kΩ in series with R5. The SS voltage ramps both the duty feed-forward and the error amplifier reference over 0–3 V. The 300 kHz clock and pot settings are fixed assumptions. The 12 Ω output sees a 0.25 A step from 4 to 4.5 ms. R1 is unpopulated. Values follow the schematic when the old board fields differ.',
};
const upstream =
  'Upstream BOM identifies a part from the original drawing. OpenPE revision identifies added parts and revised values. No order codes have been assigned for this design. Custom package envelopes use pad positions and approximate dimensions. The editable sources are in `sources/`.';
const guides: Record<keyof typeof catalog.projects, Guide> = {
  'synchronous-buck': {
    timing: '3.5 ms, 50 ns maximum step',
    experiment: [
      studies['synchronous-buck'],
      'Plot V(Output), I(I1) and V(SW). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.',
    ],
    selection: [upstream],
  },
  'active-clamp-forward': {
    timing: '3.5 ms, 50 ns maximum step',
    experiment: [
      studies['active-clamp-forward'],
      'Plot V(Output), I(I1) and V(NGATE). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.',
    ],
    selection: [upstream],
  },
  'synchronous-sepic': {
    timing: '6 ms, 50 ns maximum step',
    experiment: [
      studies['synchronous-sepic'],
      'Plot V(Output), I(I1) and V(BG). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.',
    ],
    selection: [upstream],
  },
  'emc-flyback': {
    timing: '10 ms · 5 ns maximum step',
    experiment: [
      'V1 supplies 24 V through R21 (10 mΩ) at J1/J2. R22 draws current through 100 Ω. I1 removes 0.5 A at 2 ms and restores it just after 4 ms. V2 defines the chassis potential. PGND and SGND have distinct roles.',
      'Plot V(VOUT), I(T1), I(D3) and I(D7). The output is measured across the isolated secondary. Compare the rectifier currents before and after the load returns. The mean output during the last 2 ms should be between 11.8 V and 12.7 V.',
      'The UC3845B, TL431B and LTV817 loop uses the upstream behavioural library. The fitted TL431A and the reference model have different grades. The bias regulator, LED indicators, jumper impedances and magnetics use nominal equivalents. R12 and C17 are unpopulated. This transient starts in operation and does not establish startup or EMC compliance.',
    ],
    selection: [
      'Q1 uses IRF520NPBF in the bottom-mounted TO-220 site. The original drawing uses an IRF540N symbol with the same G/D/S order. U3 is TL431AIDBZR in SOT-23. Keep the case contact at MH5 distinct from the four mounting holes.',
      'The right-angle Cliff jacks have one electrical connection and four mechanical pins. The [Keystone miniature test points](https://www.keyelco.com/category.cfm/Test-Points-color-keyed-Thru-Hole-Mount/Miniature-Style/id/747) use 1 mm mounting holes. Pin numbers in alternate CAD libraries may include the mechanical pins.',
    ],
  },
  'boost-pfc': {
    timing: '20 ms · 400 ns maximum step',
    experiment: [
      'V1 supplies a 311 V peak, 50 Hz sine wave through 0.5 Ω. R902 loads the bus with 1.5 kΩ. I1 adds 50 mA from 10 ms to 15 ms. The DC link starts at 380 V with the auxiliary supply active.',
      'Plot V(Line), −I(V1), V(Gate / source) and V(DC bus). The sign follows power delivered by the line. The one-cycle check requires both current polarities, active gate pulses, a power factor above 0.88 and a final-window bus mean of 365–395 V.',
      'J5 models the commands, PWM and feedback of the plug-in DKX controller at the socket. A1 is its off-board ordering reference. J7 models the single on-module regulator. The check monitors V(Controller input) and V(Logic supply) for 5 V and 3.3 V within ±5% from 1 ms onwards. The driver, shunt, comparator, latch, contacts and bridge remain electrical devices. No controller firmware, relay dynamics, conducted EMI or cold-start qualification is included.',
    ],
    selection: [
      'L1 uses the [Murata 1422514C dimensions](https://docs.rs-online.com/6760/0900766b81675048.pdf#page=1), with 28.7 mm lead spacing and 1.3 mm holes. C11/C12 use [Panasonic ECWFA2J105J](https://industrial.panasonic.com/jp/products/pt/film-cap-electroequip/models/ECWFA2J105J) at 22.5 mm. R1 is a 330 Ω Vishay AC05 at 25.4 mm. The footprints, adjacent routes, copper and fit models follow those choices.',
      'K1/K2 are [Songle SRD-12VDC-SL-C](https://s3.amazonaws.com/snapeda/datasheet/SRD-12VDC-SL-C_Songle_Relay.pdf#page=2) with 12 V coils. The five 1.3 mm holes use the Form C arrangement. The AC marking does not establish a DC interruption rating at this bus voltage. Do not energize this study.',
      'A1 is the external [LCKFB-DKX-STM32F103C8T6 board](https://item.szlcsc.com/24005615.html) C22396880. Its two 20-pin headers face the component side to mate with J5 and J7. The [kit guide](https://wiki.lckfb.com/zh-hans/dkx-stm32f103c8t6/beginner/) shows the loose headers. The carrier requires inverted installation with USB-C facing L1. Read [the pin map](A1-PINOUT.csv) from the USB-C end. Check the module revision and clearances separately. Leave USB and SWD disconnected.',
      'U4 feeds 5 V to J7.18. The A1 regulator shown on page 2 of the C22396880 product sheet supplies the 3.3 V logic rail at J7.20 and J5.3. Leave the alternate U7 unpopulated to avoid driving the same rail twice. Its part number is retained as a DNP option. The available output current, headroom and thermal margins of the module require hardware review.',
      'J5/J7 are the two Samtec socket rows. C3/C20/C21/C22/C27 and R2/R22/R37 are unspecified DNP sites. No electrical values or order codes are assigned to these eight sites.',
    ],
  },
  'usb-c-buck-boost': {
    timing: '2 ms · 80 ns maximum step',
    experiment: [
      'An established USB PD contract supplies 15 V at J1 through 60 mΩ. The 12 Ω output at J2 draws about 1 A. I1 adds 0.5 A from 0.9 ms to 1.4 ms.',
      'Plot V(OUT_P), I(L2), V(Inductor) and V(Shunt). Check that inductor current increases and then returns to the base load. The final-window output mean should be between 11.7 V and 12.3 V.',
      'The four-switch bridge uses a behavioural LM5176 PWM loop, finite switch impedances, DAC feedback and output disconnect. The auxiliary supply is averaged. Input and output capacitors start charged. The default case exercises step-down operation. USB packets, PD negotiation and ESP32 firmware are outside the model.',
      'For the separate step-up case, use a copy and set V1 to 9 V. Set the initial voltage of C1, C4, C6, C13, C24–C28 and C36 to 9 V, C5 to −8 V and C37 to 19.6 V. Set L2 initial current to 1.45 A. Keep the same duration, load pulse and output checks. This changes the input contract and its starting charge together. The offline check runs both cases and puts the second result in the boost subdirectory.',
    ],
    selection: [
      'J1 uses TYPE-C-31-M-12. Preserve the shell stakes and the board edge. U4 uses ESP32-S3-WROOM-1-N8R8 with the upstream antenna keepout. The exposed pad includes stitching vias.',
      'The CSD18563Q5A power devices have parallel source leads and a common drain land. The project keeps the shared drain copper. Review the antenna clearance, thermal lands and encoder and display opening against the intended assembly before fabrication.',
    ],
  },
  'bldc-inverter': {
    timing: '10 ms · 400 ns maximum step',
    experiment: [
      'A 24 V bus with 50 mΩ source resistance feeds the three half bridges. Each phase at J3 has 1.2 Ω, 550 µH and a 3 V peak, 200 Hz back EMF. The star point floats.',
      'Plot V(Phase U–V), I(L901), I(L902) and I(L903). The last 5 ms cover one electrical period. Each winding should carry 2.1–3 A RMS. The three instantaneous winding currents should sum to less than 10 µA in magnitude.',
      'The timer produces 20 kHz sinusoidal PWM with dead time. The gate drivers and bootstrap supplies are connected. The bias supply starts charged. Rotor speed is fixed. The sensor, clock and CAN models represent idle loads. No closed-loop motor firmware or mechanical dynamics are included.',
    ],
    selection: [
      'The three half bridges use BSC028N06LS3 G and IR2104STRPBF. Keep the shared drain pads and the SOT-89 tab on the ground net of U2. Check the connector orientation against the U/V/W markings at J3.',
      'U3 is the STM32G431KBT6. U7 and U8 are the MT6701CT-STD and TCAN332GDR. The project does not include firmware or a motor assembly.',
    ],
  },
  'battery-balancer': {
    timing: '6 ms · 1 µs maximum step',
    experiment: [
      'V1–V16 supply individual cells through 35 mΩ each. All seventeen taps enter the harness before the fuses. V8 is 3.83 V. The 1–4 ms balancing window uses 3.78 V pickup and 3.74 V release thresholds.',
      'Plot V(Cell 8), V(Cell 7), V(Cell 9), I(R304) and V(+8V8). Cell 8 should draw 80–105 mA of bleed current. Compare its voltage sag with the adjacent channels. Check that the bleed current falls below 100 µA after the window.',
      'The monitor evaluates the sixteen channels independently. The simulation starts at the DC operating point. The 8.8 V buck is averaged and the isolated link is idle. No firmware, electrochemistry, state-of-charge or temperature evolution is included.',
    ],
    selection: [
      'U201 uses BQ79616PAPRQ1. The 64 signal and supply pins and exposed pad 65 are retained. The connector numbers follow the board-side mating orientation. Preserve the pin 1 marks and verify the harness independently.',
      'J201 and J401 use [M80-500 series](https://content.harwin.com/asset/d4ebb836-b6ed-4f77-9fa4-5aa8f7c8ae78/DRG-01208-Technical-Drawing-Datasheet-M80-500-pdf.pdf) signal holes. J501 and J502 use [M80-5T10442MC](https://www.harwin.com/products/M80-5T10442MC). All four use 0.70 mm holes at 2 mm pitch. Check the polarising key and row numbering against [Harwin C005, Appendix 1](https://content.harwin.com/m/af82fc432c606a31/original/C005-C005XX-Component-Specification-Datamate-M80-and-M83-Series-2-00mm-4-00mm-pitch-High-Reliability.pdf#page=6) before making a harness.',
      'Use the wide-terminal RCL1225 resistors for the fitted bleed paths. R603 uses ERA3AEB184V (180 kΩ, 0.1%). Optional links and alternate input components are listed as DNP. Do not populate every catalogued part simultaneously.',
    ],
  },
  'llc-converter': {
    timing: '1 ms · 50 ns maximum step',
    experiment: [
      'V1 gives 500 V through 0.3 Ω. The J5 load is 4.8 Ω. I1 adds 1 A from 400 µs to 600 µs. The input, bias supply, reservoir and resonant circuit start in operation.',
      'Plot V(LOAD_24V), V(Gate high), V(Gate low), I(T1) and I(L2). The primary current should reverse. Each gate is measured against its Kelvin source. The final-window output mean should be between 23.4 V and 24.8 V.',
      'The optocoupler controls switching frequency. The model includes synchronous rectification, external resonant components and a 29:2:2 ETD39 equivalent with 56 µH series leakage and 110 µH magnetizing inductance. A 1 MΩ numerical return defines primary common mode. The 12 V fan option is selected. There is no saturation, cold start, isolation, switching-loss or fault safety prediction.',
      'See the [T1 winding sheet](T1-WINDING.md) for the pin order, winding polarity and the distinction between a primary inductance measurement with open secondaries and the coupled model.',
    ],
    selection: [
      'U11 uses [Infineon 2EDR8259XXUMA1](https://www.infineon.com/assets/row/public/documents/24/49/infineon-2edr8259x-datasheet-en.pdf) in a 14-pin package. The original drawing used 16 pins, including two absent positions. The output-side pins, copper and model now match the fitted driver.',
      'C4 uses [Vishay VY1332M59Y5UQ63V0](https://www.vishay.com/docs/28537/vy1series.pdf#page=2), 3.3 nF, Y1, 15 mm maximum diameter, 10 mm inline lead spacing. The surrounding components and fan-out were moved. D8/D15/D16 are the unidirectional [Bourns CDSOD323-T15](https://www.bourns.com/docs/Product-Datasheets/CDSOD323-TxxC.pdf), with cathode at the protected node.',
      'C_start1 uses [YMIN SLA3R8L4060820](https://www.ymin.com/uploads/files/20230506/c214df47b1e0cf42ef6b85c0d31cf0c5.pdf), 40 F at 3.8 V in an 8 × 20 mm can. This replaces 25 F. Charge time and pulse-current compatibility remain unverified. M1 is the external 12 V SF6025SM12 fan. The JP1 model joins 1 to 2. J5 and J5.1 are the board and cable halves of the XT60 pair.',
      'F1 fits the two F1.1/F1.2 clips. JP1, NT1/NT2 and the test pads are copper. Q3/Q4 retain the staggered lead forming of the source board. Review [the upstream build notes](upstream/UPSTREAM-BUILD-NOTES.md), including the reported resonant-capacitor failure. Do not energize this study.',
      '**T1 is a custom assembly.** Use the [winding sheet](T1-WINDING.md) and [inspection record](T1-INSPECTION.csv). Only the two core halves T1.1 and T1.2 have catalog codes. The two printed bobbins, isolator, litz stock T1.3–T1.5 and finished transformer require separate fabrication or sourcing. Keep the project’s transformer directory with the drawings.',
    ],
  },
};

export function hardwareLicense(stem: string) {
  if (stem === 'battery-balancer') return 'CERN-OHL-P-2.0.txt';
  if (stem === 'boost-pfc') return 'CERN-OHL-S-2.0.txt';
  return 'LICENSE.txt';
}

export async function powerGuides(project: Project, stem: string) {
  assert.ok(Object.hasOwn(guides, stem), stem);
  const key = stem as keyof typeof guides;
  const item = manifest.examples.find((e) => e.file === stem)!;
  assert.ok(item?.bench, stem);
  const guide = guides[key];
  const license = hardwareLicense(stem);
  const selections = Object.values(catalog.projects[key]);
  const model = powerModels.projects[key];
  const attribution =
    '**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)';
  const inventory =
    [
      '## Component selection',
      attribution,
      'See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.',
      '### How to read the inventory',
      '[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. ' +
        selections.flat().length +
        ' reference positions have ' +
        selections.length +
        ' distinct order codes. The last identity check was on ' +
        catalog.checked +
        ' UTC. These are selection records, not stock, price or assembly guarantees.',
      'In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.',
      'The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.',
      'Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.',
      '### Assembly notes',
      ...guide.selection,
      'This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.',
    ].join('\n\n') + '\n';
  const bench =
    key === 'battery-balancer'
      ? 'on the **Testbench** child sheet'
      : 'in the dashed frame at the top of the schematic';
  const spice =
    [
      '## Transient simulation',
      '**' + guide.timing + '** · OpenPE with bundled ngspice 47',
      'Open [' +
        stem +
        '.kicad_pro](../' +
        stem +
        '.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are ' +
        bench +
        '.',
      'Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.',
      'For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.',
      '### Experiment',
      ...guide.experiment,
      '### Model scope',
      'OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.',
      'Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.',
      '- [' + model.file + '](../' + model.file + ') · SHA-256 `' + model.sha256 + '`',
      'From the OpenPE source checkout, `npm run simulation:check-power -- ' +
        stem +
        '` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/' +
        stem +
        '/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.',
      key === 'emc-flyback'
        ? 'The hardware, control loop and fitted power-device models use [CC BY 4.0](../LICENSES/LICENSE.txt). The indicator and bias regulator models use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Keep [NOTICE.txt](../LICENSES/NOTICE.txt) with the library.'
        : 'The hardware terms are in [' +
          license +
          '](../LICENSES/' +
          license +
          '). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.',
    ].join('\n\n') + '\n';
  const notes = await featuredModelNotes(project, stem);
  const readme =
    [
      '# ' + item.title,
      '[Open project](../' +
        stem +
        '.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)',
      '[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)',
      spice.trimEnd(),
      inventory.trimEnd(),
      '## Model sources',
      notes.sources.trimEnd(),
      '## Mounting hardware',
      notes.mounting.trimEnd(),
    ].join('\n\n') + '\n';
  return new Map([
    ['docs/README.md', readme],
    ['docs/manifest.json', JSON.stringify(notes.manifest(readme), null, 2) + '\n'],
  ]);
}

export async function publishPowerGuides(project: Project, stem: string, sourcing: string) {
  const destination = path.join('examples', stem);
  const files = await powerGuides(project, stem);
  files.set('docs/SOURCING.csv', sourcing);
  files.set('LICENSES/LICENSE-OpenPE.txt', await readFile('LICENSE', 'utf8'));
  files.set(
    'LICENSES/JLCEDA-NOTICE.txt',
    await readFile('public/licenses/jlceda-attribution.txt', 'utf8'),
  );
  for (const [file, bytes] of files) {
    const target = path.join(destination, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeExampleFile(target, bytes);
  }
}
