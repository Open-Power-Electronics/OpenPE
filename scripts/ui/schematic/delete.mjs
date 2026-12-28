import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { mountSchematicFixture } from '../../test-support/renderer.mjs';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { readNativeProject } from '../../source-editor-test-helpers.mjs';
import { checkComponentDeletePlacement } from '../../test-support/schematic-properties.mjs';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Real workspace, recovered proposal and mocked services; no providers or Electron.
const { createPart, emptyCircuit, pinPositions, uid } = await tsImport(
  '../../../lib/circuit.ts',
  import.meta.url,
);
const { createProject, parseProject, serializeProject } = await tsImport(
  '../../../lib/project/model.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport(
  '../../../lib/workspace-state.ts',
  import.meta.url,
);
const d = emptyCircuit();
d.parts.push(createPart(d, 'R', 25.4, 25.4), createPart(d, 'C', 76.2, 25.4));
for (const part of d.parts) part.rotation = 180;
const [a, b] = d.parts.map((p) => pinPositions(p, d.libraries[p.libId])[0]);
d.wires = [
  { id: uid(), a, b: { x: a.x, y: 50.8 } },
  { id: uid(), a: { x: a.x, y: 50.8 }, b: { x: b.x, y: 50.8 } },
  { id: uid(), a: { x: b.x, y: 50.8 }, b },
];
d.labels.push({ id: uid(), x: 50.8, y: 50.8, text: 'LEAD' });
const project = createProject(d);
project.extensions.note = { retained: true };
const source = serializeProject(project);
let baseline;
const proposal = 'Remove R1.\n\n```openpe\n[{"type":"removePart","ref":"R1"}]\n```';
const plugins = bundledWorkbenchCatalog();
const state = {
  version: 2,
  documents: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'delete.kicad_pro',
      sessions: [
        {
          id: 'delete-session',
          messages: [{ id: 'proposal', role: 'assistant', text: proposal, outcome: 'completed' }],
          draft: '',
        },
      ],
      activeSessionId: 'delete-session',
    },
  ],
  activeDocumentId: '00000000-0000-4000-8000-000000000001',
  ...defaultAgentPreferences,
};
const shots = await mkdtemp(`${uiOutput}/run-`);
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  const recovery = await mountSchematicFixture(page, { state, plugins });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const canvas = page.getByTestId('schematic-canvas');
  await canvas.waitFor().catch(async (error) => {
    console.error(errors, await page.locator('body').innerText());
    await page.screenshot({ path: shots + '/startup-failure.png' });
    throw error;
  });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="schematic-canvas"]')?.viewBox.baseVal.x !== 0,
  );
  async function currentProject() {
    await button('Source').click();
    const current = await readNativeProject(page).catch(async (error) => {
      console.error(errors, await page.locator('body').innerText());
      await page.screenshot({ path: shots + '/source-failure.png' });
      throw error;
    });
    // Private provenance is asserted at the explicit recovery IPC boundary.
    assert.deepEqual(parseProject(recovery().documents[0].source).extensions, project.extensions);
    await button('Schematic').click();
    await canvas.waitFor();
    return current;
  }
  baseline ??= await currentProject();
  async function checkDeleteFooter(name) {
    const inspector = page.getByRole('complementary', { name: 'Object properties', exact: true });
    await inspector.getByRole('button', { name: 'Delete object', exact: true }).waitFor();
    assert.equal(
      await inspector.evaluate((el) => {
        const footer = el.querySelector('.inspector-footer').getBoundingClientRect();
        const action = el.querySelector('.property-delete-action').getBoundingClientRect();
        const body = el.querySelector('.inspector-body').getBoundingClientRect();
        const panel = el.getBoundingClientRect();
        return (
          Math.abs(panel.bottom - footer.bottom) < 1 &&
          Math.abs(footer.right - action.right - 12) < 1 &&
          Math.abs(footer.bottom - action.bottom - 6) < 1 &&
          body.bottom <= footer.top + 1
        );
      }),
      true,
      'Deletion stays at the panel bottom right, outside the scrolling fields.',
    );
    const before = await inspector
      .getByRole('button', { name: 'Delete object', exact: true })
      .boundingBox();
    await inspector.locator('.inspector-body').evaluate((el) => (el.scrollTop = el.scrollHeight));
    assert.deepEqual(
      await inspector.getByRole('button', { name: 'Delete object', exact: true }).boundingBox(),
      before,
      'Scrolling fields retains the deletion button position.',
    );
    await page.screenshot({ path: shots + '/' + name + '-footer.png' });
  }
  await page.getByTestId('label-LEAD').click();
  await checkDeleteFooter('label');
  await page.getByTestId('part-R1').click();
  await page.keyboard.press('Delete');
  const manual = await currentProject();
  assert.deepEqual(
    manual.schematic.parts.map((p) => p.ref),
    ['C1'],
  );
  assert.deepEqual(manual.schematic.wires, []);
  assert.deepEqual(manual.schematic.labels, []);
  await button('Undo').click();
  assert.deepEqual(
    await currentProject(),
    baseline,
    'one undo restores the part and complete wire route',
  );
  await button('Redo').click();
  assert.deepEqual(await currentProject(), manual);
  await button('Undo').click();
  assert.deepEqual(await currentProject(), baseline);

  await page.getByTestId('part-R1').click();
  await checkComponentDeletePlacement(
    page.getByRole('complementary', { name: 'Object properties', exact: true }),
  );
  await page.screenshot({ path: shots + '/component-actions.png' });
  await button('Delete object').click();
  assert.deepEqual(await currentProject(), manual, 'Properties deletion uses the same cleanup');
  await button('Undo').click();
  assert.deepEqual(await currentProject(), baseline);

  await button('Apply to schematic').click();
  assert.deepEqual(
    await currentProject(),
    manual,
    'applying an Agent removal matches manual deletion',
  );
  await button('Undo').click();
  assert.deepEqual(
    await currentProject(),
    baseline,
    'Agent deletion is also one whole-project undo',
  );
  await button('Redo').click();
  assert.deepEqual(await currentProject(), manual);
  await page.screenshot({ path: shots + '/agent-deletion.png' });
  assert.deepEqual(errors, []);
  console.log(
    'Component deletion: Delete key, Properties and Agent proposal remove the same complete leads and orphan labels; native whole-project undo/redo passed.',
  );
} finally {
  await browser.close();
}
