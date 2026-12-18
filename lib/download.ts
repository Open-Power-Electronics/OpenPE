import { exportNativeSupport } from './export-zip';
import { validateKiCadProjectFiles, type KiCadProjectFiles } from './kicad-project';

// A browser can silently drop later downloads and flattens subdirectories.
// Keep the project, board, root schematic and Assembly individually accessible.
// Prepare every supporting byte before dispatching even the first download.
export function prepareProjectDownloads(bundle: KiCadProjectFiles) {
  validateKiCadProjectFiles(bundle);
  const stem = bundle.entry
    .split('/')
    .at(-1)!
    .replace(/\.kicad_(pro|pcb|sch)$/i, '');
  const files = bundle.files.filter((file) => file.encoding !== 'fcstd');
  const sheets = files.filter((file) => /\.kicad_sch$/i.test(file.name));
  const root =
    sheets.find((file) => file.name.toLowerCase() === stem.toLowerCase() + '.kicad_sch') ??
    sheets.find((file) => !file.name.includes('/'));
  const primary = files.filter(
    (file) => !file.name.includes('/') && (file === root || /\.kicad_(pro|pcb)$/i.test(file.name)),
  );
  const support = files.filter((file) => !primary.includes(file));
  return {
    assembly: bundle.files.find((file) => file.encoding === 'fcstd'),
    primary,
    support: support.length
      ? { name: stem + '-support.zip', bytes: exportNativeSupport(support) }
      : undefined,
  };
}

/** Browser fallback only; desktop project writes use the native file bridge. */
export function downloadText(content: string, filename: string, type = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([content], { type }), filename);
}
export function downloadBytes(content: Uint8Array, filename: string, type: string) {
  downloadBlob(new Blob([new Uint8Array(content)], { type }), filename);
}
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
