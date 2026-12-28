import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sax from 'sax';
import SchematicThumbnail from '../components/schematic/SchematicThumbnail.tsx';
import { parseCircuitTree } from '../lib/circuit.ts';
import { parseOwnedSExpr } from '../lib/kicad/sexpr.ts';

// Compile the same thumbnail as Recent. Distribute only drawing primitives.
// Keep CSS variables, stroke widths, local symbol reuse and text escaping.
function property(key, value, symbols) {
  if (key === 'id') {
    if (symbols.has(value)) throw new Error('Duplicate thumbnail symbol.');
    symbols.set(value, symbols.size);
    return ['id', symbols.get(value)];
  }
  if (key === 'href') {
    const id = symbols.get(value.slice(1));
    if (!value.startsWith('#') || id === undefined) throw new Error('Unknown thumbnail symbol.');
    return ['href', id];
  }
  if (key === 'style') {
    const entries = value.split(';').map((pair) => {
      if (!/^--selection-source-[a-z-]+:var\(--[a-z-]+\)$/.test(pair))
        throw new Error('Unexpected thumbnail style.');
      return pair.split(':');
    });
    return ['style', Object.fromEntries(entries)];
  }
  if (/^(aria|data)-/.test(key)) return [key, value];
  if (key === 'class') return ['className', value];
  return [key.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), value];
}

export function drawHomeSheet(bytes) {
  const circuit = parseCircuitTree(parseOwnedSExpr(bytes.toString('utf8')));
  const svg = renderToStaticMarkup(createElement(SchematicThumbnail, { circuit }));
  const symbols = new Map();
  const parser = sax.parser(true);
  const stack = [];
  let root;
  parser.onopentag = ({ name, attributes }) => {
    const props = Object.entries(attributes).map(([key, value]) => property(key, value, symbols));
    const item = [name, Object.fromEntries(props)];
    if (stack.length) stack.at(-1).push(item);
    else root = item;
    stack.push(item);
  };
  parser.ontext = (value) => stack.at(-1).push(value);
  parser.onclosetag = () => stack.pop();
  parser.write(svg).close();
  if (root?.[0] !== 'svg' || stack.length) throw new Error('Invalid Home drawing.');
  return Buffer.from(JSON.stringify(root));
}
