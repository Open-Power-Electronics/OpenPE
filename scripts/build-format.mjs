import Ajv from 'ajv';
import { loadDatasheetCatalog, loadSupplementalDatasheets } from './example-datasheets.mjs';
import { buildHomePreviews } from './build-home-previews.mjs';
import standalone from 'ajv/dist/standalone/index.js';
import { build as compile } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { customPadVertexLimit } from '../lib/pcb/custom-pad-limits.ts';
import {
  maxPCBTextCachePolygons,
  maxPCBTextCachePolygonVertices,
  pcbTextCachePolygonPattern,
} from '../lib/pcb/text-cache-format.ts';
import {
  maxPCBZonePriority,
  pcbPlacementSourceKinds,
  pcbZoneHatchBorderAlgorithms,
} from '../lib/pcb/zone-settings.ts';
import { pcbBoardLayers, pcbCopperLayers, pcbCopperStacks } from '../lib/pcb/layer-stack.ts';
import { maxPCBPadstackSize, pcbPadstackShapes } from '../lib/pcb/padstack-format.ts';
import {
  maxPCBTeardropParameter,
  pcbTeardropDimensionFields,
  pcbTeardropOptionFields,
} from '../lib/pcb/teardrop-settings.ts';
import { ownedValidatorSource } from './owned-validator-source.mjs';
import { optimizeStaticMaxLength } from './ajv-length-guard.mjs';
import { writeGeneratedFile } from './write-generated-file.mjs';
import {
  MAX_BOARD_FOOTPRINTS,
  MAX_BOARD_ZONES,
  MAX_NATIVE_PCB_BYTES,
} from '../lib/project/size-limits.ts';

// Schema/identity validation only: runtime bundles need no PDFs or network.
await loadDatasheetCatalog();
await loadSupplementalDatasheets();
await import('./build-manufacturing-font.mjs');

// Each KaTeX face ships three encodings. Keep its original WOFF2 source and
// all layout rules, and let Next fingerprint the local files as usual.
const mathCss = await readFile('node_modules/katex/dist/katex.min.css', 'utf8');
const sources =
  /src:url\(fonts\/(KaTeX_[\w-]+)\.woff2\) format\("woff2"\),url\(fonts\/\1\.woff\) format\("woff"\),url\(fonts\/\1\.ttf\) format\("truetype"\)/g;
