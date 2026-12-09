import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';
import { waitForAsync } from './async-browser-test-helpers.mjs';
import {
  projectHistory,
  readNativeFiles,
  readSource,
  selectSourceFile,
} from './source-editor-test-helpers.mjs';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

const { parseProject, projectNativeFiles, projectFromNativeFiles } = await tsImport(
  '../lib/project.ts',
  import.meta.url,
);
const { circuitFingerprint, parseCircuit, pinPositions } = await tsImport(
  '../lib/circuit.ts',
  import.meta.url,
);
const { pcbPinKey, schematicPCBNets } = await tsImport('../lib/pcb-sync.ts', import.meta.url);
const { partFields } = await tsImport('../lib/library.ts', import.meta.url);
const { child, val } = await tsImport('../lib/sexpr.ts', import.meta.url);
const { schematicSheetBlocks } = await tsImport('../lib/schematic-hierarchy.ts', import.meta.url);
const { reduceCopperNetwork } = await tsImport(
  '../plugins/layout-parasitics/domain/connection-simplification.ts',
  import.meta.url,
);
const { passiveValue } = await tsImport(
  '../plugins/spice-simulation/domain/spice.ts',
  import.meta.url,
);
const { prepareThermalModel } = await tsImport(
  '../plugins/layout-thermal/domain/thermal.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const { defaultAppearance, appearanceVariables } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const { validateAgentWorkspaceContext } = await tsImport(
  '../context/agent-workspace-context.ts',
  import.meta.url,
);
const sources = JSON.parse(await readFile('lib/reference-examples.json', 'utf8'));
const mixedParasiticsImport = process.argv.includes('--parasitics-import-mixed');
const verifyParasiticsImport =
  mixedParasiticsImport || process.argv.includes('--parasitics-import');
const exampleId = Object.keys(sources).find((id) =>
  (mixedParasiticsImport ? /lm27761/i : /lm2596/i).test(id),
);
assert.ok(exampleId && sources[exampleId], 'The selected curated example is present.');
const source = sources[exampleId];
const project = parseProject(source);
const placementLibraryId = project.schematic.parts.find((part) => part.ref === 'V1').libId;
const placementDetail = {
  id: placementLibraryId,
  name: placementLibraryId.split(':').at(-1),
  library: placementLibraryId.split(':')[0],
  description: 'Native example symbol used by the isolated section placement check.',
  keywords: 'voltage source',
  symbol: project.schematic.libraries[placementLibraryId],
  units: 1,
};
const documentId = randomUUID(),
  sessionId = randomUUID(),
  fileId = randomUUID();
let recovery = {
  version: 2,
  documents: [
    {
      id: documentId,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'project.kicad_pro',
      sessions: [{ id: sessionId, messages: [], draft: '' }],
      activeSessionId: sessionId,
    },
  ],
  activeDocumentId: documentId,
  ...defaultAgentPreferences,
};
const catalog = bundledWorkbenchCatalog();
const bundle = await build({
  stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';import Workspace from './components/DesktopWorkspace';window.thermalWorkbenchHost=()=>window.__thermalHosts?.findLast(host=>host.catalog().some(entry=>entry.id==='workbench.state'));createRoot(document.getElementById('root')).render(<Workspace/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outfile: 'test-results/thermal-workbench-ui.js',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'isolated-capability-observer',
      setup(builder) {
        builder.onLoad({ filter: /[\\/]api[\\/]capabilities\.ts$/ }, async ({ path }) => ({
          loader: 'ts',
          contents:
            (await readFile(path, 'utf8')).replace(
              'export function createCapabilityHost(',
              'function originalCreateCapabilityHost(',
            ) +
            `\nexport function createCapabilityHost(options){const host=originalCreateCapabilityHost(options);(window.__thermalHosts??=[]).push(host);return host;}`,
        }));
      },
    },
  ],
});
await mkdir('test-results', { recursive: true });
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});

async function expectCopperConnections(dock, extraction, diagramExpected = false) {
  const connections = dock.getByRole('region', { name: 'Connections', exact: true });
  const pads = extraction.nodes.filter(({ pad, island }) => pad && island !== null);
  const { junctions } = reduceCopperNetwork(extraction);
  assert.ok(pads.length > 1, 'The fixture must have multiple connected PCB pads.');
  const display = diagramExpected
    ? connections.getByRole('img', { name: 'Copper connections' })
    : connections.getByRole('list', {
        name: junctions.size ? 'Connected copper endpoints' : 'Connected pads',
      });
  for (const { pad } of pads)
    await display.getByText(`${pad.reference}.${pad.number}`, { exact: true }).waitFor();
  for (const { name } of junctions.values())
    await display.getByText(name, { exact: true }).waitFor();
  assert.doesNotMatch(await connections.innerText(), /\bn\d+\b|\bports?\b/i);
  assert.equal(
    await connections.getByRole('table', { name: 'Connection values' }).count(),
    diagramExpected ? 1 : 0,
  );
  assert.equal(await connections.getByRole('combobox', { name: 'Connection node' }).count(), 0);
  return display;
}

function pathBetweenPads(extraction, from, to) {
  const idFor = (name) =>
    extraction.nodes.find(({ pad }) => pad && `${pad.reference}.${pad.number}` === name)?.id;
  const start = idFor(from);
  const end = idFor(to);
  assert.ok(start && end && start !== end);
  const visits = [{ node: start, path: [] }];
  const seen = new Set([start]);
  // The native /VOUT fixture is a tree, so there is one simple copper route
  // between each displayed pair even though each route has raw subdivisions.
  assert.equal(extraction.branches.length, extraction.nodes.length - 1);
  for (const { node, path } of visits) {
    if (node === end) return path;
    for (const edge of extraction.branches) {
      const other = edge.from === node ? edge.to : edge.to === node ? edge.from : undefined;
      if (other && !seen.has(other)) {
        seen.add(other);
        visits.push({ node: other, path: [...path, edge] });
      }
    }
  }
  assert.fail(`No raw route from ${from} to ${to}.`);
}

async function expectCompactOutputDiagram(dock, diagram, extraction) {
  const center = 'C2.1';
  const leaves = ['J2.1', 'L1.2', 'R1.1'];
  const displayed = await diagram.evaluate((svg) => {
    const pads = [...svg.querySelectorAll('text')].map((label) => ({
      name: label.textContent,
      x: Number(label.getAttribute('x')),
      y: Number(label.getAttribute('y')),
    }));
    const nearestPad = (point) => {
      const distance = (pad) => Math.hypot(pad.x - point.x, pad.y - point.y);
      return pads.reduce((closest, pad) => (distance(pad) < distance(closest) ? pad : closest))
        .name;
    };
    const edges = [...svg.querySelectorAll('path,line,polyline')].map((path) => {
      const from = nearestPad(path.getPointAtLength(0));
      const to = nearestPad(path.getPointAtLength(path.getTotalLength()));
      return [from, to].sort().join(' ↔ ');
    });
    return { edges: edges.sort(), anonymousJunctions: svg.querySelectorAll('circle').length };
  });
  assert.deepEqual(
    displayed,
    {
      edges: leaves.map((leaf) => `${center} ↔ ${leaf}`),
      anonymousJunctions: 0,
    },
    'The /VOUT illustration should collapse serial track splits and keep the C2 pad fanout.',
  );
  const islands = dock.getByText('Islands', { exact: true }).locator('..').locator('dd');
  assert.equal(await islands.textContent(), '1');
  const branchCount = dock.getByText('Branches', { exact: true }).locator('..').locator('dd');
  assert.equal(await branchCount.textContent(), '3');
  const table = dock.getByRole('table', { name: 'Connection values' });
  await table.getByRole('columnheader', { name: 'R (mΩ)', exact: true }).waitFor();
  await table.getByRole('columnheader', { name: 'L (nH)', exact: true }).waitFor();
  const rows = table.locator('tbody tr');
  assert.equal(await rows.count(), 3);
  for (const leaf of leaves) {
    const row = rows.filter({ hasText: center }).filter({ hasText: leaf });
    const shown = await row.getByRole('cell').allTextContents();
    const path = pathBetweenPads(extraction, center, leaf);
    const expected = [
      path.reduce((sum, edge) => sum + edge.resistanceOhm, 0) * 1000,
      path.reduce((sum, edge) => sum + edge.inductanceNh, 0),
    ];
    assert.deepEqual(
      shown.map((text) => Number(text.replace(/,/g, ''))),
      expected.map((value) => Number(value.toPrecision(4))),
      `The displayed R/L values for ${center} to ${leaf} must sum the modeled branch values.`,
    );
  }
}

function longestNetTrack(pcb, netId) {
  const length = ({ start, end }) => Math.hypot(end.x - start.x, end.y - start.y);
  return pcb.tracks
    .filter((track) => track.netId === netId)
    .reduce((longest, track) => (length(track) > length(longest) ? track : longest));
}

const trackCenter = ({ start, end }) => ({
  x: (start.x + end.x) / 2,
  y: (start.y + end.y) / 2,
});

const layoutScreenPoint = (layout, point) =>
  layout.evaluate((svg, { x, y }) => {
    const screen = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    return { x: screen.x, y: screen.y };
  }, point);

function expectImportedParasiticsSheet(before, parent, after, branches, title) {
  assert.equal(parent.id, before.id);
  assert.notEqual(after.id, before.id);
  assert.equal(after.title, title);
  assert.deepEqual(
    parent.parts.map(({ raw, ...part }) => part),
    before.parts.map(({ raw, ...part }) => part),
  );
  assert.ok(schematicSheetBlocks(parent).some(({ name, file }) => name === title && file === 'copper-rl.kicad_sch'));
  const added = after.parts;
  assert.equal(added.length, branches.length * 2);
  assert.ok(added.every(({ raw }) => val(child(raw, 'on_board')) === 'no'));
  const byPin = new Map(
    schematicPCBNets(after).flatMap(({ name, pins }) => pins.map((pin) => [pin, name])),
  );
  for (const [index, branch] of branches.entries()) {
    const resistor = added[index * 2];
    const inductor = added[index * 2 + 1];
    assert.equal(resistor.libId, 'Device:R');
    assert.equal(inductor.libId, 'Device:L');
    const roundedResistance = Number(branch.resistanceOhm.toPrecision(2));
    const roundedInductance = Number((branch.inductanceNh * 1e-9).toPrecision(2));
    assert.ok(Math.abs(passiveValue(resistor.value, 'R') / roundedResistance - 1) < 1e-12);
    assert.ok(Math.abs(passiveValue(inductor.value, 'L') / roundedInductance - 1) < 1e-12);
    const series = byPin.get(pcbPinKey(resistor.ref, '2'));
    assert.match(series, /^Net-/);
    assert.equal(series, byPin.get(pcbPinKey(inductor.ref, '1')));
    const from = byPin.get(pcbPinKey(resistor.ref, '1'));
    const to = byPin.get(pcbPinKey(inductor.ref, '2'));
    assert.match(from, branch.from);
    assert.match(to, branch.to);
    assert.notEqual(from, to);
  }
}

