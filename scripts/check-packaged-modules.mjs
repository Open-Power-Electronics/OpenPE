import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { catalogSteps } from './pack-libraries.mjs';
import { checkInstalledExamples } from './pack-examples.mjs';
import { checkInstalledSolvers } from './pack-solver-sources.mjs';
import { stepPreviewLock, stepPreviewLockFile } from '../server/step-previews.mjs';
import { powerModelLock } from '../server/generated/example-models-lock.mjs';
import {
  pulsimResources,
  pulsimVersion,
  sha256,
} from '../plugins/power-simulation/host/pulsim-resources.mjs';

// ELECTRON_RUN_AS_NODE resolves ESM imports by walking parent directories, which
// can leave app.asar and hit a workspace copy. Resolution uses Electron's
// asar-aware createRequire and rejects every path outside the packaged resources.
// `electron` is the host binary, not an archive dependency.
// Optional dependencies are required only when the binary matches this
// host. electron-builder packages the host install, not the other platform builds.
// asar stat reports the archived mode. Unpacked files keep the executable bit
// Electron extracts for the host, so bin checks stat that extracted file.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');
const workspaceRequire = createRequire(path.join(root, 'package.json'));
const typescript = () => workspaceRequire('typescript');

const hosts = {
  'linux:x64': {
    directory: 'linux-unpacked',
    executable: 'openpe',
    resources: 'resources',
    canvas: '@napi-rs/canvas-linux-x64-gnu',
  },
  'darwin:arm64': {
    directory: 'mac-arm64/OpenPE.app/Contents',
    executable: 'MacOS/OpenPE',
    resources: 'Resources',
    canvas: '@napi-rs/canvas-darwin-arm64',
  },
  'win32:x64': {
    directory: 'win-unpacked',
    executable: 'OpenPE.exe',
    resources: 'resources',
    canvas: '@napi-rs/canvas-win32-x64-msvc',
  },
};

export function packagedHost(platform = process.platform, arch = process.arch, output = 'release') {
  if (!/^release(?:-[a-zA-Z0-9_-]+)?$/.test(output))
    throw new Error('Expected a local release directory name.');
  const host = hosts[`${platform}:${arch}`];
  if (!host)
    throw new Error(
      `Unsupported package host ${platform} ${arch}. OpenPE packages Windows x64, macOS arm64 and Linux x64.`,
    );
  const directory = path.join(root, output, host.directory);
  return {
    executable: path.join(directory, host.executable),
    resources: path.join(directory, host.resources),
    canvas: host.canvas,
  };
}

export function optionalDependencyApplies(
  name,
  lock,
  platform = process.platform,
  arch = process.arch,
) {
  const needle = `node_modules/${name}`;
  const entries = Object.entries(lock.packages).filter(
    ([key]) => key === needle || key.endsWith(`/${needle}`),
  );
  if (!entries.length) throw new Error(`Lockfile is missing optional dependency ${name}.`);
  // Both Linux canvas binaries have identical os/cpu fields in the lock.
  if (name.startsWith('@napi-rs/canvas-')) return name === packagedHost(platform, arch).canvas;
  return entries.some(([, entry]) => {
    if (entry.os && !entry.os.includes(platform)) return false;
    if (entry.cpu && !entry.cpu.includes(arch)) return false;
    return platform !== 'linux' || !entry.libc || entry.libc.includes('glibc');
  });
}

