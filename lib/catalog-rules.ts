import { catalogRules, type CatalogModel, catalogModelFile } from './catalog-models';
import { numericSimulationParameters } from './simulation-parameters';

export type ParameterSelection = { rules: string[]; values: Record<string, number> };

// Rule definitions contain the SPICE port order and a closed vocabulary of
// terminal names. Never infer a role from a pad index, footprint or an MPN.
function validates(model: CatalogModel, values: Record<string, number>) {
  const bounds = model.rule?.bounds;
  if (!bounds || Object.keys(bounds).length !== Object.keys(values).length) return false;
  const { uvmin, ulimit, vgate, vtval, vnom, dropv, iknee, imax, head } = values;
  return (
    Object.entries(bounds).every(
      ([key, range]) =>
        !!range &&
        Object.hasOwn(values, key) &&
        Number.isFinite(values[key]) &&
        values[key] >= range[0] &&
        values[key] <= range[1],
    ) &&
    (uvmin === undefined || uvmin < ulimit) &&
    (vtval === undefined || vgate > vtval) &&
    (vnom === undefined || vnom + (dropv ?? 0) <= ulimit) &&
    (iknee === undefined || iknee < imax) &&
    (head === undefined || head * 2 < uvmin)
  );
}

// An explicit package count is an independent consistency check on the
// imported CAD, never a way to determine the electrical role of a pad.
// Do not infer terminal counts from body names such as TO-252-2L or SOT-89.
export function parameterPackage(pkg: string, physical: Record<string, string>) {
  const body = pkg.trim().toUpperCase();
  if (!body || /^(?:-|N\/?A|UNKNOWN|NONE)$/.test(body)) return false;
  const m =
    /^(?:(?:TSSOP|VSSOP|MSOP|[TH]?SSOP|SOIC|TSOP|SOP|SO|[PC]?DIP|QFN|DFN)[ -]?|(?:SOT-?23|SC-?70|SOT-?89)[ -])([1-9][0-9]?)(?:$|[- ,(])/.exec(
      body,
    );
  if (!m) return true;
  const count = Number(m[1]);
  return (
    Object.keys(physical).length === count &&
    Array.from({ length: count }, (_, i) => i + 1).every((n) => Object.hasOwn(physical, n))
  );
}

export function parameterModels(product: {
  id?: string;
  mpn?: string;
  manufacturer?: string;
  package?: string;
  parameter_model?: ParameterSelection;
}) {
  const selection = product.parameter_model;
  if (
    !selection ||
    !/^JLCPCB:C[1-9][0-9]*$/.test(product.id ?? '') ||
    [product.mpn, product.manufacturer, product.package].some(
      (text) => !text?.trim() || /^(?:-|N\/?A|UNKNOWN|NONE)$/i.test(text.trim()),
    )
  )
    return [];
  return catalogRules.filter(
    (model) =>
      selection.rules.includes(model.id.slice('catalog-rule-'.length)) &&
      validates(model, selection.values),
  );
}

export function bindParameters(
  models: CatalogModel[],
  values: Record<string, number>,
  physical: Record<string, string>,
) {
  const matches: CatalogModel[] = [];
  for (const m of models) {
    if (!validates(m, values)) continue;
    const all = Object.keys(physical);
    if (all.some((n) => !/^[1-9][0-9]{0,2}$/.test(n))) continue;
    const map: Record<string, string> = {};
    for (const n of m.pins) {
      const list = all.filter((pin) => m.pinNames[n]?.includes(physical[pin].toUpperCase()));
      if (list.length === 1) map[n] = list[0];
    }
    const pins = m.pins.map((n) => map[n]);
    if (pins.some((n) => !n) || new Set(pins).size !== pins.length) continue;
    const spare = all.filter((n) => !pins.includes(n));
    if (spare.some((n) => !['NC', 'N.C.', 'N/C'].includes(physical[n].toUpperCase()))) continue;
    const r = m.roles;
    matches.push({
      ...m,
      pins,
      pinNames: Object.fromEntries(m.pins.map((n) => [map[n], m.pinNames[n]])),
      unusedPins: Object.fromEntries(spare.map((n) => [n, [physical[n].toUpperCase()]])),
      voltage: values.ulimit,
      parameters: Object.fromEntries(Object.keys(m.rule!.bounds).map((k) => [k, values[k]])),
      roles: {
        ...(r.inputs && { inputs: r.inputs.map((n) => map[n]) }),
        ...(r.output && { output: map[r.output] }),
        ...(r.inputSupply && { inputSupply: map[r.inputSupply] }),
        ...(r.ground && { ground: map[r.ground] }),
        ...(r.feedback && { feedback: map[r.feedback] }),
        ...(r.ratedPair && { ratedPair: r.ratedPair.map((n) => map[n]) }),
        ...(r.channels && {
          channels: r.channels.map((c) => ({
            inputs: c.inputs.map((n) => map[n]),
            output: map[c.output],
          })),
        }),
      },
    });
  }
  return matches.length === 1 ? matches[0] : undefined;
}

// Native project re-open consumes only the fixed imported model identity,
// bounded decimal properties and the independently parsed physical terminals.
// Any new library, parameter, missing field or ambiguous pad fails closed.
export function reopenParameterModel(fields: Record<string, string>, pins: Record<string, string>) {
  const model = catalogRules.find(
    (m) => m.subcircuit === fields['Sim.Name'] && catalogModelFile(m) === fields['Sim.Library'],
  );
  if (!model || !fields.MPN || !fields.Manufacturer) return;
  const values = numericSimulationParameters(
    fields['Sim.Params'] ?? '',
    Object.keys(model.rule!.bounds),
  );
  const mapped = bindParameters([model], values, pins);
  if (!mapped) throw new Error('Invalid nominal model terminals or numeric parameters.');
  return mapped;
}
