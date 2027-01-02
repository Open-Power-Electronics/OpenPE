import { writeFile } from 'node:fs/promises';
import { createLibraryService } from '../server/library/service.mjs';

// Official snapshots for offline examples and the Agent's bounded kind aliases.
// Never draw or hand-edit symbol geometry here or in the generated JSON.
const ids = [
  'Device:R',
  'Device:C',
  'Device:L',
  'Device:D_Schottky',
  'Transistor_FET:Q_NMOS_GDS',
  'power:GND',
  'power:PWR_FLAG',
  'Connector_Generic:Conn_01x01',
  'Simulation_SPICE:VPULSE',
  'Simulation_SPICE:VDC',
  'Simulation_SPICE:IPULSE',
];
const service = createLibraryService({ dataDir: '.openpe/library-build' });
try {
  const records = [];
  for (const id of ids) {
    const detail = await service.request({ action: 'detail', kind: 'symbols', id });
    if (detail.error) throw new Error(`${id}: ${detail.error}`);
    if (!Array.isArray(detail.symbol)) throw new Error(`${id}: missing symbol definition`);
    records.push(`  ${JSON.stringify(id)}: ${JSON.stringify(detail.symbol)}`);
  }
  await writeFile('lib/kicad/starter-symbols.json', `{\n${records.join(',\n')}\n}\n`);
  console.log(`Embedded ${ids.length} unmodified KiCad symbols for examples and Agent aliases.`);
} finally {
  service.close();
}