export function collectRuntimeSpecifiers(source, fileName, { dynamicImports = false } = {}) {
  const ts = typescript();
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  );
  if (sourceFile.parseDiagnostics?.length) {
    const diagnostic = sourceFile.parseDiagnostics[0];
    const text = diagnostic.messageText;
    throw new Error(
      `Cannot parse ${fileName}: ${typeof text === 'string' ? text : text.messageText}`,
    );
  }
  const imported = [];
  const required = [];
  const resolved = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      if (!ts.isStringLiteral(node.moduleSpecifier))
        throw new Error(`Module specifier in ${fileName} must be a string literal.`);
      imported.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (expression.kind === ts.SyntaxKind.ImportKeyword) {
        if (dynamicImports) {
          const argument = node.arguments[0];
          if (!argument || !ts.isStringLiteral(argument))
            throw new Error(`Dynamic import in ${fileName} must be a string literal.`);
          imported.push(argument.text);
        }
      } else if (ts.isIdentifier(expression) && expression.text === 'require') {
        const argument = node.arguments[0];
        if (argument && ts.isStringLiteral(argument)) required.push(argument.text);
        else if (dynamicImports)
          throw new Error(`require in ${fileName} must be a string literal.`);
      } else if (
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === 'resolve' &&
        ts.isIdentifier(expression.expression) &&
        expression.expression.text === 'require'
      ) {
        const argument = node.arguments[0];
        if (!argument || !ts.isStringLiteral(argument))
          throw new Error(`require.resolve in ${fileName} must be a string literal.`);
        resolved.push(argument.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { imported, required, resolved };
}

function hostFile(file) {
  const resolved = path.resolve(file);
  const marker = `${path.sep}app.asar${path.sep}`;
  const index = resolved.indexOf(marker);
  if (index < 0) return resolved;
  const extracted = path.join(
    resolved.slice(0, index),
    'app.asar.unpacked',
    resolved.slice(index + marker.length),
  );
  return existsSync(extracted) ? extracted : resolved;
}

function contained(file, directory) {
  const relative = path.relative(directory, path.resolve(file));
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

// CommonJS main can omit its extension. Resolve the declared path inside the
// package, without falling back to an ancestor's copy of the dependency.
export function packagedMain(
  directory,
  manifest,
  resolve = (file, specifier) => createRequire(file).resolve(specifier),
) {
  const entry = path.resolve(directory, manifest.main);
  if (!contained(entry, directory))
    throw new Error(`${manifest.name} entry escapes the package: ${manifest.main}`);
  const resolved = resolve(path.join(directory, 'package.json'), entry);
  if (!contained(resolved, directory))
    throw new Error(`${manifest.name} entry escapes the package: ${resolved}`);
  return path.relative(directory, resolved);
}

function classify(specifier) {
  if (specifier === 'electron') return 'host';
  if (specifier.startsWith('node:') || isBuiltin(specifier)) return 'builtin';
  if (
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(specifier)
  )
    return 'relative';
  return 'bare';
}

function packageName(specifier) {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    if (!scope || !name) throw new Error(`Invalid package specifier ${specifier}.`);
    return `${scope}/${name}`;
  }
  const name = specifier.split('/')[0];
  if (!name) throw new Error(`Invalid package specifier ${specifier}.`);
  return name;
}

function fieldNames(pkg, field) {
  const value = pkg[field];
  if (value === undefined) return [];
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${pkg.name} ${field} is invalid.`);
  return Object.keys(value);
}

function runElectron(host, output) {
  return new Promise((resolve, reject) => {
    const child = spawn(host.executable, [fileURLToPath(import.meta.url), output], {
      cwd: host.resources,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Packaged module check exited with ${signal ?? code}.`));
    });
  });
}

export function checkPackagedExamples(directory) {
  const expected = new Map();
  for (const [stem, model] of Object.entries(powerModelLock.projects))
    expected.set(path.join(stem, model.file), model.sha256);
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error(`Unexpected packaged example entry: ${entry.name}`);
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(directory, file);
    if (expected.has(relative)) {
      if (sha256(readFileSync(file)) !== expected.get(relative))
        throw new Error(`Packaged model does not match its lock: ${relative}`);
      expected.delete(relative);
    } else if (/\.(pdf|lib)$/i.test(entry.name)) {
      throw new Error(`Unexpected packaged reference asset: ${relative}`);
    } else if (
      /^(?:~.*\.lck|_autosave-.*\.kicad_(?:sch|pcb))$|\.(?:kicad_prl|fcbak)$/i.test(entry.name)
    )
      throw new Error(`Packaged example contains a local editor file: ${relative}`);
  }
  if (expected.size) throw new Error(`Missing bundled models: ${[...expected.keys()].join(', ')}`);
}

