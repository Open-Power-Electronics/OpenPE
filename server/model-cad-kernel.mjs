import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { engineeringResources } from './engineering-resources.mjs';
import { logicalSuffixOfCanonical } from './host-path.cjs';
import { hostSolverPlatform } from './solver-platform.mjs';
import { createStepParserPool } from './library/service.mjs';
import { validateComponentStepBodies } from './generated/component-step-format.mjs';
import {
  assemblyArchive,
  assemblyFeatures,
  maxAssemblyBytes,
  placeAssemblyShape,
} from './generated/project-format.mjs';
import {
  modelCadGeometryKey,
  modelCadRequiresPreparation,
  modelCadSelectableEdges,
  modelCadShape,
  validateModelCad,
  validateModelCadObject,
  validateModelCadShape,
} from './generated/model-cad-format.mjs';

const failure = (message) => new Error(`Model CAD: ${message}`);

/** Intrinsic XYZ pose: apply local Z, Y, X rotations, then translation. */
export function appendModelCadPose(lines, volumes, position, rotation) {
  for (const [axis, angle] of [
    [[0, 0, 1], rotation.z],
    [[0, 1, 0], rotation.y],
    [[1, 0, 0], rotation.x],
  ])
    if (angle !== 0)
      lines.push(
        `Rotate {{${axis.join(',')}}, {0,0,0}, ${angle}*Pi/180} { Volume{${volumes}()}; }`,
      );
  lines.push(
    `Translate {${[position.x, position.y, position.z].join(',')}} { Volume{${volumes}()}; }`,
  );
}

// The callers validate their own size ranges. Package leads can be much thinner
// than the minimum dimension of a project-level mechanical CAD object.
function appendPrimitive(lines, tag, result, { kind, size, topDiameterMm }) {
  lines.push(
    kind === 'cone' || topDiameterMm !== undefined
      ? `Cone(${tag}) = {0,0,${-size.z / 2},0,0,${size.z},${size.x / 2},${kind === 'cone' ? 0 : topDiameterMm / 2},2*Pi};`
      : kind === 'sphere'
        ? `Sphere(${tag}) = {0,0,0,${size.x / 2}};`
      : kind === 'cylinder'
        ? `Cylinder(${tag}) = {0,0,${-size.z / 2},0,0,${size.z},${size.x / 2},2*Pi};`
        : `Box(${tag}) = {${[-size.x / 2, -size.y / 2, -size.z / 2, size.x, size.y, size.z].join(',')}};`,
    `${result}() = {${tag}};`,
  );
}

/** Independent footprint-local solids. Keep the model origin at the package anchor. */
export function componentStepGeometry(input) {
  const bodies = validateComponentStepBodies(input);
  const lines = ['SetFactory("OpenCASCADE");'];
  for (const [index, body] of bodies.entries()) {
    let posed = `solid${index}`;
    if (modelCadRequiresPreparation(body)) {
      posed = appendModelCadShape(lines, modelCadShape(body), `part${index}`);
    } else {
      const tag = `volume${index}`;
      lines.push(`${tag} = newv;`);
      appendPrimitive(lines, tag, posed, body);
    }
    if (body.bore !== undefined) {
      // Overrun each end face so the through cut never depends on a coincident cap.
      const tool = `tool${index}`;
      const result = posed;
      posed = `ring${index}`;
      lines.push(
        `${tool} = newv;`,
        `Cylinder(${tool}) = {0,0,${-body.size.z / 2 - 0.01},0,0,${body.size.z + 0.02},${body.bore / 2},2*Pi};`,
        `${posed}() = BooleanDifference{ Volume{${result}()}; Delete; }{ Volume{${tool}}; Delete; };`,
        `If (#${posed}() != 1)`,
        '  Error("The bore must leave one solid.");',
        'EndIf',
      );
    }
    appendModelCadPose(lines, posed, body.position, {
      x: body.rotationX ?? 0,
      y: body.rotationY ?? 0,
      z: body.rotation,
    });
  }
  lines.push('Save "enclosure.step";', '');
  return lines.join('\n');
}

