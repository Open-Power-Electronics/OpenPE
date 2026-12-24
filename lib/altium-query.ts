import type { AdMetadata, Target } from './altium-rules';

// The evaluator accepts data only. Tokens, recursive depth and wildcard
// work are bounded independently of the number of objects on the board.
type Value = string | number | boolean | undefined;
type Env = { target: Target; metadata: AdMetadata; unit: number };
type Expression = (env: Env) => Value;
type Token = { kind: 'number' | 'text' | 'word' | 'operator'; value: string; position: number };
const key = (value: string) => value.toLowerCase();
function lex(input: string) {
  if (input.length > 4096) throw new Error('AD scope exceeds 4096 characters.');
  const tokens: Token[] = [];
  const token =
    /\s+|'(?:''|[^'])*'|"(?:[^"]|"")*"|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:\s*(?:mils?|mm|inch|um)\b)?|[a-z_][a-z_0-9]*|<>|!=|==|<=|>=|&&|\|\||[(),=<>!+*/\-]/giy;
  let pos = 0;
  while (pos < input.length) {
    const m = token.exec(input);
    if (!m) throw new Error('Unknown AD token at column ' + (pos + 1) + '.');
    const raw = m[0],
      position = pos + 1;
    pos = token.lastIndex;
    if (!raw.trim()) continue;
    const char = raw[0];
    if (char === "'" || char === '"')
      tokens.push({
        kind: 'text',
        value: raw.slice(1, -1).replaceAll(char + char, char),
        position,
      });
    else
      tokens.push({
        kind: /^[a-z_]/i.test(raw) ? 'word' : /^[.\d]/.test(raw) ? 'number' : 'operator',
        value: key(raw),
        position,
      });
    if (tokens.length > 512) throw new Error('AD scope exceeds 512 tokens.');
  }
  return tokens;
}
function wildcard(value: string, pattern: string) {
  const s = key(value),
    p = key(pattern);
  if (!/[?*]/.test(p)) return s === p;
  let i = 0,
    j = 0,
    star = -1,
    retry = 0;
  for (let work = 0; i < s.length; work++) {
    if (work > 32768) throw new Error('AD wildcard exceeds the matching limit.');
    if (p[j] === '*') {
      star = j++;
      retry = i;
    } else if (p[j] === '?' || p[j] === s[i]) {
      i++;
      j++;
    } else if (star >= 0) {
      i = ++retry;
      j = star + 1;
    } else return false;
  }
  while (p[j] === '*') j++;
  return j === p.length;
}
const normalized = (s: string) => key(s).replace(/[\s._-]/g, '');
function onLayer(m: AdMetadata, layer: string | undefined, name: string) {
  if (!layer) return false;
  const code = m.layerNames[layer] || layer;
  const aliases = [layer, code, m.layerLabels?.[layer] ?? ''];
  if (layer === 'F.Cu') aliases.push('Top', 'Top Layer');
  if (layer === 'B.Cu') aliases.push('Bottom', 'Bottom Layer');
  if (/^mid\d+$/i.test(code)) aliases.push('Mid Layer ' + code.slice(3));
  if (/^plane\d+$/i.test(code)) aliases.push('Internal Plane ' + code.slice(5));
  const side = layer[0] === 'F' ? 'Top' : 'Bottom';
  if (layer.endsWith('.SilkS')) aliases.push(side + ' Overlay');
  if (layer.endsWith('.Mask')) aliases.push(side + ' Solder');
  if (layer.endsWith('.Paste')) aliases.push(side + ' Paste');
  return aliases.some((s) => s && wildcard(normalized(s), normalized(name)));
}
const bool = (v: Value) =>
  v === undefined
    ? undefined
    : typeof v === 'boolean'
      ? v
      : typeof v === 'number'
        ? v !== 0
        : undefined;
