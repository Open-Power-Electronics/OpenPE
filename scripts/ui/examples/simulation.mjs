// Isolated renderer QA; no Electron launch, recovery writes or real solver.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import manifest from '../../../resources/example-catalog/manifest.json' with { type: 'json' };
import home from '../../../resources/example-catalog/home-manifest.json' with { type: 'json' };
import { parseProject, projectSchematicPages } from '../../../server/generated/project-format.mjs';
import {
  buildSpiceDeck,
  spiceCircuitForPages,
} from '../../../plugins/spice-simulation/host/spice-format.mjs';
import { simulationModelDefinitions } from '../../../server/generated/simulation-model-format.mjs';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);
const bundle = await build({
  stdin: {
    contents: `
import React,{useState,useRef} from 'react';import {createRoot} from 'react-dom/client';
import SimulationDialog from './plugins/spice-simulation/renderer/SimulationDialog';import SymbolGraphic from './components/schematic/SymbolGraphic';
import {openBrowserExample} from './lib/browser-home-example';
import {serializeProject,projectSchematicPages} from './lib/project/model';
import {loadWorkbenchPlugins} from './lib/workbench-plugins';
function App({initial,specimens}){const [project,setProject]=useState(initial);const [probe,setProbe]=useState(null);const host=useRef(null),wave=useRef(null);
window.projectSource=serializeProject(project);
window.renderedId=project.id;
window.probeSource=()=>{
  const supply=projectSchematicPages(project).flatMap(({circuit})=>circuit.parts).find(p=>p.ref==='V1');
  setProbe({kind:'current',id:supply.id});
};
window.chooseExample=async id=>{const next=await openBrowserExample(id);setProbe(null);setProject(next);return next.id;};
window.prepareModelReferenceRun=async()=>{
  const {simulationModels,...project}=await openBrowserExample('reference-lm2596-to220-5-buck');
  setProject(project);
  setProbe({kind:'voltage',id:project.schematic.labels.find(label=>label.text==='VOUT').id});
};
return <><div ref={host} className="simulation-settings-host" style={{width:280,height:720}}/><div ref={wave}/>
<SimulationDialog project={project} fileId="00000000-0000-4000-8000-000000000001" visible sourcePending={false} probe={probe} settingsHost={host} waveformHost={wave} onWaveformVisibilityChange={()=>{}} onStoreModels={(models,expectedSource)=>{if(expectedSource!==serializeProject(project))return false;window.storedModelReferences=models;setProject({...project,simulationModels:models});return true;}}/>
<div id="source-specimens" style={{position:'absolute',left:320,top:40,width:760,background:'white',padding:20}}><h2>Voltage source symbols</h2>
{specimens.map(([id,ref,pulse,d])=>{const p=d.parts.find(p=>p.ref===ref);if(pulse)p.fields={...p.fields,'Sim.Type':'PULSE','OpenPE.SourceType':'PULSE','Sim.Params':'y1=0 y2=15 td=20n tr=20n tf=20n tw=25u per=50u'};return <div key={id+ref+!!pulse} style={{display:'flex'}}>{[0,90,180,270].map(angle=><svg key={angle} width="170" height="160" viewBox="-7 -7 14 14"><g transform={'rotate('+(-angle)+')'}><SymbolGraphic library={d.libraries[p.libId]} part={p} orientation={{rotation:angle}} showPinNames={false} showPinNumbers={false}/></g></svg>)}</div>})}</div></>}
async function mount(){
  await loadWorkbenchPlugins();
  const initial=await openBrowserExample('reference-lm2596-to220-5-buck');
  const cases=[['reference-lm2598-to220-7-buck','V1'],['reference-lm2598-to220-7-buck','V1',true],['reference-lm2596-to220-5-buck','V1']];
  const specimens=await Promise.all(cases.map(async ([id,ref,pulse])=>
    [id,ref,pulse,(await openBrowserExample(id)).schematic]));
  createRoot(document.getElementById('root')).render(<App initial={initial} specimens={specimens}/>);
}
void mount();`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const css = (
  await Promise.all(['app/globals.css', 'app/workspace.css'].map((p) => readFile(p, 'utf8')))
).join('\n');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 800 } }),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) };
  });
  let simulationRequests = 0;
  let lastDeck;
  let convergenceFixture = false;
  let convergenceRequests = 0;
  await page.route('http://localhost/**', async (route) => {
    if (route.request().url().endsWith('/api/workbench-plugins'))
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (route.request().url().endsWith('/api/simulation/status'))
      return route.fulfill({ json: { available: true, version: 'UI fixture' } });
    if (route.request().url().endsWith('/api/simulation/result'))
      return route.fulfill({ json: { result: null } });
    if (route.request().url().endsWith('/api/simulation/transient')) {
      simulationRequests++;
      const payload = route.request().postDataJSON();
      assert.equal(payload.fileId, '00000000-0000-4000-8000-000000000001');
      assert.equal(payload.keepFullWaveforms, false);
      const project = parseProject(payload.source);
      assert.ok(Array.isArray(project.simulationModels) || project.simulationModels === undefined);
      const deck = buildSpiceDeck(
        spiceCircuitForPages(projectSchematicPages(project)),
        payload.config,
      );
      lastDeck = deck;
      if (convergenceFixture && deck.stop === 0.02) {
        convergenceRequests++;
        const message =
          'The solver could not converge at 1.76724 ms. Try a shorter duration or review the circuit and model.';
        if (convergenceRequests > 1)
          return route.fulfill({
            status: 422,
            json: { error: message, code: 'OPENPE_SPICE_CONVERGENCE' },
          });
        return route.fulfill({
          contentType: 'text/event-stream',
          body: `data: ${JSON.stringify({ type: 'error', code: 'OPENPE_SPICE_CONVERGENCE', message: 'The solver could not converge at 1.76724 ms. Try a shorter duration or review the circuit and model.' })}\n\n`,
        });
      }
      const ids = new Set([...(deck.modelIds ?? []), ...(deck.modelId ? [deck.modelId] : [])]);
      return route.fulfill({
        json: {
          version: 'UI fixture',
          log: 'Controlled fixture, not real solver output.',
          time: Array.from({ length: 11 }, (_, i) => (deck.stop * i) / 10),
          traces: deck.traces.map((trace) => ({
            ...trace,
            values: Array.from({ length: 11 }, (_, i) => i / 2),
          })),
          simulationModels: simulationModelDefinitions.filter((model) => ids.has(model.id)),
        },
      });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: `<div id="root"></div><style>${css}</style><script>${bundle.outputFiles[0].text}</script>`,
    });
  });
  await page.goto('http://localhost/');
  await page.waitForFunction(() => typeof window.chooseExample === 'function');
  for (const entry of manifest.examples) {
    const current = await page.evaluate((id) => window.chooseExample(id), entry.id);
    await page.waitForFunction((id) => window.renderedId === id, current);
    await page.getByRole('button', { name: 'Run', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === 'Run',
      );
      return b && !b.disabled;
    });
    assert.equal(await page.getByRole('alert').count(), 0, entry.id);
    assert.equal(await page.getByRole('textbox').count(), 2, entry.id);
    assert.equal(
      await page.getByRole('checkbox', { name: 'Keep full waveforms' }).isChecked(),
      false,
      entry.id,
    );
    if (entry.id.startsWith('reference-')) {
      assert.equal(
        await page.getByRole('textbox', { name: 'Duration (ms)', exact: true }).inputValue(),
        ['reference-lm27761-wson8-pump', 'reference-tps61046-bga6-boost'].includes(entry.id)
          ? '2'
          : '10',
        `${entry.id}: Home duration matches the real-solver verification window.`,
      );
      assert.equal(
        await page.getByRole('textbox', { name: 'Max. time step (µs)', exact: true }).inputValue(),
        entry.id === 'reference-lm5001-soic8-boost' ? '0.01' : '0.2',
        `${entry.id}: Home maximum step matches its verified profile.`,
      );
    }
  }
  assert.equal(await page.locator('[data-source-mark="voltage"]').count(), 12);
  const expectations = {
    'emc-flyback': [10, 0.005, 'V(VOUT)'],
    'boost-pfc': [20, 0.4, 'V(DC bus)'],
    'usb-c-buck-boost': [2, 0.08, 'V(OUT_P)'],
    'bldc-inverter': [10, 0.4, 'V(Phase U–V)'],
    'battery-balancer': [6, 1, 'V(Cell 8)'],
    'llc-converter': [1, 0.05, 'V(LOAD_24V)'],
    'synchronous-buck': [3.5, 0.05, 'V(Output)'],
    'active-clamp-forward': [3.5, 0.05, 'V(Output)'],
    'synchronous-sepic': [6, 0.05, 'V(Output)'],
  };
  for (const { id, file } of home.examples) {
    const [ms, microseconds, signal] = expectations[file];
    const current = await page.evaluate((id) => window.chooseExample(id), id);
    await page.waitForFunction((id) => window.renderedId === id, current);
    const run = page.getByRole('button', { name: 'Run', exact: true });
    await run.click({ trial: true });
    assert.equal(await page.getByRole('alert').count(), 0, file);
    assert.equal(await page.getByRole('textbox').count(), 2, file);
    assert.equal(
      await page.getByRole('checkbox', { name: 'Keep full waveforms' }).isChecked(),
      false,
      file,
    );
    assert.equal(
      Number(await page.getByLabel('Duration (ms)', { exact: true }).inputValue()),
      ms,
      file,
    );
    assert.equal(
      Number(await page.getByLabel('Max. time step (µs)', { exact: true }).inputValue()),
      microseconds,
      file,
    );
    const previousRequests = simulationRequests;
    await page.evaluate(() => window.probeSource());
    await run.click();
    const headings = page.locator('.simulation-trace-heading strong');
    await headings.filter({ hasText: /^I\(V1\)$/ }).waitFor();
    assert.equal(simulationRequests, previousRequests + 1, file);
    assert.equal(lastDeck.traces[0].label, signal, file);
    assert.equal(lastDeck.modelIds.length, 1, file);
    const add = page.getByRole('combobox', { name: 'Add waveform', exact: true });
    await add.click();
    await page.getByRole('option', { name: signal, exact: true }).click();
    assert.deepEqual(await headings.allTextContents(), [signal, 'I(V1)'], file);
    assert.equal(await page.getByRole('alert').count(), 0, file);
    console.log(file, 'source probe and', signal, 'visible.');
  }
  await page.evaluate(() => {
    window.storedModelReferences = null;
    return window.prepareModelReferenceRun();
  });
  await page.waitForFunction(() => !JSON.parse(window.projectSource).simulationModels);
  const duration = page.getByRole('textbox', { name: 'Duration (ms)', exact: true });
  const step = page.getByRole('textbox', { name: 'Max. time step (µs)', exact: true });
  await duration.fill('10');
  await step.fill('0.5');
  await page.getByRole('alert').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Run', exact: true }).click({ trial: true });
  await step.fill('0');
  await page.getByRole('alert').filter({ hasText: 'greater than 0 µs' }).waitFor();
  await step.fill('0.5');
  await duration.fill('0');
  await page.getByRole('alert').filter({ hasText: 'greater than 0 ms' }).waitFor();
  await duration.fill('30');
  await page.getByRole('alert').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.waitForFunction(() => window.storedModelReferences?.length === 1);
  await page.getByRole('group', { name: 'Waveform controls' }).waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);
  const saved = JSON.parse(await page.evaluate(() => window.projectSource));
  assert.deepEqual(saved.simulationModels, [
    simulationModelDefinitions.find((model) => model.id === 'lm2596-5'),
  ]);
  assert.equal(
    await page.locator('.simulation-waveform').count(),
    1,
    'Adding model references preserves the completed probed waveform.',
  );
  await page
    .locator('#source-specimens')
    .screenshot({ path: `${uiOutput}/voltage-source-symbols.png` });
  convergenceFixture = true;
  await page.evaluate(() => window.chooseExample('reference-lm2735-msop8-sepic'));
  await page.waitForFunction(() =>
    JSON.parse(window.projectSource).project.name.includes('LM2735'),
  );
  const before = await page.evaluate(() => window.projectSource);
  await duration.fill('20');
  await step.fill('0.2');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'could not converge at 1.76724 ms' }).waitFor();
  assert.equal(
    await duration.inputValue(),
    '20',
    'A failure never silently shortens the requested run.',
  );
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'could not converge at 1.76724 ms' }).waitFor();
  const resetTiming = page.getByRole('button', { name: 'Reset', exact: true });
  await resetTiming.waitFor();
  assert.equal(await resetTiming.getAttribute('title'), 'Duration 10 ms, max. time step 0.2 µs');
  await page.screenshot({ path: `${uiOutput}/lm2735-convergence-recovery.png` });
  const requests = simulationRequests;
  await resetTiming.click();
  assert.equal(await duration.inputValue(), '10');
  assert.equal(await step.inputValue(), '0.2');
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(
    simulationRequests,
    requests,
    'Restoring timing never launches a solver implicitly.',
  );
  assert.equal(
    await page.evaluate(() => window.projectSource),
    before,
    'Timing recovery leaves all design data unchanged.',
  );
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.getAttribute('aria-label') === 'Run' && !b.disabled,
    ),
  );
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(simulationRequests, requests + 1);
  assert.equal(await page.evaluate(() => window.projectSource), before);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: 18 Home setup panels, six source probes and differential or output traces, 12 voltage source orientations, model-reference storage and explicit convergence recovery without design changes or implicit runs.',
  );
} finally {
  await browser.close();
}
