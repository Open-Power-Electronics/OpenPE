import { createElement, useId, type ReactElement } from 'react';
import { inflateHomeBytes } from '@/lib/home-bytes';
import sheets from '@/lib/home-preview-sheets.json';

type Drawing = [string, Record<string, unknown>, ...(string | Drawing)[]];
const tags = new Set([
  'svg',
  'defs',
  'g',
  'rect',
  'polyline',
  'line',
  'circle',
  'text',
  'path',
  'use',
  'tspan',
  'title',
]);
const attributes = new Set([
  'viewBox',
  'id',
  'className',
  'color',
  'fill',
  'stroke',
  'strokeWidth',
  'strokeLinecap',
  'strokeLinejoin',
  'x',
  'y',
  'width',
  'height',
  'points',
  'transform',
  'x2',
  'cx',
  'cy',
  'r',
  'fontSize',
  'textAnchor',
  'dominantBaseline',
  'd',
  'href',
  'pointerEvents',
  'fontFamily',
  'style',
  'strokeDasharray',
  'dy',
  'fontWeight',
]);

// Only drawing elements are accepted. Use a fresh prefix on every mount, so
// a bundled card and a recent native copy cannot share symbol definitions.
function Thumbnail({ drawing }: { drawing: Drawing }) {
  const prefix = useId().replace(/[^\w-]/g, '') + '-';
  function paint([tag, props, ...children]: Drawing, key: number): ReactElement {
    if (!tags.has(tag)) throw new Error('Invalid thumbnail element.');
    const attributesForElement: Record<string, unknown> = { key };
    for (const [name, value] of Object.entries(props)) {
      if (!attributes.has(name) && !/^(data|aria)-[\w-]+$/.test(name))
        throw new Error('Invalid thumbnail attribute.');
      if (name === 'id' || name === 'href') {
        if (!Number.isSafeInteger(value)) throw new Error('Invalid thumbnail reference.');
        attributesForElement[name] = (name === 'href' ? '#' : '') + prefix + value;
      } else attributesForElement[name] = value;
    }
    return createElement(
      tag,
      attributesForElement,
      ...children.map((child, index) => (typeof child === 'string' ? child : paint(child, index))),
    );
  }
  return paint(drawing, 0);
}

export async function previewHomeExample(id: string) {
  if (!Object.hasOwn(sheets, id)) throw new Error('Unknown example project.');
  const raw = await inflateHomeBytes(sheets[id as keyof typeof sheets]);
  const drawing: Drawing = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  return <Thumbnail drawing={drawing} />;
}
