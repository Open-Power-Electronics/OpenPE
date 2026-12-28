import path from 'node:path';
import { build } from 'esbuild';

const tagPaths = 'components/layout/pcb-tag-paths.worker.ts';

// The harness injects one script into an empty page. Serve each worker at
// the .ts basename resolved by new URL(..., import.meta.url) in that script.
async function bundleWorkers(entryPoints, { minify = false, production = false } = {}) {
  const { outputFiles } = await build({
    entryPoints,
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    minify,
    define: production ? { 'process.env.NODE_ENV': '"production"' } : {},
    outdir: 'test-results/ui-workers',
  });
  const files = new Map(
    outputFiles.map((file) => ['/' + path.basename(file.path, '.js') + '.ts', file]),
  );
  if (
    files.size !== entryPoints.length ||
    entryPoints.some((file) => !files.has('/' + path.basename(file)))
  )
    throw new Error('Expected one script for each fixture worker URL.');
  return files;
}

export function buildLayoutWorkers(options) {
  return bundleWorkers(
    [
      'components/layout/pcb-rule-check.worker.ts',
      tagPaths,
      'components/layout/pcb-display.worker.ts',
      'components/layout/pcb-fill.worker.ts',
      'components/layout/pcb-commit-fill.worker.ts',
      'components/layout/pcb-zone-clip.worker.ts',
    ],
    options,
  );
}

export async function buildAssemblyWorkers({
  render = false,
  mesh = false,
  tags = false,
  production = false,
}) {
  const entries = ['components/assembly/model-board-geometry.worker.ts'];
  if (render)
    entries.push(
      'components/assembly/render/model-render-images.worker.ts',
      'components/assembly/render/model-render-geometry.worker.ts',
    );
  if (mesh) entries.push('components/assembly/model-mesh.worker.ts');
  if (tags) entries.push(tagPaths);
  const files = await bundleWorkers(entries, { production });
  return new Map([...files].map(([url, file]) => [url, file.text]));
}
