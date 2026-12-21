// Real DesktopWorkspace, Workbench and Core, with an in-renderer SSE fixture.
// No Electron, installed provider, external service or solver is launched.
import assert from 'node:assert/strict';
import { readFile, mkdir, readdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

import { fillSource, readSource, selectSourceFile } from './source-editor-test-helpers.mjs';

const { switchingStageFixture } = await tsImport(
  '../tests/fixtures/switching-stage.ts',
  import.meta.url,
);
const { createProject, serializeProject, parseProject, projectFromNativeFiles } = await tsImport(
  '../lib/project.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const boost = process.argv.includes('--boost');
const netDelete = process.argv.includes('--net-delete');
const organizeOnly = boost || process.argv.includes('--organize');
const fixtureStem = boost ? 'lm5001-soic8-boost' : 'hierarchy';
const fixtureDirectory = new URL(
  boost ? '../examples/lm5001-soic8-boost/' : '../tests/fixtures/schematic-hierarchy/',
  import.meta.url,
);
const project = netDelete
  ? (await tsImport('../lib/project-example.ts', import.meta.url)).exampleProject()
  : organizeOnly
  ? projectFromNativeFiles({
      entry: `${fixtureStem}.kicad_pro`,
      files: await Promise.all(
        (await readdir(fixtureDirectory))
          .filter((name) => /\.kicad_(pro|sch|pcb)$/.test(name))
          .map(async (name) => ({
            name,
            source: await readFile(new URL(name, fixtureDirectory), 'utf8'),
          })),
      ),
    })
  : createProject(switchingStageFixture());
const target = project.schematic.parts.find((part) => part.ref === 'R1');
if (!organizeOnly) assert.ok(target);
const source = serializeProject(project);
const documentId = '00000000-0000-4000-8000-000000000001';
const initialState = {
  version: 2,
  documents: [
    {
      id: documentId,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'tools.kicad_pro',
      sessions: [{ id: 'tools-session', messages: [], draft: '' }],
      activeSessionId: 'tools-session',
    },
  ],
  activeDocumentId: documentId,
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: defaultAgentPreferences.models,
};
const bundle = await build({
  stdin: {
    contents:
      "import React from 'react'; import {createRoot} from 'react-dom/client'; import Workspace from './components/DesktopWorkspace'; createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);",
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/agent-tools-ui-bundle',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'hold-board-preparation',
      setup(build) {
        // Enable the asynchronous board port in the linked fixture's otherwise script-only bundle.
        build.onLoad({ filter: /[\\/]pcbCommitFill\.ts$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8')).replaceAll(
            'import.meta.url',
            'window.boardModuleURL',
          ),
          loader: 'ts',
        }));
        // Hold the Workbench scheduling port, then resume the real serialization and commit.
        build.onResolve({ filter: /^\.\/projectPreparation$/ }, ({ importer }) =>
          importer.endsWith('Workbench.tsx') ? { path: 'board', namespace: 'fixture' } : undefined,
        );
        build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          resolveDir: process.cwd(),
          contents: `
            import { prepareBoardSource as prepare } from './components/projectPreparation';
            export { prepareSettledPosition } from './components/projectPreparation';
            export function prepareBoardSource(advance, signal, display) {
              if (!display || !window.holdPlacement) return prepare(advance, signal, display);
              window.holdPlacement = false;
              window.placementSignal = signal;
              return new Promise(resolve => { window.releasePlacement = resolve; })
                .then(() => prepare(advance, signal, display));
            }`,
        }));
      },
    },
  ],
});
async function linkedProject() {
  const { createPart } = await tsImport('../lib/circuit.ts', import.meta.url);
  const { createEmptyPCB, createPCBFootprint } = await tsImport(
    '../lib/pcb-layout.ts',
    import.meta.url,
  );
  const { parseSExpr } = await tsImport('../lib/sexpr.ts', import.meta.url);
  const linked = createProject();
  const part = createPart(linked.schematic, 'R', 25.4, 25.4);
  const detail = {
    id: 'Test:TwoPin',
    footprint: parseSExpr(`(footprint "TwoPin" (layer "F.Cu")
      (fp_rect (start -2 -1) (end 2 1) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
      (pad "1" thru_hole rect (at -1.27 0) (size 1.8 1.4) (drill 0.8) (layers "*.Cu" "*.Mask"))
      (pad "2" thru_hole oval (at 1.27 0) (size 1.8 1.4) (drill 0.8) (layers "*.Cu" "*.Mask")))`),
  };
  part.fields = { ...part.fields, Footprint: detail.id };
  linked.schematic.parts.push(part);
  linked.pcb = createEmptyPCB();
  linked.pcb.footprints.push(
    createPCBFootprint(detail, linked.schematic, part.id, { x: 25.4, y: 25.4 }),
  );
  return { project: linked, detail };
}
async function runChecks(browser, changesOnly, scenario) {
  let state = initialState;
  if (changesOnly) {
    const { createEmptyPCB } = await tsImport('../lib/pcb-layout.ts', import.meta.url);
    state = structuredClone(initialState);
    state.documents[0].source = serializeProject(
      scenario?.project ?? { ...project, pcb: createEmptyPCB() },
    );
    if (scenario) state.approvalMode = 'auto';
    if (scenario?.otherSession)
      state.documents[0].sessions.push({ id: 'other-session', messages: [], draft: '' });
  }
  const page = await browser.newPage({
    viewport: { width: 1480, height: 920 },
    reducedMotion: 'no-preference',
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'fixture' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
    const originalFetch = window.fetch.bind(window);
    const encoder = new TextEncoder();
    window.toolResponses = [];
    window.chatRequests = [];
    window.toolPlan = [];
    let controller, sessionId, runId, requestId, token, remaining;
    const emit = (event) =>
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    const next = () => {
      if (!controller) return;
      const step = remaining.shift();
      if (!step) {
        if (window.pauseToolCompletion) {
          window.emitToolEvent = emit;
          window.resumeToolCompletion = () => {
            window.pauseToolCompletion = false;
            next();
          };
          return;
        }
        emit({ type: 'text', text: window.toolReply || 'Runtime fixture completed.' });
        window.toolReply = '';
        emit({ type: 'done', outcome: window.toolOutcome || 'completed' });
        window.toolOutcome = undefined;
        controller.close();
        return;
      }
      if (step.type) {
        emit(step);
        queueMicrotask(next);
        return;
      }
      if (step.pause) {
        window.continuePlan = next;
        return;
      }
      requestId = crypto.randomUUID();
      token = crypto.randomUUID();
      const event = { type: 'capability-request', sessionId, runId, requestId, token, ...step };
      emit(event);
      if (window.duplicateNextTool) {
        window.duplicateNextTool = false;
        emit(event);
      }
    };
    window.fetch = async (url, options) => {
      const pathname = new URL(String(url), location.href).pathname;
      if (pathname === '/api/chat') {
        const body = JSON.parse(options.body);
        window.chatRequests.push(body);
        if (!body.capabilities)
          throw new Error('The Workbench did not expose its capability host.');
        sessionId = body.sessionId;
        runId = crypto.randomUUID();
        remaining = structuredClone(window.toolPlan);
        const stream = new ReadableStream({
          start(value) {
            controller = value;
            queueMicrotask(next);
          },
          cancel() {
            controller = undefined;
          },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (pathname === '/api/chat/tool-result') {
        const body = JSON.parse(options.body);
        if (
          body.sessionId !== sessionId ||
          body.runId !== runId ||
          body.requestId !== requestId ||
          body.token !== token
        )
          throw new Error('Capability response lost its originating identity.');
        window.toolResponses.push(body);
        const rejectDelivery = window.toolResponses.length === window.rejectToolDeliveryAt;
        setTimeout(next, 0);
        if (rejectDelivery)
          return new Response('{"error":"Fixture delivery failure"}', { status: 503 });
        return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(url, options);
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/state') {
      if (route.request().method() === 'POST') state = route.request().postDataJSON();
      return route.fulfill({ json: state });
    }
    if (pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (pathname === '/api/appearance') return route.fulfill({ json: defaultAppearance });
    if (pathname === '/api/layout-preferences')
      return route.fulfill({ json: defaultLayoutPreferences });
    if (pathname === '/api/agents')
      return route.fulfill({ json: [{ id: 'codex', available: true, supportsEffort: true }] });
    if (pathname === '/api/models')
      return route.fulfill({
        json: {
          models: [
            { id: 'fixture-model', label: 'Fixture model', efforts: ['low', 'medium', 'high'] },
          ],
          defaultModel: 'fixture-model',
        },
      });
    if (pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (netDelete && pathname === '/api/libraries/footprints')
      return route.fulfill({ json: { footprint: ['footprint', '"Fixture"'], models: [] } });
    if (scenario?.detail && pathname === '/api/libraries/footprints')
      return route.fulfill({ json: { ...scenario.detail, models: [] } });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({
        body: await readFile('public' + pathname),
        contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
      });
    if (pathname.startsWith('/api/')) throw new Error(`Unexpected service call: ${pathname}`);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  if (scenario?.holdPlacement)
    await page.evaluate(() => {
      window.boardModuleURL = location.href;
    });
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  if (scenario?.rulePanel) {
    for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
      await page.addStyleTag({ content: file.text });
  }
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page
    .getByTestId('schematic-canvas')
    .waitFor()
    .catch(async (error) => {
      throw new Error(
        `${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`,
      );
    });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page
    .getByRole('textbox', { name: 'Message your agent' })
    .waitFor()
    .catch(async (error) => {
      throw new Error(
        `${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`,
      );
    });
  async function send(plan, prompt = 'Execute the controlled capability plan.') {
    const before = await page.evaluate(() => window.toolResponses.length);
    await page.evaluate((value) => {
      window.toolPlan = value;
    }, plan);
    const input = page.getByRole('textbox', { name: 'Message your agent' });
    if (typeof prompt === 'string') await input.fill(prompt);
    else await prompt(input);
    await button('Send message').click();
    await page.waitForFunction(
      (count) => window.toolResponses.length >= count,
      before + plan.filter((step) => step.tool).length,
    );
    await button('Send message').waitFor();
    await page.locator('.message.assistant').last().locator('.agent-live-work').waitFor({
      state: 'detached',
    });
    return page.evaluate((index) => window.toolResponses.slice(index), before);
  }
  async function watchCompletionMotion(reply) {
    await reply.evaluate((element) => {
      window.agentCompletionMotion = null;
      const observer = new MutationObserver(() => {
        const summary = element.querySelector('.agent-process > summary');
        if (!summary) return;
        const work = element.querySelector('.agent-live-work');
        const answer = element.querySelector('.agent-answer-part');
        const fold = work
          ?.getAnimations()
          .find((animation) => animation.transitionProperty === 'grid-template-rows');
        const entry = answer
          ?.getAnimations()
          .find((animation) => animation.id === 'agent-answer-entry');
        window.agentCompletionMotion = {
          work:
            work?.getAnimations().some((animation) => animation.playState === 'running') ?? false,
          inaccessible: Boolean(work?.inert && work.getAttribute('aria-hidden') === 'true'),
          answer: Boolean(entry),
          foldDuration: fold?.effect.getTiming().duration ?? 0,
          answerDuration: entry?.effect.getTiming().duration ?? 0,
          headerDuration: summary.getAnimations()[0]?.effect.getTiming().duration ?? 0,
        };
        observer.disconnect();
      });
      observer.observe(element, { childList: true, subtree: true });
    });
  }
  const query = (name, input) => ({
    tool: 'openpe_query',
    arguments: { name, ...(input === undefined ? {} : { input }) },
  });
  const execute = (name, input) => ({
    tool: 'openpe_execute',
    arguments: {
      name,
      ...(input === undefined ? {} : { input }),
    },
  });
  if (changesOnly) {
    const replies = page.locator('.message.assistant');
    async function apply(...commands) {
      const results = await send(commands);
      for (const result of results) assert.ok(result.result?.revision, result.error);
      return {
        list: replies.nth((await replies.count()) - 1).locator('.agent-turn-changes'),
        results: results.map(({ result }) => result),
      };
    }
    const readLayout = async () => {
      const [state, history] = await send([query('workbench.state'), query('history.get')]);
      const { selection, viewport, inspector } = state.result.ui.layoutView;
      return { selection, viewport, inspector, undoDepth: history.result.undoDepth };
    };
    if (scenario) {
      await scenario.check(page, scenario.project, {
        send,
        query,
        execute,
        button,
        apply,
        readLayout,
      });
      assert.deepEqual(errors, []);
      await page.close();
      return;
    }
    const sheet = project.schematic;
    const schematicId = sheet.id;
    const part = (ref) => sheet.parts.find((part) => part.ref === ref).id;
    const edit = (ref, value) =>
      execute('part.properties', { schematicId, partId: part(ref), value });
    const permission = page.getByRole('combobox', { name: 'Agent permissions' });
    const draft = page.getByRole('textbox', { name: 'Message your agent' });
    const first = replies.nth(0);
    const summary = first.locator('.agent-turn-changes');
    const rows = summary.getByRole('button');
    await page.evaluate(() => {
      window.pauseToolCompletion = true;
      window.toolReply =
        'I adjusted the load and input capacitor and placed a copy of the inductor.';
    });
    const turn = send(
      [
        edit('Q1', 'Rejected'),
        { pause: true },
        edit('R1', '15 Ω'),
        query('core.state'),
        execute('part.properties', { schematicId, partId: 'missing', value: '1 Ω' }),
        execute('schematic.move', { schematicId, ids: [part('C1')], delta: { x: 1.27, y: 0 } }),
        execute('schematic.duplicate', {
          schematicId,
          ids: [part('L1')],
          delta: { x: 0, y: 20.32 },
        }),
      ],
      async (input) => {
        await input.fill('Adjust ');
        await input.pressSequentially('@R1');
        await input.press('Enter');
        await input.pressSequentially('and move @C1');
        await input.press('Enter');
        await input.pressSequentially('and duplicate L1.');
        assert.equal(await input.inputValue(), 'Adjust @R1 and move @C1 and duplicate L1.');
      },
    );
    await page.waitForFunction(() => !!window.continuePlan);
    await button('Reject part.properties').click();
    await permission.click();
    await page.getByRole('option', { name: /^Auto\b/ }).click();
    await page.evaluate(() => window.continuePlan());
    await page.waitForFunction(() => !!window.resumeToolCompletion);
    assert.equal(await summary.count(), 0, 'Do not show a summary during execution.');
    await page.evaluate(() => window.resumeToolCompletion());
    const results = await turn;
    const references = page.locator('.message.user').first().locator('.agent-user-reference');
    assert.deepEqual(await references.allTextContents(), ['@R1', '@C1']);
    const submitted = await page.evaluate(
      () => window.chatRequests[0].context.workspace.references,
    );
    assert.deepEqual(
      submitted.map((ref) => ref.id),
      [part('R1'), part('C1')],
    );
    assert.equal(results[0].result.status, 'review-required');
    assert.ok(results[3].error);
    for (const index of [1, 4, 5]) assert.ok(results[index].result?.revision);
    assert.equal(await summary.count(), 1, 'A finished turn needs a design change summary.');
    await summary.getByText('3 changes applied this turn', { exact: true }).waitFor();
    assert.equal(await rows.count(), 3);
    assert.match(await rows.first().innerText(), /15 Ω/);
    await button('Source').click();
    await page.getByRole('region', { name: 'Project source', exact: true }).waitFor();
    for (const [index, ref] of ['R1', 'C1', 'L2'].entries()) {
      const row = rows.nth(index);
      assert.match(await row.innerText(), new RegExp(ref));
      assert.match(await row.innerText(), [/properties/i, /moved/i, /duplicated/i][index]);
      if (index === 0) await row.click();
      else await row.press(index === 1 ? 'Enter' : 'Space');
      await page.locator(`[data-testid="part-${ref}"].is-selected`).waitFor();
    }
    await captureChanges(page, 'turn-changes');
    const disclosure = summary.locator('summary');
    for (const control of [disclosure, rows.first()]) {
      for (const event of [
        { key: 'Enter', keyCode: 229 },
        { key: ' ', isComposing: true },
      ]) {
        for (const type of ['keydown', 'keyup'])
          assert.equal(
            await control.evaluate(
              (node, { type, event }) =>
                node.dispatchEvent(
                  new KeyboardEvent(type, { ...event, bubbles: true, cancelable: true }),
                ),
              { type, event },
            ),
            false,
          );
      }
    }
    await draft.fill('Keep my draft');
    await draft.dispatchEvent('compositionstart');
    await rows.first().click();
    await disclosure.click();
    assert.ok(await draft.evaluate((node) => document.activeElement === node));
    assert.ok(await rows.first().isVisible());
    await draft.dispatchEvent('compositionend');
    await draft.fill('');
    await button('Toggle sidebar').click();
    await summary
      .locator('button')
      .first()
      .evaluate((node) => node.click());
    await button('Toggle sidebar').click();
    assert.ok(await page.locator('[data-testid="part-L2"].is-selected').isVisible());
    await disclosure.press('Enter');
    assert.equal(await rows.count(), 0);
    await disclosure.press('Space');
    await button('Undo').click();
    await page.getByTestId('part-L2').waitFor({ state: 'detached' });
    await rows.last().click();
    await summary
      .getByRole('status')
      .filter({ hasText: /no longer/i })
      .waitFor();
    assert.equal(await rows.count(), 3, 'Editor Undo keeps the original record.');
    await button('Redo').click();
    await page.getByTestId('part-L2').waitFor();
    assert.match(await summary.getByRole('status').innerText(), /Last attempt/);
    await rows.last().click();
    await page.locator('[data-testid="part-L2"].is-selected').waitFor();
    assert.equal(await summary.getByRole('status').count(), 0);

    await send([
      query('core.state'),
      execute('schematic.move', {
        schematicId,
        ids: [target.id],
        delta: { x: 0, y: 0 },
      }),
    ]);
    assert.equal(await replies.last().locator('.agent-turn-changes').count(), 0);
    await permission.click();
    await page.getByRole('option', { name: /^Review\b/ }).click();
    await send([edit('C2', '82 µF'), edit('L1', '33 µH')]);
    const reviewed = replies.nth(2);
    const reviewedChanges = reviewed.locator('.agent-turn-changes');
    assert.equal(await reviewedChanges.count(), 0);
    await send([query('core.state')]);
    await button('Apply part.properties').last().click();
    await reviewedChanges.getByText('1 change applied this turn', { exact: true }).waitFor();
    await button('Apply part.properties').click();
    await reviewedChanges.getByText('2 changes applied this turn', { exact: true }).waitFor();
    const applied = await reviewedChanges.getByRole('button').allInnerTexts();
    assert.equal(applied.length, 2);
    assert.match(applied[0], /L1/);
    assert.match(applied[1], /C2/);
    assert.equal(await replies.last().locator('.agent-turn-changes').count(), 0);
    const recovered = page.waitForRequest(
      (request) =>
        request.url().endsWith('/api/state') &&
        request.method() === 'POST' &&
        request.postDataJSON().documents[0].sessions[0].messages.length === 10,
    );
    const [history] = await send([query('history.get')]);
    assert.equal(history.result.undoDepth, 5);
    const sessions = (await recovered).postDataJSON().documents[0].sessions;
    const replay = await page.evaluate(() => window.chatRequests.at(-1).history);
    const [original] = sessions[0].messages;
    assert.deepEqual(
      original.references.map((ref) => ref.id),
      [part('R1'), part('C1')],
    );
    assert.deepEqual(replay[0], { role: 'user', text: original.text });
    assert.doesNotMatch(
      JSON.stringify([sessions, replay]),
      /applied this turn|Duplicated|part\.properties|L2/,
    );
    await permission.click();
    await page.getByRole('option', { name: /^Auto\b/ }).click();
    const boardId = parseProject(state.documents[0].source).pcb.id;
    const {
      list: nets,
      results: [vin],
    } = await apply(
      execute('layout.net', { boardId, name: 'Supply' }),
      execute('layout.net', { boardId, name: 'SW' }),
    );
    const {
      list: routes,
      results: [route],
    } = await apply(
      execute('layout.route', {
        boardId,
        netId: vin.netId,
        width: 0.25,
        clearance: 0.25,
        legs: [
          {
            layer: 'F.Cu',
            points: [
              { x: 20, y: 35 },
              { x: 40, y: 35 },
            ],
          },
        ],
      }),
    );
    const track = routes.getByRole('button');
    await track.click();
    const layout = page.getByTestId('layout-canvas');
    await layout.waitFor();
    await layout.press('e');
    const width = page.locator('.layout-inspector input[aria-label="Width (mm)"]');
    await width.fill('-1');
    await width.blur();
    assert.equal(await width.getAttribute('aria-invalid'), 'true');
    const before = await readLayout();
    assert.deepEqual(before.selection, [{ kind: 'track', id: route.trackIds[0] }]);
    assert.ok(before.inspector);
    const supply = nets.getByRole('button', { name: /Supply/ });
    const switchNet = nets.getByRole('button', { name: /SW/ });
    const blocked = async (list) => {
      assert.equal(await width.inputValue(), '-1');
      assert.equal(await width.getAttribute('aria-invalid'), 'true');
      await list
        .getByRole('status')
        .filter({ hasText: /Layout Properties/ })
        .waitFor();
      const current = await readLayout();
      assert.deepEqual(current.selection, before.selection);
      assert.equal(current.inspector, before.inspector);
      assert.equal(current.undoDepth, before.undoDepth);
    };
    await track.click();
    await blocked(routes);
    await checkBlockedReference(page, references.first(), layout);
    await blocked(routes);
    await button('Properties').click();
    await switchNet.press('Enter');
    await blocked(nets);
    await button('Properties').click();
    await button('Toggle right sidebar').click();
    await rows.first().press('Space');
    await blocked(summary);
    await button('Toggle right sidebar').click();
    await button('Schematic').click();
    await page.getByTestId('schematic-canvas').waitFor();
    assert.equal(await width.inputValue(), '-1');
    await track.press('Enter');
    await routes
      .getByRole('status')
      .filter({ hasText: /Layout Properties/ })
      .waitFor();
    assert.ok(await page.getByTestId('schematic-canvas').isVisible());
    await button('Layout').click();
    await width.waitFor();
    await blocked(routes);
    await width.press('Escape');
    await button('Schematic').click();
    await page.getByTestId('schematic-canvas').waitFor();
    await switchNet.click();
    const highlighted = (name) =>
      page.locator(`.layout-sidebar .layout-net-row[data-net-name="${name}"][data-active="true"]`);
    await highlighted('SW').waitFor();
    assert.equal(await button('Highlight SW').getAttribute('aria-pressed'), 'true');
    await page.getByLabel('Search nets', { exact: true }).fill('SW');
    await supply.press('Space');
    await highlighted('Supply').waitFor();
    assert.equal(await highlighted('SW').count(), 0);
    assert.equal(await button('Highlight Supply').getAttribute('aria-pressed'), 'true');
    const { viewport } = await readLayout();
    assert.ok(Math.abs(viewport.x + viewport.width / 2 - 30) < 1);
    assert.ok(Math.abs(viewport.y + viewport.height / 2 - 35) < 1);
    await apply(execute('project.net.delete', { side: 'pcb', name: 'SW' }));
    await switchNet.click();
    await nets
      .getByRole('status')
      .filter({ hasText: /no longer/ })
      .waitFor();
    assert.ok(await highlighted('Supply').isVisible());

    await apply(
      execute('layout.route', {
        boardId,
        netId: vin.netId,
        width: 0.25,
        clearance: 0.25,
        legs: [
          {
            layer: 'F.Cu',
            points: [
              { x: 40, y: 35 },
              { x: 140, y: 35 },
              { x: 140, y: 135 },
            ],
          },
        ],
      }),
    );
    await supply.click();
    const { viewport: wide } = await readLayout();
    assert.ok(wide.x < 20 && wide.x + wide.width > 140, 'Fit the full horizontal run.');
    assert.ok(wide.y < 35 && wide.y + wide.height > 135, 'Fit the full vertical run.');

    const line = (x) =>
      execute('layout.graphic', {
        boardId,
        graphic: { start: { x, y: 0 }, end: { x: x + 10, y: 10 }, layer: 'F.SilkS', width: 0.1 },
      });
    const { results: lines } = await apply(line(0), line(20));
    const targets = lines.map(({ graphicId }) => ({ kind: 'graphic', id: graphicId }));
    const { list: locks } = await apply(
      execute('layout.lock', { boardId, targets: [targets[0]], locked: true }),
      execute('layout.lock', { boardId, targets, locked: true }),
    );
    const secondLock = locks.getByRole('button').last();
    assert.equal(await secondLock.getAttribute('aria-label'), 'Locate Graphic (25, 5 mm), Locked');
    const locked = page.getByRole('checkbox', { name: 'Locked items', exact: true });
    await secondLock.click();
    await locks
      .getByRole('status')
      .filter({ hasText: /selection filters/ })
      .waitFor();
    assert.equal(await locked.isChecked(), false);
    await locked.check();
    await secondLock.press('Enter');
    assert.deepEqual((await readLayout()).selection, [targets[1]]);

    const tagId = 'loop';
    const { list: tags } = await apply(
      execute('part.tags', {
        partId: part('R1'),
        tagId,
        assigned: true,
        name: 'Loop',
        color: '#113355',
      }),
      execute('schematic.tags.assign', {
        schematicId,
        assignments: [{ tagId, partIds: [part('R1'), part('C1')] }],
      }),
    );
    await tags.getByRole('button', { name: 'Locate C1, Assigned tags', exact: true }).click();
    await page.locator('[data-testid="part-C1"].is-selected').waitFor();
    assert.equal(await page.locator('[data-testid="part-R1"].is-selected').count(), 0);
    const {
      results: [child],
    } = await apply(execute('schematic.sheet.extract', { schematicId, ids: [target.id] }));
    await page.getByTestId('part-R1').waitFor({ state: 'detached' });
    await references.first().press('Enter');
    await page
      .getByRole('alert')
      .filter({ hasText: /@R1 is no longer available/ })
      .waitFor();
    await button('Dismiss message').click();
    assert.ok(await page.getByTestId('part-C1').isVisible());
    const inspector = page.locator('.part-inspector[aria-label="Object properties"]');
    const inChild = async () => {
      await rows.first().click();
      await page.locator('[data-testid="part-R1"].is-selected').waitFor();
      const [observation] = await send([query('workbench.state')]);
      assert.equal(observation.result.ui.activeSchematicId, child.schematicId);
      assert.deepEqual(observation.result.ui.selection, [target.id]);
      assert.equal(await inspector.count(), 0, 'A change link leaves Properties dismissed.');
      assert.equal(await summary.getByRole('status').count(), 0);
    };
    await inChild();
    await references.last().press('Space');
    await page.locator('[data-testid="part-C1"].is-selected').waitFor();
    await inspector.waitFor({ state: 'attached' });
    const [parent] = await send([query('workbench.state')]);
    assert.equal(parent.result.ui.activeSchematicId, schematicId);
    assert.deepEqual(parent.result.ui.selection, [part('C1')]);
    const { openDisplayDrawer } = await import('./visualization-test-helpers.mjs');
    const filters = await openDisplayDrawer(page, 'Selection');
    const symbols = filters.getByRole('checkbox', { name: 'Symbols', exact: true });
    await symbols.uncheck();
    await rows.first().click();
    await page.getByTestId('part-R1').waitFor();
    await summary
      .getByRole('status')
      .filter({ hasText: /selection filters/ })
      .waitFor();
    const [filtered] = await send([query('workbench.state')]);
    assert.equal(filtered.result.ui.activeSchematicId, child.schematicId);
    assert.deepEqual(filtered.result.ui.selection, []);
    assert.equal(await symbols.isChecked(), false);
    await symbols.check();
    await inChild();
    console.log('References and applied changes kept their sheet, selection and history rules.');
    await apply(execute('schematic.delete', { schematicId: child.schematicId, ids: [target.id] }));
    await rows.first().press('Enter');
    await summary
      .getByRole('status')
      .filter({ hasText: /no longer/ })
      .waitFor();
    await button('Undo').click();
    await inChild();

    const { newModelCadObject } = await tsImport('../lib/model-cad.ts', import.meta.url);
    const object = newModelCadObject(parseProject(state.documents[0].source).pcb, 'box');
    object.name = 'Cover';
    const { list: solids } = await apply(execute('modelCad.add', { boardId, object }));
    const cover = solids.getByRole('button', { name: /Cover/ });
    await cover.click();
    await page
      .locator('.pcb-model-canvas[data-cad-selection-count="1"]')
      .waitFor()
      .catch(async (error) => {
        throw new Error(
          [
            error.message,
            ...errors,
            await solids.innerText(),
            await page.locator('.pcb-3d-surface').allInnerTexts(),
          ].join('\n'),
        );
      });
    assert.equal(await page.getByLabel('Solid name', { exact: true }).inputValue(), object.name);
    await page.getByRole('tab', { name: 'Objects', exact: true }).click();
    const eye = page.getByRole('checkbox', { name: 'Show CAD solids', exact: true });
    await eye.uncheck();
    await cover.press('Enter');
    await solids
      .getByRole('status')
      .filter({ hasText: /Show CAD solids/ })
      .waitFor();
    assert.equal(await eye.isChecked(), false);
    await eye.check();
    await cover.click();
    await page.locator('.pcb-model-canvas[data-cad-selection-count="1"]').waitFor();
    assert.equal(await solids.getByRole('status').count(), 0);

    const { list: drawings, results: created } = await apply(
      ...Array.from({ length: 9 }, (_, index) => line(40 + 15 * index)),
    );
    assert.equal(
      await drawings.locator('button').count(),
      0,
      'Fold long lists before mounting their rows.',
    );
    await drawings.locator('summary').press('Enter');
    await page.keyboard.press('Tab');
    assert.ok(
      await drawings
        .getByRole('button')
        .first()
        .evaluate((row) => row === document.activeElement),
    );
    const selection = created.map(({ graphicId }) => ({ kind: 'graphic', id: graphicId }));
    const { list: moved } = await apply(
      execute('layout.move', { boardId, selection, delta: { x: 0, y: 10 } }),
      execute('layout.delete', { boardId, selection: selection.slice(0, 8) }),
    );
    await moved.getByRole('button', { name: /8 more, Moved/ }).click();
    await moved
      .getByRole('status')
      .filter({ hasText: /first eight/ })
      .waitFor();
    await drawings.getByRole('button').last().click();
    assert.deepEqual((await readLayout()).selection, selection.slice(-1));
    await button('Source').click();
    await selectSourceFile(page, 'tools.kicad_pro');
    await fillSource(page, '{unfinished');
    await rows.first().click();
    await summary
      .getByRole('status')
      .filter({ hasText: /Source/ })
      .waitFor();
    assert.equal(await readSource(page), '{unfinished');
    assert.deepEqual(errors, []);
    console.log(
      'Agent turn changes passed for Auto, late Apply, batches, sheet navigation, Layout drafts and nets, Assembly selection, Undo and history.',
    );
    await page.close();
    return;
  }
  if (netDelete) {
    const { openVisualization } = await import('./visualization-test-helpers.mjs');
    const switchTo = async (name) => {
      await button(name).click();
      await page.getByRole('complementary', { name: name + ' sidebar', exact: true }).waitFor();
      await openVisualization(page);
    };
    await mkdir('test-results/agent-tools', { recursive: true });
    const nets = page.getByRole('tab', { name: 'Nets', exact: true });
    const menu = page.getByRole('menu', { name: 'Net actions' });
    const review = page.getByRole('region', { name: 'Review net deletion' });
    const remove = review.getByRole('button', { name: 'Delete', exact: true });
    const step = async (name, keyboard = false) => {
      await nets.click();
      const row = button('Highlight ' + name);
      if (keyboard) await row.press('Shift+F10');
      else await row.click({ button: 'right' });
      await menu.waitFor();
      assert.equal(await menu.getByRole('menuitem').count(), 1);
      if (keyboard) {
        await page.screenshot({ path: 'test-results/agent-tools/schematic-net-menu.png' });
      }
      await menu.getByRole('menuitem', { name: 'Delete net', exact: true }).click();
      await review.waitFor();
      await review.getByText('PCB · /OUT', { exact: true }).waitFor().catch(async (error) => {
        throw new Error(error.message + '\n' + (await review.innerText()));
      });
      assert.match(await review.innerText(), /Schematic · OUT/);
      assert.match(await review.innerText(), /2 wires, 1 label/);
      assert.match(await review.innerText(), /2 tracks, 1 via, 2 pad connections/);
      return row;
    };
    const schematic = await step('OUT', true);
    await remove.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    await review.waitFor();
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'detached' });
    assert.ok(await schematic.isVisible());
    await switchTo('Assembly');
    await step('/OUT');
    await review.getByRole('button', { name: 'Cancel' }).click();
    await switchTo('Layout');
    const layout = await step('/OUT');
    await page.screenshot({ path: 'test-results/agent-tools/layout-net-delete.png' });
    await remove.click();
    await layout.waitFor({ state: 'hidden' });
    await switchTo('Schematic');
    await nets.click();
    await button('Highlight GND').waitFor();
    assert.equal(await schematic.count(), 0);
    await page
      .getByRole('group', { name: 'Schematic tools' })
      .getByRole('button', { name: 'Undo', exact: true })
      .click();
    await schematic.waitFor();
    await switchTo('Layout');
    await nets.click();
    await layout.waitFor();
    assert.deepEqual(errors, []);
    console.log('Schematic, Assembly and Layout net actions share a single deletion and undo.');
    return;
  }
  if (organizeOnly) {
    const { projectSchematicPages } = await tsImport('../lib/kicad-project.ts', import.meta.url);
    const [root, child] = projectSchematicPages(project);
    const canvas = page.getByTestId('schematic-canvas');
    const menu = page.getByRole('menu', { name: 'Canvas actions', exact: true });
    const draft = page.getByRole('textbox', { name: 'Message your agent' });
    const toolbar = page.getByRole('group', { name: 'Schematic tools', exact: true });
    const agent = menu.getByRole('menuitem', { name: 'Agent', exact: true });
    const submenu = page.getByRole('menu', { name: 'Agent', exact: true });
    const prompt = submenu.getByRole('textbox', { name: 'Agent prompt (optional)' });
    const organize = submenu.getByRole('menuitemradio', { name: 'Organize schematic' });
    const assign = submenu.getByRole('menuitemradio', { name: 'Assign tags' });
    const run = submenu.getByRole('button', { name: 'Run', exact: true });
    const captureMenu = async (name) => {
      const bounds = await Promise.all([menu.boundingBox(), submenu.boundingBox()]);
      const x = Math.min(...bounds.map((rect) => rect.x)) - 6;
      const y = Math.min(...bounds.map((rect) => rect.y)) - 6;
      const width = Math.max(...bounds.map((rect) => rect.x + rect.width)) - x + 6;
      const height = Math.max(...bounds.map((rect) => rect.y + rect.height)) - y + 6;
      const viewport = page.viewportSize();
      assert.ok(x >= 0 && y >= 0 && x + width <= viewport.width && y + height <= viewport.height);
      await page.screenshot({
        path: 'test-results/agent-tools/' + name + '.png',
        clip: { x, y, width, height },
      });
    };
    const openActions = async (via = 'click') => {
      const position = await canvas.evaluate((svg, via) => {
        const { left, top, width, height } = svg.getBoundingClientRect();
        const offsets = via === 'hover' ? [0.07, 0.2, 0.6] : [0.85, 0.2, 0.6];
        for (const row of offsets)
          for (const col of offsets) {
            const x = width * col,
              y = height * row;
            if (
              document.elementFromPoint(left + x, top + y)?.matches('[data-schematic-background]')
            )
              return { x, y };
          }
      }, via);
      assert.ok(position);
      await canvas.click({ button: 'right', position });
      await agent.waitFor();
      assert.equal(await menu.getByRole('textbox').count(), 0);
      assert.equal(await submenu.count(), 0);
      if (via === 'keyboard') await agent.press('ArrowRight');
      else if (via === 'hover') await agent.hover();
      else await agent.click();
      await organize.waitFor();
      await assign.waitFor();
      const parentBox = await menu.boundingBox();
      const childBox = await submenu.boundingBox();
      assert.ok(childBox.x >= 8 && childBox.x + childBox.width <= page.viewportSize().width - 8);
      if (via === 'hover') assert.ok(childBox.x >= parentBox.x + parentBox.width);
      if (via === 'keyboard') assert.ok(childBox.x + childBox.width <= parentBox.x);
      assert.equal(await prompt.count(), 0);
      assert.equal(await run.count(), 0);
      assert.equal(await page.getByRole('dialog', { name: 'Agent actions' }).count(), 0);
    };
    await draft.fill('Keep this draft.');
    await page.evaluate(() => {
      window.organizationAnimations = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (frames[0]?.translate)
          window.organizationAnimations.push(this.getAttribute('data-selection-id'));
        return animate.call(this, frames, options);
      };
    });
    const boostIds = root.circuit.parts
      .filter(({ ref }) => !ref.startsWith('#'))
      .map(({ id }) => id);
    const cases = boost
      ? [[root, null, boostIds]]
      : [
          [root, child, [child.blockId]],
          [child, root, [child.circuit.parts[0].id]],
        ];
    for (const [sheet, other, objectIds] of cases) {
      if (sheet === child) {
        await canvas
          .getByRole('button', { name: 'Open sheet Input Filter', exact: true })
          .locator(':scope > .schematic-sheet-frame')
          .dblclick({ position: { x: 25, y: 25 } });
        await page.getByRole('navigation', { name: 'Sheet path', exact: true }).waitFor();
      }
      const count = await page.evaluate(() => window.toolResponses.length);
      const moves = objectIds.map((id) => ({ ids: [id], delta: { x: 1.27, y: 0 } }));
      const plan = [
        ...(other
          ? [execute('schematic.organize', { schematicId: other.circuit.id, moves: [] })]
          : []),
        execute('schematic.organize', { schematicId: sheet.circuit.id, moves, simplify: true }),
      ];
      await page.evaluate((plan) => {
        window.toolPlan = plan;
      }, plan);
      await openActions();
      await organize.click();
      assert.equal(await prompt.inputValue(), '');
      if (sheet === child) await prompt.fill('Keep the filter together.');
      await run.click();
      await page.waitForFunction((end) => window.toolResponses.length === end, count + plan.length);
      const responses = await page.evaluate((count) => window.toolResponses.slice(count), count);
      if (other) assert.match(responses[0].error, /where the action started/);
      const accepted = responses.at(-1);
      assert.equal(accepted.error, undefined);
      assert.match(accepted.result.revision, /^[0-9]+$/);
      const sent = await page.evaluate(() => window.chatRequests.at(-1));
      assert.equal(sent.context.id, sheet.circuit.id);
      assert.equal(sent.context.workspace.ui.activeSchematicId, sheet.circuit.id);
      assert.ok(sent.prompt.includes(sheet.circuit.id));
      assert.equal(
        sent.prompt.includes('User instructions: Keep the filter together.'),
        sheet === child,
      );
      assert.notEqual(sent.sessionId, 'tools-session');
      const [, schemaText, geometryText] = sent.prompt.match(
        /schematic\.organize input schema: ([^\n]+)\nSheet geometry: (.*)$/s,
      );
      assert.equal(JSON.parse(schemaText).properties.moves.maxItems, 32);
      const geometry = JSON.parse(geometryText);
      assert.equal(geometry.wires.total, sheet.circuit.wires.length);
      assert.ok(sent.prompt.length < 16000);
      if (boost) {
        assert.equal(sent.model, 'fixture-model');
        assert.equal(sent.effort, 'low');
        for (const category of Object.values(geometry)) assert.equal(category.truncated, false);
        assert.ok(
          geometry.symbols.items.some(([, ref, , , , pins]) => ref === 'U1' && pins.length > 1),
        );
      }
      assert.equal(await draft.inputValue(), 'Keep this draft.');
      assert.equal(await page.locator('.message.assistant').count(), 0);
      await page.getByText('Schematic organized', { exact: true }).waitFor();
      assert.ok(
        await page.evaluate(
          (ids) => ids.every((id) => window.organizationAnimations.includes(id)),
          objectIds,
        ),
      );
    }
    if (!boost) {
      const partIds = child.circuit.parts.map(({ id }) => id);
      const schematicId = child.circuit.id;
      const count = await page.evaluate(() => window.toolResponses.length);
      const plan = [
        query('part.tags.get', { partId: child.blockId }),
        query('part.tags.get', { partId: partIds[0] }),
        execute('schematic.organize', { schematicId, moves: [] }),
        execute('schematic.tags.assign', {
          schematicId,
          assignments: [{ tagId: 'filter', name: 'Input filter', color: '#45933c', partIds }],
        }),
      ];
      await page.evaluate((plan) => {
        window.toolPlan = plan;
        window.duplicateNextTool = true;
      }, plan);
      await openActions('keyboard');
      assert.ok(await organize.evaluate((button) => document.activeElement === button));
      await page.keyboard.press('ArrowLeft');
      await submenu.waitFor({ state: 'detached' });
      assert.ok(await agent.evaluate((button) => document.activeElement === button));
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await prompt.fill('Keep the wires straight.');
      await prompt.press('Escape');
      await submenu.waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      await openActions('hover');
      await mkdir('test-results/agent-tools', { recursive: true });
      await captureMenu('schematic-actions');
      await menu.getByRole('menuitem', { name: 'Fit to canvas' }).hover();
      await submenu.waitFor({ state: 'detached' });
      await agent.hover();
      await organize.click();
      assert.equal(await prompt.inputValue(), '');
      await prompt.fill('Keep the wires straight.');
      await prompt.press('ArrowUp');
      await page.keyboard.press('ArrowDown');
      assert.ok(await assign.evaluate((button) => document.activeElement === button));
      await page.keyboard.press('Enter');
      assert.equal(await prompt.inputValue(), '');
      assert.equal(await assign.getAttribute('aria-checked'), 'true');
      assert.ok(await prompt.evaluate((node) => document.activeElement === node));
      await captureMenu('schematic-assign-prompt');
      await prompt.fill('Group R1 and C1 as Input filter.');
      await organize.click();
      assert.equal(await prompt.inputValue(), 'Keep the wires straight.');
      await assign.click();
      await prompt.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
      await prompt.dispatchEvent('compositionstart');
      await prompt.press('Enter');
      await run.dispatchEvent('click');
      await prompt.dispatchEvent('compositionend');
      assert.equal(await prompt.inputValue(), 'Group R1 and C1 as Input filter.');
      assert.equal(await page.evaluate(() => window.toolResponses.length), count);
      await prompt.press('Enter');
      await page.getByText('Tags assigned', { exact: true }).waitFor();
      const responses = await page.evaluate((count) => window.toolResponses.slice(count), count);
      assert.equal(responses.length, plan.length);
      assert.match(responses[0].error, /current schematic sheet/);
      assert.deepEqual(responses[1].result, { tags: [] });
      assert.match(responses[2].error, /only one schematic.tags.assign/);
      assert.equal(responses[3].result.assigned, partIds.length);
      const sent = await page.evaluate(() => window.chatRequests.at(-1));
      assert.equal(sent.context.id, schematicId);
      assert.ok(sent.prompt.includes('User instructions: Group R1 and C1 as Input filter.'));
      assert.ok(!sent.prompt.includes('Keep the wires straight.'));
      const context = JSON.parse(sent.prompt.split('\nSheet components: ').at(-1));
      assert.deepEqual(
        context.components.items.map(([id]) => id),
        partIds,
      );
      assert.ok(context.components.items.every((row) => row[4].includes('/VBUS')));
      await page.getByRole('tab', { name: 'Tags', exact: true }).click();
      const tag = page.getByRole('button', { name: 'Highlight tag Input filter', exact: true });
      await tag.click();
      assert.equal(await tag.getAttribute('aria-pressed'), 'true');
      assert.equal((await tag.textContent()).trim(), 'Input filter');
      const path = canvas.locator('[data-schematic-path]').first();
      await path.waitFor({ state: 'attached' });
      assert.equal(
        await path.evaluate((line) => getComputedStyle(line).strokeWidth),
        await canvas.locator('[data-selection-id] [data-vector-ink] line[stroke="var(--wire)"]').first()
          .evaluate((line) => getComputedStyle(line).strokeWidth),
      );
      await page.screenshot({ path: 'test-results/agent-tools/schematic-tag-result.png' });
      const undo = toolbar.getByRole('button', { name: 'Undo', exact: true });
      const tagMenu = page.getByRole('menu', { name: 'Tag actions for Input filter' });
      const deleteTag = tagMenu.getByRole('menuitem', { name: 'Delete tag', exact: true });
      await tag.click({ button: 'right' });
      await deleteTag.waitFor();
      await page.screenshot({ path: 'test-results/agent-tools/schematic-tag-menu.png' });
      await deleteTag.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
      await page.keyboard.press('Escape');
      await tagMenu.waitFor({ state: 'detached' });
      assert.equal(await tag.getAttribute('aria-pressed'), 'true');
      await tag.press('Shift+F10');
      await deleteTag.click();
      await tag.waitFor({ state: 'detached' });
      assert.equal(await path.count(), 0);
      await undo.click();
      await tag.waitFor();
      assert.equal(await tag.getAttribute('aria-pressed'), 'false');
      await page.getByTestId('part-R1').click();
      await page.getByRole('tab', { name: 'Setup', exact: true }).click();
      const assigned = page.getByRole('checkbox', { name: 'Assign tag Input filter' });
      await assigned.waitFor();
      assert.ok(await assigned.isChecked());
      await assigned.click({ button: 'right' });
      await deleteTag.click();
      await tag.waitFor({ state: 'detached' });
      await assigned.waitFor({ state: 'detached' });
      await undo.click();
      await tag.waitFor();
      await undo.click();
      await tag.waitFor({ state: 'detached' });
      await page.evaluate(() => {
        window.toolPlan = [];
        window.pauseToolCompletion = true;
      });
      await openActions();
      await assign.click();
      await run.click();
      await page.waitForFunction(() => !!window.resumeToolCompletion);
      const cancel = page.getByRole('button', { name: 'Cancel Agent action' });
      await cancel.click();
      await cancel.waitFor({ state: 'detached' });
      await page.evaluate(() => window.resumeToolCompletion());
      assert.equal(await tag.count(), 0);
      await openActions();
      await assign.click();
      await prompt.press('Enter');
      await page.getByText('No new tags assigned', { exact: true }).waitFor();
      assert.ok(
        !(await page.evaluate(() =>
          window.chatRequests.at(-1).prompt.includes('User instructions:'),
        )),
      );
      assert.equal(await draft.inputValue(), 'Keep this draft.');
      assert.equal(await page.locator('.message.assistant').count(), 0);
    }
    assert.deepEqual(errors, []);
    console.log(
      boost
        ? 'LM5001 Boost organized and animated from its initial geometry and a single Agent command.'
        : 'Schematic actions scope organization and tag assignment to the active sheet, preserve drafts and undo the batch.',
    );
    return;
  }
  const snapshot = async () => (await send([query('project.snapshot')]))[0].result;
  const readPart = (snapshot) =>
    parseProject(JSON.stringify(snapshot.project)).schematic.parts.find(
      (part) => part.id === target.id,
    );
  await page.evaluate(() => {
    window.toolReply =
      '```openpe_session\n{"title":"Capability review"}\n```\nRuntime fixture completed.';
  });
  let current = await snapshot();
  await page.getByRole('heading', { name: 'Capability review', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.chatRequests[0].requestTitle), true);
  assert.ok(
    await page.evaluate(
      () =>
        parseFloat(getComputedStyle(document.querySelector('.session-title')).fontSize) >
        parseFloat(getComputedStyle(document.querySelector('.agent-markdown')).fontSize),
    ),
  );
  assert.equal(readPart(current).value, target.value);
  const firstReply = page.locator('.message.assistant').first();
  await firstReply.locator('.agent-process > summary').click();
  assert.equal(await firstReply.locator('.agent-tool-call').count(), 0);
  const firstBatch = firstReply.locator('.agent-tool-history > summary');
  await firstBatch.getByText('1 tool call', { exact: true }).click();
  const firstTool = firstReply.locator('.agent-tool-call').first();
  assert.equal(await firstTool.getAttribute('data-tool-status'), 'completed');
  assert.ok(
    (await firstTool.boundingBox()).height <= 36,
    'Settled tools use a single compact row.',
  );
  assert.doesNotMatch(await firstTool.innerText(), /openpe_query|<1s|Completed/);
  assert.equal(await firstReply.locator('.agent-file-changes').count(), 0);
  assert.ok(
    await firstReply.evaluate((reply) => {
      const tool = reply.querySelector('.agent-tool-list');
      const body = reply.querySelector('.agent-markdown');
      return Boolean(tool.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING);
    }),
    'Tool activity precedes the answer; an unchanged reply has no file footer.',
  );
  assert.equal(await firstReply.locator('.message-actions').count(), 0);
  await firstTool.locator('summary').click();
  await page.evaluate(() => {
    window.pauseToolCompletion = true;
    window.resumeToolCompletion = null;
  });
  const timelineRun = send([
    { type: 'text', text: 'Before tools.' },
    { type: 'process', id: 'phase-one', text: 'Reading project' },
    ...Array.from({ length: 7 }, () => query('core.state')),
    { type: 'process', id: 'phase-two', text: 'Checking results' },
    query('project.snapshot'),
    { type: 'process', id: 'phase-one', text: 'Project inspected' },
    { type: 'text', text: 'Between batches.' },
    query('core.state'),
  ]);
  await page.waitForFunction(() => typeof window.resumeToolCompletion === 'function');
  const liveWork = page.locator('.message.assistant').last().locator('.agent-process');
  assert.equal(await liveWork.count(), 1);
  assert.equal(await liveWork.getAttribute('data-running'), 'true');
  assert.equal(
    await liveWork.locator(':scope > summary').count(),
    0,
    'The live process uses its own header control.',
  );
  assert.equal(
    await liveWork
      .getByRole('button', { name: 'Thinking process', exact: true })
      .getAttribute('aria-expanded'),
    'true',
  );
  await liveWork.locator('.agent-process-body').waitFor();
  assert.match(await liveWork.innerText(), /Before tools\.|Checking results/);
  const liveCollections = liveWork.locator('.agent-tool-history');
  assert.equal(await liveCollections.count(), 3);
  assert.equal(await liveWork.locator('.agent-tool-call:visible').count(), 0);
  for (const summary of await liveCollections.locator(':scope > summary').all()) {
    await summary.click();
  }
  const directCalls = liveWork.locator('.agent-tool-call:visible');
  await directCalls.nth(8).waitFor();
  assert.deepEqual(await directCalls.locator('.tool-identity').allTextContents(), [
    ...Array(7).fill('core.state'),
    'project.snapshot',
    'core.state',
  ]);
  assert.doesNotMatch(await liveWork.innerText(), /earlier tool|Needs attention/);
  assert.equal(
    await liveWork
      .locator('.agent-process-body')
      .evaluate((element) => getComputedStyle(element).maxHeight),
    'none',
  );
  const timelineReply = page.locator('.message.assistant').last();
  await watchCompletionMotion(timelineReply);
  await page.evaluate(() => window.resumeToolCompletion());
  await timelineRun;
  assert.deepEqual(await page.evaluate(() => window.agentCompletionMotion), {
    work: true,
    inaccessible: true,
    answer: true,
    foldDuration: 320,
    answerDuration: 320,
    headerDuration: 300,
  });
  assert.equal(await timelineReply.locator('.agent-process[open]').count(), 0);
  assert.equal(await timelineReply.locator('.agent-process').count(), 1);
  assert.equal(
    await timelineReply.locator('.agent-answer-part').innerText(),
    'Runtime fixture completed.',
  );
  assert.ok(
    (await timelineReply.boundingBox()).height < 150,
    'Completed work leaves room for the answer.',
  );
  await mkdir('test-results/agent-tools', { recursive: true });
  await timelineReply.screenshot({ path: 'test-results/agent-tools/compact.png' });
  const workSummary = timelineReply.locator('.agent-process > summary');
  const workChevron = workSummary.locator('.agent-process-identity > .agent-process-chevron');
  await workChevron.waitFor({ state: 'visible' });
  assert.equal(await timelineReply.locator('.agent-stop-notice').count(), 0);
  assert.equal(
    await workChevron.evaluate((element) => getComputedStyle(element).transform),
    'none',
  );
  assert.equal(await timelineReply.locator('.message-author .message-timing').count(), 1);
  assert.equal(await workSummary.locator('.message-agent-name').innerText(), 'Codex');
  await workSummary.getByLabel('Elapsed time', { exact: true }).waitFor();
  assert.doesNotMatch(await workSummary.innerText(), /Work details/);
  await workSummary.focus();
  await workSummary.dispatchEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229 });
  await workSummary.dispatchEvent('keyup', { key: 'Enter', isComposing: true, keyCode: 229 });
  assert.equal(
    await timelineReply.locator('.agent-process[open]').count(),
    0,
    'IME cannot toggle completed work.',
  );
  await workSummary.click();
  await timelineReply.locator('.agent-process-body').waitFor();
  assert.equal(
    await workChevron.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((motion) => motion.finished));
      return new DOMMatrixReadOnly(getComputedStyle(element).transform).b;
    }),
    1,
    'The expanded header chevron points down.',
  );
  await timelineReply.locator('.agent-process-body').getByText('Project inspected').waitFor();
  assert.deepEqual(
    await timelineReply.evaluate((reply) =>
      [...reply.querySelectorAll('.agent-answer-part, .agent-process-text, .agent-tool-list')].map(
        (element) =>
          element.matches('.agent-tool-list')
            ? `tools:${element.dataset.toolCount}`
            : element.textContent.trim(),
      ),
    ),
    [
      'Before tools.',
      'Project inspected',
      'tools:7',
      'Checking results',
      'tools:1',
      'Between batches.',
      'tools:1',
      'Runtime fixture completed.',
    ],
  );
  assert.equal(await timelineReply.locator('.agent-tool-call:visible').count(), 0);
  const groupedSummary = timelineReply.locator('.agent-tool-history > summary').first();
  await groupedSummary.click();
  const rowStyle = (element) => {
    const style = getComputedStyle(element);
    const row = element.getBoundingClientRect();
    const icon = element.firstElementChild;
    const label = element.querySelector('.tool-identity');
    const labelStyle = getComputedStyle(label);
    const state = element.querySelector('.tool-state').getBoundingClientRect();
    const arrow = element.querySelector('.tool-chevron').getBoundingClientRect();
    return [
      style.minHeight,
      style.padding,
      style.gap,
      style.fontSize,
      getComputedStyle(icon).color,
      icon.getBoundingClientRect().left - row.left,
      labelStyle.color,
      labelStyle.fontSize,
      labelStyle.fontWeight,
      label.getBoundingClientRect().left - row.left,
      row.right - state.right,
      row.right - arrow.right,
    ];
  };
  assert.deepEqual(
    await groupedSummary.evaluate(rowStyle),
    await timelineReply
      .locator('.agent-tool-call:visible > details > summary')
      .first()
      .evaluate(rowStyle),
    'A folded batch shares the tool row layout and trailing arrow alignment.',
  );
  const historyBody = groupedSummary.locator('..').locator(':scope > .agent-tool-history-body');
  assert.equal(await historyBody.locator('.agent-tool-call:visible').count(), 7);
  assert.ok(
    await historyBody.evaluate(
      (element) =>
        element.scrollHeight <= element.clientHeight + 1 &&
        getComputedStyle(element).overflowY === 'visible' &&
        getComputedStyle(element.closest('.agent-process-body')).overflowY === 'visible',
    ),
  );
  await mkdir('test-results/agent-tools', { recursive: true });
  await timelineReply.screenshot({ path: 'test-results/agent-tools/timeline.png' });
  assert.equal(await timelineReply.locator('.agent-tool-issues').count(), 0);

  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'reduced';
    window.pauseToolCompletion = true;
    window.resumeToolCompletion = null;
  });
  const reducedRun = send([{ type: 'process', id: 'reduced-motion', text: 'Checking values.' }]);
  await page.waitForFunction(() => typeof window.resumeToolCompletion === 'function');
  const reducedReply = page.locator('.message.assistant').last();
  await reducedReply.getByRole('button', { name: 'Thinking process', exact: true }).waitFor();
  await watchCompletionMotion(reducedReply);
  await page.evaluate(() => window.resumeToolCompletion());
  await reducedRun;
  const reducedMotion = await page.evaluate(() => window.agentCompletionMotion);
  assert.equal(reducedMotion.work, false);
  assert.equal(reducedMotion.answer, false);
  assert.equal(reducedMotion.headerDuration, 0);
  await page.evaluate(() => {
    delete document.documentElement.dataset.motion;
    window.pauseToolCompletion = true;
    window.resumeToolCompletion = null;
    window.rejectToolDeliveryAt = window.toolResponses.length + 8;
    window.toolOutcome = 'failed';
  });
  const issueRun = send([
    query(''),
    ...Array.from({ length: 20 }, (_, index) => ({
      type: 'process',
      id: `issue-note-${index}`,
      text: `Checking operating conditions before delivery ${index}.`,
    })),
    ...Array.from({ length: 6 }, () => query('core.state')),
    query('core.state'),
    ...Array.from({ length: 6 }, () => query('core.state')),
  ]);
  await page.waitForFunction(() => typeof window.resumeToolCompletion === 'function');
  const issueReply = page.locator('.message.assistant').last();
  const issueGroups = issueReply.locator('.agent-tool-history > summary');
  const executionIssue = { name: '1 tool failed', exact: true };
  const deliveryIssue = { name: '1 result delivery error', exact: true };
  const failedCall = issueReply.locator('[data-tool-status=failed]');
  assert.equal(await issueGroups.count(), 2);
  assert.equal(await issueReply.locator('.agent-tool-call:visible').count(), 0);
  for (const summary of await issueGroups.all()) await summary.click();
  await failedCall.getByText('Call failed', { exact: true }).waitFor();
  await issueReply
    .locator('.agent-tool-call')
    .getByText('Delivery failed', { exact: true })
    .waitFor();
  assert.equal(await issueReply.locator('.agent-tool-call:visible').count(), 14);
  await page.evaluate(() => window.resumeToolCompletion());
  const responsesWithIssues = await issueRun;
  const hostFailure = responsesWithIssues[0];
  const deliveryFailure = responsesWithIssues[7];
  assert.match(hostFailure.error, /capability name is required/);
  assert.ok(deliveryFailure.result && !deliveryFailure.error);
  const issueSummary = issueReply.locator('.agent-process > summary');
  const aggregate = issueSummary.getByRole('img', {
    name: '1 tool failed, 1 result delivery error',
    exact: true,
  });
  await aggregate.waitFor();
  const failedTurn = issueSummary.getByText('Run failed', { exact: true });
  await failedTurn.waitFor();
  assert.equal(await aggregate.textContent(), '2 tool issues');
  assert.deepEqual((await issueSummary.getAttribute('aria-describedby')).split(' '), [
    await failedTurn.getAttribute('id'),
    await aggregate.getAttribute('id'),
  ]);
  assert.equal(await issueReply.locator('.agent-process-body').count(), 0);
  await issueSummary.press('Enter');
  await issueGroups.first().getByRole('img', executionIssue).waitFor();
  const groupedWarning = issueGroups.last().getByRole('img', deliveryIssue);
  await groupedWarning.waitFor();
  assert.equal(await groupedWarning.innerText(), '');
  assert.equal(await groupedWarning.getAttribute('title'), deliveryIssue.name);
  assert.equal(await groupedWarning.locator('svg').count(), 1);
  const issueWork = issueReply.locator('.agent-process-body');
  assert.equal(
    await issueWork.evaluate((element) => getComputedStyle(element).overflowY),
    'visible',
  );
  assert.ok(await issueSummary.evaluate((element) => element === document.activeElement));
  await issueGroups.first().press('Enter');
  await issueGroups.last().press('Enter');
  const deliveryRow = issueReply.locator('[data-tool-delivery-error]');
  const deliverySummary = deliveryRow.locator(':scope > details > summary');
  const deliveryDiagnostic = deliveryRow.getByRole('region', {
    name: 'Result delivery error',
    exact: true,
  });
  await deliverySummary.getByText('Delivery failed', { exact: true }).waitFor();
  assert.equal(await deliveryDiagnostic.isVisible(), false);
  assert.ok(await issueGroups.last().evaluate((element) => element === document.activeElement));
  await issueGroups.last().press('Enter');
  await issueGroups.last().press('Enter');
  await deliverySummary.waitFor();
  assert.equal(await deliveryRow.getAttribute('data-tool-status'), 'completed');
  await deliverySummary.press('Enter');
  await deliveryDiagnostic.waitFor();
  await issueGroups.last().press('Enter');
  await failedCall.getByText('Call failed', { exact: true }).waitFor();
  await failedCall.locator(':scope > details > summary').press('Enter');
  await failedCall.getByRole('region', { name: 'Tool error', exact: true }).waitFor();
  await issueSummary.press('Enter');
  await issueSummary.press('Enter');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(await issueWork.evaluate((element) => element.scrollTop), 0);
  await issueSummary.press('Enter');
  const issuePanel = page.locator('.chat-panel:visible');
  const panelWidth = await issuePanel.evaluate((panel) => panel.style.width);
  await issuePanel.evaluate((panel) => {
    panel.style.width = '328px';
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.setProperty('--font-step', '4px');
    }, theme);
    const elapsed = await issueSummary.getByLabel('Elapsed time', { exact: true }).boundingBox();
    const badge = await aggregate.boundingBox();
    const failed = await failedTurn.boundingBox();
    const name = await issueSummary.getByText('Codex', { exact: true }).boundingBox();
    assert.ok(name.x + name.width < elapsed.x && elapsed.x + elapsed.width < failed.x);
    assert.ok(failed.x + failed.width < badge.x);
    assert.notEqual(
      await failedTurn.evaluate((element) => getComputedStyle(element).color),
      await aggregate.evaluate((element) => getComputedStyle(element).color),
    );
    await issueSummary.screenshot({ path: `test-results/agent-tools/issues-${theme}-328.png` });
  }
  await issuePanel.evaluate((panel, width) => {
    panel.style.width = width;
  }, panelWidth);
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
    document.documentElement.style.removeProperty('--font-step');
  });
  const recoveredCalls = await send([query(''), query('core.state')]);
  assert.ok(recoveredCalls[0].error && recoveredCalls[1].result);
  const recoveredReply = page.locator('.message.assistant').last();
  const recoveredSummary = recoveredReply.locator('.agent-process > summary');
  await recoveredSummary.getByRole('img', executionIssue).waitFor();
  assert.equal(await recoveredSummary.getByText('1 tool issue', { exact: true }).count(), 1);
  assert.equal(await recoveredReply.locator('[data-outcome="failed"]').count(), 0);
  if (process.argv.includes('--timeline-only')) {
    assert.deepEqual(errors, []);
    console.log(
      'Agent chronology passed: interleaved work, complete batches, issue counts and separate diagnostics.',
    );
    return;
  }
  await page.evaluate(() => {
    window.toolReply = 'Change R1.\n```openpe\n[{"type":"setValue","ref":"R1","value":"56k"}]\n```';
  });
  await send([]);
  assert.equal(await page.evaluate(() => window.chatRequests.at(-1).requestTitle), undefined);
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify(window.chatRequests.at(-1).history)),
    /openpe_session/,
  );
  const proposalReply = page.locator('.message.assistant').last();
  await button('Apply to schematic').click();
  assert.equal(await proposalReply.locator('.agent-file-changes').count(), 0);
  await page.locator('.project-navigation .dirty-dot').waitFor();
  assert.equal(await page.locator('.editor-view-switch .dirty-dot').count(), 0);
  assert.equal(await page.locator('.app-header .dirty-dot').count(), 0);
  await button('Undo').click();
  current = await snapshot();
  assert.match(
    await firstTool.getByLabel('project.snapshot result', { exact: true }).innerText(),
    /revision/,
  );
  for (const [section, count] of [
    ['arguments', 0],
    ['result', 1],
  ]) {
    const preview = firstTool.getByRole('group', {
      name: `project.snapshot ${section} details`,
      exact: true,
    });
    assert.equal(await preview.getByText('Preview truncated', { exact: true }).count(), count);
  }
  await firstTool.getByText('Results', { exact: true }).waitFor();
  await firstTool.locator('summary').click();
  const props = { schematicId: project.schematic.id, partId: target.id, value: '47k' };
  const beforeNavigation = await snapshot();
  const navigation = await send([
    execute('workbench.selection', { ids: [target.id] }),
    execute('workbench.panel', { panel: 'parts' }),
    execute('workbench.view', { view: 'source' }),
    execute('workbench.view', { view: 'canvas' }),
  ]);
  assert.ok(
    navigation.every((response) => !response.error && response.result.status !== 'review-required'),
  );
  assert.equal(await page.locator('[data-tool-status="review"]').count(), 0);
  const afterNavigation = await snapshot();
  assert.deepEqual(afterNavigation.project, beforeNavigation.project);
  assert.equal(afterNavigation.undoDepth, beforeNavigation.undoDepth);
  // Pending reviews stay visible through later calls, completion and manual folding.
  await page.evaluate(() => {
    window.pauseToolCompletion = true;
    window.resumeToolCompletion = null;
  });
  const pendingRun = send([
    execute('part.properties', props),
    execute('part.properties', { ...props, value: '68k' }),
    query('core.state'),
  ]);
  await page.waitForFunction(() => typeof window.resumeToolCompletion === 'function');
  const pendingReply = page
    .locator('.message.assistant')
    .nth((await page.locator('.message.assistant').count()) - 1);
  assert.equal(
    await pendingReply.getByRole('button', { name: 'Apply part.properties', exact: true }).count(),
    2,
  );
  for (const control of await pendingReply
    .getByRole('button', { name: 'Apply part.properties', exact: true })
    .all())
    assert.equal(await control.isVisible(), true, 'Later calls cannot hide a pending review.');
  assert.equal(await pendingReply.locator('.agent-process [data-tool-status="review"]').count(), 0);
  await page.evaluate(() => {
    window.resumeToolCompletion();
    window.resumeToolCompletion = null;
  });
  await pendingRun;
  assert.equal(await pendingReply.locator('.agent-process[open]').count(), 0);
  assert.equal(await pendingReply.locator('[data-tool-status="review"]').count(), 2);
  for (const toggle of ['Enter', 'Space']) {
    await pendingReply.locator('.agent-process > summary').press(toggle);
    for (const control of await pendingReply
      .getByRole('button', { name: 'Apply part.properties', exact: true })
      .all())
      assert.equal(await control.isVisible(), true);
  }
  assert.equal(readPart(await snapshot()).value, target.value);
  await pendingReply
    .getByRole('button', { name: 'Reject part.properties', exact: true })
    .first()
    .click();
  assert.equal(
    await pendingReply.getByRole('button', { name: 'Apply part.properties', exact: true }).count(),
    1,
  );
  assert.equal(
    await pendingReply
      .getByRole('button', { name: 'Apply part.properties', exact: true })
      .evaluate((element) => document.activeElement === element),
    true,
    'Rejecting a focused review moves focus to the next pending Apply action.',
  );
  await pendingReply.getByRole('button', { name: 'Reject part.properties', exact: true }).click();
  assert.equal(
    await pendingReply
      .locator('.agent-process > summary')
      .evaluate((element) => document.activeElement === element),
    true,
    'Resolving the final review returns focus to its completed process header.',
  );

  const review = (await send([execute('part.properties', props)]))[0];
  assert.equal(review.result.status, 'review-required');
  await page.locator('[data-tool-status="review"]').waitFor();
  assert.equal(await page.locator('[data-tool-status="review"]').count(), 1);
  const reviewReply = page
    .locator('.message.assistant')
    .nth((await page.locator('.message.assistant').count()) - 1);
  const descriptor = (
    await send([query('capabilities.list', { ids: ['part.properties'], includeSchema: false })])
  )[0].result[0];
  const reviewDescription = reviewReply.locator('.tool-review-description');
  assert.equal(await reviewDescription.innerText(), descriptor.description);
  assert.equal(await reviewDescription.isVisible(), true);
  assert.deepEqual(
    await reviewReply.locator('[data-tool-status="review"]').evaluate((card) => {
      const details = card.querySelector(':scope > details').getBoundingClientRect();
      const description = card.querySelector('.tool-review-description').getBoundingClientRect();
      const actions = card.querySelector('.tool-actions').getBoundingClientRect();
      const [reject, apply] = Array.from(
        card.querySelectorAll('.tool-actions > button'),
        (button) => button.getBoundingClientRect(),
      );
      return [
        description.top - details.bottom,
        actions.top - description.bottom,
        apply.left - reject.right,
      ].map(Math.round);
    }),
    [4, 4, 4],
    'Review descriptions and controls have consistent spacing.',
  );
  assert.equal(await reviewReply.locator('.agent-tool-call > details[open]').count(), 0);
  assert.equal(await reviewReply.locator('.agent-file-changes').count(), 0);
  assert.equal(readPart(await snapshot()).value, target.value, 'Review cannot write before Apply.');
  await mkdir('test-results/agent-tools', { recursive: true });
  await page.locator('[data-tool-status="review"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/agent-tools/review.png', fullPage: true });
  const chatPanel = page.locator('.chat-panel:visible');
  const originalWidth = await chatPanel.evaluate((element) => element.style.width);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await chatPanel.evaluate((element) => {
      element.style.width = '328px';
    });
    await reviewDescription.scrollIntoViewIfNeeded();
    assert.equal(await reviewDescription.isVisible(), true);
    for (const name of ['Apply part.properties', 'Reject part.properties'])
      assert.equal(await reviewReply.getByRole('button', { name, exact: true }).isVisible(), true);
    assert.ok(
      await chatPanel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      'Review descriptions and controls must fit the narrow conversation panel.',
    );
    await reviewReply.screenshot({ path: `test-results/agent-tools/review-${theme}-narrow.png` });
  }
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });
  await chatPanel.evaluate((element, width) => {
    element.style.width = width;
  }, originalWidth);
  const apply = button('Apply part.properties');
  await apply.focus();
  await apply.evaluate((element) => {
    element.click();
    element.click();
  });
  await apply.waitFor({ state: 'hidden' });
  assert.equal(
    await reviewReply
      .locator('.agent-process > summary')
      .evaluate((element) => document.activeElement === element),
    true,
    'Applying the focused final review returns focus to the same reply header.',
  );
  current = await snapshot();
  await reviewReply.locator('.agent-process > summary').click();
  await reviewReply.locator('.agent-process[open]').waitFor({ state: 'attached' });
  await reviewReply.locator('.agent-tool-history > summary').click();
  await reviewReply.locator('[data-tool-status="applied"]').waitFor();
  assert.equal(await page.locator('[data-tool-status="applied"]').count(), 1);
  assert.equal(await reviewReply.locator('.agent-file-changes').count(), 0);
  assert.equal(await page.locator('.editor-view-switch .dirty-dot').count(), 0);
  await reviewReply.screenshot({ path: 'test-results/agent-tools/reply-changes.png' });
  assert.equal(readPart(current).value, '47k');
  assert.equal(current.undoDepth, 1, 'A reviewed command commits one Core transaction.');
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
  await page.evaluate(() => {
    window.toolReply = '```spice\nR1 out fb 47k\n```';
  });
  await send([]);
  const codeReply = page
    .locator('.message.assistant')
    .nth((await page.locator('.message.assistant').count()) - 1);
  const code = codeReply.locator('.agent-code-block pre');
  await code.focus();
  await code.dispatchEvent('keydown', {
    key: 's',
    ctrlKey: true,
    keyCode: 229,
    isComposing: false,
  });
  await code.press('Control+z');
  current = await snapshot();
  assert.equal(
    readPart(current).value,
    '47k',
    'Code-block keyboard focus cannot undo the circuit.',
  );
  assert.equal(current.undoDepth, 1);
  const wrapCode = codeReply.getByRole('button', { name: 'Wrap code', exact: true });
  await wrapCode.focus();
  await wrapCode.press('Control+z');
  current = await snapshot();
  assert.equal(current.undoDepth, 1, 'Code controls cannot invoke circuit undo shortcuts.');

  // Route the shortcut through the browser's actual focus after an asynchronous removal.
  await page.evaluate(() => {
    window.toolPlan = [
      { type: 'context-usage', usedTokens: 32000, windowTokens: 128000 },
      { type: 'text-delta', delta: 'Checking the new resistance.' },
    ];
    window.pauseToolCompletion = true;
  });
  await page.getByRole('textbox', { name: 'Message your agent' }).fill('Check R1.');
  await button('Send message').click();
  await page.getByText('Checking the new resistance.', { exact: true }).waitFor();
  const usage = page.getByRole('group', { name: 'Context usage', exact: true });
  assert.ok(await usage.isVisible(), 'The live reply must show the reported context usage.');
  await button('Attach files').focus();
  await page.keyboard.press('Tab');
  assert.ok(await usage.evaluate((element) => document.activeElement === element));
  await page.evaluate(() => window.emitToolEvent({ type: 'context-usage-cleared' }));
  await usage.waitFor({ state: 'detached' });
  await page.keyboard.press('ControlOrMeta+z');
  await page.evaluate(() => window.resumeToolCompletion());
  await button('Send message').waitFor();
  current = await snapshot();
  assert.equal(current.undoDepth, 1, 'Clearing focused context usage cannot undo the circuit.');
  assert.equal(readPart(current).value, '47k');
  await button('Undo').click();
  current = await snapshot();
  assert.equal(readPart(current).value, target.value);
  assert.equal(current.undoDepth, 0);
  assert.equal(
    await page.locator('.project-navigation .dirty-dot').count(),
    0,
    'Undo to baseline clears dirty.',
  );

  // Rejection has a visible terminal state and never reaches the Core.
  await send([execute('part.properties', props)]);
  const reject = button('Reject part.properties');
  await reject.focus();
  assert.equal(
    await reject.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          keyCode: 229,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
    false,
    'Composing keyboard input cannot activate review controls.',
  );
  await reject.press('Enter');
  const rejectedReply = page.locator('.message.assistant').last();
  await rejectedReply.locator('.agent-process > summary').click();
  await rejectedReply.locator('.agent-tool-history > summary').click();
  await rejectedReply.locator('.agent-process[open]').waitFor({ state: 'attached' });
  await rejectedReply.locator('[data-tool-status="rejected"]').waitFor();
  assert.equal(await rejectedReply.locator('[data-tool-status="rejected"]').count(), 1);
  assert.equal((await snapshot()).undoDepth, 0);

  for (const mode of ['draft', 'hidden']) {
    await send([execute('part.properties', props)]);
    const backgroundReply = page.locator('.message.assistant').last();
    const backgroundReject = backgroundReply.getByRole('button', {
      name: 'Reject part.properties',
      exact: true,
      includeHidden: true,
    });
    const draft = page.getByRole('textbox', { name: 'Message your agent', exact: true });
    await draft.fill('Preserve my separate draft');
    await draft.evaluate((element) => element.setSelectionRange(2, 8));
    const panel = page.locator('.chat-panel');
    if (mode === 'hidden')
      await panel.evaluate((element) => {
        element.style.display = 'none';
      });
    await backgroundReject.evaluate((element) => element.click());
    await backgroundReject.waitFor({ state: 'detached' });
    if (mode === 'draft')
      assert.deepEqual(
        await draft.evaluate((element) => [
          document.activeElement === element,
          element.selectionStart,
          element.selectionEnd,
          element.value,
        ]),
        [true, 2, 8, 'Preserve my separate draft'],
        'Background review resolution preserves another focused draft and its selection.',
      );
    else
      await panel.evaluate((element) => {
        element.style.removeProperty('display');
      });
    assert.equal(
      await backgroundReply
        .locator('.agent-process > summary')
        .evaluate((element) => document.activeElement === element),
      false,
      'Background/hidden review resolution cannot reclaim focus on completion or reveal.',
    );
    await draft.fill('');
  }

  // A bounded preview cannot hide arguments from a human reviewing a large command.
  const longValue = 'x'.repeat(8000) + '-full-command-tail';
  await send([execute('part.properties', { ...props, value: longValue })]);
  const longReview = page.locator('[data-tool-status="review"]');
  await longReview.locator(':scope > details > summary').click();
  const deliveriesBeforeReading = await page.evaluate(() => [
    window.chatRequests.length,
    window.toolResponses.length,
  ]);
  const fullCommand = longReview.getByLabel('part.properties arguments', { exact: true });
  await fullCommand.getByText(longValue, { exact: true }).waitFor();
  await longReview.locator(':scope > details > summary').press('Tab');
  assert.equal(
    await fullCommand.evaluate((element) => element === document.activeElement),
    true,
    'The Arguments reader is the first focus target after expanding the tool.',
  );
  assert.equal(await longReview.locator('.tool-preview :is(button, summary)').count(), 0);
  assert.equal(await longReview.getByRole('button', { name: /^Copy / }).count(), 0);
  assert.deepEqual(
    await page.evaluate(() => [window.chatRequests.length, window.toolResponses.length]),
    deliveriesBeforeReading,
    'Inspecting the full command leaves the pending review and request counts intact.',
  );
  assert.equal(await longReview.getAttribute('data-tool-status'), 'review');
  await button('Reject part.properties').click();

  // Observations are visible and duplicate transport frames create one card.
  await page.evaluate(() => {
    window.duplicateNextTool = true;
  });
  await send([{ tool: 'openpe_observe', arguments: {} }]);
  await page.locator('.message.assistant').last().locator('.agent-process > summary').click();
  await page.locator('.message.assistant').last().locator('.agent-tool-history > summary').click();
  await page.locator('.message.assistant').last().locator('.agent-tool-call').waitFor();
  assert.equal(
    await page.locator('.message.assistant').last().locator('.agent-tool-call').count(),
    1,
  );
  assert.match(
    await page.locator('.agent-tool-call').last().locator('summary').getAttribute('aria-label'),
    /openpe_observe/,
  );

  // A reviewed command operates on current data, including after a human edit.
  await send([execute('part.properties', { ...props, value: '82k' })]);
  await button('Redo').click();
  await button('Apply part.properties').click();
  await page.locator('.message.assistant').last().locator('.agent-process > summary').click();
  await page.locator('.message.assistant').last().locator('.agent-tool-history > summary').click();
  await page.locator('.message.assistant').last().locator('[data-tool-status="applied"]').waitFor();
  assert.equal(readPart(await snapshot()).value, '82k');
  assert.equal((await snapshot()).undoDepth, 2);
  await button('Undo').click();
  await button('Undo').click();

  // Auto uses the same Core handlers for movement and multi-leg wiring.
  const permission = page.getByRole('combobox', { name: 'Agent permissions', exact: true });
  await permission.click();
  await page.getByRole('option', { name: /^Auto\b/ }).click();
  current = await snapshot();
  await page.evaluate(() => {
    window.duplicateNextTool = true;
  });
  const moved = await send([
    execute('schematic.move', {
      schematicId: project.schematic.id,
      ids: [target.id],
      delta: { x: 1.27, y: 0 },
    }),
  ]);
  assert.equal(moved[0].error, undefined);
  assert.equal(
    await page.locator('.message.assistant').last().locator('.agent-file-changes').count(),
    0,
  );
  await page.locator('.project-navigation .dirty-dot').waitFor();
  current = await snapshot();
  assert.equal(readPart(current).x, target.x + 1.27);
  await send([
    execute('schematic.move', {
      schematicId: project.schematic.id,
      ids: [target.id],
      delta: { x: 0, y: 0 },
    }),
  ]);
  assert.equal(
    await page.locator('.message.assistant').last().locator('.agent-file-changes').count(),
    0,
  );
  const oldWires = parseProject(JSON.stringify(current.project)).schematic.wires.length;
  const wired = await send([
    execute('schematic.wire', {
      schematicId: project.schematic.id,
      points: [
        { x: 254, y: 254 },
        { x: 266.7, y: 254 },
        { x: 266.7, y: 266.7 },
      ],
    }),
  ]);
  assert.equal(wired[0].error, undefined);
  current = await snapshot();
  assert.equal(current.undoDepth, 2);
  assert.equal(parseProject(JSON.stringify(current.project)).schematic.wires.length, oldWires + 2);

  await button('Source').click();
  await selectSourceFile(page, 'tools.kicad_pro').catch(async (error) => {
    throw new Error(
      `${error.message}\n${errors.join('\n')}\n${(await page.locator('body').innerText()).slice(-5000)}`,
    );
  });
  await page.getByRole('region', { name: 'Project source', exact: true }).waitFor();
  if (errors.length) throw new Error(errors.join('\n'));
  const originalProjectSource = await readSource(page);
  JSON.parse(originalProjectSource);
  const validSourceDraft = originalProjectSource + '\n ';
  await fillSource(page, validSourceDraft);
  const inspectDraft = await send([
    execute('workbench.view', { view: 'source' }),
    execute('workbench.panel', { panel: null }),
  ]);
  assert.ok(
    inspectDraft.every(
      (response) => !response.error && response.result.status !== 'review-required',
    ),
  );
  assert.equal(await readSource(page), validSourceDraft);
  const blockedNavigation = (await send([execute('workbench.view', { view: 'canvas' })]))[0];
  assert.match(blockedNavigation.error, /pending Source/);
  assert.equal(await readSource(page), validSourceDraft);
  assert.equal((await snapshot()).undoDepth, 2);
  await fillSource(page, '{invalid source');
  assert.equal(await readSource(page), '{invalid source');
  current = await snapshot();
  assert.equal(current.sourcePending, true);
  assert.equal(current.sourceDraft, null, 'Agent snapshots do not expose native draft bytes.');
  assert.ok(current.draftCharacters > 0);
  const blocked = (await send([execute('part.properties', props)]))[0];
  assert.match(blocked.error, /Source|source/);
  const failedReply = page.locator('.message.assistant').last();
  await failedReply.locator('.agent-process > summary').click();
  await failedReply.locator('.agent-tool-history > summary').click();
  const failedTool = failedReply.locator('.agent-tool-call').last();
  await failedTool.waitFor();
  assert.equal(await failedTool.getAttribute('data-tool-status'), 'failed');
  await failedTool.locator(':scope > details > summary').press('Enter');
  const toolError = failedTool.getByRole('region', { name: 'Tool error', exact: true });
  const requestsBeforeReadingError = await page.evaluate(() => [
    window.chatRequests.length,
    window.toolResponses.length,
  ]);
  assert.equal(await toolError.textContent(), blocked.error);
  assert.equal(await failedTool.getByRole('button', { name: /^Copy / }).count(), 0);
  await toolError.press('End');
  assert.deepEqual(
    await page.evaluate(() => [window.chatRequests.length, window.toolResponses.length]),
    requestsBeforeReadingError,
  );
  assert.equal(await failedTool.getAttribute('data-tool-status'), 'failed');
  const pending = await snapshot();
  assert.equal(pending.undoDepth, 2);
  assert.equal(pending.sourcePending, true);
  assert.equal(await readSource(page), '{invalid source');
  assert.equal(readPart(pending).value, target.value);
  assert.equal(errors.length, 0, errors.join('\n'));
  for (const width of [328, 480]) {
    await page.locator('.chat-panel:visible').evaluate((el, width) => {
      el.style.width = `${width}px`;
    }, width);
    assert.ok(
      await page
        .locator('.chat-scroll:visible')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  }
  await mkdir('test-results/agent-tools', { recursive: true });
  await page.screenshot({ path: 'test-results/agent-tools/workbench.png', fullPage: true });

  const manualName =
    'Review the LM2596 buck converter, feedback network, transient response and PCB layout';
  await page.locator('.project-session[aria-current="true"]').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Conversation actions', exact: true })
    .getByRole('menuitem', { name: 'Rename', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill(manualName);
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click();
  await page.evaluate(() => {
    window.toolReply =
      '```openpe_session\n{"title":"Do not replace my name"}\n```\nThe reviewed converter remains a draft.';
  });
  await send([]);
  await page.getByRole('heading', { name: manualName, exact: true }).waitFor();
  assert.doesNotMatch(
    await page.locator('.message.assistant').last().innerText(),
    /openpe_session|Do not replace my name/,
  );
  await page.setViewportSize({ width: 2000, height: 920 });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.locator('.chat-panel:visible').evaluate((el) => {
      el.style.width = '1040px';
    });
    assert.ok(
      await page
        .locator('.chat-transcript:visible')
        .evaluate((el) => el.getBoundingClientRect().width > 800),
      'The transcript expands with a wide Agent panel.',
    );
    assert.ok(
      await page
        .locator('.chat-panel:visible .composer-stack')
        .evaluate((el) => el.getBoundingClientRect().width > 800),
      'The composer expands with a wide Agent panel.',
    );
    await page
      .locator('.chat-panel:visible')
      .screenshot({ path: `test-results/agent-tools/conversation-${theme}.png` });
  }
  console.log(
    'Agent capability UI checks passed: live Core queries, current-state Review/Auto, undo/dirty, Auto move/wire and pending Source.',
  );
}
async function captureChanges(page, name) {
  await mkdir('test-results/agent-tools', { recursive: true });
  await page.mouse.move(0, 0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.screenshot({
      path: `test-results/agent-tools/${name}-${theme}.png`,
      animations: 'disabled',
    });
  }
}

async function checkRuleNavigation(page, { pcb }, tools, switchSession) {
  const { button, apply, execute, readLayout } = tools;
  const boardId = pcb.id;
  const {
    results: [vin],
  } = await apply(execute('layout.net', { boardId, name: 'VIN' }));
  const route = (width, y) =>
    execute('layout.route', {
      boardId,
      netId: vin.netId,
      width,
      clearance: 0.25,
      legs: [
        {
          layer: 'F.Cu',
          points: [
            { x: 20, y },
            { x: 40, y },
          ],
        },
      ],
    });
  const { list, results } = await apply(route(0.1, 10), route(0.25, 30));
  const [narrow, normal] = results.map(({ trackIds }) => ({ kind: 'track', id: trackIds[0] }));
  const layout = page.getByTestId('layout-canvas');
  const marker = layout.locator('[data-rule-check-marker]');
  const issue = page.getByRole('dialog', { name: 'Rule' }).getByRole('button', {
    name: 'Locate issue: Track width 0.1 mm is below 0.2 mm.',
    exact: true,
  });
  await button('Layout').click();
  await layout.waitFor();
  await button('Rule').click();
  await issue.click();
  await marker.waitFor();
  const before = await readLayout();
  assert.deepEqual(before.selection, [narrow]);
  assert.equal(before.undoDepth, 3);

  await list.getByRole('button', { name: 'Locate Track (30, 30 mm), Routed', exact: true }).click();
  assert.deepEqual((await readLayout()).selection, [normal]);
  assert.equal(await marker.count(), 0);
  assert.ok(await issue.isVisible());
  await layout.press('e');
  const width = page.locator('.layout-inspector input[aria-label="Width (mm)"]');
  await width.fill('-1');
  await width.blur();
  assert.equal(await width.getAttribute('aria-invalid'), 'true');

  const sidebar = button('Toggle sidebar');
  const action = switchSession ? 'switching conversations' : 'hiding the sidebar';
  if (switchSession) {
    const other = page.locator('.project-session[data-session-id="other-session"]');
    await other.click();
    assert.equal(await other.getAttribute('aria-current'), 'true');
  } else {
    await sidebar.click();
    assert.equal(await sidebar.getAttribute('aria-pressed'), 'false');
  }
  // Inspect the draft before reopening Chat to query the selection and history.
  assert.deepEqual(
    {
      visible: await width.isVisible(),
      width: await width.inputValue(),
      invalid: await width.getAttribute('aria-invalid'),
      markers: await marker.count(),
    },
    { visible: true, width: '-1', invalid: 'true', markers: 0 },
    `Keep the Layout draft after ${action}.`,
  );
  assert.ok(await issue.isVisible());
  if (!switchSession) {
    await captureChanges(page, 'layout-draft');
    await sidebar.click();
  }
  const after = await readLayout();
  assert.deepEqual(after.selection, [normal]);
  assert.ok(after.inspector);
  assert.equal(after.undoDepth, before.undoDepth);
  assert.equal(await marker.count(), 0);

  await width.press('Escape');
  assert.equal(Number(await width.inputValue()), 0.25);
  assert.equal(await width.getAttribute('aria-invalid'), null);
  await issue.click();
  await marker.waitFor();
  const restored = await readLayout();
  assert.deepEqual(restored.selection, [narrow]);
  assert.equal(restored.undoDepth, before.undoDepth);
  console.log(
    `Layout retained the invalid width and selection after ${action}. DRC located the original track again.`,
  );
}

async function checkBoardChanges(page, { pcb }, tools) {
  await tools.button('Layout').click();
  await page.getByTestId('layout-canvas').waitFor();
  await checkRectangleChanges(pcb.id, tools);
  await checkGraphicChanges(pcb.id, tools);
}

async function checkRectangleChanges(boardId, { execute, apply, readLayout }) {
  const corners = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 30 },
    { x: 0, y: 30 },
  ];
  const { results } = await apply(
    ...corners.map((start, i) =>
      execute('layout.graphic', {
        boardId,
        graphic: { start, end: corners[(i + 1) % 4], layer: 'Edge.Cuts', width: 0.1 },
      }),
    ),
  );
  const edges = results.map(({ graphicId }) => ({ kind: 'graphic', id: graphicId }));
  const selection = [edges[0]];
  const { list } = await apply(
    execute('layout.rectangle.resize', {
      boardId,
      selection,
      bounds: { minX: 0, minY: 0, maxX: 40, maxY: 45 },
    }),
    execute('layout.rectangle.properties', { boardId, selection, width: 0.3 }),
  );
  const rows = list.getByRole('button');
  assert.equal(await rows.count(), 2);
  assert.equal(
    await rows.first().getAttribute('aria-label'),
    'Locate Graphic (40, 22.5 mm) + 2 more, Resized rectangle',
  );
  assert.equal(
    await rows.last().getAttribute('aria-label'),
    'Locate Graphic (20, 0 mm) + 3 more, Updated properties',
  );
  for (const [index, edge] of [edges[1], edges[0]].entries()) {
    await rows.nth(index).click();
    assert.deepEqual((await readLayout()).selection, [edge]);
  }
  await apply(execute('layout.delete', { boardId, selection: edges.slice(0, 2) }));
  for (const row of await rows.all()) {
    await row.click();
    assert.deepEqual((await readLayout()).selection, [edges[2]]);
  }
  await apply(execute('layout.delete', { boardId, selection: edges.slice(2) }));
  console.log(
    'Rectangle changes located the first surviving changed edge after resize and width edits.',
  );
}

