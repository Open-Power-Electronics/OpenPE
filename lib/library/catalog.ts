import { child, children, num, val, quote, parseSExpr, type SExpr } from '../kicad/sexpr';
import { type Circuit, type Part, snap, uid } from '../circuit';
import { isOwnedProjectNode } from '../project/immutable';
import { emptyBounds, includePoint } from '../point-bounds';
import { commonSymbolMatches } from '../common-symbols';
import {
  defaultSimulationParticipation,
  participatesInSimulation,
} from '../simulation/participation';
export { child, children, num, val, quote, parseSExpr } from '../kicad/sexpr';
export { createProject, validateProject } from '../project/model';

export const librarySources = ['KiCad', 'NextPCB', 'JLCPCB'] as const;
export type LibrarySource = (typeof librarySources)[number];

export const libraryRequirements = [
  'requireFootprint',
  'requireModel',
  'requireDatasheet',
  'requirePrice',
  'requireStock',
] as const;
export type LibraryRequirement = (typeof libraryRequirements)[number];
export type LibraryRequirements = Partial<Record<LibraryRequirement, boolean>>;

export function supportsLibraryRequirement(
  key: LibraryRequirement,
  kind: 'symbols' | 'footprints',
  library: string,
) {
  if (key === 'requirePrice' || key === 'requireStock') return isOnlineLibrary(library);
  if (kind === 'symbols') return true;
  return key === 'requireModel' || (key !== 'requireFootprint' && isOnlineLibrary(library));
}

export function isOnlineLibrary(source: string): source is 'NextPCB' | 'JLCPCB' {
  return source === 'NextPCB' || source === 'JLCPCB';
}

export function catalogSource(library: string): LibrarySource {
  return isOnlineLibrary(library) ? library : 'KiCad';
}

export function onlineFootprintLibrary(id: string) {
  const separator = id.indexOf(':');
  const library = id.slice(0, separator);
  return separator > 0 && isOnlineLibrary(library) ? library : undefined;
}

export function footprintSearchTerm(id: string) {
  const library = onlineFootprintLibrary(id);
  const name = id.slice(id.indexOf(':') + 1);
  const nextpcb = library === 'NextPCB' && /^[1-9]\d{0,18}_(.+)$/.exec(name);
  if (!nextpcb) return library === 'JLCPCB' ? name : id;
  try {
    return decodeURIComponent(nextpcb[1]);
  } catch {
    return '';
  }
}

export type LibraryEntry = {
  id: string;
  name: string;
  library: string;
  description: string;
  keywords: string;
  footprint?: string;
  manufacturer?: string;
  package?: string;
  footprintPreview?: 'unavailable' | '2d' | '2d-and-3d';
  hasDatasheet?: boolean | null;
  inStock?: boolean | null;
  hasPrice?: boolean | null;
  supplyCheckedAt?: number;
  attribution?: { source: string; homepages: string[]; notice: string };
};

export const onlineSearchTarget = 32;

export function matchesSupply(
  entry: Pick<LibraryEntry, 'inStock' | 'hasPrice'>,
  filters: LibraryRequirements,
) {
  return (
    (!filters.requirePrice || entry.hasPrice === true) &&
    (!filters.requireStock || entry.inStock === true)
  );
}

// A streamed row may still lack optional checks. Require positive evidence for
// every active filter before exposing it, just as for a completed page.
export function matchesSymbolRequirements(entry: LibraryEntry, filters: LibraryRequirements) {
  return (
    matchesSupply(entry, filters) &&
    (!filters.requireDatasheet || entry.hasDatasheet === true) &&
    (!filters.requireFootprint ||
      entry.footprintPreview === '2d' ||
      entry.footprintPreview === '2d-and-3d') &&
    (!filters.requireModel || entry.footprintPreview === '2d-and-3d')
  );
}

export type SymbolDetail = LibraryEntry & {
  symbol: SExpr;
  units: number;
  error?: string;
  warning?: string;
};

export const libraryPriceSources = ['jlcpcb', 'huaqiu', 'lcsc'] as const;
export type LibraryPriceSource = (typeof libraryPriceSources)[number];