async function checkParasiticsImport(page) {
  const mode = (name) => page.getByRole('button', { name, exact: true });
  const history = () => page.evaluate(() => window.thermalWorkbenchHost().query('history.get'));
  const sourceNavigation = page.getByRole('navigation', { name: 'Project files' });
  const sourceNames = () =>
    sourceNavigation
      .locator('button[data-source-file]:not([data-agent-private])')
      .evaluateAll((buttons) => buttons.map((button) => button.dataset.sourceFile));
  const readNative = async (name) => {
    await selectSourceFile(page, name);
    return readSource(page);
  };
  const pcb = project.pcb;
  const net = pcb.nets.find(({ name }) => name === (mixedParasiticsImport ? '/VIN' : '/VOUT'));
  assert.ok(net);
  const suffix = mixedParasiticsImport ? '-mixed' : '';
  const layoutShot = `test-results/layout-parasitics-selected-network${suffix}.png`;
  const schematicShot = `test-results/layout-parasitics-imported-schematic${suffix}.png`;
  const animate = async () => {
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  };
  const sidebar = page.getByRole('button', { name: 'Toggle sidebar', exact: true });
  if (await sidebar.isVisible()) await sidebar.click();
  await mode('Source').click();
  await sourceNavigation.waitFor();
  const baselineNames = await sourceNames();
  const originalBoardName = baselineNames.find((name) => name.endsWith('.kicad_pcb'));
  const originalSheetName = baselineNames.find((name) => name.endsWith('.kicad_sch'));
  assert.ok(originalBoardName && originalSheetName);
  const originalBoard = await readNative(originalBoardName);
  const originalSheet = await readNative(originalSheetName);
  const originalHistory = await history();

  await mode('Layout').click();
  const layout = page.getByTestId('layout-canvas');
  await layout.waitFor();
  await layout.press('Home');
  await mode('Layout Parasitics').click();
  const dock = page.getByRole('region', { name: 'Layout Parasitics', exact: true });
  const netField = dock.getByRole('combobox', { name: 'PCB net' });
  const importButton = dock.getByRole('button', { name: 'Import as Child Sheet' });
  await dock.waitFor();
  assert.equal(await layout.getAttribute('data-layout-net-pick'), 'true');
  assert.equal(await layout.getAttribute('data-layout-edit'), null);
  assert.match(await netField.textContent(), /Select a net/);
  assert.ok(await importButton.isDisabled());
  const chooser = page.getByRole('menu', { name: 'Choose PCB net' });
  const clickCopperAt = async (screen) => {
    await page.mouse.click(screen.x, screen.y);
    if (await chooser.isVisible())
      await chooser.getByRole('menuitem', { name: net.name, exact: true }).click();
  };

  await animate();
  const copper = mixedParasiticsImport
    ? pcb.vias.find(({ netId }) => netId === net.id)
    : longestNetTrack(pcb, net.id);
  assert.ok(copper, 'The fixture has selectable copper on the imported net.');
  const screen = await layoutScreenPoint(layout, 'start' in copper ? trackCenter(copper) : copper);
  await clickCopperAt(screen);
  await netField.getByText(net.name, { exact: true }).waitFor();
  if (mixedParasiticsImport) {
    await netField.click();
    await page.getByRole('option', { name: '/VOUT', exact: true }).click();
    await netField.getByText('/VOUT', { exact: true }).waitFor();
    const fills = pcb.zones.filter((zone) => zone.netId === net.id && zone.filledPolygons?.length);
    const fillPaths = layout.locator(
      fills.map(({ id }) => `path[data-copper-zone="${id}"]`).join(','),
    );
    const pointInsideFill = await fillPaths.evaluateAll((paths) => {
      for (const path of paths) {
        const owner = path.closest('[data-copper-fill]');
        const box = path.getBBox();
        const matrix = path.getScreenCTM();
        for (let x = 1; x < 12; x++) {
          for (let y = 1; y < 12; y++) {
            const local = new DOMPoint(box.x + (x * box.width) / 12, box.y + (y * box.height) / 12);
            if (!path.isPointInFill(local)) continue;
            const screen = local.matrixTransform(matrix);
            const hits = document.elementsFromPoint(screen.x, screen.y);
            if (
              hits
                .find((hit) => hit.closest('[data-copper-fill]'))
                ?.closest('[data-copper-fill]') === owner &&
              !hits.some((hit) =>
                hit.closest('[data-pad-id], [data-layout-track-target], [data-via-type]'),
              )
            )
              return { x: screen.x, y: screen.y };
          }
        }
      }
      return null;
    });
    assert.ok(pointInsideFill, 'A bare piece of the selected real saved copper fill is visible.');
    await clickCopperAt(pointInsideFill);
    await netField.getByText(net.name, { exact: true }).waitFor();
  }
  const extraction = await page.evaluate(
    (args) => window.thermalWorkbenchHost().query('parasitics.extractNetwork', args),
    { boardId: pcb.id, netId: net.id },
  );
  assert.equal(extraction.netName, net.name);
  assert.equal(extraction.islands.length, 1);
  assert.equal(extraction.branches.length, mixedParasiticsImport ? 105 : 8);
  const spiceLines = new Set(extraction.spice.split('\n'));
  for (const branch of extraction.branches) {
    assert.ok(Number.isFinite(branch.inductanceNh) && branch.inductanceNh > 0);
    assert.ok(
      spiceLines.has(`L${branch.id} rl${branch.id} ${branch.to} ${branch.inductanceNh * 1e-9}`),
    );
  }
  if (mixedParasiticsImport)
    assert.deepEqual(
      new Set(extraction.branches.map(({ kind }) => kind)),
      new Set(['zone', 'via', 'track']),
    );
  const display = await expectCopperConnections(dock, extraction, true);
  const { branches, junctions, approximatedIslands } = reduceCopperNetwork(extraction);
  assert.equal(
    await dock.getByText('Branches', { exact: true }).locator('..').locator('dd').textContent(),
    String(branches.length),
  );
  assert.ok(branches.length < extraction.branches.length);
  if (!mixedParasiticsImport) {
    assert.ok(
      extraction.branches.some(
        ({ inductanceNh, selfPartialInductanceNh }) =>
          Math.abs(inductanceNh - selfPartialInductanceNh) > 1e-3,
      ),
    );
    await expectCompactOutputDiagram(dock, display, extraction);
    const frequency = dock.getByRole('textbox', { name: 'Frequency', exact: true });
    assert.equal(await frequency.inputValue(), '0');
    assert.equal(extraction.frequencyHz, 0);
    await dock.getByText('Frequency', { exact: true }).waitFor();
    const frequencyUnit = dock.getByRole('combobox', { name: 'Frequency unit', exact: true });
    await frequencyUnit.click();
    const frequencyMenu = page.getByRole('listbox', { name: 'Frequency unit', exact: true });
    await frequencyMenu.waitFor();
    const frequencyOptions = frequencyMenu.locator('[role="option"] strong');
    assert.deepEqual(await frequencyOptions.allTextContents(), [
      'pHz',
      'nHz',
      'µHz',
      'mHz',
      'Hz',
      'kHz',
      'MHz',
      'GHz',
    ]);
    assert.deepEqual(
      await frequencyOptions.evaluateAll((labels) =>
        labels
          .filter((label) => label.scrollWidth > label.clientWidth + 1)
          .map((label) => label.textContent),
      ),
      [],
      'Every frequency option fits in the Layout Parasitics menu.',
    );
    await animate();
    await page.mouse.move(8, 8);
    const menuShot = 'test-results/layout-parasitics-frequency-menu.png';
    await page.screenshot({ path: menuShot, animations: 'disabled' });
    await frequencyMenu.getByRole('option', { name: 'MHz', exact: true }).click();
    await frequency.fill('10');
    const ac = await page.evaluate(
      (args) => window.thermalWorkbenchHost().query('parasitics.extractNetwork', args),
      { boardId: pcb.id, netId: net.id, frequencyHz: 10_000_000 },
    );
    assert.equal(ac.frequencyHz, 10_000_000);
    assert.deepEqual(ac.nodes, extraction.nodes);
    for (const [index, branch] of extraction.branches.entries()) {
      assert.equal(ac.branches[index].id, branch.id);
      assert.ok(ac.branches[index].resistanceOhm > branch.resistanceOhm);
      assert.ok(ac.branches[index].selfPartialInductanceNh < branch.selfPartialInductanceNh);
    }
    assert.ok(
      ac.branches.some(
        ({ inductanceNh }, index) => inductanceNh !== extraction.branches[index].inductanceNh,
      ),
    );
    await expectCompactOutputDiagram(dock, await expectCopperConnections(dock, ac, true), ac);
    await page.mouse.move(8, 8);
    const acShot = 'test-results/layout-parasitics-selected-network-ac.png';
    await page.screenshot({ path: acShot, animations: 'disabled' });
    console.log(
      `Frequency unit labels and 10 MHz ${net.name} branch values passed. Screenshots: ${menuShot}, ${acShot}.`,
    );

    await frequency.fill('0');
    await dock.getByText('Frequency', { exact: true }).waitFor();
    await dock.getByRole('combobox', { name: 'Frequency unit', exact: true }).click();
    await page.getByRole('option', { name: 'Hz', exact: true }).click();
    await expectCompactOutputDiagram(
      dock,
      await expectCopperConnections(dock, extraction, true),
      extraction,
    );
  }
  assert.equal(await layout.getAttribute('data-layout-selection-count'), '0');
  assert.ok(await importButton.isEnabled());
  assert.deepEqual(
    await history(),
    originalHistory,
    'Picking Layout copper and extracting are read-only.',
  );
  await page.mouse.move(8, 8);
  await page.screenshot({ path: layoutShot, animations: 'disabled' });

  await importButton.click();
  const canvas = page.getByTestId('schematic-canvas');
  const importError = dock.getByRole('alert');
  await Promise.race([canvas.waitFor(), importError.first().waitFor()]);
  if (await importError.first().isVisible()) assert.fail(await importError.first().textContent());
  const title = `Inherited R/L · ${net.name}${approximatedIslands.size ? ' · Equiv.' : ''}`;
  const path = page.getByRole('navigation', { name: 'Sheet path' });
  const currentSheet = (name) =>
    path.locator('[aria-current="page"]').and(path.getByText(name, { exact: true }));
  await path.getByText(title, { exact: true }).waitFor();
  await currentSheet(title).waitFor();
  await path.getByRole('button', { name: 'Home', exact: true }).click();
  await path.waitFor({ state: 'detached' });
  const block = canvas.getByRole('button', { name: `Open sheet ${title}`, exact: true });
  const preview = block.locator('[data-schematic-sheet-preview]');
  assert.equal(await preview.locator('use').count(), branches.length * 2);
  assert.equal(await preview.getAttribute('aria-hidden'), 'true');
  const rightSidebar = page.getByRole('button', { name: 'Toggle right sidebar', exact: true });
  if (
    (await rightSidebar.isVisible()) &&
    (await rightSidebar.getAttribute('aria-pressed')) === 'true'
  )
    await rightSidebar.click();
  await animate();
  await canvas.press('Space');
  await animate();
  const previewGeometry = await preview.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const frame = element.parentElement.querySelector('.schematic-sheet-frame').getBoundingClientRect();
    const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    const target = document.elementFromPoint(center.x, center.y);
    return {
      contained: bounds.left >= frame.left && bounds.right <= frame.right &&
        bounds.top >= frame.top && bounds.bottom <= frame.bottom,
      pointerTarget: target?.closest('[data-schematic-sheet-block]') === element.parentElement,
      frame: frame.toJSON(),
      preview: bounds.toJSON(),
      target: target?.outerHTML.slice(0, 130),
      center,
    };
  });
  assert.ok(
    previewGeometry.contained && previewGeometry.pointerTarget,
    `The child thumbnail stays inside the parent frame and leaves it clickable. ${JSON.stringify(previewGeometry)}`,
  );
  await page.mouse.dblclick(previewGeometry.center.x, previewGeometry.center.y);
  await currentSheet(title).waitFor();
  assert.equal(await canvas.locator('.part').count(), branches.length * 2);
  assert.equal((await history()).undoDepth, originalHistory.undoDepth + 1);
  await canvas.press('Space');
  await animate();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.draft-status')].every(
      (status) => status.textContent !== 'Saving draft' || status.getClientRects().length === 0,
    ),
  );
  await page.mouse.move(8, 8);
  await page.screenshot({ path: schematicShot, animations: 'disabled' });

  await mode('Source').click();
  await sourceNavigation.waitFor();
  assert.deepEqual((await sourceNames()).sort(), [...baselineNames, 'copper-rl.kicad_sch'].sort());
  const parent = parseCircuit(await readNative(originalSheetName));
  const sheet = parseCircuit(await readNative('copper-rl.kicad_sch'));
  const nativeLabel = (name) => new RegExp('^' + RegExp.escape(name) + '$');
  const endpointLabels = new Map([
    ...extraction.nodes.flatMap(({ id, pad }) =>
      pad ? [[id, nativeLabel(`${pad.reference}.${pad.number}`)]] : [],
    ),
    ...[...junctions].map(([id, { name }]) => [id, nativeLabel(name.replaceAll(' ', '_'))]),
  ]);
  expectImportedParasiticsSheet(
    parseCircuit(originalSheet),
    parent,
    sheet,
    branches.map((branch) => ({
      ...branch,
      from: endpointLabels.get(branch.from),
      to: endpointLabels.get(branch.to),
    })),
    title,
  );
  assert.equal(await readNative(originalBoardName), originalBoard);
  await projectHistory(page, 'Undo');
  await sourceNavigation.waitFor();
  assert.deepEqual((await sourceNames()).sort(), baselineNames.sort());
  assert.equal(await readNative(originalBoardName), originalBoard);
  assert.equal(await readNative(originalSheetName), originalSheet);
  assert.equal((await history()).undoDepth, originalHistory.undoDepth);
  console.log(
    `Parasitics canvas selection, right dock and native import passed: ${project.schematic.title} ${net.name}, ${branches.length} reduced R/L branches in a native child sheet. Native pin connections, preserved PCB bytes and one-step undo verified.`,
  );
  console.log(`Screenshots: ${layoutShot}, ${schematicShot}.`);
}

