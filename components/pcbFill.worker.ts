import {
  createPCBFillWorkerProcessor,
  previewFrame,
  type PCBFillWorkerRequest,
  type PCBFillWorkerResponse,
} from './pcbFillWorkerProtocol';
import { installPCBGeometry } from '../lib/pcb-geometry-kernel';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PCBFillWorkerRequest | WebAssembly.Module>) => void) | null;
  postMessage(response: PCBFillWorkerResponse): void;
};
const processRequest = createPCBFillWorkerProcessor();
scope.onmessage = ({ data }) => {
  if (!('type' in data)) return installPCBGeometry(data);
  const response = processRequest(data);
  if (response) scope.postMessage(previewFrame(response));
};
