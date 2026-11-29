// Isolated extraction lifecycle checks with delayed capability fixtures.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const bundle = await build({
  stdin: {
    contents: `import React,{useRef,useState}from'react';import{createRoot}from'react-dom/client';
import LayoutParasiticsPanel from './plugins/layout-parasitics/renderer/LayoutParasiticsPanel';
const board={id:'board',nets:[{id:'net',name:'SIGNAL'},{id:'other',name:'OTHER'}],vias:[],
  footprints:[{id:'left',reference:'J1',pads:[{id:'start',netId:'net',number:'1'}]},
    {id:'right',reference:'U1',pads:[{id:'end',netId:'net',number:'2'}]}]};
window.requests=[];window.imports=[];window.imported=[];window.copies=[];
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.copies.push(text)}});
const host={
query:(id,args,options)=>new Promise((resolve,reject)=>window.requests.push({id,args,options,resolve,reject})),
execute:(id,args,options)=>new Promise((resolve,reject)=>window.imports.push({id,args,options,resolve,reject}))};
function Fixture(){const [state,setState]=useState({board,schematic:{parts:[]},revision:1,
  mode:'net',terminalIds:[],selectedNetId:undefined,visible:true});const composing=useRef(false);
window.updatePanel=patch=>setState(current=>({...current,...patch}));
return state.visible&&<LayoutParasiticsPanel {...state} host={host} composing={composing}
  onSelectNet={({netId})=>window.updatePanel({selectedNetId:netId})}
  onModeChange={mode=>window.updatePanel({mode})}
  onClearTerminals={()=>window.updatePanel({terminalIds:[]})}
  getImportBlock={()=>window.importBlocked}
  onImported={(id)=>window.imported.push(id)}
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
  const importButton = panel.getByRole('button', { name: 'Import into Schematic' });
  const tabList = panel.getByRole('tablist', { name: 'Parasitics analysis' });
  const netTab = tabList.getByRole('tab', { name: 'Net', exact: true });
  const netPanel = panel.getByRole('tabpanel', { name: 'Net', exact: true });
  const terminalTab = tabList.getByRole('tab', { name: 'Terminal', exact: true });
  const terminalPanel = panel.getByRole('tabpanel', { name: 'Terminal' });
  const measurements = terminalPanel.getByRole('region', { name: 'Results' });
  const connections = panel.getByRole('region', { name: 'Connections', exact: true });
  const retry = panel.getByRole('button', { name: 'Retry analysis' });
  const calculating = panel.getByRole('img', { name: 'Calculating…' });
  const expectResultSections = async (pane) => {
    const sections = ['Selection', 'Parameters', 'Results'];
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
    // The isolated host has 12 px of padding on each side. The application
    // uses 224 px as the shared minimum width for the Layout dock.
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
      { id: 1, ports: ['n1', 'n5'] },
      { id: 2, ports: ['n6'] },
    ],
    nodes: [
      { id: 'n1', pad: { reference: 'J1', number: '1' }, island: 1 },
      { id: 'n2', island: 1 },
      { id: 'n3', island: 1 },
      { id: 'n5', pad: { reference: 'U1', number: '2' }, island: 1 },
      { id: 'n6', island: 2 },
      { id: 'n7', island: 2 },
      { id: 'n8', pad: { reference: 'R5', number: '1' }, island: null },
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
  assert.match(await netField.textContent(), /Select a net/);
  assert.equal(await netPanel.getByRole('region', { name: 'Results' }).count(), 0);
  assert.equal(await requests(), 0);
  assert.equal(await copy.isDisabled(), true);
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
  const displayedBranches = panel.getByText('Displayed branches', { exact: true });
  assert.equal(await displayedBranches.locator('..').locator('dd').textContent(), '1');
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
  await connections
    .getByText('Parallel rows show DC R and low-frequency L.', {
      exact: true,
    })
    .waitFor();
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
  await panel.getByText('F.Cu mesh pitch', { exact: true }).waitFor();
  await copy.click();
  await page.waitForFunction(() => window.copies.length === 1);
  assert.equal(await page.evaluate(() => window.copies[0]), result.spice);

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
  assert.deepEqual(importRequest, { id: 'parasitics.importSchematic', args: input, revision: '2' });
  assert.equal(await importButton.isDisabled(), true);
  await importButton.dispatchEvent('click');
  assert.equal(await page.evaluate(() => window.imports.length), 1);
  await page.evaluate(() => window.imports[0].reject(new Error('Fixture import rejected.')));
  await panel.getByRole('alert').filter({ hasText: 'Fixture import rejected.' }).waitFor();
  await importButton.click();
  await page.evaluate(() => window.imports[1].resolve({ schematicId: 'new-sheet' }));
  await page.waitForFunction(() => window.imported[0] === 'new-sheet');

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

  await retry.click();
  await expectRequest(5, updated, '2');
  await calculating.waitFor();
  await netTab.press('End');
  await terminalPanel.waitFor();
  await terminalPanel
    .getByText('Select two pads or vias on the same net.', { exact: true })
    .waitFor();
  await terminalPanel.getByText('Terminal 1', { exact: true }).waitFor();
  await terminalPanel.getByText('Terminal 2', { exact: true }).waitFor();
  assert.equal(await measurements.count(), 0);
  assert.equal(await importButton.isDisabled(), true);
  assert.equal(await terminalTab.getAttribute('aria-selected'), 'true');
  assert.equal(await cancelled(5), true, 'Changing tabs cancels the outgoing net extraction.');
  await reply(5);
  assert.equal(await connections.count(), 0);
  assert.equal(await requests(), 6);
  assert.equal(await copper.inputValue(), '0.07', 'Both tabs share copper geometry.');
  await page.evaluate(() => window.updatePanel({ terminalIds: ['start'] }));
  await terminalPanel.getByText('J1.1', { exact: true }).waitFor();
  await terminalPanel
    .getByText('Select a second pad or via on the same net.', { exact: true })
    .waitFor();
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
    shortestLengthMm: 7.5,
    shortestResistanceOhm: 0.015,
    routeSelfInductanceNh: 3.25,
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
  await measurements.getByText('Route length', { exact: true }).waitFor();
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
  await expectNarrowDock([
    '.layout-parasitics-body',
    '.layout-parasitics-settings',
    '[aria-label="Results"]',
    '.layout-parasitics-branch-values',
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
    args: { ...terminalInput, frequencyHz: 250_000 },
    revision: '2',
  });
  assert.equal(await importButton.isDisabled(), true);
  await page.evaluate(() => window.imports[2].resolve({ schematicId: 'terminal-ac-sheet' }));
  await page.waitForFunction(() => window.imported[1] === 'terminal-ac-sheet');

  await netTab.click();
  assert.equal(await frequency.inputValue(), '250', 'Both tabs share the frequency.');
  const acInput = { ...updated, frequencyHz: 250_000 };
  await expectRequest(12, acInput, '2');
  await reply(12, { ...result, netId: 'other', frequencyHz: 250_000 });
  await connections.waitFor();
  assert.equal(
    await connections.getByText('Parallel rows show DC R and low-frequency L.').count(),
    0,
  );
  await importButton.click();
  const acImport = await page.evaluate(() => {
    const { id, args, options } = window.imports[3];
    return { id, args, revision: options.expectedRevision };
  });
  assert.deepEqual(acImport, { id: 'parasitics.importSchematic', args: acInput, revision: '2' });
  await page.evaluate(() => window.imports[3].resolve({ schematicId: 'ac-sheet' }));
  await page.waitForFunction(() => window.imported[2] === 'ac-sheet');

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

  await panel.getByRole('button', { name: 'Clear terminals' }).click();
  await clearFrames();
  assert.equal(await requests(), 14);
  assert.equal(await measurements.count(), 0);
  assert.equal(await importButton.isDisabled(), true);
  await page.evaluate(() => window.updatePanel({ terminalIds: ['start', 'end'] }));
  await expectRequest(14, terminalInput, '2', 'parasitics.measure');
  await close.click();
  await panel.waitFor({ state: 'detached' });
  assert.equal(await cancelled(14), true);
  await reply(14, measured);
  assert.deepEqual(errors, []);
  console.log(
    'Layout Parasitics panel passed: Net and Terminal tabs, DC and SI frequency settings, frequency-aware extraction, measurement and import requests, pad connections, SPICE copy, invalid/stale results, IME and cancellation.',
  );
} finally {
  await browser.close();
}
