import { writeFile } from 'node:fs/promises';
import { controlSource, simulationSource } from './examples/emc-flyback/simulation-source.mjs';
import { parseCircuit, partPinGeometry } from '../lib/circuit';
import { partFields, unitPins } from '../lib/library/catalog';
import { child, children, val } from '../lib/kicad/sexpr';
import { spiceNets, spicePinSignature } from '../plugins/spice-simulation/domain/spice';
import { prepareEmcFlybackValues } from './examples/emc-flyback/values';
import { prepareEmcFlybackModelBindings } from './examples/emc-flyback/model-bindings';
import { prepareEmcFlybackTestbench } from './examples/emc-flyback/testbench';

// Build-time electrical signatures only. The original native files remain the
// independent import source; no source content is discarded by this generator.
const source = await simulationSource('design/emc_flyback.kicad_sch');
const d = parseCircuit(source.bytes.toString('utf8'));
prepareEmcFlybackValues(d);
prepareEmcFlybackModelBindings(d);
prepareEmcFlybackTestbench(d);
const nets = spiceNets(d, ['PGND']);
const groups = new Map<string, string[]>();
const parts = d.parts.map((p) => {
  const definitions = unitPins(d.libraries[p.libId], p.unit || 1);
  for (const pin of definitions) {
    const number = val(child(pin, 'number'));
    const node = nets.node(p, number);
    groups.set(node, [...(groups.get(node) || []), `${p.ref}.${number}`]);
  }
  return {
    ref: p.ref,
    excluded: !!p.excludeFromSimulation,
    libId: p.libId,
    value: p.value,
    simulation: Object.fromEntries(
      Object.entries({
        ...Object.fromEntries(
          children(d.libraries[p.libId], 'property').map((property) => [
            val(property),
            val(property, 2),
          ]),
        ),
        ...partFields(p),
      }).filter(([key]) => /^spice|^sim[._]/i.test(key)),
    ),
    pins: spicePinSignature(definitions),
  };
});
const control = await controlSource();
await writeFile(
  'lib/emc-flyback-simulation.json',
  JSON.stringify(
    {
      sourceCommit: source.commit,
      license: source.license,
      sourceSha256: source.sha256,
      controlSha256: control.sha256,
      entries: [
        ...new Set(parts.map(({ simulation }) => simulation['Sim.Name']).filter(Boolean)),
      ].sort(),
      parts,
      noConnectPins: (d.noConnects || [])
        .map((marker) =>
          d.parts
            .flatMap((p) => {
              const { definitions: pins, positions } = partPinGeometry(p, d.libraries[p.libId]);
              return positions.flatMap((position, i) =>
                Math.abs(position.x - marker.x) < 1e-5 && Math.abs(position.y - marker.y) < 1e-5
                  ? [`${p.ref}.${val(child(pins[i], 'number'))}`]
                  : [],
              );
            })
            .sort()
            .join('|'),
        )
        .sort(),
      groups: [...groups.values()].map((group) => group.sort().join('|')).sort(),
    },
    null,
    2,
  ) + '\n',
);