export function catalogPriceSource(id: string) {
  const library = onlineFootprintLibrary(id);
  return library === 'NextPCB' ? 'huaqiu' : library === 'JLCPCB' ? 'jlcpcb' : undefined;
}

export function isLibraryPriceSource(id: string, value: unknown): value is LibraryPriceSource {
  const source = catalogPriceSource(id);
  // The explicit LCSC distributor query is scoped to an exact JLCPCB code.
  return !!source && (value === source || (source === 'jlcpcb' && value === 'lcsc'));
}

export const libraryDatasheetSources = ['kicad', 'huaqiu', 'jlcpcb'] as const;
export type LibraryDatasheetSource = (typeof libraryDatasheetSources)[number];

export function isLibraryDatasheetSource(
  id: string,
  kind: string,
  value: unknown,
): value is LibraryDatasheetSource {
  return value === 'kicad'
    ? kind === 'symbols' && !onlineFootprintLibrary(id)
    : libraryDatasheetSources.some((source) => source === value);
}

export type LibraryPrice = {
  source: LibraryPriceSource;
  currency: 'USD';
  checkedAt: number;
  inStock?: boolean | null;
  offers: {
    sku: string;
    manufacturer: string | null;
    stock?: number;
    tiers: { quantity: number; unitPrice: number }[];
  }[];
};

export function isLibraryAssetUnavailable(
  error: unknown,
): error is Error & { code: 'OPENPE_LIBRARY_ASSET_UNAVAILABLE' } {
  return (
    error instanceof Error && 'code' in error && error.code === 'OPENPE_LIBRARY_ASSET_UNAVAILABLE'
  );
}

export function libraryPackageQuery(query: string) {
  const value = query.trim();
  const explicit = /^package:(.*)$/i.exec(value)?.[1].trim();
  return explicit ?? (libraryPackageCodeKind(value) ? value : undefined);
}

const chipPackageSizes = new Set([
  '01005',
  '0201',
  '0402',
  '0603',
  '0805',
  '1008',
  '1206',
  '1210',
  '1812',
  '2010',
  '2220',
  '2512',
]);

const namedPackageCode =
  /^(?:SOT|TSOT|SOD|TO|SOIC|SOP|SSOP|TSSOP|MSOP|QSOP|DIP|QFN|DFN|QFP|TQFP|LQFP|BGA|LGA|SMD)(?:[- ]?\d{1,4}){1,3}[A-Z]?$/i;

export function libraryPackageCodeKind(value: string) {
  if (chipPackageSizes.has(value)) return 'chip';
  if (namedPackageCode.test(value)) return 'named';
}

export function matchesLibraryPackage(value: string | undefined, query: string) {
  if (chipPackageSizes.has(query)) return value?.match(/\d+/)?.[0] === query;
  const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const term = normalize(query);
  return term !== '' && normalize(value ?? '').includes(term);
}

export function matchesNativeFootprintPackage(id: string | undefined, query: string) {
  if (!chipPackageSizes.has(query)) return matchesLibraryPackage(id, query);
  const name = id?.split(':').at(-1);
  return name?.match(/(?:^|[_-])(\d{4,6})(?=$|[_-])/)?.[1] === query;
}