function checkStepBlocks(directory, hashes) {
  const files = new Set(readdirSync(directory));
  if (files.size !== hashes.size || [...hashes.keys()].some((hash) => !files.has(hash + '.br')))
    throw new Error('Unexpected packaged STEP inventory in ' + directory);
}

async function checkPackagedLibraries(resources, asarPath) {
  const library = path.join(resources, 'kicad', '10.0.0');
  const prepared = path.join(root, 'resources', 'kicad', '10.0.0');
  for (const name of [
    'library-index.jsonl.br',
    'library-blocks.bin',
    'symbols/LICENSE.md',
    'symbols/openpe-source.json',
    'footprints/LICENSE.md',
    'footprints/openpe-source.json',
  ]) {
    if (!readFileSync(path.join(library, name)).equals(readFileSync(path.join(prepared, name))))
      throw new Error(`Packaged KiCad resource differs from the verified source: ${name}`);
  }
  if (
    readdirSync(library, { recursive: true }).some(
      (name) => name === 'library-index.json' || /\.kicad_(?:mod|sym)$/.test(name),
    )
  )
    throw new Error('Loose KiCad definitions duplicate the packaged library.');
  const module = path.join(asarPath, 'server', 'library', 'service.mjs');
  const { createLibraryService } = await import(pathToFileURL(module).href);
  const service = createLibraryService({ root: library, packed: true, allowModelDownloads: false });
  try {
    const symbol = await service.request({ action: 'detail', kind: 'symbols', id: 'Device:R' });
    const footprint = await service.request({
      action: 'detail',
      kind: 'footprints',
      id: 'Resistor_SMD:R_0805_2012Metric',
    });
    if (symbol.error || symbol.name !== 'R' || footprint.pads.length !== 2)
      throw new Error('Packaged KiCad library failed the offline component check.');
  } finally {
    service.close();
  }
  const { readCatalogStep, catalogStepDirectory } = await import(
    pathToFileURL(path.join(asarPath, 'server', 'catalog-steps.mjs')).href
  );
  const models = new Map(catalogSteps().map((entry) => [entry.sha256, entry.size]));
  checkStepBlocks(catalogStepDirectory, models);
  for (const [hash, size] of models) await readCatalogStep(hash, size);
  const lock = readFileSync(path.join(asarPath, 'server', 'step-preview-lock.json'));
  if (!lock.equals(readFileSync(stepPreviewLockFile)))
    throw new Error('Packaged STEP preview lock differs from the reviewed lock.');
  const { readPreparedStep, stepPreviewDirectory } = await import(
    pathToFileURL(path.join(asarPath, 'server', 'step-previews.mjs')).href
  );
  const { assets } = await stepPreviewLock();
  const meshes = new Map(Object.values(assets).map((entry) => [entry.sha256, entry]));
  checkStepBlocks(stepPreviewDirectory, meshes);
  for (const entry of meshes.values()) {
    if (!(await readPreparedStep(entry)))
      throw new Error('Invalid packaged STEP preview ' + entry.sha256);
  }
  if (
    readdirSync(path.join(asarPath, 'resources/example-catalog'), { recursive: true }).some(
      (name) => /\.ste?p$/i.test(name),
    )
  )
    throw new Error('Uncompressed models duplicate the packaged STEP catalog.');
  console.log(
    `Verified ${models.size} distinct catalog STEP models and ${meshes.size} display meshes.`,
  );
}

