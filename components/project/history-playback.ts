import type { HistoryMark } from './history-session';

// Normalized time belongs to the viewer. A tick updates only the playhead and
// the moving geometry, never React's document tree or a project snapshot.
type Listener = (progress: number, phase?: string) => void;

export class HistoryPlayhead {
  private id = '';
  private progress = 1;
  private detail?: { id: string; phase: (progress: number) => string };
  private listeners = new Set<{ id: string; notify: Listener }>();

  at(id: string) {
    return id === this.id ? this.progress : 1;
  }

  move(id: string, progress: number) {
    this.id = id;
    this.progress = Math.min(1, Math.max(0, progress));
    this.notify(id);
  }

  private notify(id: string) {
    const progress = this.at(id);
    const phase = this.detail?.id === id ? this.detail.phase(progress) : undefined;
    for (const listener of this.listeners) if (listener.id === id) listener.notify(progress, phase);
  }

  describe(id: string, phase: (progress: number) => string) {
    const detail = { id, phase };
    this.detail = detail;
    this.notify(id);
    return () => {
      if (this.detail !== detail) return;
      this.detail = undefined;
      this.notify(id);
    };
  }

  watch(id: string, notify: Listener) {
    const listener = { id, notify };
    this.listeners.add(listener);
    notify(this.at(id), this.detail?.id === id ? this.detail.phase(this.at(id)) : undefined);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const actorNames = { human: 'Human', agent: 'Agent', system: 'OpenPE' };
export type HistoryMotion = {
  clock: HistoryPlayhead;
  id: string;
};

// Press, travel and release are deterministic for paused or reversed seeks.
export const pressAt = 0.14,
  dragAt = 0.24,
  dropAt = 0.78;

export function movePhase(progress: number) {
  if (progress < pressAt) return 'Ready';
  if (progress < dragAt) return 'Selecting';
  if (progress < dropAt) return 'Dragging';
  return progress < 1 ? 'Placing' : 'Done';
}

export function historyTimeline(frames: { mark: HistoryMark }[]) {
  let total = 0;
  const segments = frames.map(({ mark }) => {
    const start = total;
    // Give geometric edits time to travel and settle. Do not replay idle time.
    const duration =
      mark.actor === 'system'
        ? 1000
        : { canvas: 2200, layout: 2400, '3d': 2100, source: 1500 }[mark.mode];
    total += duration;
    return { start, duration, end: total };
  });
  function locate(time: number) {
    const index = segments.findIndex(({ end }) => time < end);
    if (index < 0) return { index: segments.length - 1, progress: 1 };
    const { start, duration } = segments[index];
    return { index, progress: Math.max(0, (time - start) / duration) };
  }
  return { segments, total, locate };
}

export function travel(progress: number, start = dragAt, end = dropAt) {
  const t = Math.max(0, Math.min(1, (progress - start) / (end - start)));
  return t * t * (3 - 2 * t);
}
