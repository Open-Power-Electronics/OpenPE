import { parentPort, workerData } from 'node:worker_threads';
import { officeText } from './office-text.mjs';

// The parser runs apart from the desktop, so a hostile file can only end itself.
const { bytes, type } = workerData;
const text = Buffer.from(JSON.stringify(await officeText(Buffer.from(bytes), type)));
const shared = new SharedArrayBuffer(text.length);
new Uint8Array(shared).set(text);
parentPort.postMessage(shared);