/** Rank the complete catalog before pagination; never change the stored catalog order. */
export function searchLibrary(
  entries: LibraryEntry[],
  query: string,
  library = '',
  kind: 'symbols' | 'footprints' = 'symbols',
) {
  const phrase = query.trim().toLowerCase().replace(/\s+/g, ' ');
  // Opening an unfiltered chooser needs only alphabetical order, not token sets
  // and relevance scores for every entry in the bundled catalog.
  if (!phrase)
    return entries
      .filter((entry) => !library || entry.library === library)
      .sort((a, b) => a.id.localeCompare(b.id));
  const terms = [...new Set(phrase.split(' ').filter(Boolean))];
  const common = kind === 'symbols' ? commonSymbolMatches(phrase, library) : null;
  const compact = common?.names.length && common.prefix !== phrase ? common.prefix : '';
  const words = (text: string) => new Set(text.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const matches = [];
  for (const entry of entries) {
    if (library && entry.library !== library) continue;
    const id = entry.id.toLowerCase();
    const name = entry.name.toLowerCase();
    const keywords =
      `${entry.keywords} ${entry.package ?? ''} ${entry.footprint ?? ''}`.toLowerCase();
    const description = entry.description.toLowerCase();
    const libraryName = entry.library.toLowerCase();
    const searchable = `${id} ${name} ${description} ${keywords}`;
    const modelPrefix = compact && name.startsWith(compact);
    if (!modelPrefix && !terms.every((term) => searchable.includes(term))) continue;
    const nameWords = words(name),
      keywordWords = words(keywords),
      descriptionWords = words(description);
    // Whole identities outrank prefixes, then matches entirely in the part name.
    const rank =
      id === phrase || name === phrase
        ? 0
        : modelPrefix || name.startsWith(phrase) || (phrase.includes(':') && id.startsWith(phrase))
          ? 1
          : terms.every((term) => name.includes(term))
            ? 2
            : 3;
    const score = terms.reduce(
      (sum, term) =>
        sum +
        (name === term
          ? 120
          : name.startsWith(term)
            ? 100
            : nameWords.has(term)
              ? 80
              : name.includes(term)
                ? 60
                : keywordWords.has(term)
                  ? 40
                  : keywords.includes(term)
                    ? 30
                    : libraryName.includes(term)
                      ? 20
                      : descriptionWords.has(term)
                        ? 10
                        : 5) +
        // Corroborating description text breaks keyword ties (e.g. resistor vs heater).
        (description === term
          ? 4
          : description.startsWith(term)
            ? 3
            : descriptionWords.has(term)
              ? 2
              : description.includes(term)
                ? 1
                : 0),
      0,
    );
    matches.push({ entry, rank, score });
  }
  matches.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.score - a.score ||
      (a.rank < 3 ? a.entry.name.length - b.entry.name.length : 0) ||
      a.entry.id.localeCompare(b.entry.id),
  );
  if (!common?.names.length) return matches.map(({ entry }) => entry);

  // Keep exact identities first. Surface one real result per family ahead of
  // additional package variants without collapsing or synthesizing any rows.
  const first = new Set<LibraryEntry>();
  const candidates: LibraryEntry[] = [];
  const familyRank = common.numeric ? 2 : 1;
  for (const { entry, rank } of matches) {
    if (rank > familyRank) break;
    if (rank < familyRank) first.add(entry);
    else candidates.push(entry);
  }
  for (const family of common.names) {
    const key = family.toLowerCase();
    const match =
      candidates.find((entry) => entry.name.toLowerCase() === key) ??
      candidates.find(
        (entry) =>
          entry.name.toLowerCase().startsWith(key) && !/\d/.test(entry.name.charAt(key.length)),
      );
    if (match) first.add(match);
  }
  const ranked = [...first];
  for (const { entry } of matches) if (!first.has(entry)) ranked.push(entry);
  return ranked;
}

export const propertyValue = (node: SExpr, name: string) =>
  val(
    children(node, 'property').find((p) => val(p) === name),
    2,
  );
export function symbolUnits(library: SExpr) {
  return Math.max(
    1,
    ...children(library, 'symbol').map((s) => Number(val(s).match(/_(\d+)_\d+$/)?.[1] || 0)),
  );
}
type SymbolUnit = { graphics: SExpr[]; pins?: readonly SExpr[] };
const ownedUnits = new WeakMap<SExpr, Map<number, SymbolUnit>>();
function symbolUnit(library: SExpr, unit: number): SymbolUnit {
  const owned = isOwnedProjectNode(library);
  const variants = owned ? ownedUnits.get(library) : undefined;
  const cached = variants?.get(unit);
  if (cached) return cached;
  const graphics = children(library, 'symbol').filter((s) => {
    const match = val(s).match(/_(\d+)_(\d+)$/);
    return (
      !match || ((Number(match[1]) === 0 || Number(match[1]) === unit) && Number(match[2]) <= 1)
    );
  });
  const result = { graphics };
  if (owned) {
    const next = variants ?? new Map<number, SymbolUnit>();
    next.set(unit, result);
    while (next.size > 3) next.delete(next.keys().next().value!);
    ownedUnits.set(library, next);
  }
  return result;
}

