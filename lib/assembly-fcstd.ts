import { exportAssemblyZip } from './export-zip';
import { assemblyFeatures, freeCadEdges, type FreeCadFeature } from './freecad-features';
import { quaternion, rotationMatrix, type Pose } from './freecad-placement';
import { isOwnedProjectNode } from './immutable-project';
import {
  modelCadColor,
  modelCadOperandBounds,
  validateModelCad,
  type ModelCAD,
  type ModelCadObject,
} from './model-cad';

// Only this exact FreeCAD subset is writable. Never evaluate an XML expression,
// extract ZIP paths or let a supplied shape become a kernel input.
export const maxAssemblyBytes = 32_000_000;
const maxDocumentBytes = 2_000_000;
const invalid = (): never => {
  throw new Error('Unsupported or damaged Assembly .FCStd. Open the original OpenPE document.');
};
const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
const assemblyStart = xmlHeader + '\n<!-- OpenPE Assembly -->';
export function isAssemblyArchive(bytes: Uint8Array) {
  // The canonical first member uses a stored local header with no extra fields.
  return new TextDecoder().decode(bytes.subarray(42, 42 + assemblyStart.length)) === assemblyStart;
}
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const unescape = (s: string) =>
  s
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
function placement(body: Pose) {
  const { position } = body;
  const { x, y, z, w } = quaternion(body);
  return `<PropertyPlacement Px="${position.x}" Py="${position.y}" Pz="${position.z}" Q0="${x}" Q1="${y}" Q2="${z}" Q3="${w}"/>`;
}

// FreeCAD restores a Part feature's location from its BRep as well as Placement.
// Add one rigid location on the root compound. This keeps curves, surfaces and
// the local stock unchanged, including coincident but independent parts.
export function placeAssemblyShape(local: string, body: Pose): string {
  const { x, y, z } = body.position;
  const transform = rotationMatrix(quaternion(body))
    .map((row, i) => [...row, [x, y, z][i]].join(' '))
    .join('\n');
  const locations = /\nLocations (\d+)\n/.exec(local);
  if (!locations || !/\n\+1 0\s*$/.test(local) || !local.includes('\nCurve2ds ')) return invalid();
  const count = Number(locations[1]) + 1;
  return local
    .replace(locations[0], `\nLocations ${count}\n`)
    .replace('\nCurve2ds ', `\n1\n${transform}\nCurve2ds `)
    .replace(/\n\+1 0\s*$/, `\n+1 ${count} `);
}

const property = (name: string, type: string, content: string, attributes = '') =>
  `<Property name="${name}" type="${type}"${attributes}>${content}</Property>`;
const textProperty = (name: string, value: string, attributes = '') =>
  property(name, 'App::PropertyString', `<String value="${escape(value)}"/>`, attributes);
const visibility = (shown: boolean) =>
  property('Visibility', 'App::PropertyBool', `<Bool value="${shown}"/>`);
const properties = (items: string[]) =>
  `<Properties Count="${items.length}">\n${items.join('\n')}\n</Properties>`;

function featureProperties(feature: FreeCadFeature) {
  const size = feature.shape.size;
  const dimension = (name: string, value: number) =>
    property(name, 'App::PropertyLength', `<Float value="${value}"/>`);
  const link = (name: string, value: string) =>
    property(name, 'App::PropertyLink', `<Link value="${value}"/>`);
  const height = dimension('Height', size.z),
    radius = dimension('Radius', size.x / 2);
  switch (feature.type) {
    case 'Part::Feature':
      return [];
    case 'Part::Box':
      return [dimension('Length', size.x), dimension('Width', size.y), height];
    case 'Part::Cylinder':
      return [radius, height];
    case 'Part::Sphere':
      return [radius];
    case 'Part::Cone':
      return [
        dimension('Radius1', size.x / 2),
        dimension('Radius2', (feature.shape.topDiameterMm ?? 0) / 2),
        height,
      ];
    case 'Part::Cut':
      return [link('Base', feature.base), link('Tool', feature.tool)];
    case 'Part::MultiFuse':
      return [
        property(
          'Shapes',
          'App::PropertyLinkList',
          `<LinkList count="${feature.tools.length}">${feature.tools.map((name) => `<Link value="${name}"/>`).join('')}</LinkList>`,
        ),
      ];
    case 'Part::Fillet':
    case 'Part::Chamfer':
      return [
        link('Base', feature.base),
        property(
          'EdgeLinks',
          'App::PropertyLinkSub',
          `<LinkSub value="${feature.base}" count="${feature.edges.length}">${feature.edges.map((id) => `<Sub value="Edge${id}"/>`).join('')}</LinkSub>`,
        ),
        property(
          'Edges',
          'Part::PropertyFilletEdges',
          `<FilletEdges file="${feature.name}Edges"/>`,
        ),
      ];
  }
}

