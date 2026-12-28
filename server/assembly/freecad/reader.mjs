import { Worker } from 'node:worker_threads';
import { createAssemblyArchive } from '../../model-cad-kernel.mjs';
import { createHash } from 'node:crypto';
import {
  freeCadMembers,
  freeCadXml,
  invalid,
  numeric,
  only,
  properties,
  value,
} from './archive.mjs';
import {
  freeCadModel,
  assemblyDocument,
  readAssemblyArchive,
  isAssemblyArchive,
} from '../../generated/project-format.mjs';
import { validateModelCadObject } from '../../generated/model-cad-format.mjs';
import { freeCadEdgesOf } from './edges.mjs';

const common = new Set([
  'Label',
  'Label2',
  'Shape',
  'Placement',
  'ShapeMaterial',
  'Visibility',
  'ExpressionEngine',
  'OpenPEId',
  'OpenPERecipe',
  'OpenPEFootprint',
  'OpenPEMaterial',
]);
const primitive = [
  'AttacherEngine',
  'AttacherType',
  'AttachmentOffset',
  'AttachmentSupport',
  'MapMode',
  'MapPathParameter',
  'MapReversed',
];
const allowed = new Map([
  ['Part::Feature', []],
  ['Part::Box', [...primitive, 'Length', 'Width', 'Height']],
  ['Part::Cylinder', [...primitive, 'Radius', 'Height', 'Angle', 'FirstAngle', 'SecondAngle']],
  ['Part::Cone', [...primitive, 'Radius1', 'Radius2', 'Height', 'Angle']],
  ['Part::Sphere', [...primitive, 'Radius', 'Angle1', 'Angle2', 'Angle3']],
  ['Part::Cut', ['Base', 'Tool', 'Refine']],
  ['Part::Fuse', ['Base', 'Tool', 'Refine']],
  ['Part::Common', ['Base', 'Tool', 'Refine']],
  ['Part::MultiFuse', ['Shapes', 'Refine']],
  ['Part::MultiCommon', ['Shapes', 'Refine', 'Behavior']],
  ['Part::Fillet', ['Base', 'Edges', 'EdgeLinks']],
  ['Part::Chamfer', ['Base', 'Edges', 'EdgeLinks']],
]);
const applicationString = (p, name) => value(p, name, 'App::PropertyString', 'String').value;
const link = (p, name) => value(p, name, 'App::PropertyLink', 'Link').value;
const length = (p, name) => numeric(value(p, name, 'App::PropertyLength', 'Float').value);
const directChildren = (node, tags) => {
  if (node.children.some((child) => !tags.includes(child.tag))) invalid();
};
function consume(members, name) {
  const data = members.get(name);
  if (!data) invalid('A FreeCAD feature is missing a saved file.');
  members.delete(name);
  return data;
}
function readRecipe(p) {
  if (!p.has('OpenPERecipe')) {
    if ([...p.keys()].some((k) => k.startsWith('OpenPE'))) invalid();
    return;
  }
  const text = applicationString(p, 'OpenPERecipe');
  if (!text || text.length > 256000) invalid();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    invalid('The saved OpenPE part data is damaged.');
  }
  const body = validateModelCadObject(data);
  if (
    applicationString(p, 'OpenPEId') !== body.id ||
    applicationString(p, 'OpenPEMaterial') !== body.material ||
    (p.has('OpenPEFootprint') ? applicationString(p, 'OpenPEFootprint') : undefined) !==
      body.footprintId
  )
    invalid('The OpenPE part identity or footprint changed in FreeCAD.');
  return body;
}

