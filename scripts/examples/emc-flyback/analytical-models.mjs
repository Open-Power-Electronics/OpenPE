import manifest from '../../../resources/example-catalog/footprints/emc-flyback/manifest.json' with { type: 'json' };

export const mountingModel = manifest.mountingModel;
export const mountingFootprints = [
  'MountingHole:MountingHole_3.2mm_M3',
  'MountingHole:MountingHole_3.2mm_M3_Pad_Via',
];
export function mountingModelLink() {
  return {
    path: '${KIPRJMOD}/' + mountingModel.file,
    offset: ['offset', ['xyz', '0', '0', '0']],
    scale: ['scale', ['xyz', '1', '1', '1']],
    rotate: ['rotate', ['xyz', '0', '0', '0']],
  };
}

/** Placement pin shared by example generation and the analytical STEP generator. */
export function emcAnalyticalModels() {
  const models = manifest.analyticalModels;
  if (!models || Array.isArray(models) || !Object.keys(models).length)
    throw new Error('The EMC manifest has no analytical models.');
  return models;
}

export function emcAnalyticalReplacement(filename) {
  for (const [relative, entry] of Object.entries(emcAnalyticalModels())) {
    if (entry.replaces === filename) return { relative, entry };
  }
  return null;
}
