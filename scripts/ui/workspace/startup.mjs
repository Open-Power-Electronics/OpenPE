import {
  defaultAppearance,
  defaultLayoutPreferences,
} from '../../../server/generated/appearance-format.mjs';
import { defaultAgentPreferences } from '../../../server/generated/workspace-format.mjs';
import {
  formatTestProjectSource,
  exampleWorkspaceSource,
} from '../../test-support/project-source.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import homeManifest from '../../../resources/example-catalog/home-manifest.json' with { type: 'json' };

import { parseProject, projectNativeFiles } from '../../../server/generated/project-format.mjs';
import { fillSource, readSource } from '../../source-editor-test-helpers.mjs';

// --bundle-only checks emitted chunks in memory without launching a browser.
const bundleOnly = process.argv.length === 3 && process.argv[2] === '--bundle-only';
assert.ok(
  process.argv.length === 2 || bundleOnly,
  'Usage: node scripts/ui/workspace/startup.mjs [--bundle-only]',
);
const outputDirectory = path.resolve('test-results/startup-ui-bundle');
const options = {
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      const LibraryChooser = React.lazy(() => import('./components/library/LibraryChooser'));
      const root = createRoot(document.getElementById('root'));
      root.render(<Workspace/>);
      window.showFootprints = (requireModel=false) => root.render(<React.Suspense fallback={null}><LibraryChooser key={String(requireModel)} kind="footprints" requireModel={requireModel} onClose={()=>{}} onChoose={()=>{}}/></React.Suspense>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'esm',
  splitting: true,
  minify: true,
  metafile: true,
  outdir: outputDirectory,
  define: { 'process.env.NODE_ENV': '"production"' },
};
const bundle = await build(options);
const { outputs } = bundle.metafile;
function entryFile(source) {
  const file = Object.keys(outputs).find((key) => outputs[key].entryPoint === source);
  assert.ok(file, `Missing bundle entry for ${source}.`);
  return file;
}
function staticClosure(file, visited = new Set()) {
  if (visited.has(file)) return visited;
  visited.add(file);
  for (const dependency of outputs[file].imports)
    if (!dependency.external && dependency.kind !== 'dynamic-import')
      staticClosure(dependency.path, visited);
  return visited;
}
const entry = entryFile('<stdin>');
const startupFiles = staticClosure(entry);
const startupInputs = [...startupFiles].flatMap((file) => Object.keys(outputs[file].inputs));
const deferredEntries = [
  'components/project/SourceEditor.tsx',
  'plugins/spice-simulation/renderer/SimulationDialog.tsx',
  'components/assembly/ModelPreview.tsx',
  'components/assembly/model-preview-scene.ts',
  'components/assembly/PCBModelPreview.tsx',
  'components/layout/LayoutEditor.tsx',
  'components/library/LibraryChooser.tsx',
  'components/project/ProjectHistoryView.tsx',
  'components/PluginsPage.tsx',
  'components/SettingsDialog.tsx',
  'components/AboutDialog.tsx',
  'components/agent/markdown/AgentMarkdown.tsx',
];
const homeCatalog = [...homeManifest.examples, ...homeManifest.references];
const projectData = homeCatalog.map(({ id }) => `lib/home-project-data/${id}.json`);
for (const deferred of [
  ...deferredEntries,
  'components/AppearanceSettings.tsx',
  '@codemirror/',
  'node_modules/three/',
  'components/drawing/backend.ts',
  'components/drawing/batch.ts',
  'node_modules/katex/',
  'node_modules/react-markdown/',
  'context/agent-workspace-context.ts',
  'lib/example-datasheets.ts',
  'resources/example-catalog/ic-datasheets.json',
  'components/assembly/opening-packages.ts',
  'lib/example-model-paths.ts',
  'resources/example-catalog/footprints/manifest.json',
  'resources/example-catalog/emc-flyback-assets.json',
  'plugins/spice-simulation/domain/spice.ts',
  'plugins/spice-simulation/domain/spice-emc-flyback.ts',
  'lib/emc-flyback-simulation.json',
  'plugins/spice-simulation/domain/power-spice-profiles.json',
  'lib/home-preview-sheets.json',
  'lib/home-project-data/',
])
  assert.ok(
    !startupInputs.some((input) => input.includes(deferred)),
    `${deferred} stays out of startup imports.`,
  );

// Count the same emitted graph with selected lazy entries included. This keeps
// shared chunks unique and works independently of how the imports are written.
const chunks = new Map(deferredEntries.map((file) => [path.parse(file).name, entryFile(file)]));
for (const [file, input] of [
  [chunks.get('PCBModelPreview'), 'components/assembly/opening-packages.ts'],
  [chunks.get('PCBModelPreview'), 'lib/example-model-paths.ts'],
  [chunks.get('PCBModelPreview'), 'resources/example-catalog/footprints/manifest.json'],
  [chunks.get('PCBModelPreview'), 'resources/example-catalog/emc-flyback-assets.json'],
  [chunks.get('SimulationDialog'), 'lib/emc-flyback-simulation.json'],
  [chunks.get('SimulationDialog'), 'plugins/spice-simulation/domain/power-spice-profiles.json'],
  [entryFile('lib/example-datasheets.ts'), 'resources/example-catalog/ic-datasheets.json'],
])
  assert.ok(
    [...staticClosure(file)].some((chunk) => Object.hasOwn(outputs[chunk].inputs, input)),
    `${input} is available with its deferred reader.`,
  );
function startupBytes(entries) {
  const files = new Set(startupFiles);
  for (const file of entries) staticClosure(file, files);
  return [...files].reduce((sum, file) => sum + outputs[file].bytes, 0);
}
const beforeBytes = startupBytes(
  [...chunks].filter(([name]) => name !== 'AgentMarkdown').map(([, file]) => file),
);
const afterBytes = startupBytes([]);
const eagerMarkdownBytes = startupBytes([chunks.get('AgentMarkdown')]);
assert.ok(afterBytes < beforeBytes - 700_000, 'Deferred tools stay out of initial loading.');
assert.ok(eagerMarkdownBytes - afterBytes > 300_000, 'Response formatting stays deferred.');
const sizes = {
  beforeBytes,
  afterBytes,
  // This is a contribution to afterBytes, never a separate download.
  startupValidatorBytes: [...startupFiles].reduce(
    (sum, file) => sum + (outputs[file].inputs['lib/project/validator.mjs']?.bytesInOutput ?? 0),
    0,
  ),
  eagerMarkdownBytes,
  deferredMarkdownBytes: eagerMarkdownBytes - afterBytes,
  reductionPercent: +((1 - afterBytes / beforeBytes) * 100).toFixed(1),
};
const previewFiles = staticClosure(entryFile('components/home/HomeThumbnail.tsx'));
const previewInputs = [...previewFiles].flatMap((file) => Object.keys(outputs[file].inputs));
assert.ok(previewInputs.includes('lib/home-preview-sheets.json'));
const browserFactory = entryFile('lib/browser-home-example.ts');
const factoryInputs = [...staticClosure(browserFactory)].flatMap((file) =>
  Object.keys(outputs[file].inputs),
);
for (const pack of projectData) {
  for (const inputs of [previewInputs, factoryInputs])
    assert.ok(!inputs.some((input) => input.includes(pack)), `Unexpected eager ${pack}.`);
}
const projectFiles = projectData.map(entryFile);
for (const [index, file] of projectFiles.entries()) {
  const inputs = [...staticClosure(file)].flatMap((item) => Object.keys(outputs[item].inputs));
  assert.deepEqual(
    projectData.filter((name) => inputs.some((input) => input.includes(name))),
    [projectData[index]],
  );
}
sizes.largestExampleBytes = Math.max(...projectFiles.map((file) => outputs[file].bytes));
sizes.allExampleBytes = projectFiles.reduce((sum, file) => sum + outputs[file].bytes, 0);
const previewChunk = '/bundles/' + path.basename(entryFile('components/home/HomeThumbnail.tsx'));
const projectChunk = '/bundles/' + path.basename(browserFactory);
if (bundleOnly) {
  console.log(JSON.stringify(sizes));
  process.exit(0);
}

// Code-split renderer and in-memory native/service fixtures. No Electron or user data.
const source = formatTestProjectSource();
const emcSource = exampleWorkspaceSource('emc-flyback-demo');
assert.equal(homeCatalog.length, 18);
assert.equal(new Set(homeCatalog.map((entry) => entry.id)).size, homeCatalog.length);
const projectId = '00000000-0000-4000-8000-000000000001';
let recovery = {
  version: 2,
  documents: [
    {
      id: projectId,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'rc.kicad_pro',
      sessions: [{ id: 'session-one', messages: [], draft: '' }],
      activeSessionId: 'session-one',
    },
  ],
  activeDocumentId: projectId,
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: { ...defaultAgentPreferences.models },
};
const files = new Map(
  bundle.outputFiles.map((file) => [
    '/bundles/' + path.relative(outputDirectory, file.path).replaceAll('\\', '/'),
    file.text,
  ]),
);
const chunkFor = (component) => '/bundles/' + path.basename(chunks.get(component));
const { chromium } = await import('playwright');
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const errors = [],
    requested = new Set();
  let appearance = defaultAppearance;
  let modelRequests = 0,
    simulationChecks = 0;
  let releaseMarkdown;
  const markdownReady = new Promise((resolve) => {
    releaseMarkdown = resolve;
  });
  let releaseSettings;
  const settingsReady = new Promise((resolve) => {
    releaseSettings = resolve;
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.addInitScript(({ examples, references }) => {
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({
        entries: [...examples, ...references].map((item) => ({ ...item, section: item.root })),
        warnings: [],
      }),
      listRecent: async () => ({ initialized: false, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
  }, homeManifest);
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    requested.add(url.pathname);
    if (url.pathname === chunkFor('AgentMarkdown')) await markdownReady;
    if (url.pathname === chunkFor('SettingsDialog')) await settingsReady;
    if (files.has(url.pathname))
      return route.fulfill({ contentType: 'text/javascript', body: files.get(url.pathname) });
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') recovery = route.request().postDataJSON();
      return route.fulfill({ json: recovery });
    }
    if (url.pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') {
      if (route.request().method() === 'POST') appearance = route.request().postDataJSON();
      return route.fulfill({ json: appearance });
    }
    if (url.pathname === '/api/layout-preferences')
      return route.fulfill({ json: defaultLayoutPreferences });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/simulation/status') {
      simulationChecks++;
      return route.fulfill({ json: { available: false, error: 'Isolated renderer fixture.' } });
    }
    if (url.pathname === '/api/libraries/footprints') {
      const entry = {
        id: 'Fixture:Pad',
        name: 'Pad',
        library: 'Fixture',
        description: 'Test footprint',
      };
      const result = { entries: [entry], libraries: ['Fixture'], total: 1 };
      if (route.request().headers().accept === 'application/x-ndjson')
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: JSON.stringify({ type: 'result', result }) + '\n',
        });
      return route.fulfill({
        json: url.searchParams.has('id')
          ? {
              ...entry,
              footprint: [
                'footprint',
                'Pad',
                ['pad', '1', 'smd', 'rect', ['at', '0', '0'], ['size', '1', '1']],
              ],
              pads: ['1'],
              models: [{ path: 'Fixture.step' }],
            }
          : result,
      });
    }
    if (url.pathname === '/api/library-model') {
      modelRequests++;
      return route.fulfill({
        status: 422,
        json: {
          error: 'The linked STEP model is unavailable.',
          code: 'OPENPE_LIBRARY_ASSET_UNAVAILABLE',
        },
      });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({ body: await readFile('public' + url.pathname) });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  const mount = async (desktop = true) => {
    await page.goto('http://localhost');
    if (!desktop)
      await page.evaluate(() => {
        delete window.openpe;
      });
    for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
      await page.addStyleTag({ content: file.text });
    await page.addScriptTag({
      type: 'module',
      url: 'http://localhost/bundles/' + path.basename(entry),
    });
  };
  await mount();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const projectEditors = new Set(['LayoutEditor', 'PCBModelPreview', 'SourceEditor']);
  const preparedEditors = async () => {
    for (const selector of ['.cm-editor', '[data-layout-drawing]', '.pcb-model-canvas']) {
      const surface = page.locator(selector);
      await surface.waitFor({ state: 'attached' });
      assert.equal(
        await surface.isVisible(),
        false,
        selector + ' prepares without selecting a tab.',
      );
    }
    for (const component of projectEditors)
      assert.ok(requested.has(chunkFor(component)), component + ' starts with the project.');
    assert.equal(await page.locator('[data-editor-mode-loading], .dirty-dot').count(), 0);
    assert.equal(await page.locator('.editor').getAttribute('data-editor-view'), 'canvas');
  };
  await page.getByTestId('schematic-canvas').waitFor();
  await preparedEditors();
  for (const component of chunks.keys())
    if (!projectEditors.has(component))
      assert.equal(requested.has(chunkFor(component)), false, component + ' stays deferred.');
  assert.equal(simulationChecks, 0);
  assert.equal(
    requested.has(previewChunk) || requested.has(projectChunk),
    false,
    'Recovering a project does not fetch Home example data.',
  );
  const preload = page.waitForRequest(
    (request) => new URL(request.url()).pathname === chunkFor('SettingsDialog'),
  );
  await button('Settings').hover();
  await preload;
  assert.equal(await page.getByRole('dialog', { name: 'Settings' }).count(), 0);
  await button('Settings').click();
  const loadingSettings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await loadingSettings.getByRole('status').waitFor();
  assert.ok(
    await loadingSettings.evaluate((dialog) => dialog.matches(':modal')),
    'Deferred dialogs block background input while their code loads.',
  );
  await page.keyboard.press('Escape');
  await loadingSettings.waitFor({ state: 'hidden' });
  releaseSettings();
  await button('Settings').click();
  await page.getByRole('tab', { name: 'Appearance', exact: true }).waitFor();
  await button('Done').click();
  await button('Plugins').click();
  await page.getByRole('button', { name: /^All plugins / }).waitFor();
  assert.ok(requested.has(chunkFor('PluginsPage')));
  await page.getByRole('button', { name: 'Return to workspace', exact: true }).click();
  recovery.documents[0].sessions[0].messages = [
    { id: 'user', role: 'user', text: '**Literal question**' },
    {
      id: 'assistant',
      role: 'assistant',
      text: '**Output** $V=5$\n\n```openpe\n{"ops":[]}\n```',
    },
  ];
  await mount();
  await page.getByTestId('schematic-canvas').waitFor();
  const reply = page.locator('.agent-markdown');
  await reply.getByText('**Output** $V=5$', { exact: true }).waitFor();
  assert.doesNotMatch(await reply.innerText(), /ops|openpe/);
  assert.equal(await reply.locator('strong').count(), 0);
  assert.equal(
    await page.locator('.message.user .message-text').innerText(),
    '**Literal question**',
  );
  assert.ok(
    requested.has(chunkFor('AgentMarkdown')),
    'Recovered replies load their formatter on demand.',
  );
  releaseMarkdown();
  await reply.locator('strong').getByText('Output', { exact: true }).waitFor();
  await reply.locator('.katex').waitFor();
  assert.doesNotMatch(await reply.innerText(), /ops|openpe/);
  await preparedEditors();
  await page.evaluate(() => {
    window.originalLayout = document.querySelector('[data-testid="layout-canvas"]');
    window.originalEditor = document.querySelector('.cm-editor');
  });
  await button('Layout').click();
  await page.getByTestId('layout-canvas').waitFor();
  await button('Schematic').click();
  await button('Layout').click();
  assert.ok(
    await page.evaluate(
      () => window.originalLayout === document.querySelector('[data-testid="layout-canvas"]'),
    ),
    'Layout reuses the board prepared before its first visit.',
  );
  await button('Schematic').click();
  await button('Source').click();
  await page.getByRole('textbox', { name: 'Project file source', exact: true }).waitFor();
  const original = await readSource(page);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await fillSource(page, original + ' ');
  await button('Home').click();
  await page.locator(`[data-project-id="${projectId}"] button:visible`).click();
  assert.equal(
    await readSource(page),
    original + ' ',
    'Returning retains the pending Source draft.',
  );
  const editor = page.getByRole('textbox', { name: 'Project file source', exact: true });
  await editor.press('ControlOrMeta+z');
  assert.equal(await readSource(page), original, 'Text undo survives Home navigation.');
  await page.waitForFunction(
    () => document.querySelectorAll('.project-navigation .dirty-dot').length === 0,
  );
  await button('Schematic').click();
  await button('Source').click();
  assert.ok(
    await page.evaluate(() => window.originalEditor === document.querySelector('.cm-editor')),
    'Source reuses the editor prepared before its first visit.',
  );
  await button('Schematic').click();
  assert.equal(requested.has(chunkFor('SimulationDialog')), false);
  await button('SPICE').click();
  const settings = page.getByRole('region', { name: 'Simulation settings', exact: true });
  await settings.waitFor();
  assert.ok(requested.has(chunkFor('SimulationDialog')));
  await page.getByLabel('Duration (ms)', { exact: true }).fill('3');
  await button('Close simulation settings').click();
  await button('SPICE').click();
  assert.equal(await page.getByLabel('Duration (ms)', { exact: true }).inputValue(), '3');
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);

  await page.evaluate(() => window.showFootprints());
  await page.getByRole('img', { name: 'Footprint preview', exact: true }).waitFor();
  assert.equal(
    requested.has(chunkFor('model-preview-scene')),
    false,
    '2D browsing does not load the library model viewer.',
  );
  assert.equal(modelRequests, 0);
  await page.evaluate(() => window.showFootprints(true));
  await page.getByRole('region', { name: 'Model preview' }).waitFor();
  await page
    .getByText('The linked STEP model is unavailable.', {
      exact: true,
    })
    .waitFor();
  assert.ok(requested.has(chunkFor('model-preview-scene')));
  assert.equal(modelRequests, 1);
  await page.evaluate(() => window.showFootprints());
  await page.getByRole('img', { name: 'Footprint preview', exact: true }).waitFor();

  const { source: restoredSource, filename } = recovery.documents[0];
  const recoveredDraft = projectNativeFiles(parseProject(restoredSource), filename);
  recoveredDraft.files.find((file) => file.name === recoveredDraft.entry).source = '{unfinished';
  recovery.documents[0].sourceDraft = JSON.stringify(recoveredDraft);
  await mount();
  await page.getByRole('textbox', { name: 'Project file source', exact: true }).waitFor();
  assert.equal(
    await readSource(page),
    '{unfinished',
    'A recovered draft initializes Source immediately.',
  );
  await button('Schematic').click();
  assert.equal(await readSource(page), '{unfinished', 'Invalid recovered Source remains editable.');
  assert.equal(
    await page.locator('.pcb-model-canvas').count(),
    0,
    'Source gates Assembly preparation.',
  );
  recovery = { ...recovery, documents: [], activeDocumentId: null };
  requested.clear();
  await mount();
  await page.getByRole('textbox', { name: 'Describe your circuit', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('alert').count(),
    0,
    'Home starts without example preflight warnings.',
  );
  await page.waitForFunction(
    (count) => document.querySelectorAll('.home-example-preview > svg > defs').length === count,
    6,
  );
  assert.ok(
    requested.has(previewChunk),
    'Home loads bundled example data when idle previews need it.',
  );
  for (const component of projectEditors)
    assert.equal(
      requested.has(chunkFor(component)),
      false,
      component + ' stays out of empty Home.',
    );
  assert.equal(
    requested.has(projectChunk),
    false,
    'Thumbnails never fetch the browser project factory.',
  );
  // Both desktop opens read the host's prepared project. Count the host
  // requests independently from the renderer factory and preview loader.
  const nativeId = '00000000-0000-4000-8000-000000000002';
  const buck = 'reference-lm2596-to220-5-buck';
  await page.evaluate(
    ({ buck, source, emcSource, nativeId }) => {
      window.nativeExampleOpens = [];
      window.openpe.openDefaultExample = async (key) => {
        window.nativeExampleOpens.push(key);
        if (key === 'example:' + buck)
          return {
            id: crypto.randomUUID(),
            source,
            fileId: 'native-buck',
            filename: 'lm2596-to220-5-buck.kicad_pro',
          };
        if (key !== 'example:emc-flyback-demo') throw new Error('Unexpected native example.');
        return {
          id: nativeId,
          source: emcSource,
          fileId: 'native-emc',
          filename: 'emc-flyback.kicad_pro',
        };
      };
    },
    { buck, source: exampleWorkspaceSource(buck), emcSource, nativeId },
  );
  const examples = page.getByRole('region', { name: 'Examples', exact: true });
  const homeSettings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const homeTab = homeSettings.getByRole('tab', { name: 'Home', exact: true });
  const columns = homeSettings.getByRole('radiogroup', { name: 'Cards per row', exact: true });
  const fullWidth = homeSettings.getByRole('radio', { name: 'Full width', exact: true });
  const homeWidths = () =>
    page
      .locator('.home-content')
      .evaluate((home) => [home.clientWidth, home.querySelector('.home-composer').clientWidth]);
  const [centeredWidth, composerWidth] = await homeWidths();
  await button('Settings').click();
  await homeTab.click();
  await columns.getByRole('radio', { name: '2', exact: true }).check();
  await fullWidth.check();
  await button('Done').click();
  await examples.getByText('1 / 5', { exact: true }).waitFor();
  const visibleCards = examples.locator('.home-example-list:not([inert]) .home-project-card');
  assert.equal(await visibleCards.count(), 4);
  assert.equal(
    await visibleCards.evaluateAll(
      (cards) => new Set(cards.map((card) => card.getBoundingClientRect().x)).size,
    ),
    2,
  );
  assert.equal(appearance.homeColumns, 2);
  assert.equal(appearance.fullWidth, true);
  const [wideWidth, wideComposer] = await homeWidths();
  assert.ok(wideWidth > centeredWidth);
  assert.equal(wideComposer, composerWidth);
  await button('Settings').click();
  await homeTab.click();
  assert.ok(await columns.getByRole('radio', { name: '2', exact: true }).isChecked());
  assert.ok(await fullWidth.isChecked());
  await homeSettings.getByRole('button', { name: 'Reset Home' }).click();
  await button('Done').click();
  await examples.getByText('1 / 3', { exact: true }).waitFor();
  assert.deepEqual(await homeWidths(), [centeredWidth, composerWidth]);
  const next = examples.getByRole('button', { name: 'Next Examples page', exact: true });
  assert.equal(await page.getByRole('heading', { name: 'Reference circuits' }).count(), 0);
  await next.focus();
  for (const type of ['keydown', 'keyup']) {
    for (const guard of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
      assert.equal(
        await next.evaluate(
          (element, { type, guard }) =>
            element.dispatchEvent(
              new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true, ...guard }),
            ),
          { type, guard },
        ),
        false,
      );
    }
  }
  const titles = examples.locator('.home-example-list:not([inert]) h3');
  assert.equal(await titles.count(), 6);
  await page.keyboard.press('Enter');
  await examples.getByText('2 / 3', { exact: true }).waitFor();
  assert.deepEqual(
    await titles.allTextContents(),
    homeCatalog.slice(6, 12).map((entry) => entry.title),
  );
  await next.press('Enter');
  await examples.getByText('3 / 3', { exact: true }).waitFor();
  assert.deepEqual(
    await titles.allTextContents(),
    homeCatalog.slice(12).map((entry) => entry.title),
  );
  assert.equal(await next.isDisabled(), true);
  const toggle = examples.getByRole('button', { name: 'Examples', exact: true });
  await toggle.click();
  assert.equal(await titles.first().isVisible(), false);
  await toggle.click();
  await examples.getByText('3 / 3', { exact: true }).waitFor();
  await examples.getByRole('button', { name: 'Previous Examples page' }).click();
  await examples.getByText('2 / 3', { exact: true }).waitFor();
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '.home-example-list:not([inert]) .home-example-preview > svg > defs',
      ).length === 6,
  );
  assert.ok(await page.locator('.home-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth));
  console.log('Home paging passed for all 18 examples, folding and IME.');
  await button('Open LM2596 Buck example').click();
  await page.getByTestId('schematic-canvas').waitFor();
  await preparedEditors();
  assert.equal(
    await page.locator('.project-navigation .dirty-dot').count(),
    0,
    'Opening a deferred example starts clean.',
  );
  await button('Home').click();
  await examples.waitFor();
  assert.equal(await titles.count(), 6);
  await button('Open EMC Flyback example').click();
  await page.locator(`[data-project-id="${nativeId}"]`).waitFor();
  await page.getByTestId('schematic-canvas').waitFor();
  assert.equal(
    await page.getByTestId('schematic-canvas').locator('.part').count(),
    parseProject(emcSource).schematic.parts.length,
    'Opening the native example renders every component in the current schematic.',
  );
  assert.equal(
    requested.has(projectChunk),
    false,
    'Desktop opens never fetch the browser project factory.',
  );
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await button('Home').click();
  await button('Open EMC Flyback example').click();
  await page.getByTestId('schematic-canvas').waitFor();
  assert.deepEqual(
    await page.evaluate(() => window.nativeExampleOpens),
    ['example:' + buck, 'example:emc-flyback-demo'],
    'Reopening an active native example selects its retained editor.',
  );
  assert.equal(await page.locator(`[data-project-id="${nativeId}"]`).count(), 1);
  const fetchedExamples = () =>
    homeCatalog
      .filter((_, i) => requested.has('/bundles/' + path.basename(projectFiles[i])))
      .map(({ id }) => id);
  assert.deepEqual(fetchedExamples(), [], 'Native opens never fetch browser data.');
  recovery = { ...recovery, documents: [], activeDocumentId: null };
  await mount(false);
  await button('Open EMC Flyback example').click();
  await page.getByTestId('schematic-canvas').waitFor();
  assert.deepEqual(fetchedExamples(), ['emc-flyback-demo']);
  assert.equal(
    await page.getByTestId('schematic-canvas').locator('.part').count(),
    parseProject(emcSource).schematic.parts.length,
    'Browser open reconstructs the complete selected project.',
  );
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(sizes));
  console.log(
    'Startup: deferred module requests, Source history/dirty state/recovery, simulation settings retention and 2D/3D first use passed.',
  );
} finally {
  await browser.close();
}