const faces = mathCss.match(/@font-face\{/g)?.length;
if (!faces || mathCss.match(sources)?.length !== faces)
  throw new Error('Review the installed KaTeX font sources before building the renderer.');
await writeGeneratedFile(
  'app/katex.generated.css',
  mathCss.replace(sources, 'src:url(../node_modules/katex/dist/fonts/$1.woff2) format("woff2")'),
);

function servicePath(builder, filename) {
  return path
    .relative(
      path.dirname(path.resolve(builder.initialOptions.outfile)),
      path.resolve('server', 'generated', filename),
    )
    .replaceAll('\\', '/')
    .replace(/^(?![.])/, './');
}

// Share pure helpers and the KiCad parser per host realm. Leave ownership
// registries and validation of detached project trees in their own bundles.
function sharedSource(source, output, sideEffects = false) {
  const target = path.resolve(source);
  const filter = new RegExp('/' + path.basename(source, '.mjs') + '(?:\\.ts|\\.mjs)?$');
  return {
    name: 'shared-' + output,
    setup(builder) {
      builder.onResolve({ filter }, (args) => {
        if (args.kind === 'entry-point') return;
        const resolved = path.resolve(args.resolveDir, args.path).replace(/\.ts$/, '');
        if (resolved === target)
          return {
            path: servicePath(builder, output),
            external: true,
            sideEffects,
          };
      });
    },
  };
}

const sharedProject = sharedSource('lib/project/model', 'project-format.mjs', true);
const sharedModelCad = sharedSource('lib/assembly/cad/geometry', 'model-cad-format.mjs', true);
const sharedProjectData = sharedSource(
  'plugins/runtime/project-data.mjs',
  'plugin-project-format.cjs',
  true,
);
const hostModules = [
  sharedProjectData,
  sharedSource('lib/kernel/kicad', 'sexpr-format.mjs'),
  sharedSource('lib/pcb/stroke-text', 'pcb-stroke-format.mjs'),
  sharedSource('api/capability-schema', 'capability-schema-format.mjs'),
  sharedSource('lib/example-datasheets', 'datasheet-format.mjs'),
  {
    name: 'shared-host-clipper',
    setup(builder) {
      builder.onResolve({ filter: /^clipper-lib$/ }, () => ({
        path: servicePath(builder, 'clipper-format.mjs'),
        external: true,
        sideEffects: false,
      }));
    },
  },
];

async function build(options) {
  // CommonJS callers can see parameter names in native TypeErrors.
  // Keep those identifiers and exported function names in diagnostics.
  const result = await compile({
    ...options,
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: options.format !== 'cjs',
    keepNames: true,
    lineLimit: 160,
    write: false,
  });
  for (const output of result.outputFiles) await writeGeneratedFile(output.path, output.contents);
  return result;
}

// Keep the distributable JSON Schema and CSP-safe validator from one definition.
const ref = (name) => ({ $ref: `#/$defs/${name}` });
const text = { type: 'string', maxLength: 4096 };
const name = { ...text, minLength: 1 };
const uuid = {
  type: 'string',
  pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
};
const number = { type: 'number', minimum: -100000, maximum: 100000, multipleOf: 0.0001 };
const positive = { type: 'number', minimum: 0.0001, maximum: 1000, multipleOf: 0.0001 };
const angle = { type: 'number', minimum: -360, maximum: 360, multipleOf: 0.0001 };
const array = (items, maxItems = 10000) => ({ type: 'array', items, maxItems });
const object = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
  additionalProperties: false,
});
const xy = { x: number, y: number };
const simulationModels = array(
  object({
    id: { type: 'string', minLength: 1, maxLength: 128 },
    sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    file: { type: 'string', minLength: 1, maxLength: 256 },
  }),
  32,
);
const raw = ref('sexpr');
// Private recovery/IPC snapshots retain original KiCad files. This schema is
// never a user project format; native files are written by the Electron adapter.
const nativeFiles = object({
  entry: { type: 'string', minLength: 1, maxLength: 256 },
  files: array(
    object(
      {
        name: { type: 'string', minLength: 1, maxLength: 256 },
        source: { type: 'string', maxLength: MAX_NATIVE_PCB_BYTES },
        encoding: { enum: ['latin1', 'fcstd'] },
      },
      ['encoding'],
    ),
    128,
  ),
});
const pcbNumber = { type: 'number', minimum: -100000, maximum: 100000, multipleOf: 0.000001 };
const pcbModelNumber = { type: 'number', minimum: -100000, maximum: 100000 };
const pcbPositive = { ...pcbNumber, minimum: 0.000001, maximum: 1000 };
const pcbNonnegative = { ...pcbPositive, minimum: 0 };
const pcbFootprintZoneOverrides = {
  copperClearance: pcbNonnegative,
  zoneConnect: { type: 'integer', minimum: -1, maximum: 3 },
};
const pcbPadZoneOverrides = {
  ...pcbFootprintZoneOverrides,
  thermalGap: pcbNonnegative,
  thermalBridge: pcbNonnegative,
};
const padMachiningSide = object(
  {
    mode: { enum: ['counterbore', 'countersink'] },
    size: pcbPositive,
    depth: pcbPositive,
    angle: { type: 'number', exclusiveMinimum: 0, maximum: 180, multipleOf: 0.1 },
  },
  ['size', 'depth', 'angle'],
);
const pcbXY = { x: pcbNumber, y: pcbNumber };
const pcbPoint = object(pcbXY);
const footprintPointCoordinate = { type: 'number', minimum: -100000, maximum: 100000 };
const pcbAngle = { ...pcbNumber, minimum: -360, maximum: 360 };
const copper = { enum: pcbCopperLayers };
const trackRecord = {
  id: uuid,
  start: pcbPoint,
  end: pcbPoint,
  width: pcbPositive,
  layer: copper,
  netId: { anyOf: [uuid, { const: '' }] },
  maskLayer: { enum: ['F.Mask', 'B.Mask'] },
  solderMaskMargin: pcbNumber,
  locked: { const: true },
};
const trackOptionalFields = ['locked', 'maskLayer', 'solderMaskMargin'];
const graphicLayer = { enum: pcbBoardLayers };
const pcbTextProperties = {
  value: text,
  nativeExpansion: object({ source: text, value: text }),
  rotation: pcbAngle,
  size: object({ x: pcbPositive, y: pcbPositive }),
  thickness: pcbNonnegative,
  lineSpacing: { type: 'number', minimum: 0, maximum: 1000 },
  justify: {
    ...array({ enum: ['left', 'right', 'top', 'bottom', 'mirror'] }, 3),
    uniqueItems: true,
  },
  hidden: { type: 'boolean' },
  italic: { type: 'boolean' },
  bold: { type: 'boolean' },
  property: text,
  fontFace: { type: 'string', minLength: 1, maxLength: 256, pattern: '^[^\\x00-\\x1f]+$' },
  knockout: { const: true },
  renderCache: object({
    value: text,
    rotation: pcbAngle,
    polygons: array(
      {
        type: 'string',
        maxLength: maxPCBTextCachePolygonVertices * 32,
        pattern: pcbTextCachePolygonPattern,
      },
      maxPCBTextCachePolygons,
    ),
  }),
};
const pcbTextOptional = [
  'nativeExpansion',
  'lineSpacing',
  'justify',
  'hidden',
  'italic',
  'bold',
  'property',
  'fontFace',
  'knockout',
  'renderCache',
];
const line = object(
  {
    locked: { const: true },
    id: uuid,
    start: pcbPoint,
    end: pcbPoint,
    width: pcbNonnegative,
    layer: graphicLayer,
    netId: uuid,
    maskLayer: { enum: ['F.Mask', 'B.Mask'] },
    solderMaskMargin: pcbNumber,
    kind: { enum: ['arc', 'circle', 'curve', 'polygon', 'text', 'dimension', 'point'] },
    mid: pcbPoint,
    points: array(pcbPoint),
    roundedRectRadius: pcbPositive,
    polygonArcs: {
      ...array(
        object({ vertex: { type: 'integer', minimum: 0, maximum: 10000 }, mid: pcbPoint }),
        1024,
      ),
      minItems: 1,
    },
    nativeNoStroke: { const: true },
    fill: { type: 'boolean' },
    stroke: { enum: ['default', 'solid', 'dash', 'dot', 'dash_dot', 'dash_dot_dot'] },
    text: object(pcbTextProperties, pcbTextOptional),
    textBox: object(
      {
        outline: { ...array(pcbPoint, 256), minItems: 3 },
        margins: { ...array(pcbNumber, 4), minItems: 4 },
        border: { type: 'boolean' },
        strokeWidth: pcbNumber,
      },
      ['outline'],
    ),
    keepUpright: { const: false },
    dimension: object(
      {
        type: { enum: ['aligned', 'orthogonal', 'radial', 'leader', 'center'] },
        height: pcbNumber,
        orientation: { enum: [0, 1] },
        leaderLength: pcbNumber,
        format: object(
          {
            prefix: text,
            suffix: text,
            units: { type: 'integer', minimum: 0, maximum: 3 },
            unitsFormat: { type: 'integer', minimum: 0, maximum: 3 },
            precision: { type: 'integer', minimum: 0, maximum: 6 },
            overrideValue: text,
            suppressZeroes: { type: 'boolean' },
          },
          ['overrideValue', 'suppressZeroes'],
        ),
        style: object(
          {
            arrowLength: pcbPositive,
            textPositionMode: { type: 'integer', minimum: 0, maximum: 2 },
            arrowDirection: { enum: ['inward', 'outward'] },
            extensionHeight: pcbNumber,
            extensionOffset: pcbNumber,
            keepTextAligned: { type: 'boolean' },
            textFrame: { type: 'integer', minimum: 0, maximum: 3 },
          },
          ['arrowDirection', 'extensionHeight', 'keepTextAligned', 'textFrame'],
        ),
        caption: object(
          {
            ...pcbXY,
            ...pcbTextProperties,
            rotation: { type: 'number', minimum: -360, maximum: 360 },
          },
          pcbTextOptional,
        ),
      },
      ['height', 'leaderLength', 'orientation', 'format', 'caption'],
    ),
  },
  [
    'kind',
    'mid',
    'points',
    'roundedRectRadius',
    'polygonArcs',
    'nativeNoStroke',
    'fill',
    'stroke',
    'text',
    'textBox',
    'keepUpright',
    'dimension',
    'locked',
    'netId',
    'maskLayer',
    'solderMaskMargin',
  ],
);
const teardropParameterFields = {
  ...Object.fromEntries(
    Object.keys(pcbTeardropDimensionFields).map((key) => [
      key,
      { type: 'number', minimum: 0, maximum: maxPCBTeardropParameter },
    ]),
  ),
  ...Object.fromEntries(
    Object.keys(pcbTeardropOptionFields).map((key) => [key, { type: 'boolean' }]),
  ),
};
const teardropSettings = {
  ...object(teardropParameterFields, Object.keys(teardropParameterFields)),
  minProperties: 1,
};
const viaTenting = {
  ...object({ front: { type: 'boolean' }, back: { type: 'boolean' } }, ['front', 'back']),
  minProperties: 1,
};
const padstackGeometry = {
  shape: { enum: pcbPadstackShapes },
  size: object({ x: pcbPositive, y: pcbPositive }),
  zoneConnect: pcbPadZoneOverrides.zoneConnect,
  offset: object({
    x: { minimum: -maxPCBPadstackSize, maximum: maxPCBPadstackSize, type: 'number' },
    y: { minimum: -maxPCBPadstackSize, maximum: maxPCBPadstackSize, type: 'number' },
  }),
};
const padstackLayer = object(padstackGeometry, ['zoneConnect', 'offset']);
const viaPadstackDiameter = { type: 'number', minimum: 0, maximum: maxPCBPadstackSize };
const viaBackdrill = object({
  diameter: pcbPositive,
  start: { enum: ['F.Cu', 'B.Cu'] },
  end: { enum: pcbCopperLayers },
});
const zone = object(
  {
    locked: { const: true },
    id: uuid,
    netId: { anyOf: [uuid, { type: 'null' }] },
    layer: graphicLayer,
    outline: array(pcbPoint),
    nativeCircularOutline: { const: true },
    nativeOutlineArcs: line.properties.polygonArcs,
    holes: array({ ...array(pcbPoint), minItems: 3 }, 100),
    nativeUnassignedFill: { const: true },
    filledPolygons: array(
      object(
        {
          points: { ...array(pcbPoint, 60000), minItems: 3 },
          island: { const: true },
        },
        ['island'],
      ),
      2000,
    ),
    clearance: pcbNonnegative,
    minThickness: pcbNonnegative,
    thermalGap: pcbNonnegative,
    thermalBridge: pcbNonnegative,
    priority: { type: 'integer', minimum: 0, maximum: maxPCBZonePriority },
    teardrop: { enum: ['padvia', 'track_end'] },
    padConnection: { enum: ['yes', 'no', 'thru_hole_only'] },
    islandRemovalMode: { type: 'integer', minimum: 0, maximum: 2 },
    islandAreaMin: { ...pcbNonnegative, maximum: maxPCBZonePriority / 1_000_000 },
    cornerSmoothing: object({ style: { enum: ['chamfer', 'fillet'] }, radius: pcbNonnegative }, [
      'radius',
    ]),
    hatchPosition: pcbPoint,
    hatchFill: object(
      {
        thickness: pcbNonnegative,
        gap: pcbNonnegative,
        orientation: pcbAngle,
        minHoleArea: pcbNonnegative,
        borderAlgorithm: { enum: pcbZoneHatchBorderAlgorithms },
        smoothingLevel: pcbNonnegative,
        smoothingValue: pcbNonnegative,
      },
      ['smoothingLevel', 'smoothingValue'],
    ),
    nativePlacement: object({
      sourceKind: { enum: pcbPlacementSourceKinds },
      sourceName: { type: 'string', minLength: 1, maxLength: 4096 },
    }),
    fillEnabled: { type: 'boolean' },
    keepout: object(
      Object.fromEntries(
        ['tracks', 'vias', 'pads', 'copperpour', 'footprints'].map((k) => [k, { type: 'boolean' }]),
      ),
    ),
  },
  [
    'locked',
    'nativeCircularOutline',
    'nativeOutlineArcs',
    'holes',
    'filledPolygons',
    'nativeUnassignedFill',
    'priority',
    'teardrop',
    'padConnection',
    'islandRemovalMode',
    'islandAreaMin',
    'cornerSmoothing',
    'hatchPosition',
    'hatchFill',
    'nativePlacement',
    'fillEnabled',
    'keepout',
  ],
);
const schema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'urn:openpe:editor-model:1',
  title: 'OpenPE internal editor model',
  ...object(
    {
      format: { const: 'openpe' },
      version: { const: 1 },
      units: { const: 'mm' },
      id: uuid,
      name,
      schematic: ref('schematic'),
      pcb: { anyOf: [ref('pcb'), { type: 'null' }] },
      extensions: { type: 'object', additionalProperties: true },
      simulationModels,
      nativeFiles: ref('nativeFiles'),
    },
    ['name', 'simulationModels', 'nativeFiles'],
  ),
  $defs: {
    nativeFiles,
    point: object(xy),
    sexpr: {
      type: 'array',
      minItems: 1,
      maxItems: 50000,
      items: { anyOf: [{ type: 'string', maxLength: 100000 }, ref('sexpr')] },
    },
    schematic: object(
      {
        id: uuid,
        title: name,
        parts: array(
          object(
            {
              id: uuid,
              libId: name,
              ref: name,
              value: text,
              ...xy,
              rotation: angle,
              mirror: { enum: ['x', 'y'] },
              unit: { type: 'integer', minimum: 1, maximum: 100 },
              excludeFromSimulation: { type: 'boolean' },
              fields: {
                type: 'object',
                maxProperties: 100,
                propertyNames: {
                  type: 'string',
                  minLength: 1,
                  maxLength: 100,
                  not: { enum: ['Reference', 'Value', '__proto__', 'prototype', 'constructor'] },
                },
                additionalProperties: text,
              },
              raw,
            },
            ['raw', 'unit', 'fields', 'mirror', 'excludeFromSimulation'],
          ),
          2000,
        ),
        wires: array(object({ id: uuid, a: ref('point'), b: ref('point'), raw }, ['raw'])),
        junctions: array(object({ id: uuid, ...xy, raw }, ['raw'])),
        noConnects: array(object({ id: uuid, ...xy, raw }, ['raw'])),
        labels: array(
          object(
            {
              id: uuid,
              text: name,
              ...xy,
              rotation: angle,
              scope: { const: 'global' },
              shape: { enum: ['input', 'output', 'bidirectional', 'tri_state', 'passive'] },
              raw,
            },
            ['rotation', 'raw', 'scope', 'shape'],
          ),
        ),
        libraries: { type: 'object', maxProperties: 2000, additionalProperties: ref('sexpr') },
        original: raw,
      },
      ['original', 'noConnects'],
    ),
    pcb: object(
      {
        id: uuid,
        thickness: pcbPositive,
        layers: { enum: pcbCopperStacks },
        nets: array(object({ id: uuid, name }), 5000),
        footprints: array(ref('footprint'), MAX_BOARD_FOOTPRINTS),
        tracks: { type: 'array', items: object(trackRecord, trackOptionalFields) },
        arcTracks: {
          type: 'array',
          items: object({ ...trackRecord, mid: pcbPoint }, trackOptionalFields),
        },
        tuningPatterns: array(raw, 256),
        referenceImages: array(raw, 16),
        barcodes: array(raw, 32),
        nativeTables: array(raw, 32),
        groupLocks: array(uuid, 30000),
        vias: array(
          object(
            {
              id: uuid,
              ...pcbXY,
              diameter: pcbPositive,
              drill: pcbPositive,
              netId: { anyOf: [uuid, { const: '' }] },
              locked: { const: true },
              teardrops: teardropSettings,
              tenting: viaTenting,
              span: object({
                kind: { enum: ['blind', 'buried', 'micro'] },
                start: { enum: pcbCopperLayers },
                end: { enum: pcbCopperLayers },
              }),
              backdrills: {
                ...object({ secondary: viaBackdrill, tertiary: viaBackdrill }, [
                  'secondary',
                  'tertiary',
                ]),
                minProperties: 1,
              },
              treatment: {
                ...object(
                  {
                    capping: { type: 'boolean' },
                    covering: viaTenting,
                    plugging: viaTenting,
                    filling: { type: 'boolean' },
                  },
                  ['capping', 'covering', 'plugging', 'filling'],
                ),
                minProperties: 1,
              },
              free: { type: 'boolean' },
              padstack: object({ inner: viaPadstackDiameter, back: viaPadstackDiameter }),
              removeUnusedLayers: { type: 'boolean' },
              keepEndLayers: { type: 'boolean' },
              startEndOnly: { type: 'boolean' },
              zoneLayerConnections: { ...array({ enum: pcbCopperLayers }, 32), uniqueItems: true },
            },
            [
              'locked',
              'teardrops',
              'tenting',
              'span',
              'backdrills',
              'treatment',
              'free',
              'padstack',
              'removeUnusedLayers',
              'keepEndLayers',
              'startEndOnly',
              'zoneLayerConnections',
            ],
          ),
        ),
        graphics: array(line),
        zones: array(zone, MAX_BOARD_ZONES),
      },
      ['arcTracks', 'tuningPatterns', 'groupLocks', 'referenceImages', 'barcodes', 'nativeTables'],
    ),
    footprint: object(
      {
        id: uuid,
        symbolId: { anyOf: [uuid, { type: 'null' }] },
        libraryId: text,
        locked: { const: true },
        solderMaskMargin: pcbNumber,
        solderPasteMargin: pcbNumber,
        solderPasteMarginRatio: pcbNumber,
        ...pcbFootprintZoneOverrides,
        ...pcbXY,
        rotation: pcbAngle,
        side: { enum: ['front', 'back'] },
        pads: array(ref('pad'), 2000),
        graphics: array(line, 10000),
        referencePoints: array(
          object({
            id: uuid,
            x: footprintPointCoordinate,
            y: footprintPointCoordinate,
            size: pcbPositive,
            layer: graphicLayer,
          }),
          256,
        ),
        reference: text,
        value: text,
        nativeMissingReference: { const: true },
        nativeMissingValue: { const: true },
        netTiePadGroups: array(text, 128),
        jumperPadGroups: array(array(text, 128), 128),
        zones: array(zone, 1000),
        models: array(
          object(
            {
              path: {
                type: 'string',
                minLength: 1,
                maxLength: 4096,
                pattern: '^[^\\u0000-\\u001f]+$',
              },
              offset: object({ x: pcbModelNumber, y: pcbModelNumber, z: pcbModelNumber }),
              scale: object({
                x: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
                y: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
                z: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
              }),
              rotation: object({ x: pcbModelNumber, y: pcbModelNumber, z: pcbModelNumber }),
              hidden: { type: 'boolean' },
              opacity: { type: 'number', minimum: 0, maximum: 1 },
            },
            ['hidden', 'opacity'],
          ),
          32,
        ),
      },
      [
        'reference',
        'value',
        'nativeMissingReference',
        'nativeMissingValue',
        'netTiePadGroups',
        'jumperPadGroups',
        'referencePoints',
        'zones',
        'models',
        'locked',
        'solderMaskMargin',
        'solderPasteMargin',
        'solderPasteMarginRatio',
        ...Object.keys(pcbFootprintZoneOverrides),
      ],
    ),
    pad: object(
      {
        locked: { const: true },
        id: uuid,
        number: text,
        ...pcbXY,
        rotation: pcbAngle,
        type: { enum: ['smd', 'thru_hole', 'np_thru_hole'] },
        shape: { enum: ['rect', 'circle', 'oval', 'roundrect', 'trapezoid', 'custom'] },
        size: object({ x: pcbPositive, y: pcbPositive }),
        trapezoidDelta: pcbPoint,
        padstack: object(
          {
            inner: padstackLayer,
            back: padstackLayer,
            mode: { const: 'custom' },
            layers: {
              ...array(
                object({ layer: { enum: pcbCopperLayers }, ...padstackGeometry }, [
                  'zoneConnect',
                  'offset',
                ]),
                32,
              ),
              minItems: 1,
            },
          },
          ['inner', 'back', 'mode', 'layers'],
        ),
        customAnchor: { const: 'circle' },
        nativeCustomPad: object({
          clearance: { enum: ['outline', 'convexhull'] },
          primitives: array(raw, 64),
        }),
        nativeConnect: { const: true },
        outline: { ...array(pcbPoint, customPadVertexLimit), minItems: 3 },
        drill: pcbPositive,
        netId: { anyOf: [uuid, { type: 'null' }] },
        layers: {
          ...array({ enum: [...graphicLayer.enum, '*.Cu', 'F&B.Cu', '*.Mask', '*.SilkS'] }, 8),
          uniqueItems: true,
        },
        drillOffset: pcbPoint,
        drillSlot: object({ length: pcbPositive, axis: { enum: ['x', 'y'] } }),
        nativeRoundDrillY: pcbPositive,
        roundrectRatio: { type: 'number', minimum: 0, maximum: 0.5 },
        chamferRatio: { type: 'number', minimum: 0, maximum: 0.5 },
        chamfer: {
          ...array({ enum: ['top_left', 'top_right', 'bottom_left', 'bottom_right'] }, 4),
          uniqueItems: true,
          minItems: 1,
        },
        solderMaskMargin: pcbNumber,
        solderPasteMargin: pcbNumber,
        solderPasteMarginRatio: { type: 'number', minimum: -1, maximum: 1 },
        thermalBridgeAngle: pcbAngle,
        teardrops: teardropSettings,
        ...pcbPadZoneOverrides,
        removeUnusedLayers: { type: 'boolean' },
        keepEndLayers: { type: 'boolean' },
        zoneLayerConnections: { ...array({ enum: pcbCopperLayers }, 32), uniqueItems: true },
        postMachining: object({ front: padMachiningSide, back: padMachiningSide }, [
          'front',
          'back',
        ]),
        dieLength: pcbNumber,
        dieDelay: pcbNumber,
        heatsink: { const: true },
        fabricationProperty: {
          enum: [
            'pad_prop_bga',
            'pad_prop_mechanical',
            'pad_prop_pressfit',
            'pad_prop_fiducial_glob',
            'pad_prop_fiducial_loc',
            'pad_prop_castellated',
            'pad_prop_testpoint',
          ],
        },
        unconnected: { const: true },
      },
      [
        'locked',
        'customAnchor',
        'nativeCustomPad',
        'nativeConnect',
        'outline',
        'trapezoidDelta',
        'padstack',
        'drill',
        'layers',
        'drillOffset',
        'drillSlot',
        'nativeRoundDrillY',
        'roundrectRatio',
        'chamferRatio',
        'chamfer',
        'solderMaskMargin',
        'solderPasteMargin',
        'solderPasteMarginRatio',
        'thermalBridgeAngle',
        'teardrops',
        ...Object.keys(pcbPadZoneOverrides),
        'removeUnusedLayers',
        'keepEndLayers',
        'zoneLayerConnections',
        'postMachining',
        'dieLength',
        'dieDelay',
        'heatsink',
        'fabricationProperty',
        'unconnected',
      ],
    ),
  },
};
// Command property schemas share the canonical definitions. These records have
// no recursive/native S-expressions; resolve their local refs for the bounded
// capability interpreter instead of maintaining another set of PCB shapes.
const {
  nativeCustomPad: _nativeCustomPad,
  padstack: _padstack,
  keepEndLayers: _keepEndLayers,
  zoneLayerConnections: _zoneLayerConnections,
  postMachining: _postMachining,
  nativeRoundDrillY: _nativeRoundDrillY,
  dieLength: _dieLength,
  dieDelay: _dieDelay,
  ...padCommandFields
} = schema.$defs.pad.properties;
const padCommandShape = { ...schema.$defs.pad, properties: padCommandFields };
function capabilityShape(value) {
  if (Array.isArray(value)) return value.map(capabilityShape);
  if (!value || typeof value !== 'object') return value;
  if (value === schema.$defs.pad) return capabilityShape(padCommandShape);
  if (value.$ref) {
    const key = value.$ref.replace(/^#\/\$defs\//, '');
    if (!schema.$defs[key] || Object.keys(value).length !== 1)
      throw new Error(`Unsupported capability shape reference: ${value.$ref}`);
    return capabilityShape(schema.$defs[key]);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, capabilityShape(item)]),
  );
}
// Keep short schema fragments on one line. Only the TypeScript output
// supplies names for previously emitted factories.
function emitSchema(value, names, indent = '') {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const compact = JSON.stringify(value);
  if (!names && compact.length <= 320) return compact;
  const name = names?.get(compact);
  if (name) return name + '()';
  const next = indent + '  ';
  const array = Array.isArray(value);
  const fields = array
    ? value.map((item) => emitSchema(item, names, next))
    : Object.entries(value).map(
        ([key, item]) => JSON.stringify(key) + ': ' + emitSchema(item, names, next),
      );
  const [open, close] = array ? '[]' : '{}';
  const flat = open + fields.join(', ') + close;
  if (flat.length + indent.length <= 88) return flat;
  return open + '\n' + next + fields.join(',\n' + next) + '\n' + indent + close;
}

