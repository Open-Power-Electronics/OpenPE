import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  defaultAppearance,
  defaultLayoutPreferences,
} from '../../server/generated/appearance-format.mjs';

const responses = new Map([
  ['/api/appearance', defaultAppearance],
  ['/api/layout-preferences', defaultLayoutPreferences],
  ['/api/agent-settings', { followUpMode: 'queue' }],
  ['/api/agents', []],
  ['/api/models', { models: [], defaultModel: '' }],
]);

export function fixtureResponse(pathname) {
  return responses.get(pathname);
}

const workspace = new URL('./workspace.jsx', import.meta.url);

/**
 * Only fixtures serving their own worker modules can resolve worker URLs.
 * The production worker graph has a separate exported-renderer check.
 * @param {object} [options]
 * @param {string | URL} [options.entry]
 * @param {string} [options.layoutEditor]
 * @param {string} [options.frameCss]
 * @param {boolean} [options.layoutStyles]
 * @param {string} [options.reactMode]
 * @param {boolean} [options.browserExamples]
 * @param {boolean} [options.serveWorkers]
 * @param {import('esbuild').Plugin[]} [options.plugins]
 */
export async function buildRendererFixture({
  layoutEditor,
  entry = workspace,
  frameCss,
  layoutStyles = true,
  reactMode = 'development',
  browserExamples = false,
  serveWorkers = false,
  plugins = [],
} = {}) {
  const input = layoutEditor ?? entry;
  const { outputFiles } = await build({
    ...(input instanceof URL
      ? { entryPoints: [fileURLToPath(input)] }
      : { stdin: { contents: input, resolveDir: process.cwd(), loader: 'tsx' } }),
    bundle: true,
    write: false,
    outdir: 'test-results/renderer-fixture',
    platform: 'browser',
    // Inline TSX does not inherit the workspace tsconfig.
    jsx: 'automatic',
    define: {
      'import.meta.url': serveWorkers ? 'location.href' : 'undefined',
      'process.env.NODE_ENV': JSON.stringify(reactMode),
      ...(browserExamples ? {} : { 'globalThis.OPENPE_DESKTOP_PACKAGE': 'true' }),
    },
    plugins,
  });
  const scripts = outputFiles.filter((file) => file.path.endsWith('.js'));
  if (scripts.length !== 1) throw new Error('Expected one renderer fixture script.');
  const stylesheets = ['app/globals.css', 'app/workspace.css'];
  if (layoutStyles) stylesheets.push('app/layout-editor.css');
  const styles = await Promise.all(stylesheets.map((file) => readFile(file, 'utf8')));
  if (frameCss) styles.push(frameCss);
  for (const file of outputFiles) if (file.path.endsWith('.css')) styles.push(file.text);
  if (layoutEditor) styles.push('html,body,#root,.layout-editor{height:100%;margin:0}');
  return async (page) => {
    for (const content of styles) await page.addStyleTag({ content });
    await page.addScriptTag({ content: scripts[0].text });
  };
}

// Schematic gestures run against a recovered document with a local, in-memory
// desktop bridge. Read the latest recovery separately from visible KiCad files.
export async function mountSchematicFixture(page, { state, plugins, appearance }) {
  const mount = await buildRendererFixture();
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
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
      projectDirectory: async () => ({ entries: [], truncated: false }),
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== 'http://localhost') return route.abort();
    if (pathname === '/api/state') {
      if (request.method() === 'GET') return route.fulfill({ json: state });
      state = request.method() === 'DELETE' ? null : request.postDataJSON();
      return route.fulfill({ json: null });
    }
    if (pathname === '/api/appearance' && appearance)
      return route.fulfill({ json: { ...defaultAppearance, ...appearance } });
    if (pathname === '/api/workbench-plugins') return route.fulfill({ json: plugins });
    const response = fixtureResponse(pathname);
    if (response !== undefined) return route.fulfill({ json: response });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({
        contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + pathname),
      });
    if (pathname.startsWith('/api/')) throw new Error('Unexpected API call to ' + pathname);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  await mount(page);
  return () => state;
}
