import { crc32, inflateRawSync } from 'node:zlib';
import sax from 'sax';
import { maxAssemblyBytes } from '../../generated/project-format.mjs';

export function invalid(message = 'Unsupported or damaged FreeCAD document.') {
  throw new Error(message);
}

// FreeCAD writes a single-disk archive. Check the directory against every
// local header before inflation. Nothing in a document becomes a disk path.
export function freeCadMembers(input) {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (b.length > maxAssemblyBytes || b.length < 22) invalid();
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const u16 = (at) => b.readUInt16LE(at);
  const u32 = (at) => b.readUInt32LE(at);
  if (
    end < 0 ||
    end + 22 > b.length ||
    end + 22 + u16(end + 20) !== b.length ||
    u32(end + 4) !== 0 ||
    u16(end + 8) !== u16(end + 10)
  )
    invalid();
  const count = u16(end + 10),
    directory = u32(end + 16);
  if (count < 2 || count > 1800 || directory + u32(end + 12) !== end) invalid();
  const names = new Set(),
    entries = [];
  let pos = directory,
    local = 0,
    total = 0;
  for (let i = 0; i < count; i++) {
    if (
      pos + 46 > end ||
      u32(pos) !== 0x02014b50 ||
      u16(pos + 34) ||
      u32(pos + 42) !== local ||
      local + 30 > directory ||
      u32(local) !== 0x04034b50
    )
      invalid();
    const flags = u16(pos + 8),
      method = u16(pos + 10),
      length = u32(pos + 24);
    const packed = u32(pos + 20),
      crc = u32(pos + 16),
      n = u16(pos + 28);
    const mode = u32(pos + 38) >>> 28;
    if (
      flags & ~0x806 ||
      (method !== 0 && method !== 8) ||
      (mode !== 0 && mode !== 8) ||
      u32(pos + 38) & 0x10 ||
      n === 0 ||
      n > 160 ||
      u16(pos + 30) ||
      u16(pos + 32) ||
      u16(local + 28) ||
      !b.subarray(pos + 6, pos + 30).equals(b.subarray(local + 4, local + 28)) ||
      pos + 46 + n > end ||
      local + 30 + n + packed > directory
    )
      invalid();
    const raw = b.subarray(pos + 46, pos + 46 + n);
    const name = raw.toString('latin1');
    const key = name.toLowerCase();
    if (
      !raw.equals(b.subarray(local + 30, local + 30 + n)) ||
      names.has(key) ||
      (name !== 'thumbnails/Thumbnail.png' && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name)) ||
      name.includes('..') ||
      (i === 0 && name !== 'Document.xml')
    )
      invalid();
    names.add(key);
    total += length;
    if (total > maxAssemblyBytes || (name.endsWith('.xml') && length > 6000000))
      invalid('The expanded FreeCAD document is too large.');
    const start = local + 30 + n;
    entries.push({ name, packed: b.subarray(start, start + packed), method, crc, length });
    pos += 46 + n;
    local = start + packed;
  }
  if (pos !== end || local !== directory) invalid();
  const files = new Map();
  for (const { name, packed, method, crc, length } of entries) {
    let source = packed;
    if (method === 8) {
      let result;
      try {
        result = inflateRawSync(packed, { maxOutputLength: Math.max(1, length), info: true });
      } catch {
        invalid('Damaged compressed data in the FreeCAD file.');
      }
      if (result.engine.bytesWritten !== packed.length) invalid();
      source = result.buffer;
    }
    if (source.length !== length || crc32(source) !== crc) invalid();
    files.set(name, source);
  }
  return files;
}

// Parse data only. No DTDs, entity definitions, scripts, attachment resolution
// or expressions. Limit nesting and total nodes independently of ZIP sizes.
export function freeCadXml(bytes) {
  if (!bytes?.length || bytes.length > 6000000) invalid();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    invalid();
  }
  if (/<![^-]|<\?(?!xml\s)|[\x00-\x08\x0b\x0c\x0e-\x1f]/i.test(text)) invalid();
  const root = { children: [] },
    stack = [root];
  const parser = sax.parser(true, { strictEntities: true });
  let count = 0;
  parser.ondoctype = parser.onsgmldeclaration = parser.onerror = () => invalid();
  parser.ontext = (value) => {
    if (value.trim()) invalid();
  };
  parser.onopentag = ({ name, attributes }) => {
    if (
      ++count > 90000 ||
      stack.length > 24 ||
      name.length > 80 ||
      Object.keys(attributes).length > 32
    )
      invalid();
    if (/python|script|xlink/i.test(attributes.type ?? ''))
      invalid('Remove scripts and external links from the FreeCAD file.');
    const node = { tag: name, attr: attributes, children: [] };
    stack.at(-1).children.push(node);
    stack.push(node);
  };
  parser.onclosetag = () => stack.pop();
  parser.write(text).close();
  if (stack.length !== 1 || root.children.length !== 1 || root.children[0].tag !== 'Document')
    invalid();
  return root.children[0];
}

export function only(parent, tag, optional = false) {
  if (!parent) invalid();
  const items = parent.children.filter((x) => x.tag === tag);
  if (!items.length && optional) return;
  if (items.length !== 1) invalid();
  return items[0];
}

export function numeric(value) {
  if (
    typeof value !== 'string' ||
    value.length > 48 ||
    !/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ||
    !Number.isFinite(Number(value))
  )
    invalid();
  return Number(value);
}

const transient = new Map([
  ['FileName', 'App::PropertyString'],
  ['Tip', 'App::PropertyLink'],
  ['TransientDir', 'App::PropertyString'],
  ['_ElementMapVersion', 'App::PropertyString'],
  ['History', 'Part::PropertyShapeHistory'],
]);

export function properties(node) {
  const parent = only(node, 'Properties'),
    result = new Map();
  const declared = new Set();
  for (const child of parent.children) {
    const { name, type } = child.attr;
    if (!name || !type || declared.has(name)) invalid();
    declared.add(name);
    if (child.tag === '_Property') {
      if (transient.get(name) !== type || child.children.length) invalid();
      continue;
    }
    if (child.tag !== 'Property') invalid();
    result.set(name, child);
  }
  if (numeric(parent.attr.Count) !== result.size) invalid();
  return result;
}

export function value(props, name, type, tag) {
  const item = props.get(name);
  if (item?.attr.type !== type) invalid(`Missing or invalid FreeCAD property: ${name}.`);
  return only(item, tag).attr;
}
