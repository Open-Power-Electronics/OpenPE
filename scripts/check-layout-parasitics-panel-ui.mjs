// Isolated extraction lifecycle checks with delayed capability fixtures.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { assertFooterActions, assertIconAction } from './footer-test-helpers.mjs';

const bundle = await build({
  stdin: {
    contents: `import React,{useRef,useState}from'react';import{createRoot}from'react-dom/client';
import LayoutParasiticsPanel from './plugins/layout-parasitics/renderer/LayoutParasiticsPanel';
const board={id:'board',nets:[{id:'net',name:'SIGNAL'},{id:'other',name:'OTHER'}],vias:[],
  footprints:[{id:'left',reference:'J1',x:3,y:20,rotation:90,pads:[{id:'start',netId:'net',number:'1',x:-2.25,y:0}]},
    {id:'right',reference:'U1',x:22,y:22.25,rotation:0,pads:[{id:'end',netId:'net',number:'2',x:0,y:0}]},
    {id:'top',reference:'C3',x:12.5,y:13,rotation:0,pads:[{id:'third',netId:'other',number:'1',x:0,y:0}]},
    {id:'isolated',reference:'R5',x:24,y:12,rotation:0,pads:[{id:'separate',netId:'net',number:'1',x:0,y:0}]}]};
window.requests=[];window.imports=[];window.imported=[];window.copies=[];
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.copies.push(text)}});
const host={
query:(id,args,options)=>new Promise((resolve,reject)=>window.requests.push({id,args,options,resolve,reject})),
execute:(id,args,options)=>new Promise((resolve,reject)=>window.imports.push({id,args,options,resolve,reject}))};
function Fixture(){const [state,setState]=useState({board,schematic:{id:'schematic',parts:[],wires:[]},revision:1,
  mode:'net',terminalIds:[],selectedNetId:undefined,visible:true});const composing=useRef(false);
window.updatePanel=patch=>setState(current=>({...current,...patch}));
return state.visible&&<LayoutParasiticsPanel {...state} pages={[{ circuit: state.schematic, name: 'Root' }]} parentSchematicId={state.schematic.id} host={host} composing={composing}
  onSelectNet={({netId})=>window.updatePanel({selectedNetId:netId})}
  onModeChange={mode=>window.updatePanel({mode})}
  onClearSelection={()=>window.updatePanel(state.mode==='net'?{selectedNetId:undefined}:{terminalIds:[]})}
  getImportBlock={()=>window.importBlocked}
  onImported={(result)=>window.imported.push(result)}
  onClose={()=>window.updatePanel({visible:false})}/>;}
createRoot(document.getElementById('root')).render(<Fixture/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 420, height: 720 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<div id="root"></div>');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({
    content:
      'html,body,#root{height:100%;margin:0}#root{display:flex;padding:12px;box-sizing:border-box}',
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const panel = page.getByRole('region', { name: 'Layout Parasitics', exact: true });
  await panel.waitFor();
  const copper = panel.getByRole('textbox', { name: 'Copper thickness', exact: true });
  const frequency = panel.getByRole('textbox', { name: 'Frequency', exact: true });
  const frequencyUnit = panel.getByRole('combobox', { name: 'Frequency unit', exact: true });
  const close = panel.getByRole('button', { name: 'Close Layout Parasitics', exact: true });
  const netField = panel.getByRole('combobox', { name: 'PCB net' });
  const copy = panel.getByRole('button', { name: 'Copy SPICE subcircuits' });
  const clearSelection = panel.getByRole('button', { name: 'Clear selection' });
  const importButton = panel.getByRole('button', { name: 'Import as Child Sheet' });
  const expectEvenFooterGaps = async () => {
    const [clear, clipboard, schematic] = await Promise.all(
      [clearSelection, copy, importButton].map((button) => button.boundingBox()),
    );
    assert.ok(clear && clipboard && schematic);
    const beforeCopy = clipboard.x - clear.x - clear.width;
    const afterCopy = schematic.x - clipboard.x - clipboard.width;
    assert.ok(
      beforeCopy > 0 && Math.abs(beforeCopy - afterCopy) < 1,
      `Expected equal footer button gaps, received ${beforeCopy}px and ${afterCopy}px.`,
    );
  };
  const tabList = panel.getByRole('tablist', { name: 'Parasitics analysis' });
  const netTab = tabList.getByRole('tab', { name: 'Net', exact: true });
  const netPanel = panel.getByRole('tabpanel', { name: 'Net', exact: true });
  const terminalTab = tabList.getByRole('tab', { name: 'Terminal', exact: true });
  const terminalPanel = panel.getByRole('tabpanel', { name: 'Terminal' });
  const measurements = terminalPanel.getByRole('region', { name: 'Results' });
  const connections = panel.getByRole('region', { name: 'Connections', exact: true });
  const retry = panel.getByRole('button', { name: 'Retry analysis' });
  const calculating = panel.getByRole('status', { name: 'Calculating…' });
  const expectResultSections = async (pane) => {
    const sections = ['Selection', 'Parameters'];
    if (pane === terminalPanel) sections.push('Results');
    const headings = await pane.getByRole('heading').allTextContents();
    assert.deepEqual(
      headings.filter((heading) => sections.includes(heading)),
      sections,
    );
  };
  const clearFrames = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  const expectNarrowDock = async (selectors) => {
    // The isolated host has 12 px of padding on each side. Exercise the panel
    // at 224 px to cover docks constrained by available drawing space.
    await page.setViewportSize({ width: 248, height: 720 });
    await clearFrames();
    const bounds = await panel.evaluate(
      (dock, selectors) => ({
        width: dock.getBoundingClientRect().width,
        overflow: selectors.map((selector) => {
          const element = dock.querySelector(selector);
          return element ? [selector, element.scrollWidth - element.clientWidth] : [selector, null];
        }),
      }),
      selectors,
    );
    assert.equal(bounds.width, 224);
    for (const [selector, width] of bounds.overflow) {
      assert.ok(width !== null && width <= 1, `${selector} overflows at 224 px by ${width} px.`);
    }
    await page.setViewportSize({ width: 420, height: 720 });
    await clearFrames();
  };
  const requests = () => page.evaluate(() => window.requests.length);
  const expectRequest = async (index, args, revision, id = 'parasitics.extractNetwork') => {
    await page.waitForFunction((index) => window.requests.length === index + 1, index);
    const request = await page.evaluate((index) => {
      const { id, args, options } = window.requests[index];
      return { id, args, revision: options.expectedRevision };
    }, index);
    assert.deepEqual(request, { id, args, revision });
  };
  const cancelled = (index) =>
    page.evaluate((index) => window.requests[index].options.signal.aborted, index);
  const chooseNet = async (name) => {
    await netField.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const result = {
    netId: 'net',
    frequencyHz: 0,
    meshLayers: [{ layer: 'F.Cu', pitchMm: 0.4, zoneIds: ['zone'], trackIds: [] }],
    islands: [
      {
        id: 1,
        ports: ['n1', 'n5'],
        peec: {
          nodes: ['n1', 'n5'],
          inductanceNh: [[0.17 + (0.19 / 0.242) ** 2 * 0.83 + (0.052 / 0.242) ** 2 * 0.46 + 1.3]],
        },
      },
      { id: 2, ports: ['n6'], peec: { nodes: [], inductanceNh: [] } },
    ],
    nodes: [
      { id: 'n1', pad: { id: 'start', reference: 'J1', number: '1' }, island: 1 },
      { id: 'n2', island: 1 },
      { id: 'n3', island: 1 },
      { id: 'n5', pad: { id: 'end', reference: 'U1', number: '2' }, island: 1 },
      { id: 'n6', island: 2 },
      { id: 'n7', island: 2 },
      { id: 'n8', pad: { id: 'separate', reference: 'R5', number: '1' }, island: null },
    ],
    branches: [
      {
        id: 1,
        kind: 'track',
        layers: ['F.Cu', 'F.Cu'],
        from: 'n1',
        to: 'n2',
        resistanceOhm: 0.034,
        selfPartialInductanceNh: 0.12,
        inductanceNh: 0.17,
      },
      {
        id: 2,
        kind: 'zone',
        layers: ['F.Cu', 'F.Cu'],
        from: 'n2',
        to: 'n3',
        resistanceOhm: 0.052,
        selfPartialInductanceNh: 0.74,
        inductanceNh: 0.83,
      },
      {
        id: 3,
        kind: 'via',
        layers: ['F.Cu', 'B.Cu'],
        from: 'n3',
        to: 'n5',
        resistanceOhm: 0.11,
        selfPartialInductanceNh: 1.2,
        inductanceNh: 1.3,
      },
      {
        id: 4,
        kind: 'zone',
        layers: ['F.Cu', 'F.Cu'],
        from: 'n6',
        to: 'n7',
        resistanceOhm: 0.21,
        selfPartialInductanceNh: 0.66,
        inductanceNh: 0.66,
      },
      {
        id: 5,
        kind: 'track',
        layers: ['F.Cu', 'F.Cu'],
        from: 'n3',
        to: 'n2',
        resistanceOhm: 0.19,
        selfPartialInductanceNh: 0.44,
        inductanceNh: 0.46,
      },
    ],
    spice: '.subckt openpe_copper_1_1 n1 n5\n.ends openpe_copper_1_1\n',
  };
  const reply = (index, value = result) =>
    page.evaluate(({ index, value }) => window.requests[index].resolve(value), { index, value });

  await clearFrames();
  assert.equal(await netTab.getAttribute('aria-selected'), 'true');
  assert.equal(await frequency.inputValue(), '0');
  assert.equal(await frequencyUnit.textContent(), 'Hz');
  await panel.getByText('Frequency', { exact: true }).waitFor();
  assert.equal(await panel.getByText('Frequency (DC)', { exact: true }).count(), 0);
  const mesh = panel.getByRole('textbox', { name: 'Mesh pitch', exact: true });
  assert.equal(await mesh.inputValue(), '');
  assert.equal(await mesh.getAttribute('placeholder'), 'Auto');
  const plating = panel.getByRole('textbox', { name: 'Via plating thickness', exact: true });
  const [frequencyRow, copperRow, platingRow] = await Promise.all(
    [frequency, copper, plating].map((field) =>
      field.locator('xpath=ancestor::label[1]').boundingBox(),
    ),
  );
  assert.ok(
    frequencyRow &&
      copperRow &&
      platingRow &&
      frequencyRow.y + frequencyRow.height <= copperRow.y + 1 &&
      Math.abs(copperRow.y - platingRow.y) <= 1 &&
      copperRow.x + copperRow.width <= platingRow.x + 1,
    'Frequency precedes the side-by-side Copper thickness and Via plating fields.',
  );
  assert.match(await netField.textContent(), /Select a net/);
  assert.equal(await netPanel.getByRole('region', { name: 'Results' }).count(), 0);
  assert.equal(await requests(), 0);
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await clearSelection.isDisabled(), true);
  assert.equal(await importButton.isDisabled(), true);
  await netField.click();
  assert.deepEqual(await page.getByRole('option').allTextContents(), ['OTHER', 'SIGNAL']);
  await page.getByRole('option', { name: 'SIGNAL' }).click();
  const input = {
    boardId: 'board',
    netId: 'net',
    copperThicknessMm: 0.035,
    viaPlatingMm: 0.025,
    frequencyHz: 0,
  };
  await expectRequest(0, input, '1');
  assert.equal(await copy.isDisabled(), true);
  await calculating.waitFor();
  await expectResultSections(netPanel);

  await page.evaluate(() => window.updatePanel({ revision: 2 }));
  await expectRequest(1, input, '2');
  assert.equal(await cancelled(0), true);
  await reply(0);
  await clearFrames();
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await connections.count(), 0);
  await reply(1);
  const diagram = connections.getByRole('img', { name: 'Copper connections' });
  await diagram.getByText('J1.1', { exact: true }).waitFor();
  await diagram.getByText('U1.2', { exact: true }).waitFor();
  const displayedBranches = panel.getByText('Branches', { exact: true });
  assert.equal(await displayedBranches.count(), 0);
  assert.equal(await netPanel.getByRole('heading', { name: 'Results' }).count(), 0);
  assert.equal(await netPanel.locator('.layout-parasitics-readout').count(), 0);
  assert.equal(await diagram.locator('path,line,polyline').count(), 1);
  assert.equal(await diagram.locator('circle').count(), 0);
  await connections.getByText('One copper island has no pads.', { exact: true }).waitFor();
  await connections
    .getByRole('region', { name: 'Isolated pads' })
    .getByText('R5.1', { exact: true })
    .waitFor();
  assert.doesNotMatch(await connections.innerText(), /\bn\d+\b|\bports?\b/i);
  const branchValues = connections.getByRole('table', { name: 'Connection values' });
  const valueRows = branchValues.locator('tbody tr');
  assert.equal(await valueRows.count(), 1);
  assert.match(await valueRows.first().innerText(), /J1\.1[\s\S]*U1\.2/);
  await valueRows.first().getByText('Parallel', { exact: true }).waitFor();
  assert.equal(
    await connections.getByTitle('DC resistance and low-frequency inductance').count(),
    1,
  );
  assert.equal(
    await connections.locator('p:not(.layout-parasitics-padless)').count(),
    0,
    'No notes below the connection data.',
  );
  // Independently combine the corrected graph inductance of the two middle
  // parallel branches and the two series lead segments in the fixture.
  const parallelResistance = (0.052 * 0.19) / (0.052 + 0.19);
  const milliohms = (0.034 + parallelResistance + 0.11) * 1000;
  const nanoHenries = 0.17 + (0.19 / 0.242) ** 2 * 0.83 + (0.052 / 0.242) ** 2 * 0.46 + 1.3;
  const values = await valueRows.first().getByRole('cell').allTextContents();
  assert.deepEqual(
    values.map((text) => Number(text.replace(/,/g, ''))),
    [Number(milliohms.toPrecision(4)), Number(nanoHenries.toPrecision(4))],
  );
  await expectNarrowDock([
    '.layout-parasitics-body',
    '.layout-parasitics-settings',
    '.layout-parasitics-connections',
    '.layout-parasitics-branch-values',
    '.editor-analysis-footer',
  ]);
  await page.mouse.move(1, 1);
  await copper.focus();
  const valueRow = valueRows.first();
  const isFocused = () => valueRow.evaluate((row) => document.activeElement === row);
  for (let step = 0; step < 10 && !(await isFocused()); step++) await page.keyboard.press('Tab');
  assert.ok(await isFocused(), 'The branch value row must be keyboard accessible.');
  const stroke = diagram.locator('path');
  assert.equal(await stroke.getAttribute('data-active'), 'true');
  await page.keyboard.press('Tab');
  assert.equal(await isFocused(), false);
  assert.equal(await stroke.getAttribute('data-active'), 'false');
  await assertFooterActions(panel.locator('footer'), [
    'Clear selection',
    'Copy SPICE subcircuits',
    { label: 'Import as Child Sheet', iconOnly: true },
  ]);
  await expectEvenFooterGaps();
  await copy.click();
  await page.waitForFunction(() => window.copies.length === 1);
  assert.equal(await page.evaluate(() => window.copies[0]), result.spice);
  await panel.getByText('Copied', { exact: true }).waitFor();
  await expectEvenFooterGaps();
  const checkFullSchematic = async () => {
    await page.evaluate(() =>
      window.updatePanel({
        schematic: {
          id: 'schematic',
          parts: Array(1999).fill({ id: 'unrelated', ref: 'R1' }),
          wires: [],
        },
      }),
    );
    await panel.getByText('Too many nodes to calculate.', { exact: true }).waitFor();
    assert.equal(await importButton.isDisabled(), true);
    assert.equal(await copy.isEnabled(), true);
    await page.evaluate(() =>
      window.updatePanel({ schematic: { id: 'schematic', parts: [], wires: [] } }),
    );
  };
  await checkFullSchematic();

  await page.evaluate(() => {
    window.importBlocked = 'Finish the Properties edit.';
  });
  await importButton.click();
  await panel.getByRole('alert').filter({ hasText: 'Finish the Properties edit.' }).waitFor();
  assert.equal(await page.evaluate(() => window.imports.length), 0);
  await page.evaluate(() => {
    window.importBlocked = undefined;
  });
  await importButton.click();
  const importRequest = await page.evaluate(() => {
    const { id, args, options } = window.imports[0];
    return { id, args, revision: options.expectedRevision };
  });
  assert.deepEqual(importRequest, {
    id: 'parasitics.importSchematic',
    args: { ...input, parentSchematicId: 'schematic' },
    revision: '2',
  });
  assert.equal(await importButton.isDisabled(), true);
  await assertIconAction(importButton, 'Import as Child Sheet', { title: 'Importing…' });
  await importButton.dispatchEvent('click');
  assert.equal(await page.evaluate(() => window.imports.length), 1);
  await page.evaluate(() => window.imports[0].reject(new Error('Fixture import rejected.')));
  await panel.getByRole('alert').filter({ hasText: 'Fixture import rejected.' }).waitFor();
  await importButton.click();
  const importResponse = (revision) => ({
    schematicId: 'imported-child',
    revision,
    bounds: { x: 20, y: 30, width: 90, height: 20 },
  });
  const resolveImport = async (request, index) => {
    const response = importResponse(index + 3);
    await page.evaluate(({ request, response }) => window.imports[request].resolve(response), {
      request,
      response,
    });
    await page.waitForFunction((index) => Boolean(window.imported[index]), index);
    assert.deepEqual(await page.evaluate((index) => window.imported[index], index), response);
  };
  await resolveImport(1, 0);

  await copper.fill('0');
  await panel.getByRole('alert').filter({ hasText: 'Enter thicknesses' }).waitFor();
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await requests(), 2);
  await copper.fill('0.07');
  await expectRequest(2, { ...input, copperThicknessMm: 0.07 }, '2');
  await copper.dispatchEvent('compositionstart');
  await page.waitForFunction(() => window.requests[2].options.signal.aborted);
  assert.equal(await copy.isDisabled(), true);
  await netField.dispatchEvent('click');
  assert.equal(await page.getByRole('option').count(), 0);
  await copper.dispatchEvent('compositionend');
  await expectRequest(3, { ...input, copperThicknessMm: 0.07 }, '2');

  await chooseNet('OTHER');
  const updated = { ...input, netId: 'other', copperThicknessMm: 0.07 };
  await expectRequest(4, updated, '2');
  assert.equal(await cancelled(3), true);
  await page.evaluate(() => window.requests[4].reject(new Error('Fixture extraction limit.')));
  await panel.getByRole('alert').filter({ hasText: 'Fixture extraction limit.' }).waitFor();
  assert.equal(await copy.isDisabled(), true);

  await assertIconAction(retry, 'Retry analysis');
  await retry.click();
  await expectRequest(5, updated, '2');
  await calculating.waitFor();
  assert.deepEqual(await tabList.getByRole('tab').allTextContents(), ['Net', 'Tag', 'Terminal']);
  await netTab.press('ArrowRight');
  const tagTab = tabList.getByRole('tab', { name: 'Tag', exact: true });
  await panel.getByRole('tabpanel', { name: 'Tag' }).waitFor();
  assert.equal(await tagTab.getAttribute('aria-selected'), 'true');
  assert.equal(await requests(), 6);
  await tagTab.press('End');
  await terminalPanel.waitFor();
  await terminalPanel.getByText('Select a pad or via', { exact: true }).waitFor();
  await terminalPanel.getByText('Terminal 1', { exact: true }).waitFor();
  await terminalPanel.getByText('Terminal 2', { exact: true }).waitFor();
  assert.equal(await measurements.count(), 0);
  assert.equal(await importButton.isDisabled(), true);
  assert.equal(await terminalTab.getAttribute('aria-selected'), 'true');
  assert.equal(await cancelled(5), true, 'Changing tabs cancels the outgoing net extraction.');
  await reply(5);
  assert.equal(await connections.count(), 0);
  assert.equal(await requests(), 6);
  assert.equal(await copper.inputValue(), '0.07', 'The tabs share copper geometry.');
  await page.evaluate(() => window.updatePanel({ terminalIds: ['start'] }));
  await terminalPanel.getByText('J1.1', { exact: true }).waitFor();
  await terminalPanel.getByText('SIGNAL', { exact: true }).waitFor();
  assert.equal(await clearSelection.isEnabled(), true);
  assert.equal(await copy.isDisabled(), true);
  await terminalPanel.getByText('Select on same net', { exact: true }).waitFor();
  await clearFrames();
  assert.equal(await requests(), 6, 'A single terminal cannot start measurement.');
  await page.evaluate(() => window.updatePanel({ terminalIds: ['start', 'end'] }));
  await terminalPanel.getByText('U1.2', { exact: true }).waitFor();
  const terminalInput = {
    boardId: 'board',
    startId: 'start',
    endId: 'end',
    copperThicknessMm: 0.07,
    viaPlatingMm: 0.025,
    frequencyHz: 0,
  };
  await expectRequest(6, terminalInput, '2', 'parasitics.measure');
  await calculating.waitFor();
  assert.equal(await importButton.isDisabled(), true);
  await expectResultSections(terminalPanel);
  await netTab.click();
  await expectRequest(7, updated, '2');
  assert.equal(await cancelled(6), true, 'Changing tabs cancels the outgoing measurement.');
  const measured = {
    netId: 'net',
    netName: 'SIGNAL',
    frequencyHz: 0,
    startLayer: 'F.Cu',
    endLayer: 'F.Cu',
    equivalentResistanceOhm: 0.0125,
    equivalentInductanceNh: 2.45,
    meshPitchMm: 0.4,
    shortestLengthMm: 7.5,
    shortestResistanceOhm: 0.015,
    routeSelfInductanceNh: 3.25,
    spice: '.subckt route 1 2\nR1 1 rl1 0.015\nL1 rl1 2 3.25e-9\n.ends route\n',
  };
  await reply(6, measured);
  assert.equal(await measurements.count(), 0);
  await terminalTab.click();
  await expectRequest(8, terminalInput, '2', 'parasitics.measure');
  assert.equal(await cancelled(7), true);
  await page.evaluate(() =>
    window.requests[8].reject(new Error('Fixture copper is disconnected.')),
  );
  await panel.getByRole('alert').filter({ hasText: 'Fixture copper is disconnected.' }).waitFor();
  assert.equal(await importButton.isDisabled(), true);
  await retry.click();
  await expectRequest(9, terminalInput, '2', 'parasitics.measure');
  await reply(9, measured);
  await measurements.getByText('Equivalent resistance', { exact: true }).waitFor();
  await measurements.getByText('Equivalent partial inductance', { exact: true }).waitFor();
  await measurements.getByText('Route length', { exact: true }).waitFor();
  assert.equal(await displayedBranches.locator('..').locator('dd').textContent(), '1');
  assert.match(await measurements.innerText(), /12\.5(?:0*)?\s*mΩ/);
  assert.match(await measurements.innerText(), /7\.5(?:0*)?\s*mm/);
  const routeConnections = measurements.getByRole('region', { name: 'Connections' });
  const routeDiagram = routeConnections.getByRole('img', { name: 'Copper connections' });
  await routeDiagram.getByText('J1.1', { exact: true }).waitFor();
  await routeDiagram.getByText('U1.2', { exact: true }).waitFor();
  assert.equal(await routeDiagram.locator('path,line,polyline').count(), 1);
  const routeTable = routeConnections.getByRole('table', { name: 'Connection values' });
  assert.deepEqual(await routeTable.getByRole('columnheader').allTextContents(), [
    'Connection',
    'R (mΩ)',
    'L (nH)',
  ]);
  const routeRows = routeTable.locator('tbody tr');
  assert.equal(await routeRows.count(), 1);
  assert.equal(await routeTable.getByText('Shortest route', { exact: true }).count(), 0);
  assert.match(await routeRows.first().innerText(), /J1\.1[\s\S]*U1\.2/);
  assert.deepEqual(await routeRows.first().getByRole('cell').allTextContents(), ['15', '3.25']);
  assert.equal(await importButton.isEnabled(), true);
  await copy.click();
  await page.waitForFunction(() => window.copies.length === 2);
  assert.equal(await page.evaluate(() => window.copies[1]), measured.spice);
  await checkFullSchematic();
  await expectNarrowDock([
    '.layout-parasitics-body',
    '.layout-parasitics-settings',
    '[aria-label="Results"]',
    '.layout-parasitics-branch-values',
    '.editor-analysis-footer',
  ]);

  await frequencyUnit.click();
  await page.getByRole('option', { name: 'kHz', exact: true }).click();
  await clearFrames();
  assert.equal(await frequency.inputValue(), '0');
  assert.equal(await requests(), 10, 'Changing display units alone does not change the analysis.');
  await frequency.dispatchEvent('compositionstart');
  await frequency.fill('125');
  await clearFrames();
  assert.equal(
    await measurements.locator('dd').count(),
    0,
    'A previous result is hidden during editing.',
  );
  assert.equal(await requests(), 10, 'IME composition does not start measurement.');
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await importButton.isDisabled(), true);
  await frequency.dispatchEvent('compositionend');
  await expectRequest(10, { ...terminalInput, frequencyHz: 125_000 }, '2', 'parasitics.measure');
  await frequency.fill('250');
  await expectRequest(11, { ...terminalInput, frequencyHz: 250_000 }, '2', 'parasitics.measure');
  assert.ok(await cancelled(10), 'Changing frequency cancels the previous request.');
  await reply(10, { ...measured, frequencyHz: 125_000 });
  await clearFrames();
  assert.equal(await measurements.locator('dd').count(), 0);
  assert.equal(await importButton.isDisabled(), true);
  await importButton.dispatchEvent('click');
  assert.equal(await page.evaluate(() => window.imports.length), 2);
  await reply(11, { ...measured, frequencyHz: 250_000, equivalentResistanceOhm: 0.019 });
  await measurements.getByText('Equivalent resistance', { exact: true }).waitFor();
  assert.match(await measurements.innerText(), /19(?:\.0*)?\s*mΩ/);
  await panel.getByText('Frequency', { exact: true }).waitFor();
  await importButton.click();
  const terminalImport = await page.evaluate(() => {
    const { id, args, options } = window.imports[2];
    return { id, args, revision: options.expectedRevision };
  });
  assert.deepEqual(terminalImport, {
    id: 'parasitics.importSchematic',
    args: { ...terminalInput, parentSchematicId: 'schematic', frequencyHz: 250_000 },
    revision: '2',
  });
  assert.equal(await importButton.isDisabled(), true);
  await resolveImport(2, 1);

  await netTab.click();
  assert.equal(await frequency.inputValue(), '250', 'The tabs share the frequency.');
  const acInput = { ...updated, frequencyHz: 250_000 };
  await expectRequest(12, acInput, '2');
  await reply(12, { ...result, netId: 'other', frequencyHz: 250_000 });
  await connections.waitFor();
  assert.equal(
    await connections.getByTitle('DC resistance and low-frequency inductance').count(),
    0,
  );
  await importButton.click();
  const acImport = await page.evaluate(() => {
    const { id, args, options } = window.imports[3];
    return { id, args, revision: options.expectedRevision };
  });
  assert.deepEqual(acImport, {
    id: 'parasitics.importSchematic',
    args: { ...acInput, parentSchematicId: 'schematic' },
    revision: '2',
  });
  await resolveImport(3, 2);

  await frequency.fill('1000001');
  await panel
    .getByRole('alert')
    .filter({ hasText: 'Enter a frequency from 0 Hz to 1 GHz.' })
    .waitFor();
  assert.equal(await frequency.getAttribute('aria-invalid'), 'true');
  assert.equal(await connections.count(), 0);
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await importButton.isDisabled(), true);
  assert.equal(await requests(), 13);
  await terminalTab.click();
  assert.equal(await importButton.isDisabled(), true);
  await importButton.dispatchEvent('click');
  assert.equal(await page.evaluate(() => window.imports.length), 4);
  await frequency.fill('0');
  await expectRequest(13, terminalInput, '2', 'parasitics.measure');
  await panel.getByText('Frequency', { exact: true }).waitFor();
  await reply(13, measured);
  await measurements.getByText('Equivalent resistance', { exact: true }).waitFor();

  await clearSelection.click();
  await clearFrames();
  assert.equal(await requests(), 14);
  assert.equal(await measurements.count(), 0);
  assert.equal(await clearSelection.isDisabled(), true);
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await importButton.isDisabled(), true);
  await netTab.click();
  await expectRequest(14, updated, '2');
  await reply(14, {
    ...result,
    netId: 'other',
    meshLayers: [],
    islands: [
      {
        id: 1,
        ports: ['n1', 'n5', 'n9'],
        peec: { nodes: ['n1', 'n5', 'n9', 'n2'], inductanceNh: [[2], [1, 2], [1, 1, 1]] },
      },
    ],
    nodes: [
      result.nodes[0],
      { id: 'n2', island: 1, junction: { layer: 'F.Cu', x: 12.5, y: 22.25 } },
      result.nodes[3],
      { id: 'n9', island: 1, pad: { id: 'third', reference: 'C3', number: '1' } },
    ],
    branches: ['n1', 'n5', 'n9'].map((from, index) => ({
      ...result.branches[0],
      id: index + 1,
      from,
      to: 'n2',
    })),
  });
  const junctionDiagram = connections.getByRole('img', { name: 'Copper connections' });
  await junctionDiagram.getByText('n1', { exact: true }).waitFor();
  const junction = junctionDiagram.locator('[data-copper-junction]');
  assert.equal(await junction.locator('title').textContent(), 'n1 · F.Cu · 12.5, 22.25 mm');
  assert.equal(await junctionDiagram.locator('path').count(), 3);
  const centers = await junctionDiagram.locator('text').evaluateAll((labels) =>
    Object.fromEntries(
      labels.map((label) => [
        label.textContent,
        {
          x: Number(label.getAttribute('x')),
          y: Number(label.getAttribute('y')),
        },
      ]),
    ),
  );
  assert.ok(centers['J1.1'].x < centers.n1.x && centers.n1.x < centers['U1.2'].x);
  assert.equal(centers['J1.1'].y, centers.n1.y, 'Rotated pad stays level with the junction.');
  assert.equal(centers['C3.1'].x, centers.n1.x);
  assert.ok(centers['C3.1'].y < centers.n1.y);
  for (const name of ['J1.1', 'U1.2', 'C3.1']) {
    const row = connections.getByRole('row').filter({ hasText: name });
    await row.getByText('n1', { exact: true }).waitFor();
  }
  assert.equal(await connections.locator('p:not(.layout-parasitics-padless)').count(), 0);
  await clearSelection.click();
  await clearFrames();
  assert.equal(await cancelled(14), true);
  assert.match(await netField.textContent(), /Select a net/);
  assert.equal(await clearSelection.isDisabled(), true);
  assert.equal(await copy.isDisabled(), true);
  await terminalTab.click();
  await page.evaluate(() => window.updatePanel({ terminalIds: ['start', 'end'] }));
  await expectRequest(15, terminalInput, '2', 'parasitics.measure');
  await mesh.fill('0');
  await panel.getByRole('alert').filter({ hasText: 'Enter a mesh pitch' }).waitFor();
  assert.equal(await cancelled(15), true);
  assert.equal(await requests(), 16);
  await reply(15, measured);
  await mesh.fill('0.2');
  await expectRequest(16, { ...terminalInput, meshPitchMm: 0.2 }, '2', 'parasitics.measure');
  await reply(16, { ...measured, meshPitchMm: 0.2 });
  await measurements.getByText('0.2 mm', { exact: true }).waitFor();
  await mesh.fill('');
  await expectRequest(17, terminalInput, '2', 'parasitics.measure');
  await close.click();
  await panel.waitFor({ state: 'detached' });
  assert.equal(await cancelled(17), true);
  await reply(17, measured);
  assert.deepEqual(errors, []);
  console.log(
    'Layout Parasitics panel passed: Net, Tag and Terminal navigation, DC and SI frequency settings, frequency-aware extraction, measurement and import requests, pad and junction connections, SPICE copy, invalid/stale results, IME and cancellation.',
  );
} finally {
  await browser.close();
}
