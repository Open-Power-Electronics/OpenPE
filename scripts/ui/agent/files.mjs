// Real conversation session, local PDF reader and authenticated service. No Electron or provider.
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { startServer } from '../../../server/index.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const directory = await createCheckOutput(import.meta.url);
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import React,{useState} from 'react'; import {createRoot} from 'react-dom/client';
      import ConversationSession from './components/agent/ConversationSession';
      import {emptyCircuit} from './lib/circuit';
      import {createSession} from './lib/agent/chat-sessions';
      const doc=emptyCircuit(), getDesign=()=>({doc}), noop=()=>{};
      function Fixture(){
        const [sessions,setSessions]=useState(()=>[createSession()]);
        return <ConversationSession active session={sessions[0]} setSessions={setSessions}
          getDesign={getDesign} agents={[{id:'codex',available:true}]} provider="codex" effort="low"
          setEffort={noop} approvalMode="review" setApprovalMode={noop} model="fixture-model"
          setModel={noop} onSettings={noop} onApply={()=>false} onRunningChange={noop}/>;
      }
      createRoot(document.querySelector('main')).render(<Fixture/>);
    `,
  },
  bundle: true,
  write: false,
  outdir: directory,
  platform: 'browser',
  jsx: 'automatic',
});
const requests = [];
const service = await startServer({
  dataDir: await mkdtemp(directory + '/profile-'),
  modelLister: async () => ({
    models: [{ id: 'fixture-model', label: 'Fixture model', efforts: ['low'] }],
    defaultModel: 'fixture-model',
  }),
  agentRunner: async (_provider, request, _cwd, emit) => {
    requests.push(request);
    emit({ type: 'text', text: 'Received the selected files.' });
    return { outcome: 'completed' };
  },
});
let browser;
try {
  browser = await chromium.launch({
    channel:
      process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 420, height: 720 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<p>Measured voltage ripple at R1</p>');
  const pdf = await page.pdf();
  const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 50 } });
  await page.setContent('<div style="width:60px;height:60px;background:green"></div>');
  const scan = await page.pdf({ printBackground: true });
  await page.route(service.base + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<main></main>' }),
  );
  await page.route(service.base + '/agents/*.svg', async (route) => {
    const name = new URL(route.request().url()).pathname;
    assert.match(name, /^\/agents\/[\w.-]+\.svg$/);
    return route.fulfill({ contentType: 'image/svg+xml', body: await readFile('public' + name) });
  });
  await page.goto(service.base + '/');
  await page.evaluate(
    (connection) => {
      window.openpe = { connection: async () => connection };
    },
    { base: service.base, token: service.token },
  );
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({ content: 'main,.chat-panel{height:100vh}' });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const picker = page.locator('input[type=file]');
  const pending = page.locator('.annotation-attachments-pending');
  const paper = { name: 'measurements.pdf', mimeType: 'application/pdf', buffer: pdf };
  await picker.setInputFiles({ ...paper, buffer: scan });
  await page.getByRole('alert').filter({ hasText: 'No selectable text' }).waitFor();
  assert.equal(await pending.count(), 0);
  await picker.setInputFiles([
    paper,
    { name: 'scope.png', mimeType: 'image/png', buffer: picture },
  ]);
  await pending.getByRole('button', { name: 'Preview measurements.pdf' }).click();
  const dialog = page.getByRole('dialog', { name: 'File preview' });
  assert.match(await dialog.getByRole('region').textContent(), /Measured voltage ripple at R1/);
  await dialog.screenshot({ path: directory + '/pdf-text.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(requests.length, 0);
  await page
    .getByRole('textbox', { name: 'Message your agent' })
    .fill('Compare the measurements with the schematic.');
  await page
    .locator('.composer-stack')
    .screenshot({ path: directory + '/ready.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByText('Received the selected files.').waitFor();
  assert.equal(requests.length, 1);
  const [document, image] = requests[0].files;
  assert.equal(document.kind, 'pdf-text');
  assert.match(document.text, /Measured voltage ripple at R1/);
  assert.match(image.image.dataUrl, /^data:image\/png;base64,/);
  assert.equal(await pending.count(), 0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await pending.getByRole('button', { name: 'Preview scope.png' }).waitFor();
  assert.equal(await pending.locator('.agent-file-row').count(), 2);
  assert.deepEqual(errors, []);
  console.log(
    'Agent files passed: local PDF extraction, scan rejection, preview, explicit submission and Edit.',
  );
} finally {
  await browser?.close();
  await service.close();
}