export function unitGraphics(library: SExpr, unit = 1): SExpr[] {
  return [...symbolUnit(library, unit).graphics];
}

/** Preserve native order, including shared bodies and repeated physical pins. */
export function unitPins(library: SExpr, unit = 1): readonly SExpr[] {
  const selected = symbolUnit(library, unit);
  if (selected.pins) return selected.pins;
  const pins: SExpr[] = [];
  for (const body of selected.graphics) {
    for (const item of body) {
      if (Array.isArray(item) && item[0] === 'pin') pins.push(item);
    }
  }
  if (isOwnedProjectNode(library)) selected.pins = Object.freeze(pins);
  return pins;
}

export function symbolPinCount(symbol: SExpr, unit?: number): number {
  const pins =
    unit === undefined
      ? children(symbol, 'symbol').flatMap((node) => children(node, 'pin'))
      : unitPins(symbol, unit);
  return new Set(pins.map((pin) => val(child(pin, 'number'))).filter(Boolean)).size;
}

export function componentPinCount(circuit?: Circuit, part?: Part) {
  const symbol = part && circuit?.libraries[part.libId];
  return symbol && symbolPinCount(symbol);
}

export function footprintPadCount(footprint: SExpr): number {
  return new Set(
    children(footprint, 'pad')
      .filter((pad) => val(pad, 2) !== 'np_thru_hole')
      .map((pad) => val(pad))
      .filter(Boolean),
  ).size;
}

export function resolveSymbol(
  symbols: SExpr[] | ReadonlyMap<string, SExpr>,
  name: string,
  libraryName: string,
  chain: string[] = [],
): SExpr {
  if (chain.includes(name) || chain.length > 32)
    throw new Error('Circular or excessive symbol inheritance.');
  const source = Array.isArray(symbols) ? symbols.find((s) => val(s) === name) : symbols.get(name);
  if (!source) throw new Error(`Missing inherited symbol: ${name}`);
  let result = structuredClone(source);
  const parent = val(child(source, 'extends'));
  if (parent) {
    const base = resolveSymbol(symbols, parent, libraryName, [...chain, name]);
    const fields = new Set(children(source, 'property').map((p) => val(p)));
    const overrides = new Set(
      source.filter((n): n is SExpr => Array.isArray(n) && n[0] !== 'property').map((n) => n[0]),
    );
    result = [
      'symbol',
      quote(name),
      ...base
        .slice(2)
        .filter(
          (n) =>
            Array.isArray(n) && (n[0] === 'property' ? !fields.has(val(n)) : !overrides.has(n[0])),
        ),
      ...source.slice(2).filter((n) => !Array.isArray(n) || n[0] !== 'extends'),
    ];
  }
  result[1] = quote(`${libraryName}:${name}`);
  for (const unit of children(result, 'symbol')) {
    const suffix = val(unit).match(/_\d+_\d+$/)?.[0];
    if (!suffix) throw new Error('Unrecognized symbol unit name.');
    unit[1] = quote(name + suffix);
  }
  return result;
}
/** First available positive suffix per prefix, including earlier choices in the same edit. */
export function referenceAllocator(parts: readonly Part[], reserved: readonly string[]) {
  const used = new Set(reserved);
  for (const part of parts) used.add(part.ref);
  const next = new Map<string, number>();
  return (prefix: string) => {
    let i = next.get(prefix) ?? 1;
    while (used.has(prefix + i)) i++;
    const ref = prefix + i;
    used.add(ref);
    next.set(prefix, i + 1);
    return ref;
  };
}
export function createLibraryPart(
  d: Circuit,
  library: SExpr,
  x: number,
  y: number,
  unit = 1,
  reservedReferences: readonly string[] = [],
): Part {
  const libId = val(library);
  const prefix = propertyValue(library, 'Reference') || 'U';
  const placed = new Set<string>();
  for (const p of d.parts) if ((p.unit || 1) === unit) placed.add(p.ref);
  const shared = d.parts.find((p) => p.libId === libId && !placed.has(p.ref));
  return {
    id: uid(),
    libId,
    ref: shared?.ref || referenceAllocator(d.parts, reservedReferences)(prefix),
    value: shared?.value || propertyValue(library, 'Value') || libId.split(':').at(-1)!,
    x: snap(x),
    y: snap(y),
    rotation: 0,
    unit,
    excludeFromSimulation: shared
      ? !participatesInSimulation(shared)
      : !defaultSimulationParticipation(library),
    fields: shared?.fields
      ? structuredClone(shared.fields)
      : Object.fromEntries(
          children(library, 'property')
            .filter(
              (p) =>
                val(p, 2) !== '' &&
                !['Reference', 'Value', 'ki_keywords', 'ki_fp_filters'].includes(val(p)),
            )
            .map((p) => [val(p), val(p, 2)]),
        ),
  };
}
const ownedPartFields = new WeakMap<Pick<Part, 'raw' | 'fields'>, Record<string, string>>();
export function partFields(part: Pick<Part, 'raw' | 'fields'>): Record<string, string> {
  const owned = isOwnedProjectNode(part);
  const cached = owned ? ownedPartFields.get(part) : undefined;
  if (cached) return { ...cached };
  // Decode each native name once. Treat arbitrary field names (including
  // "__proto__") as data and preserve the last native value before overrides.
  const raw: [string, string][] = [];
  for (const item of part.raw ?? []) {
    if (!Array.isArray(item) || item[0] !== 'property') continue;
    const name = val(item);
    if (name !== 'Reference' && name !== 'Value') raw.push([name, val(item, 2)]);
  }
  const fields = { ...Object.fromEntries(raw), ...part.fields };
  if (owned) {
    ownedPartFields.set(part, fields);
    return { ...fields };
  }
  return fields;
}
export function partFootprint(part: Pick<Part, 'raw' | 'fields'>): string {
  return (partFields(part).Footprint ?? '').trim();
}
export function singleSimulationParameter(params: string) {
  const match = /^(\s*[a-zA-Z][\w.]*\s*=\s*)([^\s=]+)(\s*)$/.exec(params);
  return match ? { prefix: match[1], value: match[2], suffix: match[3] } : null;
}