// Emit repeated, fully resolved shapes once. Factories keep nested objects
// and arrays independent at each use, as in the canonical expanded schemas.
function layoutSchemaSource(shapes) {
  const { graphic, pad, zone } = shapes;
  const shared = {
    uuid,
    pcbNumber,
    pcbPositive,
    pcbNonnegative,
    pcbAngle,
    pcbPoint,
    graphicLayer,
    graphic,
    pad,
    zone,
  };
  const names = new Map();
  const lines = [
    '// Generated by scripts/build-format.mjs. Edit the canonical PCB definitions there.',
  ];
  for (const [name, shape] of Object.entries(shared)) {
    lines.push('const ' + name + ' = () => (' + emitSchema(shape, names) + ');');
    names.set(JSON.stringify(shape), name);
  }
  return [...lines, 'export default ' + emitSchema(shapes, names) + ';', ''].join('\n');
}
const layoutProperties = {
  graphic: capabilityShape(line),
  zone: capabilityShape(zone),
  pad: capabilityShape(schema.$defs.pad),
  footprint: capabilityShape(schema.$defs.footprint),
  via: capabilityShape(schema.$defs.pcb.properties.vias.items),
};
await writeGeneratedFile('core/layout-property-schemas.ts', layoutSchemaSource(layoutProperties));
const { default: generatedProperties } = await import('../core/layout-property-schemas.ts');
if (JSON.stringify(generatedProperties) !== JSON.stringify(layoutProperties))
  throw new Error('Generated Layout properties differ from the canonical PCB schemas.');

