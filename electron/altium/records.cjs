const CFB = require('cfb');
const { isUtf8 } = require('node:buffer');
const { randomUUID } = require('node:crypto');

const legacy = new TextDecoder('gb18030');
const western = new TextDecoder('windows-1252');
function decode(bytes) {
  if (isUtf8(bytes)) return bytes.toString('utf8');
  const str = legacy.decode(bytes);
  return str.includes('\ufffd') ? western.decode(bytes) : str;
}

function properties(bytes) {
  const values = Object.create(null);
  const fields = bytes.toString('latin1').replace(/\0+$/, '').split('|');
  for (let i = 0; i < fields.length; i++) {
    let field = fields[i];
    const sep = field.indexOf('=');
    if (sep <= 0) continue;
    const key = field.slice(0, sep).trim().toUpperCase();
    if (/^(?:%UTF8%)?SCOPE[12]EXPRESSION$/.test(key)) {
      // Within a query a double separator is the logical OR operator.
      // Keep the whole expression so a rejected branch cannot be discarded.
      while (fields[i + 1] === '' && fields[i + 2]) {
        field += '||' + fields[i + 2];
        i += 2;
      }
    }
    const data = Buffer.from(field.slice(sep + 1), 'latin1');
    values[key] = (key.startsWith('%UTF8%') ? data.toString('utf8') : decode(data)).trim();
  }
  for (const key of Object.keys(values)) {
    if (key.startsWith('%UTF8%')) values[key.slice(6)] = values[key];
  }
  return values;
}

function compound(bytes) {
  if (bytes.subarray(0, 8).toString('hex') !== 'd0cf11e0a1b11ae1') return null;
  const tree = CFB.read(bytes, { type: 'buffer' });
  const entries = new Map();
  tree.FullPaths.forEach((p, i) => {
    const name = p.slice(p.indexOf('/') + 1).toLowerCase();
    const item = tree.FileIndex[i];
    if (item.type !== 2) return;
    if (entries.has(name)) throw new Error('Duplicate Altium stream.');
    entries.set(name, item);
  });
  return (name) => {
    const item = entries.get(name.toLowerCase());
    if (!item) return undefined;
    if (!item.size) return Buffer.alloc(0);
    if (item.size !== item.content.length) throw new Error('Truncated Altium stream: ' + name);
    return item.content;
  };
}

// Each block has a 24-bit byte count and a format flag in the high byte.
function blocks(bytes, type = 0, count = 1) {
  const items = [];
  for (let pos = 0; pos < bytes.length;) {
    if (items.length >= 250000) throw new Error('Altium record limit exceeded.');
    if (type && bytes[pos++] !== type) throw new Error('Unsupported Altium primitive type.');
    const parts = [];
    for (let i = 0; i < count; i++) {
      const size = bytes.readUInt32LE(pos);
      pos += 4;
      if (size >>> 24 || size > bytes.length - pos)
        throw new Error('Invalid or truncated Altium record.');
      parts.push(bytes.subarray(pos, pos + size));
      pos += size;
    }
    items.push(type ? parts : properties(parts[0]));
  }
  return items;
}

function ascii(bytes) {
  const text = decode(bytes)
    .replace(/^\uFEFF/, '')
    .trim();
  if (!/^\|(?:HEADER=|RECORD=Board\|)/i.test(text))
    throw new Error('Expected a binary or ASCII Altium document.');
  return text
    .split(/\r\n?|\n/)
    .filter(Boolean)
    .map((line) => properties(Buffer.from(line)));
}

function schematicRecords(bytes) {
  const stream = compound(bytes);
  const records = stream ? blocks(stream('FileHeader') || Buffer.alloc(0)) : ascii(bytes);
  if (!/schematic/i.test(records[0]?.HEADER ?? '') || !records.some((r) => r.RECORD === '31'))
    throw new Error('Invalid SchDoc header or missing sheet record.');
  // OWNERINDEX numbers the records after the file header, including the sheet.
  return records.slice(1);
}

function number(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > 1000000) throw new Error('Invalid Altium coordinate.');
  return String(+n.toFixed(6));
}
const xy = (x, y) => number(x) + ' ' + number(y);
const quote = (value) => JSON.stringify(String(value).replace(/[\x00-\x08\x0b-\x1f]/g, ' '));
const uuid = (id = randomUUID()) => '(uuid ' + quote(id) + ')';
const yes = (value) => /^(?:1|true|t)$/i.test(value);
module.exports = {
  properties,
  ascii,
  blocks,
  compound,
  decode,
  schematicRecords,
  number,
  xy,
  quote,
  uuid,
  yes,
};
