import lock from '../resources/catalog-models-lock.json' with { type: 'json' };

export type CatalogModel = {
  id: string;
  family: string;
  manufacturer: string;
  mpns: string[];
  packages: string[];
  /** Optional mapping of physically present pads intentionally outside the model. */
  unusedPins?: Partial<Record<string, string[]>>;
  /** Versioned, host-owned derivation. Native files always use the resulting modelSha256. */
  recipe?: string;
  memberSha256?: string;
  source: string;
  archive: string | null;
  file: string;
  sha256: string;
  modelSha256: string;
  subcircuit: string;
  pins: string[];
  openCircuitPins?: string[];
  pinNames: Partial<Record<string, string[]>>;
  roles: {
    inputs?: string[];
    output?: string;
    channels?: { inputs: string[]; output: string }[];
    inputSupply?: string;
    ground?: string;
    feedback?: string;
    ratedPair?: string[];
  };
  voltage: number | null;
  bundled?: boolean;
};
export const catalogModels: CatalogModel[] = lock;
export const catalogModelFile = (model: CatalogModel) => 'models/' + model.id + '.lib';
export function catalogModelFor(mpn: string, manufacturer: string) {
  return catalogModels.find(
    (model) => model.manufacturer === manufacturer && model.mpns.includes(mpn),
  );
}
export function catalogPinsMatch(model: CatalogModel, pins: Record<string, string>) {
  return (
    model.pins.every((n) => model.pinNames[n]?.includes((pins[n] ?? '').toUpperCase())) &&
    Object.entries(pins).every(
      ([n, name]) => model.pins.includes(n) || model.unusedPins?.[n]?.includes(name.toUpperCase()),
    )
  );
}
export function catalogSimulationFields(model: CatalogModel) {
  return {
    'Sim.Library': catalogModelFile(model),
    'Sim.Name': model.subcircuit,
    'Sim.Device': 'SUBCKT',
    'Sim.Pins': model.pins.map((n, i) => n + '=' + (i + 1)).join(' '),
  };
}
