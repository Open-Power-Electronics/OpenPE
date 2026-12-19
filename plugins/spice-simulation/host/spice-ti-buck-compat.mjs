import { createHash } from 'node:crypto';
import { controllerModelSources } from '../../../server/reference-model-format.mjs';
import { measurementLimitsForModels } from '../../../server/simulation-model-evidence.mjs';

const translations = new Map([
  ['lm2596-5', { timingNode: 'U2_N16797592', switches: 4 }],
  ['reference-lm2598-adj', { timingNode: 'U2_N16823654', switches: 6 }],
]);

// The pinned PSpice source uses "Adc" as a unit; ngspice parses its leading A as atto.
export function translateTimingCurrent(controller, node) {
  const line = new RegExp(`^(I_U2_I1[ \\t]+0[ \\t]+${node}[ \\t]+DC[ \\t]+)1Adc\\b`, 'gm');
  if (controller.match(line)?.length !== 1) throw new Error('Missing TI model timing current.');
  return controller.replace(line, (_, prefix) => prefix + '1');
}

function parameter(literal) {
  const match = /^([+\-.\deE]+)([um]?)(?:V)?$/.exec(literal);
  if (!match) throw new Error('Unexpected LM2596 switch parameter.');
  return Number(match[1]) * { u: 1e-6, m: 1e-3, '': 1 }[match[2]];
}

function translatedLibrary(id, bytes) {
  const source = controllerModelSources.find((item) => item.id === id);
  if (
    !Buffer.isBuffer(bytes) ||
    createHash('sha256').update(bytes).digest('hex') !== source?.modelSha256
  )
    throw new Error(`${id} ngspice translation requires the pinned TI library.`);
  const spec = translations.get(id);
  const library = translateTimingCurrent(bytes.toString('latin1'), spec.timingNode).replaceAll(
    '\r\n',
    '\n',
  );
  // The checked S elements have the same topology. Keep the vendor's explicit control shunt.
  const switchCell =
    /^(S_U[123]_S[1234])[ \t]+3 4 1 2 (\S+)[ \t]*\n(RS_\S+[^\n]*\n)\.MODEL[ \t]+\2 VSWITCH Roff=(\S+) Ron=(\S+) Voff=(\S+) Von=(\S+)[ \t]*$/gim;
  if ([...library.matchAll(switchCell)].length !== spec.switches)
    throw new Error(`Unexpected ${id} switch cells.`);
  return library.replace(switchCell, (_, name, _model, shunt, off, on, vOff, vOn) => {
    const rOff = parameter(off),
      rOn = parameter(on);
    const lo = parameter(vOff),
      span = parameter(vOn) - lo;
    // PSpice Reference Guide, S device: cubic interpolation of log resistance.
    // Normalizing from OFF to ON also handles the active-low soft-start switch.
    const x = `max(0,min(1,(V(1,2)-(${lo}))/(${span})))`;
    const shape = `(${x})*(${x})*(3-2*(${x}))`;
    // Keep the control voltage as a separate algebraic unknown. In a multi-chip
    // circuit, substituting the entire expression into R can collapse the timestep.
    const logConductance = `-(${Math.log(rOff)})-(${Math.log(rOn / rOff)})*V(ope_switch_shape)`;
    return [
      `Eshape ope_switch_shape 0 VALUE {${shape}}`,
      `B_${name} 3 4 I={V(3,4)*exp(${logConductance})}`,
      shunt.trimEnd(),
    ].join('\n');
  });
}

// Inline the translated copy in the current library scope, so its exact bytes participate
// in the execution/cache identity. The project still stores the original supplier library.
export function adaptTiBuckRuntime(deck, modelBytes) {
  const files = (deck.modelIds ?? []).map((id, i) => [id, `example-model-${i}.lib`]);
  if (deck.modelId) files.push([deck.modelId, 'ti-model.lib']);
  // The orderable fixed-voltage part and the reference project have the
  // identical TI source. Only the explicit adjustable call gets the FB edit.
  const selected = files
    .map(([id, file]) => [id, file, id === 'catalog-lm2596-5' ? 'lm2596-5' : id])
    .filter(([, , sourceId]) => translations.has(sourceId));
  if (!selected.length) return deck;
  const lines = deck.netlist.split('\n');
  for (const [id, file, sourceId] of selected) {
    const include = '.include ' + file;
    const index = lines.findIndex((line) => line.trim() === include);
    if (index < 0 || lines.slice(index + 1).some((line) => line.trim() === include))
      throw new Error(`Missing or duplicated ${id} supplier include.`);
    lines[index] = translatedLibrary(sourceId, modelBytes.get(id));
  }
  return {
    ...deck,
    compatibility: 'psa',
    netlist: lines.join('\n'),
    assumptions: [
      ...deck.assumptions,
      'The pinned TI buck model uses an explicit ampere literal and the PSpice voltage-controlled switch resistance law in ngspice.',
      ...measurementLimitsForModels(
        selected.map(([id, , sourceId]) => ({
          id,
          sha256: controllerModelSources.find((m) => m.id === sourceId).modelSha256,
        })),
      ).map((limit) => limit.reason),
    ],
  };
}