// Native file schema: project content only. The editor model above is private.
const native = (excluded = []) =>
  array(
    {
      allOf: [ref('sexpr'), { not: { type: 'array', items: [{ enum: excluded }], minItems: 1 } }],
    },
    2000,
  );
const location = { id: uuid, position: ref('point') };
const docDefs = { ...schema.$defs };
docDefs.schematic = object(
  {
    id: uuid,
    name,
    components: array(
      object(
        {
          ...location,
          symbol: name,
          libraryId: name,
          reference: name,
          value: text,
          simulation: object({
            valueFormat: {
              ...text,
              description:
                'KiCad Sim.Params derived from the component value; exactly one literal ${VALUE} binding, optionally with a single parameter name.',
              pattern: '^(?:\\s*[a-zA-Z][\\w.]*\\s*=\\s*)?\\$\\{VALUE\\}\\s*$',
            },
          }),
          rotation: angle,
          unit: { type: 'integer', minimum: 1, maximum: 100 },
          mirror: { enum: ['x', 'y'] },
          fields: schema.$defs.schematic.properties.parts.items.properties.fields,
          fieldLayout: {
            type: 'object',
            description:
              'Native field placement and effects. Missing entries use a hidden 1.27 mm field at the component position. Saves omit this layout and explicit show_name/do_not_autoplace no defaults.',
            maxProperties: 102,
            propertyNames: { type: 'string', minLength: 1, maxLength: 100 },
            additionalProperties: native(['property', 'uuid', 'lib_id', 'symbol']),
          },
          kicad: {
            ...native([
              'uuid',
              'at',
              'lib_id',
              'lib_name',
              'unit',
              'mirror',
              'property',
              'instances',
            ]),
            description:
              'Complementary instance metadata. Saves omit body_style 1, exclude_from_sim no, in_bom/on_board/in_pos_files yes and dnp no; nondefault attributes and pin UUIDs are retained.',
          },
        },
        ['mirror', 'libraryId', 'rotation', 'unit', 'fields', 'fieldLayout', 'kicad', 'simulation'],
      ),
      2000,
    ),
    wires: array(
      object(
        {
          id: uuid,
          start: ref('point'),
          end: ref('point'),
          kicad: {
            ...native(['uuid', 'pts']),
            description: 'Saves omit the exact default stroke with width 0 and type default.',
          },
        },
        ['kicad'],
      ),
    ),
    junctions: array(
      object(
        {
          ...location,
          kicad: {
            ...native(['uuid', 'at']),
            description: 'Saves omit diameter 0 and the default color 0 0 0 0.',
          },
        },
        ['kicad'],
      ),
    ),
    noConnects: array(object({ ...location, kicad: native(['uuid', 'at']) }, ['kicad'])),
    labels: array(
      object(
        {
          ...location,
          text: name,
          rotation: angle,
          scope: { enum: ['local', 'global'] },
          shape: { enum: ['input', 'output', 'bidirectional', 'tri_state', 'passive'] },
          kicad: native(['uuid', 'at', 'shape']),
        },
        ['shape', 'rotation', 'scope', 'kicad'],
      ),
    ),
    texts: array(
      object(
        {
          ...location,
          text,
          size: positive,
          thickness: pcbNonnegative,
          anchor: { enum: ['start', 'middle', 'end'] },
          vertical: { enum: ['top', 'middle', 'bottom'] },
          excludeFromSimulation: { type: 'boolean' },
          bold: { type: 'boolean' },
          italic: { type: 'boolean' },
          href: { type: 'string', maxLength: 2048, pattern: '^https?://[^\\s\\u0000-\\u001f]+$' },
          color: {
            type: 'array',
            minItems: 4,
            maxItems: 4,
            items: [
              ...Array.from({ length: 3 }, () => ({ type: 'number', minimum: 0, maximum: 255 })),
              { type: 'number', minimum: 0, maximum: 1 },
            ],
          },
        },
        ['excludeFromSimulation', 'color', 'bold', 'italic', 'href', 'thickness'],
      ),
    ),
    kicad: native([
      'paper',
      'version',
      'generator',
      'generator_version',
      'uuid',
      'lib_symbols',
      'symbol',
      'wire',
      'junction',
      'no_connect',
      'label',
      'global_label',
      'text',
    ]),
  },
  ['components', 'wires', 'junctions', 'noConnects', 'labels', 'texts', 'kicad'],
);
// The public file groups instance simulation, attached packages and network geometry.
// The private editor schema remains independent and retains native arrays.
const order = { type: 'integer', minimum: 0, maximum: 10000 };
const ordered = (input, omitted = [], orderSchema = order) => {
  const result = structuredClone(input);
  for (const key of omitted) delete result.properties[key];
  result.properties.order = orderSchema;
  result.required = [...result.required.filter((key) => !omitted.includes(key)), 'order'];
  return result;
};
const flatSheet = docDefs.schematic;
const component = flatSheet.properties.components.items;
const valueFormat = component.properties.simulation.properties.valueFormat;
component.properties.simulation = object(
  {
    valueFormat,
    device: text,
    type: text,
    name: text,
    library: text,
    pins: text,
    parameters: text,
    seriesResistance: text,
    initialVoltage: text,
    initialCurrent: text,
    coupling: text,
    modelSource: { type: 'string', enum: ['basic', 'external'] },
    passiveModel: { type: 'string', enum: ['R', 'C', 'L'] },
    sourceType: { type: 'string', enum: ['DC', 'PULSE', 'SIN'] },
    excluded: { type: 'boolean' },
    nativeOrder: { type: 'integer', minimum: 0, maximum: 2000 },
    fields: {
      type: 'object',
      maxProperties: 100,
      propertyNames: { type: 'string', pattern: '^Sim[.]', maxLength: 100 },
      additionalProperties: text,
    },
  },
  [
    'valueFormat',
    'device',
    'type',
    'name',
    'library',
    'pins',
    'parameters',
    'seriesResistance',
    'initialVoltage',
    'initialCurrent',
    'coupling',
    'modelSource',
    'passiveModel',
    'sourceType',
    'excluded',
    'nativeOrder',
    'fields',
  ],
);
component.properties.simulation.minProperties = 1;
component.properties.fields = structuredClone(component.properties.fields);
component.properties.fields.propertyNames = {
  allOf: [
    component.properties.fields.propertyNames,
    { not: { pattern: '^Sim[.]' } },
    {
      not: {
        enum: [
          'OpenPE.SeriesResistance',
          'OpenPE.InitialVoltage',
          'OpenPE.InitialCurrent',
          'OpenPE.Coupling',
          'OpenPE.ModelSource',
          'OpenPE.PassiveModel',
          'OpenPE.SourceType',
        ],
      },
    },
  ],
};
component.properties.fieldOrder = { ...array(text, 100), uniqueItems: true };
const footprint = ordered(schema.$defs.footprint, ['symbolId']);
footprint.properties.models.items.required = ['path'];
footprint.properties.symbolId = uuid;
docDefs.footprint = footprint;
component.properties.footprints = array(
  {
    allOf: [
      ref('footprint'),
      { not: { type: 'object', properties: { symbolId: {} }, required: ['symbolId'] } },
    ],
  },
  2000,
);
component.required = component.required.filter(
  (key) => !['fieldOrder', 'footprints'].includes(key),
);
docDefs.component = component;
flatSheet.properties.components.items = ref('component');
const drawing = object(
  Object.fromEntries(
    ['wires', 'junctions', 'labels'].map((key) => [
      key,
      array(ordered(flatSheet.properties[key].items)),
    ]),
  ),
  ['wires', 'junctions', 'labels'],
);
const orderedTrack = (key) => ({
  type: 'array',
  items: ordered(schema.$defs.pcb.properties[key].items, ['netId'], {
    type: 'integer',
    minimum: 0,
  }),
});
const netBoard = object(
  {
    order,
    tracks: orderedTrack('tracks'),
    arcTracks: orderedTrack('arcTracks'),
    vias: array(ordered(schema.$defs.pcb.properties.vias.items, ['netId'])),
    zones: array(ordered(zone, ['netId']), MAX_BOARD_ZONES),
  },
  ['tracks', 'arcTracks', 'vias', 'zones'],
);
docDefs.netBoard = netBoard;
const objectNet = object(
  {
    id: {
      anyOf: [
        uuid,
        { type: 'string', pattern: `^schematic:${uuid.pattern.slice(1)}`, maxLength: 46 },
      ],
    },
    name,
    schematic: drawing,
    pcb: ref('netBoard'),
  },
  ['name', 'schematic', 'pcb'],
);
objectNet.anyOf = [
  { properties: { schematic: {} }, required: ['schematic'] },
  { properties: { pcb: {} }, required: ['pcb'] },
];
for (const key of ['wires', 'junctions', 'labels']) delete flatSheet.properties[key];
flatSheet.properties.nets = array(objectNet, 15000);
flatSheet.required = flatSheet.required.filter(
  (key) => !['wires', 'junctions', 'labels', 'nets'].includes(key),
);
docDefs.pcb = object(
  {
    id: uuid,
    thickness: pcbPositive,
    layers: schema.$defs.pcb.properties.layers,
    footprints: array(ref('footprint'), MAX_BOARD_FOOTPRINTS),
    graphics: array(line),
    tracks: { ...orderedTrack('tracks'), minItems: 1 },
    arcTracks: {
      ...orderedTrack('arcTracks'),
      minItems: 1,
    },
    tuningPatterns: array(raw, 256),
    referenceImages: array(raw, 16),
    barcodes: array(raw, 32),
    nativeTables: array(raw, 32),
    groupLocks: array(uuid, 30000),
    vias: array(ordered(schema.$defs.pcb.properties.vias.items, ['netId'])),
    zones: array(ordered(zone, ['netId']), MAX_BOARD_ZONES),
  },
  [
    'footprints',
    'graphics',
    'tracks',
    'arcTracks',
    'tuningPatterns',
    'groupLocks',
    'vias',
    'zones',
    'referenceImages',
    'barcodes',
    'nativeTables',
  ],
);
const documentSchema = {
  $schema: schema.$schema,
  $id: 'urn:openpe:internal-project-snapshot:1',
  title: 'OpenPE private IPC and recovery snapshot',
  ...object(
    {
      format: { const: 'openpe' },
      version: { const: 1 },
      units: { const: 'mm' },
      project: object({ id: uuid, name }),
      schematic: ref('schematic'),
      pcb: { anyOf: [ref('pcb'), { type: 'null' }] },
      libraries: object({ symbols: schema.$defs.schematic.properties.libraries }),
      simulationModels,
      nativeFiles,
      extensions: {
        type: 'object',
        description: 'Project-specific extension data and provenance only.',
        additionalProperties: true,
      },
    },
    ['pcb', 'libraries', 'extensions', 'simulationModels', 'nativeFiles'],
  ),
  $defs: docDefs,
};
await mkdir('schemas', { recursive: true });
await mkdir('server/generated', { recursive: true });
const banner = { js: '// Generated by scripts/build-format.mjs; do not edit.' };
const declaration = (source) =>
  `// Generated by scripts/build-format.mjs; do not edit.\nexport * from "${source}";\n`;
