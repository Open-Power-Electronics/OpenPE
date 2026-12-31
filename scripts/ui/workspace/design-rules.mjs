import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { setTimeout as delay } from 'node:timers/promises';
import { defaultAgentPreferences } from '../../../server/generated/workspace-format.mjs';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { assertFooterActions } from '../support/footer.mjs';
import { buildLayoutWorkers } from '../support/workers.mjs';

import {
  openVisualization,
  setLayoutVisibility,
  toggleLayoutVisualization,
} from '../../test-support/visualization.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Real DesktopWorkspace, Core and deferred engines. All native/service state is
// in memory; no Electron, user data, providers, model downloads or solver runs.
const { emptyCircuit, createPart, pinPositions, uid } = await tsImport(
  '../../../lib/circuit.ts',
  import.meta.url,
);
const { createProject, serializeProject } = await tsImport(
  '../../../lib/project/model.ts',
  import.meta.url,
);
const { componentModelEstimateColor } = await tsImport(
  '../../../components/assembly/model-board-display.ts',
  import.meta.url,
);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { projectFromNativeFiles, projectNativeFiles } = await tsImport(
  '../../../lib/kicad/project.ts',
  import.meta.url,
);
const circuit = emptyCircuit();
circuit.title = 'ERC schematic';
circuit.parts.push(createPart(circuit, 'NMOS', 25.4, 25.4));
const ercProject = createProject(circuit);
ercProject.name = 'ERC fixture';
const boardProject = createProject(emptyCircuit());
boardProject.name = 'DRC fixture';
boardProject.pcb = createEmptyPCB();
const board = boardProject.pcb;
board.nets = [
  { id: uid(), name: 'OUT' },
  { id: uid(), name: 'GND' },
];
const boundary = [
  { x: -10, y: -10 },
  { x: 40, y: -10 },
  { x: 40, y: 40 },
  { x: -10, y: 40 },
];
board.graphics.push({
  id: uid(),
  kind: 'polygon',
  layer: 'Edge.Cuts',
  start: boundary[0],
  end: boundary.at(-1),
  points: boundary.slice(1, -1),
  width: 0.05,
});
board.tracks = [
  {
    id: uid(),
    start: { x: 0, y: 5 },
    end: { x: 10, y: 5 },
    width: 0.1,
    layer: 'F.Cu',
    netId: board.nets[0].id,
  },
  {
    id: uid(),
    start: { x: 5, y: 0 },
    end: { x: 5, y: 10 },
    width: 0.4,
    layer: 'F.Cu',
    netId: board.nets[1].id,
  },
];
const footprintId = uid(),
  padId = uid();
board.footprints.push({
  id: footprintId,
  symbolId: null,
  libraryId: 'Fixture:ThroughPad',
  reference: 'J1',
  value: 'Pad',
  x: 20,
  y: 20,
  rotation: 0,
  side: 'front',
  graphics: [],
  pads: [
    {
      id: padId,
      number: '1',
      x: 0,
      y: 0,
      rotation: 0,
      type: 'thru_hole',
      shape: 'circle',
      size: { x: 2, y: 2 },
      drill: 0.5,
      netId: null,
    },
  ],
});
const projectIds = [ercProject.id, boardProject.id];
const documentIds = [uid(), uid()];
const sources = [ercProject, boardProject].map(serializeProject);
let recovery = {
  version: 2,
  documents: sources.map((source, index) => ({
    id: documentIds[index],
    source,
    sourceDraft: null,
    dirty: false,
    filename: `${index ? 'drc' : 'erc'}.kicad_pro`,
    sessions: [{ id: `rules-session-${index}`, messages: [], draft: '' }],
    activeSessionId: `rules-session-${index}`,
  })),
  activeDocumentId: documentIds[0],
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: { ...defaultAgentPreferences.models },
};
const plugins = bundledWorkbenchCatalog();
plugins.plugins = plugins.plugins.map((plugin) => ({ ...plugin, enabled: false }));
const outputDirectory = path.resolve('test-results/design-rules-ui-bundle');
const bundle = await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      window.ruleTestCores={};window.ruleTestLayoutContexts={};window.ruleTestRuns=[];window.ruleTestInitialDelays={};createRoot(document.getElementById('root')).render(<Workspace/>);`,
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
  plugins: [
    {
      name: 'observe-real-cores-for-test-edits',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]components[\\/]Workbench\.tsx$/ }, async ({ path: file }) => {
          const original = await readFile(file, 'utf8');
          const marker = '      if (remaining > 0) {';
          assert.ok(original.includes(marker), 'Test observes the real rule scheduler delay.');
          return {
            contents: original.replace(
              marker,
              `      window.ruleTestInitialDelays[kind] ??= Math.max(0, remaining);\n${marker}`,
            ),
            loader: 'tsx',
            resolveDir: path.dirname(file),
          };
        });
        plugin.onLoad(
          { filter: /[\\/]components[\\/]layout[\\/]LayoutEditor\.tsx$/ },
          async ({ path: file }) => {
            const original = await readFile(file, 'utf8');
            const marker = '    agentContextRef.current = context;';
            assert.ok(
              original.includes(marker),
              'Test observes the real Layout selection context.',
            );
            return {
              contents: original.replace(
                marker,
                `    window.ruleTestLayoutContexts[pcb.id]={selection,inspector,inspectedPadId};\n${marker}`,
              ),
              loader: 'tsx',
              resolveDir: path.dirname(file),
            };
          },
        );
        plugin.onLoad(
          { filter: /[\\/]components[\\/]assembly[\\/]PCBModelPreview\.tsx$/ },
          async ({ path: file }) => {
            const original = await readFile(file, 'utf8');
            const marker = '      measurementScale.current = () => visibleHeight()';
            assert.ok(original.includes(marker), 'Test observes the real Assembly projection.');
            return {
              contents: original.replace(marker, `
      window.ruleTestModelTag = (id) => {
        const object = components.children.find((item) => item.visible && item.userData.footprintId === id);
        let color;
        object?.traverse((node) => {
          if (node.isMesh && node.material.color) color = node.material.color.getHexString();
        });
        return color;
      };
      window.ruleTestModelPosition = (id) => {
        const object = components.children.find((item) => item.visible && item.userData.footprintId === id);
        if (!object || !host.current) return null;
        const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
        const point = projectMeasurement.current({x:center.x,y:-center.y,z:center.z});
        const rect = host.current.getBoundingClientRect();
        return point && {x:rect.left+point.x,y:rect.top+point.y};
      };
