import emc from '../resources/example-catalog/emc-flyback-packages.json' with { type: 'json' };
import pfc from '../resources/example-catalog/pfc-boost-stm32-assets.json' with { type: 'json' };
import converters from '../resources/example-catalog/converter-assets.json' with { type: 'json' };
import power from '../resources/example-catalog/power-assets.json' with { type: 'json' };

// A common package can have different model links on different boards.
// Never replace a package definition or pick a winner for ambiguous bytes.
const models = {};
const entries = new Map();
for (const catalog of [pfc, power, emc, converters]) {
  for (const [name, asset] of Object.entries(catalog.models)) {
    if (Object.hasOwn(models, name) && models[name].sha256 !== asset.sha256)
      throw new Error('Conflicting example model ' + name);
    models[name] = asset;
  }
  for (const entry of catalog.footprints) {
    const previous = entries.get(entry.id);
    if (!previous) entries.set(entry.id, entry);
    else {
      if (previous.footprint !== entry.footprint)
        throw new Error('Conflicting example footprint ' + entry.id);
      const links = entry.models.filter(
        (model) => !previous.models.some((m) => m.path === model.path),
      );
      entries.set(entry.id, { ...previous, models: [...previous.models, ...links] });
    }
  }
}
export default { footprints: [...entries.values()], models };