const service = (entry, outfile, plugins = []) =>
  build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    plugins: [...hostModules, ...plugins],
    banner,
  });
const ajv = new Ajv({
  code: { source: true, esm: true },
  // Keep reusable schema subtrees as separate static functions. Their successful
  // checks can then follow internally owned immutable document identities.
  inlineRefs: false,
  strict: true,
  strictTuples: false,
  // PCB coordinates use micrometre fractions; tolerate binary division noise
  // at the maximum board coordinate without admitting another decimal place.
  multipleOfPrecision: 4,
});
optimizeStaticMaxLength(ajv);

// Compile both roots together so repeated board records have a single static
// checker. Only the private compiler inputs change. The published schema and
// command shapes keep their original definitions and relative references.
const [editor, snapshot] = structuredClone([schema, documentSchema]);
const editorRef = (name) => ({ $ref: editor.$id + ref(name).$ref });
for (const name of ['nativeFiles', 'point', 'sexpr', 'pad']) {
  if (snapshot.$defs[name] !== editor.$defs[name])
    throw new Error(`The shared ${name} schema changed.`);
  snapshot.$defs[name] = editorRef(name);
}
if (snapshot.properties.nativeFiles !== editor.$defs.nativeFiles)
  throw new Error('The snapshot native file schema changed.');
