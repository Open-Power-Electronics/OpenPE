import type { CapabilityActor } from '../../api/capabilities';
import type { ProjectCore, ProjectCoreEvent, ReviewPoint } from '../../core/project-core';
import type { Project } from '../../lib/project/model';
import type { EditorView as HistoryView } from '../EditorViewSwitch';

export type HistoryMark = {
  actor: CapabilityActor;
  mode: HistoryView;
  action: 'start' | 'edit' | 'undo' | 'redo' | 'restore' | 'revert';
  time: number;
};

type Snapshot = ReturnType<ProjectCore['getSnapshot']>;
export type SessionFrame = {
  id: string;
  project: Project;
  mark: HistoryMark;
  revision: number;
  point: ReviewPoint;
  undoModes: readonly (HistoryView | undefined)[];
};

const actions: Record<string, HistoryMark['action']> = {
  'history.undo': 'undo',
  'history.redo': 'redo',
  'versions.restore': 'restore',
  'project.revert': 'revert',
};

function modeFor(command: string, view: HistoryView): HistoryView {
  if (command.startsWith('modelCad.')) return '3d';
  if (command.startsWith('layout.') || command.startsWith('pad.')) return 'layout';
  if (command.startsWith('source.') || command === 'project.rename') return 'source';
  if (/^(schematic|part|parasitics|simulation)\./.test(command)) return 'canvas';
  return view;
}

const start: HistoryMark = { actor: 'system', mode: 'canvas', action: 'start', time: 0 };
export type SessionHistory = { frames: readonly SessionFrame[] };
export const emptySession: SessionHistory = { frames: [] };

export function reviewBoundary(frames: readonly SessionFrame[], current: SessionFrame, progress: number) {
  const index = frames.indexOf(current);
  if (index <= 0 || current.mark.mode === 'source') return;
  // The actual predecessor may be a Source edit omitted from the visible timeline.
  const boundary = progress >= 1 ? index : index - 1;
  const count = frames.length - boundary - 1;
  if (!count) return;
  const target = frames[boundary];
  const step = frames.slice(1, boundary + 1).filter((frame) => frame.mark.mode !== 'source').length;
  const position =
    boundary === 0
      ? 'Initial state'
      : target.mark.mode === 'source'
        ? 'Before step ' + (step + 1)
        : 'Step ' + step;
  return { frames, target, count, position };
}

export type ReviewBoundary = NonNullable<ReturnType<typeof reviewBoundary>>;

export class HistorySession {
  private state = emptySession;
  // Undo can revisit an earlier revision after Save or Commit. Keep only the
  // originating editor for each position in Core's undo stack.
  private undoModes: (HistoryView | undefined)[] = [];
  private listeners = new Set<() => void>();
  private commitListeners = new Set<() => void>();
  private latest: Snapshot;
  private point?: ReviewPoint;
  constructor(private core: ProjectCore) {
    this.latest = core.getSnapshot();
    if (this.latest.project) this.point = core.captureReviewPoint();
  }

  private frame(mark: HistoryMark): SessionFrame {
    const { revision, undoDepth } = this.latest;
    const point = this.point!;
    return {
      id: 'local-' + revision,
      revision,
      project: point.project,
      mark,
      point,
      undoModes: this.undoModes.slice(0, undoDepth),
    };
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  onCommitted(listener: () => void) {
    this.commitListeners.add(listener);
    return () => {
      this.commitListeners.delete(listener);
    };
  }

  private update(state: SessionHistory) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  observe({ snapshot, type, edit }: ProjectCoreEvent, view: HistoryView) {
    const old = this.latest;
    if (type === 'project.loaded') return this.reset();
    if (!snapshot.project || !old.project || snapshot.project === old.project) {
      this.latest = snapshot;
      return;
    }
    // Retain Core's immutable projects in transaction order, without flattening
    // them into IPC payloads or retaining preview input or Agent arguments.
    const frames = [...this.state.frames];
    if (edit) {
      const action = actions[edit.command] ?? 'edit';
      const step = action === 'undo' || action === 'redo';
      const origin = step
        ? this.undoModes[(action === 'undo' ? old.undoDepth : snapshot.undoDepth) - 1]
        : undefined;
      const mode = origin ?? modeFor(edit.command, view);
      const time = Date.now();
      if (!frames.length) frames.push(this.frame({ ...start, time, mode }));
      if (!step) {
        this.undoModes.length = old.undoDepth;
        this.undoModes.push(mode);
        if (this.undoModes.length > snapshot.undoDepth)
          this.undoModes.splice(0, this.undoModes.length - snapshot.undoDepth);
      }
      this.latest = snapshot;
      this.point = this.core.captureReviewPoint();
      frames.push(this.frame({ actor: edit.actor, mode, action, time }));
    } else {
      this.latest = snapshot;
      this.point = this.core.captureReviewPoint();
      if (type !== 'project.materialized' || !frames.length) return;
      // The library/Save adapter completed this same edit without a new undo step.
      const last = frames.at(-1)!;
      frames[frames.length - 1] = {
        ...last,
        project: snapshot.project,
        point: this.point,
      };
    }
    this.update({ frames });
  }

  reset() {
    this.latest = this.core.getSnapshot();
    this.point = this.latest.project ? this.core.captureReviewPoint() : undefined;
    this.undoModes = [];
    this.update(emptySession);
  }

  rewind(frames: readonly SessionFrame[], target: SessionFrame, revision: number) {
    const index = frames.indexOf(target);
    if (frames !== this.state.frames || index < 0 || index === frames.length - 1)
      throw new Error('The timeline changed. Select the review point again.');
    this.core.rewindReview(target.point, revision);
    this.undoModes = [...target.undoModes];
    this.update(index ? { frames: frames.slice(0, index + 1) } : emptySession);
  }

  // Keep edits made after the exact revision submitted for publication.
  committed(revision: number) {
    const { frames } = this.state;
    const next = frames.findIndex((entry) => entry.revision > revision);
    if (next < 0) this.update(emptySession);
    else if (next > 0) {
      const base = frames[next - 1];
      this.update({
        frames: [
          {
            ...base,
            mark: { ...base.mark, actor: 'system', action: 'start' },
          },
          ...frames.slice(next),
        ],
      });
    }
    for (const listener of this.commitListeners) listener();
  }
}
