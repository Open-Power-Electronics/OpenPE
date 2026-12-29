// Opt in to real manufacturer traffic, Electron and the bundled solver.
// Only the native file chooser is automated. Each profile and design is new.
import { createProjectSpiceStore } from '../../server/project/spice-files.mjs';
import { findSimulationResult } from '../../plugins/spice-simulation/host/spice.mjs';
import { readCachedModelLibrary } from '../../server/project/model-files.mjs';
import { tsImport } from 'tsx/esm/api';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createTestOutput } from '../test-support/output.mjs';
import { desktopTestPage, launchDesktopTest } from '../test-support/electron-launch.mjs';
import sources from '../../plugins/spice-simulation/resources/model-sources.json' with { type: 'json' };
import entries from '../../plugins/spice-simulation/resources/reviewed-libraries.json' with { type: 'json' };
const { switchingStageFixture } = await tsImport(
  '../../tests/fixtures/switching-stage.ts',
  import.meta.url,
);
const { buildSpiceDeck, spiceCircuitForPages } = await tsImport(
  '../../plugins/spice-simulation/domain/spice.ts',
  import.meta.url,
);
const {
  projectNativeFiles,
  createProject,
  projectFromNativeFiles,
  parseProject,
  projectSchematicPages,
} = await tsImport('../../lib/project/model.ts', import.meta.url);
const { partFields, resolveSymbol } = await tsImport(
  '../../lib/library/catalog.ts',
  import.meta.url,
);
const { val, parseSExpr, children } = await tsImport('../../lib/kicad/sexpr.ts', import.meta.url);
const { parseCircuit } = await tsImport('../../lib/circuit.ts', import.meta.url);
const base = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const [optIn, ...selected] = process.argv.slice(2);
if (optIn !== '--live' || selected.some((key) => !sources.some(({ value }) => value === key)))
  throw new Error(
    'Use --live with optional manufacturer IDs: ' + sources.map(({ value }) => value).join(', '),
  );
const parent = await createTestOutput('test-results/e2e', base);
const root = await fs.mkdtemp(path.join(parent, 'spice-live-'));
console.log('Run', root);
const getPart = ({ value, example }) =>
  ({ wurth: '7447713015', st: 'STPS5L60', coilcraft: 'XAL4030-332' })[value] ?? example;
const { simulationModelReferenceForFile } = await tsImport(
  '../../lib/simulation/models.ts',
  import.meta.url,
);
const ti = { ...simulationModelReferenceForFile('models/LM5001.lib'), name: 'LM5001_TRANS' };
const results = [];
const writeResults = () =>
  fs.writeFile(path.join(root, 'result.json'), JSON.stringify(results, null, 2));