${marker}`),
              loader: 'tsx',
              resolveDir: path.dirname(file),
            };
          },
        );
        plugin.onLoad({ filter: /[\\/]core[\\/]project-core\.ts$/ }, async ({ path: file }) => {
          const original = await readFile(file, 'utf8');
          const marker = '    assertSourceDraft(options.draft ?? null);';
          assert.ok(
            original.includes(marker),
            'Test instrumentation observes actual Core instances.',
          );
          return {
            contents: original
              .replace(
                'private async checkRules(id: string, args: Record<string, any>, signal?: AbortSignal) {',
                `private async checkRules(id: string, args: Record<string, any>, signal?: AbortSignal) {
    window.ruleTestRuns.push(id);
    if(window.ruleTestFailures?.[id]) {
      window.ruleTestFailures[id]--;
      throw new Error('Fixture rule check failed.');
    }`,
              )
              .replace(
                marker,
                `    if(initialProject) window.ruleTestCores[initialProject.id]=this;\n${marker}`,
              ),
            loader: 'ts',
            resolveDir: path.dirname(file),
          };
        });
      },
    },
  ],
});
const outputs = bundle.metafile.outputs;
const entry = Object.keys(outputs).find((file) => outputs[file].entryPoint === '<stdin>');
function staticClosure(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const imported of outputs[file].imports)
    if (!imported.external && imported.kind !== 'dynamic-import')
      staticClosure(imported.path, seen);
  return seen;
}
const startupInputs = [...staticClosure(entry)].flatMap((file) =>
  Object.keys(outputs[file].inputs),
);
// Footprint drawing also uses the DRC implementation for its edit validation.
assert.equal(
  startupInputs.includes('lib/schematic/erc.ts'),
  false,
  'ERC stays outside startup loading.',
);
const files = new Map(
  bundle.outputFiles.map((file) => [
    '/bundles/' + path.relative(outputDirectory, file.path).replaceAll('\\', '/'),
    file,
  ]),
);
// Hold the actual DRC request, including the first automatic check on Layout entry.
for (const [url, file] of await buildLayoutWorkers({ minify: true }))
  files.set('/bundles' + url, file);
const ercEntry = Object.keys(outputs).find(
  (file) => outputs[file].entryPoint === 'lib/schematic/erc.ts',
);
assert.ok(ercEntry);
const ercChunk = '/bundles/' + path.basename(ercEntry);
const drcChunk = '/bundles/pcb-rule-check.worker.ts';
assert.ok(files.has(drcChunk));
assert.ok(!startupInputs.includes('lib/pcb/checks/rule-check.ts'), 'Layout checks stay lazy.');
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
let releaseERC, releaseDRC;
const ercReady = new Promise((resolve) => {
  releaseERC = resolve;
});
const drcReady = new Promise((resolve) => {
  releaseDRC = resolve;
});
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(15000);
  const errors = [],
    requested = new Set();
  let unexpectedRequests = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'rules-test' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    requested.add(url.pathname);
    if (files.has(url.pathname)) {
      if (url.pathname === ercChunk) await ercReady;
      if (url.pathname === drcChunk) await drcReady;
      const file = files.get(url.pathname);
      return route.fulfill({
        contentType: file.path.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: file.text,
      });
    }
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') recovery = route.request().postDataJSON();
      return route.fulfill({ json: recovery });
    }
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: null });
    if (url.pathname === '/api/layout-preferences' && route.request().method() === 'GET')
      return route.fulfill({ json: { placementSuggestions: false } });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (url.pathname === '/api/workbench-plugins') return route.fulfill({ json: plugins });
    if (url.pathname === '/api/libraries/footprints')
      return route.fulfill({ json: { footprint: ['footprint', '"Fixture"'], models: [] } });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname.startsWith('/api/')) {
      unexpectedRequests++;
      return route.fulfill({ status: 500, json: { error: `Unexpected request: ${url.pathname}` } });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div id="root"></div>',
    });
  });
  await page.goto('http://localhost');
  await page.evaluate(() => {
    const requestIdle = window.requestIdleCallback.bind(window);
    const cancelIdle = window.cancelIdleCallback.bind(window);
    let waiting;
    window.requestIdleCallback = (callback, options) => {
      if (options || !window.releaseRuleIdle) return requestIdle(callback, options);
      waiting = callback;
      window.ruleIdleWaiting = true;
      return -1;
    };
    window.cancelIdleCallback = (id) => {
      if (id === -1) {
        waiting = undefined;
        window.ruleIdleWaiting = false;
      } else cancelIdle(id);
    };
    window.holdRuleIdle = () => {
      window.releaseRuleIdle = () => {
        window.releaseRuleIdle = undefined;
        window.ruleIdleWaiting = false;
        const callback = waiting;
        waiting = undefined;
        callback?.({ didTimeout: false, timeRemaining: () => 20 });
      };
    };
    window.holdRuleIdle();
  });
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({
    type: 'module',
    url: 'http://localhost/bundles/' + path.basename(entry),
  });
  await page.getByTestId('schematic-canvas').waitFor();
  assert.equal(await page.getByText('Recovered your previous project draft.').count(), 0);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const settled = async () => {
    // Successful writes hide the saving status. Observe persisted Core content
    // as well, so an undo cannot reuse the previous write's hidden status.
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const states = await Promise.all(projectIds.map((_, index) => snapshot(index)));
      if (
        recovery.documents.every(
          (document, index) =>
            document.source === states[index].source &&
            document.sourceDraft === states[index].sourceDraft,
        )
      ) {
        await page.locator('.draft-status:visible').waitFor({ state: 'hidden' });
        return;
      }
      await delay(25);
    }
    assert.fail('Recovery did not persist the current Core content.');
  };
  const snapshot = (index) =>
    page.evaluate((id) => {
      const core = window.ruleTestCores[id],
        state = core.getSnapshot();
      return {
        source: state.source,
        sourceDraft: state.sourceDraft,
        revision: state.revision,
        undoDepth: state.undoDepth,
        redoDepth: state.redoDepth,
        native: core.getNativeFiles(),
      };
    }, projectIds[index]);
  const selectProject = async (index) => {
    await page
      .locator(
        `.project-navigation [data-project-id="${documentIds[index]}"] button.navigation-button:visible`,
      )
      .click();
    await settled();
  };
  const panel = () => page.getByRole('dialog', { name: 'Rule', exact: true });
  const ruleButton = button('Rule');
  const ruleSettings = page.getByRole('dialog', { name: 'Rules', exact: true });
  const ruleCategories = ruleSettings.getByRole('tablist', {
    name: 'Rule categories',
    exact: true,
  });
  const ruleCategory = (name) => ruleCategories.getByRole('tab', { name, exact: true });
  const activeRulePage = ruleSettings.getByRole('tabpanel');
  const checks = activeRulePage.getByRole('region', { name: 'Severity levels', exact: true });
  const numericalLimits = activeRulePage.getByRole('region', {
    name: 'Numerical limits',
    exact: true,
  });
  const ruleGroup = (section, name) => section.getByRole('group', { name, exact: true });
  const severityControls = (group) => group.getByRole('combobox', { name: / severity$/ });
  const readRuleSeverities = (group) =>
    severityControls(group).evaluateAll((controls) =>
      controls.map((control) => ({
        name: control.getAttribute('aria-label'),
        severity: control.getAttribute('aria-description'),
      })),
    );
  const assertRuleSeverityOrder = async (group) => {
    const order = ['Error', 'Warning', 'Off'];
    const severities = (await readRuleSeverities(group)).map(({ severity }) => severity);
    assert.ok(severities.every((severity) => order.includes(severity)));
    assert.deepEqual(
      severities,
      [...severities].sort((left, right) => order.indexOf(left) - order.indexOf(right)),
      'Each group orders Error, Warning and Off rules by their displayed severity.',
    );
  };
  const chooseRuleSeverity = async (group, name, severity) => {
    const label = `${name} severity`;
    const selector = group.getByRole('combobox', { name: label, exact: true });
    await selector.click();
    await ruleSettings
      .getByRole('listbox', { name: label, exact: true })
      .getByRole('option', { name: severity, exact: true })
      .click();
    assert.equal(await selector.getAttribute('aria-description'), severity);
  };
  const assertRuleHeadingIcon = async (section, name, iconName) => {
    const heading = section.getByRole('heading', { name, exact: true });
    const icon = heading.locator(`svg.lucide-${iconName}`);
    assert.equal(await heading.locator('svg').count(), 1);
    assert.equal(await icon.getAttribute('aria-hidden'), 'true');
    assert.equal(await icon.getAttribute('width'), '17');
    assert.equal(await icon.getAttribute('height'), '17');
  };
  const assertRuleSettingsSingleLine = async (expectHorizontalScroll = false) => {
    const issues = await ruleSettings
      .locator('.dialog-content')
      .evaluate((content, expectScroll) => {
        const failures = [];
        if (content.scrollWidth > content.clientWidth + 1 !== expectScroll)
          failures.push(
            expectScroll
              ? 'The dialog cannot scroll horizontally.'
              : 'The dialog scrolls horizontally.',
          );
        const textRects = (element) => {
          const rectangles = [];
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim()) continue;
            range.selectNodeContents(node);
            rectangles.push(...range.getClientRects());
          }
          return rectangles;
        };
        const assertTextLine = (element) => {
          const name = element.textContent.trim();
          const rects = textRects(element);
          const bounds = element.getBoundingClientRect();
          if (rects.length === 0 || rects.some((rect) => Math.abs(rect.top - rects[0].top) > 1))
            failures.push(`${name} spans more than one line.`);
          if (rects.some((rect) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1))
            failures.push(`${name} extends beyond its label.`);
        };
        const panel = content.querySelector('[role="tabpanel"]:not([hidden])');
        if (!panel) return [...failures, 'There is no active rule panel.'];
        for (const heading of panel.querySelectorAll('section :is(h2, h3)'))
          assertTextLine(heading);
        for (const row of panel.querySelectorAll('section [role="group"] > div > div')) {
          const label = row.querySelector(':scope > :is(label, span)');
          const controls = [...row.querySelectorAll('input[type="number"], [role="combobox"]')];
          if (!label || controls.length === 0) {
            failures.push('A rule row is missing its label or controls.');
            continue;
          }
          assertTextLine(label);
          const labelBounds = label.getBoundingClientRect();
          const labelCenter = labelBounds.top + labelBounds.height / 2;
          const rowBounds = row.getBoundingClientRect();
          let previousRight = labelBounds.right;
          for (const control of controls) {
            const value = control.querySelector('.select-value');
            if (value && value.scrollWidth > value.clientWidth)
              failures.push(`${label.textContent.trim()} clips ${value.textContent.trim()}.`);
            const bounds = control.getBoundingClientRect();
            if (Math.abs(bounds.top + bounds.height / 2 - labelCenter) > 1)
              failures.push(`${label.textContent.trim()} has a control on a separate line.`);
            if (bounds.left < previousRight - 1 || bounds.right > rowBounds.right + 1)
              failures.push(`${label.textContent.trim()} has a control outside its space.`);
            previousRight = bounds.right;
          }
        }
        return failures;
      }, expectHorizontalScroll);
    assert.deepEqual(issues, [], 'Every Rules heading, label and control fits on one line.');
  };
  const assertRuleCategory = async (category) => {
    await ruleSettings.getByRole('tabpanel', { name: category, exact: true }).waitFor();
    assert.equal(await activeRulePage.count(), 1);
    assert.equal(await ruleCategory(category).getAttribute('aria-selected'), 'true');
    assert.equal(await ruleCategory(category).getAttribute('tabindex'), '0');
  };
  const assertRuleColumns = async (stacked = false) => {
    const checksBounds = await checks.boundingBox();
    const limitBounds = await numericalLimits.boundingBox();
    assert.ok(
      stacked
        ? Math.abs(checksBounds.x - limitBounds.x) <= 1 &&
            checksBounds.y + checksBounds.height <= limitBounds.y
        : checksBounds.x + checksBounds.width <= limitBounds.x &&
            Math.abs(checksBounds.y - limitBounds.y) <= 1,
      `Severity levels and numerical limits ${stacked ? 'stack' : 'appear side by side'}.`,
    );
  };
  const openRuleSettings = async (category) => {
    await button('Rules').click();
    await assertRuleCategory(category);
    await checks.waitFor();
    assert.equal(await ruleSettings.getByRole('tablist').count(), 1);
    assert.deepEqual(await ruleCategories.getByRole('tab').allTextContents(), [
      'Schematic',
      'Layout',
      'Assembly',
    ]);
    const severityCounts = { Schematic: 15, Layout: 8, Assembly: 1 };
    assert.equal(await checks.getByRole('combobox').count(), severityCounts[category]);
    assert.equal(await checks.getByRole('spinbutton').count(), 0);
    await assertRuleHeadingIcon(checks, 'Severity levels', 'list-checks');
    assert.equal(await ruleSettings.locator('h3 svg').count(), 0);
    await numericalLimits.waitFor();
    await assertRuleHeadingIcon(numericalLimits, 'Numerical limits', 'numerical-limits');
    assert.equal(
      await numericalLimits.getByRole('spinbutton').count(),
      category === 'Layout' ? 12 : 0,
    );
    if (category !== 'Layout') {
      const limitsHint = numericalLimits.getByText('No settings available.', { exact: true });
      await limitsHint.waitFor();
      assert.equal(await numericalLimits.getByRole('combobox').count(), 0);
    }
    await assertRuleColumns();
  };
  const assertRulePlacement = async (kind) => {
    const action = page.locator('button[aria-label="Rule"]:visible');
    assert.equal(await action.count(), 1, 'Rule uses one footer summary.');
    assert.equal(
      await action.evaluate((element) => !!element.closest('.status-bar')),
      true,
      'Rule opens from the error/warning counts in the editor footer.',
    );
    assert.equal(await action.locator('.rule-status-count').count(), 2);
    assert.equal(
      await action.locator('[data-rule-warnings]').evaluate((element) => {
        const probe = document.createElement('span');
        probe.style.color =
          Number(element.getAttribute('data-rule-warnings')) > 0
            ? 'var(--rule-warning-ink)'
            : 'var(--muted)';
        element.append(probe);
        const expectedColor = getComputedStyle(probe).color;
        probe.remove();
        return getComputedStyle(element).color === expectedColor;
      }),
      true,
      'Footer warnings are amber for positive counts and gray otherwise.',
    );
    const projectActions = page.locator('.editor-mode-actions:visible');
    const order = await projectActions.evaluate((element) =>
      [...element.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')),
    );
    const sourceView =
      (await page.locator('.editor').getAttribute('data-editor-view')) === 'source';
    assert.deepEqual(order, [
      'List',
      'Rules',
      'Draw component',
      'Split editor',
      ...(sourceView ? [] : ['Toggle right sidebar']),
    ]);
    const settingsAction = projectActions.getByRole('button', {
      name: 'Rules',
      exact: true,
    });
    assert.equal(await settingsAction.getAttribute('aria-haspopup'), 'dialog');
    const actionsBounds = await projectActions.boundingBox();
    const settingsBounds = await settingsAction.boundingBox();
    const trailingSpace =
      actionsBounds.x + actionsBounds.width - (settingsBounds.x + settingsBounds.width);
    assert.ok(
      Math.abs(trailingSpace - (sourceView ? 86 : 120)) <= 1,
      'Rules precedes Draw component, Split editor and the optional right sidebar control.',
    );
    assert.equal(await page.getByRole('combobox', { name: 'Editor mode', exact: true }).count(), 0);
    assert.equal(await page.locator('.editor-toolbar [aria-label="Rule"]').count(), 0);
    const bounds = await panel(kind).boundingBox();
    const drawing = await panel(kind).locator('xpath=../..').boundingBox();
    const footer = await action
      .locator('xpath=ancestor::*[contains(@class, "status-bar")]')
      .first()
      .boundingBox();
    assert.ok(Math.abs(bounds.x - footer.x - 4) <= 1, 'Rule uses the leading status-bar inset.');
    assert.ok(bounds.width <= 385 && bounds.width <= drawing.width - 8);
    assert.ok(bounds.y > drawing.y);
    assert.ok(Math.abs(bounds.y + bounds.height + 8 - footer.y) <= 2);
    assert.equal(await panel(kind).getByRole('tab').count(), 0);
    if (kind === 'ARC')
      await panel(kind).getByRole('separator', { name: 'Resize Rule panel' }).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await ruleButton.getAttribute('aria-expanded'), 'true');
    assert.equal(
      await ruleButton.getAttribute('aria-controls'),
      await panel(kind).getAttribute('id'),
    );
  };
  const runCount = (id) =>
    page.evaluate((id) => window.ruleTestRuns.filter((value) => value === id).length, id);
  const waitForRun = (id, count) =>
    page.waitForFunction(
      ({ id, count }) => window.ruleTestRuns.filter((value) => value === id).length >= count,
      { id, count },
    );
  const assertUnknownCounts = async (state) => {
    for (const severity of ['errors', 'warnings']) {
      const count = ruleButton.locator(`[data-rule-${severity}]`);
      assert.equal(await count.getAttribute(`data-rule-${severity}`), 'unknown');
      assert.equal((await count.textContent()).trim(), '');
      assert.equal(await count.locator('.rule-spinner').count(), state === 'Checking…' ? 1 : 0);
    }
    const text = await ruleButton.textContent();
    if (state && state !== 'Checking…') assert.ok(text.includes(state));
    else assert.doesNotMatch(text, /Outdated|Checking/);
  };
  const waitForFooterCounts = async () => {
    await page.waitForFunction(() => {
      const counts = [...document.querySelectorAll('.rule-status')].find(
        (element) => element.getClientRects().length,
      );
      return (
        counts &&
        ['errors', 'warnings'].every((label) =>
          /^\d+$/.test(
            counts.querySelector(`[data-rule-${label}]`)?.getAttribute(`data-rule-${label}`) ?? '',
          ),
        )
      );
    });
  };
  const assertCurrentCounts = async (kind) => {
    assert.equal(await panel(kind).getByText(/^(?:\d+|—) (?:errors?|warnings?)$/).count(), 0);
    for (const [severity, label] of [
      ['error', 'errors'],
      ['warning', 'warnings'],
    ]) {
      const expected = await panel(kind).locator(`button[data-severity="${severity}"]`).count();
      const count = ruleButton.locator(`[data-rule-${label}]`);
      assert.equal(await count.getAttribute(`data-rule-${label}`), String(expected));
      assert.equal((await count.textContent()).trim(), String(expected));
      if (severity === 'warning') {
        assert.equal(await count.locator('svg.lucide-triangle-alert').count(), 1);
        assert.equal(
          await count.evaluate((element, hasWarnings) => {
            const probe = document.createElement('span');
            probe.style.color = hasWarnings ? 'var(--rule-warning-ink)' : 'var(--muted)';
            document.body.append(probe);
            const expectedColor = getComputedStyle(probe).color;
            probe.remove();
            return getComputedStyle(element).color === expectedColor;
          }, expected > 0),
          true,
          'The warning triangle keeps its shape and changes color with the count.',
        );
      }
      if (severity === 'error' && expected > 0) {
        assert.equal(await count.locator('svg.lucide-circle-x').count(), 1);
        assert.equal(await count.locator('svg.lucide-circle-check').count(), 0);
      }
      if (
        severity === 'error' &&
        expected === 0 &&
        (await ruleButton.getAttribute('data-complete')) === 'true'
      ) {
        assert.equal(await count.locator('svg.lucide-circle-check').count(), 1);
        assert.equal(await count.locator('svg.lucide-circle-x').count(), 0);
        assert.equal(
          await count.evaluate((element) => {
            const probe = document.createElement('span');
            probe.style.color = 'var(--profile-accent)';
            document.body.append(probe);
            const expectedColor = getComputedStyle(probe).color;
            probe.remove();
            return getComputedStyle(element).color === expectedColor;
          }),
          true,
          'A complete current check with no errors shows the error count in green.',
        );
      }
    }
  };
  const assertViewReport = async () => {
    const view = await page.locator('.editor').getAttribute('data-editor-view');
    const expected = view === '3d' ? 'ARC' : view === 'layout' ? 'DRC' : 'ERC';
    await panel().getByRole('heading', { name: expected, exact: true }).waitFor();
  };
  const waitForRuleReady = (kind) =>
    panel(kind)
      .getByRole('button', { name: new RegExp(`^(Run|Recheck) ${kind}$`) })
      .and(panel(kind).locator('button:enabled'))
      .waitFor();
  const openERC = async (wait = true, keyboard = false) => {
    const count = await runCount('schematic.erc');
    if (keyboard) {
      await ruleButton.focus();
      await page.keyboard.press('Enter');
    } else await ruleButton.click();
    await panel('ERC').waitFor();
    await assertViewReport();
    await assertRulePlacement('ERC');
    await waitForRun('schematic.erc', count + 1);
    if (wait) await waitForRuleReady('ERC');
    assert.equal(
      await runCount('schematic.erc'),
      count + 1,
      'Opening ERC queues exactly one idle ERC check.',
    );
  };
  const openDRC = async () => {
    const count = await runCount('layout.drc');
    await ruleButton.click();
    await panel('DRC').waitFor();
    await assertViewReport();
    await assertRulePlacement('DRC');
    await waitForRun('layout.drc', count + 1);
    await waitForRuleReady('DRC');
    assert.equal(
      await runCount('layout.drc'),
      count + 1,
      'Opening DRC queues exactly one idle DRC check.',
    );
  };
  const unchanged = async (index, baseline, reason) =>
    assert.deepEqual(await snapshot(index), baseline, reason);
  const clean = (kind) => panel(kind).getByText('No violations', { exact: true });
  const layoutContext = () => page.evaluate((id) => window.ruleTestLayoutContexts[id], board.id);
  const markerUncovered = async (kind, testId) => {
    assert.equal(await panel(kind).isVisible(), true, 'Locating keeps Rule open.');
    await page.waitForFunction((testId) => {
      const marker = document.querySelector(
        `[data-testid="${testId}"] [data-rule-check-marker] circle`,
      );
      if (!marker) return false;
      const point = marker.getBoundingClientRect();
      const drawing = document.querySelector(`[data-testid="${testId}"]`).getBoundingClientRect();
      const popup = document
        .querySelector('dialog[aria-label="Rule"]')
        .getBoundingClientRect();
      return (
        point.left >= drawing.left &&
        point.right <= drawing.right &&
        point.top >= drawing.top &&
        point.bottom <= drawing.bottom &&
        (point.left >= popup.right || point.bottom <= popup.top)
      );
    }, testId);
  };
  const assertWindowResize = async (testId) => {
    const canvas = page.getByTestId(testId);
    await canvas.waitFor();
    const viewport = page.viewportSize();
    const measure = () =>
      canvas.evaluate((svg) => {
        const { x, y, width, height } = svg.viewBox.baseVal;
        const chat = document.querySelector('.chat-panel:not([hidden])');
        const composer = chat.querySelector('.composer');
        const transcript = chat.querySelector('.chat-transcript');
        const editor = svg.closest('.editor');
        const left = chat.getBoundingClientRect().left;
        return {
          center: [x + width / 2, y + height / 2],
          scale: width / svg.getBoundingClientRect().width,
          gap: editor.getBoundingClientRect().left - composer.getBoundingClientRect().right,
          leftInsets: [
            parseFloat(getComputedStyle(chat.querySelector('.chat-header')).paddingLeft),
            composer.getBoundingClientRect().left - left,
            transcript.getBoundingClientRect().left - left,
          ],
        };
      });
    const before = await measure();
    for (const size of [{ width: 3840, height: 2088 }, viewport]) {
      await page.setViewportSize(size);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const after = await measure();
      assert.ok(Math.abs(after.gap - 12) < 1, 'The Agent-to-editor gap stays at 12 px.');
      assert.deepEqual(after.leftInsets, [4, 4, 4], 'Agent content stays 4 px from the rail.');
      assert.ok(Math.abs(after.scale - before.scale) < 0.001, 'Window resize keeps drawing scale.');
      assert.ok(
        after.center.every((coordinate, axis) => Math.abs(coordinate - before.center[axis]) < 0.1),
        `Window resize keeps the drawing center: ${before.center} → ${after.center}.`,
      );
    }
  };
  await assertWindowResize('schematic-canvas');
  await settled();
  assert.equal(await button('Refresh rules').count(), 0);
  assert.equal(
    await button('SPICE').count(),
    0,
    'Rule remain independent of disabled simulation plugins.',
  );
  assert.equal(
    await page
      .getByRole('group', { name: 'Schematic tools', exact: true })
      .locator('.editor-plugin-actions')
      .count(),
    0,
    'Unavailable plugins leave no empty toolbar group or separator.',
  );
  assert.equal(requested.has(drcChunk), false);
  await page.waitForFunction(() => window.ruleIdleWaiting);
  assert.equal(
    await page.evaluate(() => window.ruleTestInitialDelays.erc),
    0,
    'An untouched project queues its first ERC without a settle timer.',
  );
  assert.equal(await runCount('schematic.erc'), 0, 'Settling alone cannot start a check.');
  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, buttons: 1 }));
    window.releaseRuleIdle();
  });
  await delay(1700);
  assert.equal(await runCount('schematic.erc'), 0, 'A held pointer defers the idle check.');
  await page.evaluate(() => {
    window.holdRuleIdle();
    window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 9 }));
  });
  await page.waitForFunction(() => window.ruleIdleWaiting);
  assert.equal(await runCount('schematic.erc'), 0, 'Pointer cancellation queues a new idle check.');
  await page.evaluate(() => window.releaseRuleIdle());
  await page.waitForFunction(() => window.ruleTestRuns.includes('schematic.erc'));
  await page.waitForFunction(() =>
    document.querySelector('.rule-status[aria-description*="Checking"]'),
  );
  assert.equal(
    requested.has(ercChunk),
    true,
    'The active workspace automatically loads its current check after settling.',
  );
  await assertUnknownCounts('Checking…');
  assert.equal(await panel().count(), 0, 'Automatic checks do not open Rule.');
  assert.equal(await ruleSettings.count(), 0, 'Automatic checks keep the Rules dialog closed.');
  assert.equal(
    await ruleButton.evaluate((element) => {
      for (const key of ['Enter', ' ']) {
        const event = new KeyboardEvent('keydown', {
          key,
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        });
        element.dispatchEvent(event);
        if (!event.defaultPrevented) return false;
      }
      return true;
    }),
    true,
    'IME activation cannot open a window or run a check.',
  );
  assert.equal(await runCount('schematic.erc'), 1, 'IME does not add a second automatic check.');
  assert.equal(await panel('ERC').count(), 0);
  await openERC(false);
  assert.equal(
    requested.has(ercChunk),
    true,
    'Opening ERC keeps the lazy engine available for the idle refresh.',
  );

  // Hold the first engine import to exercise the actual close barrier while a
  // query is pending. Availability changes may advance revision, never content.
  const beforeBarrier = await snapshot(0);
  await panel('ERC').getByRole('status', { name: 'Checking ERC…' }).waitFor();
  await assertUnknownCounts('Checking…');
  await page.evaluate(
    (id) => window.ruleTestCores[id].setEditingBlocked('Project is closing.'),
    projectIds[0],
  );
  await panel('ERC').getByText('Project is closing.', { exact: true }).waitFor();
  assert.equal(await button('Run ERC').isDisabled(), true);
  assert.equal(await page.locator('button[aria-label="Rule"]:visible').isDisabled(), true);
  releaseERC();
  await page.waitForFunction(
    (id) => window.ruleTestCores[id].getSnapshot().editingBlocked !== null,
    projectIds[0],
  );
  await page.evaluate((id) => {
    window.holdRuleIdle();
    window.ruleTestCores[id].setEditingBlocked(null);
  }, projectIds[0]);
  await page.waitForFunction(() => window.ruleIdleWaiting);
  await button('Run ERC').waitFor({ state: 'visible' });
  const afterBarrier = await snapshot(0);
  assert.deepEqual(
    { ...afterBarrier, revision: beforeBarrier.revision },
    beforeBarrier,
    'Lifecycle gates preserve canonical/native bytes and undo.',
  );
  await button('Run ERC').click();
  await page.evaluate(() => window.releaseRuleIdle());
  const ercIssue = panel('ERC').getByRole('button', {
    name: /Locate issue: Q1 pin 1 .*is unconnected/,
  });
  await ercIssue.waitFor();
  const unconnectedPins = panel('ERC').getByRole('list', {
    name: 'Unconnected pin',
    exact: true,
  });
  assert.ok((await unconnectedPins.getByRole('button').count()) > 1);
  assert.equal(await ercIssue.innerText(), 'Q1 pin 1');
  await assertCurrentCounts('ERC');
  await button('Close Rule').click();
  await page.evaluate(() => window.holdRuleIdle());
  const beforeIdleOpen = await runCount('schematic.erc');
  await ruleButton.click();
  await ercIssue.waitFor();
  assert.equal(await ercIssue.isEnabled(), true, 'The retained report is available immediately.');
  await page.waitForFunction(() => window.ruleIdleWaiting);
  assert.equal(await runCount('schematic.erc'), beforeIdleOpen, 'Opening waits for browser idle.');
  await button('Recheck ERC').click();
  await waitForRun('schematic.erc', beforeIdleOpen + 1);
  await page.waitForFunction(() => !window.ruleIdleWaiting);
  await page.evaluate(() => window.releaseRuleIdle());
  await waitForFooterCounts();
  assert.equal(
    await runCount('schematic.erc'),
    beforeIdleOpen + 1,
    'Recheck replaces the idle run.',
  );
  assert.equal(await ercIssue.getAttribute('title'), null);
  assert.equal(await ercIssue.locator('button, input, a').count(), 0);
  assert.equal(await panel('ERC').locator('.lucide-locate-fixed').count(), 0);
  const ercRowBox = await ercIssue.boundingBox();
  const ercItemBox = await ercIssue.locator('..').boundingBox();
  assert.ok(
    Math.abs(ercRowBox.x - ercItemBox.x) <= 1 && Math.abs(ercRowBox.width - ercItemBox.width) <= 1,
    'ERC locating covers the entire issue row.',
  );
  await page.screenshot({ path: `${uiOutput}/design-rules-panel-erc.png` });
  assert.equal(requested.has(ercChunk), true);
  await unchanged(0, afterBarrier, 'ERC queries do not change native files, revision or undo.');
  const schematic = page.getByTestId('schematic-canvas');
  const beforeView = await schematic.getAttribute('viewBox');
  await ercIssue.click({ position: { x: ercRowBox.width / 2, y: ercRowBox.height / 2 } });
  await schematic.locator('[data-rule-check-marker]').waitFor();
  await markerUncovered('ERC', 'schematic-canvas');
  assert.equal(
    await page.locator('.inspector:visible').count(),
    0,
    'ERC locating keeps Properties dismissed.',
  );
  assert.notEqual(
    await schematic.getAttribute('viewBox'),
    beforeView,
    'Locating ERC pans to the offending pin.',
  );
  assert.equal(
    await schematic
      .getByTestId('part-Q1')
      .evaluate((element) => element.classList.contains('is-selected')),
    true,
  );
  await unchanged(0, afterBarrier, 'Locating an issue changes presentation only.');
  await button('Source').click();
  await openERC();
  const sourceERCRuns = await runCount('schematic.erc');
  await ercIssue.click();
  await schematic.waitFor();
  await markerUncovered('ERC', 'schematic-canvas');
  assert.equal(await runCount('schematic.erc'), sourceERCRuns);
  await page.screenshot({ path: `${uiOutput}/design-rules-workspace-erc.png` });

  // Source drafts invalidate a result and block another query without applying it.
  await page.evaluate((id) => {
    const core = window.ruleTestCores[id],
      files = core.getNativeFiles();
    core.updateNativeSource(files.entry, '{invalid native source');
  }, projectIds[0]);
  await panel('ERC').getByText('Apply Source edits before checking rules.').waitFor();
  assert.equal(await button('Recheck ERC').isDisabled(), true);
  assert.equal(await page.locator('button[aria-label="Rule"]:visible').isDisabled(), true);
  assert.equal(await ercIssue.isDisabled(), true);
  assert.equal(await schematic.locator('[data-rule-check-marker]').count(), 0);
  await page.evaluate((id) => {
    window.holdRuleIdle();
    window.ruleTestCores[id].updateSource(null);
  }, projectIds[0]);
  await page.waitForFunction(() => window.ruleIdleWaiting);
  await assertUnknownCounts();
  assert.equal(
    await panel('ERC')
      .getByText(/Outdated|Design or limits changed/)
      .count(),
    0,
  );
  assert.equal(
    await ercIssue.isDisabled(),
    true,
    'Clearing a draft does not revive an older revision report.',
  );
  const beforeFix = await snapshot(0);
  const nc = pinPositions(circuit.parts[0], circuit.libraries[circuit.parts[0].libId]).map(
    (point) => ({ id: uid(), ...point }),
  );
  await page.evaluate(
    ({ id, nc }) => {
      const core = window.ruleTestCores[id],
        project = core.getSnapshot().project;
      core.commitProject({ ...project, schematic: { ...project.schematic, noConnects: nc } });
    },
    { id: projectIds[0], nc },
  );
  const fixedERC = await snapshot(0);
  assert.equal(fixedERC.undoDepth, beforeFix.undoDepth + 1);
  await page.evaluate(() => window.releaseRuleIdle());
  await clean('ERC').waitFor();
  await assertCurrentCounts('ERC');
  await unchanged(0, fixedERC, 'Rechecking a repaired schematic adds no undo or native edits.');
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[0]);
  assert.equal(
    (await snapshot(0)).source,
    sources[0],
    'One Core undo restores the original electrical fixture.',
  );
  await button('Recheck ERC').click();
  await ercIssue.waitFor();
  assert.equal(await panel('ERC').getByRole('button', { name: 'ERC settings' }).count(), 0);
  await openRuleSettings('Schematic');
  await ruleSettings.getByRole('button', { name: 'Done', exact: true }).click();
  await ruleSettings.waitFor({ state: 'hidden' });
  assert.equal(
    await button('Rules').evaluate((trigger) => document.activeElement === trigger),
    true,
    'Closing Rules returns focus to its toolbar action.',
  );
  await settled();
  assert.equal(
    recovery.documents[0].dirty,
    false,
    'Undoing to the original baseline clears dirty state.',
  );

  // Another project starts with its own report; switching editors retains only
  // that project's report/settings and clears presentation markers.
  await selectProject(1);
  await openERC();
  await clean('ERC').waitFor();
  await button('Close Rule').click();
  const layout = page.getByTestId('layout-canvas');
  assert.equal(requested.has(drcChunk), false);
  const beforeLayoutAdmission = await snapshot(1);
  const initialDRCRuns = await runCount('layout.drc');
  await button('Layout').click();
  await page.waitForFunction(() => window.ruleTestRuns.includes('layout.drc'));
  assert.ok(
    (await page.evaluate(() => window.ruleTestInitialDelays.drc)) <= 50,
    'First Layout admission waits only for the short quiet-input interval.',
  );
  await assertUnknownCounts('Checking…');
  assert.equal(await panel().count(), 0, 'First Layout admission checks DRC without opening Rule.');
  // Opening Rule cancels the previous check and queues a refresh for idle time.
  // Closing it must restart the missing check instead of stranding the footer.
  await ruleButton.click();
  await assertViewReport();
  await panel().getByRole('heading', { name: 'DRC', exact: true }).waitFor();
  await panel().getByRole('status', { name: 'Checking DRC…' }).waitFor();
  const beforePanelCloseRuns = await runCount('layout.drc');
  await ruleButton.click();
  await panel().waitFor({ state: 'detached' });
  assert.equal(await ruleButton.getAttribute('aria-expanded'), 'false');
  assert.equal(await ruleButton.evaluate((element) => document.activeElement === element), true);
  releaseDRC();
  await waitForFooterCounts();
  assert.equal(
    await runCount('layout.drc'),
    beforePanelCloseRuns + 1,
    'Closing Rule restarts one cancelled current-view DRC check.',
  );
  assert.ok(beforePanelCloseRuns > initialDRCRuns);
  assert.equal(await panel().count(), 0);
  await assertWindowResize('layout-canvas');
  await unchanged(
    1,
    beforeLayoutAdmission,
    'Automatic Layout DRC leaves the complete native project and undo unchanged.',
  );

  // A failure is attempted once per exact basis. Opening Rule can retry it.
  const beforeFailure = await snapshot(1);
  await page.evaluate((id) => {
    window.ruleTestFailures = { 'layout.drc': 1 };
    const core = window.ruleTestCores[id];
    core.setEditingBlocked('Fixture revision barrier.');
    core.setEditingBlocked(null);
  }, projectIds[1]);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.rule-status')].some(
      (element) => element.getClientRects().length && element.textContent.includes('Check failed'),
    ),
  );
  await assertUnknownCounts('Check failed');
  const failedRuns = await runCount('layout.drc');
  await delay(1700);
  assert.equal(
    await runCount('layout.drc'),
    failedRuns,
    'A failed automatic basis does not retry in a loop.',
  );
  await ruleButton.click();
  await panel().getByRole('status', { name: 'Checking DRC…' }).waitFor({ state: 'hidden' });
  await waitForFooterCounts();
  assert.equal(
    await runCount('layout.drc'),
    failedRuns + 1,
    'Opening Rule retries a failed basis exactly once.',
  );
  await button('Close Rule').click();
  const afterFailure = await snapshot(1);
  assert.deepEqual({ ...afterFailure, revision: beforeFailure.revision }, beforeFailure);

  const beforeRapid = await runCount('layout.drc');
  await page.evaluate(async (id) => {
    delete window.ruleTestInitialDelays.drc;
    const core = window.ruleTestCores[id];
    for (let index = 0; index < 3; index++) {
      core.setEditingBlocked('Fixture changing revision.');
      core.setEditingBlocked(null);
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
  }, projectIds[1]);
  await waitForFooterCounts();
  assert.equal(
    await runCount('layout.drc'),
    beforeRapid + 1,
    'Rapid revisions coalesce into one settled check.',
  );
  const staleDRCDelay = await page.evaluate(() => window.ruleTestInitialDelays.drc);
  assert.ok(staleDRCDelay > 0 && staleDRCDelay <= 150, 'Stale Layout DRC settles within 150 ms.');
  const beforePending = await runCount('layout.drc');
  await page.evaluate((id) => {
    const core = window.ruleTestCores[id];
    core.updateNativeSource(core.getNativeFiles().entry, '{invalid native source');
  }, projectIds[1]);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[aria-label="Rule"]')].some(
      (element) => element.getClientRects().length && element.disabled,
    ),
  );
  await delay(1700);
  assert.equal(
    await runCount('layout.drc'),
    beforePending,
    'Pending Source blocks automatic checks.',
  );
  await page.evaluate((id) => window.ruleTestCores[id].updateSource(null), projectIds[1]);
  await waitForFooterCounts();
  assert.equal(await runCount('layout.drc'), beforePending + 1);
  const boardBaseline = await snapshot(1);
  await openDRC();
  assert.equal(await page.locator('.editor').getAttribute('data-editor-view'), 'layout');
  assert.equal(
    requested.has(drcChunk),
    true,
    'The geometry engine remains available after automatic Layout DRC.',
  );
  const widthIssue = panel('DRC').getByRole('button', {
    name: 'Locate issue: Track width 0.1 mm is below 0.2 mm.',
    exact: true,
  });
  const shortIssue = panel('DRC').getByRole('button', {
    name: /Locate issue: Track touches Track/,
  });
  await widthIssue.waitFor();
  await shortIssue.waitFor();
  await page.screenshot({ path: `${uiOutput}/design-rules-panel-drc.png` });
  assert.equal(requested.has(drcChunk), true);
  await unchanged(
    1,
    boardBaseline,
    'DRC inspects current copper without modifying its native bytes or undo.',
  );
  await shortIssue.click();
  await layout.waitFor();
  await layout.locator('[data-rule-check-marker]').waitFor();
  await markerUncovered('DRC', 'layout-canvas');
  assert.equal(
    await page.locator('.layout-inspector:visible').count(),
    0,
    'DRC locating keeps Properties dismissed.',
  );
  await unchanged(1, boardBaseline, 'Locating a short remains a presentation action.');
  await assertCurrentCounts('DRC');
  await button('Close Rule').click();
  await toggleLayoutVisualization(page, 'Selection');
  await page
    .getByRole('group', { name: 'Selection', exact: true })
    .getByRole('checkbox', { name: 'Tracks', exact: true })
    .uncheck();
  await toggleLayoutVisualization(page, 'Selection');
  await openDRC();
  await shortIssue.click();
  await markerUncovered('DRC', 'layout-canvas');
  assert.deepEqual(
    (await layoutContext()).selection,
    [],
    'Filtered track violations locate only the marker.',
  );
  assert.equal((await layoutContext()).inspector, false);
  await toggleLayoutVisualization(page, 'Selection');
  await page
    .getByRole('group', { name: 'Selection', exact: true })
    .getByRole('checkbox', { name: 'Tracks', exact: true })
    .check();
  await toggleLayoutVisualization(page, 'Selection');
  await setLayoutVisibility(page, 'F.Cu', false);
  await shortIssue.click();
  await markerUncovered('DRC', 'layout-canvas');
  assert.deepEqual(
    (await layoutContext()).selection,
    [],
    'Hidden-layer violations locate only the marker.',
  );
  await setLayoutVisibility(page, 'F.Cu', true);
  assert.equal(await panel('DRC').getByRole('spinbutton').count(), 0);
  assert.equal(await panel('DRC').getByRole('button', { name: 'DRC settings' }).count(), 0);
  const clearance = numericalLimits.getByRole('spinbutton', {
    name: 'Minimum copper clearance (board-wide) (mm)', exact: true,
  });
  const editAnnular = async (value) => {
    await openRuleSettings('Layout');
    const before = await snapshot(1);
    const settings = ruleSettings;
    assert.equal(await severityControls(numericalLimits).count(), 12);
    for (const name of ['Copper connectivity', 'Outline & keepouts', 'Footprint courtyards']) {
      const group = ruleGroup(checks, name);
      assert.equal(await group.getByRole('combobox').count(), 2);
      await assertRuleSeverityOrder(group);
    }
    assert.deepEqual(await readRuleSeverities(ruleGroup(checks, 'Component placement')), [
      { name: 'Component distance severity', severity: 'Error' },
      { name: 'Pad distance severity', severity: 'Error' },
    ]);
    const placementLimits = ruleGroup(numericalLimits, 'Component placement');
    assert.equal(await placementLimits.getByRole('spinbutton').count(), 1);
    assert.deepEqual(await readRuleSeverities(placementLimits), [
      { name: 'Component clearance severity', severity: 'Error' },
    ]);
    for (const [name, count] of [
      ['Copper & tracks', 2],
      ['Holes & vias', 5],
      ['Board edge', 1],
      ['Silkscreen', 3],
    ]) {
      const group = ruleGroup(numericalLimits, name);
      assert.equal(await group.getByRole('spinbutton').count(), count);
      assert.equal(await severityControls(group).count(), count);
      await assertRuleSeverityOrder(group);
    }
    assert.equal(
      await ruleCategory('Layout').evaluate((tab) => {
        const event = new KeyboardEvent('keydown', {
          key: 'ArrowLeft',
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        });
        tab.dispatchEvent(event);
        return event.defaultPrevented;
      }),
      true,
      'IME activation cannot change the Rules tab.',
    );
    await assertRuleCategory('Layout');
    await ruleCategory('Layout').press('ArrowLeft');
    await assertRuleCategory('Schematic');
    assert.equal(
      await ruleCategory('Schematic').evaluate((tab) => document.activeElement === tab),
      true,
    );
    for (const [name, count] of [
      ['Pin & net checks', 6],
      ['Wiring & markers', 5],
      ['Symbols & pins', 4],
    ]) {
      const group = ruleGroup(checks, name);
      assert.equal(await group.getByRole('combobox').count(), count);
      await assertRuleSeverityOrder(group);
    }
    const pinNetChecks = ruleGroup(checks, 'Pin & net checks');
    const defaultPinNetOrder = (await readRuleSeverities(pinNetChecks)).map(({ name }) => name);
    assert.deepEqual(defaultPinNetOrder, [
      'Unconnected pin severity',
      'Undriven input severity',
      'Undriven power input severity',
      'Output conflict severity',
      'Net name conflict severity',
      'Pin conflict severity',
    ]);
    const conflictSeverity = checks.getByRole('combobox', { name: 'Output conflict severity' });
    assert.equal(await conflictSeverity.getAttribute('aria-description'), 'Error');
    await conflictSeverity.click();
    const conflictOptions = settings.getByRole('listbox', { name: 'Output conflict severity' });
    await conflictOptions.waitFor();
    assert.deepEqual(await conflictOptions.getByRole('option').allTextContents(), [
      'Error',
      'Warning',
      'Off',
    ]);
    await conflictSeverity.press('Escape');
    await conflictSeverity.press('Tab');
    const netNameConflict = checks.getByRole('combobox', {
      name: 'Net name conflict severity',
      exact: true,
    });
    assert.equal(
      await netNameConflict.evaluate((element) => document.activeElement === element),
      true,
    );
    await conflictSeverity.press('ArrowDown');
    await conflictSeverity.press('End');
    await conflictSeverity.press('Enter');
    assert.equal(await conflictSeverity.getAttribute('aria-description'), 'Off');
    assert.equal(
      await conflictSeverity.evaluate((element) => document.activeElement === element),
      true,
      'Changing severity keeps focus on the same rule as it moves.',
    );
    assert.deepEqual(
      (await readRuleSeverities(pinNetChecks)).map(({ name }) => name),
      [
        ...defaultPinNetOrder.filter((name) => name !== 'Output conflict severity'),
        'Output conflict severity',
      ],
      'Moving a rule to Off keeps the other rules in the same order.',
    );
    await assertRuleSeverityOrder(pinNetChecks);
    assert.equal(
      await settings.getByRole('button', { name: 'Apply rules', exact: true }).count(),
      0,
    );
    await ruleCategory('Schematic').press('End');
    await assertRuleCategory('Assembly');
    await ruleCategory('Assembly').press('ArrowLeft');
    await assertRuleCategory('Layout');
    const outlineChecks = ruleGroup(checks, 'Outline & keepouts');
    await chooseRuleSeverity(outlineChecks, 'Board outline', 'Warning');
    assert.deepEqual(await readRuleSeverities(outlineChecks), [
      { name: 'Keepout violations severity', severity: 'Error' },
      { name: 'Board outline severity', severity: 'Warning' },
    ]);
    const holeLimits = ruleGroup(numericalLimits, 'Holes & vias');
    await chooseRuleSeverity(holeLimits, 'Minimum through-hole diameter', 'Off');
    await chooseRuleSeverity(holeLimits, 'Copper to hole', 'Warning');
    assert.deepEqual(await readRuleSeverities(holeLimits), [
      { name: 'Hole to hole severity', severity: 'Error' },
      { name: 'Minimum via diameter severity', severity: 'Error' },
      { name: 'Minimum annular ring severity', severity: 'Error' },
      { name: 'Copper to hole severity', severity: 'Warning' },
      { name: 'Minimum through-hole diameter severity', severity: 'Off' },
    ]);
    const severity = numericalLimits.getByRole('combobox', {
      name: 'Minimum annular ring severity',
    });
    assert.equal(await severity.getAttribute('aria-description'), 'Error');
    assert.equal(await severity.locator('svg.lucide-circle-alert').count(), 1);
    await severity.click();
    const choices = settings.getByRole('listbox', { name: 'Minimum annular ring severity' });
    await choices.waitFor();
    assert.equal(
      await choices
        .getByRole('option', { name: 'Warning', exact: true })
        .locator('svg.lucide-triangle-alert')
        .count(),
      1,
    );
    await severity.press('Escape');
    const rows = await numericalLimits
      .getByRole('spinbutton')
      .evaluateAll((inputs) => inputs.map((input) => input.getBoundingClientRect().top));
    assert.equal(rows.length, 12);
    assert.ok(
      rows.slice(1).every((top, index) => rows[index] < top),
      'Each threshold occupies its own row.',
    );
    const annular = numericalLimits.getByRole('spinbutton', {
      name: 'Minimum annular ring (mm)',
      exact: true,
    });
    const done = settings.getByRole('button', { name: 'Done', exact: true });
    const reset = settings.getByRole('button', { name: 'Reset', exact: true });
    await annular.fill('1000.1');
    await checks.getByRole('combobox', { name: 'Board outline severity', exact: true }).focus();
    await numericalLimits
      .getByRole('spinbutton', { name: 'Copper to board edge (mm)', exact: true })
      .waitFor();
    assert.equal(await annular.inputValue(), '1000.1', 'Moving focus retains the invalid draft.');
    await ruleCategory('Layout').press('Home');
    await assertRuleCategory('Schematic');
    await done.click();
    assert.equal(await settings.isVisible(), true);
    await assertRuleCategory('Layout');
    assert.equal(Number(await annular.inputValue()), 1000.1, 'Done retains the invalid draft.');
    assert.equal(await annular.getAttribute('aria-invalid'), 'true');
    await unchanged(1, before, 'An invalid Rules draft cannot commit native limits.');
    await settings.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await settings.waitFor({ state: 'hidden' });
    await openRuleSettings('Layout');
    assert.equal(await annular.inputValue(), '1000.10', 'Reopening Rules retains the same draft.');
    assert.equal(await annular.getAttribute('aria-invalid'), 'true');
    const runsBeforeReset = await runCount('layout.drc');
    await reset.click();
    const confirmation = page.getByRole('dialog', { name: 'Reset rule settings?', exact: true });
    const cancelReset = confirmation.getByRole('button', { name: 'Cancel', exact: true });
    await cancelReset.waitFor();
    const description = confirmation.locator(':scope > .dialog-content');
    assert.equal(await description.textContent(), 'Restore default rule settings.');
    assert.equal(await confirmation.getAttribute('aria-describedby'), await description.getAttribute('id'));
    assert.equal(await confirmation.locator('.dialog-header').getByRole('button').count(), 1);
    assert.equal(await confirmation.getByRole('button', { name: 'Close dialog' }).count(), 1);
    assert.equal(await cancelReset.evaluate((button) => document.activeElement === button), true);
    await cancelReset.click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await reset.evaluate((button) => document.activeElement === button), true);
    assert.equal(await annular.inputValue(), '1000.10');
    await reset.press('Enter');
    await confirmation.getByRole('button', { name: 'Reset', exact: true }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await settings.isVisible(), true);
    assert.equal(await annular.inputValue(), '0.05');
    assert.equal(await runCount('layout.drc'), runsBeforeReset);
    await annular.fill(value);
    await clearance.fill('0.154321');
    await unchanged(1, before, 'Editing Rules leaves native limits unchanged until Done.');
    await annular.dispatchEvent('compositionstart');
    await done.dispatchEvent('click');
    assert.equal(await settings.isVisible(), true);
    await annular.dispatchEvent('compositionend');
    await done.click();
    await settings.waitFor({ state: 'hidden' });
    await waitForFooterCounts();
    await openDRC();
  };
  await editAnnular('1');
  const padIssue = panel('DRC').getByRole('button', {
    name: /Locate issue: J1 pad 1 has .*minimum annular ring/,
  });
  await padIssue.waitFor();
  assert.equal(await padIssue.locator('button').count(), 0);
  const padContext = await padIssue.getByText(/\bJ1 pad 1$/).boundingBox();
  const padRuleName = await padIssue.getByText('Annular ring', { exact: true }).boundingBox();
  assert.ok(padContext.y >= padRuleName.y + padRuleName.height);
  assert.ok(padContext.x > padRuleName.x, 'Finding details are indented from the rule title.');
  await padIssue.focus();
  await padIssue.press('Enter');
  await markerUncovered('DRC', 'layout-canvas');
  assert.deepEqual(
    (await layoutContext()).selection,
    [{ kind: 'footprint', id: footprintId }],
    'Footprint and pad issue IDs select the owner exactly once.',
  );
  assert.equal((await layoutContext()).inspector, false);
  await editAnnular('0.15');
  await padIssue.waitFor({ state: 'detached' });
  const updatedAnnular = await snapshot(1);
  const nativeRules = ({ native }) =>
    JSON.parse(native.files.find((file) => file.name === native.entry).source).board.design_settings
      .rules;
  const siblingSources = ({ native }) => native.files.filter((file) => file.name !== native.entry);
  assert.equal(nativeRules(updatedAnnular).min_via_annular_width, 0.15);
  assert.equal(nativeRules(updatedAnnular).min_clearance, 0.154321);
  assert.equal(updatedAnnular.undoDepth, boardBaseline.undoDepth + 2);
  assert.deepEqual(siblingSources(updatedAnnular), siblingSources(boardBaseline));
  await openRuleSettings('Layout');
  const minimum = numericalLimits.getByRole('spinbutton', {
    name: 'Minimum track width (mm)',
    exact: true,
  });
  await minimum.fill('0.05');
  await unchanged(1, updatedAnnular, 'Changing the track width draft does not edit the project.');
  await ruleSettings.getByRole('button', { name: 'Done', exact: true }).click();
  await ruleSettings.waitFor({ state: 'hidden' });
  await waitForFooterCounts();
  await openDRC();
  const beforeRecheck = await snapshot(1);
  await button('Recheck DRC').click();
  await waitForRuleReady('DRC');
  await shortIssue.waitFor();
  await widthIssue.waitFor({ state: 'detached' });
  const updatedWidth = await snapshot(1);
  assert.deepEqual(updatedWidth, beforeRecheck, 'Recheck uses the applied rules without a write.');
  assert.equal(nativeRules(updatedWidth).min_track_width, 0.05);
  assert.equal(updatedWidth.undoDepth, updatedAnnular.undoDepth + 1);
  assert.deepEqual(siblingSources(updatedWidth), siblingSources(boardBaseline));
  await page.screenshot({ path: `${uiOutput}/design-rules-workspace-drc.png` });

  await page.evaluate((id) => {
    window.holdRuleIdle();
    delete window.ruleTestInitialDelays.drc;
    const core = window.ruleTestCores[id],
      project = core.getSnapshot().project;
    core.commitProject({
      ...project,
      pcb: {
        ...project.pcb,
        tracks: project.pcb.tracks.map((track, index) =>
          index === 1 ? { ...track, layer: 'B.Cu' } : track,
        ),
      },
    });
  }, projectIds[1]);
  await page.waitForFunction(() => window.ruleIdleWaiting);
  const repairedDRCDelay = await page.evaluate(() => window.ruleTestInitialDelays.drc);
  assert.ok(
    repairedDRCDelay > 0 && repairedDRCDelay <= 150,
    'A PCB edit queues a prompt DRC refresh.',
  );
  assert.equal(await shortIssue.isDisabled(), true);
  await assertUnknownCounts();
  const fixedDRC = await snapshot(1);
  await page.evaluate(() => window.releaseRuleIdle());
  await clean('DRC').waitFor();
  await assertCurrentCounts('DRC');
  await unchanged(1, fixedDRC, 'Rechecking the repaired PCB is read-only.');
  await button('Close Rule').click();
  await button('Schematic').click();
  await openERC();
  await clean('ERC').waitFor();
  await unchanged(
    1,
    fixedDRC,
    'Refreshing another view checks the same current project without edits.',
  );
  await button('Close Rule').click();
  await button('Layout').click();
  await openRuleSettings('Layout');
  assert.equal(
    await minimum.inputValue(),
    '0.05',
    'Per-project DRC settings survive view switches.',
  );
  await ruleSettings.getByRole('button', { name: 'Done', exact: true }).click();
  await ruleSettings.waitFor({ state: 'hidden' });
  await openDRC();
  await clean('DRC').waitFor();
  assert.equal(await layout.locator('[data-rule-check-marker]').count(), 0);
  await button('Close Rule').click();
  await page.evaluate(
    ({ id, undoDepth }) => {
      const core = window.ruleTestCores[id];
      while (core.getSnapshot().undoDepth > undoDepth) core.undo();
    },
    { id: projectIds[1], undoDepth: boardBaseline.undoDepth },
  );
  await settled();
  assert.equal((await snapshot(1)).source, sources[1]);
  assert.equal(recovery.documents[1].dirty, false);
  await page.evaluate((id) => {
    const core = window.ruleTestCores[id],
      project = core.getSnapshot().project;
    core.commitProject({ ...project, pcb: { ...project.pcb, graphics: [] } });
  }, projectIds[1]);
  const beforeZoom = await layout.getAttribute('viewBox');
  await layout.hover();
  await page.mouse.wheel(0, -480);
  await page.waitForFunction(
    (previous) =>
      document.querySelector('[data-testid="layout-canvas"]').getAttribute('viewBox') !== previous,
    beforeZoom,
  );
  const beforeOutlineFit = await layout.getAttribute('viewBox');
  const noOutline = await snapshot(1);
  await waitForFooterCounts();
  await openDRC();
  await button('Recheck DRC').click();
  await waitForRuleReady('DRC');
  const outlineIssue = panel('DRC').locator('li:has(span[aria-description="pcb.outline"]) button');
  await outlineIssue.waitFor();
  await outlineIssue.focus();
  await outlineIssue.press('Space');
  await page.waitForFunction(
    (previous) =>
      document.querySelector('[data-testid="layout-canvas"]').getAttribute('viewBox') !== previous,
    beforeOutlineFit,
  );
  assert.deepEqual(
    (await layoutContext()).selection,
    [],
    'Board-wide issues clear selection and fit the board.',
  );
  assert.equal(
    await layout.locator('[data-rule-check-marker]').count(),
    0,
    'A board-wide issue does not invent a point marker.',
  );
  await unchanged(1, noOutline, 'Locating a board-wide issue changes only the viewport.');
  assert.equal(await panel('DRC').isVisible(), true);
  await button('Close Rule').click();
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[1]);
  await settled();
  const navigationBaseline = await snapshot(1);
  await waitForFooterCounts();
  await openDRC();
  await button('Source').click();
  await panel().waitFor({ state: 'detached' });
  assert.equal(
    await ruleButton.evaluate((element) => !!element.closest('.source-editor .status-bar')),
    true,
  );
  assert.ok(
    (await page.locator('.source-editor .status-coordinate:visible').textContent()).includes('Ln '),
  );
  await waitForFooterCounts();
  await openERC();
  await clean('ERC').waitFor();
  assert.equal(await page.locator('.editor').getAttribute('data-editor-view'), 'source');
  await button('Assembly').click();
  await panel().waitFor({ state: 'detached' });
  await unchanged(1, navigationBaseline, 'Changing views preserves native files and undo.');
  const modelDRCRuns = await runCount('layout.drc');
  await page.waitForFunction(
    () =>
      document.querySelector('.pcb-model-canvas canvas') &&
      !document.querySelector('.pcb-model-status'),
  );
  await waitForFooterCounts();
  assert.equal(
    await ruleButton.locator('[data-rule-errors]').getAttribute('data-rule-errors'),
    '0',
  );
  assert.equal(
    await ruleButton.locator('[data-rule-warnings]').getAttribute('data-rule-warnings'),
    '1',
    'First Assembly admission publishes its own missing-model warning before Rule opens.',
  );
  assert.equal(
    await runCount('layout.drc'),
    modelDRCRuns,
    'Assembly uses its own preview counts, not DRC.',
  );
  await ruleButton.click();
  await assertRulePlacement('ARC');
  await assertViewReport();
  assert.equal(
    await runCount('layout.drc'),
    modelDRCRuns,
    'Opening the Assembly report does not run DRC.',
  );
  assert.equal(
    await page.locator('.pcb-model-issues').count(),
    0,
    'Editable Assembly has no separate issue control.',
  );
  const modelIssue = panel().getByRole('button', { name: 'Locate J1: No model assigned', exact: true });
  await modelIssue.waitFor();
  assert.equal(await modelIssue.innerText(), 'No model assigned\nJ1');
  await waitForRuleReady('ARC');
  await panel().screenshot({ path: `${uiOutput}/design-rules-panel-arc.png` });
  await button('Recheck ARC').click();
  await waitForRuleReady('ARC');
  assert.equal(await runCount('layout.drc'), modelDRCRuns);
  await button('Full screen').click();
  const assemblyViewport = page.locator('.editor[data-editor-view="3d"] .pcb-object-stage');
  const initialViewport = await assemblyViewport.boundingBox();
  assert.deepEqual(await panel().boundingBox(), initialViewport);
  assert.equal(await button('Rules').isVisible(), true);
  const agentDraft = page.locator('.chat-panel:visible .composer textarea');
  await agentDraft.fill('Keep the conversation available');
  assert.equal(await agentDraft.inputValue(), 'Keep the conversation available');
  await agentDraft.fill('');
  const conversationDivider = page.getByRole('separator', {
    name: 'Resize conversation and schematic',
    exact: true,
  });
  await conversationDivider.press('ArrowRight');
  const resizedViewport = await assemblyViewport.boundingBox();
  assert.ok(resizedViewport.width < initialViewport.width);
  assert.deepEqual(await panel().boundingBox(), resizedViewport);
  await conversationDivider.press('ArrowLeft');
  await page.locator('.workspace:visible').screenshot({
    path: `${uiOutput}/design-rules-workspace-arc-expanded.png`,
    animations: 'disabled',
  });
  await modelIssue.click();
  assert.equal(await panel().evaluate((element) => element.matches(':popover-open')), false);
  assert.equal(await panel().isVisible(), true);
  assert.equal(await page.locator('.editor').getAttribute('data-editor-view'), '3d');
  assert.equal(
    await page
      .getByRole('region', { name: 'Component properties', exact: true })
      .getByRole('textbox', { name: 'Reference', exact: true })
      .inputValue(),
    'J1',
  );
  await button('Close Rule').click();
  await openRuleSettings('Assembly');
  const modelRules = ruleGroup(checks, '3D models');
  assert.deepEqual(await readRuleSeverities(modelRules), [
    { name: 'No model assigned severity', severity: 'Warning' },
  ]);
  await chooseRuleSeverity(modelRules, 'No model assigned', 'Error');
  await ruleSettings.getByRole('button', { name: 'Done', exact: true }).click();
  await ruleButton.locator('[data-rule-errors="1"]').waitFor();
  await ruleButton.click();
  assert.equal(await modelIssue.getAttribute('data-severity'), 'error');
  await button('Close Rule').click();
  await openRuleSettings('Assembly');
  await chooseRuleSeverity(modelRules, 'No model assigned', 'Off');
  await ruleSettings.getByRole('button', { name: 'Done', exact: true }).click();
  await ruleButton.locator('[data-rule-errors="0"]').waitFor();
  assert.equal(await ruleButton.locator('svg.lucide-circle-check').count(), 0);
  await ruleButton.click();
  await panel().getByText('Partial report', { exact: true }).waitFor();
  assert.equal(await modelIssue.count(), 0);
  assert.equal(await panel().getByText('No violations', { exact: true }).count(), 0);
  await button('Close Rule').click();
  await openRuleSettings('Assembly');
  await chooseRuleSeverity(modelRules, 'No model assigned', 'Warning');
  await ruleSettings.getByRole('button', { name: 'Done', exact: true }).click();
  await ruleButton.locator('[data-rule-warnings="1"]').waitFor();
  await unchanged(
    1,
    navigationBaseline,
    'Assembly issue inspection and locating preserve native files, revision and undo.',
  );
  await selectProject(0);
  await openERC(true, true);
  assert.equal(await modelIssue.count(), 0, 'Other projects never expose retained model issues.');
  const inactiveDRCRuns = await runCount('layout.drc');
  await page.evaluate((id) => {
    const core = window.ruleTestCores[id];
    core.setEditingBlocked('Inactive fixture changed.');
    core.setEditingBlocked(null);
  }, projectIds[1]);
  await delay(1700);
  assert.equal(
    await runCount('layout.drc'),
    inactiveDRCRuns,
    'An inactive project cannot schedule a footer check.',
  );
  await ercIssue.waitFor();
  assert.equal(await schematic.locator('[data-rule-check-marker]').count(), 0);
  await button('Close Rule').click();
  await settled();
  assert.deepEqual(
    recovery.documents.map((document) => document.source),
    sources,
  );
  assert.equal(
    recovery.documents.every((document) => !document.dirty && document.sourceDraft === null),
    true,
  );
  assert.equal(
    /"(ruleReports|ruleFocus|drcSettings|checkedRules|issues)"/.test(JSON.stringify(recovery)),
    false,
    'Reports, focus markers and checking limits never enter recovery.',
  );
  await button('Settings').click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const categories = settings.getByRole('tablist', { name: 'Settings sections' });
  await categories.waitFor();
  assert.deepEqual(await categories.getByRole('tab').allTextContents(), [
    'Appearance',
    'Workspace',
    'Agents',
  ]);
  const settingsBounds = await settings.boundingBox();
  await settings.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
  const assertRuleSettingsEntry = async (mode) => {
    await button(mode).click();
    const trigger = button('Rules');
    const draw = page.getByRole('button', { name: 'Draw component', exact: true });
    assert.equal(await draw.getAttribute('aria-label'), 'Draw component');
    assert.equal(await draw.getAttribute('aria-pressed'), 'false');
    const windowActions = page.locator(
      '.editor-mode-actions button[aria-haspopup="dialog"]:visible',
    );
    assert.deepEqual(
      await windowActions.evaluateAll((elements) =>
        elements.map((element) => [
          element.getAttribute('aria-label'),
          element.classList.contains('tool-button'),
        ]),
      ),
      [
        ['List', true],
        ['Rules', true],
      ],
    );
    assert.equal(
      await trigger.evaluate((element) =>
        ['keydown', 'keyup'].every((type) => {
          const event = new KeyboardEvent(type, {
            key: 'Enter',
            keyCode: 229,
            bubbles: true,
            cancelable: true,
          });
          element.dispatchEvent(event);
          return event.defaultPrevented;
        }),
      ),
      true,
      'IME activation cannot open the Rules dialog.',
    );
    assert.equal(await trigger.locator('svg.lucide-clipboard-check').count(), 1);
    await openRuleSettings(mode === 'Source' ? 'Schematic' : mode);
    const header = ruleSettings.locator('.dialog-header');
    await header.getByRole('button', { name: 'Close dialog', exact: true }).waitFor();
    assert.equal(await header.getByRole('button', { name: 'Full screen', exact: true }).count(), 1);
    assert.equal(await header.getByRole('button').count(), 2);
    assert.equal(
      await ruleSettings.locator('.dialog-header .dialog-icon svg.lucide-clipboard-check').count(),
      1,
    );
    await assertFooterActions(ruleSettings.locator('.dialog-footer'), ['Reset', 'Done']);
    const bounds = await ruleSettings.boundingBox();
    assert.ok(Math.abs(bounds.width - settingsBounds.width) <= 1);
    assert.ok(Math.abs(bounds.height - settingsBounds.height) <= 1);
    await ruleSettings.getByRole('button', { name: 'Done', exact: true }).press('Escape');
    await ruleSettings.waitFor({ state: 'hidden' });
    assert.equal(
      await trigger.evaluate((element) => document.activeElement === element),
      true,
      'Escape returns focus to the Rules action.',
    );
    assert.equal(await button(mode).getAttribute('aria-pressed'), 'true');
  };
  const assertDefaultSidebarWidth = async (sidebar, resizeLabel) => {
    await sidebar.waitFor();
    const handle = sidebar.locator('..').getByRole('button', { name: resizeLabel, exact: true });
    const atWidth = (width) =>
      sidebar.evaluate(async (element, width) => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        return Math.abs(element.getBoundingClientRect().width - width) < 1;
      }, width);
    assert.ok(await atWidth(300), `${resizeLabel} starts at 300 px.`);
    await handle.press('ArrowRight');
    assert.ok(await atWidth(284), `${resizeLabel} can shrink below the default.`);
    await handle.press('Home');
    assert.ok(await atWidth(300), `${resizeLabel} resets to 300 px.`);
  };
  await assertRuleSettingsEntry('Schematic');
  await assertDefaultSidebarWidth(
    page.getByTestId('schematic-properties-panel'),
    'Resize properties width',
  );
  await assertRuleSettingsEntry('Source');
  await selectProject(1);
  await assertRuleSettingsEntry('Layout');
  await assertDefaultSidebarWidth(
    page.getByRole('complementary', { name: 'Layout sidebar', exact: true }),
    'Resize layout sidebar width',
  );
  await assertRuleSettingsEntry('Assembly');
  await assertDefaultSidebarWidth(
    page.getByRole('complementary', { name: 'Assembly sidebar', exact: true }),
    'Resize assembly properties width',
  );
  await openRuleSettings('Assembly');
  await ruleCategory('Assembly').press('ArrowLeft');
  await assertRuleCategory('Layout');
  await assertRuleSettingsSingleLine();
  await ruleCategory('Layout').press('ArrowRight');
  await assertRuleCategory('Assembly');
  await ruleCategory('Assembly').press('ArrowRight');
  await assertRuleCategory('Schematic');
  await assertRuleSettingsSingleLine();
  await ruleCategory('Layout').click();
  await assertRuleCategory('Layout');
  const wideViewport = page.viewportSize();
  await page.setViewportSize({ width: 640, height: wideViewport.height });
  await assertRuleColumns(true);
  await assertRuleSettingsSingleLine();
  await ruleCategory('Assembly').click();
  await assertRuleCategory('Assembly');
  await assertRuleColumns(true);
  await assertRuleSettingsSingleLine();
  await ruleCategory('Schematic').click();
  await assertRuleCategory('Schematic');
  await assertRuleColumns(true);
  await assertRuleSettingsSingleLine();
  await ruleCategory('Layout').click();
  await assertRuleCategory('Layout');
  await page.setViewportSize({ width: 380, height: wideViewport.height });
  await assertRuleSettingsSingleLine(true);
  await page.setViewportSize(wideViewport);
  const beforePlacementRules = await snapshot(1);
  const placement = ruleGroup(numericalLimits, 'Component placement');
  const componentClearance = placement.getByRole('spinbutton', { name: 'Component clearance (mm)' });
  const clearanceSeverity = placement.getByRole('combobox', {
    name: 'Component clearance severity',
    exact: true,
  });
  const done = ruleSettings.getByRole('button', { name: 'Done', exact: true });
  assert.equal(Number(await componentClearance.inputValue()), 0);
  assert.equal(await clearanceSeverity.getAttribute('aria-description'), 'Error');
  assert.equal(await componentClearance.isEnabled(), true);
  await clearanceSeverity.click();
  const clearanceOptions = ruleSettings.getByRole('listbox', {
    name: 'Component clearance severity',
    exact: true,
  });
  await clearanceOptions.waitFor();
  assert.deepEqual(await clearanceOptions.getByRole('option').allTextContents(), [
    'Error',
    'Warning',
    'Off',
  ]);
  await clearanceSeverity.press('Escape');
  await chooseRuleSeverity(placement, 'Component clearance', 'Warning');
  assert.equal(await componentClearance.isEnabled(), true);
  await done.click();
  await ruleSettings.waitFor({ state: 'hidden' });
  await openRuleSettings('Assembly');
  await ruleCategory('Layout').click();
  assert.equal(await clearanceSeverity.getAttribute('aria-description'), 'Warning');
  await chooseRuleSeverity(placement, 'Component clearance', 'Off');
  assert.equal(await componentClearance.isDisabled(), true);
  await done.click();
  await ruleSettings.waitFor({ state: 'hidden' });
  await openRuleSettings('Assembly');
  await ruleCategory('Layout').click();
  assert.equal(await clearanceSeverity.getAttribute('aria-description'), 'Off');
  assert.equal(await componentClearance.isDisabled(), true);
  await chooseRuleSeverity(placement, 'Component clearance', 'Error');
  assert.equal(await componentClearance.isEnabled(), true);
  assert.deepEqual(await snapshot(1), beforePlacementRules, 'Severity edits stay in the session.');
  await componentClearance.fill('1000.1');
  await done.click();
  assert.equal(await componentClearance.getAttribute('aria-invalid'), 'true');
  assert.equal((await snapshot(1)).revision, beforePlacementRules.revision);
  await componentClearance.fill('12');
  await done.click();
  await ruleSettings.waitFor({ state: 'hidden' });
  const afterPlacementRules = await snapshot(1);
  const settingsFile = afterPlacementRules.native.files.find(({ name }) => name.endsWith('.kicad_pro'));
  assert.deepEqual(JSON.parse(JSON.parse(settingsFile.source).text_variables.OPENPE_COMPONENT_RULES), {
    version: 1,
    bounds: { clearanceMm: 12 },
    rules: [],
  });
  assert.equal(afterPlacementRules.undoDepth, beforePlacementRules.undoDepth + 1);
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[1]);
  assert.deepEqual((await snapshot(1)).native, beforePlacementRules.native);

  await selectProject(0);
  const pickSheet = structuredClone(circuit);
  pickSheet.parts.push(createPart(pickSheet, 'NMOS', 25.4, 38.1));
  const pickBoard = structuredClone(board);
  pickBoard.id = uid();
  pickBoard.tracks = [];
  const { reference: _reference, value: _value, ...footprintTemplate } = pickBoard.footprints[0];
  pickBoard.footprints = pickSheet.parts.map((part, index) => {
    part.fields = { ...part.fields, Footprint: footprintTemplate.libraryId };
    return {
      ...footprintTemplate,
      id: uid(),
      symbolId: part.id,
      x: 10 + index * 12,
      graphics: [{
        id: uid(),
        layer: 'F.CrtYd',
        kind: 'polygon',
        start: { x: -3, y: -3 },
        end: { x: -3, y: 3 },
        points: [{ x: 3, y: -3 }, { x: 3, y: 3 }],
        width: 0.05,
      }],
      pads: footprintTemplate.pads.map((pad) => ({ ...pad, id: uid() })),
    };
  });
  const pickProject = projectFromNativeFiles(projectNativeFiles({
    ...createProject(pickSheet), pcb: pickBoard,
  }));
  await page.evaluate(({ id, project }) => {
    window.ruleTestCores[id].load({ ...project, id });
  }, { id: projectIds[0], project: pickProject });
  await button('Schematic').click();
  await page.getByTestId('part-Q1').waitFor();
  const beforeTags = await snapshot(0);
  await page.getByTestId('part-Q1').click();
  const setup = page.getByRole('tab', { name: 'Setup', exact: true });
  await setup.click();
  const setupPanel = page.getByRole('tabpanel', { name: 'Setup', exact: true });
  const assignments = setupPanel.getByRole('checkbox', { name: /^Assign tag / });
  await button('Add tag').waitFor();
  await setupPanel.getByRole('checkbox', {name:'Assign tag #Pulsim'}).waitFor();
  assert.equal(await assignments.count(), 2);
  await button('Add tag').click();
  const tagName = setupPanel.getByRole('textbox', { name: 'Tag name' });
  await tagName.fill('Power stage');
  await tagName.dispatchEvent('compositionstart');
  await button('Apply tag').dispatchEvent('click');
  await tagName.dispatchEvent('compositionend');
  await tagName.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await tagName.isVisible(), true);
  const hex = setupPanel.getByRole('textbox', { name: 'Tag color HEX' });
  await hex.fill('#ff00');
  await button('Apply tag').click();
  assert.equal(await tagName.isVisible(), true);
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await setup.click();
  assert.equal(await tagName.inputValue(), 'Power stage');
  assert.equal(await hex.inputValue(), '#ff00');
  await unchanged(0, beforeTags, 'Unapplied tag drafts leave the design unchanged.');
  await hex.fill('#fe1234');
  await setupPanel.screenshot({ path: `${uiOutput}/component-setup-edit.png` });
  await button('Apply tag').click();
  const assignment = page.getByRole('checkbox', { name: 'Assign tag Power stage' });
  await assignment.waitFor();
  assert.equal(await assignment.isChecked(), true);
  assert.equal(await assignments.count(), 3);
  assert.equal((await snapshot(0)).undoDepth, beforeTags.undoDepth + 1);
  await page.getByTestId('part-Q2').click();
  await setup.click();
  await assignment.waitFor();
  assert.equal(await assignment.isChecked(), false);
  assert.equal(await assignments.count(), 3);
  await assignment.check();
  await button('Edit tag Power stage').click();
  assert.equal(
    await button('Apply tag').getAttribute('aria-description'),
    'Changes apply to all components with this tag.',
  );
  await tagName.fill('Switches');
  await button('Apply tag').click();
  await button('Edit tag Switches').waitFor();
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[0]);
  await settled();
  await page.getByTestId('part-Q2').click();
  await setup.click();
  await assignment.waitFor();
  await assignment.uncheck();
  await button('Edit tag Power stage').waitFor({ state: 'hidden' });
  assert.equal(await assignment.isChecked(), false);
  assert.equal(await assignments.count(), 3);
  await page.getByTestId('part-Q1').click();
  await setup.click();
  await button('Edit tag Power stage').waitFor();
  const alignment = await assignment.evaluate((input) => {
    const checkbox = input.getBoundingClientRect();
    const text = input.parentElement.lastElementChild.getBoundingClientRect();
    return { width: checkbox.width, height: checkbox.height, aligned: text.left > checkbox.right &&
      Math.abs(text.y + text.height / 2 - checkbox.y - checkbox.height / 2) <= 1 };
  });
  assert.deepEqual(alignment, { width: 14, height: 14, aligned: true });
  const showTags = async () => {
    const drawer = await openVisualization(page);
    await drawer.getByRole('tab', { name: 'Tags', exact: true }).click();
    assert.equal(await drawer.getByRole('button', { name: 'Highlight tag Default' }).count(), 0);
  };
  await showTags();
  const highlightTag = button('Highlight tag Power stage');
  const marked = page.locator('[data-component-tag]:visible');
  const colorButton = button('Edit color for Power stage');
  const colorEditor = page.getByRole('group', { name: 'Color for Power stage' });
  const colorHex = colorEditor.getByRole('textbox', { name: 'Tag color HEX' });
  const palette = page.getByRole('dialog', { name: 'Choose tag color' });
  const beforeColor = await snapshot(0);
  await colorButton.click();
  await colorHex.fill('545D6B');
  await colorHex.press('Escape');
  await colorEditor.waitFor({ state: 'hidden' });
  await colorButton.click();
  await colorHex.fill('545D6B');
  await colorButton.click();
  await colorEditor.waitFor({ state: 'hidden' });
  await unchanged(0, beforeColor, 'Dismissing the editor leaves the tag and history unchanged.');
  await colorButton.click();
  await palette.waitFor();
  assert.equal(await colorEditor.getByRole('button').count(), 1);
  await page.screenshot({ path: `${uiOutput}/component-visualization-color.png` });
  await colorHex.fill('#123');
  await colorHex.press('Enter');
  await colorEditor.getByRole('alert').waitFor();
  await (await openVisualization(page)).getByRole('tab', { name: 'Nets' }).click();
  await showTags();
  assert.equal(await colorHex.inputValue(), '#123');
  await colorHex.fill('A02CD9');
  await colorHex.dispatchEvent('compositionstart');
  await colorHex.press('Enter');
  await colorButton.dispatchEvent('click');
  await colorHex.dispatchEvent('compositionend');
  await colorHex.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await colorHex.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
  await unchanged(0, beforeColor, 'Color and IME drafts leave the project untouched.');
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'false');
  await colorHex.press('Enter');
  await colorEditor.waitFor({ state: 'hidden' });
  const recolored = await snapshot(0);
  assert.equal(recolored.undoDepth, beforeColor.undoDepth + 1);
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'false');
  await highlightTag.click();
  await marked.waitFor();
  assert.equal(await marked.getAttribute('data-tag-color'), '#a02cd9');
  await colorButton.click();
  await colorHex.fill('#1d4ed8');
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[0]);
  await colorEditor.getByRole('alert').waitFor();
  assert.equal(await colorHex.inputValue(), '#1d4ed8');
  assert.equal(await colorHex.isDisabled(), true);
  await button('Discard draft').click();
  assert.equal(await marked.getAttribute('data-tag-color'), '#fe1234');
  await highlightTag.click();
  const tagged = await snapshot(0);
  assert.deepEqual(tagged.native, beforeColor.native);
  assert.equal(await marked.count(), 0);
  await highlightTag.click();
  await marked.waitFor();
  assert.equal(await marked.getAttribute('data-tag-color'), '#fe1234');
  assert.equal(await page.getByTestId('part-Q2').getAttribute('opacity'),'0.4');
  assert.equal(await page.getByText('Highlight tags',{exact:true}).count(),0);
  assert.equal(await page.getByText(/To create a tag/).count(),0);
  await page.locator('.editor:visible').screenshot({ path: `${uiOutput}/component-setup-tags-schematic.png` });
  assert.equal(await marked.getAttribute('data-component-tag'), pickProject.schematic.parts[0].id);
  await button('Layout').click();
  await page.getByRole('complementary', { name: 'Layout sidebar', exact: true }).waitFor();
  await showTags();
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'true');
  await marked.waitFor();
  assert.equal(await marked.getAttribute('data-component-tag'), pickProject.pcb.footprints[0].id);
  assert.equal(await marked.count(), 1);
  await unchanged(0, tagged, 'Switching editors with a highlighted tag leaves native bytes intact.');
  await colorButton.click();
  await palette.getByRole('option', { name: 'Cyan' }).click();
  await colorEditor.waitFor({ state: 'hidden' });
  assert.equal(await marked.getAttribute('data-tag-color'), '#129ec3');
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'true');
  assert.equal((await snapshot(0)).undoDepth, tagged.undoDepth + 1);
  const cyan = await snapshot(0);
  await colorButton.click();
  await palette.getByRole('option', { name: 'Cyan' }).press('Enter');
  await colorEditor.waitFor({ state: 'hidden' });
  await unchanged(0, cyan, 'Selecting the current preset adds no edit.');
  await colorButton.click();
  const hue = palette.getByRole('slider', { name: 'Hue' });
  await hue.press('ArrowRight');
  await hue.press('ArrowRight');
  const custom = await colorHex.inputValue();
  assert.notEqual(custom, '#129ec3');
  await unchanged(0, cyan, 'Continuous adjustments share a single pending color.');
  await hue.press('Escape');
  await colorEditor.waitFor({ state: 'hidden' });
  assert.equal(await marked.getAttribute('data-tag-color'), custom);
  assert.equal((await snapshot(0)).undoDepth, cyan.undoDepth + 1);
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[0]);
  await settled();
  assert.deepEqual((await snapshot(0)).native, cyan.native);
  await colorButton.click();
  await colorHex.fill('545D6B');
  await colorHex.blur();
  await colorEditor.waitFor({ state: 'hidden' });
  assert.equal(await marked.getAttribute('data-tag-color'), '#545d6b');
  assert.equal((await snapshot(0)).undoDepth, cyan.undoDepth + 1);
  await page.evaluate((id) => window.ruleTestCores[id].undo(), projectIds[0]);
  await settled();
  assert.deepEqual((await snapshot(0)).native, cyan.native);
  await page.locator('.editor:visible').screenshot({ path: `${uiOutput}/component-setup-tags-layout.png` });
  await button('Assembly').click();
  await page.getByRole('complementary', { name: 'Assembly sidebar', exact: true }).waitFor();
  await showTags();
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'true');
  const taggedModel = pickProject.pcb.footprints[0].id;
  const untaggedModel = pickProject.pcb.footprints[1].id;
  await page.waitForFunction((ids) => ids.every((id) => window.ruleTestModelTag?.(id)), [taggedModel, untaggedModel]);
  const tinted = await page.evaluate((id) => window.ruleTestModelTag(id), taggedModel);
  const untaggedColor = await page.evaluate((id) => window.ruleTestModelTag(id), untaggedModel);
  assert.notEqual(tinted, untaggedColor);
  assert.match(await colorButton.getAttribute('title'), /#129EC3/);
  await colorButton.click();
  await palette.getByRole('option', { name: 'Purple' }).press('Enter');
  await colorEditor.waitFor({ state: 'hidden' });
  await page.waitForFunction(([id, color]) => window.ruleTestModelTag(id) !== color, [taggedModel, tinted]);
  const updatedTint = await page.evaluate((id) => window.ruleTestModelTag(id), taggedModel);
  const assemblyColor = await snapshot(0);
  assert.equal(assemblyColor.undoDepth, tagged.undoDepth + 2);
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'true');
  await page.locator('.editor:visible').screenshot({ path: `${uiOutput}/component-setup-tags-assembly.png` });
  await highlightTag.click();
  await page.waitForFunction(([id, color]) => window.ruleTestModelTag(id) !== color, [taggedModel, updatedTint]);
  const restoredColor = await page.evaluate((id) => window.ruleTestModelTag(id), untaggedModel);
  assert.notEqual(restoredColor, untaggedColor, 'Clearing the highlight removes background dimming.');
  assert.equal(restoredColor, componentModelEstimateColor.toString(16).padStart(6, '0'));
  await button('Schematic').click();
  await page.getByRole('complementary', { name: 'Schematic sidebar', exact: true }).waitFor();
  await showTags();
  assert.equal(await highlightTag.getAttribute('aria-pressed'), 'false');
  assert.equal(await marked.count(), 0);
  assert.match(await colorButton.getAttribute('title'), /#8054C4/);
  await unchanged(0, assemblyColor, 'Toggling a tag highlight is presentation only.');
  await page.evaluate(({ id, depth }) => {
    const core = window.ruleTestCores[id];
    while (core.getSnapshot().undoDepth > depth) core.undo();
  }, { id: projectIds[0], depth: beforeTags.undoDepth });
  await highlightTag.waitFor({ state: 'hidden' });
  const restoredTags = await snapshot(0);
  assert.deepEqual(restoredTags.native, beforeTags.native);
  assert.equal(await page.getByRole('button', { name: /^Highlight tag / }).count(), 2);
  assert.equal(await marked.count(), 0);
  assert.equal(await button('Clear tag highlights').count(), 0);
  await page.locator('.editor:visible').screenshot({ path: `${uiOutput}/component-setup-untagged.png` });
  await unchanged(0, restoredTags, 'Undoing custom tag edits leaves both simulation tags.');
  await page.getByTestId('part-Q1').click();
  await setup.click();
  assert.equal(await button('Edit project clearance').count(), 0);

  const [ownerFootprint, targetFootprint] = pickProject.pcb.footprints;
  const [ownerPad] = ownerFootprint.pads;
  const [targetPad] = targetFootprint.pads;
  const owner = page.getByTestId('part-Q1');
  const target = page.getByTestId('part-Q2');
  const inspector = page.getByRole('tabpanel', { name: /^(Setup|Rule)$/ });
  const add = inspector.getByRole('button', { name: 'Add target', exact: true });
  const targetInput = inspector.getByRole('combobox', { name: 'Target 1', exact: true });
  const targetMenu = page.getByRole('listbox', { name: 'Target 1', exact: true });
  const armed = page.locator('[data-rule-target-pick="true"]');
  const distanceMetric = (field, label) =>
    inspector
      .locator('.component-rule-row > .component-rule-distance')
      .filter({ has: field })
      .getByRole('button', { name: `Distance type: ${label}`, exact: true });
  const beginPick = async () => {
    await add.click();
    await armed.waitFor();
  };
  const openTarget = async () => {
    if (!(await targetMenu.isVisible())) await targetInput.click();
    await targetMenu.waitFor();
    await armed.waitFor();
  };
  const centerOf = async (locator) => {
    const bounds = await locator.boundingBox();
    assert.ok(bounds, 'The object has visible screen bounds.');
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  };
  const assertPickCursorAt = async ({ x, y }, cursor) => {
    await page.mouse.move(x, y);
    try {
      await page.waitForFunction(
        ({ x, y, cursor }) => {
          const hit = document.elementFromPoint(x, y);
          return (
            hit?.closest('[data-rule-target-pick="true"]') && getComputedStyle(hit).cursor === cursor
          );
        },
        { x, y, cursor },
      );
    } catch (error) {
      const actual = await page.evaluate(({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        return hit && { tag: hit.tagName, cursor: getComputedStyle(hit).cursor };
      }, { x, y });
      throw new Error(`Expected ${cursor} at (${x}, ${y}), found ${JSON.stringify(actual)}.`, {
        cause: error,
      });
    }
  };
  const waitForRuleEdit = async (before) => {
    await page.waitForFunction(
      ({ projectId, revision }) =>
        window.ruleTestCores[projectId].getSnapshot().revision !== revision,
      { projectId: projectIds[0], revision: before.revision },
    );
    const after = await snapshot(0);
    assert.equal(after.undoDepth, before.undoDepth + 1, 'An inline rule edit commits once.');
    return after;
  };
  const verifyPicked = async (
    baseline,
    reference = 'Q2',
    expected = { targetId: targetFootprint.symbolId, minimumRoutedMm: null },
  ) => {
    await targetInput.getByText(reference, { exact: true }).waitFor();
    await armed.waitFor({ state: 'hidden' });
    await targetMenu.waitFor({ state: 'hidden' });
    assert.ok(await inspector.isVisible());
    const saved = await waitForRuleEdit(baseline);
    const rules = await page.evaluate(
      async ({ projectId, fileId, partId }) => {
        const state = await window.ruleTestCores[projectId].query('part.rules.get', { fileId, partId });
        return state.rules;
      },
      { projectId: projectIds[0], fileId: pickProject.schematic.id, partId: ownerFootprint.symbolId },
    );
    assert.deepEqual(rules, [expected]);
    return saved;
  };
  const clearRule = async (reference = 'Q2') => {
    const before = await snapshot(0);
    await inspector
      .getByRole('button', { name: `Remove rule for ${reference}`, exact: true })
      .click();
    await targetInput.waitFor({ state: 'detached' });
    return waitForRuleEdit(before);
  };
  const pickBaseline = await snapshot(0);
  await page.getByTestId('schematic-canvas').press('Space');
  await beginPick();
  await openTarget();
  await assertPickCursorAt(await centerOf(target), 'pointer');
  await assertPickCursorAt(await centerOf(owner), 'default');
  await owner.click();
  assert.equal(await armed.count(), 1, 'The rule owner is ineligible as a target.');
  await target.click();
  const pickedSchematic = await verifyPicked(pickBaseline);
  assert.equal(await inspector.getByRole('button', { name: /^Pick target / }).count(), 0);
  await openTarget();
  await page.keyboard.press('Escape');
  await armed.waitFor({ state: 'hidden' });
  await targetMenu.waitFor({ state: 'hidden' });
  assert.equal(await targetInput.evaluate((input) => document.activeElement === input), true);
  assert.match(await targetInput.innerText(), /^Q2/);
  await unchanged(0, pickedSchematic, 'Canceling a target pick retains the accepted rule.');
  const emptySchematic = await clearRule();
  await beginPick();
  await button('Layout').click();
  await armed.waitFor({ state: 'hidden' });
  await button('Schematic').click();
  await inspector.waitFor();
  await unchanged(0, emptySchematic, 'Leaving an unfinished pick does not add a rule.');

  await button('Layout').click();
  const pickLayout = page.getByTestId('layout-canvas');
  await pickLayout.waitFor();
  const layoutPosition = ({ x, y }) =>
    pickLayout.evaluate((svg, point) => {
      const at = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM());
      return { x: at.x, y: at.y };
    }, { x, y });
  const clickLayoutAt = async (point) => {
    const at = await layoutPosition(point);
    await page.mouse.click(at.x, at.y);
  };
  await clickLayoutAt({ x: ownerFootprint.x + 2, y: ownerFootprint.y });
  await page.getByRole('tab', { name: 'Setup', exact: true }).click();
  const layoutPickBaseline = await snapshot(0);
  await beginPick();
  await openTarget();
  const targetBodyPoint = { x: targetFootprint.x + 2, y: targetFootprint.y };
  const targetPadPoint = { x: targetFootprint.x + 0.55, y: targetFootprint.y };
  await assertPickCursorAt(await layoutPosition(targetBodyPoint), 'pointer');
  await assertPickCursorAt(await layoutPosition(targetPadPoint), 'crosshair');
  await assertPickCursorAt(await layoutPosition({
    x: (ownerFootprint.x + targetFootprint.x) / 2,
    y: ownerFootprint.y,
  }), 'default');
  await clickLayoutAt(targetBodyPoint);
  await verifyPicked(layoutPickBaseline);
  const componentPadBaseline = await clearRule();

  await beginPick();
  await clickLayoutAt(targetPadPoint);
  await verifyPicked(componentPadBaseline, 'Q2.1', {
    targetId: targetPad.id,
    targetKind: 'pad',
    minimumRoutedMm: null,
  });
  const clearedComponentPad = await clearRule('Q2 pad 1');
  assert.deepEqual(clearedComponentPad.native, componentPadBaseline.native);

  await button('Assembly').click();
  await page.getByRole('complementary', { name: 'Assembly sidebar', exact: true }).waitFor();
  const modelPosition = async (id) => {
    await page.waitForFunction((id) => window.ruleTestModelPosition?.(id), id);
    return page.evaluate((id) => window.ruleTestModelPosition(id), id);
  };
  const ownerModelPoint = await modelPosition(ownerFootprint.id);
  await page.mouse.click(ownerModelPoint.x, ownerModelPoint.y);
  await page.getByRole('tab', { name: 'Setup', exact: true }).click();
  const modelPickBaseline = await snapshot(0);
  await beginPick();
  await openTarget();
  const targetModelPoint = await modelPosition(targetFootprint.id);
  await assertPickCursorAt(targetModelPoint, 'pointer');
  await assertPickCursorAt(await modelPosition(ownerFootprint.id), 'default');
  await page.mouse.click(targetModelPoint.x, targetModelPoint.y);
  await verifyPicked(modelPickBaseline);
  await clearRule();

  await button('Layout').click();
  await inspector.waitFor();
  await ruleButton.click();
  await assertViewReport();
  const localDistanceFindings = panel('DRC').locator(
    'li:has(span[aria-description="pcb.component-distance"]) button',
  );
  const finding = (direction, limit) => localDistanceFindings.and(
    panel('DRC').getByRole('button', {
      name: new RegExp(`^Locate issue: (?:Q1 and Q2|Q2 and Q1) have a 6 mm gap\\. Keep ${direction} requires at ${limit} mm\\.$`),
    }),
  );

  const drcPickBaseline = await snapshot(0);
  await beginPick();
  await clickLayoutAt({ x: targetFootprint.x + 2, y: targetFootprint.y });
  const pickedDRC = await verifyPicked(drcPickBaseline);
  const keepAway = inspector.getByRole('button', { name: 'Keep away from Q2', exact: true });
  const keepClose = inspector.getByRole('button', { name: 'Keep close to Q2', exact: true });
  const localMinimum = page.getByRole('textbox', { name: 'Minimum distance for Q2', exact: true });
  await distanceMetric(localMinimum, 'Routed').waitFor();
  await localMinimum.fill('8');
  await localMinimum.press('Enter');
  const routedApplied = await waitForRuleEdit(pickedDRC);
  await panel('DRC').getByText(/Routed distance for Q[12] and Q[12] cannot be measured/).waitFor();
  await distanceMetric(localMinimum, 'Routed').click();
  await distanceMetric(localMinimum, 'Euclidean').waitFor();
  await localMinimum.press('Enter');
  const awayApplied = await waitForRuleEdit(routedApplied);
  await localMinimum.waitFor();
  assert.equal(Number(await localMinimum.inputValue()), 8);
  const awayFinding = finding('away', 'least 8');
  await awayFinding.waitFor();
  assert.equal(await awayFinding.getAttribute('data-severity'), 'error');
  await assertCurrentCounts('DRC');
  await unchanged(0, awayApplied, 'Automatic DRC checks the applied Keep away rule read-only.');

  await keepAway.click();
  await keepClose.waitFor();
  const directionChanged = await waitForRuleEdit(awayApplied);
  const localMaximum = page.getByRole('textbox', { name: 'Maximum distance for Q2', exact: true });
  await distanceMetric(localMaximum, 'Euclidean').waitFor();
  await localMaximum.fill('4');
  await localMaximum.blur();
  const closeApplied = await waitForRuleEdit(directionChanged);
  await localMaximum.waitFor();
  assert.equal(Number(await localMaximum.inputValue()), 4);
  await waitForRuleReady('DRC');
  await panel('DRC').getByRole('button', { name: /^(Run|Recheck) DRC$/ }).click();
  const closeFinding = finding('close', 'most 4');
  await closeFinding.waitFor();
  assert.equal(await closeFinding.getAttribute('data-severity'), 'error');
  assert.equal(await awayFinding.count(), 0, 'DRC drops findings for the replaced component rule.');
  await unchanged(0, closeApplied, 'Manual DRC checks the applied Keep close rule read-only.');

  await openRuleSettings('Layout');
  await chooseRuleSeverity(ruleGroup(checks, 'Component placement'), 'Component distance', 'Warning');
  await done.click();
  await ruleSettings.waitFor({ state: 'hidden' });
  if ((await ruleButton.getAttribute('aria-expanded')) !== 'true') await ruleButton.click();
  await waitForRuleReady('DRC');
  await panel('DRC').getByRole('button', { name: /^(Run|Recheck) DRC$/ }).click();
  await closeFinding.and(panel('DRC').locator('[data-severity="warning"]')).waitFor();
  await assertCurrentCounts('DRC');
  await closeFinding.click();
  await markerUncovered('DRC', 'layout-canvas');
  await page.waitForFunction(({ boardId, ids }) => {
    const selected = window.ruleTestLayoutContexts[boardId]?.selection ?? [];
    return selected.length === ids.length && ids.every((id) =>
      selected.some(({ id: selectedId, kind }) => selectedId === id && kind === 'footprint'),
    );
  }, { boardId: pickProject.pcb.id, ids: [ownerFootprint.id, targetFootprint.id] });
  await unchanged(0, closeApplied, 'Changing severity and locating the two footprints stays read-only.');

  const readPadRules = () =>
    page.evaluate((id) => window.ruleTestCores[id].query('pad.rules.list', {}), projectIds[0]);
  const padFindings = panel('DRC').locator('li:has(span[aria-description="pcb.pad-distance"])');
  await clickLayoutAt({ x: ownerFootprint.x + 0.55, y: ownerFootprint.y });
  await page.waitForFunction(({ boardId, id }) =>
    window.ruleTestLayoutContexts[boardId]?.inspectedPadId === id,
  { boardId: pickProject.pcb.id, id: ownerPad.id });
  await page.getByRole('tab', { name: 'Rule', exact: true }).click();
  await beginPick();
  await openTarget();
  await assertPickCursorAt(await layoutPosition(targetPadPoint), 'crosshair');
  await clickLayoutAt(targetPadPoint);
  await armed.waitFor({ state: 'hidden' });
  const padAdded = await waitForRuleEdit(closeApplied);
  const padRule = {
    padId: ownerPad.id,
    targetKind: 'pad',
    targetId: targetPad.id,
    minimumRoutedMm: null,
    padReference: 'Q1 pad 1',
    targetReference: 'Q2 pad 1',
  };
  assert.deepEqual((await readPadRules()).rules, [padRule]);
  const padKeepAway = inspector.getByRole('button', { name: 'Keep away from Q2 pad 1', exact: true });
  await padKeepAway.click();
  const padPreference = await waitForRuleEdit(padAdded);
  const { minimumRoutedMm: _minimumRoutedMm, ...padPair } = padRule;
  const padCloseRule = { ...padPair, maximumRoutedMm: null };
  assert.deepEqual((await readPadRules()).rules, [padCloseRule]);

  await beginPick();
  await clickLayoutAt({ x: targetFootprint.x + 2, y: targetFootprint.y });
  await armed.waitFor({ state: 'hidden' });
  const componentPreference = await waitForRuleEdit(padPreference);
  const padComponentRule = {
    padId: ownerPad.id,
    targetKind: 'footprint',
    targetId: targetFootprint.id,
    minimumRoutedMm: null,
    padReference: 'Q1 pad 1',
    targetReference: 'Q2',
  };
  assert.deepEqual((await readPadRules()).rules, [padCloseRule, padComponentRule]);
  await waitForRuleReady('DRC');
  await panel('DRC').getByRole('button', { name: /^(Run|Recheck) DRC$/ }).click();
  await closeFinding.waitFor();
  assert.equal(await padFindings.count(), 0, 'Blank pad distances guide the Agent without DRC findings.');
  await unchanged(0, componentPreference, 'Checking qualitative pad rules is read-only.');

  const padComponentDistance = page.getByRole('textbox', {
    name: 'Minimum distance for Q2',
    exact: true,
  });
  await distanceMetric(padComponentDistance, 'Routed').click();
  await distanceMetric(padComponentDistance, 'Euclidean').waitFor();
  await padComponentDistance.fill('20');
  await padComponentDistance.press('Enter');
  const numericPadRule = await waitForRuleEdit(componentPreference);
  await padComponentDistance.waitFor();
  assert.equal(await padComponentDistance.inputValue(), '20');
  const padFinding = padFindings.getByRole('button', {
    name: /^Locate issue: Q1 pad 1 and Q2 have a .* Keep away requires at least 20 mm\.$/,
  });
  await padFinding.waitFor();
  assert.equal(await padFinding.getAttribute('data-severity'), 'error');
  const { minimumRoutedMm: _optionalDistance, ...padToComponent } = padComponentRule;
  assert.deepEqual((await readPadRules()).rules, [padCloseRule, { ...padToComponent, minimumMm: 20 }]);
  await unchanged(0, numericPadRule, 'Automatic DRC checks the numeric pad-to-component rule read-only.');
  assert.equal(
    unexpectedRequests,
    0,
    'Checks do not call solver, provider or filesystem service routes.',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Workspace checks passed for component tags, three-view highlighting, component and pad target picking, qualitative pad preferences, automatic and manual distance DRC, severity and pair locating; settled counts, panel retry/IME, Layout cancellation/restart, Assembly diagnostics, lazy engines, Source/close/project gates, native bytes, undo and recovery.',
  );
} finally {
  releaseERC();
  releaseDRC();
  await browser.close();
}
