import { readFile } from 'node:fs/promises';
import { buildRendererFixture, fixtureResponse } from '../../test-support/renderer.mjs';
import { tsImport } from 'tsx/esm/api';

const { defaultAgentPreferences } = await tsImport(
  '../../../lib/workspace-state.ts',
  import.meta.url,
);

function document(id, name, source) {
  const sessionId = `${name}-session`;
  return {
    id,
    source,
    sourceDraft: null,
    dirty: false,
    filename: `${name}.kicad_pro`,
    sessions: [{ id: sessionId, messages: [], draft: '' }],
    activeSessionId: sessionId,
  };
}

// A real desktop renderer with in-memory recovery and no native file grants.
export async function mountLayout(page, { source, boardless, save, exportImage, library }) {
  const documents = [document('00000000-0000-4000-8000-000000000001', 'layout', source)];
  if (boardless)
    documents.push(document('00000000-0000-4000-8000-000000000002', 'boardless', boardless));
  let state = {
    version: 2,
    documents,
    activeDocumentId: documents[0].id,
    ...defaultAgentPreferences,
  };
  const mountFixture = await buildRendererFixture();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error);
  });
  await page.exposeFunction('writeLayoutSave', save);
  if (exportImage) await page.exposeFunction('writeLayoutImage', exportImage);
  await page.addInitScript((canExport) => {
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      newFile: async () => crypto.randomUUID(),
      releaseFile: async () => {},
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      save: async ({ source, name }) => {
        await window.writeLayoutSave(source);
        window.layoutSaveCount = (window.layoutSaveCount ?? 0) + 1;
        return { name };
      },
      historyList: async () => ({ version: '', commits: [], more: false, needsSave: true }),
    };
    if (canExport)
      window.openpe.exportImage = async (image) => {
        await window.writeLayoutImage(image);
        return { name: 'layout.png' };
      };
  }, Boolean(exportImage));
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') state = route.request().postDataJSON();
      if (route.request().method() === 'DELETE') state = null;
      return route.fulfill({ json: state });
    }
    const json = fixtureResponse(url.pathname);
    if (json !== undefined) return route.fulfill({ json });
    if (url.pathname === '/api/library-model' || url.pathname === '/api/libraries/footprints')
      return library(route, url);
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    return route.fulfill({ status: 404 });
  });
  await page.goto('http://localhost');
  await mountFixture(page);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.getByTestId('schematic-canvas').waitFor();
  await button('Layout').click();
  const canvas = page.getByTestId('layout-canvas');
  await canvas.waitFor();
  return { canvas, button, errors };
}
