import { resolveFootprintModels } from '../../lib/pcb/models';
import type { Footprint } from '../../lib/pcb/board';
import { modelReferenceKey } from '../../lib/example-model-paths';
import { onlineFootprintLibrary } from '../../lib/library/catalog';
import { previewFootprint, previewModel } from './model-preview-cache';

// Use the time before admission (including example history) for local
// packages. Never outrun a mounted scene or start a second conversion queue.
export async function prepareOpeningPackages(
  footprints: readonly Footprint[],
  represented: ReadonlySet<string>,
  coordinates: number,
  signal: AbortSignal,
  claimed: () => boolean,
) {
  const seen = new Set<string>();
  for (const footprint of footprints) {
    if (signal.aborted || claimed() || seen.size >= 32 || coordinates <= 0) return;
    const { libraryId } = footprint;
    if (represented.has(footprint.id) || onlineFootprintLibrary(libraryId) || seen.has(libraryId))
      continue;
    seen.add(libraryId);
    try {
      const detail = await previewFootprint(libraryId, signal);
      if (signal.aborted || claimed()) return;
      const model = resolveFootprintModels(footprint, detail.footprint).find(
        (item) => !item.hidden,
      );
      if (!model) continue;
      const key = modelReferenceKey(model.path);
      const index = detail.models.findIndex((item) => modelReferenceKey(item.path) === key);
      if (index < 0) continue;
      const data = await previewModel(libraryId, index, signal, true);
      for (const mesh of data) coordinates -= mesh.attributes.position.array.length;
    } catch {
      // Only successful local reads are cached. The scene handles missing
      // models, retries and diagnostics under its own activity rules.
    }
  }
}
