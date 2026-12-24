const { parentPort, workerData } = require('node:worker_threads');
const { convert } = require('./convert.cjs');
async function run() {
  const { stem, documents } = workerData;
  for (const doc of documents)
    doc.bytes = Buffer.from(doc.bytes.buffer, doc.bytes.byteOffset, doc.bytes.byteLength);
  const result = await convert(stem, documents);
  const transfers = new Set();
  for (const bytes of result.models.values()) {
    if (bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.length)
      transfers.add(bytes.buffer);
  }
  parentPort.postMessage(result, [...transfers]);
}
run().catch((error) =>
  parentPort.postMessage({ error: 'Altium import failed. ' + String(error.message).slice(0, 400) }),
);