function readShape(type, p, members) {
  for (const [name, angle] of [
    ['Angle', 360],
    ['FirstAngle', 0],
    ['SecondAngle', 0],
    ['Angle1', -90],
    ['Angle2', 90],
    ['Angle3', 360],
  ]) {
    if (p.has(name) && numeric(value(p, name, 'App::PropertyAngle', 'Float').value) !== angle)
      invalid('FreeCAD partial or angled primitives are not supported.');
  }
  switch (type) {
    case 'Part::Feature':
      return { kind: 'feature' };
    case 'Part::Box':
      return {
        kind: 'primitive',
        shape: {
          kind: 'box',
          size: {
            x: length(p, 'Length'),
            y: length(p, 'Width'),
            z: length(p, 'Height'),
          },
        },
      };
    case 'Part::Cylinder':
    case 'Part::Cone':
    case 'Part::Sphere': {
      const cone = type === 'Part::Cone',
        sphere = type === 'Part::Sphere';
      const diameter = 2 * length(p, cone ? 'Radius1' : 'Radius');
      const taper = cone ? 2 * length(p, 'Radius2') : 0;
      return {
        kind: 'primitive',
        shape: {
          kind: sphere ? 'sphere' : cone && !taper ? 'cone' : 'cylinder',
          size: { x: diameter, y: diameter, z: sphere ? diameter : length(p, 'Height') },
          ...(taper ? { topDiameterMm: taper } : {}),
        },
      };
    }
    case 'Part::MultiCommon':
    case 'Part::MultiFuse': {
      const list = only(p.get('Shapes'), 'LinkList');
      if (
        p.get('Shapes').attr.type !== 'App::PropertyLinkList' ||
        numeric(list.attr.count) !== list.children.length ||
        list.children.length < 2 ||
        list.children.length > 32
      )
        invalid();
      directChildren(list, ['Link']);
      const inputs = list.children.map((child) => child.attr.value);
      if (type === 'Part::MultiFuse') return { kind: 'union', inputs };
      const behavior = value(p, 'Behavior', 'App::PropertyEnumeration', 'Integer').value;
      if (behavior === '0') return { kind: 'intersection', inputs };
      if (behavior === '1') return { kind: 'intersection', inputs, combineTools: true };
      return invalid('Unsupported FreeCAD intersection mode.');
    }
    case 'Part::Cut':
    case 'Part::Fuse':
    case 'Part::Common':
      return {
        kind:
          type === 'Part::Cut' ? 'difference' : type === 'Part::Fuse' ? 'union' : 'intersection',
        inputs: [link(p, 'Base'), link(p, 'Tool')],
      };
    case 'Part::Fillet':
    case 'Part::Chamfer': {
      const base = link(p, 'Base');
      const file = value(p, 'Edges', 'Part::PropertyFilletEdges', 'FilletEdges').file;
      if (!/^(?:Edges\d*|Solid\d+(?:Stock|Tool\d+)?Edges)$/.test(file)) invalid();
      const bytes = consume(members, file);
      if (
        bytes.length < 24 ||
        bytes.length > 1284 ||
        bytes.readUInt32LE(0) * 20 + 4 !== bytes.length
      )
        invalid();
      const distance = bytes.readDoubleLE(8),
        edges = [];
      if (!Number.isFinite(distance) || distance < 0.01 || distance > 500) invalid();
      for (let pos = 4; pos < bytes.length; pos += 20) {
        if (bytes.readDoubleLE(pos + 4) !== distance || bytes.readDoubleLE(pos + 12) !== distance)
          invalid('Use equal distances for each FreeCAD edge treatment.');
        const index = bytes.readUInt32LE(pos);
        if (!index || edges.includes(index)) invalid();
        edges.push(index);
      }
      if (p.has('EdgeLinks')) {
        const links = only(p.get('EdgeLinks'), 'LinkSub');
        if (
          links.attr.value !== base ||
          numeric(links.attr.count) !== edges.length ||
          links.children.length !== edges.length ||
          links.children.some((v, i) => v.tag !== 'Sub' || v.attr.value !== 'Edge' + edges[i])
        )
          invalid();
      }
      return { kind: type === 'Part::Fillet' ? 'fillet' : 'chamfer', base, edges, distance };
    }
    default:
      invalid();
  }
}