async function runChecks() {
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const setTheme = async (mode) => {
    await page.evaluate(
      ({ mode, variables }) => {
        document.documentElement.dataset.theme = mode;
        for (const [name, value] of Object.entries(variables))
          document.documentElement.style.setProperty(name, value);
      },
      { mode, variables: appearanceVariables(defaultAppearance, mode) },
    );
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await Promise.all(
        document
          .getAnimations()
          .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().iterations))
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
  };
  await page.addInitScript((fileId) => {
    window.thermalExports = [];
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'thermal-workbench-test' }),
      newFile: async () => fileId,
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      releaseFile: async () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      exportImage: async (image) => {
        window.thermalExports.push(image);
        return { name: `${image.name}.png` };
      },
    };
  }, fileId);
  let statusRequests = 0;
  let runRequests = 0;
  let savedThermal = null;
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') recovery = route.request().postDataJSON();
      return route.fulfill({ json: recovery });
    }
    if (url.pathname === '/api/workbench-plugins') {
      if (route.request().method() === 'POST') {
        const { id, action } = route.request().postDataJSON();
        const plugin = catalog.plugins.find((row) => row.id === id);
        plugin.installed = action !== 'uninstall';
        plugin.enabled = action === 'install' || action === 'enable';
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { ...catalog, updatedAt: Date.now() } });
    }
    if (url.pathname === '/api/plugins')
      return route.fulfill({
        json: {
          controlsVersion: 1,
          plugins: [],
          actions: [],
          browse: true,
          warning: '',
          updatedAt: Date.now(),
        },
      });
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: defaultAppearance });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (
      process.argv.includes('--schematic-sections') &&
      url.pathname === '/api/libraries/symbols'
    ) {
      if (url.searchParams.has('categories'))
        return route.fulfill({
          json: {
            categories: [
              { id: placementDetail.library, name: placementDetail.library, children: [] },
            ],
          },
        });
      if (url.searchParams.has('id')) return route.fulfill({ json: placementDetail });
      const result = {
        entries: [placementDetail],
        libraries: [placementDetail.library],
        total: 1,
        nextOffset: null,
      };
      if (route.request().headers().accept === 'application/x-ndjson')
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: JSON.stringify({ type: 'result', result }) + '\n',
        });
      return route.fulfill({ json: result });
    }
    if (url.pathname === '/api/thermal/status') {
      statusRequests++;
      return route.fulfill({
        json: { available: true, gmsh: 'fixture Gmsh', elmer: 'fixture Elmer', diagnostic: '' },
      });
    }
    if (url.pathname === '/api/thermal/result')
      return route.fulfill({ json: savedThermal ?? { result: null } });
    if (url.pathname === '/api/thermal/run') {
      runRequests++;
      const payload = route.request().postDataJSON();
      assert.equal(payload.fileId, fileId);
      assert.equal(route.request().headers()['x-openpe-token'], 'thermal-workbench-test');
      const model = prepareThermalModel(project.pcb, payload.config);
      const outline = model.board.flatMap((polygon) => polygon.outer);
      const minX = Math.min(...outline.map((point) => point.x));
      const maxX = Math.max(...outline.map((point) => point.x));
      const minY = Math.min(...outline.map((point) => point.y));
      const maxY = Math.max(...outline.map((point) => point.y));
      const a = payload.config.ambientC;
      const z = project.pcb.thickness / 2;
      const points = [
        { x: minX, y: minY, z, temperatureC: a + 5 },
        { x: maxX, y: minY, z, temperatureC: a + 20 },
        { x: maxX, y: maxY, z, temperatureC: a + 30 },
        { x: minX, y: maxY, z, temperatureC: a + 10 },
        { x: minX, y: minY, z: -z, temperatureC: a + 4 },
        { x: maxX, y: minY, z: -z, temperatureC: a + 18 },
        { x: maxX, y: maxY, z: -z, temperatureC: a + 25 },
        { x: minX, y: maxY, z: -z, temperatureC: a + 9 },
      ];
      const power = payload.config.heatSources.reduce((sum, item) => sum + item.powerW, 0);
      savedThermal = {
        config: payload.config,
        result: {
          version: 1,
          status: 'completed',
          basis: model.basis,
          solver: { gmsh: 'fixture Gmsh', elmer: 'fixture Elmer' },
          points,
          triangles: [
            [0, 1, 2],
            [0, 2, 3],
            [4, 5, 6],
            [4, 6, 7],
          ],
          statistics: {
            minC: a + 4,
            maxC: a + 30,
            meanC: points.reduce((sum, point) => sum + point.temperatureC, 0) / points.length,
            inputPowerW: power,
            outputPowerW: power,
            energyImbalanceRelative: 0,
            nodeCount: points.length,
            elementCount: 6,
          },
          assumptions: ['Controlled Layout renderer fixture; no thermal solver was executed.'],
          diagnostics: [],
        },
      };
      return route.fulfill({ json: savedThermal });
    }
    if (url.pathname === '/api/simulation/status')
      return route.fulfill({ json: { available: true, version: 'fixture ngspice' } });
    if (url.pathname === '/api/simulation/result') return route.fulfill({ json: { result: null } });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  await page.getByTestId('schematic-canvas').waitFor();
  await page.waitForFunction(() => Boolean(window.thermalWorkbenchHost()));
  assert.equal(statusRequests, 0, 'Thermal code is dormant before it is opened.');
  assert.equal(
    await page.evaluate(() =>
      window
        .thermalWorkbenchHost()
        .catalog()
        .some((entry) => entry.id === 'thermal.status'),
    ),
    false,
  );
  const unopened = await page.evaluate(() =>
    window.thermalWorkbenchHost().query('workbench.state'),
  );
  assert.equal(unopened.thermal.status, 'not-opened');
  validateAgentWorkspaceContext(
    unopened,
    project.schematic.id,
    circuitFingerprint(project.schematic),
  );
  if (verifyParasiticsImport) {
    await checkParasiticsImport(page);
    assert.equal(statusRequests, 0);
    assert.equal(runRequests, 0);
    assert.deepEqual(errors, []);
    return;
  }
  if (process.argv.includes('--schematic-sections')) {
    const canvas = page.getByTestId('schematic-canvas');
    const footer = page.locator('.schematic-editor-status');
    const section = footer.locator('.schematic-section-switch');
    const sectionTrigger = section.getByRole('combobox', {
      name: 'Schematic section',
      exact: true,
    });
    const sectionLabels = { hardware: 'Real', simulation: 'Virtual', all: 'All' };
    const settledCamera = () =>
      canvas.evaluate(async (svg) => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return svg.getAttribute('viewBox');
      });
    const waitForCameraChange = (viewBox) =>
      page.waitForFunction(
        (before) =>
          document.querySelector('[data-testid="schematic-canvas"]').getAttribute('viewBox') !==
          before,
        viewBox,
      );
    const fitSheet = async () => {
      // Start away from the fitted pose so the delayed Fit has an observable result.
      const before = await settledCamera();
      await canvas.hover();
      await page.mouse.wheel(0, -100);
      await waitForCameraChange(before);
      const zoomed = await settledCamera();
      await canvas.press('Space');
      await waitForCameraChange(zoomed);
      return settledCamera();
    };
    const sectionMenu = () => page.getByRole('listbox', { name: 'Schematic section', exact: true });
    const chooseSection = async (value) => {
      const viewport = await settledCamera();
      await sectionTrigger.click();
      await sectionMenu().getByRole('option', { name: sectionLabels[value], exact: true }).click();
      await assertSection(value);
      assert.equal(await settledCamera(), viewport, 'Changing emphasis retains the sheet camera.');
    };
    const readDesign = () =>
      page.evaluate(async () => {
        const host = window.thermalWorkbenchHost();
        return {
          source: await host.query('project.source'),
          history: await host.query('history.get'),
          workspace: await host.query('workbench.state'),
        };
      });
    const sourcePart = project.schematic.parts.find((part) => part.ref === 'V1');
    const membershipPart = project.schematic.parts.find((part) => part.ref === 'R1');
    const hardwarePart = project.schematic.parts.find((part) => part.ref === 'U1');
    assert.ok(sourcePart && membershipPart && hardwarePart);
    const sourcePins = pinPositions(sourcePart, project.schematic.libraries[sourcePart.libId]);
    const touches = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.00001;
    const sourceWires = project.schematic.wires.filter((wire) =>
      sourcePins.some((pin) => touches(pin, wire.a) || touches(pin, wire.b)),
    );
    assert.equal(sourceWires.length, 2, 'The fixture has two isolated source leads.');
    const sourceLabels = project.schematic.labels.filter((label) =>
      sourceWires.some((wire) => touches(label, wire.a) || touches(label, wire.b)),
    );
    assert.equal(sourceLabels.length, 2);
    const hardwarePins = pinPositions(
      hardwarePart,
      project.schematic.libraries[hardwarePart.libId],
    );
    const markerPins = project.schematic.parts
      .filter((part) => part.ref.startsWith('#'))
      .flatMap((part) => pinPositions(part, project.schematic.libraries[part.libId]));
    const mixedWire = project.schematic.wires.find(
      (wire) =>
        hardwarePins.some((pin) => touches(pin, wire.a) || touches(pin, wire.b)) &&
        markerPins.some((pin) => touches(pin, wire.a) || touches(pin, wire.b)),
    );
    assert.ok(
      mixedWire,
      'The fixture contains a Real component lead attached to a Virtual power marker.',
    );
    const assertSection = async (value) => {
      await waitForAsync(
        page,
        async (expected) =>
          (await window.thermalWorkbenchHost().query('workbench.state')).ui.schematicSection ===
          expected,
        value,
      );
      assert.equal(await sectionTrigger.textContent(), sectionLabels[value]);
    };
    const assertOpacity = async (id, expected) => {
      const target = canvas.locator(`[data-selection-id="${id}"]`).first();
      assert.equal(await target.count(), 1, 'Inactive geometry remains drawn.');
      const opacity = await target.evaluate((element) => {
        let opacity = 1;
        for (
          let node = element;
          node && node.tagName.toLowerCase() !== 'svg';
          node = node.parentElement
        )
          opacity *= Number(getComputedStyle(node).opacity);
        return opacity;
      });
      assert.ok(
        Math.abs(opacity - expected) < 0.001,
        `${id} should have ${expected} opacity, got ${opacity}.`,
      );
    };
    await section.waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Sheet path' }).count(), 0);
    const toolbar = page.getByRole('group', { name: 'Schematic tools', exact: true });
    const placeSubsheet = toolbar.getByRole('group', { name: 'Place and connect' })
      .getByRole('button', { name: 'Place subsheet', exact: true });
    await placeSubsheet.waitFor();
    assert.equal(await footer.getByRole('button', { name: 'Place subsheet', exact: true }).count(), 0);
    await sectionTrigger.click();
    assert.deepEqual(await sectionMenu().getByRole('option').allTextContents(), [
      'All',
      'Real',
      'Virtual',
    ]);
    const sectionFieldBounds = await sectionTrigger.boundingBox();
    const sectionPopupBounds = await sectionMenu().boundingBox();
    assert.ok(sectionFieldBounds.width < 100, 'The current-mode trigger stays compact.');
    assert.ok(
      sectionPopupBounds.width >= 127 && sectionPopupBounds.width > sectionFieldBounds.width,
      'The status menu has enough independent width for complete mode names.',
    );
    assert.ok(sectionPopupBounds.y + sectionPopupBounds.height <= sectionFieldBounds.y);
    for (const option of await sectionMenu().getByRole('option').all())
      assert.equal(
        await option.locator('strong').evaluate((label) => {
          const range = document.createRange();
          range.selectNodeContents(label);
          return range.getClientRects().length;
        }),
        1,
        'Each section label stays on one readable line inside the content-sized popup.',
      );
    await page.screenshot({ path: 'test-results/schematic-sections-control-ui.png' });
    await setTheme('dark');
    const darkControl = await sectionTrigger.evaluate((button) => {
      const style = getComputedStyle(button);
      const root = getComputedStyle(document.documentElement);
      const pixel = document.createElement('canvas').getContext('2d');
      const luminance = (color) => {
        pixel.fillStyle = color;
        pixel.fillRect(0, 0, 1, 1);
        return [...pixel.getImageData(0, 0, 1, 1).data]
          .slice(0, 3)
          .map((channel) => channel / 255)
          .map((channel) =>
            channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
          )
          .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
      };
      const foreground = luminance(style.color);
      const background = luminance(style.backgroundColor);
      return {
        color: style.color,
        background: style.backgroundColor,
        surface: root.getPropertyValue('--surface'),
        colorScheme: root.colorScheme,
        contrast:
          (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
      };
    });
    assert.ok(
      darkControl.contrast >= 4.5,
      `The settled dark section trigger is readable: ${JSON.stringify(darkControl)}`,
    );
    console.log('Schematic dark control:', JSON.stringify(darkControl));
    await page.screenshot({ path: 'test-results/schematic-sections-control-dark-ui.png' });
    await setTheme('light');
    await sectionTrigger.press('Escape');
    await assertSection('all');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const fullFit = await fitSheet();
    const assertFullFit = async () => {
      const expected = fullFit.split(' ').map(Number);
      const current = (await fitSheet()).split(' ').map(Number);
      assert.ok(
        current.every((value, index) => Math.abs(value - expected[index]) < 0.5),
        'Fit retains complete-sheet bounds, allowing the existing measured-text rounding.',
      );
      const bounds = await canvas.evaluate((svg) => {
        const surface = svg.getBoundingClientRect();
        return [...svg.querySelectorAll('.part')].map((part) => {
          const box = part.getBoundingClientRect();
          return (
            box.left >= surface.left &&
            box.right <= surface.right &&
            box.top >= surface.top &&
            box.bottom <= surface.bottom
          );
        });
      });
      assert.equal(bounds.length, project.schematic.parts.length);
      assert.ok(
        bounds.every(Boolean),
        'Fit keeps every component inside the complete-sheet canvas.',
      );
    };
    await chooseSection('hardware');
    await assertSection('hardware');
    await assertFullFit();
    await assertOpacity(sourcePart.id, 0.25);
    await assertOpacity(hardwarePart.id, 1);
    assert.notEqual(val(child(sourcePart.raw, 'on_board')), 'no');
    const before = await readDesign();
    const beforeProject = parseProject(before.source);
    const nativeBefore = projectNativeFiles(beforeProject, 'project.kicad_pro');
    const at = await canvas.evaluate((svg, part) => {
      const point = new DOMPoint(part.x, part.y).matrixTransform(svg.getScreenCTM());
      return { x: point.x, y: point.y };
    }, membershipPart);
    await page.mouse.click(at.x, at.y);
    const membership = page.locator('.part-properties').getByRole('combobox', {
      name: 'Schematic section',
      exact: true,
    });
    await page.getByRole('textbox', { name: 'Component reference', exact: true }).waitFor();
    assert.equal(
      await membership.count(),
      0,
      'Real components have no section field in Properties.',
    );
    await page.evaluate((args) => window.thermalWorkbenchHost().execute('part.section', args), {
      schematicId: project.schematic.id,
      partId: membershipPart.id,
      section: 'simulation',
    });
    await waitForAsync(
      page,
      async (expectedUndoDepth) =>
        (await window.thermalWorkbenchHost().query('history.get')).undoDepth === expectedUndoDepth,
      before.history.undoDepth + 1,
    );
    const assigned = await readDesign();
    const assignedProject = parseProject(assigned.source);
    const assignedSource = assignedProject.schematic.parts.find(
      (part) => part.id === membershipPart.id,
    );
    assert.equal(val(child(assignedSource.raw, 'on_board')), 'no');
    assert.equal(assignedSource.excludeFromSimulation, membershipPart.excludeFromSimulation);
    assert.deepEqual(partFields(assignedSource), partFields(membershipPart));
    assert.equal(assigned.history.undoDepth, before.history.undoDepth + 1);
    const nativeAssigned = projectNativeFiles(assignedProject, 'project.kicad_pro');
    const reopened = projectFromNativeFiles(nativeAssigned);
    assert.equal(
      val(
        child(
          reopened.schematic.parts.find((part) => part.id === membershipPart.id).raw,
          'on_board',
        ),
      ),
      'no',
    );
    assert.ok(beforeProject.pcb.footprints.some((part) => part.symbolId === membershipPart.id));
    assert.deepEqual(
      assignedProject.pcb.footprints,
      beforeProject.pcb.footprints.filter((part) => part.symbolId !== membershipPart.id),
      'Moving a packaged part to Virtual removes only its linked package.',
    );
    for (const key of ['tracks', 'vias', 'graphics'])
      assert.deepEqual(
        assignedProject.pcb[key],
        beforeProject.pcb[key],
        `PCB ${key} are retained.`,
      );
    const zoneIdentity = ({ id, layer, outline, holes, netId, fillEnabled }) => ({
      id,
      layer,
      outline,
      holes,
      netId,
      fillEnabled,
    });
    assert.deepEqual(
      assignedProject.pcb.zones.map(zoneIdentity),
      beforeProject.pcb.zones.map(zoneIdentity),
      'Package removal retains zone identities and outlines while refreshing enabled fills.',
    );
    await assertSection('hardware');
    await assertOpacity(sourcePart.id, 0.25);
    await assertOpacity(membershipPart.id, 0.25);
    await assertOpacity(hardwarePart.id, 1);
    for (const item of [...sourceWires, ...sourceLabels]) await assertOpacity(item.id, 0.25);
    await assertOpacity(mixedWire.id, 0.25);
    const mixedPosition = await canvas.evaluate((svg, wire) => {
      const point = new DOMPoint(
        (wire.a.x + wire.b.x) / 2,
        (wire.a.y + wire.b.y) / 2,
      ).matrixTransform(svg.getScreenCTM());
      return { x: point.x, y: point.y };
    }, mixedWire);
    await page.mouse.click(mixedPosition.x, mixedPosition.y);
    assert.ok(
      (await readDesign()).workspace.ui.selection.includes(mixedWire.id),
      'A dimmed wire shared by Real and Virtual remains selectable.',
    );
    await page.screenshot({ path: 'test-results/schematic-sections-hardware-ui.png' });
    const viewBaseline = await readDesign();
    await chooseSection('simulation');
    await assertSection('simulation');
    await assertOpacity(sourcePart.id, 1);
    await assertOpacity(membershipPart.id, 1);
    await assertOpacity(hardwarePart.id, 0.25);
    for (const item of [...sourceWires, ...sourceLabels]) await assertOpacity(item.id, 1);
    await assertOpacity(mixedWire.id, 0.25);
    await assertFullFit();
    const inactivePosition = await canvas.evaluate((svg, part) => {
      const point = new DOMPoint(part.x, part.y).matrixTransform(svg.getScreenCTM());
      return { x: point.x, y: point.y };
    }, hardwarePart);
    await page.mouse.click(inactivePosition.x, inactivePosition.y);
    assert.ok(
      !(await readDesign()).workspace.ui.selection.includes(hardwarePart.id),
      'Dimmed inactive symbols do not accept pointer selection.',
    );
    await canvas.focus();
    await canvas.press('ControlOrMeta+a');
    const selected = (await readDesign()).workspace.ui.selection;
    assert.ok(selected.includes(sourcePart.id));
    assert.ok(
      !selected.includes(hardwarePart.id) && !selected.some((id) => id.includes(hardwarePart.id)),
      'Select all cannot select an inactive object or field dimmed by the active section.',
    );
    const rejected = await page.evaluate(async (id) => {
      try {
        await window.thermalWorkbenchHost().execute('workbench.selection', { ids: [id] });
        return '';
      } catch (error) {
        return error.message;
      }
    }, hardwarePart.id);
    assert.match(rejected, /visible/);
    await canvas.press('Escape');
    const imePrevented = await sectionTrigger.evaluate((button) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(imePrevented, true);
    await assertSection('simulation');
    await sectionTrigger.dispatchEvent('compositionstart');
    await sectionTrigger.click();
    await assertSection('simulation');
    assert.equal(await sectionMenu().count(), 0);
    await sectionTrigger.dispatchEvent('compositionend');
    await sectionTrigger.focus();
    await sectionTrigger.press('Enter');
    await sectionMenu().getByRole('option', { name: 'All', exact: true }).click();
    await assertSection('all');
    await assertOpacity(sourcePart.id, 1);
    await assertOpacity(membershipPart.id, 1);
    await assertOpacity(hardwarePart.id, 1);
    await assertOpacity(mixedWire.id, 1);
    assert.equal(await canvas.locator('.part').count(), project.schematic.parts.length);
    const viewed = await readDesign();
    assert.equal(viewed.source, viewBaseline.source);
    assert.deepEqual(viewed.history, viewBaseline.history);
    assert.equal(viewed.workspace.ui.revision, viewBaseline.workspace.ui.revision);
    assert.equal(viewed.workspace.ui.dirty, viewBaseline.workspace.ui.dirty);
    await page.screenshot({ path: 'test-results/schematic-sections-all-ui.png' });
    const sourceMarker = project.schematic.parts.find(
      (part) =>
        part.value === 'GND' &&
        pinPositions(part, project.schematic.libraries[part.libId]).some((pin) =>
          sourceWires.some((wire) => touches(pin, wire.a) || touches(pin, wire.b)),
        ),
    );
    assert.ok(sourceMarker);
    await page.evaluate(
      (id) => window.thermalWorkbenchHost().execute('workbench.selection', { ids: [id] }),
      sourceMarker.id,
    );
    await page.locator('.part-properties').waitFor();
    await waitForAsync(
      page,
      (reference) =>
        document.querySelector('.part-properties input[aria-label="Component reference"]')
          ?.value === reference,
      sourceMarker.ref,
    );
    assert.equal(
      await page
        .locator('.part-properties')
        .getByRole('combobox', { name: 'Schematic section', exact: true })
        .count(),
      0,
      'A power marker without a Footprint remains Virtual without a misleading membership field.',
    );
    await page.evaluate(
      (id) => window.thermalWorkbenchHost().execute('workbench.selection', { ids: [id] }),
      sourcePart.id,
    );
    await waitForAsync(
      page,
      (reference) =>
        document.querySelector('.part-properties input[aria-label="Component reference"]')
          ?.value === reference,
      sourcePart.ref,
    );
    assert.equal(
      await membership.count(),
      0,
      'Virtual components have no section field in Properties.',
    );
    const xPosition = page.getByRole('spinbutton', { name: 'Component X position', exact: true });
    await xPosition.fill('100001');
    await sectionTrigger.click();
    await assertSection('all');
    assert.equal(await sectionMenu().count(), 0);
    assert.equal(await xPosition.inputValue(), '100001');
    assert.equal((await readDesign()).source, viewBaseline.source);
    await page.getByRole('button', { name: 'Dismiss message', exact: true }).click();
    await xPosition.press('Escape');
    await chooseSection('simulation');
    await assertSection('simulation');
    await chooseSection('all');
    await assertSection('all');
    await canvas.focus();
    await canvas.press('w');
    const drawingBounds = await canvas.boundingBox();
    await page.mouse.click(
      drawingBounds.x + drawingBounds.width * 0.48,
      drawingBounds.y + drawingBounds.height * 0.88,
    );
    await canvas.getByTestId('schematic-wire-preview').waitFor({ state: 'attached' });
    await chooseSection('simulation');
    await assertSection('simulation');
    await canvas.getByTestId('schematic-wire-preview').waitFor({ state: 'detached' });
    assert.equal(
      (await readDesign()).source,
      viewBaseline.source,
      'A section switch cancels a provisional wire without accepting geometry.',
    );
    await page.setViewportSize({ width: 1120, height: 780 });
    const position = await section.evaluate((element) => {
      const b = element.getBoundingClientRect();
      const bar = element.closest('footer').getBoundingClientRect();
      return b.left >= bar.left && b.right <= bar.right;
    });
    assert.ok(
      position,
      'The section switch fits the drawing footer at a compact viewport.',
    );
    assert.ok(await placeSubsheet.isVisible());
    await page.setViewportSize({ width: 1480, height: 920 });
    await page.screenshot({ path: 'test-results/schematic-sections-simulation-ui.png' });
    await setTheme('dark');
    await page.screenshot({ path: 'test-results/schematic-sections-simulation-dark-ui.png' });
    await setTheme('light');
    await page.evaluate(() =>
      window.thermalWorkbenchHost().execute('source.update', { draft: 'Pending section fixture' }),
    );
    assert.equal(await sectionTrigger.isDisabled(), true);
    assert.equal(await placeSubsheet.isDisabled(), true, 'Pending Source blocks subsheet placement.');
    await page.evaluate(() => window.thermalWorkbenchHost().execute('source.discard'));
    await page.evaluate(() => window.thermalWorkbenchHost().execute('history.undo'));
    await waitForAsync(
      page,
      async (expected) =>
        (await window.thermalWorkbenchHost().query('project.source')) === expected,
      before.source,
    );
    await chooseSection('hardware');
    await assertSection('hardware');
    await assertOpacity(sourcePart.id, 0.25);
    await assertOpacity(membershipPart.id, 1);
    const restored = await readDesign();
    assert.equal(restored.history.undoDepth, before.history.undoDepth);
    const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    assert.equal(
      digest(projectNativeFiles(parseProject(restored.source), 'project.kicad_pro')),
      digest(nativeBefore),
      'Undo restores the complete native file set byte for byte.',
    );
    for (const originSection of ['hardware', 'all', 'simulation']) {
      await chooseSection(originSection);
      await assertSection(originSection);
      const placementBaseline = await readDesign();
      const viewport = await canvas.getAttribute('viewBox');
      await page.getByRole('button', { name: 'Add component', exact: true }).click();
      const chooser = page.getByRole('dialog', { name: 'Components', exact: true });
      await chooser.locator('.library-results button[data-index="0"]').waitFor();
      await waitForAsync(page, () => {
        const place = document.querySelector('dialog[open] button[aria-label="Place"]');
        return place && !place.disabled;
      });
      await chooser.getByRole('button', { name: 'Place', exact: true }).click();
      await chooser.waitFor({ state: 'detached' });
      const placementBounds = await canvas.boundingBox();
      await page.mouse.click(
        placementBounds.x + placementBounds.width * 0.55,
        placementBounds.y + placementBounds.height * 0.7,
      );
      await waitForAsync(
        page,
        async (depth) =>
          (await window.thermalWorkbenchHost().query('history.get')).undoDepth === depth,
        placementBaseline.history.undoDepth + 1,
      );
      const placed = await readDesign();
      const placedProject = parseProject(placed.source);
      const added = placedProject.schematic.parts.find(
        (part) => !beforeProject.schematic.parts.some((previous) => previous.id === part.id),
      );
      assert.ok(added);
      assert.equal(partFields(added).Footprint || '', '');
      const boardFlag = val(child(added.raw, 'on_board'));
      if (originSection === 'simulation') assert.equal(boardFlag, 'no');
      else assert.notEqual(boardFlag, 'no', 'Real intent retains native board inclusion/default.');
      await assertSection(originSection === 'all' ? 'all' : 'simulation');
      assert.ok(placed.workspace.ui.selection.includes(added.id));
      assert.equal(await canvas.getByTestId(`part-${added.ref}`).isVisible(), true);
      assert.equal(await canvas.getAttribute('viewBox'), viewport, 'Placement retains the camera.');
      assert.equal(
        digest(placedProject.pcb),
        digest(beforeProject.pcb),
        'No-Footprint placement preserves PCB data.',
      );
      await canvas.press('Escape');
      await page.evaluate(() => window.thermalWorkbenchHost().execute('history.undo'));
      await waitForAsync(
        page,
        async (expected) =>
          (await window.thermalWorkbenchHost().query('project.source')) === expected,
        placementBaseline.source,
      );
    }
    const layoutBaseline = await readDesign();
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    const nonactive = page.getByRole('combobox', { name: 'Non-active layers', exact: true });
    await nonactive.click();
    const layerMenu = page.getByRole('listbox', { name: 'Non-active layers', exact: true });
    assert.deepEqual(await layerMenu.getByRole('option').allTextContents(), ['All', 'Dim', 'Solo']);
    const layerFieldBounds = await nonactive.boundingBox();
    const layerPopupBounds = await layerMenu.boundingBox();
    assert.ok(
      layerPopupBounds.width >= 127 && layerPopupBounds.width > layerFieldBounds.width,
      'Layout status modes use a readable content-sized popup.',
    );
    for (const option of await layerMenu.getByRole('option').all())
      assert.equal(
        await option.locator('strong').evaluate((label) => {
          const range = document.createRange();
          range.selectNodeContents(label);
          return range.getClientRects().length;
        }),
        1,
        'Every Layout status mode name stays complete on one line.',
      );
    await page.screenshot({ path: 'test-results/schematic-sections-layout-menu-ui.png' });
    await setTheme('dark');
    await page.screenshot({ path: 'test-results/schematic-sections-layout-menu-dark-ui.png' });
    await setTheme('light');
    await layerMenu.getByRole('option', { name: 'Dim', exact: true }).click();
    const layoutViewed = await readDesign();
    assert.equal(layoutViewed.source, layoutBaseline.source);
    assert.deepEqual(layoutViewed.history, layoutBaseline.history);
    assert.equal(layoutViewed.workspace.ui.revision, layoutBaseline.workspace.ui.revision);
    assert.equal(layoutViewed.workspace.ui.dirty, layoutBaseline.workspace.ui.dirty);
    assert.equal(statusRequests, 0);
    assert.equal(runRequests, 0);
    assert.deepEqual(errors, []);
    console.log(
      'Schematic sections passed: All default, Real/Virtual Footprint membership and dimming, shared Fit/camera, native section/package edit and exact undo, new placements, local wire/label isolation, inactive selection gates, IME/draft cancellation, readable compact Schematic/Layout menus, responsive themes and retained PCB copper. No Electron, provider or solver was run.',
    );
    return;
  }
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  const nativeSidebar = page.getByRole('complementary', { name: 'Layout sidebar', exact: true });
  const sidebarResize = nativeSidebar.locator('..').getByRole('button', {
    name: 'Resize layout sidebar width',
    exact: true,
  });
  const drawing = page.locator('.layout-main .layout-canvas');
  const nativeWidth = (await nativeSidebar.boundingBox()).width;
  assert.ok(Math.abs(nativeWidth - 300) <= 1, 'The native Layout sidebar starts at 300 px.');
  const nativeDrawingWidth = (await drawing.boundingBox()).width;
  if (process.argv.includes('--parasitics-dock')) {
    const readDesign = () =>
      page.evaluate(async () => {
        const host = window.thermalWorkbenchHost();
        return {
          source: await host.query('project.source'),
          history: await host.query('history.get'),
        };
      });
    const originalDesign = await readDesign();
    const parasiticsButton = page.getByRole('button', { name: 'Layout Parasitics', exact: true });
    const parasitics = page.getByRole('region', { name: 'Layout Parasitics', exact: true });
    const thermal = page.getByRole('region', { name: 'Layout Thermal', exact: true });
    const layout = page.getByTestId('layout-canvas');
    const netSelect = parasitics.getByRole('combobox', { name: 'PCB net' });
    const closeParasitics = parasitics.getByRole('button', { name: 'Close Layout Parasitics' });
    const copy = parasitics.getByRole('button', { name: 'Copy SPICE subcircuits' });
    const clearSelection = parasitics.getByRole('button', { name: 'Clear selection' });
    const extraction = async (name) => {
      const net = project.pcb.nets.find((entry) => entry.name === name);
      assert.ok(net);
      return page.evaluate(
        (args) => window.thermalWorkbenchHost().query('parasitics.extractNetwork', args),
        { boardId: project.pcb.id, netId: net.id },
      );
    };
    const layoutState = () =>
      page.evaluate(
        async () => (await window.thermalWorkbenchHost().query('workbench.state')).ui.layoutView,
      );

    await parasiticsButton.click();
    await parasitics.waitFor();
    await nativeSidebar.waitFor();
    assert.equal(
      await nativeSidebar
        .getByRole('button', { name: 'Properties', exact: true })
        .getAttribute('aria-expanded'),
      'false',
    );
    assert.equal(await layout.getAttribute('data-layout-net-pick'), 'true');
    assert.equal(await layout.getAttribute('data-layout-edit'), null);
    assert.match(await netSelect.textContent(), /Select a net/);
    assert.equal(await copy.isDisabled(), true);
    assert.equal(
      await parasitics.evaluate((panel) =>
        Boolean(panel.closest('.layout-analysis-dock') && panel.closest('.layout-sidebar')),
      ),
      true,
    );
    assert.ok(Math.abs((await parasitics.boundingBox()).width - nativeWidth) <= 2);
    assert.ok(Math.abs((await drawing.boundingBox()).width - nativeDrawingWidth) <= 1);
    const copperInput = await parasitics
      .getByRole('textbox', { name: 'Copper thickness', exact: true })
      .boundingBox();
    const platingInput = await parasitics
      .getByRole('textbox', { name: 'Via plating thickness', exact: true })
      .boundingBox();
    assert.ok(copperInput.x + copperInput.width <= platingInput.x);
    assert.ok(Math.abs(copperInput.y - platingInput.y) <= 1);
    await netSelect.click();
    await page.getByRole('option', { name: 'GND', exact: true }).click();
    const ground = await extraction('GND');
    assert.deepEqual(
      ground.meshLayers.map(({ layer }) => layer),
      ['F.Cu', 'B.Cu'],
    );
    assert.ok(ground.branches.some(({ kind }) => kind === 'via'));
    await expectCopperConnections(parasitics, ground);
    assert.equal(await copy.isEnabled(), true);

    await layout.press('Home');
    const view = await layout.getAttribute('viewBox');
    const canvas = await layout.boundingBox();
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.mouse.wheel(0, -150);
    await page.waitForFunction(
      (before) =>
        document.querySelector('[data-testid="layout-canvas"]').getAttribute('viewBox') !== before,
      view,
    );
    const zoomed = await layout.getAttribute('viewBox');
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(canvas.x + canvas.width / 2 + 30, canvas.y + canvas.height / 2 + 20);
    await page.mouse.up({ button: 'middle' });
    await page.waitForFunction(
      (before) =>
        document.querySelector('[data-testid="layout-canvas"]').getAttribute('viewBox') !== before,
      zoomed,
    );
    await parasitics.waitFor();
    assert.equal(
      await parasitics.getByRole('region', { name: 'Results' }).count(),
      1,
      'Net extraction keeps ordinary Layout camera controls.',
    );

    assert.deepEqual(
      await page.evaluate(() => window.thermalWorkbenchHost().execute('thermal.show')),
      { visible: true },
    );
    await thermal.waitFor();
    await parasitics.waitFor({ state: 'hidden' });
    await parasiticsButton.click();
    await parasitics.waitFor();
    await thermal.waitFor({ state: 'hidden' });
    assert.equal(
      (await page.evaluate(() => window.thermalWorkbenchHost().query('thermal.status'))).visible,
      false,
    );
    await closeParasitics.click();
    await nativeSidebar.waitFor();
    assert.equal(
      await parasiticsButton.evaluate((button) => button === document.activeElement),
      true,
    );
    assert.ok(Math.abs((await nativeSidebar.boundingBox()).width - nativeWidth) <= 1);

    const beforeFit = await layout.getAttribute('viewBox');
    await layout.press('Home');
    await page.waitForFunction(
      (before) =>
        document.querySelector('[data-testid="layout-canvas"]').getAttribute('viewBox') !== before,
      beforeFit,
    );
    const outputPart = project.schematic.parts.find(({ ref }) => ref === 'J2');
    const outputPad = project.pcb.footprints
      .find(({ symbolId }) => symbolId === outputPart.id)
      .pads.find(({ number }) => number === '1');
    const pad = layout.locator(`[data-pad-id="${outputPad.id}"]`);
    // The pad center is also a trace endpoint. Pick a bare part of the pad
    // annulus to specifically exercise ordinary pad inspection and retention.
    const screen = await pad.evaluate((node, size) => {
      const offsets = [
        [0, size.y * 0.4],
        [0, -size.y * 0.4],
        [size.x * 0.4, 0],
        [-size.x * 0.4, 0],
      ];
      for (const [x, y] of offsets) {
        const point = new DOMPoint(x, y).matrixTransform(node.getScreenCTM());
        const hits = document.elementsFromPoint(point.x, point.y);
        if (
          hits.some((hit) => hit.closest('[data-pad-id]') === node) &&
          !hits.some((hit) => hit.closest('g[data-selection-id]:has(> [data-layout-track-target])'))
        )
          return { x: point.x, y: point.y };
      }
      return null;
    }, outputPad.size);
    assert.ok(screen, 'The reference pad has a visible annulus outside trace copper.');
    await page.mouse.click(screen.x, screen.y);
    const objectChooser = page.getByRole('menu', { name: 'Choose layout object' });
    if (await objectChooser.isVisible())
      await objectChooser.getByRole('menuitem', { name: 'Pad 1 · J2', exact: true }).click();
    await waitForAsync(
      page,
      async (id) =>
        (await window.thermalWorkbenchHost().query('workbench.state')).ui.layoutView
          .inspectedPadId === id,
      outputPad.id,
      { timeout: 5000 },
    );
    await parasiticsButton.click();
    assert.match(await netSelect.textContent(), /\/VOUT/);
    const output = await extraction('/VOUT');
    assert.equal(output.branches.length, 8);
    await expectCopperConnections(parasitics, output, true);
    assert.equal(await copy.isEnabled(), true);
    await closeParasitics.click();
    await nativeSidebar.waitFor();
    assert.equal((await layoutState()).inspectedPadId, outputPad.id);

    const track = longestNetTrack(project.pcb, output.netId);
    const trackScreen = await layoutScreenPoint(layout, trackCenter(track));
    await page.mouse.click(trackScreen.x, trackScreen.y);
    assert.deepEqual((await layoutState()).selection, [{ kind: 'track', id: track.id }]);
    await parasiticsButton.click();
    await expectCopperConnections(parasitics, output, true);
    assert.equal(await layout.getAttribute('data-layout-selection-count'), '0');
    assert.equal(await page.getByRole('button', { name: 'Measure distance' }).isDisabled(), true);
    await layout.press('Delete');
    await layout.press('m');
    await layout.press('x');
    const pick = await layoutScreenPoint(layout, trackCenter(track));
    await page.mouse.move(pick.x, pick.y);
    await page.mouse.down();
    await page.mouse.move(pick.x + 45, pick.y + 34, { steps: 4 });
    assert.equal(
      await layout
        .locator('[data-track-drag-preview], [data-route-preview], [data-selection-box]')
        .count(),
      0,
    );
    await page.mouse.up();
    await page.mouse.click(pick.x, pick.y, { button: 'right' });
    assert.equal(await page.getByRole('menu').count(), 0);
    assert.equal((await layoutState()).tool, 'select');
    assert.deepEqual(
      await readDesign(),
      originalDesign,
      'Editing shortcuts and drag leave the native project untouched.',
    );
    assert.match(await netSelect.textContent(), /\/VOUT/);
    await layout.press('Escape');
    await netSelect.getByText('Select a net', { exact: true }).waitFor();
    await closeParasitics.click();
    await nativeSidebar.waitFor();
    assert.deepEqual((await layoutState()).selection, [{ kind: 'track', id: track.id }]);
    await parasiticsButton.click();
    await expectCopperConnections(parasitics, output, true);

    const terminalTab = parasitics.getByRole('tab', { name: 'Terminal', exact: true });
    const netTab = parasitics.getByRole('tab', { name: 'Net', exact: true });
    const terminalPane = parasitics.getByRole('tabpanel', { name: 'Terminal' });
    const terminalSelection = terminalPane.getByRole('region', { name: 'Selection' });
    const terminalMeasurement = terminalPane.getByRole('region', { name: 'Results' });
    const marker = (index) => layout.locator(`[data-layout-terminal-marker="${index}"]`);
    const nativePad = (ref, number) => {
      const part = project.schematic.parts.find((value) => value.ref === ref);
      const footprint = project.pcb.footprints.find(({ symbolId }) => symbolId === part?.id);
      const pad = footprint?.pads.find((candidate) => candidate.number === number);
      assert.ok(pad, `The fixture has ${ref} pad ${number}.`);
      return pad;
    };
    const clickTerminal = async (pad) => {
      const rendered = layout.locator(`[data-pad-id="${pad.id}"]`);
      const point = await rendered.evaluate((node, size) => {
        for (const [x, y] of [
          [0, size.y * 0.35],
          [0, -size.y * 0.35],
          [size.x * 0.35, 0],
          [0, 0],
        ]) {
          const point = new DOMPoint(x, y).matrixTransform(node.getScreenCTM());
          if (
            document
              .elementsFromPoint(point.x, point.y)
              .some((hit) => hit.closest('[data-pad-id]') === node)
          )
            return { x: point.x, y: point.y };
        }
        return null;
      }, pad.size);
      assert.ok(point, `The selected native pad ${pad.number} is visible.`);
      await page.mouse.click(point.x, point.y);
    };
    await terminalTab.click();
    await terminalPane.waitFor();
    assert.equal(await terminalTab.getAttribute('aria-selected'), 'true');
    assert.equal(await layout.getAttribute('data-layout-terminal-pick'), 'true');
    assert.equal(await layout.getAttribute('data-layout-selection-count'), '0');
    assert.equal(await layout.getAttribute('data-layout-net-pick'), null);
    await page.mouse.click(pick.x, pick.y);
    assert.equal(
      await marker(1).count(),
      0,
      'Terminal mode skips track copper without a pad or via.',
    );
    await clickTerminal(outputPad);
    await marker(1).waitFor();
    await terminalSelection.getByText('J2.1', { exact: true }).waitFor();
    await terminalSelection.getByText('/VOUT', { exact: true }).waitFor();
    assert.equal(await copy.isDisabled(), true);
    assert.equal(await marker(1).getAttribute('data-layout-terminal-id'), outputPad.id);
    await clickTerminal(outputPad);
    assert.equal(await marker(2).count(), 0, 'Repeating a terminal cannot complete a pair.');
    await clickTerminal(nativePad('J2', '2'));
    assert.equal(
      await marker(2).count(),
      0,
      'A pad from another assigned net cannot complete a pair.',
    );
    const endPad = nativePad('R1', '1');
    await clickTerminal(endPad);
    await marker(2).waitFor();
    await terminalSelection.getByText('R1.1', { exact: true }).waitFor();
    assert.equal(await marker(2).getAttribute('data-layout-terminal-id'), endPad.id);
    const measured = await page.evaluate(
      (args) => window.thermalWorkbenchHost().query('parasitics.measure', args),
      { boardId: project.pcb.id, startId: outputPad.id, endId: endPad.id },
    );
    assert.equal(measured.netName, '/VOUT');
    assert.ok(measured.equivalentResistanceOhm > 0 && measured.routeSelfInductanceNh > 0);
    const format = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
    for (const result of [
      `${format.format(measured.equivalentResistanceOhm * 1000)} mΩ`,
      `${format.format(measured.shortestLengthMm)} mm`,
    ])
      await terminalMeasurement.getByText(result, { exact: true }).waitFor();
    const routeConnections = terminalMeasurement.getByRole('region', { name: 'Connections' });
    const terminalDiagram = routeConnections.getByRole('img', { name: 'Copper connections' });
    await terminalDiagram.getByText('J2.1', { exact: true }).waitFor();
    await terminalDiagram.getByText('R1.1', { exact: true }).waitFor();
    assert.equal(await terminalDiagram.locator('path,line,polyline').count(), 1);
    const terminalTable = routeConnections.getByRole('table', { name: 'Connection values' });
    assert.equal(await terminalTable.getByText('Shortest route', { exact: true }).count(), 0);
    const terminalRows = terminalTable.locator('tbody tr');
    assert.equal(await terminalRows.count(), 1);
    assert.equal(
      await terminalMeasurement
        .getByText('Branches', { exact: true })
        .locator('..')
        .locator('dd')
        .textContent(),
      '1',
    );
    assert.equal(await copy.isEnabled(), true);
    assert.ok(measured.spice.includes(`R1 p1 rl1 ${measured.shortestResistanceOhm}\n`));
    assert.ok(measured.spice.includes(`L1 rl1 p2 ${measured.routeSelfInductanceNh * 1e-9}\n`));
    const rawRoute = pathBetweenPads(output, 'J2.1', 'R1.1');
    const pathResistance = rawRoute.reduce((sum, edge) => sum + edge.resistanceOhm, 0);
    const localInductance = rawRoute.reduce((sum, edge) => sum + edge.selfPartialInductanceNh, 0);
    assert.ok(Math.abs(measured.shortestResistanceOhm - pathResistance) < 1e-12);
    assert.ok(
      Math.abs(measured.routeSelfInductanceNh - localInductance) > 1e-3,
      'The fixture route exercises coupling beyond the sum of local branch self terms.',
    );
    assert.deepEqual(
      await terminalRows.first().getByRole('cell').allTextContents(),
      [pathResistance * 1000, measured.routeSelfInductanceNh].map((value) => format.format(value)),
      'Terminal reports the native route resistance and coupled inductance.',
    );
    const conversationToggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true });
    if (await conversationToggle.isVisible()) await conversationToggle.click();
    await layout.press('Home');
    await page.mouse.move(8, 8);
    await page.screenshot({
      path: 'test-results/layout-parasitics-terminal.png',
      animations: 'disabled',
    });

    await netTab.click();
    await expectCopperConnections(parasitics, output, true);
    assert.equal(await marker(1).count(), 0);
    await terminalTab.click();
    await marker(2).waitFor();
    assert.equal(await marker(1).getAttribute('data-layout-terminal-id'), outputPad.id);
    await clickTerminal(nativePad('C2', '1'));
    assert.equal(await marker(1).getAttribute('data-layout-terminal-id'), nativePad('C2', '1').id);
    assert.equal(await marker(2).count(), 0);
    await layout.press('Escape');
    assert.equal(await marker(1).count(), 0);
    const groundVia = project.pcb.vias.find(({ netId }) => netId === ground.netId);
    assert.ok(groundVia, 'Ground copper includes a native through via.');
    const viaPoint = await layoutScreenPoint(layout, groundVia);
    await page.mouse.click(viaPoint.x, viaPoint.y);
    await marker(1).waitFor();
    assert.equal(await marker(1).getAttribute('data-layout-terminal-id'), groundVia.id);
    await terminalSelection.getByText(/^Via \(/).waitFor();
    const groundPad = nativePad('J2', '2');
    await clickTerminal(groundPad);
    await marker(2).waitFor();
    await terminalSelection.getByText('J2.2', { exact: true }).waitFor();
    assert.equal(await marker(2).getAttribute('data-layout-terminal-id'), groundPad.id);
    const groundMeasurement = await page.evaluate(
      (args) => window.thermalWorkbenchHost().query('parasitics.measure', args),
      { boardId: project.pcb.id, startId: groundVia.id, endId: groundPad.id },
    );
    assert.equal(groundMeasurement.netName, 'GND');
    assert.equal(groundMeasurement.startLayer, 'F.Cu');
    await terminalMeasurement
      .getByText(`${format.format(groundMeasurement.equivalentResistanceOhm * 1000)} mΩ`, {
        exact: true,
      })
      .waitFor();
    await clearSelection.click();
    await marker(1).waitFor({ state: 'detached' });
    assert.equal(await copy.isDisabled(), true);
    await netTab.click();
    await expectCopperConnections(parasitics, output, true);
    await clearSelection.click();
    assert.equal(await layout.getAttribute('data-layout-selected-net'), null);
    assert.equal(await copy.isDisabled(), true);

    assert.deepEqual(
      await readDesign(),
      originalDesign,
      'Extraction and measurement preserve native bytes and history.',
    );
    const mode = (name) => page.getByRole('button', { name, exact: true });
    await mode('Source').click();
    const originalFiles = await readNativeFiles(page);
    await mode('Layout').click();
    await layout.waitFor();
    if (!(await parasitics.isVisible())) await parasiticsButton.click();
    await terminalTab.click();
    await layout.press('Escape');
    const importButton = parasitics.getByRole('button', { name: 'Import as Child Sheet' });
    assert.equal(await importButton.isDisabled(), true);
    await clickTerminal(outputPad);
    await marker(1).waitFor();
    assert.equal(await importButton.isDisabled(), true);
    await clickTerminal(endPad);
    await marker(2).waitFor();
    const frequency = parasitics.getByRole('textbox', { name: 'Frequency', exact: true });
    await parasitics.getByRole('combobox', { name: 'Frequency unit', exact: true }).click();
    await page.getByRole('option', { name: 'MHz', exact: true }).click();
    await frequency.fill('10');
    const frequencyHz = 10_000_000;
    const acMeasurement = await page.evaluate(
      (args) => window.thermalWorkbenchHost().query('parasitics.measure', args),
      { boardId: project.pcb.id, startId: outputPad.id, endId: endPad.id, frequencyHz },
    );
    assert.equal(acMeasurement.frequencyHz, frequencyHz);
    assert.ok(acMeasurement.shortestResistanceOhm > measured.shortestResistanceOhm);
    assert.ok(acMeasurement.routeSelfInductanceNh < measured.routeSelfInductanceNh);
    for (const value of [
      acMeasurement.shortestResistanceOhm * 1000,
      acMeasurement.routeSelfInductanceNh,
    ])
      await terminalRows
        .first()
        .getByRole('cell', { name: format.format(value), exact: true })
        .waitFor();
    assert.equal(await importButton.isEnabled(), true);
    const terminalAcShot = 'test-results/layout-parasitics-terminal-ac.png';
    await page.mouse.move(8, 8);
    await page.screenshot({ path: terminalAcShot, animations: 'disabled' });
    const title = 'Inherited R/L · /VOUT · Terminal · 10 MHz';
    await importButton.click();
    const schematic = page.getByTestId('schematic-canvas');
    const importError = parasitics.getByRole('alert').first();
    await Promise.race([schematic.waitFor(), importError.waitFor()]);
    if (await importError.isVisible()) assert.fail(await importError.textContent());
    await page.getByRole('navigation', { name: 'Sheet path' }).getByText(title, { exact: true }).waitFor();
    assert.equal(await schematic.locator('.part').count(), 2);
    assert.equal((await readDesign()).history.undoDepth, originalDesign.history.undoDepth + 1);
    const rightSidebar = mode('Toggle right sidebar');
    if ((await rightSidebar.getAttribute('aria-pressed')) === 'true') await rightSidebar.click();
    await schematic.press('Space');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.draft-status')].every(
        (status) => status.textContent !== 'Saving draft' || status.getClientRects().length === 0,
      ),
    );
    await page.mouse.move(8, 8);
    const terminalSchematicShot = 'test-results/layout-parasitics-imported-terminal-schematic.png';
    await page.screenshot({ path: terminalSchematicShot, animations: 'disabled' });

    await mode('Source').click();
    const updatedFiles = await readNativeFiles(page);
    assert.deepEqual(
      updatedFiles.files.map(({ name }) => name).sort(),
      [...originalFiles.files.map(({ name }) => name), 'copper-rl.kicad_sch'].sort(),
    );
    const originalSheet = originalFiles.files.find(({ name }) => name.endsWith('.kicad_sch'));
    const updatedSheet = updatedFiles.files.find(({ name }) => name === originalSheet.name);
    for (const file of originalFiles.files) {
      if (file !== originalSheet)
        assert.deepEqual(
          updatedFiles.files.find(({ name }) => name === file.name),
          file,
        );
    }
    expectImportedParasiticsSheet(
      parseCircuit(originalSheet.source),
      parseCircuit(updatedSheet.source),
      parseCircuit(updatedFiles.files.find(({ name }) => name === 'copper-rl.kicad_sch').source),
      [
        {
          from: /^J2\.1$/,
          to: /^R1\.1$/,
          resistanceOhm: acMeasurement.shortestResistanceOhm,
          inductanceNh: acMeasurement.routeSelfInductanceNh,
        },
      ],
      title,
    );
    await projectHistory(page, 'Undo');
    assert.deepEqual(await readNativeFiles(page), originalFiles);
    assert.equal((await readDesign()).history.undoDepth, originalDesign.history.undoDepth);
    await mode('Layout').click();
    if ((await rightSidebar.getAttribute('aria-pressed')) === 'false') await rightSidebar.click();
    if (!(await parasitics.isVisible())) await parasiticsButton.click();

    await page.evaluate(() =>
      window.thermalWorkbenchHost().execute('workbench.plugins.change', {
        action: 'disable',
        id: 'layout-parasitics@openpe',
      }),
    );
    await parasiticsButton.waitFor({ state: 'hidden' });
    await parasitics.waitFor({ state: 'hidden' });
    await nativeSidebar.waitFor();
    assert.equal(runRequests, 0);
    assert.equal((await readDesign()).source, originalDesign.source);
    assert.deepEqual(errors, []);
    console.log(
      'Layout Parasitics dock passed: Net and Terminal picking, native 10 MHz series R/L import and one-step undo, editing guards, retained selection, camera, Escape, focus, dock switching and plugin teardown.',
    );
    console.log(`Terminal import screenshots: ${terminalAcShot}, ${terminalSchematicShot}.`);
    return;
  }
  await page.getByRole('button', { name: 'Layout Thermal', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Layout Thermal', exact: true });
  const heatInput = page.getByRole('combobox', { name: 'Thermal heat input', exact: true });
  await heatInput.press('ArrowDown');
  const heatInputMenu = page.getByRole('listbox', { name: 'Thermal heat input', exact: true });
  await heatInputMenu.waitFor();
  const popupWidth = (await heatInputMenu.boundingBox()).width;
  const triggerWidth = (await heatInput.boundingBox()).width;
  assert.ok(Math.abs(popupWidth - triggerWidth) <= 1);
  await heatInput.press('Home');
  await heatInput.press('Enter');
  await panel.waitFor();
  const expectThermalWidth = async (expected, drawingWidth) => {
    await page.waitForFunction((expected) => {
      const panel = document.querySelector('[aria-label="Layout Thermal"][data-docked]');
      const sidebar = panel?.closest('.layout-sidebar');
      return (
        sidebar &&
        Math.abs(sidebar.getBoundingClientRect().width - expected) <= 1 &&
        Math.abs(panel.getBoundingClientRect().width - expected) <= 2
      );
    }, expected);
    assert.ok(
      Math.abs((await drawing.boundingBox()).width - drawingWidth) <= 1,
      'Opening Thermal in the shared sidebar preserves the drawing width.',
    );
  };
  await expectThermalWidth(nativeWidth, nativeDrawingWidth);
  const openWithNativeWidth = async () => {
    const width = (await nativeSidebar.boundingBox()).width;
    const drawingWidth = (await drawing.boundingBox()).width;
    await page.getByRole('button', { name: 'Layout Thermal', exact: true }).click();
    await panel.waitFor();
    await expectThermalWidth(width, drawingWidth);
  };
  const closeThermal = async () => {
    await page.getByRole('button', { name: 'Close Layout Thermal', exact: true }).click();
    await nativeSidebar.waitFor();
  };
  await closeThermal();
  for (let i = 0; i < 4; i++) await sidebarResize.press('ArrowLeft');
  assert.ok(Math.abs((await nativeSidebar.boundingBox()).width - (nativeWidth + 64)) <= 1);
  await openWithNativeWidth();
  await closeThermal();
  for (let i = 0; i < 20; i++) await sidebarResize.press('ArrowRight');
  assert.ok(Math.abs((await nativeSidebar.boundingBox()).width - 280) <= 1);
  await openWithNativeWidth();
  await closeThermal();
  for (let i = 0; i < 20; i++) await sidebarResize.press('ArrowLeft');
  await openWithNativeWidth();
  await closeThermal();
  await page.setViewportSize({ width: 1120, height: 920 });
  await openWithNativeWidth();
  assert.ok(
    (await drawing.boundingBox()).width >= 159,
    'Narrow windows retain the native minimum drawing area.',
  );
  await closeThermal();
  await page.setViewportSize({ width: 1480, height: 920 });
  await sidebarResize.dblclick();
  await openWithNativeWidth();
  const shown = await page.evaluate(() => window.thermalWorkbenchHost().execute('thermal.show'));
  assert.deepEqual(shown, { visible: true }, 'thermal.show awaits the visible lazy component.');
  await waitForAsync(
    page,
    async () => (await window.thermalWorkbenchHost().query('thermal.status')).solver?.available,
  );
  assert.equal(
    await panel.getByRole('textbox', { name: 'U1 (W)', exact: true }).count(),
    1,
    'Loaded footprints use their linked schematic reference.',
  );
  const context = await page.evaluate(() => window.thermalWorkbenchHost().query('workbench.state'));
  assert.equal(context.thermal.boardId, project.pcb.id);
  assert.equal(context.thermal.visible, true);
  validateAgentWorkspaceContext(
    context,
    project.schematic.id,
    circuitFingerprint(project.schematic),
  );
  assert.equal(runRequests, 0, 'Opening Thermal never starts a solve.');
  const baseline = await page.evaluate(async () => ({
    source: await window.thermalWorkbenchHost().query('project.source'),
    history: await window.thermalWorkbenchHost().query('history.get'),
    dirty: (await window.thermalWorkbenchHost().query('workbench.state')).ui.dirty,
  }));
  const componentList = panel.getByRole('region', { name: 'Components', exact: true });
  const originalViewport = page.viewportSize();
  await page.setViewportSize({ ...originalViewport, height: 1200 });
  const disclosures = componentList.locator('summary');
  for (const disclosure of await disclosures.all()) await disclosure.click();
  const footer = panel.locator('footer');
  const collapsedPanelBounds = await panel.boundingBox();
  const collapsedFooterBounds = await footer.boundingBox();
  assert.ok(
    Math.abs(
      collapsedPanelBounds.y +
        collapsedPanelBounds.height -
        collapsedFooterBounds.y -
        collapsedFooterBounds.height,
    ) <= 1,
    'Run stays at the panel bottom even when all component categories are collapsed.',
  );
  await panel
    .locator(':scope > div')
    .first()
    .evaluate((body) => {
      body.scrollTop = body.scrollHeight;
    });
  assert.deepEqual(
    await footer.boundingBox(),
    collapsedFooterBounds,
    'Scrolling settings does not move the Run footer.',
  );
  await page.screenshot({ path: 'test-results/thermal-run-bottom.png' });
  for (const disclosure of await disclosures.all()) await disclosure.click();
  await page.setViewportSize(originalViewport);
  const capacitorGroup = componentList.getByRole('group', { name: 'Capacitors (C)', exact: true });
  assert.deepEqual(
    await capacitorGroup.locator('.analysis-component-locate').allTextContents(),
    ['C1', 'C2'],
    'Thermal component labels show references only.',
  );
  for (let i = 0; i < Math.ceil((nativeWidth - 280) / 16); i++)
    await sidebarResize.press('ArrowRight');
  assert.ok(Math.abs((await nativeSidebar.boundingBox()).width - 280) <= 1);
  const parameterUnits = [
    ['Ambient', '°C'],
    ['Front convection', 'W/m²·K'],
    ['Back convection', 'W/m²·K'],
    ['Edge convection', 'W/m²·K'],
    ['Dielectric conductivity', 'W/m·K'],
    ['Copper conductivity', 'W/m·K'],
    ['Via plating', 'mm'],
    ['Mesh size', 'mm'],
    ...project.pcb.layers.map((layer) => [`${layer} thickness`, 'mm']),
  ];
  for (const [name, unit] of parameterUnits) {
    const input = panel.getByRole('textbox', { name: `${name} (${unit})`, exact: true });
    const control = input.locator('..');
    assert.equal(
      await control.getByRole('combobox').innerText(),
      unit,
      `${name} uses a unit suffix inside its field.`,
    );
    assert.equal(
      await control.locator('..').locator(':scope > span').first().textContent(),
      name,
      'Visible parameter labels omit units.',
    );
    assert.equal(
      await control.evaluate((element) => {
        const input = element.querySelector('input').getBoundingClientRect();
        const suffix = element.querySelector('.select-trigger').getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        return (
          input.width >= 32 &&
          input.right <= suffix.left + 1 &&
          suffix.right <= bounds.right &&
          element.scrollWidth <= element.clientWidth + 1
        );
      }),
      true,
      `${name} retains room for the value and complete unit at 280 px.`,
    );
  }
  await panel.getByRole('textbox', { name: 'Ambient (°C)', exact: true }).scrollIntoViewIfNeeded();
  await panel.screenshot({ path: 'test-results/thermal-unit-inputs.png' });
  const compactRows = await capacitorGroup.locator('.simulation-field').evaluateAll((elements) =>
    elements.map((element) => {
      const bounds = element.getBoundingClientRect();
      return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        overflow: element.scrollWidth > element.clientWidth + 1,
      };
    }),
  );
  assert.ok(
    Math.abs(compactRows[0].y - compactRows[1].y) < 1 &&
      compactRows[1].x > compactRows[0].x + compactRows[0].width,
    'Thermal keeps two columns at its minimum dock width.',
  );
  assert.equal(
    compactRows.some((row) => row.overflow),
    false,
    'References, power inputs and W units fit each compact cell.',
  );
  assert.equal(
    await componentList.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    true,
  );
  await page.screenshot({ path: 'test-results/thermal-components-compact.png' });
  await componentList.scrollIntoViewIfNeeded();
  await componentList.screenshot({ path: 'test-results/thermal-components-refined.png' });
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? null);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await componentList.screenshot({ path: 'test-results/thermal-components-refined-dark.png' });
  await page.evaluate((theme) => {
    if (theme === null) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, originalTheme);
  await sidebarResize.press('Home');
  const categories = await componentList.locator('.analysis-category-name').allTextContents();
  assert.ok(categories.includes('Integrated circuits'));
  const unitGroup = componentList.getByRole('group', {
    name: 'Integrated circuits (U)',
    exact: true,
  });
  const powerInput = panel.getByRole('textbox', { name: 'U1 (W)', exact: true });
  await powerInput.fill('0.25');
  await powerInput.blur();
  assert.equal(
    await powerInput.getAttribute('title'),
    '0.25',
    'Compact heat inputs expose their full unchanged value on hover.',
  );
  await unitGroup.locator('summary').click();
  assert.equal(await unitGroup.locator('input').first().isDisabled(), true);
  await page.getByRole('button', { name: 'Close Layout Thermal', exact: true }).click();
  await page.getByRole('button', { name: 'Layout Thermal', exact: true }).click();
  assert.equal(
    await unitGroup.getAttribute('open'),
    null,
    'Thermal retains folded categories after reopening.',
  );
  await unitGroup.locator('summary').press('Enter');
  assert.equal(await powerInput.inputValue(), '0.25', 'Collapsing retains heat settings.');
  const targetFootprint = project.pcb.footprints.find(
    (footprint) =>
      footprint.reference === 'U1' ||
      project.schematic.parts.find((part) => part.id === footprint.symbolId)?.ref === 'U1',
  );
  assert.ok(targetFootprint);
  await componentList.getByRole('button', { name: 'Locate U1', exact: true }).click();
  await page
    .getByTestId('layout-canvas')
    .locator(
      `.layout-footprint.selected[data-selection-id="${targetFootprint.id}"] [data-selection-only]`,
    )
    .first()
    .waitFor();
  assert.equal(await panel.isVisible(), true);
  assert.equal(await powerInput.inputValue(), '0.25', 'Locating keeps the heat setting.');
  await componentList.getByRole('button', { name: 'Locate R1', exact: true }).click();
  await componentList.getByRole('button', { name: 'Locate U1', exact: true }).press('Enter');
  await page
    .getByTestId('layout-canvas')
    .locator(
      `.layout-footprint.selected[data-selection-id="${targetFootprint.id}"] [data-selection-only]`,
    )
    .first()
    .waitFor();
  assert.equal(runRequests, 0, 'Locating never starts a solve.');
  assert.deepEqual(
    await page.evaluate(async () => ({
      source: await window.thermalWorkbenchHost().query('project.source'),
      history: await window.thermalWorkbenchHost().query('history.get'),
      dirty: (await window.thermalWorkbenchHost().query('workbench.state')).ui.dirty,
    })),
    baseline,
    'Thermal grouping and locating do not change native design or history.',
  );
  await page.screenshot({ path: 'test-results/thermal-components-locate.png' });
  await panel.getByRole('textbox', { name: 'U1 (W)', exact: true }).fill('1');
  await panel.getByRole('textbox', { name: 'U1 (W)', exact: true }).blur();
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  const layout = page.getByTestId('layout-canvas');
  const field = layout.locator('[data-thermal-field]');
  const layoutTemperature = page.getByRole('region', {
    name: 'Layout board temperature',
    exact: true,
  });
  await field.waitFor();
  await layoutTemperature.waitFor();
  assert.equal(await layoutTemperature.evaluate((card) => !!card.closest('.canvas-wrap')), true);
  assert.equal(await panel.getByText('Minimum', { exact: false }).count(), 0);
  assert.match(
    await layoutTemperature.innerText(),
    /Minimum[\s\S]*Maximum[\s\S]*Mean[\s\S]*Power into board/,
  );
  assert.equal(await layoutTemperature.locator('summary').count(), 0);
  assert.equal(await layoutTemperature.getByText('Hottest components', { exact: true }).count(), 0);
  const heatList = layoutTemperature.getByRole('list', { name: 'Hottest components' });
  await heatList.waitFor({ state: 'attached' });
  assert.equal(
    await heatList.getByRole('listitem').count(),
    0,
    'Unresolved fixture pad areas cannot enter a temperature ranking.',
  );
  assert.match(await layoutTemperature.innerText(), /Pad temperatures unavailable/);
  const componentHighlight = layout.locator('[data-thermal-component-highlight]');
  await componentHighlight.waitFor();
  assert.equal(
    await componentHighlight.getAttribute('data-thermal-component-highlight'),
    targetFootprint.id,
  );
  assert.equal(await componentHighlight.getAttribute('aria-label'), 'Selected component U1');
  const selectedReadout = layoutTemperature.locator('[data-thermal-component-readout]');
  await selectedReadout.waitFor();
  assert.equal(
    await selectedReadout.getAttribute('data-thermal-component-readout'),
    targetFootprint.id,
  );
  assert.match(await selectedReadout.innerText(), /U1[\s\S]*Unavailable/);
  assert.equal(await componentHighlight.locator('text').count(), 0);
  const resistor = project.pcb.footprints.find(
    (footprint) =>
      footprint.reference === 'R1' ||
      project.schematic.parts.find((part) => part.id === footprint.symbolId)?.ref === 'R1',
  );
  await componentList.getByRole('button', { name: 'Locate R1', exact: true }).press('Enter');
  await page.waitForFunction(
    (id) =>
      document
        .querySelector('[data-thermal-component-highlight]')
        ?.getAttribute('data-thermal-component-highlight') === id,
    resistor.id,
  );
  assert.match(await selectedReadout.innerText(), /R1[\s\S]*[\d.]+ °C/);
  const componentClick = await layout
    .locator(`[data-footprint-body="${resistor.id}"]`)
    .evaluate((body) => {
      const point = body.ownerSVGElement.createSVGPoint();
      point.x = Number(body.getAttribute('x')) + Number(body.getAttribute('width')) / 2;
      point.y = Number(body.getAttribute('y')) + Number(body.getAttribute('height')) / 2;
      const screen = point.matrixTransform(body.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
  await layout.focus();
  await layout.press('Escape');
  await componentHighlight.waitFor({ state: 'detached' });
  await selectedReadout.waitFor({ state: 'detached' });
  await page.mouse.click(componentClick.x, componentClick.y);
  await componentHighlight.waitFor();
  assert.equal(
    await componentHighlight.getAttribute('data-thermal-component-highlight'),
    resistor.id,
  );
  await selectedReadout.waitFor();
  assert.match(await selectedReadout.innerText(), /R1[\s\S]*[\d.]+ °C/);
  assert.equal(
    await selectedReadout.evaluate(
      (readout) => !!readout.closest('[aria-label="Layout board temperature"]'),
    ),
    true,
  );
  const inspectionCamera = await layout.getAttribute('viewBox');
  await page.mouse.move(componentClick.x, componentClick.y);
  await page.mouse.down();
  await page.mouse.move(componentClick.x + 24, componentClick.y + 12);
  await page.mouse.up();
  assert.equal(await layout.getAttribute('viewBox'), inspectionCamera);
  await page.screenshot({ path: 'test-results/thermal-component-inspection.png' });
  const cardBox = await layoutTemperature.boundingBox();
  const drawingBox = await layout.boundingBox();
  assert.ok(
    cardBox.x >= drawingBox.x && cardBox.x + cardBox.width <= drawingBox.x + drawingBox.width,
  );
  assert.ok(
    cardBox.y >= drawingBox.y && cardBox.y + cardBox.height <= drawingBox.y + drawingBox.height,
  );
  assert.equal(runRequests, 1);
  assert.equal(await field.getAttribute('data-thermal-surface'), 'front');
  const raster = field.locator('[data-thermal-raster]');
  const frontOrigin = savedThermal.result.points[0];
  const frontCorner = savedThermal.result.points[2];
  assert.deepEqual(
    await raster.evaluate((image) =>
      ['x', 'y', 'width', 'height'].map((key) => Number(image.getAttribute(key))),
    ),
    [frontOrigin.x, frontOrigin.y, frontCorner.x - frontOrigin.x, frontCorner.y - frontOrigin.y],
    'The solved field occupies its real PCB bounds inside the existing Layout canvas.',
  );
  assert.equal(
    await page
      .getByRole('button', { name: 'Show temperature in Layout', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await layout.focus();
  await layout.press('Home');
  const viewWithField = await layout.getAttribute('viewBox');
  const frontPaint = await raster.getAttribute('href');
  const outlines = layout.locator('[data-thermal-component-outlines]');
  const outlineToggle = layoutTemperature.getByRole('button', {
    name: 'Show component outlines',
    exact: true,
  });
  await outlines.waitFor();
  assert.equal(await outlineToggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await outlines.getAttribute('data-thermal-outline-surface'), 'front');
  const frontFootprint = outlines.locator('[data-thermal-outline-footprint]').first();
  await frontFootprint.waitFor();
  const drawnId = await frontFootprint.getAttribute('data-thermal-outline-footprint');
  const nativeFootprint = project.pcb.footprints.find((item) => item.id === drawnId);
  assert.equal(
    await frontFootprint.getAttribute('transform'),
    `translate(${nativeFootprint.x} ${nativeFootprint.y}) rotate(${-nativeFootprint.rotation})`,
  );
  await outlineToggle.click();
  await outlines.waitFor({ state: 'detached' });
  await componentHighlight.waitFor();
  assert.equal(
    await raster.getAttribute('href'),
    frontPaint,
    'Outline visibility never rebuilds the temperature raster.',
  );
  assert.equal(await layout.getAttribute('viewBox'), viewWithField);
  assert.equal(runRequests, 1);
  await outlineToggle.focus();
  assert.equal(
    await outlineToggle.evaluate((button) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    }),
    true,
  );
  assert.equal(await outlineToggle.getAttribute('aria-pressed'), 'false');
  await outlineToggle.press('Space');
  await outlines.waitFor();
  await page.screenshot({ path: 'test-results/thermal-component-outlines-front.png' });
  assert.match(frontPaint, /^data:image\/png;base64,/);
  assert.equal(
    await layout.locator('[data-thermal-hottest]').getAttribute('data-thermal-hottest'),
    '2',
  );
  const surface = page.getByRole('combobox', { name: 'Thermal surface', exact: true });
  await surface.scrollIntoViewIfNeeded();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await surface.press('ArrowDown');
  await surface.press('End');
  await surface.press('Enter');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-thermal-field]')?.getAttribute('data-thermal-surface') ===
      'back',
  );
  assert.notEqual(
    await raster.getAttribute('href'),
    frontPaint,
    'Changing surface draws the corresponding solver temperatures.',
  );
  assert.equal(await outlines.getAttribute('data-thermal-outline-surface'), 'back');
  assert.equal(
    await outlines.locator('[data-thermal-outline-footprint]').count(),
    project.pcb.footprints.filter(
      (footprint) =>
        footprint.side === 'back' &&
        footprint.graphics.some(
          (graphic) =>
            ['B.Fab', 'B.SilkS'].includes(graphic.layer) &&
            !['text', 'dimension'].includes(graphic.kind),
        ),
    ).length,
  );
  assert.equal(
    await layout.locator('[data-thermal-hottest]').getAttribute('data-thermal-hottest'),
    '6',
  );
  assert.deepEqual(
    (await page.evaluate(() => window.thermalWorkbenchHost().query('thermal.status'))).presentation,
    { surface: 'back', shown: true, outlinesShown: true, probing: false },
  );
  const exportTemperature = panel.getByRole('button', {
    name: 'Export temperature map PNG',
    exact: true,
  });
  assert.equal(
    await exportTemperature.evaluate((button) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    }),
    true,
  );
  await exportTemperature.click();
  await page.waitForFunction(() => window.thermalExports.length === 1);
  assert.equal(
    await page.evaluate(async () => {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = window.thermalExports[0].dataUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, 32, 32);
      const pixels = context.getImageData(0, 0, 32, 32).data;
      for (let index = 0; index < pixels.length; index += 4) {
        const channels = [...pixels.slice(index, index + 3)];
        if (pixels[index + 3] > 0 && Math.max(...channels) - Math.min(...channels) > 35)
          return true;
      }
      return false;
    }),
    true,
    'Exporting from the docked panel includes the coloured temperature field.',
  );
  assert.equal(
    await layout.getAttribute('viewBox'),
    viewWithField,
    'Changing surface preserves the Layout camera.',
  );
  const showTemperature = page.getByRole('button', {
    name: 'Show temperature in Layout',
    exact: true,
  });
  await showTemperature.focus();
  assert.equal(
    await showTemperature.evaluate((button) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    }),
    true,
  );
  assert.equal(await showTemperature.getAttribute('aria-pressed'), 'true');
  await showTemperature.press('Space');
  await field.waitFor({ state: 'detached' });
  assert.equal(
    await layoutTemperature.isVisible(),
    true,
    'The result card remains usable with the field hidden.',
  );
  assert.equal(await showTemperature.getAttribute('aria-pressed'), 'false');
  assert.equal(await layout.getAttribute('viewBox'), viewWithField);
  assert.equal(
    (await page.evaluate(() => window.thermalWorkbenchHost().query('thermal.status'))).status,
    'completed',
  );
  await page.evaluate(() =>
    window
      .thermalWorkbenchHost()
      .execute('thermal.presentation', { shown: true }, { actor: 'agent' }),
  );
  await field.waitFor();
  const probe = page.getByRole('button', { name: 'Probe Layout temperature', exact: true });
  assert.equal(await probe.getAttribute('aria-pressed'), 'false');
  await probe.click();
  assert.equal(await probe.getAttribute('aria-pressed'), 'true');
  const target = savedThermal.result.points[6];
  const projectedTarget = await layout.evaluate((svg, point) => {
    const local = svg.createSVGPoint();
    // Stay a little inside the mesh so the polygon receives the pointer.
    local.x = point.x - 0.25;
    local.y = point.y - 0.25;
    const screen = local.matrixTransform(svg.getScreenCTM());
    return { x: screen.x, y: screen.y };
  }, target);
  await page.mouse.click(projectedTarget.x, projectedTarget.y);
  await waitForAsync(
    page,
    async () => (await window.thermalWorkbenchHost().query('thermal.status')).probe?.node === 6,
  );
  const probed = await page.evaluate(() => window.thermalWorkbenchHost().query('thermal.status'));
  assert.deepEqual(
    probed.probe,
    { ...target, node: 6 },
    'Canvas probing reports the exact real node on the chosen surface.',
  );
  assert.equal(
    await layout.locator('[data-thermal-probe]').getAttribute('data-thermal-probe'),
    '6',
  );
  assert.ok(
    (await layoutTemperature.locator('[data-thermal-probe-readout]').innerText()).includes(
      target.temperatureC.toFixed(2),
    ),
    'The upper-left result card shows the probed temperature.',
  );
  assert.equal(await layout.locator('[data-thermal-probe] text').count(), 0);
  assert.doesNotMatch(
    await layoutTemperature.locator('[data-thermal-probe-readout]').innerText(),
    /Node|mm/,
  );
  const probeSize = await layout.locator('[data-thermal-probe] > circle').boundingBox();
  assert.equal(
    await layout.getAttribute('viewBox'),
    viewWithField,
    'Probing preserves the Layout camera.',
  );
  const canvasBox = await layout.boundingBox();
  await layout.hover({ position: { x: canvasBox.width * 0.75, y: canvasBox.height * 0.75 } });
  await page.mouse.wheel(0, -140);
  await page.waitForFunction(
    (before) =>
      document.querySelector('[data-testid="layout-canvas"]').getAttribute('viewBox') !== before,
    viewWithField,
  );
  const navigatedView = await layout.getAttribute('viewBox');
  const zoomedProbeSize = await layout.locator('[data-thermal-probe] > circle').boundingBox();
  assert.ok(
    Math.abs(probeSize.width - zoomedProbeSize.width) < 0.1,
    'Probe markers retain their screen size while zooming.',
  );
  await page.getByRole('button', { name: 'Schematic', exact: true }).click();
  await page.getByTestId('schematic-canvas').waitFor();
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await field.waitFor();
  const returnedCamera = await layout.getAttribute('viewBox');
  const returnedView = returnedCamera.split(' ').map(Number);
  const expectedView = navigatedView.split(' ').map(Number);
  assert.ok(
    returnedView.every((value, index) => Math.abs(value - expectedView[index]) < 1e-9),
    'Returning to Layout retains its navigated camera and field within numeric precision.',
  );
  assert.equal(runRequests, 1, 'Surface, visibility, probe and navigation do not solve again.');
  await page.screenshot({ path: 'test-results/thermal-workbench-layout-ui.png' });
  await page.evaluate(() =>
    window.thermalWorkbenchHost().execute('source.update', { draft: 'Pending Source fixture' }),
  );
  assert.equal(
    await componentList.getByRole('button', { name: 'Locate U1', exact: true }).isDisabled(),
    true,
    'Pending Source blocks Thermal locating.',
  );
  await field.waitFor({ state: 'detached' });
  await layoutTemperature.waitFor({ state: 'detached' });
  assert.equal(
    (await page.evaluate(() => window.thermalWorkbenchHost().query('thermal.status'))).result,
    null,
    'Pending Source invalidates displayed temperature evidence.',
  );
  await page.evaluate(() => window.thermalWorkbenchHost().execute('source.discard'));
  await field.waitFor();
  assert.equal(
    runRequests,
    1,
    'Returning to the validated source restores its matching saved result without solving.',
  );
  assert.equal(await layout.getAttribute('viewBox'), returnedCamera);
  const unchanged = await page.evaluate(async () => ({
    source: await window.thermalWorkbenchHost().query('project.source'),
    history: await window.thermalWorkbenchHost().query('history.get'),
    dirty: (await window.thermalWorkbenchHost().query('workbench.state')).ui.dirty,
  }));
  assert.deepEqual(
    unchanged,
    baseline,
    'Thermal configuration, result, camera, probe and discarded draft do not mutate the design or undo.',
  );
  await page.screenshot({ path: 'test-results/thermal-workbench-ui.png' });
  await page.getByRole('button', { name: 'Schematic', exact: true }).click();
  await page.getByTestId('schematic-canvas').waitFor();
  await page.evaluate(() =>
    window
      .thermalWorkbenchHost()
      .execute('workbench.plugins.change', { action: 'disable', id: 'pcb-thermal@openpe' }),
  );
  await panel.waitFor({ state: 'detached' });
  await page.waitForFunction(
    () =>
      !window
        .thermalWorkbenchHost()
        .catalog()
        .some((entry) => entry.id === 'thermal.status'),
  );
  const disabled = await page.evaluate(() =>
    window.thermalWorkbenchHost().query('workbench.state'),
  );
  assert.deepEqual(disabled.thermal, { status: 'disabled' });
  validateAgentWorkspaceContext(
    disabled,
    project.schematic.id,
    circuitFingerprint(project.schematic),
  );
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await layout.waitFor();
  await field.waitFor({ state: 'detached' });
  await layoutTemperature.waitFor({ state: 'detached' });
  const afterTeardownView = (await layout.getAttribute('viewBox')).split(' ').map(Number);
  const beforeTeardownView = navigatedView.split(' ').map(Number);
  assert.deepEqual(afterTeardownView.slice(0, 2), beforeTeardownView.slice(0, 2));
  assert.ok(
    Math.abs(afterTeardownView[3] - beforeTeardownView[3]) < 1e-9,
    'Disabling while Layout is hidden clears its field and retains camera scale as the sidebar closes.',
  );
  assert.equal(
    await page.evaluate(() => window.thermalWorkbenchHost().query('project.source')),
    baseline.source,
  );
  assert.deepEqual(
    await page.evaluate(() => window.thermalWorkbenchHost().query('history.get')),
    baseline.history,
  );
  assert.equal(catalog.plugins.find((row) => row.id === 'spice-simulation@openpe').enabled, true);
  assert.deepEqual(
    await page.evaluate(() => window.thermalWorkbenchHost().execute('simulation.show')),
    { visible: true },
  );
  await page.getByRole('region', { name: 'Simulation settings' }).waitFor();
  assert.equal(
    (await page.evaluate(() => window.thermalWorkbenchHost().query('workbench.state'))).thermal
      .status,
    'disabled',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Thermal Workbench: lazy Layout action, native mesh field/surfaces, real-node canvas probe, visibility, retained camera, Source invalidation, unchanged design and independent plugin teardown passed.',
  );
  console.log(
    'Screenshots: test-results/thermal-workbench-layout-ui.png, test-results/thermal-workbench-ui.png (mocked renderer data; no thermal solver was executed).',
  );
}
try {
  await runChecks();
} finally {
  await browser.close();
}