/** Fixed OCC construction, receiving finite validated shape data, never user script text. */
export function appendModelCadShape(lines, input, prefix = 'cad') {
  const shape = validateModelCadShape(input);
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix)) throw failure('Invalid geometry namespace.');
  let serial = 0;
  const name = (kind) => `${prefix}_${kind}${++serial}`;
  const allocate = (kind, next) => {
    const variable = name(kind);
    lines.push(`${variable} = ${next};`);
    return variable;
  };
  const ensureVolume = (result) => {
    lines.push(
      `If (#${result}() == 0)`,
      '  Error("The CAD operation produced no solid.");',
      'EndIf',
      `For ${result}_i In {0:#${result}()-1}`,
      `  ${result}_mass() = Mass Volume{${result}(${result}_i)};`,
      `  If (${result}_mass(0) < 1e-9)`,
      '    Error("The CAD operation produced an empty solid.");',
      '  EndIf',
      'EndFor',
    );
  };
  const baseBounds = (body) => {
    const catalog = modelCadSelectableEdges(body);
    return body.edgeTreatment.edges.map(identity => {
      const edge = catalog.find((candidate) => candidate.id === identity);
      if (!edge) throw failure('A selected edge is unavailable on this base shape.');
      const min =
        edge.kind === 'line'
          ? {
              x: Math.min(edge.start.x, edge.end.x),
              y: Math.min(edge.start.y, edge.end.y),
              z: Math.min(edge.start.z, edge.end.z),
            }
          : {
              x: edge.center.x - edge.radiusMm,
              y: edge.center.y - edge.radiusMm,
              z: edge.center.z,
            };
      const max =
        edge.kind === 'line'
          ? {
              x: Math.max(edge.start.x, edge.end.x),
              y: Math.max(edge.start.y, edge.end.y),
              z: Math.max(edge.start.z, edge.end.z),
            }
          : {
              x: edge.center.x + edge.radiusMm,
              y: edge.center.y + edge.radiusMm,
              z: edge.center.z,
            };
      return {min,max};
    });
  };
  const selectedEdges = (result, treatment, boundaries) => {
    const stem = name('selectedEdges');
    lines.push(
      `${stem}_faces() = Boundary{ Volume{${result}()}; };`,
      `${stem}_curves() = {};`,
      `${stem}_surfaces() = {};`,
    );
    for (const {min,max,lengthMm} of boundaries) {
      const expected = [min.x, min.y, min.z, max.x, max.y, max.z];
      lines.push(
        `${stem}_match = -1;`,
        `${stem}_surface = -1;`,
        `${stem}_ambiguous = 0;`,
        `For ${stem}_i In {0:#${stem}_faces()-1}`,
        `  ${stem}_face = Fabs(${stem}_faces(${stem}_i));`,
        `  ${stem}_edges() = Boundary{ Surface{${stem}_face}; };`,
        `  For ${stem}_j In {0:#${stem}_edges()-1}`,
        `    ${stem}_curve = Fabs(${stem}_edges(${stem}_j));`,
        `    ${stem}_box() = BoundingBox Curve{${stem}_curve};`,
        ...(lengthMm === undefined ? [] : [`    ${stem}_length() = Mass Curve{${stem}_curve};`]),
        `    If (${expected.map((value, index) => `Fabs(${stem}_box(${index})-(${value}))<1e-5`).join(' && ')}${lengthMm === undefined ? '' : ` && Fabs(${stem}_length(0)-(${lengthMm}))<1e-5`})`,
        `      If (${stem}_match == -1)`,
        `        ${stem}_match = ${stem}_curve;`,
        `        ${stem}_surface = ${stem}_face;`,
        `      ElseIf (${stem}_match != ${stem}_curve)`,
        `        ${stem}_ambiguous = 1;`,
        '      EndIf',
        '    EndIf',
        '  EndFor',
        'EndFor',
        `If (${stem}_match == -1 || ${stem}_ambiguous)`,
        '  Error("The selected edge is missing or ambiguous on the base solid.");',
        'EndIf',
        `${stem}_curves() += {${stem}_match};`,
        `${stem}_surfaces() += {${stem}_surface};`,
      );
    }
    const next = name('edgeResult');
    lines.push(
      treatment.kind === 'fillet'
        ? `${next}() = Fillet{${result}()}{${stem}_curves()}{${treatment.distanceMm}};`
        : `${next}() = Chamfer{${result}()}{${stem}_curves()}{${stem}_surfaces()}{${treatment.distanceMm}};`,
    );
    ensureVolume(next);
    return next;
  };
  const build = (body) => {
    const { size } = body;
    let result = name('solid');
    if (body.kind === 'boolean') {
      const [first, second] = body.boolean.operands.map((operand) => {
        const item = build(operand.shape);
        appendModelCadPose(lines, item, operand.position, operand.rotation);
        return item;
      });
      const operation = {
        union: 'BooleanUnion',
        difference: 'BooleanDifference',
        intersection: 'BooleanIntersection',
      }[body.boolean.operation];
      lines.push(
        `${result}() = ${operation}{ Volume{${first}()}; Delete; }{ Volume{${second}()}; Delete; };`,
      );
    } else if (body.kind === 'extrusion') {
      const z = -size.z / 2;
      let surface;
      if (body.profile.kind === 'rectangle' || body.profile.kind === 'circle') {
        surface = allocate('surface', 'news');
        lines.push(
          body.profile.kind === 'circle'
            ? `Disk(${surface}) = {0,0,${z},${size.x / 2},${size.y / 2}};`
            : `Rectangle(${surface}) = {${-size.x / 2},${-size.y / 2},${z},${size.x},${size.y}};`,
        );
      } else {
        const points = body.profile.points.map((point) => {
          const tag = allocate('point', 'newp');
          lines.push(`Point(${tag}) = {${point.x},${point.y},${z}};`);
          return tag;
        });
        const curves = points.map((point, index) => {
          const tag = allocate('curve', 'newl');
          lines.push(`Line(${tag}) = {${point},${points[(index + 1) % points.length]}};`);
          return tag;
        });
        const loop = allocate('loop', 'newcl');
        surface = allocate('surface', 'news');
        lines.push(
          `Curve Loop(${loop}) = {${curves.join(',')}};`,
          `Plane Surface(${surface}) = {${loop}};`,
        );
      }
      const extrude = name('extrude');
      lines.push(
        `${extrude}() = Extrude {0,0,${size.z}} { Surface{${surface}}; };`,
        `${result}() = {${extrude}(1)};`,
      );
    } else {
      appendPrimitive(lines, allocate('volume', 'newv'), result, body);
    }
    ensureVolume(result);
    if (body.edgeTreatment) result = selectedEdges(result, body.edgeTreatment, baseBounds(body));
    for (const finish of body.finishes ?? []) result = selectedEdges(result, finish, finish.edges);
    return result;
  };
  return build(shape);
}

