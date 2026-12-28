import { readdir, readFile } from 'node:fs/promises';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// CommonJS loading skips ESM named-export lexing of the multi-megabyte compiler bundle.
const ts = createRequire(import.meta.url)('typescript');

// Import boundaries implementing assets/architecture.drawio and docs/ARCHITECTURE.md.
// This checks repository source dependencies, not the internals of npm packages,
// IPC authorization, runtime globals or whether a capability has been registered.
const browserAreas = ['api', 'context', 'core', 'lib', 'app', 'components'];
const hostAreas = new Set(['server', 'electron']);
const toolingAreas = new Set(['scripts', 'tests']);
const sourceAreas = [...browserAreas, ...hostAreas, 'plugins', 'public', ...toolingAreas];
const areaOf = (file) => {
  if (!file.startsWith('plugins/')) return file.split('/')[0];
  if (file.includes('/host/') || /plugins\/runtime\/(?:host|sandbox-worker)\.mjs$/.test(file))
    return 'server';
  if (file.includes('/electron/')) return 'electron';
  if (file.includes('/renderer/') || file.endsWith('.tsx')) return 'components';
  return 'lib';
};
const scriptFile = /\.(?:[cm]?[jt]sx?)$/i;
const declarationFile = /\.d\.[cm]?ts$/i;
// Generated declarations describe the bounded runtime facades; they execute no
// domain source. Keep these forwards explicit instead of allowing all host types.
const hostDeclarationSources = new Map([
  ['server/generated/datasheet-format.d.mts', 'lib/example-datasheets.ts'],
  ['server/generated/project-format.d.mts', 'lib/project/model.ts'],
  ['server/generated/manufacturing-format.d.mts', 'lib/export/manufacturing.ts'],
  ['plugins/spice-simulation/host/spice-format.d.mts', 'plugins/spice-simulation/domain/spice.ts'],
  ['plugins/layout-thermal/host/thermal-format.d.mts', 'plugins/layout-thermal/domain/thermal.ts'],
  ['plugins/power-simulation/host/power-format.d.mts', 'plugins/power-simulation/domain/power.ts'],
  ['server/generated/model-cad-format.d.mts', 'lib/assembly/cad/geometry.ts'],
  ['server/generated/workspace-format.d.mts', 'lib/workspace-state.ts'],
]);
const coreAdapters = new Set(['lib/library-capabilities.ts']);
const presentationAdapters = new Set([
  ...coreAdapters,
  'lib/provider-plugin-capabilities.ts',
  'plugins/spice-simulation/renderer/simulation-capabilities.ts',
  'plugins/layout-thermal/renderer/thermal-capabilities.ts',
  'lib/workbench-capabilities.ts',
  'lib/workbench-plugins.ts',
  'plugins/runtime/capabilities.ts',
  'plugins/runtime/client.ts',
  'lib/bridge.ts',
  'lib/download.ts',
  'lib/drawing-export.ts',
  // Browser-only SVG flush callbacks connect captures to their mounted camera;
  // they are presentation bindings, never a transitive Core/domain dependency.
  'lib/layout-camera-presentation.ts',
]);
const permittedAreas = {
  fixture: new Set([...browserAreas, ...toolingAreas, 'public']),
  api: new Set(['api']),
  context: new Set(['context', 'api', 'lib']),
  core: new Set(['core', 'api', 'lib']),
  lib: new Set(['lib', 'api']),
  app: new Set(browserAreas),
  components: new Set(browserAreas),
  public: new Set(['public']),
  server: new Set(['server']),
  electron: new Set(['electron', 'server']),
};
const slash = (value) => value.replaceAll('\\', '/');
const canonical = (value) => value.toLowerCase();
const framework = (specifier) =>
  /^(?:react(?:-dom)?|next|lucide-react|three)(?:\/|$)/.test(specifier) ||
  /^(?:@codemirror|@lezer)\//.test(specifier);
const platform = (specifier) =>
  specifier.startsWith('node:') || isBuiltin(specifier) || /^electron(?:\/|$)/.test(specifier);

