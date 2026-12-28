import {
  createPCBFillWorkerProcessor,
  previewFrame,
  type PCBFillWorkerRequest,
  type PCBFillWorkerResponse,
} from './pcb-fill-worker-protocol';
import { installOpenPEKernel } from '../../lib/kernel/runtime';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PCBFillWorkerRequest | WebAssembly.Module>) => void) | null;
  postMessage(response: PCBFillWorkerResponse): void;
};
const processRequest = createPCBFillWorkerProcessor();
scope.onmessage = ({ data }) => {
  if (!('type' in data)) return installOpenPEKernel(data);
  const response = processRequest(data);
  if (response) scope.postMessage(previewFrame(response));
};