// This deterministic document is the native backing used by Core. Only the
// host constructs the separate analytical shapes needed at publication.
const ownedDocuments = new WeakMap<ModelCAD, string>();
export function assemblyDocument(input: ModelCAD): string {
  const cached = ownedDocuments.get(input);
  if (cached !== undefined) return cached;
  const features = assemblyFeatures(validateModelCad(input));
  const declarations = features.map(
    ({ name, type }, i) => `<Object type="${type}" name="${name}" id="${i + 1}"/>`,
  );
  const data = features.map((feature) => {
    const { name, label, body } = feature;
    if (/[\ufffe\uffff]|[\ud800-\udfff]/u.test(label)) invalid();
    const props = [
      textProperty('Label', label),
      property('Placement', 'App::PropertyPlacement', placement(feature.pose)),
      property('Shape', 'Part::PropertyPartShape', `<Part file="${name}.brp"/>`),
      visibility(!!body),
      ...featureProperties(feature),
    ];
    if (body)
      props.push(
        textProperty('OpenPEId', body.id, ' group="OpenPE" attr="1" ro="1" hide="0"'),
        textProperty('OpenPEMaterial', body.material, ' group="OpenPE" attr="1" ro="1" hide="0"'),
        ...(body.footprintId
          ? [
              textProperty(
                'OpenPEFootprint',
                body.footprintId,
                ' group="OpenPE" attr="1" ro="1" hide="0"',
              ),
            ]
          : []),
        textProperty(
          'OpenPERecipe',
          JSON.stringify(body),
          ' group="OpenPE" attr="1" ro="1" hide="1"',
        ),
      );
    return `<Object name="${name}">\n${properties(props)}\n</Object>`;
  });
  const document = [
    assemblyStart,
    '<Document SchemaVersion="4" ProgramVersion="0.21R" FileVersion="1">',
    properties([textProperty('Label', 'Assembly'), textProperty('CreatedBy', 'OpenPE')]),
    `<Objects Count="${features.length}">`,
    ...declarations,
    '</Objects>',
    `<ObjectData Count="${features.length}">`,
    ...data,
    '</ObjectData>',
    '</Document>',
    '',
  ].join('\n');
  if (isOwnedProjectNode(input) && document.length <= maxDocumentBytes)
    ownedDocuments.set(input, document);
  return document;
}

export function assemblyModel(source: string): ModelCAD {
  if (typeof source !== 'string' || source.length > maxDocumentBytes) invalid();
  const objects: ModelCadObject[] = [];
  for (const match of source.matchAll(
    /<Property name="OpenPERecipe" [^<]*><String value="([^"]*)"\/>/g,
  )) {
    if (objects.length >= 64) invalid();
    try {
      objects.push(JSON.parse(unescape(match[1])));
    } catch {
      invalid();
    }
  }
  const model: ModelCAD = { version: 1, objects };
  // Reject unsupported objects, duplicate fields, noncanonical entities,
  // external links and any edit that would be lost on the next Save.
  if (assemblyDocument(model) !== source) invalid();
  return model;
}

// FreeCAD restores an Inventor camera literally. Frame the placed bounds at
// the standard axonometric orientation so opening a PCB far from (0,0) works.
function assemblyCamera({ objects }: ModelCAD) {
  if (!objects.length) return '';
  const bounds = objects.map((body) =>
    modelCadOperandBounds({ shape: body, position: body.position, rotation: body.rotation }),
  );
  const extents = (['x', 'y', 'z'] as const).map((axis) => {
    const min = Math.min(...bounds.map((b) => b.min[axis]));
    const max = Math.max(...bounds.map((b) => b.max[axis]));
    return { center: (min + max) / 2, span: max - min };
  });
  const diagonal = Math.hypot(...extents.map(({ span }) => span));
  const number = (n: number) => Number(n.toPrecision(9));
  const position = extents.map(({ center }, i) =>
    number(center + (i === 1 ? -diagonal : diagonal)),
  );
  return [
    'OrthographicCamera {',
    '  viewportMapping ADJUST_CAMERA',
    `  position ${position.join(' ')}`,
    '  orientation 0.74290609 0.30772209 0.59447283 1.2171158',
    `  nearDistance ${number(diagonal / 2)}`,
    `  farDistance ${number(diagonal * 3)}`,
    '  aspectRatio 1',
    `  focalDistance ${number(diagonal * Math.sqrt(3))}`,
    `  height ${number(diagonal * 1.1)}`,
    '}',
    '',
  ].join('&#10;');
}

