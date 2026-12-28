// KiCad serializes dimensions as decimal numbers in the board and net classes.
// Keep those original tokens while writing the project keys in native order.
export function flybackProjectSettings(source, stem, variables) {
  const settings = JSON.parse(source);
  const dimensions = JSON.parse(source, (_, value, context) =>
    typeof value === 'number' ? JSON.rawJSON(context.source) : value,
  );
  settings.board = dimensions.board;
  settings.net_settings = dimensions.net_settings;
  settings.meta.filename = stem + '.kicad_pro';
  // CLI upgrade writes the drawings only. Keep the KiCad 10 project settings
  // of the published board when rebuilding from the older upstream project.
  const design = settings.board.design_settings;
  Object.assign(design.defaults, {
    apply_defaults_to_fp_barcodes: false,
    apply_defaults_to_fp_dimensions: false,
  });
  Object.assign(design.rule_severities, {
    footprint_symbol_field_mismatch: 'warning',
    missing_tuning_profile: 'warning',
    track_not_centered_on_via: 'ignore',
    track_on_post_machined_layer: 'error',
    tuning_profile_track_geometries: 'ignore',
  });
  Object.assign(settings.board.ipc2581, { bom_rev: '', sch_revision: '' });
  settings.component_class_settings = {
    assignments: [],
    meta: { version: 0 },
    sheet_component_classes: { enabled: false },
  };
  settings.net_settings.meta.version = 5;
  for (const item of settings.net_settings.classes) item.tuning_profile = '';
  settings.tuning_profiles = { meta: { version: 0 }, tuning_profiles_impedance_geometric: [] };
  settings.schematic.bus_aliases = {};
  settings.schematic.top_level_sheets = [
    { filename: stem + '.kicad_sch', name: stem, uuid: '00000000-0000-0000-0000-000000000000' },
  ];
  settings.text_variables = { ...settings.text_variables, ...variables };
  return (
    JSON.stringify(
      settings,
      (_, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value) || JSON.isRawJSON(value))
          return value;
        return Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        );
      },
      2,
    ) + '\n'
  );
}