export function displayPartReference(part: Part, library: SExpr) {
  return part.ref + (symbolUnits(library) > 1 ? String.fromCharCode(64 + (part.unit || 1)) : '');
}

export function displayPartValue(part: Part) {
  // KiCad's simulation placeholder refers to the stored field, not a literal value.
  const fields = partFields(part);
  const params = fields['Sim.Params'];
  const value = params ? (singleSimulationParameter(params)?.value ?? params) : '';
  // Newly placed waveform sources retain the library's generic Value. Present
  // their stored parameters when no separate native parameter caption exists.
  if (
    params &&
    ['V', 'I'].includes(fields['Sim.Device']) &&
    ['PULSE', 'SIN'].includes(fields['Sim.Type']) &&
    part.value === part.libId.split(':').at(-1) &&
    fields['OpenPE.ModelSource'] !== 'external' &&
    (fields['OpenPE.ModelSource'] === 'basic' || !fields['Sim.Library']?.trim()) &&
    !extraSymbolAnnotations(part).some((field) => field.name === 'Sim.Params')
  )
    return params;
  return value ? part.value.replaceAll('${SIM.PARAMS}', value) : part.value;
}

type ExtraSymbolAnnotation = {
  name: string;
  text: string;
  x: number;
  y: number;
  rotation: number;
  anchor: 'start' | 'end' | 'middle';
};
const ownedExtraAnnotations = new WeakMap<Part, ExtraSymbolAnnotation[]>();
export function extraSymbolAnnotations(part: Part): ExtraSymbolAnnotation[] {
  const owned = isOwnedProjectNode(part);
  const cached = owned ? ownedExtraAnnotations.get(part) : undefined;
  if (cached) return cached.map((field) => ({ ...field }));
  const original = child(part.raw || [], 'at');
  const annotations = children(part.raw || [], 'property').flatMap((field) => {
    const name = val(field),
      text = part.fields?.[name] ?? val(field, 2);
    const effects = child(field, 'effects') || [];
    const hidden = (node: SExpr) => node.includes('hide') || val(child(node, 'hide')) === 'yes';
    const at = child(field, 'at');
    if (['Reference', 'Value'].includes(name) || !text || !at || hidden(field) || hidden(effects))
      return [];
    const justify = child(effects, 'justify');
    return [
      {
        name,
        text,
        x: num(at) + part.x - num(original),
        y: num(at, 2) + part.y - num(original, 2),
        rotation: num(at, 3),
        anchor: justify?.includes('left')
          ? ('start' as const)
          : justify?.includes('right')
            ? ('end' as const)
            : ('middle' as const),
      },
    ];
  });
  if (owned) {
    ownedExtraAnnotations.set(part, annotations);
    return annotations.map((field) => ({ ...field }));
  }
  return annotations;
}

