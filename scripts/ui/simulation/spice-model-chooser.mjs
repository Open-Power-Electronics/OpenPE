import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { buildRendererFixture } from '../../test-support/renderer.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { assertTextAction } from '../support/footer.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

const require = createRequire(import.meta.url);
const { readNativeProject } = require('../../../electron/native-project.cjs');
const {
  readSpiceModelFile,
} = require('../../../plugins/spice-simulation/electron/spice-model-picker.cjs');
const emcFiles = await readNativeProject(
  path.resolve('examples/emc-flyback/emc-flyback.kicad_pro'),
);
const emcModels = await readSpiceModelFile(
  path.resolve('examples/emc-flyback/models/OpenPE_EMC.lib'),
);
const lm5001Files = await readNativeProject(
  path.resolve('examples/references/lm5001-soic8-boost/lm5001-soic8-boost.kicad_pro'),
);
const lm5001Models = await readSpiceModelFile(
  path.resolve('examples/references/lm5001-soic8-boost/models/LM5001.lib'),
);

// Isolated renderer and real Core; native dialogs and declaration discovery are mocked.
const mountRenderer = await buildRendererFixture({
  entry: `
      import React, {useCallback, useState, useSyncExternalStore} from 'react';
      import {createRoot} from 'react-dom/client';
      import PartProperties from './components/parts/PartProperties';
      import Downloads from './plugins/spice-simulation/renderer/SpiceModelDownloads';
      import {ProjectCore} from './core/project-core';
      import {createPart, emptyCircuit, libraries} from './lib/circuit';
      import {partFields,createLibraryPart} from './lib/library/catalog';
      import {createProject} from './lib/project/model';
      import {projectFromNativeFiles} from './lib/kicad/project';
      const emcProject=projectFromNativeFiles(${JSON.stringify(emcFiles)});
      const lm5001Project=projectFromNativeFiles(${JSON.stringify(lm5001Files)});
      const circuit = emptyCircuit();
      const initial = createPart(circuit, 'R', 0, 0);
      initial.fields = {...partFields(initial), Description:'Retained device metadata',
        'OpenPE.ModelSource':'external', 'Sim.Device':'SUBCKT', 'Sim.Name':'RES_A',
        'Sim.Library':'models/vendor.lib', 'Sim.Pins':'1=+ 2=-'};
      const capacitor = createPart(circuit, 'C', 2.54, 0);
      const source=createLibraryPart(circuit,libraries['Simulation_SPICE:VDC'],5.08,0);
      circuit.libraries[source.libId]=structuredClone(libraries[source.libId]);
      const connectorLibrary=emcProject.schematic.libraries['Connector_Generic:Conn_01x02'];
      const connector=createLibraryPart(circuit,connectorLibrary,7.62,0);
      // Exercise passive assignments on a participating two-pin symbol.
      connector.excludeFromSimulation=false;
      circuit.libraries[connector.libId]=structuredClone(connectorLibrary);
      const lm5001=lm5001Project.schematic.parts.find(part=>part.ref==='U1');
      const tiPart=createLibraryPart(circuit,lm5001Project.schematic.libraries[lm5001.libId],10.16,0);
      circuit.libraries[tiPart.libId]=structuredClone(lm5001Project.schematic.libraries[lm5001.libId]);
      circuit.parts.push(initial, capacitor, source, connector, tiPart);
      const core = new ProjectCore(createProject(circuit));
      const getRevision = () => core.getSnapshot().revision;
      window.localLibraries={};
      window.pageRequests=[];
      window.modelPickerCalls=[];
      window.modelPickerMode='file';
      window.modelPickedPath='models/vendor.lib';
      window.modelIssues=[];
      window.modelInspectionResult=null;
      window.modelInspectionCalls=[];
      window.modelCatalog=[{name:'RES_A',kind:'subcircuit',pins:['+','-']},
        {name:'RES_B',kind:'subcircuit',pins:['+','-']}];
      window.openpe={connection:async()=>({base:'http://localhost',token:'fixture'}),
      listSpiceModels:async()=>Object.keys(window.localLibraries),
      openSpiceModelPage:async(fileId,options)=>window.pageRequests.push({fileId,...options}),
      importSpiceModel:async()=>{
        for(const entry of window.fileImport?.libraries ?? [])window.localLibraries[entry.path]=entry;
        return window.fileImport ?? null;
      },
      inspectSpiceModel:async(fileId,library)=>{
        window.modelInspectionCalls.push({fileId,library});
        if(window.modelInspectionMode==='delayed')return new Promise(resolve=>{window.resolveModelInspection=resolve;});
        return window.localLibraries[library] ?? window.modelInspectionResult;
      },chooseSpiceModel:async (fileId,currentLibrary)=>{
        window.modelPickerCalls.push({fileId,currentLibrary});
        if(window.modelPickerMode==='cancel') return null;
        if(window.modelPickerMode==='failure') throw new Error('Picker failed');
        if(window.modelPickerMode==='stale-host') return {path:window.modelPickedPath};
        if(window.modelPickerMode==='delayed') return new Promise(resolve=>{window.resolveModelPicker=resolve;});
        return {path:window.modelPickedPath,models:window.modelCatalog,issues:window.modelIssues};
      }};
      function Fixture(){
        const snapshot=useSyncExternalStore(core.subscribe,core.getSnapshot);
        const [active,setActive]=useState(true), [spice,setSpice]=useState(true);
        const [fileId,setFileId]=useState('project-grant'),[partIndex,setPartIndex]=useState(0);
        const [epoch,setEpoch]=useState(0);
        const [downloads,setDownloads]=useState(false);
        window.configureModelFixture=options=>{
          if(options.active!==undefined)setActive(options.active);
          if(options.spice!==undefined)setSpice(options.spice);
          if(options.fileId!==undefined)setFileId(options.fileId);
          if(options.partIndex!==undefined)setPartIndex(options.partIndex);
        };
        window.reopenModelProperties=()=>setEpoch(value=>value+1);
        window.invalidateModelRevision=()=>core.execute('schematic.move',{
          schematicId:circuit.id,ids:[initial.id],delta:{x:1.27,y:0},
        });
        window.undoModelEdit=()=>core.undo();
        const part=snapshot.project.schematic.parts[partIndex];
        window.modelState={fields:partFields(part),excluded:part.excludeFromSimulation,revision:snapshot.revision,
          undoDepth:snapshot.undoDepth,source:snapshot.source};
        const save=useCallback((reference,value,fields)=>{
          core.execute('part.properties',{schematicId:circuit.id,partId:part.id,
            reference,value,fields:Object.entries(fields).map(([name,value])=>({name,value}))});
          return true;
        },[part.id]);
        return <div className="panel">
          <button type="button" onClick={()=>setDownloads(true)}>Download SPICE models</button>
          {downloads && <Downloads initialSearch={part.value} fileId={fileId} onClose={()=>setDownloads(false)}/>}
          <PartProperties key={part.id+':'+epoch} part={part}
          circuit={snapshot.project.schematic} active={active} spiceAvailable={spice}
          fileId={fileId||undefined} getRevision={getRevision} onSave={save}/></div>;
      }
      const root=createRoot(document.getElementById('root'));
      window.openEmcModelFixture=(reference,active=true,spice=true)=>root.render(<PartProperties key={'emc:'+active+':'+spice}
        part={emcProject.schematic.parts.find(part=>part.ref===reference)} circuit={emcProject.schematic}
        active={active} spiceAvailable={spice} fileId="emc-grant" getRevision={()=>0}
        onSave={()=>{throw new Error('Inspection must never edit the component.');}}/>);
      window.openLmModelFixture=()=>root.render(<PartProperties key="lm5001"
        part={lm5001Project.schematic.parts.find(part=>part.ref==='U1')} circuit={lm5001Project.schematic}
        spiceAvailable fileId="lm5001-grant" getRevision={()=>0}
        onSave={()=>{throw new Error('Inspection must never edit the component.');}}/>);
      root.render(<Fixture/>);
    `,
  frameCss: '.panel{width:320px;padding:12px;margin:24px}',
  layoutStyles: false,
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  const tiRequests = [];
  const tiSearches = [];
  const tiSearchResults = {
    LM5001: [
      {
        archive: 'SNVM540',
        title: 'LM5001 PSpice Transient Model',
        encryption: 'encrypted',
      },
      {
        archive: 'SNVM921',
        title: 'LM5001 Unencrypted PSpice Transient Model',
        encryption: 'unencrypted',
        modelId: 'reference-lm5001',
      },
    ],
    TPS61020: [
      {
        archive: 'SLIM039A',
        title: 'TPS61020 Unencrypted PSpice Transient Model Package (Rev. A)',
        encryption: 'unencrypted',
      },
      { archive: 'UNKNWN', title: 'TPS61020 second model', encryption: 'unknown' },
      { archive: 'ALT001', title: 'TPS61020 alternate', encryption: 'unknown' },
      { archive: 'ALT002', title: 'TPS61020 alternate', encryption: 'unknown' },
    ],
  };
  await page.route('http://localhost/api/simulation/ti-model-search', async (route) => {
    const body = route.request().postDataJSON();
    tiSearches.push(body);
    await route.fulfill({
      json: { partNumber: body.partNumber, models: tiSearchResults[body.partNumber] ?? [] },
    });
  });
  const adiRequests = [];
  await page.route('http://localhost/api/simulation/adi-model*', async (route) => {
    adiRequests.push({
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    });
    await route.fulfill({
      json: {
        partNumber: 'AD8605',
        models: [
          {
            title: 'AD8605 SPICE',
            filename: 'AD8605.cir',
            archive: adiRequests.length === 1 ? 'ABCDEF0123456789' : 'ABCDEF0123456790',
            encryption: 'unknown',
            website: true,
          },
        ],
      },
    });
  });
  let tiResponse = 'failed';
  const importedLibrary = `models/ti/${'e'.repeat(64)}/TPS61020.lib`;
  let finishTiResponse;
  const pendingTiResponse = new Promise((resolve) => (finishTiResponse = resolve));
  await page.route('http://localhost/api/simulation/ti-model', async (route) => {
    const body = route.request().postDataJSON();
    tiRequests.push(body);
    if (tiResponse === 'pending') {
      await pendingTiResponse;
      return route.abort();
    }
    if (tiResponse === 'failed')
      return route.fulfill({ status: 422, json: { error: 'TI model download failed.' } });
    if (body.archive === 'UNKNWN')
      return route.fulfill({
        status: 422,
        json: {
          error: 'This TI package contains encrypted models.',
          code: 'OPENPE_TI_MODEL_ENCRYPTED',
        },
      });
    const libraries =
      body.archive === 'SLIM039A'
        ? [
            {
              path: importedLibrary,
              models: [
                { name: 'TPS61020_TRANS', kind: 'subcircuit', pins: lm5001Models.models[0].pins },
                { name: 'TPS61020_AUX', kind: 'subcircuit', pins: ['1', '2'] },
                { name: 'TPS61020_ALT', kind: 'subcircuit', pins: lm5001Models.models[0].pins },
              ],
              issues: [],
            },
          ]
        : [{ path: 'models/LM5001.lib', ...lm5001Models }];
    await page.evaluate((libraries) => {
      for (const catalog of libraries) window.localLibraries[catalog.path] = catalog;
    }, libraries);
    await route.fulfill({ json: { libraries } });
  });
  await page.goto('http://localhost');
  await mountRenderer(page);
  const state = () => page.evaluate(() => window.modelState);
  const field = (name) => page.getByLabel(name, { exact: true });
  const browse = page.getByRole('button', { name: 'Browse SPICE models', exact: true });
  const chooser = page.getByRole('dialog', { name: 'Choose local SPICE model' });
  const downloads = page.getByRole('dialog', { name: 'Download SPICE models' });
  const getModels = page.getByRole('button', { name: 'Download SPICE models', exact: true });
  const browseLocal = async () => {
    await browse.click();
    await chooser.getByRole('button', { name: 'Browse' }).click();
  };
  const model = page.getByRole('combobox', { name: 'Simulation model', exact: true });
  const fileModels = model;
  const filePopup = page.getByRole('listbox', { name: 'Simulation model', exact: true });
  const spice = page.getByRole('tab', { name: 'SPICE', exact: true });
  const general = page.getByRole('tab', { name: 'General', exact: true });
  const section = page.getByRole('tabpanel', { name: 'SPICE', exact: true });
  const reference = field('Component reference');
  const externalFile = 'C:\\SPICE models\\Vendor\\long-controller-transient-library-name.lib';
  const resistanceCatalog = [
    { name: 'RES_A', kind: 'subcircuit', pins: ['+', '-'] },
    { name: 'RES_B', kind: 'subcircuit', pins: ['+', '-'] },
  ];
  const configure = async (options) => {
    await page.evaluate((options) => window.configureModelFixture(options), options);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  };
  const choose = async (value, path, models) =>
    page.evaluate(
      ({ value, path, models }) => {
        window.modelPickerMode = value;
        if (path !== undefined) window.modelPickedPath = path;
        if (models !== undefined) window.modelCatalog = models;
      },
      { value, path, models },
    );
  const idle = () =>
    page.waitForFunction(
      () => !document.querySelector('[aria-label="Browse SPICE models"]')?.disabled,
    );
  const ensureOpen = async () => {
    if ((await spice.getAttribute('aria-selected')) !== 'true') await spice.click();
  };
  const reopen = async () => {
    const previous = await section.elementHandle();
    await page.evaluate(() => window.reopenModelProperties());
    await page.waitForFunction((element) => !element.isConnected, previous);
    await previous.dispose();
    await ensureOpen();
  };
  const undoTo = async (depth) => {
    while ((await state()).undoDepth > depth) {
      const previous = (await state()).undoDepth;
      await page.evaluate(() => window.undoModelEdit());
      await page.waitForFunction((previous) => window.modelState.undoDepth < previous, previous);
    }
    assert.equal((await state()).undoDepth, depth);
  };
  await ensureOpen();
  await model.waitFor();

  const original = await state();
  const library = page.getByLabel('Model library', { exact: true });
  const popup = page.getByRole('listbox', { name: 'Simulation model', exact: true });
  const pick = async (label) => {
    if (!(await popup.isVisible())) await model.click();
    await popup.getByRole('option', { name: new RegExp('^' + label + '(?:$| )') }).click();
  };
  const open = async (path = 'models/vendor.lib', models = resistanceCatalog) => {
    await choose('file', path, models);
    await browseLocal();
    await idle();
  };
  await browse.click();
  const localLibrary = chooser.getByRole('combobox', { name: 'Local model library' });
  const applyLibrary = chooser.getByRole('button', { name: 'Apply', exact: true });
  await chooser.getByText('Your local library is empty').waitFor();
  assert.equal(await chooser.getByRole('searchbox').count(), 0);
  assert.equal(await chooser.getByText(/manufacturer|search|download|online/i).count(), 0);
  assert.ok(await applyLibrary.isDisabled());
  await page.keyboard.press('Escape');
  await chooser.waitFor({ state: 'hidden' });
  assert.equal(await browse.evaluate((button) => button === document.activeElement), true);
  assert.deepEqual(tiSearches, []);

  await getModels.click();
  const search = downloads.getByRole('searchbox', { name: 'Search SPICE models' });
  const searchButton = downloads.getByRole('button', { name: 'Search', exact: true });
  const refresh = downloads.getByRole('button', { name: 'Refresh', exact: true });
  const source = downloads.getByRole('combobox', { name: 'Model source', exact: true });
  const sourceOptions = page.getByRole('listbox', { name: 'Model source', exact: true });
  const download = downloads.getByRole('button', { name: 'Download', exact: true });
  const done = downloads.getByRole('button', { name: 'Done', exact: true });
  await search.waitFor();
  assert.equal(await downloads.locator('small, p:not([role="alert"])').count(), 0);
  const bounds = await downloads.boundingBox();
  assert.deepEqual(await downloads.locator('.dialog-footer button').allTextContents(), [
    'Import',
    'Refresh',
    'Download',
  ]);
  assert.equal(bounds.width, 712);
  assert.equal(bounds.height, 720);
  assert.ok(Math.abs(bounds.x + bounds.width / 2 - 380) < 1);
  assert.ok(Math.abs(bounds.y + bounds.height / 2 - 400) < 1);
  assert.equal(await search.evaluate((input) => input === document.activeElement), true);
  assert.equal(await downloads.getByRole('radio').count(), 0);
  const manufacturers = downloads.getByRole('group', { name: 'Manufacturers' });
  assert.deepEqual(await manufacturers.getByRole('button').allTextContents(), [
    'Texas Instruments',
    'Analog Devices (ADI)',
    'Infineon',
    'Würth Elektronik',
    'STMicroelectronics',
    'Vishay',
    'Toshiba',
    'onsemi',
    'Coilcraft',
    'Nexperia',
    'Microchip',
  ]);
  await manufacturers.getByRole('button', { name: 'Würth Elektronik' }).click();
  await search.fill('');
  await downloads.getByRole('button', { name: 'List' }).waitFor();
  assert.equal(await refresh.isEnabled(), true);
  await downloads.getByRole('button', { name: 'Website' }).click();
  await downloads.getByText('Continue in your browser').waitFor();
  assert.deepEqual(await page.evaluate(() => window.pageRequests), [
    { fileId: 'project-grant', source: 'wurth', partNumber: '' },
  ]);
  await downloads.getByRole('button', { name: 'Import' }).click();
  assert.equal(await downloads.getByRole('alert').count(), 0, 'Cancelling the picker is silent.');
  await page.setViewportSize({ width: 360, height: 800 });
  await source.waitFor();
  await source.press('ArrowDown');
  const tiSource = sourceOptions.getByRole('option', { name: 'Texas Instruments', exact: true });
  await tiSource.waitFor();
  assert.equal(await sourceOptions.getByRole('option').count(), 11);
  await source.press('Escape');
  await sourceOptions.waitFor({ state: 'hidden' });
  assert.equal(await downloads.isVisible(), true);
  await source.click();
  await tiSource.click();
  await sourceOptions.waitFor({ state: 'hidden' });
  const narrow = await downloads.boundingBox();
  assert.equal(await refresh.isDisabled(), true);
  assert.ok((await source.boundingBox()).x >= narrow.x);
  const searchAction = await searchButton.boundingBox();
  assert.ok(searchAction.x + searchAction.width <= narrow.x + narrow.width);
  await page.screenshot({ path: `${uiOutput}/spice-downloads-narrow.png` });
  await page.setViewportSize({ width: 760, height: 800 });
  assert.deepEqual(tiSearches, []);
  await search.fill('lm5001');
  assert.deepEqual(tiSearches, []);
  await search.dispatchEvent('compositionstart');
  await refresh.click();
  await search.press('Enter');
  assert.deepEqual(tiSearches, []);
  await search.dispatchEvent('compositionend');
  await search.press('Enter');
  const reviewedPackage = downloads.getByRole('radio', {
    name: 'LM5001 Unencrypted PSpice Transient Model',
    exact: true,
  });
  const encryptedPackage = downloads.getByRole('radio', {
    name: /LM5001 PSpice Transient Model.*Encrypted/,
  });
  await reviewedPackage.waitFor();
  assert.equal(await downloads.getByRole('radio').count(), 2);
  assert.doesNotMatch(await downloads.innerText(), /SNVM921|SNVM540/);
  assert.deepEqual(tiSearches, [{ fileId: 'project-grant', partNumber: 'LM5001' }]);
  assert.deepEqual(tiRequests, []);
  assert.equal(await encryptedPackage.isDisabled(), true);
  assert.equal(await reviewedPackage.isChecked(), true);
  await page.screenshot({ path: `${uiOutput}/spice-downloads.png` });
  await download.click();
  await downloads.getByText('TI model download failed.').waitFor();
  assert.equal((await state()).source, original.source);
  assert.deepEqual(tiRequests, [{ fileId: 'project-grant', archive: 'SNVM921' }]);
  tiResponse = 'pending';
  await Promise.all([
    page.waitForRequest('http://localhost/api/simulation/ti-model'),
    download.click(),
  ]);
  await download.and(downloads.locator('[aria-busy="true"]')).waitFor();
  assert.equal(await refresh.isDisabled(), true);
  await page.keyboard.press('Escape');
  tiResponse = 'ready';
  finishTiResponse();
  await downloads.waitFor({ state: 'hidden' });
  assert.equal((await state()).source, original.source);
  assert.equal(await getModels.evaluate((button) => button === document.activeElement), true);
  await configure({ partIndex: 4 });
  await ensureOpen();
  const beforeTi = await state();
  await getModels.click();
  assert.equal(await search.inputValue(), 'LM5001');
  await search.fill('TPS-invalid');
  await searchButton.click();
  await downloads.getByText('No SPICE packages found for TPS-INVALID.').waitFor();
  assert.equal(await download.isDisabled(), true);
  await search.fill('TPS61020');
  await searchButton.click();
  const unknownPackage = downloads.getByRole('radio', { name: /TPS61020 second model/ });
  await unknownPackage.waitFor();
  // Distinct revisions can share a catalog title. Keep one unambiguous name for each.
  for (const name of ['ALT001.ZIP', 'ALT002.ZIP'])
    assert.equal(await downloads.getByRole('radio', { name, exact: true }).count(), 1);
  assert.doesNotMatch(await downloads.innerText(), /TPS61020 alternate/);
  assert.equal(await download.isDisabled(), true);
  await unknownPackage.check();
  await download.click();
  await downloads.getByText('This TI package contains encrypted models.').waitFor();
  assert.equal(await unknownPackage.isDisabled(), true);
  assert.equal(await download.isDisabled(), true);
  await downloads.getByRole('radio', { name: /TPS61020 Unencrypted PSpice/ }).check();
  await download.click();
  const openDownloaded = async (option) => {
    await downloads.getByText('Added to local library').waitFor();
    assert.equal(
      await downloads.locator('.spice-model-summary').innerText(),
      'Added to local library',
    );
    assert.equal(await downloads.getByRole('button', { name: 'Apply' }).count(), 0);
    await done.click();
    assert.equal(
      (await state()).source,
      beforeTi.source,
      'Downloading does not bind or edit the design.',
    );
    assert.equal((await state()).undoDepth, beforeTi.undoDepth);
    await browse.click();
    await localLibrary.click();
    await page.getByRole('option', { name: option }).click();
  };
  await openDownloaded(/TPS61020\.lib/);
  await chooser.getByRole('radio', { name: /TPS61020_TRANS/ }).waitFor();
  assert.equal((await chooser.innerText()).match(/TPS61020\.lib/g)?.length, 1);
  assert.equal(await chooser.getByRole('radio', { name: /TPS61020_AUX/ }).isDisabled(), true);
  assert.equal(await applyLibrary.isDisabled(), true);
  assert.equal((await state()).source, beforeTi.source);
  assert.equal(await chooser.locator('small, p:not([role="alert"])').count(), 0);
  await page.screenshot({ path: `${uiOutput}/spice-local-models.png` });
  await chooser.getByRole('searchbox', { name: 'Filter model names' }).fill('ALT');
  assert.equal(await chooser.getByRole('radio').count(), 1);
  assert.equal(await applyLibrary.isDisabled(), true, 'Filtering is not selection.');
  await chooser.getByRole('radio', { name: /TPS61020_ALT/ }).check();
  await applyLibrary.click();
  await chooser.waitFor({ state: 'hidden' });
  assert.equal((await state()).fields['Sim.Library'], importedLibrary);
  assert.equal((await state()).fields['Sim.Name'], 'TPS61020_ALT');
  assert.equal((await state()).undoDepth, beforeTi.undoDepth + 1);
  await undoTo(0);
  await getModels.click();
  await search.fill('LM5001');
  await searchButton.click();
  await reviewedPackage.waitFor();
  assert.equal(await reviewedPackage.isChecked(), true);
  await search.dispatchEvent('compositionstart');
  await download.click();
  assert.equal(tiRequests.length, 4);
  await search.dispatchEvent('compositionend');
  await download.click();
  await openDownloaded(/LM5001\.lib/);
  await chooser.getByRole('radio', { name: /LM5001_TRANS/ }).waitFor();
  assert.equal((await state()).source, beforeTi.source);
  await applyLibrary.click();
  await chooser.waitFor({ state: 'hidden' });
  assert.equal((await state()).fields['Sim.Library'], 'TI:reference-lm5001');
  assert.equal((await state()).fields['Sim.Name'], 'LM5001_TRANS');
  assert.equal((await state()).undoDepth, beforeTi.undoDepth + 1);
  await undoTo(0);
  assert.equal((await state()).source, beforeTi.source);

  // The host owns the license URL. The only route here is a metadata lookup.
  await getModels.click();
  await manufacturers.getByRole('button', { name: 'Analog Devices (ADI)' }).click();
  await search.fill('ad8605');
  await searchButton.click();
  await downloads.getByRole('radio', { name: /AD8605/ }).check();
  assert.doesNotMatch(await downloads.innerText(), /AD8605\.cir/i);
  await refresh.click();
  await downloads.getByRole('button', { name: 'Review' }).waitFor();
  assert.equal(await downloads.getByRole('radio', { name: /AD8605/ }).isChecked(), true);
  await downloads.getByRole('button', { name: 'Review' }).click();
  await downloads.getByText('Continue in your browser').waitFor();
  const adiSearch = {
    path: '/api/simulation/adi-model-search',
    body: { fileId: 'project-grant', partNumber: 'AD8605' },
  };
  assert.deepEqual(adiRequests, [adiSearch, adiSearch]);
  assert.deepEqual(await page.evaluate(() => window.pageRequests.at(-1)), {
    fileId: 'project-grant',
    source: 'adi',
    partNumber: 'AD8605',
    archive: 'ABCDEF0123456790',
  });
  const manual = {
    path: `models/local/${'f'.repeat(64)}/downloaded.lib`,
    models: [{ name: 'VENDOR_DEVICE', kind: 'subcircuit', pins: lm5001Models.models[0].pins }],
    issues: [],
  };
  await page.evaluate((file) => {
    window.fileImport = { libraries: [file] };
  }, manual);
  await downloads.getByRole('button', { name: 'Import' }).click();
  await openDownloaded(/^downloaded\.lib · Imported file$/);
  await chooser.getByRole('radio', { name: /VENDOR_DEVICE/ }).waitFor();
  assert.equal(await applyLibrary.isEnabled(), true);
  await page.evaluate(() => window.invalidateModelRevision());
  await page.waitForFunction(() => window.modelState.undoDepth === 1);
  await applyLibrary.click();
  await chooser
    .getByRole('alert')
    .filter({ hasText: /project changed/i })
    .waitFor();
  assert.equal((await state()).undoDepth, 1);
  assert.equal(await applyLibrary.isDisabled(), true);
  await page.keyboard.press('Escape');
  await undoTo(0);
  assert.equal((await state()).source, beforeTi.source);
  // A full series library scrolls without making the filter unreachable.
  await page.evaluate((file) => {
    const path = 'models/wurth/' + 'a'.repeat(64) + '/PSpice_WE-PD.lib';
    window.localLibraries[path] = {
      path,
      issues: [],
      models: Array.from({ length: 320 }, (_, i) => ({ ...file.models[0], name: 'WE_PD_' + i })),
    };
  }, manual);
  await browse.click();
  await localLibrary.click();
  await page.getByRole('option', { name: 'PSpice_WE-PD.lib · Würth Elektronik' }).click();
  const filter = chooser.getByRole('searchbox', { name: 'Filter model names' });
  await filter.waitFor();
  const more = chooser.getByRole('button', { name: 'More', exact: true });
  assert.equal(await chooser.getByRole('radio').count(), 100);
  await more.click();
  assert.equal(await chooser.getByRole('radio').count(), 200);
  await chooser.getByRole('radio', { name: /WE_PD_199/ }).scrollIntoViewIfNeeded();
  assert.ok(
    await filter.evaluate((element) => {
      const viewport = element.closest('.dialog-content').getBoundingClientRect();
      const row = element.getBoundingClientRect();
      return row.top >= viewport.top && row.bottom <= viewport.bottom;
    }),
    'A long series list keeps the search box visible.',
  );
  await filter.fill('WE_PD_319');
  await more.waitFor({ state: 'hidden' });
  assert.equal(await chooser.getByRole('radio').count(), 1);
  assert.equal(await applyLibrary.isEnabled(), false);
  await chooser.getByRole('radio').check();
  await filter.clear();
  await more.waitFor();
  assert.equal(await applyLibrary.isDisabled(), true, 'Do not apply a hidden series entry.');
  await filter.fill('WE_PD_319');
  await more.waitFor({ state: 'hidden' });
  assert.equal(await chooser.getByRole('radio').isChecked(), true);
  await applyLibrary.click();
  await chooser.waitFor({ state: 'hidden' });
  assert.equal((await state()).fields['Sim.Name'], 'WE_PD_319');
  assert.equal((await state()).undoDepth, 1);
  await undoTo(0);
  assert.equal((await state()).source, beforeTi.source);
  await configure({ partIndex: 3 });
  await ensureOpen();
  assert.equal(await library.inputValue(), '');
  assert.equal(await model.textContent(), 'Unassigned');
  const participation = (await state()).excluded;
  for (const [label, stored] of [
    ['ngspice R', 'R'],
    ['ngspice C', 'C'],
    ['ngspice L', 'L'],
    ['Unassigned', undefined],
  ]) {
    await pick(label);
    assert.equal(await model.textContent(), label);
    assert.equal((await state()).fields['OpenPE.PassiveModel'], stored);
    assert.equal((await state()).excluded, participation);
  }
  await undoTo(0);
  await configure({ partIndex: 0 });
  await ensureOpen();
  assert.equal(await model.textContent(), 'RES_A');
  assert.equal(await fileModels.isDisabled(), false, 'Intrinsic models remain available.');
  assert.equal(await library.inputValue(), 'vendor.lib');
  assert.equal(await library.getAttribute('readonly'), '');
  assert.equal(await library.getAttribute('title'), 'models/vendor.lib');
  const pathBounds = await library.boundingBox();
  const modelBounds = await model.boundingBox();
  assert.ok(pathBounds.y + pathBounds.height < modelBounds.y);
  assert.equal(await model.evaluate((element) => element.tagName), 'BUTTON');
  const count = await page.evaluate(() => window.modelPickerCalls.length);
  await pick('ngspice R');
  assert.equal(await model.textContent(), 'ngspice R');
  for (const key of ['Sim.Library', 'Sim.Name', 'Sim.Pins', 'Sim.Device', 'Description'])
    assert.equal((await state()).fields[key], original.fields[key]);
  await pick('RES_A');
  assert.equal((await state()).source, original.source);
  assert.equal(
    await page.evaluate(() => window.modelPickerCalls.length),
    count,
    'Model switches do not open native dialogs.',
  );
  await undoTo(0);
  await open();
  assert.equal((await state()).source, original.source);
  assert.equal(await page.getByLabel('Model library', { exact: true }).inputValue(), 'vendor.lib');
  assert.equal(
    await page.locator('.property-model-file[role="status"]').count(),
    0,
    'Library model counts do not add a caption between File and Model.',
  );
  await open('models/vendor.lib', [resistanceCatalog[1]]);
  assert.equal(
    (await state()).source,
    original.source,
    'Inspecting a library missing its assigned name cannot commit a replacement.',
  );
  assert.match(await page.getByRole('alert').textContent(), /does not contain model "RES_A"/);
  assert.equal(await model.textContent(), 'Choose model from file');
  await model.click();
  assert.equal(await popup.getByRole('option', { name: 'RES_A', exact: true }).count(), 0);
  await model.press('Escape');
  await open();
  await open('models/vendor.lib', [
    { name: 'RES_A', kind: 'model', device: 'UNSUPPORTED', pins: [] },
  ]);
  await fileModels.click();
  assert.equal(await filePopup.getByRole('option').count(), 2);
  assert.doesNotMatch(
    await filePopup.textContent(),
    /Incompatible|no supported pin|terminals|pins/,
  );
  assert.equal(await filePopup.locator('small').count(), 0);
  const unavailable = filePopup.getByRole('option', { name: 'RES_A', exact: true });
  assert.equal(await unavailable.getAttribute('aria-disabled'), 'true');
  assert.match(await unavailable.getAttribute('class'), /\bmuted\b/);
  const unavailableColour = await unavailable
    .locator('strong')
    .evaluate((element) => getComputedStyle(element).color);
  const availableColour = await filePopup
    .getByRole('option', { name: 'ngspice R', exact: true })
    .locator('strong')
    .evaluate((element) => getComputedStyle(element).color);
  assert.notEqual(unavailableColour, availableColour, 'Unavailable models remain visible in grey.');
  await page.screenshot({ path: `${uiOutput}/spice-file-models-incompatible.png` });
  await fileModels.press('Enter');
  assert.equal((await state()).source, original.source);
  await unavailable.click({ force: true });
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal((await state()).source, original.source);
  await model.press('Escape');
  await open();
  await open('models/empty.lib', []);
  assert.equal(await fileModels.textContent(), 'No models found');
  assert.equal(await fileModels.isDisabled(), false, 'Intrinsic models remain available.');
  await undoTo(0);
  await open('models/RES_A.lib', [resistanceCatalog[0]]);
  assert.equal((await state()).fields['Sim.Name'], undefined);
  assert.equal(await page.getByLabel('Model library', { exact: true }).inputValue(), 'RES_A.lib');
  await pick('RES_A');
  assert.equal((await state()).fields['Sim.Library'], 'models/RES_A.lib');
  assert.equal((await state()).fields['Sim.Name'], 'RES_A');
  await undoTo(0);
  await open();
  assert.deepEqual((await page.evaluate(() => window.modelPickerCalls)).at(-1), {
    fileId: 'project-grant',
    currentLibrary: 'models/vendor.lib',
  });
  await model.click();
  assert.equal(await popup.getByRole('option').first().textContent(), 'RES_A');
  await model.press('Escape');
  assert.equal(await popup.count(), 0);
  assert.equal(await model.evaluate((element) => document.activeElement === element), true);
  await open(externalFile);
  assert.equal((await state()).fields['Sim.Name'], undefined);
  const beforeFileChoice = await state();
  await fileModels.click();
  assert.equal(await filePopup.getByRole('option').count(), 3);
  assert.equal(
    await page.getByLabel('Model library', { exact: true }).inputValue(),
    'long-controller-transient-library-name.lib',
  );
  assert.equal(await library.getAttribute('title'), externalFile);
  assert.equal(await page.getByRole('combobox').count(), 1);
  await page.screenshot({ path: `${uiOutput}/spice-file-models.png` });
  await fileModels.dispatchEvent('compositionstart');
  await filePopup.getByRole('option', { name: 'RES_B', exact: true }).click();
  assert.deepEqual(await state(), beforeFileChoice);
  await fileModels.dispatchEvent('compositionend');
  await fileModels.press('ArrowDown');
  await fileModels.press('End');
  await fileModels.press('Enter');
  assert.equal((await state()).fields['Sim.Name'], 'RES_B');
  assert.equal((await state()).undoDepth, 2);
  await reopen();
  assert.equal(await model.textContent(), 'RES_B');
  await page.screenshot({
    path: `${uiOutput}/spice-model-path-external.png`,
    animations: 'disabled',
  });
  await undoTo(0);
  for (const mode of ['cancel', 'failure', 'stale-host']) {
    await choose(mode);
    await browseLocal();
    await idle();
    assert.equal((await state()).source, original.source);
  }
  await open(externalFile);
  await undoTo(0);
  await general.click();
  await reference.fill('');
  await spice.click();
  await pick('ngspice R');
  await page.getByRole('alert').waitFor();
  assert.equal((await state()).source, original.source);
  await general.click();
  await reference.press('Escape');
  await spice.click();
  const beforeIME = await state();
  await model.dispatchEvent('compositionstart');
  await model.click();
  assert.ok(await popup.isHidden(), 'Composition blocks opening the model selector.');
  assert.deepEqual(await state(), beforeIME);
  await model.dispatchEvent('compositionend');
  const prevented = await model.evaluate((element) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(prevented, true);
  // The committed model keeps focus. Save must reach the workbench only
  // while the list is closed and composition is inactive.
  const saves = () =>
    model.evaluate((element) => {
      const received = [];
      const save = (event) => {
        event.preventDefault();
        received.push(event.shiftKey);
      };
      window.addEventListener('keydown', save);
      try {
        for (const modifiers of [
          { ctrlKey: true },
          { metaKey: true, shiftKey: true },
          { ctrlKey: true, keyCode: 229 },
          { ctrlKey: true, isComposing: true },
        ])
          element.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 's',
              bubbles: true,
              cancelable: true,
              ...modifiers,
            }),
          );
        return received;
      } finally {
        window.removeEventListener('keydown', save);
      }
    });
  assert.deepEqual(await saves(), [false, true]);
  await model.click();
  await popup.waitFor();
  assert.deepEqual(await saves(), []);
  await model.press('Escape');
  await popup.waitFor({ state: 'hidden' });
  for (const change of [
    { revision: true },
    { active: false },
    { spice: false },
    { fileId: 'replacement-grant' },
  ]) {
    await choose('delayed');
    await page.evaluate(() => delete window.resolveModelPicker);
    await browseLocal();
    await page.waitForFunction(() => typeof window.resolveModelPicker === 'function');
    if (change.revision) await page.evaluate(() => window.invalidateModelRevision());
    else await configure(change);
    const before = await state();
    await page.evaluate(
      ({ path, models }) => window.resolveModelPicker({ path, models, issues: [] }),
      { path: externalFile, models: resistanceCatalog },
    );
    await configure({ active: true, spice: true, fileId: 'project-grant' });
    await ensureOpen();
    await idle();
    assert.equal((await state()).source, before.source);
    await undoTo(0);
  }
  await configure({ partIndex: 1 });
  await ensureOpen();
  const capOriginal = await state();
  await open(externalFile, [{ name: 'CAP_A', kind: 'model', device: 'C', pins: ['1', '2'] }]);
  assert.equal(await model.textContent(), 'ngspice C');
  await pick('CAP_A');
  assert.equal(await field('Initial voltage (V)').isVisible(), true);
  await undoTo(0);
  await open(externalFile, [{ name: 'CUSTOM_C', kind: 'subcircuit', pins: ['ALPHA', 'BETA'] }]);
  const beforeMapping = await state();
  await pick('CUSTOM_C');
  assert.equal((await state()).source, beforeMapping.source);
  const arrows = await page
    .locator('.property-file-models .select-chevron, .property-model-mapping .select-chevron')
    .evaluateAll((icons) =>
      icons.map((icon) => {
        const bounds = icon.getBoundingClientRect();
        return bounds.left + bounds.width / 2;
      }),
    );
  assert.equal(arrows.length, 3);
  assert.ok(Math.max(...arrows) - Math.min(...arrows) <= 0.5, 'Model and pin selectors align.');
  await field('Map ALPHA').selectOption('1');
  await field('Map BETA').selectOption('1');
  const apply = page.getByRole('button', { name: 'Apply model', exact: true });
  await assertTextAction(
    page.getByRole('button', { name: 'Cancel mapping', exact: true }),
    'Cancel mapping',
    { text: 'Cancel' },
  );
  await apply.click();
  assert.equal((await state()).source, beforeMapping.source);
  await field('Map BETA').selectOption('2');
  await apply.click();
  assert.equal((await state()).fields['Sim.Pins'], '1=1 2=2');
  assert.equal(await field('Initial voltage (V)').count(), 0);
  await undoTo(0);
  assert.equal((await state()).source, capOriginal.source);
  await configure({ partIndex: 2 });
  await ensureOpen();
  const sourceOriginal = await state();
  assert.equal(await model.textContent(), 'DC voltage source');
  await pick('PULSE voltage source');
  assert.equal((await state()).fields['OpenPE.SourceType'], 'PULSE');
  assert.equal(await field('Period (s)').isVisible(), true);
  assert.equal((await state()).undoDepth, 1);
  await field('Pulsed voltage (V)').fill('24');
  await field('Pulsed voltage (V)').press('Enter');
  await pick('SIN voltage source');
  assert.equal(await field('Frequency (Hz)').isVisible(), true);
  assert.equal(await field('Amplitude (V)').inputValue(), '12.00');
  await reopen();
  assert.equal(await model.textContent(), 'SIN voltage source');
  await pick('DC voltage source');
  assert.equal(await field('Voltage (V)').inputValue(), '12.00');
  await undoTo(0);
  assert.equal((await state()).source, sourceOriginal.source);
  await model.click();
  assert.equal(await popup.getByRole('option').count(), 3);
  assert.equal(await popup.getByRole('option', { name: 'Choose model', exact: true }).count(), 0);
  await page.screenshot({ path: `${uiOutput}/spice-model-menu.png`, animations: 'disabled' });
  const assertMenuWidth = async () => {
    const bounds = await page.evaluate(() => {
      const menu = document.querySelector('.property-model-menu').getBoundingClientRect();
      const control = document
        .querySelector('.property-file-models .select-trigger')
        .getBoundingClientRect();
      return {
        width: menu.width,
        controlWidth: control.width,
        left: menu.left,
        controlLeft: control.left,
        right: menu.right,
      };
    });
    assert.ok(Math.abs(bounds.width - bounds.controlWidth) < 1);
    assert.ok(Math.abs(bounds.left - bounds.controlLeft) < 1);
    assert.ok(bounds.right <= 760);
  };
  await assertMenuWidth();
  for (const width of [260, 400, 320]) {
    await page
      .locator('.panel')
      .evaluate((element, width) => (element.style.width = width + 'px'), width);
    await page.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('.property-model-menu').getBoundingClientRect().width -
            document.querySelector('.property-file-models .select-trigger').getBoundingClientRect()
              .width,
        ) < 1,
    );
    await assertMenuWidth();
  }
  await page.screenshot({ path: `${uiOutput}/spice-model-menu.png`, animations: 'disabled' });
  await model.press('Escape');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await model.click();
  await page.screenshot({ path: `${uiOutput}/spice-model-menu-dark.png`, animations: 'disabled' });
  await model.press('Escape');
  await page.evaluate((result) => {
    document.documentElement.dataset.theme = 'light';
    window.modelInspectionResult = {
      path: 'models/OpenPE_EMC.lib',
      ...result,
    };
  }, emcModels);
  const beforeAutomatic = await page.evaluate(() => window.modelPickerCalls.length);
  for (const [reference, name] of [
    ['U1', 'UC3845B'],
    ['U4', 'LTV817'],
  ]) {
    await page.evaluate((reference) => window.openEmcModelFixture(reference), reference);
    await page.waitForFunction(
      (ref) => document.querySelector('[aria-label="Component reference"]')?.value === ref,
      reference,
    );
    await ensureOpen();
    await page.waitForFunction(
      (name) => document.querySelector('[aria-label="Simulation model"]')?.textContent === name,
      name,
    );
    await ensureOpen();
    assert.equal(await model.textContent(), name);
    await model.click();
    await page.waitForFunction(
      () => document.querySelectorAll('.property-model-menu [role="option"]').length === 9,
    );
    assert.equal(await popup.getByRole('option').count(), 9);
    assert.equal(await popup.locator('.select-option.muted').count(), 8);
    assert.equal(await popup.locator('[aria-disabled="true"]').count(), 8);
    assert.equal(await popup.locator('small').count(), 0);
    await page.screenshot({ path: `${uiOutput}/spice-model-auto-${reference}.png` });
    await model.press('Escape');
  }
  assert.equal(await page.evaluate(() => window.modelPickerCalls.length), beforeAutomatic);
  await page.evaluate((models) => {
    window.modelInspectionResult = { path: 'models/LM5001.lib', ...models };
    window.openLmModelFixture();
  }, lm5001Models);
  await spice.click();
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Model library"]')?.value === 'LM5001.lib' &&
      document.querySelector('[aria-label="Simulation model"]')?.textContent === 'LM5001_TRANS',
  );
  assert.equal(await model.textContent(), 'LM5001_TRANS');
  await model.click();
  assert.equal(await popup.getByRole('option').count(), 1);
  assert.equal(await popup.textContent(), 'LM5001_TRANS');
  await page.screenshot({ path: `${uiOutput}/spice-model-lm5001-device.png` });
  await model.press('Escape');
  await page.evaluate((models) => {
    window.modelInspectionResult = {
      path: 'models/OpenPE_EMC.lib',
      ...models,
    };
  }, emcModels);
  const inspections = await page.evaluate(() => window.modelInspectionCalls.length);
  for (const [active, spice] of [
    [false, true],
    [true, false],
  ]) {
    await page.evaluate(({ active, spice }) => window.openEmcModelFixture('U1', active, spice), {
      active,
      spice,
    });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal(await page.evaluate(() => window.modelInspectionCalls.length), inspections);
  }
  await page.evaluate(() => {
    window.modelInspectionMode = 'delayed';
    window.openEmcModelFixture('U1');
  });
  await page.waitForFunction(() => typeof window.resolveModelInspection === 'function');
  await page.evaluate(() => window.openEmcModelFixture('U4', false));
  await page.evaluate(() => window.resolveModelInspection(window.modelInspectionResult));
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Component reference"]')?.value === 'U4',
  );
  await ensureOpen();
  assert.equal(
    await page.locator('.property-model-file').count(),
    0,
    'Late inspection cannot populate another component.',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Separate manufacturer downloads and local chooser, verified model binding, themed model dropdown, waveform conversion, undo, keyboard/IME and stale origins passed.',
  );
} finally {
  await browser.close();
}