/** One object's local shape; world pose is applied by its retained renderer mesh. */
export function modelCadStepGeometry(input) {
  const object = validateModelCadObject(input);
  const lines = ['SetFactory("OpenCASCADE");'];
  appendModelCadShape(lines, modelCadShape(object));
  lines.push('Save "enclosure.step";', '');
  return lines.join('\n');
}

/** Host-only fixed CAD execution. Script and filenames are generated by this module. */
function modelCadEnvironment(runtime, stage) {
  const platform = hostSolverPlatform();
  const toolDirectory = path.dirname(runtime.gmsh);
  if (platform === 'win32-x64') {
    if (!process.env.SystemRoot)
      throw new Error('Windows SystemRoot is required for bundled Gmsh.');
    return {
      SystemRoot: process.env.SystemRoot,
      PATH: [toolDirectory, path.join(process.env.SystemRoot, 'System32')].join(';'),
      TEMP: stage,
      TMP: stage,
      OMP_NUM_THREADS: '1',
    };
  }
  if (platform !== 'darwin-arm64' && platform !== 'linux-x64')
    throw new Error(`Unsupported OpenPE solver platform ${platform}.`);
  // Fresh environment: no inherited loader variables or user PATH. Gmsh loads through its rpath.
  return {
    PATH: ['/usr/bin', '/bin', toolDirectory].join(':'),
    TMPDIR: stage,
    OMP_NUM_THREADS: '1',
  };
}