// Only inspect renderer inputs whose resolution base is known. Project data
// interpolated into a template is never evaluated by the architecture check.
function property(node, name) {
  if (!node || !ts.isObjectLiteralExpression(node)) return;
  return node.properties.find((p) => ts.isPropertyAssignment(p) && p.name.text === name)
    ?.initializer;
}

function rendererEntry(name, options, parsed) {
  if (name === 'buildRendererFixture')
    return {
      source: property(options, 'layoutEditor') ?? property(options, 'entry'),
      loader: 'tsx',
    };
  if (name !== 'build') return;
  const stdin = property(options, 'stdin');
  if (property(stdin, 'resolveDir')?.getText(parsed) !== 'process.cwd()') return;
  const platform = property(options, 'platform');
  if (platform && (!ts.isStringLiteralLike(platform) || platform.text !== 'browser')) return;
  const loader = property(stdin, 'loader');
  if (loader && (!ts.isStringLiteralLike(loader) || !/^[jt]sx?$/.test(loader.text))) return;
  return { source: property(stdin, 'contents'), loader: loader?.text ?? 'js' };
}

/** Parse syntax, including erased type dependencies, without matching comments or strings. */
export function collectDependencies(source, file) {
  const tooling = toolingAreas.has(areaOf(file));
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false);
  const dependencies = [];
  const fixtureErrors = [];
  function addRenderer(entry, loader) {
    if (!entry) return;
    if (ts.isConditionalExpression(entry)) {
      addRenderer(entry.whenTrue, loader);
      addRenderer(entry.whenFalse, loader);
      return;
    }
    const marker = '__openpeFixtureValue__';
    let text;
    if (ts.isStringLiteralLike(entry)) text = entry.text;
    else if (ts.isTemplateExpression(entry))
      text =
        entry.head.text + entry.templateSpans.map((part) => marker + part.literal.text).join('');
    else return;
    const point = parsed.getLineAndCharacterOfPosition(entry.getStart(parsed));
    const at = { line: point.line + 1, column: point.character + 1 };
    const fixture = collectDependencies(text, 'renderer.' + loader);
    for (const error of fixture.errors)
      fixtureErrors.push({ ...at, message: 'Inline renderer: ' + error.message });
    for (const dependency of fixture.dependencies) {
      if (
        !dependency.specifier ||
        (ts.isTemplateExpression(entry) && dependency.specifier.includes(marker))
      )
        continue;
      dependencies.push({ ...dependency, ...at, fixture: true });
    }
  }
  function add(node, argument, typeOnly, kind) {
    const point = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
    dependencies.push({
      specifier: argument && ts.isStringLiteralLike(argument) ? argument.text : null,
      typeOnly: typeOnly || parsed.isDeclarationFile,
      kind,
      line: point.line + 1,
      column: point.character + 1,
    });
  }
  // TypeScript aliases and extension substitutions do not apply to
  // literal file URLs or paths handed to a worker.
  function importUrl(node) {
    return (
      node &&
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'url' &&
      ts.isMetaProperty(node.expression) &&
      node.expression.keywordToken === ts.SyntaxKind.ImportKeyword
    );
  }
  function moduleUrl(entry) {
    if (!ts.isNewExpression(entry)) return;
    const [name, base] = entry.arguments ?? [];
    const ctor = entry.expression;
    if (ts.isIdentifier(ctor) && ctor.text === 'URL' && importUrl(base)) return name;
  }
  function workerEntry(entry) {
    if (!entry) return;
    if (ts.isStringLiteralLike(entry) && entry.text.startsWith('/')) return entry;
    if (ts.isNewExpression(entry)) return moduleUrl(entry);
    if (!ts.isCallExpression(entry)) return;
    const [name, base] = entry.arguments;
    const ctor = entry.expression;
    if (
      ts.isPropertyAccessExpression(ctor) &&
      ctor.name.text === 'join' &&
      ts.isIdentifier(ctor.expression) &&
      ctor.expression.text === 'path' &&
      entry.arguments.length === 2 &&
      ts.isIdentifier(name) &&
      name.text === '__dirname'
    )
      return base;
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typeOnly =
        !!clause?.isTypeOnly ||
        !!(
          clause &&
          !clause.name &&
          bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length &&
          bindings.elements.every((entry) => entry.isTypeOnly)
        );
      add(node, node.moduleSpecifier, typeOnly, 'import');
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const bindings = node.exportClause;
      const typeOnly =
        node.isTypeOnly ||
        !!(
          bindings &&
          ts.isNamedExports(bindings) &&
          bindings.elements.length &&
          bindings.elements.every((entry) => entry.isTypeOnly)
        );
      add(node, node.moduleSpecifier, typeOnly, 'export');
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node, node.moduleReference.expression, node.isTypeOnly, 'import-equals');
    } else if (ts.isImportTypeNode(node)) {
      add(
        node,
        ts.isLiteralTypeNode(node.argument) ? node.argument.literal : null,
        true,
        'import-type',
      );
    } else if (ts.isNewExpression(node)) {
      // Tooling also reads scripts directly, including JSX fixture entries.
      // Its worker URLs are covered by the same literal file check.
      if (tooling) {
        const name = moduleUrl(node);
        if (
          name &&
          ts.isStringLiteralLike(name) &&
          /^\.{1,2}\//.test(name.text) &&
          scriptFile.test(name.text)
        )
          add(node, name, false, 'url');
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'Worker') {
        add(node, workerEntry(node.arguments?.[0]), false, 'worker');
      }
    } else if (ts.isCallExpression(node)) {
      const expression = node.expression;
      const name = ts.isIdentifier(expression) && expression.text;
      if (file.startsWith('scripts/')) {
        const fixture = rendererEntry(name, node.arguments[0], parsed);
        if (fixture) addRenderer(fixture.source, fixture.loader);
      }
      const requireCall =
        name === 'require' ||
        (tooling &&
          ts.isCallExpression(expression) &&
          ts.isIdentifier(expression.expression) &&
          expression.expression.text === 'createRequire' &&
          importUrl(expression.arguments[0]));
      const tsImport = tooling && name === 'tsImport' && importUrl(node.arguments[1]);
      const moduleRequire =
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        expression.expression.text === 'module' &&
        expression.name.text === 'require';
      if (
        expression.kind === ts.SyntaxKind.ImportKeyword ||
        requireCall ||
        moduleRequire ||
        tsImport
      )
        add(
          node,
          node.arguments[0],
          false,
          requireCall || moduleRequire ? 'require' : 'dynamic-import',
        );
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return {
    dependencies,
    errors: [
      ...fixtureErrors,
      ...parsed.parseDiagnostics.map((diagnostic) => ({
        line: parsed.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      })),
    ],
  };
}

