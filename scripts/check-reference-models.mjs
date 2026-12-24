import portable from '../server/portable-example-assets.mjs';
import { verifyGraphicsContexts } from './webgpu-test-helpers.mjs';
import { modelReferenceKey, resolveExampleModelRelative } from '../server/library-format.mjs';
import { observeEditingBackend } from './model-viewport-test-helpers.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nativeProject from '../electron/native-project.cjs';
import { createLibraryService, createStepParserPool } from '../server/libraries.mjs';
import { modelCadFromProject, modelCadRequiresPreparation } from '../server/model-cad-format.mjs';
import { createModelCadPreviewService } from '../server/model-cad-kernel.mjs';

const studio = process.argv.includes('--studio');
if (studio && !process.argv.includes('--render')) throw Error('--studio requires --render.');

async function verifyStudio(page, entry) {
  const host = page.locator('.pcb-model-canvas');
  const canvas = host.locator('canvas');
  const base = 'test-results/reference-object/' + entry.id;
  const toggle = page.getByRole('button', { name: 'Render', exact: true });
  const editing = await canvas.screenshot({ path: base + '-edit.png' });
  const before = await canvas.evaluate((node) => window.modelGPUProbe.inspect(node));
  await toggle.evaluate((element) => {
    const host = document.querySelector('.pcb-model-canvas');
    element.addEventListener(
      'click',
      (event) => {
        const record = (window.studioTimes = {});
        const observer = new MutationObserver(() => {
          if (host.dataset.renderMode !== 'studio') return;
          const ms = performance.now() - event.timeStamp;
          record.preview ??= ms;
          if (Number(host.dataset.renderSamples) > 0) record.firstSample ??= ms;
          if (Number(host.dataset.renderSamples) === Number(host.dataset.renderTarget)) {
            record.complete = ms;
            observer.disconnect();
          }
        });
        observer.observe(host, { attributes: true, attributeFilter: ['data-render-count'] });
      },
      { once: true, capture: true },
    );
  });
  await toggle.click();
  await page.waitForFunction(
    () =>
      window.studioTimes?.complete ||
      document.querySelector(
        '[data-model-render-status][role="alert"],.pcb-object-stage .workbench-operation-notice [role="alert"]',
      ),
    undefined,
    { timeout: 120000 },
  );
  const result = await canvas.evaluate((node) => ({
    ...window.studioTimes,
    ...window.modelGPUProbe.inspect(node),
  }));
  assert.equal(
    result.renderSamples,
    await host.getAttribute('data-render-target'),
    entry.id + ' ' + (await page.locator('[role="alert"]').allTextContents()),
  );
  for (const key of [
    'actual',
    'viewportBackend',
    'presentationBackend',
    'renderPreviewBackend',
    'renderBackend',
  ])
    assert.equal(result[key], 'webgpu', entry.id + ' ' + key);
  assert.equal(result.devices, before.devices);
  assert.equal(result.sameDevice, true);
  assert.ok(
    result.preview > 0 &&
      result.firstSample >= result.preview &&
      result.complete > result.firstSample,
  );
  for (const phase of ['live', 'shadow', 'sample', 'presentation']) {
    const label = 'Assembly ' + phase;
    assert.ok(result.submits[label] > (before.submits[label] ?? 0), entry.id + ' ' + label);
  }
  assert.equal(result.transfers + result.reads + result.readBuffers, 0);
  const completed = await canvas.screenshot({ path: base + '-studio.png' });
  assert.notDeepEqual(completed, editing);
  await toggle.click();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'standard',
  );
  const graphics = await verifyGraphicsContexts(page);
  return { id: entry.id, title: entry.title, ...result, graphics };
}

const manifest = JSON.parse(
  await readFile('resources/example-catalog/footprints/manifest.json', 'utf8'),
);
const emcManifest = JSON.parse(
  await readFile('resources/example-catalog/emc-flyback-assets.json', 'utf8'),
);
// Real service and bounded STEP workers. No desktop, provider or downloads.
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('Example 3D models must load offline.');
};
const service = createLibraryService({ dataDir: '.openpe/reference-model-check' });
const results = new Map();
const details = new Map(),
  renderedModels = new Map();
