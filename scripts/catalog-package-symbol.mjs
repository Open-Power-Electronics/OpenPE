import { children, child, val } from '../lib/sexpr.ts';

// The catalog detail has already passed the OpenPE CAD reader. For a single
// physical package with disjoint units, keep each complete drawing together
// and translate it on the KiCad grid. Never invent, copy or combine terminals.
export function packageSymbol(detail, id) {
  if (detail.units === 1) return detail.symbol;
  const reject = () => {
    throw Object.assign(
      new Error('Cannot represent this supplier symbol as a single physical package.'),
      { code: 'COMPONENT_SYMBOL_UNAVAILABLE' },
    );
  };
  if (
    !/^JLCPCB:C[1-9]\d*$/.test(id) ||
    detail.id !== id ||
    detail.units < 2 ||
    detail.units > 8 ||
    !Array.isArray(detail.symbol)
  )
    reject();
  const symbol = structuredClone(detail.symbol),
    units = children(symbol, 'symbol');
  if (val(symbol) !== id || units.length !== detail.units) reject();
  const seen = new Set();
  const groups = units.map((unit, i) => {
    if (val(unit) !== id.split(':')[1] + '_' + (i + 1) + '_1') reject();
    const pins = children(unit, 'pin');
    if (!pins.length) reject();
    for (const pin of pins) {
      const number = val(child(pin, 'number'));
      if (!number || seen.has(number)) reject();
      seen.add(number);
    }
    const points = [];
    const walk = (node) => {
      if (['at', 'xy', 'start', 'end', 'mid', 'center'].includes(node[0])) {
        if (
          ![node[1], node[2]].every((x) => Number.isFinite(Number(x)) && Math.abs(Number(x)) < 1000)
        )
          reject();
        points.push(node);
      }
      for (const item of node) if (Array.isArray(item)) walk(item);
    };
    for (const item of unit.slice(2)) {
      if (!['pin', 'text', 'rectangle', 'polyline', 'arc', 'circle'].includes(item[0])) reject();
      walk(item);
    }
    if (!points.length) reject();
    return points;
  });
  const stride = (axis) => {
    let extent = 0;
    for (const group of groups)
      for (const point of group) extent = Math.max(extent, Math.abs(Number(point[axis])));
    return Math.ceil((2 * extent + 7.62) / 2.54) * 2.54;
  };
  const dx = stride(1),
    dy = stride(2);
  for (let i = 1; i < groups.length; i++) {
    for (const point of groups[i]) {
      point[1] = String(Number((Number(point[1]) + dx * (i % 2)).toFixed(6)));
      point[2] = String(Number((Number(point[2]) - dy * Math.floor(i / 2)).toFixed(6)));
    }
    for (const item of units[i].slice(2)) units[0].push(item);
  }
  return symbol.filter((item) => !units.slice(1).includes(item));
}
