import {
  parseProject,
  projectSchematicSymbols,
} from '../../../server/generated/project-format.mjs';
import { buildRendererFixture, fixtureResponse } from '../../test-support/renderer.mjs';
import { chromium } from 'playwright';
import { mkdtemp, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { readSource } from '../../source-editor-test-helpers.mjs';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { readOriginalExamples } from '../support/original-example.mjs';
import { openExampleLayout, openHomeExample } from '../../test-support/home-examples.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

const aboutOnly = process.argv.includes('--about-only');
const updateNoticeOnly = process.argv.includes('--update-notice');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const licensePaths = new Set([
  ...[
    'kicad-libraries',
    'reference/NOTICE',
    'emc-flyback/NOTICE',
    'emc-flyback/LICENSE',
    'pfc-boost-stm32/NOTICE',
    'pfc-boost-stm32/CERN-OHL-S-2.0',
    'pfc-boost-stm32/GPL-3.0-only',
    ...[
      'usb-c-buck-boost',
      'bldc-inverter',
      'battery-balancer',
      'llc-converter',
      'lm5116-buck',
      'adp1074-forward',
      'lt8710-sepic',
    ].flatMap((id) => [id + '/NOTICE', id + '/LICENSE']),
    'pulsim',
    'ti-models',
    'ngspice',
    'quickjs',
    'thermal',
    'power-integrity',
    'ai-pcb-layout',
    'occt-import-js',
    'pdf-reader',
    'opencascade',
    'three',
    'earcut',
    'vscode-codicons',
    'kicad-icons',
    'clipper',
    'newstroke',
  ].map((name) => `/licenses/${name}.txt`),
  '/licenses/battery-balancer/UPSTREAM-NOTICE.md',
  '/licenses/battery-balancer/LIBRARY-NOTICE.md',
  '/agents/README.txt',
  '/agents/LICENSE-deepseek',
  '/agents/LICENSE-pi',
]);
const licenseRequests = [];
const licenseBodies = new Map();

const manifest = JSON.parse(await readFile('resources/example-catalog/home-manifest.json', 'utf8'));
const catalog = [...manifest.examples, ...manifest.references];
const home = {
  examples: catalog.map(({ id, title, description, root }) => ({
    id,
    title,
    description,
    section: root,
  })),
  recent: [],
};
assert.equal(manifest.examples.length, 9);
assert.deepEqual(
  manifest.examples.filter((entry) => entry.shortcut).map((entry) => entry.id),
  ['emc-flyback-demo', 'pfc-boost-stm32'],
);
assert.equal(manifest.references[0].id, 'reference-lm2596-to220-5-buck');
assert.equal(manifest.examples.at(-1).id, 'lt8710-sepic');
assert.equal(manifest.references.at(-1).id, 'reference-lm2598-to220-7-buck');
assert.ok(manifest.references.some((entry) => entry.id === 'reference-lm27761-wson8-pump'));

// Isolated renderer with a read-only native fixture and no external services.
const evidence = await mkdtemp(`${uiOutput}/run-`);
console.log(`Saving screenshots to ${evidence}.`);
const mountFixture = await buildRendererFixture({
  // Opening a board also prepares local Assembly models. Tag only the preview
  // cache's metadata reads so the check still catches package replacement.
  plugins: [
    {
      name: 'identify-assembly-preview-reads',
      setup(builder) {
        builder.onLoad(
          { filter: /[\\/]assembly[\\/]model-preview-cache\.ts$/ },
          async ({ path }) => {
            const source = await readFile(path, 'utf8');
            const lookup = 'libraries/footprints?id=';
            assert.ok(source.includes(lookup));
            return {
              loader: 'ts',
              contents: source.replace(lookup, 'libraries/footprints?fixture=preview&id='),
            };
          },
        );
      },
    },
  ],
  entry: aboutOnly
    ? `import React,{lazy,useState} from 'react';import{createRoot}from'react-dom/client';
        import AboutDialog from './components/AboutDialog';import DeferredDialog from './components/DeferredDialog';
        const About = lazy(() => new Promise((resolve) => {
          window.finishAboutLoading = () => resolve({default: AboutDialog});
        }));
        function Fixture(){const[open,setOpen]=useState(false);const close=()=>setOpen(false);
          return <main><button onClick={()=>setOpen(true)}>Open About</button>{open&&
            <DeferredDialog title="About OpenPE" onClose={close} compact wide><About onClose={close}/></DeferredDialog>
          }</main>};createRoot(document.getElementById('root')).render(<Fixture/>);`
    : undefined,
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1040 } });
  const errors = [];
  let agentRequests = 0,
    footprintRequests = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(30000);
  let opened;
  await page.exposeFunction('openOriginal', async (key) => {
    const item = catalog.find((entry) => key === 'example:' + entry.id);
    assert.ok(item, 'Unknown Home fixture.');
    [opened] = await readOriginalExamples([item.id]);
    const { id, source, filename } = opened;
    return { id, source, filename };
  });
  await page.addInitScript(
    ({ home, updateNoticeOnly, version }) => {
      let updatedVersion = updateNoticeOnly ? version : null;
      window.openedUpdateNotes = [];
      window.openpe = {
        titleBarOverlay: updateNoticeOnly,
        titleBarInset: false,
        writeWorkspaceRecovery: async (content) => {
          await fetch('http://localhost/api/state', {
            method: content === null ? 'DELETE' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: content ?? undefined,
          });
        },
        connection: async () => ({ base: 'http://localhost', token: 'test' }),
        updateNotice: async () => updatedVersion,
        dismissUpdateNotice: async () => {
          updatedVersion = null;
        },
        openUpdateReleaseNotes: async () => {
          window.openedUpdateNotes.push(updatedVersion);
        },
        newFile: async () => crypto.randomUUID(),
        listExamples: async () => ({ entries: home.examples, warnings: [] }),
        listRecent: async () => ({ initialized: true, entries: home.recent, warnings: [] }),
        onRecentChanged: () => () => {},
        projectDirectory: async () => ({ entries: [], truncated: false }),
        openDefaultExample: async (key) => {
          const fixture = await window.openOriginal(key);
          return { ...fixture, fileId: crypto.randomUUID() };
        },
        releaseFile: async () => {},
        setDirty: async () => {},
        onCloseRequested: () => () => {},
      };
    },
    { home, updateNoticeOnly, version },
  );
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    const json = fixtureResponse(url.pathname);
    if (json !== undefined) return route.fulfill({ json });
    if (licensePaths.has(url.pathname)) {
      licenseRequests.push(url.pathname);
      const body = await readFile('public' + url.pathname, 'utf8');
      licenseBodies.set(url.pathname, body);
      return route.fulfill({ contentType: 'text/plain', body });
    }
    if (url.pathname === '/api/state') return route.fulfill({ json: null });
    if (url.pathname === '/api/libraries/footprints' || url.pathname === '/api/library-package') {
      if (
        url.pathname === '/api/libraries/footprints' &&
        route.request().method() === 'GET' &&
        url.searchParams.get('fixture') === 'preview'
      )
        return route.fulfill({
          status: 404,
          json: { error: 'No local 3D preview in this fixture.' },
        });
      footprintRequests++;
      return route.fulfill({
        status: 422,
        json: { error: 'Loaded examples must use their embedded footprints.' },
      });
    }
    if (url.pathname === '/api/chat') {
      agentRequests++;
      return route.fulfill({ status: 500, body: 'Unexpected provider request' });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  await mountFixture(page);
  if (aboutOnly) {
    await checkAbout(page, errors);
  } else if (updateNoticeOnly) {
    const home = page.getByRole('region', { name: 'Welcome to OpenPE', exact: true });
    const notice = home.getByRole('complementary', { name: `What’s new in OpenPE ${version}` });
    await notice.waitFor().catch(async (error) => {
      const body = await page.locator('body').innerText();
      throw new Error(
        `The Home notice did not appear. ${errors.join(' ')}\n${body.slice(0, 1000)}`,
        {
          cause: error,
        },
      );
    });
    assert.deepEqual(await notice.locator('li strong').allTextContents(), [
      'Assembly and FreeCAD',
      'Tags and nets',
      'Agent setup',
    ]);
    const checkPlacement = async () => {
      const surface = await home.boundingBox();
      const card = await notice.boundingBox();
      assert.ok(surface && card);
      assert.ok(Math.abs(surface.x + surface.width - card.x - card.width - 17) < 1);
      assert.ok(Math.abs(surface.y + surface.height - card.y - card.height - 17) < 1);
      assert.ok(card.x >= surface.x && card.y >= surface.y);
    };
    await checkPlacement();
    await page.waitForFunction(
      () => document.querySelectorAll('.home-example-preview > svg > defs').length === 6,
    );
    await page.screenshot({ path: `${evidence}/home-update-notice.png`, animations: 'disabled' });
    await page.setViewportSize({ width: 650, height: 610 });
    await checkPlacement();
    await notice.getByRole('button', { name: 'Release notes' }).click();
    assert.deepEqual(await page.evaluate(() => window.openedUpdateNotes), [version]);
    await notice.getByRole('button', { name: 'Dismiss update notice' }).click();
    await notice.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.openpe.updateNotice()), null);
    await checkHomeBrief(page);
    assert.deepEqual(errors, []);
    console.log('Home update notice is anchored, shows release highlights and dismisses.');
  } else {
    const home = page.getByRole('region', { name: 'Welcome to OpenPE', exact: true });
    const homeScroll = home.locator('.home-scroll');
    const backdrop = home.locator('.home-backdrop');
    await home
      .getByRole('heading', {
        name: 'What will you Power next, Engineer',
        exact: true,
      })
      .waitFor();
    const recent = home.getByRole('region', { name: 'Recent', exact: true });
    const examples = home.getByRole('region', { name: 'Examples', exact: true });
    assert.deepEqual(await recent.locator('.home-example h3').allTextContents(), []);
    assert.deepEqual(
      await examples.locator('.home-example-list:not([inert]) h3').allTextContents(),
      manifest.examples.slice(0, 6).map((entry) => entry.title),
    );
    await page.waitForFunction(
      () => document.querySelectorAll('.home-example-preview > svg > defs').length === 6,
    );
    assert.equal(await page.getByTestId('schematic-canvas').count(), 0);
    assert.equal(
      await examples.locator('.home-example-list:not([inert]) .home-example').count(),
      6,
    );
    assert.equal(await home.getByRole('heading', { name: 'Reference circuits' }).count(), 0);
    const titles = examples.locator('.home-example-list:not([inert]) h3');
    assert.equal(await home.locator('.home-brand').innerText(), 'OpenPE');
    await checkHomeBrief(page);
    await page.waitForFunction(() =>
      [...document.images].every((img) => img.complete && img.naturalWidth > 0),
    );
    assert.equal(await backdrop.getAttribute('aria-hidden'), 'true');
    await page.setViewportSize({ width: 1440, height: 720 });
    const homeViewport = await homeScroll.boundingBox();
    assert.deepEqual(await backdrop.boundingBox(), homeViewport);
    const scrollTop = await homeScroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    assert.ok(scrollTop > 0);
    assert.deepEqual(await backdrop.boundingBox(), homeViewport);
    await homeScroll.evaluate((el) => (el.scrollTop = 0));
    await page.setViewportSize({ width: 1440, height: 1040 });
    await page.emulateMedia({ forcedColors: 'active' });
    await backdrop.waitFor({ state: 'hidden' });
    await checkHomeMark(home, 'CanvasText', 'Highlight', 'Highlight');

    // Both OS and explicit reduced motion keep the decorative pulse still.
    await page.emulateMedia({
      colorScheme: 'light',
      forcedColors: 'none',
      reducedMotion: 'reduce',
    });
    const animations = () =>
      backdrop
        .locator('.home-signal-current')
        .evaluateAll((paths) => paths.map((path) => getComputedStyle(path).animationName));
    assert.deepEqual(await animations(), Array(4).fill('none'));
    await page.evaluate(() => {
      document.documentElement.dataset.motion = 'full';
    });
    assert.deepEqual(await animations(), Array(4).fill('home-signal-flow'));
    await page.evaluate(() => {
      document.documentElement.dataset.motion = 'reduced';
    });
    assert.deepEqual(await animations(), Array(4).fill('none'));
    await checkHomeMark(home, '#202020', '#47933c', '#77ce51');
    await page.screenshot({ path: `${evidence}/openpe-home-light.png` });
    console.log('Reference Home light preview check passed.');
    const button = (name) => page.getByRole('button', { name, exact: true });
    async function theme(name) {
      await button('Settings').click();
      const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
      await dialog
        .getByRole('radiogroup', { name: 'Mode', exact: true })
        .getByRole('radio', { name, exact: true })
        .check();
      await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    }
    await theme('Dark');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await checkHomeMark(home, '#292929', '#47933c', '#77ce51');
    await page.screenshot({ path: `${evidence}/openpe-home-dark.png` });
    console.log('Reference Home dark preview check passed.');

    await page.setViewportSize({ width: 1100, height: 740 });
    await theme('Light');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    const composer = await home.locator('.home-composer').boundingBox();
    const surface = await home.boundingBox();
    assert.ok(
      composer.x >= surface.x &&
        composer.x + composer.width <= surface.x + surface.width &&
        composer.y + composer.height < 740,
    );
    assert.ok(await homeScroll.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.screenshot({ path: `${evidence}/openpe-home-compact.png` });
    console.log('Reference Home compact preview check passed.');
    // Browser layouts below the desktop minimum keep the cards/composer contained.
    await page.setViewportSize({ width: 760, height: 900 });
    assert.ok(await homeScroll.evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.equal(
      await examples
        .locator('.home-example-list:not([inert])')
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
      2,
    );
    await page.setViewportSize({ width: 1100, height: 740 });
    console.log('Reference Home responsive grid check passed.');

    await button('Settings').click();
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settings.waitFor();
    assert.equal(await button('Settings').getAttribute('aria-haspopup'), null);
    assert.equal(await page.getByRole('menu', { name: 'OpenPE menu', exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(
      await button('Settings').evaluate((element) => element === document.activeElement),
      true,
    );
    await button('Settings').focus();
    await page.keyboard.press('Enter');
    await settings.waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Space');
    await settings.waitFor();
    await page.keyboard.press('Escape');
    console.log('Reference Home direct Settings pointer, keyboard and focus checks passed.');

    const attach = home.getByRole('button', { name: 'Attach files', exact: true });
    const picker = home.locator('.home-composer input[type=file]');
    const sample = { name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('5 V, 2 A') };
    await attach.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    const chooser = page.waitForEvent('filechooser');
    await attach.click();
    await (await chooser).setFiles(sample);
    const preview = home.getByRole('button', { name: 'Preview brief.txt', exact: true });
    await preview.waitFor();
    assert.equal(await button('Start project').isEnabled(), true);
    await preview.click();
    assert.equal(await page.getByRole('region', { name: 'File contents' }).innerText(), '5 V, 2 A');
    await page.keyboard.press('Escape');
    await home.getByRole('button', { name: 'Remove brief.txt' }).click();
    assert.equal(await button('Start project').isDisabled(), true);
    await picker.setInputFiles(sample);
    await preview.waitFor();
    const brief = 'Create a low-pass filter';
    await home.getByRole('textbox', { name: 'Describe your circuit', exact: true }).fill(brief);
    await button('Start project').click();
    await page.getByTestId('schematic-canvas').waitFor();
    assert.equal(
      await page.getByRole('textbox', { name: 'Message your agent', exact: true }).inputValue(),
      brief,
    );
    assert.equal(
      agentRequests,
      0,
      'Starting from Home must transfer the brief without sending it.',
    );
    await page.getByRole('button', { name: 'Preview brief.txt', exact: true }).waitFor();
    console.log('Home transferred the brief and pending file to the unsent draft.');
    let emcSource;
    const projects = page.locator('.project-navigation:visible > [data-project-id]');
    for (const [index, entry] of catalog.entries()) {
      console.log(`Checking ${entry.title} schematic and Layout.`);
      await button('Home').click();
      await examples.waitFor();
      assert.equal(await preview.count(), 0);
      assert.equal(await titles.count(), 6);
      await openHomeExample(page, entry.title);
      await page.getByTestId('schematic-canvas').waitFor();
      console.log(`${entry.title}: schematic opened.`);
      assert.equal(
        await page.locator('.project-navigation:visible > [data-project-id]').count(),
        index === 0 ? 2 : 3,
      );
      assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
      await button('Source').click();
      const exampleSource = await readSource(page);
      if (entry.id === 'emc-flyback-demo') emcSource = exampleSource;
      const selectedFile = await page
        .getByRole('region', { name: 'Project source', exact: true })
        .getByRole('navigation', { name: 'Project files', exact: true })
        .locator('[aria-current="page"]')
        .getAttribute('data-source-file');
      assert.equal(opened.key, 'example:' + entry.id);
      const example = parseProject(opened.source);
      console.log(`${entry.title}: Source opened.`);
      assert.ok(
        ['pro', 'sch', 'pcb'].some((suffix) => selectedFile === `${entry.file}.kicad_${suffix}`),
        `${entry.id}: Source selects a native project file.`,
      );
      const expectedSource = await readFile(
        `${manifest.sourceRoots[entry.root]}/${entry.directory}/${selectedFile}`,
        'utf8',
      );
      assert.equal(
        exampleSource,
        expectedSource,
        `${entry.id}: opening preserves every selected native source byte.`,
      );
      assert.ok(projectSchematicSymbols(example).parts.length > 0);
      assert.ok(example.pcb.footprints.length > 0);
      assert.ok(example.pcb.tracks.length > 0);
      await openExampleLayout(page, example.pcb);
      await page.screenshot({ path: `${evidence}/openpe-reference-layout-${index + 1}.png` });
      await button('Source').click();
      assert.ok(
        (await readSource(page)) === exampleSource,
        `${entry.id}: viewing Layout preserves the selected native source.`,
      );
      assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
      if (index > 0) {
        await projects.last().click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Close project', exact: true }).click();
        await projects.nth(2).waitFor({ state: 'detached' });
      }
    }
    assert.equal(
      footprintRequests,
      0,
      'Opening and viewing embedded boards never fetches replacement packages.',
    );
    await button('Home').click();
    assert.deepEqual(await recent.locator('.home-example h3').allTextContents(), []);
    const openProjects = await page
      .locator('.project-navigation:visible > [data-project-id]')
      .count();
    await examples.getByRole('button', { name: 'Open EMC Flyback example', exact: true }).click();
    await page.getByRole('region', { name: 'Project source', exact: true }).waitFor();
    assert.ok(emcSource);
    assert.ok((await readSource(page)) === emcSource, 'Reopening EMC retained the selected file.');
    assert.equal(
      await page.locator('.project-navigation:visible > [data-project-id]').count(),
      openProjects,
    );
    assert.deepEqual(errors, []);
    console.log(
      'OpenPE Home passed for nine examples and nine reference circuits, light/dark/compact layouts, branding, motion, Settings, brief handoff and all eighteen schematics and layouts.',
    );
  }
} finally {
  await browser.close();
}

async function checkHomeMark(home, ink, outline, signal) {
  const { actual, expected } = await home.locator('.home-brand .openpe-logo').evaluate(
    (mark, colors) => {
      const body = mark.querySelector('.openpe-logo-body');
      const swatch = document.createElement('span');
      swatch.style.forcedColorAdjust = 'none';
      mark.append(swatch);
      const expected = colors.map((color) => {
        swatch.style.backgroundColor = color;
        return getComputedStyle(swatch).backgroundColor;
      });
      swatch.remove();
      return {
        actual: [
          getComputedStyle(body, '::before').backgroundColor,
          getComputedStyle(body).backgroundColor,
          getComputedStyle(mark.querySelector('.openpe-logo-signal')).backgroundColor,
        ],
        expected,
      };
    },
    [ink, outline, signal],
  );
  assert.deepEqual(actual, expected, 'Home Signal E body, outline and waveform');
}

async function checkHomeBrief(page) {
  const field = page.getByRole('textbox', { name: 'Describe your circuit', exact: true });
  const rotating = () => field.evaluate((el) => getComputedStyle(el).animationName);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await rotating(), 'home-example-fade');
  const initial = await field.evaluate((el) => {
    const fade = el.getAnimations().find((item) => item.animationName === 'home-example-fade');
    fade.pause();
    const { delay, duration } = fade.effect.getTiming();
    fade.currentTime = delay + duration * 0.975;
    return {
      example: el.placeholder,
      opacity: Number(getComputedStyle(el, '::placeholder').opacity),
      fieldOpacity: getComputedStyle(el).opacity,
    };
  });
  assert.ok(initial.opacity > 0 && initial.opacity < 1);
  assert.equal(initial.fieldOpacity, '1');
  const examples = new Set();
  for (let i = 0; i < 6; i++) {
    const previous = await field.evaluate((el) => {
      const fade = el.getAnimations().find((item) => item.animationName === 'home-example-fade');
      fade.currentTime += fade.effect.getTiming().duration;
      return el.placeholder;
    });
    assert.doesNotMatch(previous, /["“”]|^Try /);
    examples.add(previous);
    await page.waitForFunction(
      (old) => document.querySelector('.home-composer textarea').placeholder !== old,
      previous,
    );
    assert.equal(await field.inputValue(), '');
  }
  assert.equal(examples.size, 6);
  assert.equal(await field.getAttribute('placeholder'), initial.example);
  await field.focus();
  await field.dispatchEvent('compositionstart');
  assert.equal(await rotating(), 'none');
  await field.dispatchEvent('compositionend');
  assert.equal(await rotating(), 'home-example-fade');
  await field.fill('12 V draft');
  assert.equal(await rotating(), 'none');
  assert.equal(await field.inputValue(), '12 V draft');
  await field.fill(' ');
  assert.equal(await rotating(), 'none');
  await field.fill('');
  assert.equal(await rotating(), 'home-example-fade');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await rotating(), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await field.blur();
  console.log('Home brief cycles six examples and respects input, IME and reduced motion.');
}

async function checkAbout(page, errors) {
  const opener = page.getByRole('button', { name: 'Open About', exact: true });
  const dialog = page.getByRole('dialog', { name: 'About OpenPE', exact: true });
  const summary = dialog.locator('summary').filter({ hasText: 'Third-party licenses' });
  const checkBounds = async () => {
    const box = await dialog.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(Math.abs(box.width - Math.min(560, viewport.width - 48)) <= 1);
    assert.ok(box.x >= 23 && box.y >= 23);
    assert.ok(box.x + box.width <= viewport.width - 23);
    assert.ok(box.y + box.height <= viewport.height - 23);
    assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
    return box;
  };
  await opener.click();
  await dialog.getByRole('status', { name: 'Loading About OpenPE' }).waitFor();
  assert.ok((await checkBounds()).height < 320, 'The loading dialog starts compact.');
  await page.evaluate(() => window.finishAboutLoading());
  await dialog.getByRole('heading', { name: 'OpenPE', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await opener.click();
    await dialog.getByRole('heading', { name: 'OpenPE', exact: true }).waitFor();
    const versionLine = dialog.getByText(`Version ${version}`, { exact: true });
    await versionLine.waitFor({ state: 'visible' });
    const descriptor = dialog.getByText('AI-Native Workbench for Power Electronic Engineer', {
      exact: true,
    });
    const descriptorBounds = await descriptor.boundingBox();
    const versionBounds = await versionLine.boundingBox();
    assert.ok(
      descriptorBounds &&
        versionBounds &&
        versionBounds.y >= descriptorBounds.y + descriptorBounds.height,
      'The version appears on its own line below the tagline.',
    );
    await waitForAsync(page, () =>
      [...document.querySelectorAll('dialog img')].every(
        (image) => image.complete && image.naturalWidth > 0,
      ),
    );
    assert.equal(await dialog.getByRole('button', { name: 'Done', exact: true }).count(), 0);
    assert.equal(await dialog.locator('details[open]').count(), 0);
    assert.equal(licenseRequests.length, 0, 'Collapsed licenses perform no file requests.');
    const compact = await checkBounds();
    assert.ok(compact.height < 240, 'The collapsed About dialog fits its contents.');
    const header = dialog.locator('.dialog-header');
    const mark = header.locator('.openpe-logo');
    assert.deepEqual(
      await mark.evaluate((image) => {
        const { width, height } = image.getBoundingClientRect();
        const { borderTopWidth, backgroundColor } = getComputedStyle(image.parentElement);
        return { width, height, borderTopWidth, backgroundColor };
      }),
      { width: 20, height: 20, borderTopWidth: '0px', backgroundColor: 'rgba(0, 0, 0, 0)' },
      'The title uses the transparent Signal E at the full size of its slot.',
    );
    assert.equal(await header.getByRole('button').count(), 1);
    assert.equal(
      await header.getByRole('button', { name: 'Close dialog', exact: true }).count(),
      1,
    );
    await dialog.screenshot({ path: `${evidence}/about-${theme}.png` });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await opener.evaluate((element) => element === document.activeElement), true);
  }
  await opener.click();
  await summary.focus();
  await page.keyboard.press('Enter');
  await dialog.locator('details[data-license]').first().waitFor({ state: 'attached' });
  await waitForAsync(
    page,
    (expectedCount) => {
      const texts = [...document.querySelectorAll('dialog pre')];
      return (
        texts.length === expectedCount &&
        texts.every((text) => text.getAttribute('aria-busy') === 'false')
      );
    },
    licensePaths.size,
  );
  assert.equal(licenseRequests.length, licensePaths.size);
  assert.deepEqual(new Set(licenseRequests), licensePaths);
  const names = await dialog.locator('details[data-license] > summary').allTextContents();
  assert.deepEqual(names.slice(0, 3), [
    'KiCad libraries',
    'Reference circuit notices',
    'EMC Flyback notices',
  ]);
  assert.deepEqual(names.slice(-3), ['Agent product marks', 'DeepSeek Harness icon', 'Pi icon']);
  for (const entry of await dialog.locator('details[data-license]').all()) {
    const id = await entry.getAttribute('data-license');
    const special = {
      'battery-balancer/UPSTREAM-NOTICE': '/licenses/battery-balancer/UPSTREAM-NOTICE.md',
      'battery-balancer/LIBRARY-NOTICE': '/licenses/battery-balancer/LIBRARY-NOTICE.md',
      'Agent product marks': '/agents/README.txt',
      'DeepSeek Harness icon': '/agents/LICENSE-deepseek',
      'Pi icon': '/agents/LICENSE-pi',
    };
    const pathname = special[id] ?? `/licenses/${id}.txt`;
    assert.equal(await entry.locator('pre').textContent(), licenseBodies.get(pathname));
  }
  const first = dialog.locator('details[data-license]').first();
  await checkBounds();
  assert.ok(
    await dialog
      .locator('.dialog-content')
      .evaluate((element) => element.scrollHeight > element.clientHeight),
  );
  await first.locator('summary').click();
  await first.locator('pre').waitFor({ state: 'visible' });
  await dialog.screenshot({ path: `${evidence}/about-licenses.png` });
  await summary.click();
  await summary.click();
  await waitForAsync(page, () => document.querySelector('dialog details')?.open === true);
  assert.equal(
    licenseRequests.length,
    licensePaths.size,
    'Reopening licenses reuses the retained text.',
  );
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await opener.evaluate((element) => element === document.activeElement), true);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--font-step', '6px');
  });
  await opener.click();
  await checkBounds();
  assert.ok(
    await dialog.evaluate(
      (element) =>
        element.querySelector('.dialog-content').scrollWidth <=
        element.querySelector('.dialog-content').clientWidth + 1,
    ),
  );
  await dialog.screenshot({ path: `${evidence}/about-narrow-large-type.png` });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log(
    'About UI passed: app version, light/dark/narrow large typography, native modal close/focus, lazy stable licenses and exact local notice bytes.',
  );
}