async function makeProject(source, part, design, ref) {
  let project,
    stem = 'test-' + source;
  if (source === 'ti') {
    stem = 'lm5001-soic8-boost';
    const files = await Promise.all(
      ['kicad_pro', 'kicad_sch', 'kicad_pcb'].map(async (suffix) => {
        const name = stem + '.' + suffix;
        return {
          name,
          source: await fs.readFile(path.join(base, 'examples/references', stem, name), 'utf8'),
        };
      }),
    );
    project = structuredClone(projectFromNativeFiles({ entry: stem + '.kicad_pro', files }));
    delete project.simulationModels;
    const chip = project.schematic.parts.find((p) => p.ref === ref);
    chip.raw = chip.raw.filter(
      (v) => !Array.isArray(v) || v[0] !== 'property' || !val(v).startsWith('Sim.'),
    );
    if (chip.fields)
      for (const k of Object.keys(chip.fields)) if (k.startsWith('Sim.')) delete chip.fields[k];
  } else if (source === 'microchip') {
    const { followerFixture } = await tsImport(
      '../../tests/fixtures/spice-follower.ts',
      import.meta.url,
    );
    const ns = 'Amplifier_Operational';
    const symbols = await Promise.all(
      ['MCP6001-OT', 'MCP6L91T-EOT'].map(async (name) => {
        const file = path.join(
          base,
          'resources/kicad/10.0.0/symbols',
          ns + '.kicad_symdir',
          name + '.kicad_sym',
        );
        return children(parseSExpr(await fs.readFile(file, 'utf8')), 'symbol')[0];
      }),
    );
    project = createProject(followerFixture(resolveSymbol(symbols, 'MCP6001-OT', ns)));
  } else {
    const circuit = switchingStageFixture();
    const small = ref === 'L1';
    for (const p of circuit.parts) {
      if (p.ref === ref) p.value = part;
      else if (p.ref === 'R1') p.value = small ? '10' : '100';
      else if (p.ref === 'L1') p.value = '330uH';
      else if (p.ref === 'C2') p.value = small ? '470nF' : '100nF';
      else if (p.ref === 'J1') p.value = 'VIN';
      else if (p.ref === 'J2') p.value = 'VOUT';
    }
    project = createProject(circuit);
  }
  const native = projectNativeFiles(project, stem + '.kicad_pro');
  await fs.mkdir(design);
  for (const file of native.files) {
    assert.equal(path.basename(file.name), file.name);
    await fs.writeFile(path.join(design, file.name), file.source);
  }
  const component = projectFromNativeFiles(native).schematic.parts.find((p) => p.ref === ref);
  assert.ok(component);
  assert.equal(partFields(component)['Sim.Name'], undefined);
  return {
    file: path.join(design, native.entry),
    schematic: path.join(design, stem + '.kicad_sch'),
    id: component.id,
  };
}
async function withProject(dir, file, model, operate) {
  const profile = path.join(dir, model ? 'offline' : 'profile');
  const app = await launchDesktopTest(profile);
  let page;
  const shot = async (name) =>
    page.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled', scale: 'css' });
  try {
    page = await desktopTestPage(app);
    page.setDefaultTimeout(45000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    if (model)
      page.on('request', (req) => {
        const route = new URL(req.url()).pathname;
        if (
          route.startsWith('/api/simulation/') &&
          (/-model(-search)?$/.test(route) || route.endsWith('/transient'))
        )
          errors.push(route);
      });
    const button = (name, root = page) => root.getByRole('button', { name, exact: true });
    await app.evaluate(
      ({ dialog, BrowserWindow, session }, { file, model }) => {
        globalThis.spiceTest = { attempts: 0, picked: 0 };
        if (model)
          session.defaultSession.webRequest.onBeforeRequest(
            { urls: ['https://*/*'] },
            (_details, done) => {
              globalThis.spiceTest.attempts++;
              done({ cancel: true });
            },
          );
        let opened = false;
        dialog.showOpenDialog = async (_owner, options) => {
          if (!opened) {
            opened = true;
            return { canceled: false, filePaths: [file] };
          }
          if (!model || options.title !== 'Choose SPICE model')
            throw new Error('Unexpected file request');
          globalThis.spiceTest.picked++;
          return { canceled: false, filePaths: [model] };
        };
        BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
      },
      { file, model },
    );
    await page.getByRole('region', { name: 'Welcome to OpenPE' }).waitFor();
    await button('Open project').click();
    const canvas = page.getByTestId('schematic-canvas');
    await canvas.waitFor();
    await operate({ page, button, canvas, shot, profile });
    assert.deepEqual(await app.evaluate(() => globalThis.spiceTest), {
      attempts: 0,
      picked: model ? 1 : 0,
    });
    assert.deepEqual(errors, []);
  } catch (e) {
    if (page) await shot(model ? 'offline-error' : 'error').catch(() => {});
    // A failed check may have an unsaved draft in its own disposable profile.
    await app
      .evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.destroy();
      })
      .catch(() => {});
    throw e;
  } finally {
    await app.close();
  }
}