function viewDocument(model: ModelCAD) {
  const views = assemblyFeatures(model).map(({ name, body }) => {
    const color = (body ? modelCadColor(body) : 0xbfc3c6) * 256;
    const transparency = body ? Math.round((1 - body.opacity) * 100) : 0;
    const props = [
      property('ShapeColor', 'App::PropertyColor', `<PropertyColor value="${color}"/>`),
      property('Transparency', 'App::PropertyPercent', `<Integer value="${transparency}"/>`),
      visibility(!!body),
    ];
    return `<ViewProvider name="${name}" expanded="0">\n${properties(props)}\n</ViewProvider>`;
  });
  return [
    xmlHeader,
    '<Document SchemaVersion="1">',
    `<ViewProviderData Count="${views.length}">`,
    ...views,
    '</ViewProviderData>',
    `<Camera settings="${assemblyCamera(model)}"/>`,
    '</Document>',
    '',
  ].join('\n');
}

export function assemblyArchive(model: ModelCAD, shapes: readonly string[]): Uint8Array {
  const source = assemblyDocument(model);
  const features = assemblyFeatures(model);
  if (features.length !== shapes.length) invalid();
  let length = source.length;
  const parts = shapes.flatMap((shape, i) => {
    length += shape.length;
    if (
      length > maxAssemblyBytes ||
      !shape.startsWith(
        'DBRep_DrawableShape\n\nCASCADE Topology V1, (c) Matra-Datavision\nLocations ',
      ) ||
      !shape.includes('\nSo\n') ||
      !/\n\+1 \d+ \s*$/.test(shape) ||
      /[^\n\r\t -~]/.test(shape)
    )
      invalid();
    const edges = freeCadEdges(features[i]);
    return [{ name: features[i].name + '.brp', source: shape }, ...(edges ? [edges] : [])];
  });
  // The GUI consumes the archive sequentially. GuiDocument.xml before the
  // BReps leaves empty shapes in FreeCAD even though headless reads succeed.
  const result = exportAssemblyZip([
    { name: 'Document.xml', source },
    ...parts,
    { name: 'GuiDocument.xml', source: viewDocument(model) },
  ]);
  if (result.length > maxAssemblyBytes) throw new Error('Assembly .FCStd exceeds 32 MB.');
  return result;
}

/** Bounded, stored ZIP only. Reproduce the complete archive to check all
 * offsets, lengths, CRCs, filenames, extra fields and the central directory.
 * No general XML or archive reader and no compressed input. */
export function readAssemblyArchive(bytes: Uint8Array): string {
  if (bytes.length > maxAssemblyBytes) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0;
  function read(name: string, limit: number, binary = false) {
    if (
      offset + 30 > bytes.length ||
      view.getUint32(offset, true) !== 0x04034b50 ||
      view.getUint16(offset + 8, true) !== 0 ||
      view.getUint16(offset + 26, true) !== name.length ||
      view.getUint16(offset + 28, true) !== 0
    )
      return invalid();
    const length = view.getUint32(offset + 18, true);
    const start = offset + 30 + name.length;
    if (!length || length > limit || start + length > bytes.length) return invalid();
    try {
      if (decoder.decode(bytes.subarray(offset + 30, start)) !== name) return invalid();
      offset = start + length;
      return binary ? '' : decoder.decode(bytes.subarray(start, offset));
    } catch {
      return invalid();
    }
  }
  const source = read('Document.xml', maxDocumentBytes);
  const model = assemblyModel(source);
  const shapes = assemblyFeatures(model).map((feature) => {
    const shape = read(feature.name + '.brp', maxAssemblyBytes);
    const edges = freeCadEdges(feature);
    if (edges) read(edges.name, edges.bytes.length, true);
    return shape;
  });
  read('GuiDocument.xml', maxDocumentBytes);
  const canonical = assemblyArchive(model, shapes);
  if (canonical.length !== bytes.length || !canonical.every((byte, i) => bytes[i] === byte))
    invalid();
  return source;
}
