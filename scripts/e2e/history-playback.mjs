// Opt-in only. Run after npm run build. --inspect leaves the independent window
// under user control. Each run prepares fresh native files and private Git data.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { desktopTestDirectory } from '../test-support/output.mjs';
import { desktopTestPage, launchDesktopTest } from '../test-support/electron-launch.mjs';
import { nativeFileState } from '../test-support/native-files.mjs';
import { waitForAsync } from '../async-browser-test-helpers.mjs';
import { checkHistoryShortcuts, waitForHistoryBar } from '../test-support/history-bar.mjs';
import {
  applySourceEdits,
  fillSource,
  projectHistory,
  readSource,
  selectSourceFile,
} from '../source-editor-test-helpers.mjs';

const inspect = process.argv[2] === '--inspect';
const capture = process.argv[2] === '--capture';
if (process.argv.length !== (inspect || capture ? 3 : 2))
  throw new Error('Usage: node scripts/e2e/history-playback.mjs [--inspect | --capture]');
const directory = await desktopTestDirectory(import.meta.url);
const { prepareFlybackHistory } = await tsImport(
  '../test-support/flyback-history.ts',
  import.meta.url,
);
const { file, design, profile, steps, savedEntries } = await prepareFlybackHistory(directory);
const names = [
  'emc-flyback.kicad_pro',
  'emc-flyback.kicad_sch',
  'emc-flyback.kicad_pcb',
  'emc-flyback.FCStd',
];
const original = await nativeFileState(design, names);
const initial = await Promise.all(names.map((name) => readFile(path.join(design, name))));
console.log('Prepared EMC Flyback at', directory);
const application = await launchDesktopTest(profile);
let interactive = false;
try {
  const page = await desktopTestPage(application);
  page.setDefaultTimeout(45_000);
  const errors = [];
  page.on('pageerror', (error) => {
    console.error(error.message);
    errors.push(error.message);
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const git = page.getByRole('region', { name: 'Design history', exact: true });
  const shell = git.locator('.history-bar');
  const settled = () => waitForHistoryBar(page);
  const versions = shell.getByRole('navigation', { name: 'Project versions' });
  const slider = git.getByRole('slider', { name: 'History timeline' });
  const footer = page.locator('.file-editor-surface[data-active] footer.status-bar:visible');
  const compareTab = (name) =>
    page
      .getByRole('group', { name: 'Right editor view' })
      .getByRole('button', { name, exact: true });
  const back = button('Back to review tools');
  const tools = shell.getByRole('toolbar', { name: 'Review tools' });
  const checkFloatingBar = async () => {
    const transport = shell.getByRole('group', { name: 'History playback' });
    const expanded = await back.isVisible();
    assert.equal(
      await git.getByRole('button', { name: /Zoom (in|out)|Fit comparison/ }).count(),
      0,
    );
    assert.equal(await tools.count(), expanded ? 0 : 1);
    const centered = expanded ? transport.locator('.history-play') : button('Playback timeline');
    const control = (await centered.count()) ? centered : back;
    assert.equal(
      await shell.getByRole('combobox', { name: 'Playback speed' }).count(),
      await transport.count(),
    );
    assert.ok(
      await control.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
      'The drawing and split divider leave the floating controls accessible.',
    );
    const box = await control.boundingBox();
    const frame = await git.boundingBox();
    const floating = await shell.boundingBox();
    const bottom = await footer.boundingBox();
    assert.ok(box && frame && floating && bottom);
    const grip = await button('Move review toolbar').locator('svg').boundingBox();
    assert.ok(Math.abs(grip.y + grip.height / 2 - floating.y - floating.height / 2) <= 0.5);
    assert.ok(Math.abs(floating.x + floating.width / 2 - frame.x - frame.width / 2) <= 0.5);
    if (!expanded) await checkHistoryShortcuts(shell);
    else if (await centered.count())
      assert.ok(Math.abs(box.x + box.width / 2 - floating.x - floating.width / 2) <= 0.5);
    assert.ok(floating.y + floating.height < bottom.y);
    const split = await git.getAttribute('data-comparing');
    const panes = split ? 2 : 1;
    assert.equal(await button('Review mode').count(), panes);
    assert.equal(await button('Toggle right sidebar').count(), panes);
    assert.equal(await page.locator('.editor-mode-bar:visible').count(), panes);
    assert.equal(
      await page.locator('.file-editor-surface footer.status-bar:visible').count(),
      panes,
    );
    if (split) {
      for (const side of ['left', 'right']) {
        const head = await page.locator('.editor-mode-bar[data-pane=' + side + ']').boundingBox();
        const body = await git
          .locator('.history-surface[data-pane=' + side + ']:visible')
          .boundingBox();
        assert.equal(body.x, head.x);
        assert.equal(body.y, head.y + head.height);
        assert.equal(body.width, head.width);
      }
    } else assert.ok(frame.y + frame.height <= bottom.y + 1);
    assert.equal(await page.locator('.chat-panel:visible').count(), 1);
  };
  const captureBar = async (bar, name) => {
    const { x, y, width, height } = await bar.boundingBox();
    await page.screenshot({
      path: path.join(directory, 'bar-' + name + '.png'),
      clip: { x: x - 10, y: y - 10, width: width + 20, height: height + 20 },
      scale: 'css',
    });
  };
  const screenshot = async (name) => {
    await page.mouse.move(8, 8);
    if (await git.isVisible()) {
      await settled();
      await checkFloatingBar();
      if (['compact', 'timeline', 'expanded', 'commit'].includes(name))
        await captureBar(shell, name);
    }
    await page.screenshot({ path: path.join(directory, name + '.png'), scale: 'css' });
  };
  const ready = async (position) => {
    await waitForAsync(
      page,
      (position) => {
        const root = document.querySelector('.project-history-view');
        return (
          root?.getAttribute('aria-busy') === 'false' &&
          (!position ||
            root
              .querySelector('.history-track input')
              ?.getAttribute('aria-valuetext')
              ?.startsWith(position + ' ·'))
        );
      },
      position,
      { timeout: 45_000 },
    );
    assert.equal(await git.getByRole('alert').count(), 0);
  };
  // In this isolated profile only, replace the provider stream with ordered
  // registered commands. The renderer still validates and executes every edit.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.responses = [];
    window.fetch = async (url, options) => {
      const pathname = new URL(String(url), location.href).pathname;
      if (pathname === '/api/agents')
        return Response.json([{ id: 'codex', available: true, supportsEffort: true }]);
      if (pathname === '/api/models')
        return Response.json({
          models: [
            { id: 'fixture-model', label: 'EMC example', efforts: ['low', 'medium', 'high'] },
          ],
          defaultModel: 'fixture-model',
        });
      if (pathname === '/api/chat') {
        const { sessionId } = JSON.parse(options.body);
        const runId = crypto.randomUUID();
        const queue = window.exampleSteps.splice(0);
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            const emit = (event) =>
              controller.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n'));
            window.nextStep = () => {
              const args = queue.shift();
              if (!args) {
                emit({ type: 'text', text: 'EMC Flyback · Scripted example completed.' });
                emit({ type: 'done', outcome: 'completed' });
                controller.close();
                return;
              }
              emit({
                type: 'capability-request',
                sessionId,
                runId,
                requestId: crypto.randomUUID(),
                token: crypto.randomUUID(),
                tool: 'openpe_execute',
                arguments: args,
              });
            };
            window.nextStep();
          },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (pathname === '/api/chat/tool-result') {
        window.responses.push(JSON.parse(options.body));
        setTimeout(window.nextStep, 0);
        return Response.json({ ok: true });
      }
      return fetch(url, options);
    };
  });
  await page.reload();
  await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
  await application.evaluate(({ dialog }, file) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [file] };
    };
  }, file);
  await button('Open project').click();
  await page.getByTestId('schematic-canvas').waitFor();
  const permission = page.getByRole('combobox', { name: 'Agent permissions', exact: true });
  await permission.click();
  await page.getByRole('option', { name: /^Auto\b/ }).click();
  async function run(plan, prompt) {
    await page.evaluate((steps) => {
      window.exampleSteps = steps;
      window.responses = [];
    }, plan);
    await page.getByRole('textbox', { name: 'Message your agent' }).fill(prompt);
    await button('Send message').click();
    await waitForAsync(page, (n) => window.responses.length === n, plan.length, { timeout: 45000 });
    const responses = await page.evaluate(() => window.responses);
    for (const result of responses) assert.equal(result.error, undefined);
    await button('Send message').waitFor();
    console.log('Applied', prompt);
  }
  async function review() {
    await button('Undo').click();
    await button('Redo').click();
  }
  // Evaluate the GATE routing as a temporary edit. The original EMC board
  // has mounting holes with placement attributes outside library sync.
  // Return to its exact connected geometry before reviewing the board.
  await run(steps.slice(0, 3), 'Try moving R7 down 5.08 mm and reconnect the GATE branch.');
  for (let i = 0; i < 3; i++) await button('Undo').click();
  await run(
    steps.slice(3, 7),
    'Keep the original routing. Tune R5 and R6, then move the gate resistors and L2 on the board.',
  );
  await review();
  await run(
    steps.slice(7, 11),
    'Adjust the connector, controller and capacitors. Raise the transparent cover.',
  );
  await review();
  await run(steps.slice(11), 'Set the cover height to 30 mm.');
  await button('Schematic').click();
  await page.getByTestId('schematic-canvas').waitFor();
  const bounds = () =>
    page.evaluate(() =>
      [
        '.chat-panel:not([hidden])',
        '.editor-mode-bar',
        '.schematic-surface .editor-toolbar',
        '.schematic-canvas-area',
        '.schematic-properties-dock',
        '.schematic-surface .status-bar',
      ].map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      }),
    );
  const originalLayout = await bounds();
  await screenshot('before');
  const shortcutSpacing = (bar) =>
    bar.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      const grip = el.querySelector('.toolbar-grip svg').getBoundingClientRect();
      const icons = Array.from(el.querySelectorAll('button:not(.toolbar-grip) svg'));
      const center = (icon) => {
        const box = icon.getBoundingClientRect();
        return box.x + box.width / 2;
      };
      return {
        left: grip.x - bounds.x,
        first: center(icons[0]) - grip.x - grip.width / 2,
        last: bounds.right - center(icons.at(-1)),
      };
    });
  await button('Annotation mode').click();
  const annotations = page.getByRole('toolbar', { name: 'Annotation tools' });
  await annotations.waitFor();
  assert.equal(await annotations.getByRole('button').count(), 7);
  await button('Move annotation toolbar').waitFor();
  await page.mouse.move(8, 8);
  const annotationSpacing = await shortcutSpacing(annotations);
  await captureBar(annotations, 'annotations');
  await button('Interaction mode').click();
  await annotations.waitFor({ state: 'hidden' });
  assert.deepEqual(await bounds(), originalLayout);
  await button('Review mode').click();
  await git.waitFor();
  await ready();
  assert.equal(await button('Review mode').getAttribute('aria-pressed'), 'true');
  assert.equal(await slider.count(), 0);
  assert.equal(await versions.count(), 0);
  assert.equal(await button('Source').count(), 1);
  assert.equal(await git.getByLabel('Commit message').count(), 0);
  assert.equal(await page.locator('.chat-panel:visible').count(), 1);
  await screenshot('compact');
  assert.deepEqual(await bounds(), originalLayout);
  const bar = await tools.boundingBox();
  assert.ok(bar && bar.width <= 176 && bar.height <= 44, JSON.stringify(bar));
  assert.deepEqual(await shortcutSpacing(shell), annotationSpacing);
  assert.equal(await tools.getByRole('button').count(), 5);
  await button('Move review toolbar').waitFor();
  const chrome = async (target) => target.evaluate((el) => getComputedStyle(el).backgroundColor);
  const toolbarColor = await chrome(shell);
  assert.equal(toolbarColor, 'rgb(41, 41, 41)');
  await button('Playback timeline').click();
  await ready('1 / 19');
  assert.equal(await git.locator('.history-lane').count(), 2);
  assert.equal(await git.locator('.history-position, .history-phase').count(), 0);
  const legend = git.getByRole('group', { name: 'View colors' }).locator('span');
  assert.deepEqual(await legend.allTextContents(), ['Schematic', 'Layout', 'Assembly']);
  const colors = await legend.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).getPropertyValue('--view-color')),
  );
  assert.equal(new Set(colors).size, 3);
  const clips = git.locator('.history-segment');
  assert.deepEqual(await clips.evaluateAll((els) => els.map((el) => el.dataset.view)), [
    ...Array(8).fill('canvas'),
    ...Array(7).fill('layout'),
    ...Array(4).fill('3d'),
  ]);
  assert.equal(await slider.getAttribute('max'), '42800');
  const player = git.getByRole('group', { name: 'History playback' });
  await settled();
  assert.equal(await chrome(shell), toolbarColor);
  const size = await player.boundingBox();
  assert.ok(size.width <= 500 && size.height <= 100, JSON.stringify(size));
  const lanes = git.locator('.history-lane');
  const people = await lanes.first().boundingBox();
  const agents = await lanes.last().boundingBox();
  assert.ok(people.y + people.height < agents.y);
  const edits = await clips.evaluateAll((els) =>
    els.map((el) => ({
      actor: el.dataset.actor,
      top: el.getBoundingClientRect().top,
      color: getComputedStyle(el).getPropertyValue('--view-color'),
    })),
  );
  for (const [i, edit] of edits.entries()) {
    assert.equal(edit.top, edit.actor === 'human' ? people.y : agents.y);
    assert.equal(edit.color, colors[i < 8 ? 0 : i < 15 ? 1 : 2]);
  }
  assert.equal(await git.locator('.history-segment[data-actor=human]').count(), 7);
  assert.equal(await git.locator('.history-segment[data-actor=agent]').count(), 12);
  assert.equal((await savedEntries()).length, 1);
  assert.deepEqual(await bounds(), originalLayout);
  assert.equal(await tools.count(), 0);
  assert.equal(await back.count(), 1);
  assert.equal((await shell.boundingBox()).height, size.height);
  await screenshot('timeline');
  const rail = git.locator('.history-rail');
  const tracks = await rail.boundingBox();
  assert.deepEqual(await git.locator('.history-segment').allTextContents(), Array(19).fill(''));
  await page.mouse.move(tracks.x, tracks.y + 5);
  await page.mouse.down();
  await page.mouse.move(tracks.x + (tracks.width * 7700) / 42800, tracks.y + tracks.height - 4, {
    steps: 12,
  });
  await page.mouse.up();
  await ready('4 / 19');
  await page.mouse.move(8, 8);
  await captureBar(shell, 'playhead');
  assert.equal(tracks.width, 432);
  const position = await slider.inputValue();
  assert.equal(await git.getByRole('button', { name: /Zoom timeline/i }).count(), 0);
  const wheelZoom = async (deltaY, expectedWidth) => {
    await page.keyboard.down('Control');
    try {
      await page.mouse.wheel(0, deltaY);
    } finally {
      await page.keyboard.up('Control');
    }
    await waitForAsync(
      page,
      (width) => document.querySelector('.history-rail')?.offsetWidth === width,
      expectedWidth,
    );
  };
  await page.mouse.move(tracks.x + tracks.width * 0.18, tracks.y + tracks.height / 2);
  await wheelZoom(-240, tracks.width * 2);
  assert.equal((await rail.boundingBox()).width, tracks.width * 2);
  assert.equal(await slider.inputValue(), position);
  await page.mouse.move(8, 8);
  await captureBar(shell, 'zoomed');
  await slider.press('-');
  assert.equal((await rail.boundingBox()).width, tracks.width);
  await slider.press('Home');
  await ready('1 / 19');
  await back.click();
  await button('Commit history').click();
  await versions.waitFor();
  await settled();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await chrome(shell), toolbarColor);
  const expanded = await shell.boundingBox();
  assert.ok(expanded.width <= 350 && expanded.height < 90, JSON.stringify(expanded));
  assert.equal(await tools.count(), 0);
  assert.equal(await back.count(), 1);
  assert.equal(
    await shell.locator('.history-segment, .history-position, .history-play').count(),
    0,
  );
  assert.equal(await slider.count(), 0);
  assert.equal(await player.count(), 0);
  assert.deepEqual(await bounds(), originalLayout);
  await screenshot('expanded');
  await back.click();
  await button('New commit').click();
  await git.getByLabel('Commit message').waitFor();
  await screenshot('commit');
  await back.click();
  await button('Playback timeline').click();
  await ready('1 / 19');
  const layout = git.getByRole('region', { name: 'Layout comparison', exact: true });
  const boards = layout.locator('.schematic-compare-pane > svg[role="img"]');
  await slider.press('Home');
  await ready('1 / 19');
  if (inspect) {
    await back.click();
    await settled();
    await screenshot('inspect');
    await application.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.show();
      win.focus();
    });
    console.log(
      'Open Playback timeline. Use Play or drag the timeline. Compare versions shows the latest commit and worktree. Close OpenPE to exit.',
    );
    interactive = true;
    await new Promise((resolve) => application.once('close', resolve));
  } else {
    const scrub = async (i, fraction) => {
      const bounds = await clips.nth(i - 1).boundingBox();
      assert.ok(bounds);
      await page.mouse.click(bounds.x + bounds.width * fraction, bounds.y + bounds.height / 2);
      await ready(i + ' / 19');
    };
    const schematic = git.getByRole('region', { name: 'Schematic comparison', exact: true });
    const moved = schematic.locator('[data-compare-part][aria-label^="R7 "]');
    await scrub(2, 0.18);
    assert.match(await slider.getAttribute('aria-description'), /Selecting/);
    const start = await moved.boundingBox();
    assert.equal(
      await moved.locator('[data-motion-selection]').evaluate((node) => node.style.opacity),
      '1',
    );
    await screenshot('select-r7');
    await scrub(2, 0.5);
    assert.match(await slider.getAttribute('aria-description'), /Dragging/);
    const middle = await moved.boundingBox();
    await screenshot('move-r7');
    await scrub(2, 0.84);
    assert.match(await slider.getAttribute('aria-description'), /Placing/);
    const end = await moved.boundingBox();
    assert.ok(start.y < middle.y && middle.y < end.y);
    await screenshot('drop-r7');
    await scrub(3, 0.28);
    assert.match(await slider.getAttribute('aria-description'), /Drawing 1\/2/);
    const wires = schematic.locator('[data-motion-lead]');
    const ink = () =>
      wires.evaluateAll((nodes) =>
        nodes.reduce(
          (n, node) => n + (node.style.display === 'none' ? 0 : node.getTotalLength()),
          0,
        ),
      );
    const first = await ink();
    await screenshot('wire-first');
    await scrub(3, 0.38);
    const corner = await ink();
    await screenshot('wire-corner');
    await scrub(3, 0.66);
    assert.match(await slider.getAttribute('aria-description'), /Drawing 2\/2/);
    const second = await ink();
    assert.ok(
      first > 0 && corner > first && second > corner && second < 19.05,
      'A partial GATE route grows with the playhead.',
    );
    await screenshot('wire');
    const drawing = schematic.locator('.schematic-compare-pane > svg');
    const whole = await drawing.getAttribute('viewBox');
    await drawing.hover();
    await page.mouse.wheel(0, -120);
    await waitForAsync(
      page,
      (v) =>
        document.querySelector('.schematic-comparison svg[role="img"]').getAttribute('viewBox') !==
        v,
      whole,
    );
    await drawing.press('Space');
    await back.click();
    const checkComparison = async () => {
      await git.locator('.history-surface[data-pane="right"]:visible').waitFor();
      await ready();
      await settled();
      assert.equal(await slider.count(), 0);
      assert.equal(await git.locator('.history-player').count(), 0);
      assert.equal(await git.locator('.history-surface:visible').count(), 2);
      assert.deepEqual(
        await git
          .locator('.schematic-compare-pane:visible')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-description'))),
        ['EMC Flyback · reference', 'Worktree'],
      );
    };
    await button('Compare versions').click();
    await checkComparison();
    assert.equal(await wires.count(), 0);
    assert.deepEqual((await bounds())[0], originalLayout[0]);
    await screenshot('schematic');
    await compareTab('Layout').click();
    await layout.waitFor();
    await checkComparison();
    assert.equal(await boards.count(), 2);
    await button('Playback timeline').click();
    await ready('3 / 19');
    await settled();
    assert.equal(await page.locator('.editor-divider:visible').count(), 0);
    assert.equal(await git.locator('.history-surface:visible').count(), 0);
    assert.equal((await rail.boundingBox()).width, tracks.width);
    assert.deepEqual(await git.locator('.history-segment').allTextContents(), Array(19).fill(''));
    await scrub(9, 0.5);
    assert.ok((await layout.locator('[data-motion-selection]').count()) >= 3);
    await screenshot('layout-moving');
    await button('Split editor').click();
    await checkComparison();
    assert.equal(await boards.count(), 2);
    assert.ok((await layout.locator('.layout-difference').count()) > 3);
    const divider = page.getByRole('separator', { name: 'Resize editor panes' });
    assert.equal(await page.locator('.editor > .editor-divider').count(), 1);
    assert.equal(await git.getByRole('separator').count(), 0);
    await divider.press('ArrowRight');
    assert.ok(Number(await divider.getAttribute('aria-valuenow')) > 50);
    await divider.press('Home');
    assert.equal(await divider.getAttribute('aria-valuenow'), '50');
    const [left, right] = await boards.evaluateAll((images) =>
      images.map((image) => image.getAttribute('viewBox')),
    );
    assert.equal(left, right);
    assert.ok(Number(left.split(' ')[2]) > 80, 'Compare preserves the full board view.');
    const board = boards.first();
    const box = await board.boundingBox();
    const cursor = { x: box.x + box.width * 0.36, y: box.y + box.height * 0.4 };
    const anchor = () =>
      board.evaluate((svg, point) => {
        const p = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM().inverse());
        return [p.x, p.y];
      }, cursor);
    const originalAnchor = await anchor();
    await page.mouse.move(cursor.x, cursor.y);
    await page.mouse.wheel(0, -120);
    await waitForAsync(
      page,
      (v) =>
        document.querySelector('.layout-comparison svg[role="img"]').getAttribute('viewBox') !== v,
      left,
    );
    const zoomed = await board.getAttribute('viewBox');
    assert.equal(zoomed, await boards.last().getAttribute('viewBox'));
    const afterZoom = await anchor();
    assert.ok(originalAnchor.every((value, i) => Math.abs(afterZoom[i] - value) < 0.4));
    await board.press('Space');
    assert.equal(left, await board.getAttribute('viewBox'));
    await screenshot('compare');
    await button('Close left pane').click();
    await button('Playback timeline').click();
    await ready('9 / 19');
    await settled();
    await button('Next frame').click();
    await ready('10 / 19');
    await button('Previous frame').click();
    await ready('9 / 19');
    assert.equal(await boards.count(), 1);
    assert.equal((await rail.boundingBox()).width, tracks.width);
    await scrub(19, 0.52);
    const model = git.getByRole('region', { name: 'Assembly comparison' });
    assert.equal(await model.getByText(/Transparent cover/).count(), 0);
    assert.equal(
      (await model.locator('.schematic-compare-panes').boundingBox()).y,
      (await model.boundingBox()).y,
    );
    await screenshot('assembly-moving');
    assert.equal(await page.locator('.model-sync-status[role=alert]:visible').count(), 0);
    await button('Split editor').click();
    await checkComparison();
    await screenshot('assembly-compare');
    const properties = button('Toggle right sidebar').last();
    await properties.click();
    await model
      .getByRole('complementary', { name: 'After sidebar' })
      .getByText(/Transparent cover · Z (?!38 )[-.\d]+ → 30 mm/)
      .waitFor();
    await properties.click();
    await compareTab('Schematic').click();
    await checkComparison();
    await button('Close left pane').click();
    await button('Playback timeline').click();
    await ready('19 / 19');
    await settled();
    // Exercise the real footer hit targets while the clock is running.
    for (const [index, target] of [
      [2, 'Annotation mode'],
      [9, 'Interaction mode'],
      [16, 'Review mode'],
    ]) {
      await scrub(index, 0.1);
      await button('Play history').click();
      await button('Pause history').waitFor();
      await footer.getByRole('button', { name: target, exact: true }).click();
      await git.waitFor({ state: 'hidden' });
      const activeMode = target === 'Annotation mode' ? target : 'Interaction mode';
      assert.equal(await button(activeMode).getAttribute('aria-pressed'), 'true');
      if (target === 'Annotation mode') {
        await page.getByRole('toolbar', { name: 'Annotation tools' }).waitFor();
        await button('Interaction mode').click();
      }
      await button('Review mode').click();
      await ready();
      await button('Playback timeline').click();
      await ready('1 / 19');
      await settled();
    }
    // Capture only the isolated test window's live animation. Never record the desktop.
    let finish;
    if (capture) {
      const folder = path.join(directory, 'playback');
      await mkdir(folder);
      const client = await page.context().newCDPSession(page);
      const timestamps = [];
      const writes = [];
      const receive = ({ sessionId, data, metadata }) => {
        client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        const ms = Math.round(metadata.timestamp * 1000);
        if (timestamps.length && ms - timestamps.at(-1) < 35) return;
        timestamps.push(ms);
        writes.push(
          writeFile(path.join(folder, timestamps.length + '.jpg'), Buffer.from(data, 'base64')),
        );
      };
      client.on('Page.screencastFrame', receive);
      await client.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 94,
        maxWidth: 1480,
        maxHeight: 940,
      });
      finish = async () => {
        await client.send('Page.stopScreencast');
        client.off('Page.screencastFrame', receive);
        await Promise.all(writes);
        await writeFile(path.join(folder, 'timestamps.json'), JSON.stringify(timestamps));
        console.log('Captured', timestamps.length, 'animation samples.');
        await client.detach();
      };
    }
    if (capture) {
      // Show the real transition on the same toolbar before replaying edits.
      const handle = button('Move review toolbar');
      const grip = await handle.boundingBox();
      const initialBar = await shell.boundingBox();
      const initialTime = await slider.inputValue();
      await page.mouse.move(grip.x + 8, grip.y + 15);
      await page.mouse.down();
      await page.mouse.move(grip.x + 74, grip.y - 48, { steps: 18 });
      await page.mouse.up();
      assert.equal((await shell.boundingBox()).y, initialBar.y - 63);
      assert.equal(await slider.inputValue(), initialTime);
      await handle.dblclick();
      await checkFloatingBar();
      for (const control of [
        'Back to review tools',
        'Commit history',
        'Back to review tools',
        'New commit',
        'Back to review tools',
        'Playback timeline',
      ]) {
        await button(control).click();
        await settled();
        await page.waitForTimeout(540);
      }
      await slider.press('Home');
      await ready('1 / 19');
      const strip = await rail.boundingBox();
      const anchored = await shell.boundingBox();
      await page.mouse.move(strip.x, strip.y + strip.height - 5);
      await page.mouse.down();
      await page.mouse.move(strip.x + strip.width * 0.18, strip.y + 6, { steps: 32 });
      await ready('4 / 19');
      await page.mouse.up();
      const visualTime = await slider.inputValue();
      await wheelZoom(-240, strip.width * 2);
      await page.waitForTimeout(540);
      await slider.press('=');
      await page.waitForTimeout(540);
      await slider.press('-');
      await page.waitForTimeout(360);
      await wheelZoom(240, strip.width);
      assert.equal(await slider.inputValue(), visualTime);
      await page.mouse.move(strip.x + strip.width * 0.18, strip.y + 6);
      await page.mouse.down();
      await page.mouse.move(strip.x + strip.width * 0.45, strip.y + strip.height - 6, {
        steps: 28,
      });
      await page.mouse.up();
      await ready('9 / 19');
      await layout.waitFor();
      await settled();
      assert.equal((await shell.boundingBox()).width, anchored.width);
    }
    await slider.press('Home');
    await ready('1 / 19');
    await button('Play history').click();
    await page.mouse.move(8, 8);
    await button('Pause history').waitFor();
    for (const [view, first] of [
      ['Schematic', 1],
      ['Layout', 9],
      ['Assembly', 16],
    ]) {
      await ready(first + ' / 19');
      await git.getByRole('region', { name: view + ' comparison', exact: true }).waitFor();
      assert.equal(await button(view).getAttribute('aria-pressed'), 'true');
      assert.equal(await button('Pause history').count(), 1);
      console.log('Playing', view, first);
    }
    await button('Play history').waitFor({ timeout: 90000 });
    await ready('19 / 19');
    assert.equal(await slider.inputValue(), await slider.getAttribute('max'));
    if (capture) {
      await scrub(9, 0.5);
      await button('Split editor').click();
      await checkComparison();
      const handle = await divider.boundingBox();
      const y = handle.y + handle.height / 2;
      await page.mouse.move(handle.x + 0.5, y);
      await page.mouse.down();
      await page.mouse.move(handle.x + 70, y, { steps: 25 });
      await page.mouse.up();
      assert.ok(Number(await divider.getAttribute('aria-valuenow')) > 50);
      await checkFloatingBar();
      await divider.dblclick();
      await button('Close left pane').click();
    }
    await finish?.();
    assert.deepEqual(await nativeFileState(design, names), original);
    if (await back.isVisible()) await back.click();
    await button('Exit review').click();
    await button('Source').click();
    await selectSourceFile(page, names[0]);
    const text = await readSource(page);
    const settings = JSON.parse(text);
    settings.text_variables = { ...settings.text_variables, PLAYBACK_CHECK: 'Trial' };
    await fillSource(page, JSON.stringify(settings, null, 2) + '\n');
    await applySourceEdits(page);
    await projectHistory(page, 'Undo');
    assert.equal(await readSource(page), text);
    await button('Schematic').click();
    await button('Review mode').click();
    await button('Playback timeline').click();
    await ready('1 / 19');
    assert.equal(await clips.count(), 19);
    assert.equal((await savedEntries()).length, 1, 'Playback and Source edits stay out of Git.');
    await back.click();
    await button('New commit').click();
    await git.getByLabel('Commit message').fill('Review the gate and enclosure');
    assert.equal(await chrome(shell), toolbarColor);
    await screenshot('pending-commit');
    await button('Commit').click();
    await git.getByText('Version created.', { exact: true }).waitFor();
    await ready();
    assert.equal(await slider.count(), 0);
    for (const mode of ['Layout', 'Assembly', 'Schematic']) {
      await button(mode).click();
      await ready();
      assert.equal(await git.locator('.history-segment').count(), 0);
    }
    await button('Commit history').click();
    await versions.getByText('Review the gate and enclosure', { exact: true }).waitFor();
    const saved = await savedEntries();
    assert.deepEqual(
      saved.map((item) => item.message),
      ['Review the gate and enclosure', 'EMC Flyback · reference'],
    );
    assert.equal(await versions.locator('.history-graph-node').count(), 2);
    await screenshot('saved-commit');
    assert.deepEqual(await nativeFileState(design, names), original);
    assert.deepEqual(errors, []);
  }
} catch (error) {
  const page = application.windows()[0];
  if (page) {
    await page
      .screenshot({ path: path.join(directory, 'failure.png'), scale: 'css' })
      .catch(() => {});
    console.error(
      await page
        .locator('.history-error, .history-view-key')
        .allTextContents()
        .catch(() => []),
    );
  }
  throw error;
} finally {
  if (!interactive) {
    await application.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await application.close().catch(() => {});
  }
}
if (!inspect) {
  for (const [i, name] of names.entries())
    assert.ok(initial[i].equals(await readFile(path.join(design, name))), name);
  console.log(
    'PASS: memory-only edit and undo, real Git Commit over IPC and unchanged native bytes.',
  );
}