async function verifySaved(design, schematic, ref, source, entry) {
  const component = parseCircuit(await fs.readFile(schematic, 'utf8')).parts.find(
    (p) => p.ref === ref,
  );
  const fields = partFields(component);
  assert.equal(fields['Sim.Library'], source === 'ti' ? 'TI:' + entry.id : entry.file);
  assert.equal(fields['Sim.Name'], entry.name);
  const pinText =
    source === 'ti'
      ? '1=1 2=2 3=3 4=4 5=5 6=6 7=7 8=8'
      : entry.pins
          .map((n, i) => n + '=' + (entry.device === 'SUBCKT' ? i + 1 : entry.terminals[i]))
          .join(' ');
  assert.equal(fields['Sim.Pins'], pinText);
  const bytes = await fs.readFile(path.join(design, entry.file));
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash, entry.sha256);
  return { pins: pinText, sha256: hash, bytes: bytes.length };
}
async function testVendor(vendor, record) {
  const { value: source, label } = vendor;
  const part = record.part;
  const entry = source === 'ti' ? ti : entries.find((e) => e.source === source);
  const dir = path.join(root, source),
    design = path.join(dir, 'design');
  const ref =
    { ti: 'U1', wurth: 'L1', st: 'D1', coilcraft: 'L1', nexperia: 'D1', microchip: 'U1' }[source] ??
    'Q1';
  await fs.mkdir(dir);
  const { file, schematic, id } = await makeProject(source, part, design, ref);
  await withProject(dir, file, null, async ({ page, button, canvas, shot, profile }) => {
    record.stage = 'search';
    const toolbar = page.getByRole('group', { name: 'Schematic tools', exact: true });
    const download = button('Download SPICE models', toolbar);
    await download.waitFor();
    assert.equal(
      await download.evaluate((el) => el.previousElementSibling?.getAttribute('aria-label')),
      'Add component',
    );
    if (source === 'ti') {
      await toolbar.screenshot({ path: path.join(dir, 'toolbar.png'), scale: 'css' });
      await shot('workbench');
    }
    await download.click();
    const dlg = page.getByRole('dialog', { name: 'Download SPICE models' });
    const query = dlg.getByRole('searchbox');
    const vendors = dlg.getByRole('group', { name: 'Manufacturers' });
    await button(label, vendors).click();
    await query.fill(part);
    const get = async (action, download = false) => {
      const resource = '/api/simulation/' + source + '-model' + (download ? '' : '-search');
      const [response] = await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === resource, { timeout: 75000 }),
        action(),
      ]);
      const packet = await response.json();
      if (packet.error) throw Error(packet.error);
      return packet;
    };
    const catalog = await get(() => button('Search', dlg).click());
    record.matches = catalog.models.map((m) => m.filename ?? m.archive);
    assert.ok(catalog.models.length, 'No model search results');
    await dlg.getByRole('radio').first().waitFor();
    const rows = dlg.locator('.spice-model-browser-result');
    record.displayNames = await rows.locator('strong').allTextContents();
    assert.equal(record.displayNames.length, catalog.models.length);
    assert.equal(await rows.locator('span:not(.spice-model-status)').count(), 0);
    assert.ok(record.displayNames.every((name) => name.trim()));
    if (!entry) {
      assert.ok(
        catalog.models.every((m) => m.website),
        'Unexpected direct download for review-only results',
      );
      const index = catalog.models.findIndex((m) => m.website);
      assert.ok(index >= 0);
      await dlg.getByRole('radio').nth(index).check();
      await button('Review', dlg).waitFor();
      assert.equal(await button('Download', dlg).count(), 0);
      await shot('review');
      record.stage = 'license';
      return;
    }
    const index = catalog.models.findIndex(
      (m) =>
        !m.website &&
        m.encryption !== 'encrypted' &&
        (source !== 'ti' || m.modelId === entry.id) &&
        (source !== 'onsemi' || m.filename === '2n7000.rev0.lib'),
    );
    assert.ok(index >= 0);
    record.package = catalog.models[index].filename ?? catalog.models[index].archive;
    await dlg.getByRole('radio').nth(index).check();
    await shot('search');
    record.stage = 'download';
    const packet = await get(() => button('Download', dlg).click(), true);
    const library = packet.libraries.find((x) => x.path === entry.file);
    assert.ok(
      library,
      'Reviewed library absent from ' +
        packet.libraries.map((x) => x.path.split('/').at(-1)).join(', '),
    );
    assert.ok(
      library.models.some((x) => x.name === entry.name),
      'Model not in downloaded file',
    );
    record.library = entry.file;
    record.declaration = entry.name;
    record.declarations = library.models.length;
    await dlg.getByText('Added to local library').waitFor();
    assert.equal(await dlg.locator('.spice-model-summary').innerText(), 'Added to local library');
    await shot('download');
    await button('Done', dlg).click();
    await dlg.waitFor({ state: 'detached' });
    console.log(source, 'downloaded', library.path);
    record.stage = 'select';
    const target = canvas.locator('[data-selection-id="' + id + '"]').first();
    await target.dblclick({ force: true });
    const tab = page.getByRole('tab', { name: 'SPICE', exact: true });
    await tab.click();
    const panel = page.getByRole('tabpanel', { name: 'SPICE', exact: true });
    assert.equal(await panel.locator('small').count(), 0);
    await button('Create SPICE model file with Agent', panel).waitFor();
    await button('Browse SPICE models', panel).click();
    const chooser = page.getByRole('dialog', { name: 'Choose local SPICE model' });
    await button('Browse', chooser).waitFor();
    await chooser.getByRole('combobox', { name: 'Local model library' }).click();
    await page
      .getByRole('option')
      .filter({ hasText: path.basename(entry.file) })
      .first()
      .click();
    const search = chooser.getByRole('searchbox', { name: 'Filter model names' });
    await search.fill(entry.name);
    assert.ok(
      (await search.locator('..').boundingBox()).height <= 46,
      'Unexpectedly stretched search field',
    );
    const row = chooser
      .locator('label')
      .filter({ has: page.getByText(entry.name, { exact: true }) });
    await row.getByRole('radio').check();
    await shot('selection');
    await button('Apply', chooser).click();
    await chooser.waitFor({ state: 'detached' });
    if (await button('Apply model', panel).isVisible()) {
      throw Error('Unexpected ambiguous terminals for reviewed model ' + entry.name);
    }
    await panel
      .getByRole('combobox', { name: 'Simulation model' })
      .getByText(entry.name, { exact: true })
      .waitFor();
    await shot('bound');
    const builtin = { Q1: 'Switch', D1: 'Diode', L1: 'ngspice L' }[ref];
    if (builtin) {
      const select = panel.getByRole('combobox', { name: 'Simulation model' });
      for (const name of [builtin, entry.name]) {
        await select.click();
        await page.getByRole('option', { name, exact: true }).click();
        await select.getByText(name, { exact: true }).waitFor();
      }
      record.builtin = builtin;
    }
    console.log(source, 'bound', entry.name);
    record.stage = 'save';
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
    await page.locator('.project-navigation .dirty-dot').waitFor({ state: 'detached' });
    await fs.stat(path.join(design, entry.file));
    console.log(source, 'saved');
    record.stage = 'run';
    await button('SPICE').click();
    const settings = page.getByRole('region', { name: 'Simulation settings' });
    await settings.waitFor();
    const change = async (name, value) => {
      const field = settings.getByLabel(name, { exact: true });
      await field.fill(value);
      await field.blur();
    };
    const small = ref === 'L1',
      stop = source === 'ti' ? 0.45 : source === 'microchip' ? 0.12 : small ? 0.06 : 0.3;
    if (!['ti', 'microchip'].includes(source)) {
      await change('Input voltage (V)', '3.3');
      await change('PWM frequency (kHz)', small ? '1000' : '200');
      await change('Max. time step (µs)', small ? '0.005' : '0.05');
    }
    await change('Duration (ms)', String(stop));
    const run = button('Run', settings);
    await run.waitFor();
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="Run"]')?.disabled,
      undefined,
      { timeout: 75000 },
    );
    await shot('settings');
    const [http] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === '/api/simulation/transient', {
        timeout: 35000,
      }),
      run.click(),
    ]);
    await http.finished();
    const issue = settings.getByRole('alert');
    const modelText = settings.getByText(entry.file, { exact: true });
    await issue.or(modelText).first().waitFor({ timeout: 30000 });
    if (await issue.isVisible()) throw new Error(await issue.innerText());
    await modelText.waitFor();
    const { source: projectText, config } = http.request().postDataJSON();
    const deck = buildSpiceDeck(
      spiceCircuitForPages(projectSchematicPages(parseProject(projectText))),
      config,
    );
    assert.ok(deck.modelId === entry.id || deck.modelIds?.includes(entry.id));
    const result = await findSimulationResult(
      deck,
      new AbortController().signal,
      async (id) => {
        assert.equal(id, entry.id);
        return readCachedModelLibrary(profile, entry.file);
      },
      undefined,
      createProjectSpiceStore(() => file),
    );
    assert.ok(result, 'Saved waveform failed validation');
    assert.ok(result.time?.length > 5);
    assert.ok(result.time.every((t, i) => Number.isFinite(t) && (!i || t > result.time[i - 1])));
    assert.ok(Math.abs(result.time.at(-1) - stop * 0.001) <= stop * 1e-10);
    assert.ok(result.traces.length > 1);
    assert.ok(
      result.traces.every(
        (t) => t.values.length === result.time.length && t.values.every(Number.isFinite),
      ),
    );
    const trace =
      source === 'ti' ? result.traces.find((t) => t.label === 'V(VOUT)') : result.traces[0];
    const voltage = trace.values;
    const min = voltage.reduce((a, b) => Math.min(a, b), Infinity),
      max = voltage.reduce((a, b) => Math.max(a, b), -Infinity);
    assert.ok(max - min > 0.01, 'Missing output signal');
    if (source === 'microchip')
      assert.ok(
        Math.abs(min - 0.5) < 0.01 && Math.abs(max - 2.5) < 0.01,
        'Follower did not track the input',
      );
    else if (source === 'ti')
      assert.ok(voltage.at(-1) > 24 && voltage.at(-1) < 50, 'Missing boost output');
    else assert.ok(voltage.at(-1) > 0 && voltage.at(-1) < 3.3, 'Unexpected Buck output');
    record.run = {
      solver: result.version,
      samples: result.time.length,
      stopMs: stop,
      traces: result.traces.length,
      output: trace.label,
      min,
      max,
      final: voltage.at(-1),
    };
    console.log(source, JSON.stringify(record.run));
    await settings.getByText(path.basename(entry.file), { exact: false }).first().waitFor();
    await shot('result');
    record.stage = 'persist';
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
    await page.locator('.project-navigation .dirty-dot').waitFor({ state: 'detached' });
  });
  if (!entry) {
    assert.ok(['adi', 'toshiba'].includes(source) && record.stage === 'license');
    return;
  }
  record.stage = 'verify';
  // Release Windows file locks before checking the actual bytes on disk.
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.ok(Object.values(saved.text_variables).some((s) => s.includes(entry.file)));
  Object.assign(record, await verifySaved(design, schematic, ref, source, entry));
  record.stage = 'offline';
  await withProject(
    dir,
    file,
    path.join(design, entry.file),
    async ({ page, button, canvas, shot }) => {
      await button('SPICE').click();
      const settings = page.getByRole('region', { name: 'Simulation settings' });
      await settings.getByText('Saved result loaded').waitFor();
      await settings.getByText(entry.file, { exact: true }).waitFor();
      await shot('reopened');
      record.restored = true;
      const probe = source === 'ti' ? 'L1' : ref;
      await page.getByTestId('symbol-hit-' + probe).click({ force: true });
      const traces = page.getByRole('region', { name: 'Simulation waveforms' });
      await traces
        .getByRole('slider', { name: /cursor A$/ })
        .first()
        .waitFor();
      await shot('waveform');
      record.probe = probe;
      await button('Close simulation settings').click();
      await canvas
        .locator('[data-selection-id="' + id + '"]')
        .first()
        .dblclick({ force: true });
      await page.getByRole('tab', { name: 'SPICE', exact: true }).click();
      const panel = page.getByRole('tabpanel', { name: 'SPICE', exact: true });
      const selectedModel = panel.getByRole('combobox', { name: 'Simulation model' });
      await selectedModel.getByText(entry.name, { exact: true }).waitFor();
      await button('Browse SPICE models', panel).click();
      const chooser = page.getByRole('dialog', { name: 'Choose local SPICE model' });
      await chooser.getByText('Your local library is empty').waitFor();
      await button('Browse', chooser).click();
      await chooser.waitFor({ state: 'detached' });
      await page.waitForFunction(
        () => !document.querySelector('[aria-label="Browse SPICE models"]')?.disabled,
      );
      await selectedModel.getByText(entry.name, { exact: true }).waitFor();
      assert.equal(await panel.locator('[role="alert"]').count(), 0);

      await shot('browse');
    },
  );
  record.browsed = true;
  record.stage = 'passed';
  console.log(source, 'verified', record.pins, record.bytes);
}
for (const vendor of sources) {
  if (selected.length && !selected.includes(vendor.value)) continue;
  const entry = { source: vendor.value, part: getPart(vendor), stage: 'open' };
  results.push(entry);
  console.log('Starting', entry.source, entry.part);
  try {
    await testVendor(vendor, entry);
  } catch (e) {
    entry.error = e.message.slice(0, 570);
    console.error(entry.source, entry.stage, e.stack.slice(0, 880));
    process.exitCode = 1;
  }
  await writeResults();
}