async function runCadGeometry(source, signal, resourceRoot, collect) {
  const runtime = await engineeringResources(signal, resourceRoot);
  return runVerifiedGeometry(source, signal, runtime, collect);
}

async function runVerifiedGeometry(source, signal, runtime, collect) {
  signal.throwIfAborted();
  const stage = await mkdtemp(path.join(tmpdir(), 'openpe-model-cad-'));
  try {
    await writeFile(path.join(stage, 'enclosure.geo'), source);
    await new Promise((resolve, reject) => {
      let log = '',
        timedOut = false;
      const child = spawn(runtime.gmsh, ['enclosure.geo', '-0', '-nopopup', '-v', '3'], {
        cwd: stage,
        windowsHide: true,
        env: modelCadEnvironment(runtime, stage),
      });
      const cancel = () => child.kill();
      const timeout = setTimeout(() => {
        timedOut = true;
        cancel();
      }, 60_000);
      timeout.unref();
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      const append = (chunk) => {
        log = (log + chunk.toString()).slice(-12000);
      };
      child.stdout.on('data', append);
      child.stderr.on('data', append);
      child.once('error', (error) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        if (signal.aborted) reject(signal.reason || failure('Geometry preparation cancelled.'));
        else if (timedOut) reject(failure('Geometry preparation exceeded its 60 second limit.'));
        else if (code !== 0 || /Error\s*:/i.test(log))
          reject(failure(`Geometry preparation failed. ${log}`));
        else resolve();
      });
    });
    signal.throwIfAborted();
    return await collect(async (name, budget) => {
      signal.throwIfAborted();
      const file = path.join(stage, name);
      const info = await lstat(file);
      if (
        !info.isFile() ||
        info.isSymbolicLink() ||
        info.size < 100 ||
        info.size > budget ||
        !logicalSuffixOfCanonical(path.resolve(file), await realpath(file))
      )
        throw failure('The CAD artifact is not a bounded regular file.');
      const bytes = await readFile(file, { signal });
      if (bytes.length !== info.size) throw failure('The CAD artifact changed during preparation.');
      return bytes;
    });
  } finally {
    const owned = path.resolve(stage);
    if (
      path.dirname(owned).toLowerCase() !== path.resolve(tmpdir()).toLowerCase() ||
      !path.basename(owned).startsWith('openpe-model-cad-')
    )
      throw failure('Invalid CAD work directory.');
    await rm(owned, { recursive: true, force: true });
  }
}

async function readStep(read, file, budget) {
  const bytes = await read(file, budget);
  if (
    !bytes.subarray(0, 100).toString('ascii').includes('ISO-10303-21;') ||
    !bytes.subarray(-100).toString('ascii').includes('END-ISO-10303-21;')
  )
    throw failure('Geometry preparation did not produce a complete STEP artifact.');
  return bytes;
}

export async function runModelCadStep(source, signal = new AbortController().signal, resourceRoot) {
  return runCadGeometry(source, signal, resourceRoot, (read) =>
    readStep(read, 'enclosure.step', 30_000_000),
  );
}

// Verification belongs to this one, fully validated request. Never retain
// the runtime across requests or take resource paths from the renderer.
async function openingKernel(signal, resourceRoot) {
  const runtime = await engineeringResources(signal, resourceRoot);
  return (objects) => openingSteps(objects, signal, runtime);
}

async function openingSteps(objects, signal, runtime) {
  const lines = [];
  const files = objects.map((object, index) => {
    if (index) lines.push('Delete Model;');
    lines.push('SetFactory("OpenCASCADE");');
    appendModelCadShape(lines, modelCadShape(object), `preview${index}`);
    const file = `preview${index}.step`;
    lines.push(`Save "${file}";`);
    return file;
  });
  return runVerifiedGeometry(lines.join('\n') + '\n', signal, runtime, async (read) => {
    const steps = [];
    let remaining = 30_000_000;
    for (const file of files) {
      const step = await readStep(read, file, remaining);
      remaining -= step.length;
      steps.push(step);
    }
    return steps;
  });
}