export function symbolAnnotation(
  part: Part,
  library: SExpr,
  field: 'Reference' | 'Value' | 'Sim.Params',
) {
  const property = children(part.raw || library, 'property').find((p) => val(p) === field);
  const at = property && child(property, 'at');
  if (!at) return null;
  if (part.raw) {
    const original = child(part.raw, 'at');
    const justify = child(child(property!, 'effects') || [], 'justify');
    return {
      x: num(at) + part.x - num(original),
      y: num(at, 2) + part.y - num(original, 2),
      anchor: justify?.includes('left')
        ? ('start' as const)
        : justify?.includes('right')
          ? ('end' as const)
          : ('middle' as const),
    };
  }
  const angle = (-part.rotation * Math.PI) / 180,
    x = num(at),
    y = -num(at, 2);
  // Library-editor field coordinates can lie inside a symbol (Device:R is one
  // example). Like schematic placement, arrange upright fields outside the body.
  // This affects instance annotations only; upstream library geometry is untouched.
  if (val(child(property!, 'do_not_autoplace')) !== 'yes') {
    const bounds = emptyBounds();
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const add = (px: number, py: number) =>
      includePoint(bounds, {
        x: part.x + (part.mirror === 'y' ? -1 : 1) * (px * cosine + py * sine),
        y: part.y + (part.mirror === 'x' ? -1 : 1) * (px * sine - py * cosine),
      });
    for (const unit of unitGraphics(library, part.unit || 1)) {
      for (const primitive of unit.filter((n): n is SExpr => Array.isArray(n))) {
        if (primitive[0] === 'pin') {
          const pin = child(primitive, 'at');
          add(num(pin), num(pin, 2));
        } else if (primitive[0] === 'circle') {
          const c = child(primitive, 'center'),
            radius = num(child(primitive, 'radius'));
          for (const dx of [-radius, radius])
            for (const dy of [-radius, radius]) add(num(c) + dx, num(c, 2) + dy);
        } else {
          for (const name of ['start', 'mid', 'end']) {
            const point = child(primitive, name);
            if (point) add(num(point), num(point, 2));
          }
          for (const point of children(child(primitive, 'pts') || [], 'xy'))
            add(num(point), num(point, 2));
        }
      }
    }
    if (bounds.minX !== Infinity) {
      const { minX: left, maxX: right, minY: top, maxY: bottom } = bounds;
      if (child(library, 'power'))
        return { x: part.x, y: bottom + 2.54, anchor: 'middle' as const };
      if (right - left > (bottom - top) * 1.1)
        return {
          x: (left + right) / 2,
          y: top - (field === 'Reference' ? 4 : 1.4),
          anchor: 'middle' as const,
        };
      return {
        x: right + 1.27,
        y: (top + bottom) / 2 + (field === 'Reference' ? -1.2 : 1.4),
        anchor: 'start' as const,
      };
    }
  }
  return {
    x: part.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: part.y + x * Math.sin(angle) + y * Math.cos(angle),
    anchor: 'middle' as const,
  };
}
export function parseLibrary(source: string) {
  const root = parseSExpr(source, 64_000_000);
  if (root[0] !== 'kicad_symbol_lib' || num(child(root, 'version')) > 20251024)
    throw new Error('Unsupported symbol library version. Use KiCad 10 libraries.');
  return children(root, 'symbol');
}

export {
  exampleModelPath,
  modelReferenceKey,
  resolveExampleModelRelative,
  portableExampleModelSource,
} from '../example-model-paths';