function readView(members) {
  const views = new Map();
  if (!members.has('GuiDocument.xml')) return views;
  const gui = freeCadXml(consume(members, 'GuiDocument.xml'));
  directChildren(gui, ['Expand', 'ViewProviderData', 'Camera']);
  const list = only(gui, 'ViewProviderData');
  if (numeric(list.attr.Count) !== list.children.length) invalid();
  for (const view of list.children) {
    const key = view.attr.name;
    if (view.tag !== 'ViewProvider' || views.has(key)) invalid();
    const p = properties(view);
    const transparency = numeric(value(p, 'Transparency', 'App::PropertyPercent', 'Integer').value);
    let color;
    if (p.has('ShapeAppearance')) {
      const { file, version } = value(
        p,
        'ShapeAppearance',
        'App::PropertyMaterialList',
        'MaterialList',
      );
      if (!/^ShapeAppearance\d*$/.test(file) || version !== '3') invalid();
      const data = consume(members, file);
      const count = data.length >= 4 ? data.readUInt32LE(0) : 0;
      if (!count || count > 100000 || data.length !== 4 + count * 36) invalid();
      color = data.readUInt32LE(8) >>> 8;
      // MultiFuse can repeat one material for every face. The packed
      // material block precedes two arrays of empty texture/UUID strings.
      for (let i = 1; i < count; i++)
        if (data.readUInt32LE(8 + i * 24) >>> 8 !== color)
          invalid('Use one appearance per FreeCAD solid.');
    } else {
      color = numeric(value(p, 'ShapeColor', 'App::PropertyColor', 'PropertyColor').value) >>> 8;
    }
    if (!Number.isInteger(transparency) || transparency < 0 || transparency > 100) invalid();
    for (const name of ['LineColorArray', 'PointColorArray']) {
      if (!p.has(name)) continue;
      const file = only(p.get(name), 'ColorList').attr.file;
      if (!/^(?:Line|Point)ColorArray\d*$/.test(file)) invalid();
      consume(members, file);
    }
    views.set(key, { transparency, color });
  }
  return views;
}

// New Part primitives acquire deterministic document-scoped IDs. The first
// OpenPE Save records them explicitly, as it does for interactive creation.
function newPartId(namespace, name, id) {
  const hex = createHash('sha256')
    .update(JSON.stringify([namespace, name, id]))
    .digest('hex');
  return hex.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-8$3-a$4-$5');
}

// Read only the declarative Part subset. The input XML, material files and
// BReps stay at the host. A fresh geometric check precedes publication.
export function readFreeCadDocument(bytes) {
  const members = freeCadMembers(bytes);
  const doc = freeCadXml(consume(members, 'Document.xml'));
  directChildren(doc, ['StringHasher', 'Properties', 'Objects', 'ObjectData']);
  if (
    doc.attr.SchemaVersion !== '4' ||
    doc.attr.FileVersion !== '1' ||
    applicationString(properties(doc), 'CreatedBy') !== 'OpenPE'
  )
    invalid('Choose the .FCStd saved from OpenPE Assembly.');
  const objects = only(doc, 'Objects'),
    data = only(doc, 'ObjectData');
  const count = numeric(objects.attr.Count);
  if (
    count < 1 ||
    count > 256 ||
    count !== numeric(data.attr.Count) ||
    count !== data.children.length
  )
    invalid();
  directChildren(objects, ['Object', 'ObjectDeps']);
  directChildren(data, ['Object']);
  const declarations = new Map(),
    ids = new Set();
  for (const item of objects.children) {
    if (item.tag !== 'Object') continue;
    const { name, type, id, Invalid, Error } = item.attr;
    if (!allowed.has(type)) invalid(`Unsupported FreeCAD feature: ${String(type).slice(0, 55)}.`);
    if (
      !/^[A-Za-z_][A-Za-z0-9_]{0,89}$/.test(name) ||
      !/^\d{1,12}$/.test(id) ||
      declarations.has(name) ||
      ids.has(id) ||
      Invalid ||
      Error
    )
      invalid();
    declarations.set(name, { id, type });
    ids.add(id);
  }
  if (declarations.size !== count) invalid();
  const views = readView(members);
  if (views.size && views.size !== count) invalid();
  const shapes = new Map();
  const nodes = data.children.map((item) => {
    const key = item.attr.name;
    const decl = declarations.get(key);
    if (!decl || shapes.has(key) || (views.size && !views.has(key))) invalid();
    const { type, id } = decl;
    directChildren(item, ['Extensions', 'Properties']);
    for (const extension of only(item, 'Extensions', true)?.children ?? [])
      if (
        extension.tag !== 'Extension' ||
        !['Part::AttachExtension', 'Part::PrismExtension'].includes(extension.attr.type)
      )
        invalid();
    const p = properties(item);
    for (const name of p.keys())
      if (!common.has(name) && !allowed.get(type).includes(name))
        invalid(`Unsupported FreeCAD property: ${name.slice(0, 60)}.`);
    for (const [name, tag] of [
      ['ExpressionEngine', 'ExpressionEngine'],
      ['AttachmentSupport', 'LinkSubList'],
    ]) {
      if (!p.has(name)) continue;
      const child = only(p.get(name), tag);
      if (numeric(child.attr.count) !== 0 || child.children.length)
        invalid('Remove expressions and external links before updating Assembly.');
    }
    if (p.has('MapMode') && numeric(only(p.get('MapMode'), 'Integer').attr.value) !== 0) invalid();
    const label = applicationString(p, 'Label');
    const original = readRecipe(p);
    const placement = value(p, 'Placement', 'App::PropertyPlacement', 'PropertyPlacement');
    const [x, y, z, qx, qy, qz, w] = ['Px', 'Py', 'Pz', 'Q0', 'Q1', 'Q2', 'Q3'].map((k) =>
      numeric(placement[k]),
    );
    const path = value(p, 'Shape', 'Part::PropertyPartShape', 'Part').file;
    if (path !== key + '.Shape.brp' && path !== key + '.brp') invalid();
    const shape = consume(members, path);
    if (
      !/^(?:DBRep_DrawableShape\n)?\nCASCADE Topology V[123], /.test(
        shape.subarray(0, 80).toString('latin1'),
      ) ||
      !shape.includes('\nSo\n') ||
      !/\n\+1 \d+ \s*$/.test(shape.subarray(-60).toString('latin1'))
    )
      invalid('Recompute the FreeCAD parts before saving.');
    shapes.set(key, shape);
    const map = only(p.get('Shape'), 'ElementMap2', true);
    if (map) {
      if (map.attr.file !== key + '.Shape.Map.txt') invalid();
      consume(members, map.attr.file);
    }
    return {
      key,
      label,
      id,
      original,
      position: { x, y, z },
      quaternion: { x: qx, y: qy, z: qz, w },
      ...views.get(key),
      ...readShape(type, p, members),
    };
  });
  const baseIds = nodes.flatMap((node) => (node.original ? [node.original.id] : []));
  if (new Set(baseIds).size !== baseIds.length)
    invalid('Duplicate OpenPE part identity in FreeCAD.');
  const edgeInputs = new Set();
  for (const node of nodes) {
    node.id = newPartId(baseIds[0], node.key, node.id);
    if (node.edges && declarations.get(node.base)?.type !== 'Part::Box') {
      if (edgeInputs.has(node.base)) invalid('FreeCAD treatments cannot share their input.');
      edgeInputs.add(node.base);
      node.curves = freeCadEdgesOf(shapes.get(node.base), node.edges);
    }
  }
  for (const name of members.keys()) {
    if (name !== 'StringHasher.Table.txt' && name !== 'thumbnails/Thumbnail.png')
      invalid('Unsupported attachment in the FreeCAD document.');
  }
  const { model, roots } = freeCadModel(nodes);
  return { model, roots: roots.map((key) => shapes.get(key)) };
}