/** FreeCAD needs one independent BRep per feature. Construct each distinct
 * local shape once with exactly the preview/STEP operations. Reset the OCC
 * model between shapes so overlapping bodies cannot fuse or leak across files. */
export async function createAssemblyArchive(
  input,
  signal = new AbortController().signal,
  resourceRoot,
) {
  signal.throwIfAborted();
  const model = validateModelCad(structuredClone(input));
  if (!model.objects.length) return assemblyArchive(model, []);
  const features = assemblyFeatures(model);
  const lines = [];
  const shapes = new Map();
  const files = features.map(({ shape, offset }) => {
    const key = JSON.stringify([modelCadGeometryKey(shape), offset]);
    if (shapes.has(key)) return shapes.get(key);
    if (shapes.size) lines.push('Delete Model;');
    lines.push('SetFactory("OpenCASCADE");');
    const volumes = appendModelCadShape(lines, shape, `solid${shapes.size}`);
    if (offset.x || offset.y || offset.z)
      appendModelCadPose(lines, volumes, offset, { x: 0, y: 0, z: 0 });
    const file = `solid${shapes.size}.brep`;
    lines.push(`Save "${file}";`);
    shapes.set(key, file);
    return file;
  });
  return runCadGeometry(lines.join('\n') + '\n', signal, resourceRoot, async (read) => {
    const results = new Map();
    const parts = [];
    let remaining = maxAssemblyBytes;
    for (const [i, file] of files.entries()) {
      if (!results.has(file)) results.set(file, (await read(file, remaining)).toString('utf8'));
      const shape = placeAssemblyShape(results.get(file), features[i].pose);
      remaining -= shape.length;
      if (remaining < 0) throw failure('Assembly .FCStd exceeds 32 MB.');
      parts.push(shape);
    }
    return assemblyArchive(model, parts);
  });
}

function previewMeshes(input) {
  if (!Array.isArray(input) || !input.length || input.length > 64)
    throw failure('The operation produced no bounded solid preview.');
  let values = 0;
  const meshes = input.map((mesh, index) => {
    const positions = mesh?.attributes?.position?.array;
    const normals = mesh?.attributes?.normal?.array;
    const indices = mesh?.index?.array;
    if (
      !Array.isArray(positions) ||
      !positions.length ||
      positions.length % 3 ||
      positions.some((n) => !Number.isFinite(n) || Math.abs(n) > 1_000_000) ||
      !Array.isArray(indices) ||
      !indices.length ||
      indices.length % 3 ||
      indices.some((n) => !Number.isInteger(n) || n < 0 || n >= positions.length / 3) ||
      (normals !== undefined &&
        (!Array.isArray(normals) ||
          normals.length !== positions.length ||
          normals.some((n) => !Number.isFinite(n))))
    )
      throw failure('The kernel returned invalid preview geometry.');
    values += positions.length + indices.length + (normals?.length ?? 0);
    if (values > 6_000_000) throw failure('The operation exceeds the preview complexity limit.');
    return {
      name: `CAD solid ${index + 1}`,
      attributes: {
        position: { array: [...positions] },
        ...(normals === undefined ? {} : { normal: { array: [...normals] } }),
      },
      index: { array: [...indices] },
    };
  });
  return { meshes, values };
}

/**
 * Bounded, retryable local preview cache; native shape data is the only input.
 * @param {{resourceRoot?: string, createStep?: typeof runModelCadStep, openKernel?: typeof openingKernel,
 * parseStep?: (bytes: Uint8Array, signal: AbortSignal) => Promise<{meshes: unknown}>}} [options]
 */
