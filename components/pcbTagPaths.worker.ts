import type { PCB } from '../lib/pcb';
import { pcbTagPaths, type PCBRouteGroup } from '../lib/pcb-tag-paths';

// An isolated read of the accepted board. No edits, previews or refill requests.
self.onmessage = ({ data }: MessageEvent<{ board: PCB; group: PCBRouteGroup }>) => {
  try {
    self.postMessage(pcbTagPaths(data.board, data.group));
  } catch (error) {
    self.postMessage({
      nets: [],
      warnings: [error instanceof Error ? error.message : 'Cannot resolve tag connections.'],
    });
  }
};