snapshot.properties.nativeFiles = editorRef('nativeFiles');

function shareItems(root, name, lists) {
  const item = lists[0].items;
  const source = JSON.stringify(item);
  if (Object.hasOwn(root.$defs, name) || /"\$(ref|id)":/.test(source))
    throw new Error(`Shared record ${name} requires review.`);
  root.$defs[name] = item;
  for (const list of lists) {
    if (JSON.stringify(list.items) !== source) throw new Error(`Inconsistent ${name} schemas.`);
    list.items = root === editor ? editorRef(name) : ref(name);
  }
}
for (const key of ['nets', 'tracks', 'arcTracks', 'vias', 'graphics', 'zones']) {
  const lists = [editor.$defs.pcb.properties[key]];
  if (key === 'graphics' || key === 'zones')
    lists.push(editor.$defs.footprint.properties[key], snapshot.$defs.footprint.properties[key]);
  if (key === 'graphics') lists.push(snapshot.$defs.pcb.properties.graphics);
  shareItems(editor, `pcb_${key}_item`, lists);
}
for (const key of ['tracks', 'arcTracks', 'vias', 'zones'])
  shareItems(snapshot, `ordered_${key}`, [
    snapshot.$defs.pcb.properties[key],
    snapshot.$defs.netBoard.properties[key],
  ]);