const key = modelReferenceKey;
try {
  for (const entry of manifest.footprints) {
    const detail = await service.request({ action: 'detail', kind: 'footprints', id: entry.id });
    assert.equal(detail.error, undefined);
    details.set(entry.id, detail);
    const models = detail.models;
    for (const relative of entry.models) {
      const index = models.findIndex((model) => key(model.path) === key(relative));
      assert.ok(index >= 0, `${entry.id}: missing linked model ${relative}`);
      const result = await service.model(entry.id, index);
      assert.ok(result.meshes.length, `${entry.id}: empty model`);
      for (const mesh of result.meshes) {
        assert.ok(mesh.index.array.length > 0);
        assert.ok(mesh.attributes.position.array.every(Number.isFinite));
      }
      results.set(relative, result);
      renderedModels.set(`${entry.id}:${index}`, result);
      console.log(`${entry.id}: ${result.meshes.length} real STEP meshes, offline`);
    }
  }
  assert.equal(results.size, 46);
  console.log('Reference: 46/46 models available and tessellated offline.');
  const emcResults = new Map();
  for (const entry of emcManifest.footprints) {
    const detail = await service.request({ action: 'detail', kind: 'footprints', id: entry.id });
    details.set(entry.id, detail);
    for (const model of entry.models) {
      const relative = resolveExampleModelRelative(Object.keys(emcManifest.models), model.path);
      const index = detail.models.findIndex((candidate) => key(candidate.path) === key(relative));
      assert.ok(index >= 0, `${entry.id}: missing linked model ${relative}`);
      const requestKey = `${entry.id}:${index}`;
      assert.ok(!emcManifest.models[relative].missing, `${relative}: model bytes must be pinned`);
      const result = emcResults.get(relative) ?? (await service.model(entry.id, index));
      assert.ok(result.meshes.length, `${entry.id}: empty model`);
      for (const mesh of result.meshes) {
        assert.ok(mesh.index.array.length > 0);
        assert.ok(mesh.attributes.position.array.every(Number.isFinite));
      }
      emcResults.set(relative, result);
      renderedModels.set(requestKey, result);
      console.log(`${entry.id}: ${result.meshes.length} real STEP meshes, offline`);
    }
  }
  assert.equal(emcResults.size, 30);
  assert.equal(emcResults.get('emc-flyback-demo/M3_8mm_StandOff_Assembly.step').meshes.length, 3);
  // Static enclosure originals remain pinned evidence, never PCB footprint entries.
  const mechanicalParser = createStepParserPool();
  try {
    for (const [relative, entry] of Object.entries(emcManifest.models)) {
      if (emcResults.has(relative)) continue;
      const result = await mechanicalParser.run(
        await readFile(path.join('resources/example-catalog/sources/emc-flyback', entry.file)),
      );
      assert.ok(result.meshes.length, `${relative}: empty pinned mechanical source`);
      emcResults.set(relative, result);
      console.log(
        `${relative}: pinned mechanical source parsed offline, outside footprint catalog`,
      );
    }
  } finally {
    mechanicalParser.close();
  }
  assert.equal(emcResults.size, 32);
  console.log('EMC Flyback: 32/32 models available and tessellated offline.');
  const verified = new Set();
  for (const entry of portable.footprints) {
    const detail = await service.request({ action: 'detail', kind: 'footprints', id: entry.id });
    details.set(entry.id, detail);
    for (const model of entry.models) {
      const index = detail.models.findIndex((item) => key(item.path) === key(model.path));
      assert.ok(index >= 0, model.path);
      const result = await service.model(entry.id, index);
      assert.ok(result.meshes.length, model.path);
      renderedModels.set(entry.id + ':' + index, result);
      verified.add(model.path);
    }
  }
  assert.equal(verified.size, Object.keys(portable.models).length);
  console.log(`Power examples: ${verified.size} unique models available and tessellated offline.`);
  if (process.argv.includes('--render')) {
    const { build } = await import('esbuild');
    const { chromium } = await import('playwright');
    const { mkdir } = await import('node:fs/promises');
    const workerBundle = await build({
      entryPoints: [
        'components/model-board-geometry.worker.ts',
        'components/model-render-images.worker.ts',
        'components/model-render-geometry.worker.ts',
        'lib/model-mesh.worker.ts',
      ],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'esm',
      outdir: 'test-results/reference-object/workers',
    });
    const workers = new Map(
      workerBundle.outputFiles.map((file) => [
        '/' + path.basename(file.path, '.js') + '.ts',
        file.text,
      ]),
    );
    const bundle = await build({
      stdin: {
        contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
        import Preview from './components/PCBModelPreview';
        import {modelCadFromProject} from './lib/model-cad';
        import {panelLegend} from './lib/panel-labels';
        import {pickModelRay} from './lib/model-picking';
        import {Raycaster,Vector3} from 'three';
        window.labelPicking={panelLegend,pickModelRay,Raycaster,Vector3};
        const root=createRoot(document.getElementById('root'));
        window.preview=(project,key,cad=modelCadFromProject(project))=>{window.project=project;window.modelCheckReport=null;root.render(<Preview key={key} board={project.pcb} schematic={project.schematic} modelCad={cad} onModelChecksChange={report=>window.modelCheckReport=report}/>)};`,
        resolveDir: process.cwd(),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      outfile: 'test-results/reference-object/models.js',
      platform: 'browser',
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'location.href' },
      plugins: [
        {
          name: 'inspect-loaded-models',
          setup(plugin) {
            plugin.onLoad({ filter: /[\\/]PCBModelPreview\.tsx$/ }, async (args) => {
              const source = await readFile(args.path, 'utf8');
              const marker = 'const scene = new THREE.Scene();';
              assert.equal(source.split(marker).length, 2);
              return {
                contents: source.replace(
                  marker,
                  `${marker} window.modelScene=scene; window.focusSolid=id=>locateSolid.current(id);`,
                ),
                loader: 'tsx',
                resolveDir: path.dirname(args.path),
              };
            });
          },
        },
      ],
    });
    // Restore Node fetch before launching Playwright. Browser routes can
    // only return data already prepared from the offline catalog.
    globalThis.fetch = originalFetch;
    const browser = await chromium.launch({
      headless: true,
      channel:
        process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    });
    const cad = createModelCadPreviewService();
    const prepared = new Map();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      const backend = await observeEditingBackend(page);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) };
      });
      await page.route('http://localhost/**', async (route) => {
        const url = new URL(route.request().url());
        if (workers.has(url.pathname))
          return route.fulfill({ contentType: 'text/javascript', body: workers.get(url.pathname) });
        if (url.pathname === '/api/model-cad/preview') {
          assert.equal(route.request().method(), 'POST');
          const { object } = route.request().postDataJSON();
          const entry = prepared.get(object.id);
          assert.deepEqual(object, entry?.body, 'Expected a prepared offline example body.');
          return route.fulfill({ json: entry.result });
        }
        if (url.pathname === '/api/libraries/footprints')
          return route.fulfill({ json: details.get(url.searchParams.get('id')) });
        if (url.pathname === '/api/library-model') {
          const requestKey = `${url.searchParams.get('id')}:${url.searchParams.get('index')}`;
          assert.ok(renderedModels.has(requestKey), `Unexpected model request: ${requestKey}`);
          return route.fulfill({
            json: renderedModels.get(requestKey),
          });
        }
        return route.fulfill({
          contentType: 'text/html',
          body: '<div id="root" style="height:100vh"></div>',
        });
      });
      await page.goto('http://localhost');
      for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
        await page.addStyleTag({ content: await readFile(file, 'utf8') });
      for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
        await page.addStyleTag({ content: file.text });
      await page.addScriptTag({
        content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
      });
      const { projectFromNativeFiles, serializeProject } =
        await import('../server/project-format.mjs');
      const projects = JSON.parse(
        await readFile('resources/example-catalog/home-manifest.json', 'utf8'),
      );
      const catalog = [...projects.examples, ...projects.references];
      assert.equal(catalog.length, 16);
      assert.equal(new Set(catalog.map((entry) => entry.id)).size, 16);
      await mkdir('test-results/reference-object', { recursive: true });
      const studioResults = [];
      for (const entry of catalog) {
        const enclosedProject =
          projects.examples.includes(entry) || entry.id === 'dc-electronic-load';
        const project = projectFromNativeFiles(
          await nativeProject.readNativeProject(
            path.resolve(
              projects.sourceRoots[entry.root],
              entry.directory,
              `${entry.file}.kicad_pro`,
            ),
          ),
        );
        const source = serializeProject(project);
        const bodies = modelCadFromProject(project)?.objects ?? [];
        prepared.clear();
        for (const body of bodies) {
          if (modelCadRequiresPreparation(body))
            prepared.set(body.id, { body, result: await cad.preview(body) });
        }
        const linked = [
          ...new Set(bodies.flatMap((body) => (body.footprintId ? [body.footprintId] : []))),
        ];
        const expectedInstances = [];
        const bareSites = [];
        for (const footprint of project.pcb.footprints) {
          const detail = details.get(footprint.libraryId);
          assert.ok(detail, `${footprint.libraryId}: missing checked footprint detail`);
          const assigned = footprint.models ?? (linked.includes(footprint.id) ? [] : detail.models);
          const name = footprint.reference || footprint.libraryId;
          const bare =
            entry.id === 'llc-converter' &&
            (/_DNP(?:_|$)|:(?:TestPoint_|SolderJumper-|dummy_net_line_)/.test(
              footprint.libraryId,
            ) ||
              /^LOGO[1-7]$/.test(footprint.reference));
          if (bare) bareSites.push(footprint.id);
          assert.ok(
            assigned.length || bare || linked.includes(footprint.id),
            `${name}: No model assigned`,
          );
          for (const model of assigned) {
            if (model.hidden) continue;
            const index = detail.models.findIndex(
              (candidate) => key(candidate.path) === key(model.path),
            );
            const requestKey = `${footprint.libraryId}:${index}`;
            assert.ok(index >= 0, `${name}: missing model link`);
            assert.ok(renderedModels.has(requestKey), `${name}: missing converted model`);
            if (!linked.includes(footprint.id)) expectedInstances.push(footprint.id);
          }
        }
        if (entry.id === 'emc-flyback-demo') {
          assert.equal(expectedInstances.length, 83);
          assert.equal(linked.length, 5);
          assert.equal(bodies.length, 33);
        } else if (entry.id === 'llc-converter') {
          assert.equal(linked.length, 5);
          assert.equal(expectedInstances.length, 176);
          assert.equal(bareSites.length, 28);
          assert.equal(bodies.length, 29);
        } else if (enclosedProject && entry.id !== 'pfc-boost-stm32') {
          assert.equal(linked.length, 4);
          assert.equal(expectedInstances.length, project.pcb.footprints.length - linked.length);
          const count = {
            'usb-c-buck-boost': 26,
            'bldc-inverter': 24,
            'battery-balancer': 24,
            'dc-electronic-load': 22,
          };
          assert.equal(bodies.length, count[entry.id], entry.title);
        } else {
          assert.deepEqual(linked, []);
          if (entry.id === 'pfc-boost-stm32') {
            assert.equal(expectedInstances.length, 90);
            assert.equal(bodies.length, 32);
          }
        }
        await page.evaluate(({ project, key }) => window.preview(project, key), {
          project,
          key: entry.id,
        });
        await page.waitForFunction(
          () =>
            document.querySelector('.pcb-model-canvas canvas') &&
            document.querySelector('.pcb-model-canvas')?.dataset.modelImport === 'ready' &&
            !document.querySelector('.pcb-model-status') &&
            window.modelCheckReport?.state === 'ready',
          undefined,
          { timeout: 30000 },
        );
        assert.deepEqual(
          (
            await page.evaluate(() =>
              window.modelCheckReport.issues.map((notice) => notice.message),
            )
          ).sort(),
          [],
          `${entry.title}: ARC findings.`,
        );
        assert.deepEqual(
          await page.evaluate((ids) => {
            const extra = [];
            window.modelScene.traverse((node) => {
              if (ids.includes(node.userData.footprintId)) extra.push(node.userData.footprintId);
            });
            return extra;
          }, linked),
          [],
          'Linked hardware has neither STEP duplicates nor estimates.',
        );
        assert.deepEqual(
          await page.evaluate((ids) => {
            const visible = [];
            window.modelScene.traverseVisible((node) => {
              if (ids.includes(node.userData.footprintId)) visible.push(node.userData.footprintId);
            });
            return visible;
          }, bareSites),
          [],
          'Bare sites have no visible package or estimate.',
        );
        const loadedBodies = await page.evaluate(() => {
          const ids = new Set();
          window.modelScene.traverse((node) => {
            if (node.userData.modelCadPending) throw Error('Unresolved CAD body.');
            if (node.isMesh && node.userData.modelCadId) ids.add(node.userData.modelCadId);
          });
          return [...ids].sort();
        });
        assert.deepEqual(loadedBodies, bodies.map((body) => body.id).sort());
        const loaded = await page.evaluate(() => {
          const instances = [];
          window.modelScene.traverse((object) => {
            if (object.isGroup && object.userData.footprintId)
              instances.push(object.userData.footprintId);
          });
          return instances.sort();
        });
        assert.deepEqual(
          loaded,
          expectedInstances.sort(),
          `${entry.title}: every package without linked CAD reaches the scene once per visible model.`,
        );
        assert.equal(await backend(), 'webgpu');
        await page.screenshot({ path: `test-results/reference-object/${entry.id}.png` });
        if (studio) {
          const result = await verifyStudio(page, entry);
          studioResults.push(result);
          console.log(
            'Render',
            entry.id,
            result.preview.toFixed(1),
            result.complete.toFixed(1),
            'ms',
          );
        }
        const printed = await page.evaluate(() => {
          const labels = [];
          window.modelScene.traverseVisible((node) => {
            if (node.name === 'Terminal labels') labels.push(node.children.length);
          });
          return labels;
        });
        assert.deepEqual(
          printed,
          bodies.filter((body) => body.labels).map(() => 2),
          entry.title,
        );
        if (entry.id === 'dc-electronic-load') {
          assert.equal(printed.length, 1, entry.title + ' has one printed cover');
          const cover = bodies.find((body) => body.labels);
          const missed = await page.evaluate((cover) => {
            const { panelLegend, pickModelRay, Raycaster, Vector3 } = window.labelPicking;
            const panel = window.modelScene.getObjectByName('Terminal labels').parent;
            panel.updateWorldMatrix(true, true);
            const top = cover.size.z / 2;
            const direction = new Vector3(0, 0, -1).transformDirection(panel.matrixWorld);
            // Use each mark's centre and padded corners on the tessellated stock.
            // Printing itself must never intercept a pick or bridge a cut.
            const samples = [
              [0, 0],
              [-1, -1],
              [1, -1],
              [-1, 1],
              [1, 1],
            ];
            return cover.labels.filter((label) => {
              const { width, height } = panelLegend(label);
              return samples.some(([dx, dy]) => {
                const x = label.x + (dx * width) / 2;
                const y = label.y + (dy * height) / 2;
                const origin = panel.localToWorld(new Vector3(x, -y, top + 1));
                const ray = new Raycaster(origin, direction);
                const hit = pickModelRay(panel, ray, { cad: true, components: false }).cad;
                return (
                  hit?.id !== cover.id ||
                  Math.hypot(hit.local.x - x, hit.local.y - y, hit.local.z - top) >= 0.001
                );
              });
            });
          }, cover);
          assert.deepEqual(missed, [], entry.title + ' labels must sit entirely on the top face');
        } else {
          assert.deepEqual(printed, [], entry.title + ' has no panel print');
        }
        if (enclosedProject) {
          await page.getByRole('button', { name: 'Top view', exact: true }).click();
          await page.locator('.pcb-model-canvas').screenshot({
            path: `test-results/reference-object/${entry.id}-cover.png`,
          });
          await page.getByRole('button', { name: 'Isometric view', exact: true }).click();
        }
        if (entry.id === 'emc-flyback-demo') {
          const head = bodies.find((body) => body.name === 'MH5 pan head');
          assert.ok(await page.evaluate((id) => window.focusSolid(id), head.id));
          await page.locator('.pcb-model-canvas').screenshot({
            path: 'test-results/reference-object/emc-flyback-mh5.png',
          });
          // Keep the board and canvas mounted while swapping between the
          // standalone PCB package models and the linked editable solids.
          for (const assembly of [false, true]) {
            await page.evaluate(
              ({ key, assembly }) => {
                if (!assembly)
                  window.initialCanvas = document.querySelector('.pcb-model-canvas canvas');
                window.preview(window.project, key, assembly ? undefined : null);
              },
              { key: entry.id, assembly },
            );
            await page.waitForFunction(
              (count) => {
                const { modelInstances, modelImport } =
                  document.querySelector('.pcb-model-canvas').dataset;
                return (
                  window.modelCheckReport?.state === 'ready' &&
                  modelImport === 'ready' &&
                  Number(modelInstances) === count
                );
              },
              assembly ? 83 : 88,
            );
            const packages = await page.evaluate((ids) => {
              if (window.initialCanvas !== document.querySelector('.pcb-model-canvas canvas'))
                throw Error('Link changes replaced the canvas.');
              if (window.modelCheckReport.issues.length) throw Error('Unexpected ARC finding.');
              const visible = [];
              window.modelScene.traverseVisible((node) => {
                if (!ids.includes(node.userData.footprintId)) return;
                if (node.userData.estimated) throw Error('Unexpected mounting hole estimate.');
                if (node.isGroup) visible.push(node.userData.footprintId);
              });
              return visible.sort();
            }, linked);
            assert.deepEqual(packages, assembly ? [] : [...linked].sort());
          }
        }
        assert.equal(
          serializeProject(await page.evaluate(() => window.project)),
          source,
          'Model preserves design bytes.',
        );
        assert.deepEqual(errors, []);
        console.log(
          `${entry.title}: ${loaded.length} model instances, ${loadedBodies.length} CAD bodies, no ARC findings, ${await backend()}.`,
        );
      }
      console.log('Graphics', await verifyGraphicsContexts(page));
      if (studio)
        await writeFile(
          'test-results/reference-object/studio.json',
          JSON.stringify(studioResults, null, 2) + '\n',
        );
    } finally {
      cad.close();
      await browser.close();
    }
  }
} finally {
  service.close();
  globalThis.fetch = originalFetch;
}