async function checkPackagedSandbox(asarPath) {
  // The wasm loader is dynamic. Resolving the JS entry alone misses a broken
  // runtime. Run a fixed, data-free command in the shipped isolated worker.
  const worker = new Worker(path.join(asarPath, 'plugins/runtime/sandbox-worker.mjs'), {
    workerData: {
      source: 'registerPlugin({check() {return typeof process === "undefined" && 6 * 7 === 42}})',
      handler: 'check',
      input: null,
      context: null,
    },
    resourceLimits: { maxOldGenerationSizeMb: 96, stackSizeMb: 2 },
  });
  try {
    const [reply] = await once(worker, 'message', { signal: AbortSignal.timeout(5000) });
    if (reply.output !== true) throw new Error('Packaged QuickJS worker failed its self-check.');
  } finally {
    await worker.terminate();
  }
}

async function checkPackagedParser(asarPath, resources) {
  const kernel = readFileSync(path.join(asarPath, 'out/openpe-kernel.wasm'));
  if (!kernel.equals(readFileSync(path.join(root, 'public/openpe-kernel.wasm'))))
    throw new Error('Missing or changed KiCad parser in packaged WebAssembly.');
  const service = (name) => import(pathToFileURL(path.join(asarPath, 'server', 'generated', name)).href);
  const { deferSExprParser } = await service('sexpr-format.mjs');
  const { projectFromNativeFiles } = await service('project-format.mjs');
  let loads = 0;
  deferSExprParser(() => {
    loads++;
    return new WebAssembly.Module(kernel);
  });
  const files = ['emc-flyback.kicad_sch', 'emc-flyback.kicad_pcb'].map((name) => ({
    name,
    source: readFileSync(path.join(resources, 'examples-native', 'emc-flyback', name), 'utf8'),
  }));
  const project = projectFromNativeFiles({ entry: files[0].name, files });
  if (
    loads !== 1 ||
    !project.schematic.parts.length ||
    !project.pcb?.footprints.length ||
    files.some(({ source }, i) => project.nativeFiles?.files[i]?.source !== source)
  )
    throw new Error(
      'The packaged service did not parse the native example with the shared kernel.',
    );
  console.log('Verified the packaged KiCad parser on the native EMC schematic and board.');
}

