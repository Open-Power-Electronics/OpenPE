const { parentPort, workerData } = require('node:worker_threads');
const { convert } = require('./convert.cjs');
try {
  const { stem, documents } = workerData;
  for (const doc of documents)
    doc.bytes = Buffer.from(doc.bytes.buffer, doc.bytes.byteOffset, doc.bytes.byteLength);
  parentPort.postMessage(convert(stem, documents));
} catch (error) {
  parentPort.postMessage({ error: 'Altium import failed. ' + String(error.message).slice(0, 400) });
}
