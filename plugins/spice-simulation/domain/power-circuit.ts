import type { Part } from '../../../lib/circuit';
import { partFields, unitPins } from '../../../lib/library/catalog';
import { nonDefaultComponentDetails } from '../../../lib/project/document';
import { isSimulationField } from '../../../lib/simulation/fields';
import { participatesInSimulation } from '../../../lib/simulation/participation';
import { isOwnedProjectNode } from '../../../lib/project/immutable';
import { child, children, val, type SExpr } from '../../../lib/kicad/sexpr';
import { activePassiveModel, simulationModelSource } from '../../../lib/simulation/model-source';
import { spiceLibrary, spiceNets, spiceNoConnectPins, type SpiceCircuit } from './spice-circuit';

export type PowerCircuitProfile<Signature = string> = {
  symbols: Record<string, Signature>;
  parts: Record<string, Signature>;
  noConnectPins: string[];
  entries: string[];
  nets: string[];
};

/** Only the generated resource uses indices. Compare the full, exact signatures. */
export function unpackPowerProfile(
  profile: PowerCircuitProfile<number>,
  signatures: readonly string[],
): PowerCircuitProfile {
  function unpack(records: Record<string, number>) {
    return Object.fromEntries(
      Object.entries(records).map(([key, index]) => {
        if (!Number.isSafeInteger(index) || index < 0 || typeof signatures[index] !== 'string')
          throw new Error('Invalid bundled power-stage signature for ' + key + '.');
        return [key, signatures[index]];
      }),
    );
  }
  return { ...profile, symbols: unpack(profile.symbols), parts: unpack(profile.parts) };
}

export type PowerDevice = {
  part: Part;
  terminals: Map<string, string>;
  fields: Record<string, string>;
  kind: string;
};
export type PowerView = {
  nets: ReturnType<typeof spiceNets>;
  devices: Map<string, PowerDevice>;
  profile: PowerCircuitProfile;
};
export function powerGrounds(stem: string) {
  return stem === 'boost-pfc' ? ['GND_311V'] : [];
}

const symbolSignatures = new WeakMap<readonly SExpr[], { library: SExpr; symbol: string }>();
function powerSymbolSignature(lib: SExpr, pins: readonly SExpr[]) {
  const cached = symbolSignatures.get(pins);
  if (cached?.library === lib) return cached.symbol;
  const definition = JSON.stringify([
    child(lib, 'power')?.slice(1),
    children(lib, 'property')
      .filter((p) => isSimulationField(val(p)))
      .map((p) => [val(p), val(p, 2)])
      .sort(),
  ]);
  const records = pins
    .map((pin) =>
      JSON.stringify([
        val(child(pin, 'number')),
        val(child(pin, 'name')),
        pin[1],
        pin[2],
        child(pin, 'at')?.slice(1),
        child(pin, 'length')?.slice(1),
      ]),
    )
    .sort();
  // Each record is already a complete JSON array. Preserve the exact sort
  // order and duplicates without escaping every pin a second time.
  const symbol = `[${definition},[${records.join(',')}]]`;
  if (isOwnedProjectNode(lib)) symbolSignatures.set(pins, { library: lib, symbol });
  return symbol;
}