async function checkPackagedModules({ resources, host }) {
  const asarPath = path.join(resources, 'app.asar');
  const unpackedPath = `${asarPath}.unpacked`;
  if (!existsSync(asarPath)) throw new Error(`Packaged archive is missing: ${asarPath}`);
  const { lock: powerLock } = await pulsimResources(resources);
  const packagedLock = path.join(asarPath, 'plugins/power-simulation/host/pulsim-build.json');
  if (
    JSON.stringify(JSON.parse(readFileSync(packagedLock, 'utf8'))) !== JSON.stringify(powerLock) ||
    sha256(readFileSync(path.join(resources, 'pulsim', pulsimVersion, 'NOTICE.txt'))) !==
      powerLock.notice
  )
    throw new Error('Packaged Pulsim lock or notices changed.');
  checkPackagedExamples(path.join(resources, 'examples-native'));
  checkInstalledExamples(path.join(resources, 'examples-native'));
  await checkInstalledSolvers(resources);
  if (process.platform !== 'darwin') {
    const locales = readdirSync(path.join(resources, '..', 'locales'))
      .filter((name) => name.endsWith('.pak'))
      .sort();
    if (locales.join() !== 'en-GB.pak,en-US.pak,zh-CN.pak,zh-TW.pak')
      throw new Error('Packaged Chromium locales must cover English and both Chinese variants.');
  }
  // PDF.js resolves these resources dynamically, outside the static import scan.
  const pdf = path.join(asarPath, 'node_modules', 'pdfjs-dist');
  for (const asset of [
    'legacy/build/pdf.min.mjs',
    'legacy/build/pdf.worker.min.mjs',
    'cmaps',
    'standard_fonts',
    'wasm',
    'iccs',
  ])
    if (!existsSync(path.join(pdf, asset))) throw new Error(`Missing PDF.js asset: ${asset}`);
  for (const asset of ['legacy/build/pdf.mjs', 'legacy/build/pdf.worker.mjs'])
    if (existsSync(path.join(pdf, asset))) throw new Error(`Duplicate PDF.js build: ${asset}`);
  const libraryModels = readdirSync(path.join(resources, 'kicad', '10.0.0', 'models'), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  const starterModels = [
    'C_0805_2012Metric.step',
    'LICENSE.md',
    'R_0805_2012Metric.step',
    'SOT-23.step',
  ];
  if (JSON.stringify(libraryModels) !== JSON.stringify(starterModels))
    throw new Error('Packaged KiCad models must match the three starter assets and notice.');
  const serverEntry = path.join(asarPath, 'server', 'index.mjs');
  if (!existsSync(serverEntry))
    throw new Error(`Packaged service entry is missing: ${serverEntry}`);
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  if (!lock.packages || typeof lock.packages !== 'object' || Array.isArray(lock.packages))
    throw new Error('package-lock.json has no packages.');
  const requires = new Map();
  const requireFrom = (file) => {
    let value = requires.get(file);
    if (!value) {
      value = createRequire(file);
      requires.set(file, value);
    }
    return value;
  };
  const roots = [asarPath, unpackedPath];
  const insideApp = (file) => roots.some((directory) => contained(file, directory));
  let resolvedCount = 0;
  const resolveInside = (fromFile, specifier) => {
    let resolved;
    try {
      resolved = requireFrom(fromFile).resolve(specifier);
    } catch (error) {
      if (error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED')
        throw new Error(`Cannot resolve ${specifier} from ${fromFile} inside the packaged app.`);
      throw error;
    }
    if (!insideApp(resolved))
      throw new Error(
        `Resolved ${specifier} from ${fromFile} outside the packaged app: ${resolved}`,
      );
    resolvedCount += 1;
    return resolved;
  };
  const owningPackage = (file) => {
    const moduleRoots = [
      path.join(asarPath, 'node_modules'),
      path.join(unpackedPath, 'node_modules'),
    ];
    let directory = path.dirname(path.resolve(file));
    while (
      moduleRoots.some((moduleRoot) => contained(directory, moduleRoot) || directory === moduleRoot)
    ) {
      const manifestPath = path.join(directory, 'package.json');
      if (existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        if (typeof manifest.name === 'string' && manifest.name)
          return { dir: directory, pkgPath: manifestPath, pkg: manifest };
        if (manifest.name !== undefined)
          throw new Error(`Packaged package.json has no name: ${manifestPath}`);
      }
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    throw new Error(`Packaged module is outside a package: ${file}`);
  };
  const containedFile = (directory, relative, name) => {
    if (typeof relative !== 'string' || !relative) throw new Error(`${name} entry is invalid.`);
    const file = path.resolve(directory, relative);
    if (!contained(file, directory))
      throw new Error(`${name} entry escapes the package: ${relative}`);
    if (!existsSync(file)) throw new Error(`${name} entry is missing: ${relative}`);
    if (!insideApp(file)) throw new Error(`${name} entry is outside the packaged app: ${file}`);
    return file;
  };
  const importFile = (resolved, specifier) => {
    const owned = owningPackage(resolved);
    if (classify(specifier) !== 'bare') return resolved;
    const name = packageName(specifier);
    if (owned.pkg.name !== name)
      throw new Error(`Resolved ${specifier} is ${owned.pkg.name} at ${resolved}.`);
    const subpath = specifier === name ? '.' : `./${specifier.slice(name.length + 1)}`;
    const exported = owned.pkg.exports?.[subpath];
    if (typeof exported === 'string') return containedFile(owned.dir, exported, name);
    if (exported && typeof exported === 'object' && typeof exported.import === 'string')
      return containedFile(owned.dir, exported.import, name);
    return resolved;
  };
  const expanded = new Set();
  const packages = new Map();
  const scanQueue = [];
  const scanned = new Set();
  const importFiles = new Set();
  const enqueueScan = (file) => {
    if (scanned.has(file)) return;
    scanned.add(file);
    scanQueue.push(file);
  };
  const assertBins = (manifest, directory) => {
    if (manifest.bin === undefined) return;
    const bins =
      typeof manifest.bin === 'string' ? { [manifest.name]: manifest.bin } : manifest.bin;
    if (!bins || typeof bins !== 'object' || Array.isArray(bins))
      throw new Error(`${manifest.name} bin field is invalid.`);
    for (const relative of Object.values(bins)) {
      if (typeof relative !== 'string' || !relative)
        throw new Error(`${manifest.name} bin path is invalid.`);
      const file = hostFile(containedFile(directory, relative, manifest.name));
      if (!statSync(file).isFile())
        throw new Error(`${manifest.name} bin is not a file: ${relative}`);
      if (process.platform !== 'win32' && (statSync(file).mode & 0o111) === 0)
        throw new Error(`${manifest.name} bin is not executable: ${relative}`);
    }
  };
  const runtimeRelative = (manifest, directory) => {
    const dot = manifest.exports?.['.'];
    if (typeof dot === 'string') return dot;
    if (dot && typeof dot === 'object') {
      const relative =
        typeof dot.import === 'string'
          ? dot.import
          : typeof dot.require === 'string'
            ? dot.require
            : typeof dot.default === 'string'
              ? dot.default
              : null;
      if (!relative) throw new Error(`${manifest.name} export "." has no runtime entry.`);
      return relative;
    }
    if (manifest.exports && typeof manifest.exports === 'object') return null;
    if (manifest.main === false) return null;
    if (typeof manifest.main === 'string' && manifest.main)
      return packagedMain(directory, manifest, resolveInside);
    return existsSync(path.join(directory, 'index.js')) ? 'index.js' : null;
  };
  const findPackagedPackage = (name, fromFile) => {
    const parts = name.split('/');
    let directory = path.dirname(path.resolve(fromFile));
    while (insideApp(directory)) {
      const candidate = path.join(directory, 'node_modules', ...parts, 'package.json');
      if (existsSync(candidate)) {
        if (!insideApp(candidate))
          throw new Error(
            `Resolved ${name} from ${fromFile} outside the packaged app: ${candidate}`,
          );
        resolvedCount += 1;
        return candidate;
      }
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    throw new Error(`Cannot resolve ${name} from ${fromFile} inside the packaged app.`);
  };
  const assertDependency = (name, fromFile) => {
    const manifestPath = findPackagedPackage(name, fromFile);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.name !== name)
      throw new Error(`Packaged package ${manifestPath} is ${manifest.name}, not ${name}.`);
    const owned = { dir: path.dirname(manifestPath), pkgPath: manifestPath, pkg: manifest };
    expandPackage(owned);
    return owned;
  };
  const queueRuntime = (owned) => {
    const relative = runtimeRelative(owned.pkg, owned.dir);
    if (!relative) return;
    const runtime = containedFile(owned.dir, relative, owned.pkg.name);
    importFiles.add(runtime);
    enqueueScan(runtime);
  };
  function expandPackage(owned) {
    if (expanded.has(owned.dir)) return;
    expanded.add(owned.dir);
    packages.set(owned.pkg.name, owned);
    assertBins(owned.pkg, owned.dir);
    const names = new Set(fieldNames(owned.pkg, 'dependencies'));
    const peerMeta = owned.pkg.peerDependenciesMeta || {};
    for (const name of fieldNames(owned.pkg, 'peerDependencies')) {
      const meta = peerMeta[name];
      if (meta?.optional === true) continue;
      names.add(name);
    }
    for (const name of names) assertDependency(name, owned.pkgPath);
    for (const name of fieldNames(owned.pkg, 'optionalDependencies')) {
      if (!optionalDependencyApplies(name, lock)) continue;
      assertDependency(name, owned.pkgPath);
    }
  }
  const drainScans = () => {
    while (scanQueue.length) {
      const file = scanQueue.pop();
      if (!/\.(?:[cm]?js)$/.test(file)) continue;
      const { imported } = collectRuntimeSpecifiers(
        readFileSync(file, 'utf8'),
        path.basename(file),
        {
          dynamicImports: false,
        },
      );
      for (const specifier of new Set(imported)) {
        const kind = classify(specifier);
        if (kind === 'host' || kind === 'builtin') continue;
        const resolved = resolveInside(file, specifier);
        if (kind === 'bare') expandPackage(owningPackage(resolved));
        enqueueScan(importFile(resolved, specifier));
      }
    }
  };
  const note = (file, specifier, mode) => {
    const kind = classify(specifier);
    if (kind === 'host' || kind === 'builtin' || kind === 'relative') return;
    const resolved = resolveInside(file, specifier);
    expandPackage(owningPackage(resolved));
    if (mode === 'resolve') return;
    const runtime = importFile(resolved, specifier);
    importFiles.add(runtime);
    enqueueScan(runtime);
  };
  const walk = (directory) => {
    for (const name of readdirSync(directory)) {
      const file = path.join(directory, name);
      const info = statSync(file);
      if (info.isDirectory()) walk(file);
      else if (info.isFile() && /\.(?:[cm]?js)$/.test(name)) {
        const specifiers = collectRuntimeSpecifiers(readFileSync(file, 'utf8'), name, {
          dynamicImports: true,
        });
        for (const specifier of specifiers.imported) note(file, specifier, 'import');
        for (const specifier of specifiers.required) note(file, specifier, 'require');
        for (const specifier of specifiers.resolved) note(file, specifier, 'resolve');
      }
    }
  };
  walk(path.join(asarPath, 'server'));
  walk(path.join(asarPath, 'electron'));
  walk(path.join(asarPath, 'plugins'));
  const appManifest = JSON.parse(readFileSync(path.join(asarPath, 'package.json'), 'utf8'));
  for (const name of fieldNames(appManifest, 'dependencies'))
    queueRuntime(assertDependency(name, serverEntry));
  drainScans();
  if (!packages.has(host.canvas))
    throw new Error(`Host canvas package ${host.canvas} was not packaged.`);
  requireFrom(serverEntry)(host.canvas);
  const before = new Set(Object.keys(requireFrom(serverEntry).cache));
  for (const file of importFiles) await import(pathToFileURL(file).href);
  await checkPackagedParser(asarPath, resources);
  await checkPackagedLibraries(resources, asarPath);
  await checkPackagedSandbox(asarPath);
  for (const file of Object.keys(requireFrom(serverEntry).cache)) {
    if (before.has(file)) continue;
    if (!insideApp(file)) throw new Error(`Packaged module loaded from outside the app: ${file}`);
  }
  console.log(
    `Packaged service modules resolved inside ${resources} (${resolvedCount} resolutions, ${packages.size} packages).`,
  );
}

const isDirect =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const output = process.argv[2] ?? 'release';
  const host = packagedHost(process.platform, process.arch, output);
  if (process.versions.electron) {
    if (path.resolve(process.cwd()) !== path.resolve(host.resources))
      throw new Error(`Packaged resources path must be ${host.resources}.`);
    await checkPackagedModules({ resources: host.resources, host });
  } else {
    if (!existsSync(host.executable))
      throw new Error(`Packaged executable is missing: ${host.executable}`);
    if (!existsSync(path.join(host.resources, 'app.asar')))
      throw new Error(`Packaged archive is missing: ${path.join(host.resources, 'app.asar')}`);
    await runElectron(host, output);
  }
}