// Keep successful local checks attached to the unchanged records of an
// edited sheet. Their relative references stay within the editor schema.
for (const key of ['parts', 'wires', 'junctions', 'noConnects', 'labels']) {
  const list = editor.$defs.schematic.properties[key];
  const name = `schematic_${key}_item`;
  if (Object.hasOwn(editor.$defs, name)) throw new Error(`Duplicate editor record ${name}.`);
  editor.$defs[name] = list.items;
  list.items = ref(name);
}

// Ordered records are independent clones, but their nested geometry and
// options use the same definitions. Factor only exact, self-contained schemas
// in properties and items. Never rewrite a value inside an enum or a const.
const via = schema.$defs.pcb.properties.vias.items.properties;
const common = {
  simulationModels,
  pcbPoint,
  pcbSize: padstackGeometry.size,
  pcbPadOffset: padstackGeometry.offset,
  pcbModelList: schema.$defs.footprint.properties.models,
  pcbModelVector: schema.$defs.footprint.properties.models.items.properties.offset,
  pcbCopperLayer: copper,
  pcbGraphicLayer: graphicLayer,
  pcbStack: schema.$defs.pcb.properties.layers,
  pcbOutlineArcs: line.properties.polygonArcs,
  pcbTextExpansion: pcbTextProperties.nativeExpansion,
  pcbTextRenderCache: pcbTextProperties.renderCache,
  pcbTeardrops: teardropSettings,
  pcbViaSpan: via.span,
  pcbViaTenting: viaTenting,
  pcbViaBackdrill: viaBackdrill,
  pcbViaBackdrills: via.backdrills,
  pcbViaTreatment: via.treatment,
  pcbZoneFill: zone.properties.filledPolygons,
  pcbZoneHatch: zone.properties.hatchFill,
  pcbZonePlacement: zone.properties.nativePlacement,
  pcbZoneCorner: zone.properties.cornerSmoothing,
  pcbKeepout: zone.properties.keepout,
};
const records = new Map();
for (const [name, definition] of Object.entries(common)) {
  const key = JSON.stringify(definition);
  if (!key || /"\$(ref|id)":/.test(key) || records.has(key) || Object.hasOwn(editor.$defs, name))
    throw new Error(`Shared definition ${name} requires review.`);
  records.set(key, name);
}
function factorChildren(node) {
  if (typeof node === 'boolean') return node;
  const result = { ...node };
  if (node.properties) result.properties = factorFields(node.properties);
  if (node.items && !Array.isArray(node.items)) result.items = factorRecord(node.items);
  return result;
}
function factorRecord(node) {
  const name = records.get(JSON.stringify(node));
  return name ? editorRef(name) : factorChildren(node);
}
function factorFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, factorRecord(value)]),
  );
}
for (const root of [editor, snapshot]) {
  root.properties = factorFields(root.properties);
  root.$defs = factorFields(root.$defs);
}
for (const [name, definition] of Object.entries(structuredClone(common)))
  editor.$defs[name] = factorChildren(definition);

