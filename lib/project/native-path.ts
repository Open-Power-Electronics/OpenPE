import { isPluginProjectData } from '../../plugins/runtime/project-data.mjs';

export const safeName = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= 240 &&
  !/[\\\x00-\x1f:*?"<>|]/.test(name) &&
  name
    .split('/')
    .every(
      (segment) =>
        segment.length > 0 &&
        segment.length <= 160 &&
        !['.', '..'].includes(segment) &&
        !/[. ]$/.test(segment) &&
        !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(segment),
    );
export const nativeName = (name: string) => {
  const segments = name.split('/');
  return (
    !isPluginProjectData(name) &&
    segments.length <= 9 &&
    !segments
      .slice(0, -1)
      .some(
        (segment) =>
          [
            '.git',
            'history.git',
            'node_modules',
            '.cache',
            'cache',
            'simulation-cache',
            'spice',
            'thermal',
            'upstream',
          ].includes(segment.toLowerCase()) || /-backups$/i.test(segment),
      ) &&
    (/\.kicad_(?:pro|sch|pcb|dru|wks|sym|mod|jobset)$/i.test(name) ||
      /\.fcstd$/i.test(name) ||
      /\.(?:lib|cir|spice|dcm)$/i.test(name) ||
      ['sym-lib-table', 'fp-lib-table'].includes(segments.at(-1)!))
  );
};

const directory = (name: string) => name.slice(0, name.lastIndexOf('/') + 1);

export function newSheetLocation(entry: string, parent: string, leaf: string) {
  const filename = directory(entry) + 'sheets/' + leaf;
  const from = parent.split('/').slice(0, -1);
  const to = filename.split('/');
  let common = 0;
  while (common < from.length && from[common] === to[common]) common++;
  const reference = '../'.repeat(from.length - common) + to.slice(common).join('/');
  return { filename, reference };
}

export function resolveSheetFile(entry: string, parent: string, reference: string) {
  if (typeof reference !== 'string' || !/\.kicad_sch$/i.test(reference)) return;
  let target: string;
  if (reference.startsWith('../')) {
    // A parent in another directory can point back to the project's sheets/.
    // Reconstruct that one path from the leaf, never follow ".." on disk.
    const leaf = reference.slice(reference.lastIndexOf('/') + 1);
    if (!safeName(leaf)) return;
    const location = newSheetLocation(entry, parent, leaf);
    if (location.reference !== reference) return;
    target = location.filename;
  } else {
    if (!safeName(reference) || !nativeName(reference)) return;
    target = directory(parent) + reference;
  }
  return safeName(target) && nativeName(target) ? target : undefined;
}