async function checkGraphicChanges(boardId, { execute, apply, readLayout }) {
  const arc = {
    kind: 'arc',
    start: { x: 10, y: 0 },
    mid: { x: 20, y: 0.1 },
    end: { x: 30, y: 0 },
    layer: 'F.SilkS',
    width: 0.1,
  };
  const square = {
    kind: 'polygon',
    start: { x: 0, y: 0 },
    points: [
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
    end: { x: 0, y: 100 },
    layer: 'Edge.Cuts',
    width: 0.1,
    fill: false,
  };
  const { list, results } = await apply(
    ...[arc, square].map((graphic) => execute('layout.graphic', { boardId, graphic })),
  );
  const rows = list.getByRole('button');
  assert.equal(await rows.count(), 2);
  for (const [index, samples] of [
    [arc.start, arc.mid, arc.end],
    [square.start, ...square.points, square.end],
  ].entries()) {
    await rows.nth(index).click();
    const { selection, viewport } = await readLayout();
    assert.deepEqual(selection, [{ kind: 'graphic', id: results[index].graphicId }]);
    const { x, y, width, height } = viewport;
    for (const point of samples)
      assert.ok(
        point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height,
        `Show the ${index ? 'outline' : 'arc'} at ${JSON.stringify(point)} in ${JSON.stringify(viewport)}`,
      );
  }
  assert.match(await rows.first().innerText(), /Graphic \(20, 0\.05 mm\)/);
  console.log('Layout framed the shallow arc and all four corners of the hollow 100 mm square.');
}

async function checkUnitChanges(page, { schematic }, { send, execute }) {
  const [a, b] = schematic.parts;
  const results = await send(
    [a, b].map(({ id }) =>
      execute('schematic.move', {
        schematicId: schematic.id,
        ids: [id],
        delta: { x: 1.27, y: 0 },
      }),
    ),
    async (input) => {
      await input.pressSequentially('Move @U1A');
      await input.press('Enter');
      await input.pressSequentially('and @U1B');
      await input.press('Enter');
    },
  );
  for (const result of results) assert.ok(result.result?.revision, result.error);
  const links = page.locator('.agent-user-reference');
  const rows = page.locator('.agent-turn-changes button');
  assert.deepEqual(await links.allTextContents(), ['@U1A', '@U1B']);
  assert.deepEqual(await rows.locator('strong').allTextContents(), ['U1A', 'U1B']);
  for (const controls of [links, rows]) {
    for (const [index, unit] of [a, b].entries()) {
      await controls.nth(index).click();
      await page.locator(`.part.is-selected[data-selection-id="${unit.id}"]`).waitFor();
      const selected = page.locator('.part.is-selected');
      assert.equal(await selected.count(), 1);
    }
  }
  await captureChanges(page, 'symbol-unit-changes');
  console.log('References and changes located U1A and U1B individually.');
}

async function checkFootprintChanges(page, { schematic }, { send, query, execute }) {
  const target = schematic.parts.find((part) => part.ref === 'R1');
  const schematicId = schematic.id;
  const footprint = (libraryId) =>
    execute('part.footprint', { schematicId, partId: target.id, libraryId });
  await page.evaluate(() => {
    window.toolReply = 'I assigned a two-pin footprint to R1 and then cleared it.';
  });
  const results = await send(
    [footprint('Test:TwoPin'), footprint('')],
    'Assign a two-pin footprint to R1, then clear the assignment.',
  );
  for (const result of results) assert.ok(result.result?.revision, result.error);
  const assignments = page.locator('.agent-turn-changes').first();
  assert.deepEqual(
    await assignments
      .getByRole('button')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label'))),
    ['Locate R1, Assigned footprint', 'Locate R1, Cleared footprint'],
  );
  for (const [index, row] of (await assignments.getByRole('button').all()).entries()) {
    await row.click();
    await page.locator('[data-testid="part-R1"].is-selected').waitFor();
    if (!index) await captureChanges(page, 'footprint-changes');
    const [state] = await send([query('workbench.state')]);
    assert.deepEqual(state.result.ui.selection, [target.id]);
  }
  console.log('Assignment and clearing both located R1 with distinct actions.');
}

async function checkSourceValueChanges(page, { schematic }, { send, query, execute, apply }) {
  const source = schematic.parts.find((part) => part.ref === 'V1');
  const set = (ref, value) => ({ type: 'setValue', ref, value });
  const edit = (...operations) =>
    execute('schematic.operations', { schematicId: schematic.id, operations });
  for (const [command, label] of [
    [edit(set('V1', '18')), 'V1'],
    [edit(set('V1', '15'), set('R3', '120')), 'V1 + 1 more'],
  ]) {
    const { list } = await apply(command);
    const row = list.getByRole('button');
    assert.equal(await row.count(), 1);
    assert.equal(await row.getAttribute('aria-label'), `Locate ${label}, Edited components`);
    await row.click();
    await page.locator('[data-testid="part-V1"].is-selected').waitFor();
    const [state] = await send([query('workbench.state')]);
    assert.deepEqual(state.result.ui.selection, [source.id]);
  }
  console.log('Voltage changes located V1 alone and in a two-component edit.');
}

async function checkParameterChanges(page, { schematic }, { send, query, execute, apply, button }) {
  const { openSchematicPanel } = await import('./schematic-visualization-test-helpers.mjs');
  const { partFields } = await tsImport('../lib/library.ts', import.meta.url);
  const { fieldId } = await tsImport('../lib/schematic-edit.ts', import.meta.url);
  const source = schematic.parts.find((part) => part.ref === 'V1');
  const schematicId = schematic.id;
  const id = fieldId(source.id, 'Sim.Params');
  const { list } = await apply(
    execute('schematic.text.position', { schematicId, id, position: { x: 40, y: 50 } }),
  );
  const row = list.getByRole('button', { name: 'Locate V1 · Sim.Params, Moved text' });
  const notice = list.getByRole('status');
  const selection = async () => (await send([query('workbench.state')]))[0].result.ui.selection;
  await row.click();
  assert.deepEqual(await selection(), [id]);
  await apply(
    execute('part.properties', {
      schematicId,
      partId: source.id,
      value: '12',
      fields: Object.entries(partFields(source))
        .filter(([name]) => !name.startsWith('Sim.'))
        .map(([name, value]) => ({ name, value })),
    }),
  );
  await page.getByTestId('part-V1').waitFor();
  await row.click();
  assert.match(await notice.innerText(), /no longer in the design/);
  await button('Undo').click();
  await row.click();
  assert.deepEqual(await selection(), [id]);
  assert.equal(await notice.count(), 0);
  const layers = await openSchematicPanel(page, 'Visualization');
  const values = layers.getByRole('checkbox', { name: 'Values', exact: true });
  await values.uncheck();
  await row.click();
  assert.match(await notice.innerText(), /visibility and selection filters/);
  assert.deepEqual(await selection(), []);
  assert.equal(await values.isChecked(), false);
  console.log(
    'Parameter links distinguished removal, Undo and hidden Values with V1 still present.',
  );
}

async function checkBlockedReference(page, link, editor) {
  await link.press('Enter');
  const notice = page.getByRole('alert').filter({ hasText: /Finish pending edits/ });
  await notice.or(page.locator('[data-testid="schematic-canvas"]:visible')).waitFor();
  assert.ok(await editor.isVisible(), 'A sent reference must keep the pending edit in its editor.');
  assert.ok(await notice.isVisible());
  await page.getByRole('button', { name: 'Dismiss message', exact: true }).click();
}

async function checkLinkedChanges(page, { pcb: board }, { send, query, execute, button }) {
  const { setLayoutVisibility, toggleLayoutVisualization } =
    await import('./visualization-test-helpers.mjs');
  const { newModelCadObject } = await tsImport('../lib/model-cad.ts', import.meta.url);
  const boardId = board.id;
  const [owner] = board.footprints;
  const [pad, other] = owner.pads;
  const reference = owner.graphics.find((item) => item.text?.property === 'Reference');
  const text = { kind: 'graphic', id: reference.id };
  const object = newModelCadObject(board, 'box');
  object.name = 'Cover';
  const results = await send(
    [
      execute('layout.move', { boardId, selection: [text], delta: { x: 1, y: 0 } }),
      execute('layout.pad.properties', {
        boardId,
        padId: pad.id,
        changes: { size: { x: 1.9, y: 1.5 } },
      }),
      execute('modelCad.add', { boardId, object }),
    ],
    async (input) => {
      await input.pressSequentially('Update @R1');
      await input.press('Enter');
    },
  );
  const link = page.locator('.agent-user-reference', { hasText: '@R1' });
  for (const result of results) assert.ok(result.result?.revision, result.error);
  const list = page.locator('.agent-turn-changes').first();
  const caption = list.getByRole('button', { name: /Footprint text/ });
  const terminal = list.getByRole('button', { name: /R1 · Pad 1/ });
  const cover = list.getByRole('button', { name: /Cover/ });
  const notice = list.getByRole('status');
  const layout = page.getByTestId('layout-canvas');
  const inspect = async () => {
    const [state, history, project] = await send([
      query('workbench.state'),
      query('history.get'),
      query('project.get'),
    ]);
    return {
      view: state.result.ui.layoutView,
      depth: history.result.undoDepth,
      footprint: parseProject(JSON.stringify(project.result)).pcb.footprints[0],
    };
  };
  await page.getByTestId('part-R1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Highlight in Assembly' }).click();
  const component = page.getByRole('region', { name: 'Component properties', exact: true });
  const rotation = component.getByLabel('Rotation (°)', { exact: true });
  await rotation.fill('999');
  await rotation.blur();
  const error = await rotation.getAttribute('aria-description');
  assert.match(error, /360/);
  const assembly = page.locator('.pcb-model-canvas');
  await checkBlockedReference(page, link, assembly);
  for (const attempt of [
    () => cover.click(),
    () => cover.press('Enter'),
    () => caption.press('Space'),
  ]) {
    await attempt();
    assert.ok(await component.isVisible(), 'Keep the selected component and its invalid rotation.');
    assert.equal(await component.getByLabel('Component reference').inputValue(), 'R1');
    assert.equal(await rotation.inputValue(), '999');
    assert.equal(await rotation.getAttribute('aria-invalid'), 'true');
    assert.equal(await rotation.getAttribute('aria-description'), error);
    assert.equal(await assembly.getAttribute('data-cad-selection-count'), '0');
    await notice.filter({ hasText: /Assembly Properties/ }).waitFor();
    assert.equal((await inspect()).depth, 3);
  }
  await rotation.press('Escape');
  await cover.press('Space');
  await page.locator('.pcb-model-canvas[data-cad-selection-count="1"]').waitFor();
  assert.equal(await page.getByLabel('Solid name', { exact: true }).inputValue(), 'Cover');
  assert.equal(await notice.count(), 0);

  await caption.click();
  await layout.waitFor();
  assert.deepEqual((await inspect()).view.selection, [text]);
  assert.equal(await notice.count(), 0);
  await setLayoutVisibility(page, 'F.SilkS', false);
  await caption.press('Enter');
  await notice.filter({ hasText: /selection filters/ }).waitFor();
  assert.deepEqual((await inspect()).view.selection, []);
  await setLayoutVisibility(page, 'F.SilkS', true);

  const filters = page.getByRole('group', { name: 'Selection', exact: true });
  const pads = filters.getByRole('checkbox', { name: 'Pads', exact: true });
  const footprints = filters.getByRole('checkbox', { name: 'Footprints', exact: true });
  const highlighted = (id) => layout.locator(`[data-pad-id="${id}"] [data-selection-only]`);
  async function expectPad(eligible) {
    await terminal.click();
    const { view } = await inspect();
    assert.deepEqual(view.selection, [], 'Pad inspection must never select the owner.');
    assert.equal(view.inspectedPadId, eligible ? pad.id : '');
    assert.equal((await highlighted(pad.id).count()) > 0, eligible);
    assert.equal(await highlighted(other.id).count(), 0);
    if (eligible) assert.equal(await notice.count(), 0);
    else assert.match(await notice.innerText(), /selection filters/);
  }
  await expectPad(true);
  await toggleLayoutVisualization(page, 'Selection');
  await footprints.uncheck();
  await expectPad(true);
  await footprints.check();
  await pads.uncheck();
  await expectPad(false);
  await pads.check();
  await setLayoutVisibility(page, 'F.Cu', false);
  await setLayoutVisibility(page, 'B.Cu', false);
  await expectPad(false);
  await setLayoutVisibility(page, 'F.Cu', true);
  await setLayoutVisibility(page, 'B.Cu', true);
  await setLayoutVisibility(page, 'Footprints', false);
  await expectPad(false);
  await setLayoutVisibility(page, 'Footprints', true);

  // Submit a real pointer move and try to navigate before Core publishes the new position.
  await page.evaluate(() => {
    window.holdPlacement = true;
  });
  const screen = (x) =>
    layout.evaluate(
      (svg, at) => {
        const point = new DOMPoint(at.x, at.y).matrixTransform(svg.getScreenCTM());
        return { x: point.x, y: point.y };
      },
      { x, y: owner.y },
    );
  const start = await screen(owner.x + pad.x);
  const end = await screen(owner.x + pad.x + 2);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.locator('[data-layout-motion-active="true"]').waitFor();
  await page.mouse.up();
  await page.waitForFunction(() => !!window.releasePlacement);
  await page.locator('[data-motion-pending="true"]').waitFor();
  await checkBlockedReference(page, link, layout);
  await caption.click();
  assert.equal(
    await page.evaluate(() => window.placementSignal.aborted),
    false,
    'Keep the submitted move.',
  );
  await notice.filter({ hasText: /Layout.*finish/ }).waitFor();
  await cover.press('Enter');
  assert.ok(await layout.isVisible());
  assert.equal(await page.evaluate(() => window.placementSignal.aborted), false);
  await page.evaluate(() => window.releasePlacement());
  await page.locator('[data-motion-pending]').waitFor({ state: 'detached' });
  const moved = await inspect();
  assert.equal(moved.depth, 4);
  assert.ok(Math.abs(moved.footprint.x - owner.x - 2) < 1e-6, 'Publish the submitted 2 mm move.');
  await button('Undo').click();
  const restored = await inspect();
  assert.equal(restored.depth, 3);
  assert.equal(restored.footprint.x, owner.x);
  await caption.press('Space');
  assert.deepEqual((await inspect()).view.selection, [text]);
  assert.equal(await notice.count(), 0);

  await toggleLayoutVisualization(page, 'Selection');
  const locked = filters.getByRole('checkbox', { name: 'Locked items', exact: true });
  for (const target of [
    { kind: 'pad', id: pad.id },
    { kind: 'footprint', id: owner.id },
  ]) {
    const [lock] = await send([
      execute('layout.lock', { boardId, targets: [target], locked: true }),
    ]);
    assert.ok(lock.result?.revision, lock.error);
    await expectPad(false);
    await locked.check();
    await expectPad(true);
    await locked.uncheck();
    await button('Undo').click();
  }
  console.log(
    'Linked component changes passed for Assembly drafts, footprint text, pads and pending Layout moves.',
  );
}
async function checkInBrowser(changesOnly) {
  const browser = await chromium.launch({
    channel:
      process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true,
    // Enable the headless browser's GPU for the Assembly selection check.
    args: changesOnly ? ['--enable-gpu'] : [],
  });
  try {
    await runChecks(browser, changesOnly);
    if (changesOnly) {
      const { twoUnitSymbol } = await tsImport(
        '../tests/fixtures/two-unit-symbol.ts',
        import.meta.url,
      );
      await runChecks(browser, true, {
        project: createProject(twoUnitSymbol().board),
        check: checkUnitChanges,
      });
      const { createBlankProject } = await tsImport(
        '../lib/create-blank-project.ts',
        import.meta.url,
      );
      for (const switchSession of [false, true]) {
        await runChecks(browser, true, {
          project: createBlankProject(),
          rulePanel: true,
          otherSession: switchSession,
          check: (page, project, tools) => checkRuleNavigation(page, project, tools, switchSession),
        });
      }
      await runChecks(browser, true, { project: createBlankProject(), check: checkBoardChanges });
      const { createReferenceExample } = await tsImport(
        '../lib/reference-examples.ts',
        import.meta.url,
      );
      const { parameterizedHomeProject } = await tsImport(
        '../tests/fixtures/model-parameters.ts',
        import.meta.url,
      );
      await runChecks(browser, true, {
        project: createReferenceExample('reference-lm2596-to220-5-buck'),
        check: checkSourceValueChanges,
      });
      await runChecks(browser, true, {
        project: parameterizedHomeProject('PULSE'),
        check: checkParameterChanges,
      });
      const linked = await linkedProject();
      await runChecks(browser, true, {
        project,
        detail: linked.detail,
        check: checkFootprintChanges,
      });
      await runChecks(browser, true, {
        ...linked,
        check: checkLinkedChanges,
        holdPlacement: true,
      });
    }
  } finally {
    await browser.close();
  }
}
if (!netDelete && !organizeOnly && !process.argv.includes('--timeline-only'))
  await checkInBrowser(true);
if (!process.argv.includes('--changes')) await checkInBrowser(false);