// Keep full circuit signatures out of the model declaration reader. Only
// the reviewed top-level names for each exact file hash are selectable.
const powerModels = JSON.parse(await readFile('resources/power-models-lock.json', 'utf8'));
const powerProfiles = {
  ...JSON.parse(await readFile('plugins/spice-simulation/domain/power-spice-profiles.json', 'utf8'))
    .profiles,
  'emc-flyback': JSON.parse(await readFile('lib/emc-flyback-simulation.json', 'utf8')),
};
const powerEntries = Object.entries(powerModels.projects).map(([stem, { sha256 }]) => ({
  sha256,
  names: powerProfiles[stem].entries,
}));
ajv.addSchema(editor).addSchema(snapshot);
const validators = standalone(ajv, { validateEditor: editor.$id, validateDocument: snapshot.$id });
await Promise.all([
  build({
    stdin: { contents: 'export { default } from "clipper-lib";', resolveDir: process.cwd() },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: 'server/generated/clipper-format.mjs',
    banner,
  }),
  writeGeneratedFile(
    'schemas/internal-project-snapshot.schema.json',
    emitSchema(documentSchema) + '\n',
  ),
  service('lib/simulation/models.ts', 'server/generated/simulation-model-format.mjs'),
  service('lib/reference-models.ts', 'server/generated/reference-model-format.mjs'),
  build({
    stdin: {
      contents:
        'import {controllerModelSources} from "./lib/reference-models.ts";\n' +
        'export const reviewedModelEntries = controllerModelSources.map(model => ({sha256:model.modelSha256, names:[model.subcircuit]})).concat(' + JSON.stringify(powerEntries) + ');',
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: 'plugins/spice-simulation/host/spice-model-entrypoints.cjs',
    banner,
  }),
  service('api/capability-schema.ts', 'server/generated/capability-schema-format.mjs'),
  service('lib/pcb/stroke-text.ts', 'server/generated/pcb-stroke-format.mjs'),
  build({
    entryPoints: ['plugins/runtime/project-data.mjs'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: 'server/generated/plugin-project-format.cjs',
    banner,
  }),
  build({
    entryPoints: ['lib/agent/file-policy.ts'],
    plugins: [sharedProjectData],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: 'server/generated/agent-file-policy-format.cjs',
    banner,
  }),
  service('lib/agent/providers.ts', 'server/generated/agent-provider-format.mjs'),
  service('lib/example-datasheets.ts', 'server/generated/datasheet-format.mjs', [sharedProject]),
  writeGeneratedFile('server/generated/datasheet-format.d.mts', declaration('../../lib/example-datasheets')),
  service('lib/agent/settings.ts', 'server/generated/agent-settings-format.mjs'),
  service('lib/agent/annotations.ts', 'server/generated/annotation-format.mjs'),
  service('lib/agent/files.ts', 'server/generated/agent-file-format.mjs'),
  build({
    stdin: {
      contents: 'export { default as powerModelLock } from "./resources/power-models-lock.json";',
      resolveDir: process.cwd(),
      loader: 'js',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: 'server/generated/example-models-lock.mjs',
    banner,
  }),
  build({
    stdin: {
      contents: ownedValidatorSource(validators),
      resolveDir: path.resolve('lib/project'),
      loader: 'js',
    },
    bundle: true,
    platform: 'neutral',
    format: 'esm',
    outfile: 'lib/project/validator.mjs',
    external: ['./ownership.mjs'],
    banner,
  }),
]);
// The thumbnail renderer loads the project model, including its generated
// validator. Build against the current schema even on a clean checkout.
await buildHomePreviews();
await Promise.all([
  service('lib/appearance.ts', 'server/generated/appearance-format.mjs', [sharedProject]),
  service('lib/kernel/kicad.ts', 'server/generated/sexpr-format.mjs'),
  service('lib/project/model.ts', 'server/generated/project-format.mjs'),
  service('lib/export/manufacturing.ts', 'server/generated/manufacturing-format.mjs', [
    sharedProject,
    sharedModelCad,
  ]),
  writeGeneratedFile(
    'server/generated/manufacturing-format.d.mts',
    declaration('../../lib/export/manufacturing'),
  ),
  writeGeneratedFile('server/generated/project-format.d.mts', declaration('../../lib/project/model')),
  service('lib/library/service.ts', 'server/generated/library-format.mjs', [sharedProject]),
  service('lib/pcb/layout.ts', 'server/generated/pcb-layout-format.mjs', [sharedProject]),
  service(
    'plugins/spice-simulation/domain/spice.ts',
    'plugins/spice-simulation/host/spice-format.mjs',
    [sharedProject],
  ),
  writeGeneratedFile(
    'plugins/spice-simulation/host/spice-format.d.mts',
    declaration('../domain/spice'),
  ),
  service(
    'plugins/layout-thermal/domain/thermal.ts',
    'plugins/layout-thermal/host/thermal-format.mjs',
    [sharedProject],
  ),
  writeGeneratedFile(
    'plugins/layout-thermal/host/thermal-format.d.mts',
    declaration('../domain/thermal'),
  ),
  service(
    'plugins/power-simulation/domain/power.ts',
    'plugins/power-simulation/host/power-format.mjs',
    [sharedProject],
  ),
  writeGeneratedFile(
    'plugins/power-simulation/host/power-format.d.mts',
    declaration('../domain/power'),
  ),
  service('lib/assembly/cad/geometry.ts', 'server/generated/model-cad-format.mjs', [sharedProject]),
  service('lib/assembly/component-step.ts', 'server/generated/component-step-format.mjs', [sharedModelCad]),
  writeGeneratedFile('server/generated/model-cad-format.d.mts', declaration('../../lib/assembly/cad/geometry')),
  service('lib/workspace-state.ts', 'server/generated/workspace-format.mjs', [
    sharedProject,
    {
      name: 'host-recovery-sources',
      setup(builder) {
        // Only the Node service can compact validated text under cache pressure.
        builder.onResolve({ filter: /^\.\/project\/recovery-sources$/ }, () => ({
          path: path.resolve('server/recovery-sources.ts'),
        }));
      },
    },
  ]),
  writeGeneratedFile('server/generated/workspace-format.d.mts', declaration('../../lib/workspace-state')),
  service('context/agent-workspace-context.ts', 'server/generated/agent-context-format.mjs', [
    sharedProject,
    sharedModelCad,
  ]),
]);