async function compareShapes(saved, rebuilt, model, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./shapes-worker.mjs', import.meta.url), {
    workerData: { saved, rebuilt },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 256 },
  });
  const result = Promise.withResolvers();
  const abort = () => result.reject(signal.reason);
  const timeout = setTimeout(
    () => result.reject(new Error('FreeCAD shape verification timed out.')),
    45000,
  );
  signal.addEventListener('abort', abort, { once: true });
  try {
    worker.once('message', result.resolve);
    worker.once('error', result.reject);
    worker.once('exit', () => result.reject(new Error('FreeCAD verification interrupted.')));
    const { ok, mismatch, differentCount } = await result.promise;
    if (!ok) {
      if (Number.isInteger(mismatch)) {
        const name = model.objects[mismatch].name;
        if (differentCount)
          invalid(
            `"${name}" would change the number of solids. Keep the parts separate in FreeCAD.`,
          );
        invalid(`"${name}" differs from its FreeCAD features. Recompute and save in FreeCAD.`);
      }
      invalid('Unable to verify the FreeCAD solids. Recompute before saving.');
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    await worker.terminate();
  }
}

export async function importAssemblyArchive(
  bytes,
  signal = new AbortController().signal,
  resourceRoot,
) {
  signal.throwIfAborted();
  if (isAssemblyArchive(bytes)) return readAssemblyArchive(bytes);
  const { model, roots } = readFreeCadDocument(bytes);
  const candidate = await createAssemblyArchive(model, signal, resourceRoot);
  const members = freeCadMembers(candidate);
  const rebuilt = model.objects.map((_, i) => members.get(`Solid${i + 1}.brp`));
  await compareShapes(roots, rebuilt, model, signal);
  signal.throwIfAborted();
  return assemblyDocument(model);
}
