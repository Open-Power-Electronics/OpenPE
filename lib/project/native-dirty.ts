import { isOwnedProject } from './immutable';
import { projectNativeFilesSnapshot, type KiCadProjectFiles } from '../kicad/project';
import { parseProject, serializeProject, type Project } from './model';

/** Dirty state follows the native bytes at the current destination, independent
 * of retained import baselines or Save as materialization in private snapshots. */
export function nativeProjectDirty(
  project: Project | null,
  baselineSource: string | null,
  filename: string,
): boolean {
  return createNativeProjectDirtyChecker()(project, baselineSource, filename);
}

function savedDestination(project: Project, source: string, filename: string) {
  const { entry, files } = projectNativeFilesSnapshot(project, filename);
  // Validation requires unique names. Copy only immutable values into the
  // index, even when the matching baseline came from an editable project.
  const byName = new Map(files.map(({ name, source, encoding }) => [name, { source, encoding }]));
  return { source, filename, entry, byName, dirty: new WeakMap<Project, boolean>() };
}

function differentFiles(saved: ReturnType<typeof savedDestination>, current: KiCadProjectFiles) {
  if (saved.entry !== current.entry || saved.byName.size !== current.files.length) return true;
  return current.files.some(({ name, source, encoding }) => {
    const file = saved.byName.get(name);
    return !file || file.source !== source || file.encoding !== encoding;
  });
}

/** One checker per Workbench. Keep one destination index. Comparisons are
 * reusable only for the same internally owned, immutable revision. */
export function createNativeProjectDirtyChecker(): typeof nativeProjectDirty {
  let saved: ReturnType<typeof savedDestination> | undefined;
  return (project, baselineSource, filename) => {
    if (!project || baselineSource === null) {
      saved = undefined;
      return !!project;
    }
    if (saved && (saved.source !== baselineSource || saved.filename !== filename))
      saved = undefined;
    const known = saved?.dirty.get(project);
    if (known !== undefined) return known;
    const exact = serializeProject(project) === baselineSource;
    try {
      saved ??= savedDestination(
        exact ? project : parseProject(baselineSource),
        baselineSource,
        filename,
      );
      const dirty = !exact && differentFiles(saved, projectNativeFilesSnapshot(project, filename));
      if (isOwnedProject(project)) saved.dirty.set(project, dirty);
      return dirty;
    } catch {
      // Only canonical equality can establish clean state if a native packet
      // is unavailable. Leave failures retryable.
      return !exact;
    }
  };
}
