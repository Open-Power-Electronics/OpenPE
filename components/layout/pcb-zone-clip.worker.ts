import { installOpenPEKernel } from '../../lib/kernel/runtime';
import { clipCopperZone, type CopperZoneClip, type Polygon } from '../../lib/pcb/polygons';

const scope = self as unknown as {
  onmessage: (event: MessageEvent<CopperZoneClip[] | WebAssembly.Module>) => void;
  postMessage(response: Polygon[][] | null): void;
};

// One bounded batch of independent zones. Errors propagate to the transaction.
// No project, rule text, island classification or saved contours cross here.
scope.onmessage = ({ data }) => {
  if (!Array.isArray(data)) return installOpenPEKernel(data);
  scope.postMessage(null);
  scope.postMessage(data.map(clipCopperZone));
};