const neg = (v: Value) => (bool(v) === undefined ? undefined : !v);
const types: Record<string, string> = {
  ispad: 'pad',
  isvia: 'via',
  istrack: 'track',
  isarc: 'arc',
  iscomponent: 'component',
  istext: 'text',
  isstring: 'text',
  ispolygon: 'polygon',
  ispolygonpour: 'polygon',
  isregion: 'region',
  isfill: 'fill',
  isnet: 'net',
  isline: 'track',
};
const fields: Record<string, keyof Target> = {
  net: 'net',
  netname: 'net',
  component: 'ref',
  componentname: 'ref',
  componentdesignator: 'ref',
  compdesignator: 'ref',
  footprint: 'footprint',
  footprintname: 'footprint',
  componentfootprint: 'footprint',
  pattern: 'footprint',
  padname: 'pad',
  padnumber: 'pad',
  paddesignator: 'pad',
  padshape: 'shape',
  polygonname: 'polygon',
  name: 'name',
  objectkind: 'type',
  objecttype: 'type',
  comppincount: 'pins',
  pincount: 'pins',
  rotation: 'rotation',
  startlayer: 'startLayer',
  stoplayer: 'stopLayer',
  endlayer: 'stopLayer',
  layer: 'layer',
  layername: 'layer',
  width: 'width',
  trackwidth: 'width',
  tracelength: 'length',
  length: 'length',
  arcradius: 'radius',
  padradius: 'radius',
  height: 'height',
  componentheight: 'height',
  viaholesize: 'hole',
  holesize: 'hole',
  holediameter: 'hole',
  viadiameter: 'diameter',
  viadimension: 'diameter',
  diameter: 'diameter',
  padxsize: 'xSize',
  padysize: 'ySize',
  xsize: 'xSize',
  ysize: 'ySize',
  x: 'x',
  y: 'y',
  x1: 'x',
  y1: 'y',
  x2: 'x2',
  y2: 'y2',
};
const dimensional = new Set([
  'width',
  'length',
  'radius',
  'height',
  'hole',
  'diameter',
  'xSize',
  'ySize',
  'x',
  'y',
  'x2',
  'y2',
]);
function identifier(name: string): Expression {
  if (name === 'all' || name === 'true') return () => true;
  if (name === 'false' || name === 'none') return () => false;
  if (Object.hasOwn(types, name)) return ({ target: t }) => t.type === types[name];
  if (Object.hasOwn(fields, name)) {
    const field = fields[name];
    return ({ target: t, unit }) => {
      const value = t[field];
      if (typeof value === 'number') return dimensional.has(field) ? value / unit : value;
      if (typeof value === 'string') return value;
      if (field === 'name') return t.pad ?? t.ref ?? t.net;
      return undefined;
    };
  }
  switch (name) {
    case 'isbga':
    case 'islcc':
    case 'issoic':
    case 'isqfp':
    case 'isqfn':
    case 'issop':
      return ({ target: t }) => key(t.family ?? '') === name.slice(2);
    case 'inpolygon':
      return ({ target: t }) => t.polygon !== undefined;
    case 'issmdpad':
      return ({ target: t }) => t.type === 'pad' && t.smd === true;
    case 'isthrupad':
    case 'isthroughholepad':
      return ({ target: t }) => t.type === 'pad' && t.smd === false;
    case 'issmdcomponent':
      return ({ target: t }) => t.type === 'component' && t.smd === true;
    case 'isplated':
    case 'plated':
      return ({ target: t }) => t.plated;
    case 'islocked':
    case 'locked':
      return ({ target: t }) => t.locked;
    case 'isconnected':
    case 'hasnet':
      return ({ target: t }) => !!t.net;
    case 'isfreepad':
      return ({ target: t }) => t.type === 'pad' && !t.ref;
    case 'isroutingvia':
      return ({ target: t }) => t.type === 'via' && !t.free;
    case 'isblindvia':
    case 'isburiedvia':
    case 'ismicrovia':
    case 'isthroughvia':
      return ({ target: t }) =>
        t.type === 'via' && name === 'is' + (t.viaKind ?? 'through') + 'via';
    case 'ismultilayer':
      return ({ target: t }) => !!t.layers && t.layers.length > 1;
    case 'issignallayer':
      return ({ target: t, metadata: m }) =>
        !!t.layer && t.layer.endsWith('.Cu') && !/^plane/i.test(m.layerNames[t.layer] ?? '');
    case 'isplanelayer':
      return ({ target: t, metadata: m }) =>
        !!t.layer && /^plane/i.test(m.layerNames[t.layer] ?? '');
    case 'istoplayer':
    case 'ontoplayer':
      return ({ target: t }) => t.layer === 'F.Cu';
    case 'isbottomlayer':
    case 'onbottomlayer':
      return ({ target: t }) => t.layer === 'B.Cu';
    case 'iscomponentprimitive':
      return ({ target: t }) => !!t.ref && t.type !== 'component';
    case 'isdifferentialpair':
      return ({ target: t }) => !!t.pair;
    default:
      throw new Error('Unsupported AD field or predicate: ' + name);
  }
}
function call(name: string, args: Expression[]): Expression {
  function count(n: number) {
    if (args.length !== n) throw new Error('Invalid argument count for ' + name + '.');
  }
  if (name === 'hasparameter' && args.length === 2) {
    return (env) => {
      const k = args[0](env),
        v = args[1](env);
      if (typeof k !== 'string' || typeof v !== 'string') return undefined;
      const value = env.target.params?.[key(k)];
      return typeof value === 'string' && wildcard(value, v);
    };
  }
  if (name === 'insidearea' || name === 'withinarea') {
    count(4);
    return (env) => {
      const [a, b, c, d] = args.map((f) => f(env)),
        { x, y } = env.target;
      if (
        x === undefined ||
        y === undefined ||
        typeof a !== 'number' ||
        typeof b !== 'number' ||
        typeof c !== 'number' ||
        typeof d !== 'number'
      )
        return undefined;
      return (
        x / env.unit >= Math.min(a, c) &&
        x / env.unit <= Math.max(a, c) &&
        y / env.unit >= Math.min(b, d) &&
        y / env.unit <= Math.max(b, d)
      );
    };
  }
  count(1);
  const fn = args[0];
  if (['asmm', 'asmils', 'asmil', 'abs', 'round', 'sqrt', 'trunc'].includes(name)) {
    return (env) => {
      const v = fn(env);
      if (typeof v !== 'number') return undefined;
      switch (name) {
        case 'asmm':
          return v * env.unit;
        case 'asmil':
        case 'asmils':
          return (v * env.unit) / 0.0254;
        case 'abs':
          return Math.abs(v);
        case 'round':
          return Math.round(v);
        case 'trunc':
          return Math.trunc(v);
        case 'sqrt':
          return v >= 0 ? Math.sqrt(v) : undefined;
      }
    };
  }
  const fields = [
    'innet',
    'innetclass',
    'incomponent',
    'incomponentclass',
    'onlayer',
    'existsonlayer',
    'innamedpolygon',
    'hasfootprint',
    'haspad',
    'inpadclass',
    'indifferentialpair',
    'indifferentialpairclass',
    'hasparameter',
    'getparameter',
    'parameter',
    'lowercase',
    'uppercase',
    'length',
    'inlayerclass',
  ];
  if (!fields.includes(name)) throw new Error('Unsupported AD query function: ' + name);
  return (env) => {
    const a = fn(env);
    if (typeof a !== 'string') return undefined;
    const t = env.target,
      m = env.metadata;
    const matches = (v?: string) => v != null && wildcard(v, a);
    const member = (type: string, v?: string) =>
      v !== undefined && !!m.classes[type + ':' + key(a)]?.includes(key(v));
    switch (name) {
      case 'innet':
        return matches(t.net);
      case 'innetclass':
        return member('net', t.net);
      case 'incomponent':
        return matches(t.ref);
      case 'incomponentclass':
        return member('component', t.ref);
      case 'inpadclass':
        return member('pad', t.pad) || member('pad', t.ref + '-' + t.pad);
      case 'inlayerclass':
        return member('layer', t.layer) || member('layer', m.layerNames[t.layer ?? '']);
      case 'indifferentialpair':
        return matches(t.pair);
      case 'indifferentialpairclass':
        return member('pair', t.pair);
      case 'onlayer':
        return onLayer(m, t.layer, a);
      case 'existsonlayer':
        return (t.layers ?? [t.layer]).some((l) => onLayer(m, l, a));
      case 'innamedpolygon':
        return matches(t.polygon);
      case 'hasfootprint':
        return matches(t.footprint);
      case 'haspad':
        return matches(t.pad) || !!t.pads?.some(matches);
      case 'hasparameter':
        return typeof t.params?.[key(a)] === 'string';
      case 'getparameter':
      case 'parameter': {
        const v = t.params?.[key(a)];
        return typeof v === 'string' ? v : undefined;
      }
      case 'uppercase':
        return a.toUpperCase();
      case 'lowercase':
        return a.toLowerCase();
      case 'length':
        return a.length;
    }
  };
}
function compare(a: Value, b: Value, op: string): boolean | undefined {
  if (a === undefined || b === undefined) return undefined;
  if (op === 'like')
    return typeof a === 'string' && typeof b === 'string' ? wildcard(a, b) : undefined;
  let delta: number;
  if (typeof a === 'number' && typeof b === 'number') delta = Math.abs(a - b) < 1e-8 ? 0 : a - b;
  else if (typeof a === 'string' && typeof b === 'string')
    delta = key(a) === key(b) ? 0 : key(a) < key(b) ? -1 : 1;
  else if (typeof a === 'boolean' && typeof b === 'boolean') delta = Number(a) - Number(b);
  else return undefined;
  switch (op) {
    case '=':
    case '==':
      return delta === 0;
    case '!=':
    case '<>':
      return delta !== 0;
    case '<':
      return delta < 0;
    case '<=':
      return delta <= 0;
    case '>':
      return delta > 0;
    case '>=':
      return delta >= 0;
  }
}
export function compileADQuery(input: string) {
  const tokens = lex(input);
  let i = 0,
    depth = 0;
  const err = () =>
    new Error('Invalid AD expression at column ' + (tokens[i]?.position ?? input.length + 1) + '.');
  const peek = (...list: string[]) =>
    tokens[i] && tokens[i].kind !== 'text' && list.includes(tokens[i].value);
  const take = (...list: string[]) => (peek(...list) ? tokens[i++].value : '');
  const expect = (s: string) => {
    if (!take(s)) throw err();
  };
  function list(): Expression[] {
    const parts: Expression[] = [];
    if (!take(')')) {
      do {
        parts.push(expression());
      } while (take(','));
      expect(')');
    }
    return parts;
  }
  function primary(): Expression {
    if (take('(')) {
      const node = expression();
      expect(')');
      return node;
    }
    const v = tokens[i++];
    if (!v) throw err();
    if (v.kind === 'text') return () => v.value;
    if (v.kind === 'number') {
      const value = parseFloat(v.value),
        suffix = /[a-z]+$/.exec(v.value)?.[0];
      if (!Number.isFinite(value) || value > 1e12) throw err();
      const scale =
        suffix === 'mm' ? 1 : suffix === 'um' ? 0.001 : suffix?.startsWith('in') ? 25.4 : 0.0254;
      return (env) => (suffix ? (value * scale) / env.unit : value);
    }
    if (v.kind !== 'word') throw err();
    if (take('(')) return call(v.value, list());
    return identifier(v.value);
  }
  function unary(): Expression {
    const sign = take('+', '-');
    const node = primary();
    if (!sign) return node;
    return (env) => {
      const v = node(env);
      return typeof v === 'number' ? (sign === '-' ? -v : v) : undefined;
    };
  }
  function arithmetic(level: number): Expression {
    if (!level) return unary();
    const ops = level === 1 ? ['*', '/', 'div', 'mod'] : ['+', '-'];
    let left = arithmetic(level - 1);
    while (peek(...ops)) {
      const op = take(...ops),
        a = left,
        b = arithmetic(level - 1);
      left = (env) => {
        const x = a(env),
          y = b(env);
        if (
          typeof x !== 'number' ||
          typeof y !== 'number' ||
          (y === 0 && ['/', 'div', 'mod'].includes(op))
        )
          return undefined;
        const v =
          op === '*'
            ? x * y
            : op === '/'
              ? x / y
              : op === 'div'
                ? Math.trunc(x / y)
                : op === 'mod'
                  ? x % y
                  : op === '+'
                    ? x + y
                    : x - y;
        return Number.isFinite(v) ? v : undefined;
      };
    }
    return left;
  }
  function predicate(): Expression {
    let inverse = false;
    while (take('not', '!')) inverse = !inverse;
    const start = i,
      lhs = arithmetic(2);
    const field = tokens[start]?.value;
    if (take('not')) {
      inverse = !inverse;
      if (!peek('between', 'in', 'like')) throw err();
    }
    const op = take('=', '==', '<>', '!=', '<', '>', '<=', '>=', 'like', 'between', 'in');
    let evalNode = lhs;
    if (op === 'in') {
      expect('(');
      const options = list();
      if (!options.length) throw err();
      evalNode = (env) => {
        const v = lhs(env);
        if (v === undefined) return undefined;
        return options.some((f) => compare(v, f(env), '='));
      };
    } else if (op === 'between') {
      const lo = arithmetic(2);
      expect('and');
      const hi = arithmetic(2);
      evalNode = (env) => {
        const v = lhs(env);
        return compare(v, lo(env), '>=') && compare(v, hi(env), '<=');
      };
    } else if (op) {
      const rhs = arithmetic(2);
      evalNode = (env) => {
        const a = lhs(env),
          b = rhs(env);
        if (
          ['layer', 'layername', 'startlayer', 'stoplayer', 'endlayer'].includes(field) &&
          typeof a === 'string' &&
          typeof b === 'string' &&
          ['=', '==', '!=', '<>', 'like'].includes(op)
        )
          return onLayer(env.metadata, a, b) !== ['!=', '<>'].includes(op);
        return compare(a, b, op);
      };
    }
    return inverse ? (env) => neg(evalNode(env)) : evalNode;
  }
  function expression(level = 3): Expression {
    if (!level) return predicate();
    if (++depth > 96) throw new Error('AD query nesting limit exceeded.');
    const ops = level === 1 ? ['and', '&&'] : level === 2 ? ['xor'] : ['or', '||'];
    let result = expression(level - 1);
    while (take(...ops)) {
      const l = result,
        r = expression(level - 1);
      result = (env) => {
        const a = bool(l(env));
        if ((level === 1 && a === false) || (level === 3 && a === true)) return a;
        const b = bool(r(env));
        if ((level === 1 && b === false) || (level === 3 && b === true)) return b;
        if (a === undefined || b === undefined) return undefined;
        return level === 1 ? a && b : level === 2 ? a !== b : a || b;
      };
    }
    depth--;
    return result;
  }
  if (!tokens.length) throw err();
  const node = expression();
  if (i !== tokens.length) throw err();
  return (target: Target, metadata: AdMetadata) =>
    node({ target, metadata, unit: metadata.units === 'mm' ? 1 : 0.0254 }) === true;
}
