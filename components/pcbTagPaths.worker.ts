import type { PCB } from '../lib/pcb';
import { installPCBGeometry } from '../lib/pcb-geometry-kernel';
import { pcbTagPaths, type PCBRouteGroup } from '../lib/pcb-tag-paths';

// An isolated read of the accepted board. No edits, previews or refill requests.
type Request = { board: PCB; group: PCBRouteGroup };
self.onmessage = ({ data }: MessageEvent<Request | WebAssembly.Module>) => {
  if (!('board' in data)) return installPCBGeometry(data);
  try {
    self.postMessage(pcbTagPaths(data.board, data.group));
  } catch (error) {
    self.postMessage({
      nets: [],
      warnings: [error instanceof Error ? error.message : 'Cannot resolve tag connections.'],
    });
  }
};
