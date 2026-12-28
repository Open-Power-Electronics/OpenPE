import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { buildRendererFixture } from '../../test-support/renderer.mjs';
import { modelParameterSources } from '../../test-support/project-source.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

const sources = await modelParameterSources('DC', 'PULSE');
const mount = await buildRendererFixture({
  layoutStyles: false,
  frameCss:
    '.panel {width:400px; padding:16px; margin:20px; border:1px solid #ddd; border-radius:16px;}',
  entry: `
      import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import PartProperties from './components/parts/PartProperties';
      import {parseProject, serializeProject} from './lib/project/model';
      function Fixture() {
        const [project, setProject] = useState(() => parseProject(window.modelSources.DC));
        const [history, setHistory] = useState([]);
        const [ref, setRef] = useState('R1');
        window.valueState = {source: serializeProject(project), commits: history.length};
        const part = project.schematic.parts.find(p => p.ref === ref);
        return <>
          <button onClick={() => setRef('R1')}>Resistor</button>
          <button onClick={() => {setProject(parseProject(window.modelSources.PULSE));setHistory([]);setRef('V1');}}>Pulse</button>
          <button onClick={() => {setProject(parseProject(window.modelSources.DC));setHistory([]);setRef('V1');}}>DC source</button>
          <button onClick={() => setProject(parseProject(serializeProject(project)))}>Reopen</button>
          <button onClick={() => {setProject(history.at(-1)); setHistory(h => h.slice(0,-1));}}>Undo</button>
          <div className="panel"><PartProperties key={part.id} part={part} spiceAvailable onSave={(ref, value, fields) => {
            const next = structuredClone(project);
            Object.assign(next.schematic.parts.find(p => p.id === part.id), {ref, value, fields});
            setHistory(h => [...h, project]); setProject(next); return true;
          }}/></div>
        </>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);
    `,
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 520, height: 820 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.goto('http://localhost');
  await page.evaluate((sources) => {
    window.modelSources = sources;
  }, sources);
  await mount(page);
  const value = page.getByLabel('Component value', { exact: true });
  const spice = page.getByRole('tab', { name: 'SPICE', exact: true });
  const general = page.getByRole('tab', { name: 'General', exact: true });
  await value.waitFor();
  assert.equal(await value.inputValue(), '5');
  await spice.click();
  assert.equal(await page.getByLabel('Params', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Device', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Pins', { exact: true }).count(), 0);
  await general.click();
  const state = () => page.evaluate(() => window.valueState);
  const original = await state();
  await value.focus();
  await value.press('Tab');
  assert.deepEqual(await state(), original, 'unchanged blur stays clean');
  await value.fill('22');
  await value.press('Enter');
  let edited = await state();
  assert.equal(edited.commits, 1);
  const part = JSON.parse(edited.source).schematic.components.find((p) => p.reference === 'R1');
  assert.equal(part.value, '22');
  assert.equal(part.simulation.valueFormat, 'r=${VALUE}');
  assert.equal(part.fields['Sim.Params'], undefined);
  await page.getByRole('button', { name: 'Reopen', exact: true }).click();
  assert.equal(await value.inputValue(), '22');
  assert.equal((await state()).commits, 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await value.inputValue(), '5');
  assert.deepEqual(await state(), original);
  await value.fill('r=22');
  await value.press('Enter');
  await page.getByRole('alert').waitFor();
  assert.deepEqual(await state(), original);
  await value.press('Escape');
  assert.equal(await value.inputValue(), '5');
  await page.screenshot({ path: `${uiOutput}/simulation-value.png` });
  await page.getByRole('button', { name: 'Pulse', exact: true }).click();
  await spice.click();
  const pulsed = page.getByLabel('Pulsed voltage (V)', { exact: true });
  await pulsed.waitFor();
  assert.equal(Number(await pulsed.inputValue()), 15);
  await general.click();
  assert.equal(await value.isEditable(), false, 'The source has one editable parameter owner.');
  await spice.click();
  const pulseOriginal = await state();
  await pulsed.fill('10');
  await pulsed.press('Enter');
  assert.ok((await state()).source.includes('y2=10'));
  assert.equal((await state()).commits, 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await state(), pulseOriginal);
  const period = page.getByLabel('Period (s)', { exact: true });
  const initialPeriod = await period.inputValue();
  await period.fill('0');
  await period.press('Enter');
  await page.getByRole('alert').waitFor();
  assert.deepEqual(await state(), pulseOriginal);
  assert.equal(Number(await period.inputValue()), 0);
  await period.press('Escape');
  await spice.focus();
  assert.equal(await period.inputValue(), initialPeriod);
  await page.screenshot({ path: `${uiOutput}/simulation-source-pulse.png` });
  await page.getByRole('button', { name: 'DC source', exact: true }).click();
  await spice.click();
  const voltage = page.getByLabel('Voltage (V)', { exact: true });
  assert.equal(Number(await voltage.inputValue()), 24);
  assert.equal(await page.getByLabel('Type', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Device', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Pins', { exact: true }).count(), 0);
  const dcOriginal = await state();
  await voltage.focus();
  await voltage.press('Tab');
  assert.deepEqual(await state(), dcOriginal);
  await voltage.dispatchEvent('compositionstart');
  await voltage.fill('18');
  await voltage.press('Enter');
  assert.deepEqual(await state(), dcOriginal);
  await voltage.dispatchEvent('compositionend');
  await voltage.press('Enter');
  assert.equal((await state()).commits, 1);
  await page.getByRole('button', { name: 'Reopen', exact: true }).click();
  assert.equal(Number(await voltage.inputValue()), 18);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await state(), dcOriginal);
  await page.screenshot({ path: `${uiOutput}/simulation-source-dc.png` });
  assert.deepEqual(errors, []);
  console.log(
    'Single value editing, editable DC/PULSE source parameters, no-op blur, reopen, undo, invalid drafts and IME passed.',
  );
} finally {
  await browser.close();
}
