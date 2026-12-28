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
