import { parentPort, workerData } from 'node:worker_threads';
import occtImport from 'occt-import-js';
import { LibraryAssetUnavailable } from './library/asset-error.mjs';
import { restoreStepAssemblyColors } from './step-appearance.mjs';
import { preparedStepMeshes } from './step-previews.mjs';
let parser;
async function convert(bytes) {
  const occt = await (parser ??= occtImport());
  const read = (source) =>
    occt.ReadStepFile(new Uint8Array(source), {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.003,
      angularDeflection: 0.5,
    });
  const result = read(bytes);
  if (!result.success || !result.meshes?.length)
    throw new LibraryAssetUnavailable('The STEP model could not be tessellated.');
  const vertices = result.meshes.reduce((n, m) => n + m.attributes.position.array.length, 0);
  if (vertices > 6_000_000)
    throw new LibraryAssetUnavailable('This model exceeds the preview complexity limit.');
  restoreStepAssemblyColors(bytes, result.meshes, read);
  return { meshes: result.meshes, heapBytes: occt.HEAPU8.buffer.byteLength };
}

if (workerData && !workerData.preload) {
  // Existing isolated placement checks use a one-shot worker directly.
  try {
    const { meshes } = await convert(workerData);
    parentPort.postMessage({ meshes });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
} else {
  if (workerData?.preload) {
    parser = occtImport();
    // A speculative initialization failure must not poison the first conversion.
    void parser.catch(() => { parser = undefined; });
  }
  let busy = false;
  parentPort.on('message', async ({ requestId, bytes, usePrepared, responseModel }) => {
    if (busy) {
      parentPort.postMessage({
        requestId,
        error: 'The STEP parser is already converting a model.',
      });
      return;
    }
    busy = true;
    try {
      const encode = responseModel !== undefined;
      const prepared = usePrepared && (await preparedStepMeshes(bytes, undefined, encode));
      const result = prepared ? { meshes: prepared, heapBytes: 0 } : await convert(bytes);
      if (encode) {
        // The prepared payload is already a verified JSON array. Only the
        // descriptor is request-specific. Unprepared conversions encode here
        // as well, keeping large mesh copies and stringification off the host.
        const array = prepared || Buffer.from(JSON.stringify(result.meshes));
        const prefix = Buffer.from('{"meshes":');
        const suffix = Buffer.from(',"model":' + JSON.stringify(responseModel) + '}');
        const body = new Uint8Array(prefix.length + array.length + suffix.length);
        body.set(prefix);
        body.set(array, prefix.length);
        body.set(suffix, prefix.length + array.length);
        parentPort.postMessage({ requestId, body, heapBytes: result.heapBytes }, [body.buffer]);
      } else {
        parentPort.postMessage({ requestId, ...result });
      }
    } catch (error) {
      parentPort.postMessage({
        requestId,
        error: error.message,
        unavailable: error instanceof LibraryAssetUnavailable,
      });
    } finally {
      busy = false;
    }
  });
}
