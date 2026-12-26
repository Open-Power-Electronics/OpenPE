import { ownProject } from './immutable-project';
import { importDocumentForAdmission, serializeProject, type Project } from './project';

type Admission = Readonly<{ source: string; project: Project }>;

/** Temporary in-process handoff between workspace admission and the first Core
 * mount. The workspace stages only admitted documents and prunes removed IDs.
 * Every entry is detached and validated here. Tokens, paths and pending handoffs
 * never enter workspace recovery. */
export function createProjectAdmissions() {
  const pending = new Map<string, Admission>();
  return {
    stage(id: string, input: Project): string {
      const project = ownProject(input);
      const source = serializeProject(project);
      // Only this closure can publish an entry. An exact Source match binds the
      // Core initializer to that validated snapshot, including all native files.
      pending.set(id, Object.freeze({ source, project }));
      return source;
    },
    restore(id: string, source: string): Project {
      // Bind the exact recovered text, which can differ from Core's canonical
      // serialization. Never rewrite a saved baseline or pending Source draft.
      const project = ownProject(importDocumentForAdmission(source));
      serializeProject(project);
      pending.set(id, Object.freeze({ source, project }));
      return project;
    },
    get(id: string, source: string): Project | undefined {
      const entry = pending.get(id);
      return entry?.source === source ? entry.project : undefined;
    },
    release(id: string): void {
      pending.delete(id);
    },
    retain(ids: ReadonlySet<string>): void {
      for (const id of pending.keys()) if (!ids.has(id)) pending.delete(id);
    },
    get size() {
      return pending.size;
    },
  };
}