async function listSources(directory, tooling) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const files = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (
      tooling &&
      (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === 'node_modules')
    )
      continue;
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Architecture sources cannot be links: ${target}`);
    if (entry.isDirectory()) files.push(...(await listSources(target, tooling)));
    else if (entry.isFile() && scriptFile.test(entry.name)) files.push(target);
  }
  return files;
}

/** Read the real tsconfig so relative paths, aliases and JS-to-TS resolution agree with TypeScript. */
export async function checkArchitecture(
  root = path.resolve(fileURLToPath(new URL('..', import.meta.url))),
) {
  root = path.resolve(root);
  const configPath = path.join(root, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  // Only compiler options are needed: source discovery is independent of
  // tsconfig.include, so the host lists no files and TS18003 is expected.
  const { options, errors } = ts.parseJsonConfigFileContent(
    config.config,
    { ...ts.sys, readDirectory: () => [] },
    root,
  );
  const configErrors = errors.filter((error) => error.code !== 18003);
  if (configErrors.length)
    throw new Error(
      configErrors
        .map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'))
        .join('\n'),
    );
  const filenames = (
    await Promise.all(
      sourceAreas.map((area) => listSources(path.join(root, area), toolingAreas.has(area))),
    )
  ).flat();
  // Bound simultaneous opens even with all test and script files present.
  const modules = new Map();
  for (let at = 0; at < filenames.length; at += 128) {
    const group = filenames.slice(at, at + 128);
    const sources = await Promise.all(group.map((filename) => readFile(filename, 'utf8')));
    group.forEach((filename, index) => {
      const file = slash(path.relative(root, filename));
      const previous = modules.get(canonical(file));
      if (previous)
        throw new Error(`Source file names differ only by case: ${file} and ${previous.file}`);
      modules.set(canonical(file), {
        file,
        filename,
        ...collectDependencies(sources[index], file),
      });
    });
  }
  const issues = [];
  const issueKeys = new Set();
  function report(module, dependency, code, message) {
    const issue = {
      file: module.file,
      line: dependency.line,
      column: dependency.column ?? 1,
      code,
      message,
    };
    const key = JSON.stringify(issue);
    if (!issueKeys.has(key)) {
      issueKeys.add(key);
      issues.push(issue);
    }
  }
  function resolveEntry(specifier, from) {
    const shared = specifier.startsWith('/');
    const file = path.posix.join(shared ? 'public' : path.posix.dirname(from), specifier);
    if (shared && (specifier.startsWith('//') || !file.startsWith('public/'))) return;
    if (declarationFile.test(file) || !modules.has(canonical(file))) return;
    return { resolvedFileName: path.join(root, file) };
  }
  // Keep the requested spelling even when the checkout ignores case.
  const aliases = Object.keys(options.paths ?? {}).map((alias) => alias.split('*')[0]);
  const cache = ts.createModuleResolutionCache(root, (name) => name, options);
  const fixtures = [];
  const renderer = path.join(root, 'renderer.tsx');
  for (const module of modules.values()) {
    const area = areaOf(module.file);
    const tooling = toolingAreas.has(area);
    if (area === 'scripts') {
      const entries = module.file.endsWith('.jsx')
        ? module.dependencies
        : module.dependencies.filter((edge) => edge.fixture);
      if (entries.length) fixtures.push({ ...module, dependencies: entries });
    }
    for (const error of module.errors) report(module, error, 'syntax', error.message);
    for (const dependency of module.dependencies) {
      const specifier = dependency.specifier;
      const worker = dependency.kind === 'worker';
      const direct = worker || dependency.kind === 'url';
      const local =
        specifier !== null &&
        (specifier.startsWith('.') ||
          specifier.startsWith('@/') ||
          aliases.some((prefix) => specifier.startsWith(prefix)));
      // Test and build programs may use any runtime layer, host APIs and
      // computed inputs. Check the names of their literal local modules.
      if (tooling && (specifier === null || (!direct && !local))) continue;
      if (specifier === null) {
        report(
          module,
          dependency,
          'static-dependency',
          'Use a literal module name so its architecture boundary can be checked.',
        );
        continue;
      }
      if (platform(specifier) && !hostAreas.has(area))
        report(
          module,
          dependency,
          'platform',
          `${area} cannot import the Node/Electron module "${specifier}".`,
        );
      if (
        framework(specifier) &&
        (['core', 'api'].includes(area) ||
          hostAreas.has(area) ||
          (area === 'lib' && !presentationAdapters.has(module.file)))
      )
        report(
          module,
          dependency,
          'framework',
          `${area} must remain independent of UI frameworks ("${specifier}").`,
        );
      const resolution = direct
        ? resolveEntry(specifier, dependency.fixture ? 'renderer.tsx' : module.file)
        : ts.resolveModuleName(
            specifier,
            dependency.fixture ? renderer : module.filename,
            options,
            ts.sys,
            cache,
          ).resolvedModule;
      if (!resolution) {
        if (
          direct ||
          (local &&
            (!path.extname(specifier) || scriptFile.test(specifier) || specifier.endsWith('.json')))
        )
          report(
            module,
            dependency,
            'unresolved',
            `Cannot resolve repository module "${specifier}".`,
          );
        continue;
      }
      if (
        resolution.isExternalLibraryImport ||
        slash(resolution.resolvedFileName).includes('/node_modules/')
      )
        continue;
      dependency.target = slash(path.relative(root, resolution.resolvedFileName));
      if (!dependency.typeOnly && declarationFile.test(dependency.target)) {
        // TypeScript resolves ./project-format.mjs to its .d.mts facade. Runtime
        // graph traversal must inspect the executable .mjs instead of its types.
        const executable = dependency.target.replace(/\.d\.([cm]?)ts$/i, '.$1js');
        if (modules.has(canonical(executable))) dependency.target = executable;
        else
          report(
            module,
            dependency,
            'declaration-runtime',
            `Runtime module "${specifier}" resolves only to a declaration file.`,
          );
      }
      dependency.module = modules.get(canonical(dependency.target));
      if (dependency.module && dependency.module.file !== dependency.target)
        report(
          module,
          dependency,
          'path-case',
          `Match the case of "${dependency.module.file}" in "${specifier}".`,
        );
      // JSON, styles and images are data assets rather than source dependency layers.
      if (tooling || !scriptFile.test(dependency.target)) continue;
      const targetArea = areaOf(dependency.target);
      const rendererWorker = worker && (area === 'components' || area === 'app');
      if (
        rendererWorker &&
        (targetArea === 'components' || targetArea === 'app') &&
        !dependency.target.endsWith('.worker.ts')
      )
        report(
          module,
          dependency,
          'worker-name',
          'Renderer worker entries must end in .worker.ts.',
        );
      const adapterCore = area === 'lib' && coreAdapters.has(module.file) && targetArea === 'core';
      const declarationForward =
        dependency.typeOnly && hostDeclarationSources.get(module.file) === dependency.target;
      const nativeWriter =
        module.file === 'server/example-projects.mjs' &&
        dependency.target === 'electron/native-project.cjs';
      // Shared immutable manifest data/validation has no live renderer or domain imports.
      const pluginContract =
        hostAreas.has(area) &&
        ['plugins/catalog.mjs', 'plugins/runtime/manifest.mjs'].includes(dependency.target);
      if (
        !permittedAreas[area].has(targetArea) &&
        !(rendererWorker && targetArea === 'public') &&
        !adapterCore &&
        !declarationForward &&
        !nativeWriter &&
        !pluginContract
      )
        report(
          module,
          dependency,
          'layer',
          `${area} cannot depend on ${targetArea} source ("${specifier}").`,
        );
    }
  }

  // A pure-looking helper must not smuggle renderer/host adapters into Core or Context.
  // Type-only edges are checked above but do not create runtime reachability.
  // A browser fixture can use a test helper only if its runtime stays in the browser.
  for (const area of ['core', 'api', 'context', 'fixture']) {
    const roots =
      area === 'fixture' ? fixtures : [...modules.values()].filter((m) => areaOf(m.file) === area);
    const queue = roots.map((module) => ({ module, chain: [module.file] }));
    const visited = new Set();
    for (let index = 0; index < queue.length; index++) {
      const { module, chain } = queue[index];
      if (visited.has(module)) continue;
      visited.add(module);
      for (const dependency of module.dependencies) {
        if (dependency.typeOnly || !dependency.specifier) continue;
        if (dependency.target && !scriptFile.test(dependency.target)) continue;
        const targetArea = dependency.target ? areaOf(dependency.target) : undefined;
        const adapter = dependency.target && presentationAdapters.has(dependency.target);
        const forbidden =
          (targetArea && !permittedAreas[area].has(targetArea)) ||
          (['core', 'api'].includes(area) && adapter) ||
          platform(dependency.specifier) ||
          (['core', 'api'].includes(area) && framework(dependency.specifier));
        if (forbidden) {
          report(
            module,
            dependency,
            `${area}-runtime`,
            `${area} runtime crosses its boundary: ${[...chain, dependency.target ?? dependency.specifier].join(' -> ')}.`,
          );
          continue;
        }
        if (dependency.module)
          queue.push({ module: dependency.module, chain: [...chain, dependency.module.file] });
      }
    }
  }
  issues.sort(
    (left, right) =>
      left.file.localeCompare(right.file) ||
      left.line - right.line ||
      left.code.localeCompare(right.code),
  );
  return {
    files: modules.size,
    dependencies: [...modules.values()].reduce(
      (count, module) => count + module.dependencies.length,
      0,
    ),
    issues,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkArchitecture();
  if (result.issues.length) {
    for (const issue of result.issues)
      console.error(`${issue.file}:${issue.line}:${issue.column} [${issue.code}] ${issue.message}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Architecture boundaries passed (${result.files} source files, ${result.dependencies} dependencies).`,
    );
  }
}
