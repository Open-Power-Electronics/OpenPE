import { api } from '../../lib/bridge';
import type { MeshData } from './model-mesh';
import type { MeshReply } from './model-mesh-transfer';
import { footprintModels, resolveFootprintModels } from '../../lib/pcb/models';
import type { Footprint } from '../../lib/pcb/board';
import { modelReferenceKey } from '../../lib/example-model-paths';
import { onlineFootprintLibrary } from '../../lib/library/catalog';
import type { SExpr } from '../../lib/kicad/sexpr';

// Bundled library IDs are immutable during a renderer session. Keep CPU data
// only, so scene disposal never invalidates another project's cached models.
export type PreviewFootprint = {
  footprint: SExpr;
  models: { path: string }[];
};
const footprints = new Map<string, PreviewFootprint>();
const meshes = new Map<string, { data: MeshData[]; weight: number }>();
const maxNumbers = 12_000_000;
let numbers = 0;
let modelQueue: Promise<void> = Promise.resolve();

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new Error('Preview cancelled.');
}

// Only the current scene owns these templates. The host verifies the content
// hash on the first read. Ordinary relative paths can change between reads.
export function sceneStepTemplates<T extends object>(signal: AbortSignal) {
  const templates = new Map<string, T>();
  return async (path: string, build: () => Promise<T>) => {
    checkCancelled(signal);
    const portable = /^\$\{KIPRJMOD\}\/models\/[a-f0-9]{64}\.step$/.test(path);
    const cached = portable && templates.get(path);
    if (cached) return cached;
    const template = await build();
    checkCancelled(signal);
    if (portable) templates.set(path, template);
    return template;
  };
}

// Small responses are cheaper to parse in place. Larger ones can block an
// entire input frame. This threshold only selects where to decode the body.
const workerBytes = 2 * 1024 * 1024;
function startMeshWorker() {
  if (typeof Worker !== 'function' || !import.meta.url) return;
  try {
    return new Worker(new URL('./model-mesh.worker.ts', import.meta.url), {
      type: 'module',
      name: 'OpenPE component mesh',
    });
  } catch {
    return;
  }
}

export async function readPreviewMeshes(
  response: Response,
  signal: AbortSignal,
  start = startMeshWorker,
): Promise<{ meshes: MeshData[] }> {
  checkCancelled(signal);
  if (!(Number(response.headers.get('content-length')) >= workerBytes)) return response.json();
  // Large model responses must work even when Chromium cannot spool a Blob
  // to the profile volume. Decode UTF-8 and parse JSON only in the worker.
  const body = await response.arrayBuffer();
  checkCancelled(signal);
  const worker = start();
  if (worker) {
    const reply = await new Promise<MeshReply | undefined>((resolve) => {
      let settled = false;
      const finish = (result?: MeshReply) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', stop);
        worker.terminate();
        resolve(result);
      };
      const stop = () => finish();
      signal.addEventListener('abort', stop, { once: true });
      worker.onerror = (error) => {
        error.preventDefault();
        stop();
      };
      worker.onmessageerror = stop;
      worker.onmessage = ({ data }: MessageEvent<MeshReply>) => finish(data);
      try {
        // Keep the source attached until startup succeeds. Decoded geometry
        // comes back by transfer and can outlive both copies of the input.
        worker.postMessage(body);
      } catch {
        stop();
      }
    });
    checkCancelled(signal);
    if (reply) {
      if ('error' in reply) throw new Error(reply.error);
      return reply;
    }
  }
  return JSON.parse(new TextDecoder().decode(body));
}

export async function previewFootprint(id: string, signal: AbortSignal): Promise<PreviewFootprint> {
  checkCancelled(signal);
  const cached = footprints.get(id);
  if (cached) {
    footprints.delete(id);
    footprints.set(id, cached);
    return cached;
  }
  const response: { footprint: SExpr; models?: { path: string }[] } = await (
    await api(`libraries/footprints?id=${encodeURIComponent(id)}`, { signal })
  ).json();
  checkCancelled(signal);
  // Catalog choices include pinned instance links absent from the library's
  // placement defaults. Keep their service indices without changing defaults.
  const detail: PreviewFootprint = {
    footprint: response.footprint,
    models: (response.models ?? footprintModels(response.footprint)).map(({ path }) => ({ path })),
  };
  footprints.set(id, detail);
  if (footprints.size > 256) footprints.delete(footprints.keys().next().value!);
  return detail;
}

export class ModelNeedsDownload extends Error {}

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

export function previewModel(
  id: string,
  index: number,
  signal: AbortSignal,
  localOnly = false,
): Promise<MeshData[]> {
  const key = `${id}:${index}`;
  const cachedModel = () => {
    const cached = meshes.get(key);
    if (!cached) return undefined;
    meshes.delete(key);
    meshes.set(key, cached);
    return cached.data;
  };
  if (signal.aborted) return Promise.reject(new Error('Preview cancelled.'));
  const available = cachedModel();
  if (available) return Promise.resolve(available);
  // One conversion at a time across boards leaves service capacity for the
  // footprint chooser. Check the cache after queueing to share completed work.
  const result = modelQueue.then(async () => {
    checkCancelled(signal);
    const cached = cachedModel();
    if (cached) return cached;
    // Browser previews already prohibit downloads. Only the desktop route
    // needs a separate local read while Assembly has never been displayed.
    const local = localOnly && window.openpe ? '&local=1' : '';
    const response = await api(
      `library-model?id=${encodeURIComponent(id)}&index=${index}${local}`,
      { signal },
    );
    if (local && response.status === 204) throw new ModelNeedsDownload();
    const data = await readPreviewMeshes(response, signal);
    checkCancelled(signal);
    const weight = data.meshes.reduce(
      (n, mesh) =>
        n +
        mesh.attributes.position.array.length +
        (mesh.attributes.normal?.array.length ?? 0) +
        mesh.index.array.length +
        (mesh.brep_faces?.length ?? 0) * 6,
      0,
    );
    if (weight <= maxNumbers) {
      while (meshes.size && (numbers + weight > maxNumbers || meshes.size >= 128)) {
        const oldest = meshes.keys().next().value!;
        numbers -= meshes.get(oldest)!.weight;
        meshes.delete(oldest);
      }
      meshes.set(key, { data: data.meshes, weight });
      numbers += weight;
    }
    return data.meshes;
  });
  // Failed or cancelled work must neither poison the queue nor enter the cache.
  modelQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}

export async function previewAssignedModel(
  source: string,
  fileId: string | undefined,
  footprintId: string,
  index: number,
  signal: AbortSignal,
): Promise<MeshData[]> {
  return previewProjectComponentModel(source, fileId, { footprintId }, index, signal);
}

export async function previewProjectComponentModel(
  source: string,
  fileId: string | undefined,
  target: { footprintId: string } | { libraryId: string },
  index: number,
  signal: AbortSignal,
): Promise<MeshData[]> {
  const result = await (
    await api('component-model', {
      method: 'POST',
      signal,
      body: JSON.stringify({ source, ...(fileId ? { fileId } : {}), ...target, index }),
    })
  ).json();
  checkCancelled(signal);
  return result.meshes;
}