export function createModelCadPreviewService({
  resourceRoot,
  createStep = runModelCadStep,
  openKernel = openingKernel,
  parseStep,
} = {}) {
  const parsers = parseStep ? null : createStepParserPool();
  const parse = parseStep ?? ((bytes, signal) => parsers.run(bytes, signal));
  const cache = new Map();
  const shutdown = new AbortController();
  let active = 0,
    cacheBytes = 0;
  function describe(input) {
    const object = validateModelCadObject(structuredClone(input));
    const shapeKey = modelCadGeometryKey(object);
    const key = createHash('sha256').update(shapeKey).digest('hex');
    return { object, shapeKey, key };
  }

  function lookup({ key, shapeKey }) {
    const cached = cache.get(key);
    if (!cached || cached.result.shapeKey !== shapeKey) return;
    cache.delete(key);
    cache.set(key, cached);
    return cached.result;
  }

  function store({ key, shapeKey }, converted) {
    const { meshes, values } = previewMeshes(converted.meshes);
    const result = { shapeKey, meshes };
    const size = JSON.stringify(result).length * 2 + values * 8;
    if (size <= 64 * 1024 * 1024) {
      // Another consumer can finish an identical shape during conversion.
      if (cache.has(key)) {
        cacheBytes -= cache.get(key).size;
        cache.delete(key);
      }
      while (cache.size >= 16 || cacheBytes + size > 64 * 1024 * 1024) {
        const first = cache.keys().next().value;
        cacheBytes -= cache.get(first).size;
        cache.delete(first);
      }
      cache.set(key, { size, result: structuredClone(result) });
      cacheBytes += size;
    }
    return result;
  }

  async function generate(shapes, signal) {
    const slots = shapes.length > 2 ? 2 : 1;
    if (active + slots > 2)
      throw failure('Two CAD previews are preparing. Retry after one finishes.');
    active += slots;
    const work = AbortSignal.any([signal, shutdown.signal]);
    const convert = async (shape, bytes) => {
      work.throwIfAborted();
      const converted = await parse(bytes, work);
      work.throwIfAborted();
      return store(shape, converted);
    };
    let releaseParser;
    try {
      releaseParser = parsers?.prepare(active);
      if (shapes.length === 1) {
        const bytes = await createStep(modelCadStepGeometry(shapes[0].object), work, resourceRoot);
        return await convert(shapes[0], bytes);
      }
      const createSteps = await openKernel(work, resourceRoot);
      work.throwIfAborted();
      const groups = Array.from({ length: slots }, (_, n) =>
        shapes.filter((_, index) => index % slots === n),
      );
      // One parser per group. Even on failure the slots remain reserved
      // until both jobs have finished and their staging areas are closed.
      const results = await Promise.allSettled(
        groups.map(async (group) => {
          const steps = await createSteps(group.map((shape) => shape.object));
          if (steps.length !== group.length) throw failure('Missing preview artifacts.');
          for (const [index, bytes] of steps.entries()) await convert(group[index], bytes);
        }),
      );
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    } finally {
      releaseParser?.();
      active -= slots;
    }
  }

  return {
    async preview(input, signal = new AbortController().signal) {
      if (shutdown.signal.aborted || signal.aborted) throw failure('Preview cancelled.');
      if (JSON.stringify(input)?.length > 512_000)
        throw failure('The preview request is too large.');
      const shape = describe(input);
      const cached = lookup(shape);
      return cached ? structuredClone(cached) : generate([shape], signal);
    },
    async prepare(objects, signal = new AbortController().signal) {
      if (shutdown.signal.aborted || signal.aborted) throw failure('Preview cancelled.');
      if (!Array.isArray(objects) || !objects.length || objects.length > 16 ||
          JSON.stringify(objects).length > 512_000)
        throw failure('Expected one to sixteen bounded CAD objects.');
      const shapes = objects.map(describe);
      const missing = new Map();
      for (const shape of shapes) if (!lookup(shape)) missing.set(shape.shapeKey, shape);
      if (missing.size) await generate([...missing.values()], signal);
    },
    close() {
      shutdown.abort();
      parsers?.close();
      cache.clear();
      cacheBytes = 0;
    },
  };
}
