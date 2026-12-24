import { compileADQuery as scope } from './altium-query';
import type { BoardZone, CopperLayer, Footprint, PCB, Pad } from './pcb';
import type { Point } from './circuit';

// Project-local, data-only rules. Parsing is shared by import, Source, the
// editing tools and the DRC/fill workers. Never evaluate an AD query as code.
export const AD_KEY = 'OPENPE_ALTIUM_RULES';
export type AdRule = Record<string, string>;
export type TestKind = 'assembly' | 'fabrication';
export type TestSide = 'front' | 'back';
export type AdMetadata = {
  origin: Point;
  units?: 'mm' | 'mil';
  layerLabels?: Record<string, string>;
  parameters?: Record<string, Record<string, string>>;
  differentialPairs?: Record<string, string>;
  routingBlocks?: string[];
  pairs: string[][];
  layerNames: Record<string, string>;
  components: Record<string, { ref: string; height?: number; pinCount: number; family?: string }>;
  testpoints: Record<string, Partial<Record<TestKind, TestSide[]>>>;
  polygons: Record<string, { kind: 'plane' | 'solid' | 'polygon'; name: string }>;
  classes: Record<string, string[]>;
  via: { diameter: number; drill: number; width: number; gap: number };
};
export type AdDocument = AdMetadata & { version: 1; rules: AdRule[] };
export type Target = {
  type?: string;
  net?: string;
  layer?: string;
  ref?: string;
  family?: string;
  pins?: number;
  polygon?: string;
  smd?: boolean;
  name?: string;
  footprint?: string;
  pad?: string;
  pads?: string[];
  shape?: string;
  height?: number;
  width?: number;
  diameter?: number;
  hole?: number;
  length?: number;
  radius?: number;
  rotation?: number;
  xSize?: number;
  ySize?: number;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  locked?: boolean;
  plated?: boolean;
  free?: boolean;
  viaKind?: string;
  layers?: string[];
  startLayer?: string;
  stopLayer?: string;
  pair?: string;
  params?: Record<string, string>;
};
const key = (s: string) => s.trim().toLowerCase();
export const yesAD = (s?: string) => /^(true|yes|1|t)$/i.test(s || '');
export function adMM(text: string | undefined, fallback = 0) {
  if (!text) return fallback;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*(?:mil|mm)?$/i.test(text))
    throw new Error('Invalid AD dimension.');
  const v = parseFloat(text) * (/mm$/i.test(text) ? 1 : 0.0254);
  if (!Number.isFinite(v) || Math.abs(v) > 100000)
    throw new Error('AD dimension outside the supported range.');
  return Number(v.toFixed(6));
}
const handlers: Record<string, string> = {
  unpouredpolygon: 'Zone fill DRC',
  netantennae: 'Open-end DRC',
  silktoboardregionclearance: 'Silkscreen boundary DRC',
  silktosoldermaskclearance: 'Silkscreen aperture DRC',
  fanoutcontrol: 'Fanout tool',
  layerpairs: 'Drill span DRC',
  height: 'Package height DRC',
  assemblytestpoint: 'Assembly probe site checks',
  assemblytestpointusage: 'Assembly probe coverage',
  fabricationtestpoint: 'Fabrication probe site checks',
  fabricationtestpointusage: 'Fabrication probe coverage',
  routingtopology: 'Connection order',
  routingcorners: 'Route construction',
  routinglayers: 'Routing restrictions',
  routingpriority: 'Routing queue',
  planeconnect: 'Plane connections in fill',
  planeclearance: 'Plane clearance in fill',
  polygonconnect: 'Pad connections in fill',
  unroutednet: 'Connectivity DRC',
  shortcircuit: 'Copper short DRC',
  clearance: 'Pair clearance in routing, fill and DRC',
  width: 'Trace width limits and preferred width',
  routingvias: 'Via dimensions and drill limits',
  holesize: 'Drill size limits',
  holetoholeclearance: 'Drill pair distance',
  componentclearance: 'Package pair clearance',
  boardoutlineclearance: 'Copper to board edge',
  silktosilkclearance: 'Silkscreen spacing',
};
function validateRule(r: AdRule) {
  if (
    !r ||
    typeof r !== 'object' ||
    typeof r.RULEKIND !== 'string' ||
    typeof r.NAME !== 'string' ||
    !r.NAME.trim() ||
    r.NAME.length > 160 ||
    !Object.hasOwn(handlers, key(r.RULEKIND))
  )
    throw new Error('Invalid AD rule.');
  if (
    Object.keys(r).length > 512 ||
    Object.values(r).some((v) => typeof v !== 'string' || v.length > 4096)
  )
    throw new Error('Invalid AD rule parameters.');
  if (r.PRIORITY !== undefined && !/^\d{1,6}$/.test(r.PRIORITY))
    throw new Error('Invalid AD rule precedence.');
  if (
    r.ROUTINGPRIORITY !== undefined &&
    (!/^\d+$/.test(r.ROUTINGPRIORITY) || +r.ROUTINGPRIORITY > 100)
  )
    throw new Error('AD routing priority must be between 0 and 100.');
  const type = key(r.RULEKIND);
  if (type === 'routingtopology' && !/^(shortest|horizontal|vertical)$/i.test(r.TOPOLOGY))
    throw new Error('Unsupported AD routing topology.');
  if (type === 'routingcorners' && !/^(45|90)(?:[ -]?degrees?)?$/i.test(r.CORNERSTYLE))
    throw new Error('Unsupported AD corner style.');
  if (
    type === 'fanoutcontrol' &&
    (!/^(auto|inline(?: rows)?|staggered(?: rows)?|towards? ?center)$/i.test(
      r.FANOUTSTYLE || 'Auto',
    ) ||
      !/^(in|out|inthenout|outthenin|alternating)$/i.test(r.FANOUTDIRECTION || 'OutThenIn'))
  )
    throw new Error('Unsupported AD fanout policy.');
  if (type === 'clearance' && !r.GAP) throw new Error('Missing AD polygon clearance.');
  if (type === 'planeclearance' && !r.CLEARANCE) throw new Error('Missing AD plane clearance.');
  if (
    type === 'planeconnect' &&
    (!/^(relief|direct(?:connect)?|no ?connect|none)$/i.test(r.PLANECONNECTSTYLE) ||
      !['2', '4'].includes(r.RELIEFENTRIES || '4'))
  )
    throw new Error('Unsupported plane connection style.');
  if (
    type === 'polygonconnect' &&
    (!/^(relief|direct(?:connect)?|no ?connect|none)$/i.test(r.CONNECTSTYLE) ||
      !['2', '4'].includes(r.RELIEFENTRIES || '4'))
  )
    throw new Error('Unsupported polygon connection style.');
  if (
    type.endsWith('testpointusage') &&
    r.VALID != null &&
    !/^(0|1|2|required|prohibited|invalid|ignore|dontcare)$/i.test(r.VALID)
  )
    throw new Error('Unsupported AD testpoint usage.');
  for (const field of [
    'CLEARANCE',
    'RELIEFAIRGAP',
    'MINHEIGHT',
    'MAXHEIGHT',
    'PREFHEIGHT',
    'MAXSIZE',
    'MINSIZE',
    'PREFEREDSIZE',
    'PREFEREDHOLESIZE',
    'MAXHOLESIZE',
    'MINHOLESIZE',
    'NETANTENNAETOLERANCE',
    'GAP',
    'MINSILKSCREENTOMASKGAP',
    'RELIEFCONDUCTORWIDTH',
    'AIRGAPWIDTH',
    'TESTPOINTGRID',
    'GRIDTOLERANCE',
    'MINSETBACK',
    'MAXSETBACK',
    'VIAGRID',
  ])
    if (r[field] != null && adMM(r[field]) < 0) throw new Error('Negative AD rule limit.');
  if (
    type === 'polygonconnect' &&
    r.POLYGONRELIEFANGLE &&
    !/^(45|90)(?: angle)?$/i.test(r.POLYGONRELIEFANGLE)
  )
    throw new Error('Unsupported relief angle.');
  if (type === 'width' && !r.MINLIMIT && !r.MAXLIMIT && !r.PREFEREDWIDTH && !r.PREFERREDWIDTH)
    throw new Error('Missing track width limits.');
  if (type === 'routingvias' && r.VIASTYLE && !/^through[ -]?hole$/i.test(r.VIASTYLE))
    throw new Error('Only through vias can be routed automatically.');
  if (type === 'clearance' && r.NETSCOPE && !/^(anynet|differentnets|samenet)$/i.test(r.NETSCOPE))
    throw new Error('Unsupported clearance net relationship.');
  for (const field of [
    'MINLIMIT',
    'MAXLIMIT',
    'PREFEREDWIDTH',
    'PREFERREDWIDTH',
    'WIDTH',
    'HOLEWIDTH',
    'MINWIDTH',
    'MAXWIDTH',
    'MINHOLEWIDTH',
    'MAXHOLEWIDTH',
  ])
    if (r[field] != null && adMM(r[field]) < 0) throw new Error('Negative AD dimension.');
  const first = scope(r.SCOPE1EXPRESSION || 'All'),
    second = scope(r.SCOPE2EXPRESSION || 'All');
  return { r, first, second };
}
export function compileAltiumRules(source: AdRule[], metadata: AdMetadata) {
  const routingBlocks: string[] = [];
  const accepted: AdRule[] = [],
    matches: { index: number; handler: string }[] = [],
    warnings: string[] = [];
  for (const [index, rule] of source.entries()) {
    const type = key(rule.RULEKIND ?? '');
    if (rule.ENABLED != null && !yesAD(rule.ENABLED)) continue;
    if (!Object.hasOwn(handlers, type)) {
      const hasScope = [rule.SCOPE1EXPRESSION, rule.SCOPE2EXPRESSION].some(
        (s) => s?.trim() && !/^all$/i.test(s.trim()),
      );
      if (
        hasScope ||
        ![
          'soldermaskexpansion',
          'pastemaskexpansion',
          'minimumsoldermasksliver',
          'diffpairsrouting',
        ].includes(type)
      ) {
        const message =
          (rule.NAME || rule.RULEKIND || 'AD rule') + ': unsupported AD rule or scope.';
        warnings.push(message);
        if (/routing|clearance|annular|via|width|length|impedance|differential/i.test(type))
          routingBlocks.push(message);
      }
      continue;
    }
    const r = Object.fromEntries(
      Object.entries(rule).filter(
        ([name]) =>
          ![
            'COMMENT',
            'TYPEID',
            'UNIQUEID',
            'SELECTION',
            'LAYER',
            'LOCKED',
            'POLYGONOUTLINE',
            'USERROUTED',
            'KEEPOUT',
            'UNIONINDEX',
            'DEFINEDBYLOGICALDOCUMENT',
            'OBJECTCLEARANCES',
          ].includes(name),
      ),
    );
    r.NAME ||= r.RULEKIND;
    try {
      validateRule(r);
      if (type === 'clearance' && rule.OBJECTCLEARANCES)
        throw new Error('Per-object clearance matrices are not supported.');
      accepted.push(r);
      matches.push({ index, handler: handlers[type] });
    } catch (e) {
      const reason = r.NAME + ': ' + (e as Error).message;
      warnings.push(reason);
      if (
        /^(?:routing|clearance|width|holesize|layerpairs|shortcircuit|polygonconnect|plane)/.test(
          type,
        )
      )
        routingBlocks.push(reason);
    }
  }
  const doc: AdDocument = {
    ...metadata,
    version: 1,
    rules: accepted,
    ...(routingBlocks.length ? { routingBlocks } : {}),
  };
  return { encoded: encodeAD(doc), matches, warnings };
}
export function encodeAD(doc: AdDocument) {
  const text = JSON.stringify(doc);
  if (text.length > 1000000) throw new Error('Altium rule metadata exceeds 1 MB.');
  return text;
}
export type AdRules = ReturnType<typeof decodeAD>;
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
export function decodeAD(bytes: string) {
  if (typeof bytes !== 'string' || bytes.length > 1000000)
    throw new Error('Invalid AD rule metadata.');
  const doc: AdDocument = JSON.parse(bytes);
  const invalid = () => {
    throw new Error('Malformed OpenPE Altium rules in project settings.');
  };
  if (
    !doc ||
    doc.version !== 1 ||
    !Array.isArray(doc.rules) ||
    doc.rules.length > 512 ||
    ![
      doc.components,
      doc.testpoints,
      doc.polygons,
      doc.layerNames,
      doc.classes,
      doc.origin,
      doc.via,
    ].every(record) ||
    !Array.isArray(doc.pairs) ||
    doc.pairs.some(
      (pair) =>
        !Array.isArray(pair) || pair.length !== 2 || pair.some((k) => typeof k !== 'string'),
    ) ||
    ![doc.origin.x, doc.origin.y].every(Number.isFinite) ||
    ![doc.via.width, doc.via.diameter, doc.via.drill, doc.via.gap].every(
      (v) => Number.isFinite(v) && v >= 0 && v <= 1000,
    )
  )
    invalid();
  if (doc.units != null && !['mil', 'mm'].includes(doc.units)) invalid();
  if (
    doc.routingBlocks != null &&
    (!Array.isArray(doc.routingBlocks) || doc.routingBlocks.some((v) => typeof v !== 'string'))
  )
    invalid();
  const strings = (map: unknown) =>
    record(map) && Object.values(map).every((s) => typeof s === 'string');
  if (
    (doc.layerLabels != null && !strings(doc.layerLabels)) ||
    (doc.differentialPairs != null && !strings(doc.differentialPairs)) ||
    (doc.parameters != null &&
      (!record(doc.parameters) || !Object.values(doc.parameters).every(strings)))
  )
    invalid();
  for (const m of Object.values(doc.components))
    if (
      !m ||
      typeof m.ref !== 'string' ||
      (m.height != null && (!Number.isFinite(m.height) || m.height < 0)) ||
      !Number.isSafeInteger(m.pinCount) ||
      (m.family != null && typeof m.family !== 'string')
    )
      invalid();
  for (const z of Object.values(doc.polygons))
    if (!z || typeof z.name !== 'string' || !['plane', 'solid', 'polygon'].includes(z.kind))
      invalid();
  for (const group of Object.values(doc.classes))
    if (!Array.isArray(group) || group.some((v) => typeof v !== 'string')) invalid();
  for (const v of Object.values(doc.layerNames)) if (typeof v !== 'string') invalid();
  for (const sides of Object.values(doc.testpoints))
    if (
      !record(sides) ||
      Object.entries(sides).some(
        ([k, v]) =>
          !['assembly', 'fabrication'].includes(k) ||
          !Array.isArray(v) ||
          v.some((s) => s !== 'front' && s !== 'back'),
      )
    )
      invalid();
  const table = new Map<string, ReturnType<typeof validateRule>[]>();
  for (const rule of doc.rules) {
    const parsed = validateRule(rule);
    if (rule.ENABLED != null && !yesAD(rule.ENABLED)) continue;
    const k = key(rule.RULEKIND);
    if (!table.has(k)) table.set(k, []);
    table.get(k)!.push(parsed);
  }
  for (const items of table.values())
    items.sort((a, b) => +(a.r.PRIORITY || 1) - +(b.r.PRIORITY || 1));
  const enrich = (t: Target): Target => {
    const pair = t.net && doc.differentialPairs?.[key(t.net)];
    return pair ? { ...t, pair } : t;
  };
  return {
    doc,
    maxGap: Math.max(0, ...(table.get('clearance') ?? []).map(({ r }) => adMM(r.GAP))),
    maximum: (kind: string, field = 'GAP') =>
      Math.max(0, ...(table.get(key(kind)) ?? []).map(({ r }) => adMM(r[field]))),
    has: (type: string) => table.has(key(type)),
    find(type: string, t: Target = {}, other?: Target) {
      const a = enrich(t),
        b = other ? enrich(other) : a;
      return table.get(key(type))?.find(({ r, first, second }) => {
        if (other && r.NETSCOPE) {
          if (/^differentnets$/i.test(r.NETSCOPE) && a.net && a.net === b.net) return false;
          if (/^samenet$/i.test(r.NETSCOPE) && (!a.net || a.net !== b.net)) return false;
        }
        return (first(a, doc) && second(b, doc)) || (!!other && first(b, doc) && second(a, doc));
      })?.r;
    },
  };
}
export function adRulesFor(source?: string) {
  if (!source || !source.includes(AD_KEY)) return undefined;
  const data = JSON.parse(source).text_variables?.[AD_KEY];
  return data == null ? undefined : decodeAD(data);
}
export function adTarget(board: PCB, netId: string | null, layer?: string, type = 'net'): Target {
  return { type, net: board.nets.find((n) => n.id === netId)?.name, layer };
}
export function adFootprintTarget(rules: AdRules, fp: Footprint): Target {
  const m = rules.doc.components[fp.id];
  const family = m?.family || /BGA|LCC|SOIC|QFP|QFN|SOP/i.exec(fp.libraryId)?.[0];
  return {
    type: 'component',
    ref: fp.reference || m?.ref,
    family,
    height: m?.height,
    footprint: fp.libraryId.replace(/^AD:/i, ''),
    rotation: fp.rotation,
    locked: !!fp.locked,
    pads: fp.pads.map((p) => p.number),
    smd: fp.pads.some((p) => p.type === 'smd') && !fp.pads.some((p) => p.type === 'thru_hole'),
    params: rules.doc.parameters?.[fp.id],
    ...adCoordinates(rules, fp),
    pins: m?.pinCount ?? fp.pads.length,
    layer: fp.side === 'front' ? 'F.Cu' : 'B.Cu',
  };
}
export function adLayerAllowed(
  rules: AdRules | undefined,
  board: PCB,
  netId: string,
  layer: CopperLayer,
) {
  const r = rules?.find('RoutingLayers', adTarget(board, netId, layer, 'track'));
  if (!rules) return true;
  const source = rules.doc.layerNames[layer] ?? layer;
  const name = layer === 'F.Cu' ? 'TOP' : layer === 'B.Cu' ? 'BOTTOM' : source;
  if (/^plane\d+$/i.test(name)) return false;
  if (!r) return true;
  const normalized = (v: string) =>
    v.replace(/_V5$/i, '').replace(/\s|_/g, '').replace(/layer/i, '').toLowerCase();
  const found = Object.keys(r).find((k) => normalized(k) === normalized(name));
  return found === undefined || yesAD(r[found]);
}
export function adZoneSettings(
  rules: AdRules | undefined,
  board: PCB,
  z: BoardZone,
  land?: Target,
) {
  const meta = rules?.doc.polygons[z.id];
  if (!rules || z.keepout || !z.netId || !z.layer.endsWith('.Cu') || meta?.kind === 'solid')
    return undefined;
  const target = { ...adTarget(board, z.netId, z.layer, 'polygon'), polygon: meta?.name ?? '' };
  const plane = meta
    ? meta.kind === 'plane'
    : /^plane\d+$/i.test(rules.doc.layerNames[z.layer] ?? '');
  const clearance = rules.find(plane ? 'PlaneClearance' : 'Clearance', target, { type: 'copper' });
  const connect = rules.find(
    plane ? 'PlaneConnect' : 'PolygonConnect',
    target,
    land ? { ...land, layer: z.layer } : { ...target, type: 'pad' },
  );
  if (!clearance && !connect) return undefined;
  const next = { ...z };
  if (clearance) next.clearance = adMM(plane ? clearance.CLEARANCE : clearance.GAP);
  if (connect) {
    const style = plane ? connect.PLANECONNECTSTYLE : connect.CONNECTSTYLE;
    if (/^direct/i.test(style)) next.padConnection = 'yes';
    else if (/^relief/i.test(style)) delete next.padConnection;
    else next.padConnection = 'no';
    next.thermalGap = adMM(plane ? connect.RELIEFAIRGAP : connect.AIRGAPWIDTH, z.thermalGap);
    next.thermalBridge = adMM(connect.RELIEFCONDUCTORWIDTH, z.thermalBridge);
  }
  return { zone: next, connect, clearance };
}
export function adCoordinates(rules: AdRules, p: Point) {
  return { x: p.x - rules.doc.origin.x, y: rules.doc.origin.y - p.y };
}
export function adPadTarget(
  rules: AdRules,
  board: PCB,
  fp: Footprint,
  p: Pad,
  layer?: string,
): Target {
  const { x, y } = p,
    rad = (-fp.rotation * Math.PI) / 180;
  const at = {
    x: fp.x + x * Math.cos(rad) - y * Math.sin(rad),
    y: fp.y + x * Math.sin(rad) + y * Math.cos(rad),
  };
  const layers =
    p.layers?.includes('*.Cu') || (!p.layers && p.type !== 'smd')
      ? board.layers
      : (p.layers?.filter((l) => l.endsWith('.Cu')) ?? [fp.side === 'front' ? 'F.Cu' : 'B.Cu']);
  return {
    ...adFootprintTarget(rules, fp),
    ...adTarget(board, p.netId, layer ?? layers[0], 'pad'),
    ...adCoordinates(rules, at),
    pad: p.number,
    smd: p.type === 'smd',
    plated: p.type === 'thru_hole',
    shape: p.shape,
    xSize: p.size.x,
    ySize: p.size.y,
    width: p.size.x,
    hole: p.drill ?? 0,
    diameter: Math.min(p.size.x, p.size.y),
    layers,
    rotation: p.rotation + fp.rotation,
    locked: !!(p.locked || fp.locked),
  };
}
export function adTrackTarget(rules: AdRules, board: PCB, t: PCB['tracks'][number]): Target {
  const a = adCoordinates(rules, t.start),
    b = adCoordinates(rules, t.end);
  return {
    ...adTarget(board, t.netId, t.layer, 'mid' in t ? 'arc' : 'track'),
    ...a,
    x2: b.x,
    y2: b.y,
    width: t.width,
    locked: !!t.locked,
    length: Math.hypot(a.x - b.x, a.y - b.y),
  };
}
export function adViaTarget(
  rules: AdRules,
  board: PCB,
  v: PCB['vias'][number],
  layer?: string,
): Target {
  const startLayer = v.span?.start ?? 'F.Cu',
    stopLayer = v.span?.end ?? 'B.Cu';
  return {
    ...adTarget(board, v.netId, layer ?? startLayer, 'via'),
    ...adCoordinates(rules, v),
    hole: v.drill,
    diameter: v.diameter,
    startLayer,
    stopLayer,
    layers: board.layers.slice(
      board.layers.indexOf(startLayer),
      board.layers.indexOf(stopLayer) + 1,
    ),
    viaKind: v.span?.kind ?? 'through',
    locked: !!v.locked,
    free: !!v.free,
  };
}
export function adCopperTarget(rules: AdRules, board: PCB, z: BoardZone): Target {
  const m = rules.doc.polygons[z.id];
  const solid = m?.kind === 'solid';
  return {
    ...adTarget(board, z.netId, z.layer, solid ? 'region' : 'polygon'),
    polygon: solid ? undefined : (m?.name ?? ''),
    locked: !!z.locked,
  };
}
export function adGap(rules: AdRules | undefined, left: Target, right: Target) {
  const r = rules?.find('Clearance', left, right);
  return { rule: r, gap: adMM(r?.GAP) };
}
export function adTrackLimits(rules: AdRules, t: Target) {
  const r = rules.find('Width', t);
  const code = rules.doc.layerNames[t.layer ?? ''] ?? t.layer;
  const part =
    code === 'TOP' || code === 'F.Cu'
      ? 'TOPLAYER'
      : code === 'BOTTOM' || code === 'B.Cu'
        ? 'BOTTOMLAYER'
        : code?.replace(/^MID(\d+)$/, 'MIDLAYER$1');
  const field = (k: string) => r?.[part + '_' + k];
  const min = adMM(field('MINWIDTH') || r?.MINLIMIT, 0.05),
    max = adMM(field('MAXWIDTH') || r?.MAXLIMIT, 20);
  const suggested = adMM(
    field('PREFWIDTH') || field('MRWIDTH') || r?.PREFEREDWIDTH || r?.PREFERREDWIDTH,
    rules.doc.via.width,
  );
  const width = Math.min(max, Math.max(min, suggested));
  return { r, min, max, width };
}
export function adViaLimits(rules: AdRules, t: Target) {
  const r = rules.find('RoutingVias', t);
  const hole = rules.find('HoleSize', t);
  const min = adMM(r?.MINWIDTH),
    max = adMM(r?.MAXWIDTH, 20);
  const minHole = Math.max(adMM(r?.MINHOLEWIDTH), adMM(hole?.MINLIMIT)),
    maxHole = Math.min(adMM(r?.MAXHOLEWIDTH, 20), adMM(hole?.MAXLIMIT, 20));
  const diameter = Math.max(min, Math.min(max, adMM(r?.WIDTH, rules.doc.via.diameter)));
  const drill = Math.max(minHole, Math.min(maxHole, adMM(r?.HOLEWIDTH, rules.doc.via.drill)));
  return { r, hole, min, max, minHole, maxHole, diameter, drill };
}
export function adDimensions(rules: AdRules, board: PCB, netId: string, layer: CopperLayer) {
  const t = adTarget(board, netId, layer, 'track');
  const { width, min, max } = adTrackLimits(rules, t);
  const v = adViaLimits(rules, { ...t, type: 'via', startLayer: 'F.Cu', stopLayer: 'B.Cu' });
  if (min > max || width < 0.05 || width > 20)
    throw new Error('The AD width range is incompatible with routing on ' + layer + '.');
  return {
    width,
    diameter: v.diameter,
    drill: v.drill,
    clearance: Math.max(0.05, rules.doc.via.gap),
    ad: rules,
  };
}
export function adCheckRouteSize(
  rules: AdRules,
  board: PCB,
  netId: string,
  layer: CopperLayer,
  width: number,
  via?: { diameter: number; drill: number },
) {
  if (!adLayerAllowed(rules, board, netId, layer))
    throw new Error('Routing layer disallowed by AD rules.');
  const t = { ...adTarget(board, netId, layer, 'track'), width };
  const limits = adTrackLimits(rules, t);
  if (width < limits.min - 1e-6 || width > limits.max + 1e-6)
    throw new Error('Track width violates ' + (limits.r?.NAME ?? 'routing limits') + '.');
  if (via) adCheckViaSize(rules, board, netId, via);
}
export function adCheckViaSize(
  rules: AdRules,
  board: PCB,
  netId: string,
  via: { diameter: number; drill: number },
) {
  const t = {
    ...adTarget(board, netId, 'F.Cu', 'via'),
    diameter: via.diameter,
    hole: via.drill,
    startLayer: 'F.Cu',
    stopLayer: 'B.Cu',
  };
  const v = adViaLimits(rules, t);
  if (
    via.diameter < v.min - 1e-6 ||
    via.diameter > v.max + 1e-6 ||
    via.drill < v.minHole - 1e-6 ||
    via.drill > v.maxHole + 1e-6 ||
    via.drill >= via.diameter
  )
    throw new Error(
      'Via dimensions violate ' + (v.r?.NAME ?? v.hole?.NAME ?? 'drill limits') + '.',
    );
  if (
    yesAD(rules.find('LayerPairs', t)?.ENFORCE) &&
    !rules.doc.pairs.some((p) => p.includes('F.Cu') && p.includes('B.Cu'))
  )
    throw new Error('Through vias are not permitted by AD drill pairs.');
}