// Build the signature from physical pins, independently of sheet order,
// sheet/instance IDs, label spelling, layout, probe names and SPICE node IDs.
// Validate even unused package pins and optional devices. They cannot silently
// short an active network or acquire a new model during a bounded run.
export function powerCircuit(d: SpiceCircuit, stem: string): PowerView {
  const nets = spiceNets(d, powerGrounds(stem));
  const groups = new Map<string, string[]>([['0', ['0']]]);
  const devices = new Map<string, PowerDevice>();
  const parts = new Map<string, string>();
  const definitions = new Map<string, string>();
  const entries = new Set<string>();
  for (const part of d.parts) {
    const { ref, libId } = part;
    const lib = spiceLibrary(d, part);
    const marker = ref.startsWith('#') && !!child(lib, 'power');
    if (!marker && !/^[A-Z][A-Za-z_]*[0-9]+(?:\.[0-9]+)?$/.test(ref))
      throw new Error('Unsupported power-stage reference ' + ref + '.');
    const unit = part.unit || 1;
    const key = ref + '/' + unit;
    if (parts.has(key)) throw new Error(ref + ': duplicate unit ' + unit + '.');
    const fields = partFields(part);
    const active = participatesInSimulation(part);
    const kind = marker ? 'power' : active ? fields['Sim.Device'] : 'off';
    const primitive = ['R', 'L', 'C'].includes(kind);
    const source = ['V', 'I'].includes(kind);
    const mode = simulationModelSource(fields);
    const fixed = Object.entries(fields)
      .filter(([k]) => {
        if (!isSimulationField(k)) return false;
        if (k === 'OpenPE.ModelSource' && mode === (kind === 'SUBCKT' ? 'external' : 'basic'))
          return false;
        if (k === 'OpenPE.PassiveModel' && primitive && activePassiveModel(fields) === kind)
          return false;
        if (
          primitive &&
          ['OpenPE.SeriesResistance', 'OpenPE.InitialVoltage', 'OpenPE.InitialCurrent'].includes(k)
        )
          return false;
        if (source && ['Sim.Params', 'Sim.Type', 'OpenPE.SourceType'].includes(k)) return false;
        return true;
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (!kind || (active && !marker && kind !== 'SUBCKT' && !source && !primitive))
      throw new Error(ref + ': restore the reviewed SPICE model.');
    const pins = unitPins(lib, unit);
    // Library fields are not an alternate source of executable bindings.
    // Check them separately, including changes masked by an instance property.
    const symbolKey = libId + '/' + unit;
    const symbol = powerSymbolSignature(lib, pins);
    if (definitions.has(symbolKey) && definitions.get(symbolKey) !== symbol)
      throw new Error(ref + ': inconsistent power-stage pin definitions.');
    definitions.set(symbolKey, symbol);
    if (kind === 'SUBCKT') entries.add(fields['Sim.Name']);
    const device = devices.get(ref) ?? { part, fields, kind, terminals: new Map<string, string>() };
    if (device.kind !== kind || device.part.libId !== libId)
      throw new Error(ref + ': inconsistent device units.');
    if (unit === 1) device.part = part;
    if (!marker) devices.set(ref, device);
    for (const pin of pins) {
      const number = val(child(pin, 'number'));
      if (!/^[a-zA-Z0-9]+$/.test(number)) throw new Error(ref + ': unexpected pin ' + number + '.');
      const node = nets.node(part, number);
      if (device.terminals.has(number) && device.terminals.get(number) !== node)
        throw new Error(ref + ': conflicting pin ' + number + '.');
      device.terminals.set(number, node);
      const peers = groups.get(node) ?? [];
      peers.push(key + '.' + number);
      groups.set(node, peers);
    }
    const signature = [
      symbolKey,
      kind,
      active,
      primitive || source ? '' : part.value,
      // Root metadata in a serialized project omits explicit KiCad defaults.
      // Compare non-default flags in the same canonical form on every sheet.
      nonDefaultComponentDetails(
        ['on_board', 'in_bom', 'dnp'].flatMap((tag) => children(part.raw ?? [], tag)),
      ),
      ...fixed.map(([name, value]) => [name, value]),
    ];
    parts.set(key, JSON.stringify(signature));
  }
  const profile = {
    symbols: Object.fromEntries([...definitions].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    noConnectPins: spiceNoConnectPins(d),
    entries: [...entries].sort(),
    parts: Object.fromEntries([...parts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    nets: [...groups.values()].map((group) => group.sort().join(' ')).sort(),
  };
  return { nets, devices, profile };
}

export function checkPowerProfile(actual: PowerCircuitProfile, expected: PowerCircuitProfile) {
  for (const key of new Set([...Object.keys(expected.parts), ...Object.keys(actual.parts)])) {
    if (actual.parts[key] !== expected.parts[key])
      throw new Error(
        key.split('/')[0] +
          ': restore the reviewed power-stage device, pin mapping and simulation settings.',
      );
  }
  for (const key of new Set([...Object.keys(expected.symbols), ...Object.keys(actual.symbols)])) {
    if (actual.symbols[key] !== expected.symbols[key])
      throw new Error(key + ': restore the reviewed symbol pins and model fields.');
  }
  if (JSON.stringify(actual.noConnectPins) !== JSON.stringify(expected.noConnectPins))
    throw new Error('Restore the reviewed open power-stage terminals.');
  if (
    actual.nets.length !== expected.nets.length ||
    actual.nets.some((net, i) => net !== expected.nets[i])
  ) {
    const known = new Set(expected.nets);
    const pin = actual.nets
      .find((net) => !known.has(net))
      ?.split(' ')
      .find((p) => p !== '0');
    throw new Error(
      'The power-stage wiring changed' +
        (pin ? ' near ' + pin.split('/')[0] : '') +
        '. Restore the reviewed connections before running this model.',
    );
  }
}
