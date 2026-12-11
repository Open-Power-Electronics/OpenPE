import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Real docked rule panel, with controlled in-memory reports only.
// No Electron, project state, service, Agent or solver is started.
const report = {
  kind: 'erc',
  complete: true,
  truncated: false,
  checkedRules: ['erc.pin-unconnected', 'erc.output-conflict'],
  issues: [
    {
      id: 'first',
      ruleId: 'erc.pin-unconnected',
      severity: 'error',
      message: 'R1 pin 1 is unconnected.',
      objectIds: ['part-r1'],
      location: { x: 25.4, y: 20.32 },
      schematicContext: { components: [{ reference: 'R1', pin: '1' }], nets: [] },
    },
    {
      id: 'second',
      ruleId: 'erc.output-conflict',
      severity: 'warning',
      message: 'U1 pin 2 (output) and U2 pin 4 (output) share this network.',
      objectIds: ['part-u1', 'part-u2'],
      schematicContext: {
        components: [
          { reference: 'U1', pin: '2' },
          { reference: 'U2', pin: '4' },
        ],
        nets: ['SW'],
      },
    },
  ],
  notes: ['Checks use the active schematic.'],
};
const clean = { ...report, issues: [] };
const bundle = await build({
  stdin: {
    contents: `import React,{useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
      import RuleCheckPanel from './components/RuleCheckPanel';
      function Fixture(){
        const [open,setOpen]=useState(false),[state,setState]=useState({kind:'erc',report:null,...window.fixture});
        const opener=useRef(null);
        window.updateRulePanel=changes=>setState(current=>({...current,...changes}));
        return <div className="workspace" style={{height:'100%'}}>
          <aside className="chat-panel" aria-label="Agent" style={{width:'18vw'}}><textarea aria-label="Agent message"/></aside>
          <main className="editor" style={{height:'100%',margin:0,flexDirection:'row'}}>
          <div className="editor-drawing-region">
          <div className="schematic-canvas-area">
            <button ref={opener} onClick={()=>setOpen(true)}>Open checks</button>
            <button onClick={()=>window.editorActions++}>Editor action</button>
          </div>
          {open&&<RuleCheckPanel {...state}
            onRun={(...args)=>{if(args.length)throw Error("A report must not supply rule edits");window.checkRuns.push(null)}}
            onSelectIssue={issue=>window.locatedIssues.push(issue.id)}
            onSelectModelCheckIssue={issue=>window.locatedIssues.push(issue.footprintId)}
            onClose={()=>{window.closedPanels++;setOpen(false);opener.current.focus()}}/>}
          <div className="status-bar"><span className="rule-status">Editor status</span></div>
          </div>
          <aside aria-label="Properties" style={{width:"24%",flex:"none"}}>Properties</aside>
        </main></div>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  outdir: 'test-results/rule-check-panel-bundle',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
    deviceScaleFactor: 2,
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }),
  );
  await page.goto('http://localhost');
  await page.evaluate(() => {
    window.fixture = {};
    window.checkRuns = [];
    window.locatedIssues = [];
    window.closedPanels = 0;
    window.editorActions = 0;
  });
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addStyleTag({ content: 'html,body,#root{height:100%;margin:0}' });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const update = (changes) =>
    page.evaluate(async (changes) => {
      window.updateRulePanel(changes);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, changes);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const countText = /^(?:\d+|—) (?:errors?|warnings?)$/;
  const enterFullScreen = async (panel) => {
    await button('Full screen').press('Enter');
    assert.deepEqual(
      await panel.boundingBox(),
      await page.locator('.schematic-canvas-area').boundingBox(),
    );
    assert.equal(await panel.evaluate((element) => element.matches(':popover-open')), true);
    assert.equal(await panel.evaluate((element) => getComputedStyle(element).borderRadius), '0px');
    assert.equal(
      await panel
        .getByRole('heading', { level: 2 })
        .locator('..')
        .evaluate((element) => getComputedStyle(element).borderRadius),
      '0px',
    );
    assert.equal(await page.getByRole('complementary', { name: 'Properties' }).isVisible(), true);
    assert.equal(await page.locator('.status-bar').isVisible(), true);
    assert.equal(await panel.getByRole('separator', { name: 'Resize Rule panel' }).count(), 0);
    assert.equal(
      await button('Exit full screen').evaluate((element) => document.activeElement === element),
      true,
    );
  };
  const assertGroupMarkers = async (panel, name, icon) => {
    const heading = panel.getByRole('heading', { name, exact: true });
    assert.equal(await heading.locator(`svg.${icon}`).count(), 1);
    const items = panel.getByRole('list', { name, exact: true }).getByRole('button');
    assert.equal(await items.locator('svg').count(), 0);
    assert.equal(
      await items.locator(':scope > [aria-hidden=true]').evaluateAll((markers) =>
        markers.every((marker) => {
          const { width, height } = marker.getBoundingClientRect();
          return width === 4 && height === 4;
        }),
      ),
      true,
    );
    assert.equal(await items.locator(':scope > [aria-hidden=true]').count(), await items.count());
  };
  const assertFitsCleanResult = async (panel) => {
    const status = await panel.getByText('No violations', { exact: true }).boundingBox();
    const bounds = await panel.boundingBox();
    assert.ok(bounds.height < 240);
    assert.ok(Math.abs(bounds.y + bounds.height - status.y - status.height - 9) <= 2);
    assert.equal(await panel.getByRole('separator', { name: 'Resize Rule panel' }).count(), 0);
  };
  const assertWrappedIssue = async (body, text) => {
    const layout = await text.evaluate((message) => {
      const region = message.closest('[data-rule-body]');
      const left = region.getBoundingClientRect().left;
      const range = document.createRange();
      range.selectNodeContents(message);
      const lines = [...range.getClientRects()];
      return {
        wrapped: new Set(lines.map(({ top }) => top)).size > 1,
        contained: lines.every(
          ({ left: x, right }) => x >= left && right <= left + region.clientWidth,
        ),
        overflow: region.scrollWidth - region.clientWidth,
      };
    });
    assert.deepEqual(layout, { wrapped: true, contained: true, overflow: 0 });
    await body.focus();
    await body.press('ArrowRight');
    assert.equal(await body.evaluate((region) => region.scrollLeft), 0);
    await body.press('End');
    await page.waitForFunction(() => document.activeElement?.scrollTop > 0);
    await body.press('Home');
  };
  const assertRunIMEBlocked = async (action) => {
    assert.equal(await action.isEnabled(), true);
    const before = await page.evaluate(() => window.checkRuns.length);
    assert.equal(
      await action.evaluate((element) => {
        for (const key of ['Enter', ' ']) {
          for (const composition of [{ keyCode: 229 }, { isComposing: true }]) {
            const event = new KeyboardEvent('keydown', {
              key,
              ...composition,
              bubbles: true,
              cancelable: true,
            });
            element.dispatchEvent(event);
            if (!event.defaultPrevented) return false;
          }
        }
        return true;
      }),
      true,
      'IME Enter and Space prevent default activation of an enabled check action.',
    );
    assert.equal(
      await page.evaluate(() => window.checkRuns.length),
      before,
      'IME activation starts no extra check.',
    );
  };
  await button('Open checks').click();
  const erc = page.getByRole('dialog', { name: 'Rule', exact: true });
  await erc.waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  const initialERC = await erc.boundingBox();
  const editor = page.locator('.editor-drawing-region');
  const footer = page.locator('.status-bar');
  const sidebar = page.getByRole('complementary', { name: 'Properties' });
  assert.ok(Math.abs(initialERC.width - 384) <= 1);
  assert.ok(Math.abs(initialERC.x - (await footer.locator('.rule-status').boundingBox()).x) <= 1);
  assert.ok(Math.abs(initialERC.height - 240) <= 1);
  assert.ok(Math.abs((await footer.boundingBox()).y - initialERC.y - initialERC.height - 8) <= 1);
  const close = button('Close Rule');
  assert.equal(await close.evaluate((element) => document.activeElement === element), true);
  const runBounds = await button('Run ERC').boundingBox();
  const closeBounds = await close.boundingBox();
  assert.ok(runBounds.x < closeBounds.x && Math.abs(runBounds.y - closeBounds.y) <= 1);
  assert.ok(closeBounds.x + closeBounds.width >= initialERC.x + initialERC.width - 12);
  await button('Editor action').click();
  assert.equal(await page.evaluate(() => window.editorActions), 1);
  assert.equal(await erc.isVisible(), true);
  assert.ok((await sidebar.boundingBox()).x >= initialERC.x + initialERC.width);
  assert.ok((await sidebar.boundingBox()).height > initialERC.height);
  assert.equal(await erc.getByText('Not checked', { exact: true }).isVisible(), true);
  assert.equal(await erc.getByText('No violations').count(), 0);
  assert.deepEqual(
    await page.evaluate(() => window.checkRuns),
    [],
    'Mounting the report does not run a check.',
  );
  assert.equal(await erc.getByRole('heading', { name: 'ERC', exact: true }).count(), 1);
  assert.equal(await erc.getByRole('tab').count(), 0);
  await assertRunIMEBlocked(button('Full screen'));
  await enterFullScreen(erc);
  const agentMessage = page.getByRole('textbox', { name: 'Agent message' });
  await agentMessage.fill('Continue in Agent');
  assert.equal(await agentMessage.inputValue(), 'Continue in Agent');
  const exitFullScreen = button('Exit full screen');
  await exitFullScreen.focus();
  await page
    .locator('.editor-drawing-region button', { hasText: 'Editor action' })
    .evaluate((element) => element.focus());
  await exitFullScreen.dispatchEvent('compositionstart');
  await exitFullScreen.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
  assert.equal(
    await exitFullScreen.evaluate((element) => document.activeElement === element),
    true,
  );
  await exitFullScreen.dispatchEvent('compositionend');
  assert.equal(
    await erc.getByRole('region', { name: 'ERC report' }).evaluate((element) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      return element.dispatchEvent(event);
    }),
    false,
  );
  await exitFullScreen.press('Escape');
  assert.deepEqual(await erc.boundingBox(), initialERC);
  await assertRunIMEBlocked(button('Run ERC'));
  await button('Run ERC').click();
  assert.deepEqual(await page.evaluate(() => window.checkRuns), [null]);

  await update({ report });
  await assertRunIMEBlocked(button('Recheck ERC'));
  assert.equal(await erc.getByText(countText).count(), 0);
  const issueRow = button(`Locate issue: ${report.issues[0].message}`);
  const issueList = erc.getByRole('list', { name: 'ERC issues', exact: true });
  const firstItem = issueList.locator(':scope > li').first();
  assert.equal(await issueRow.getAttribute('title'), null, 'Issue text has no redundant tooltip.');
  assert.equal(await firstItem.getByRole('button').count(), 1, 'The whole issue is one action.');
  assert.equal(
    await issueRow.locator('button, input, a').count(),
    0,
    'Rows have no nested actions.',
  );
  assert.equal(await issueList.locator('.lucide-locate-fixed').count(), 0);
  const rowBox = await issueRow.boundingBox();
  const itemBox = await firstItem.boundingBox();
  assert.ok(
    Math.abs(rowBox.x - itemBox.x) <= 1 && Math.abs(rowBox.width - itemBox.width) <= 1,
    'The locate action spans the complete issue row.',
  );
  const heading = await issueRow.getByText('Unconnected pin', { exact: true }).boundingBox();
  const context = await issueRow.getByText('R1 pin 1', { exact: true }).boundingBox();
  assert.ok(
    context.y >= heading.y + heading.height,
    'ERC shows the affected pin below the rule name.',
  );
  assert.ok(context.x > heading.x, 'Finding details are indented from the rule title.');
  assert.equal(await issueRow.getByText(report.issues[0].message, { exact: true }).count(), 0);
  const conflict = button(`Locate issue: ${report.issues[1].message}`);
  assert.equal(
    await conflict.getByText('U1 pin 2 · U2 pin 4 · SW', { exact: true }).isVisible(),
    true,
  );
  const longNet = 'LONG_NET_'.repeat(60);
  const issueWithLongNet = {
    ...report.issues[1],
    schematicContext: { ...report.issues[1].schematicContext, nets: [longNet] },
  };
  await update({ report: { ...report, issues: [issueWithLongNet] } });
  const longText = conflict.getByText(`U1 pin 2 · U2 pin 4 · ${longNet}`, { exact: true });
  const ercBody = erc.getByRole('region', { name: 'ERC report' });
  await assertWrappedIssue(ercBody, longText);
  const powerMessage = '#PWR010 pin 1 on GND2 has no power output on its network.';
  await update({
    report: {
      ...report,
      issues: [
        {
          ...report.issues[0],
          ruleId: 'erc.power-undriven',
          message: powerMessage,
          schematicContext: { components: [{ reference: '#PWR010', pin: '1' }], nets: ['GND2'] },
        },
      ],
    },
  });
  const power = button(`Locate issue: ${powerMessage}`);
  assert.equal(await power.getByText('#PWR010 pin 1 · GND2', { exact: true }).isVisible(), true);
  await page.setViewportSize({ width: 520, height: 850 });
  assert.equal(await power.getByText('Undriven power input', { exact: true }).isVisible(), true);
  assert.equal(await ercBody.evaluate((body) => body.scrollWidth <= body.clientWidth), true);
  await page.setViewportSize({ width: 1280, height: 850 });
  await update({ report });
  assert.equal(
    await erc.locator('[data-rule-body]').evaluate((body) => body.scrollWidth <= body.clientWidth),
    true,
  );
  assert.equal(
    await issueRow.evaluate((element) => {
      for (const key of ['Enter', ' ']) {
        for (const composition of [{ keyCode: 229 }, { isComposing: true }]) {
          const event = new KeyboardEvent('keydown', {
            key,
            ...composition,
            bubbles: true,
            cancelable: true,
          });
          element.dispatchEvent(event);
          if (!event.defaultPrevented) return false;
        }
      }
      return true;
    }),
    true,
    'IME Enter and Space suppress native issue activation.',
  );
  await issueRow.dispatchEvent('compositionstart');
  for (const key of ['Enter', ' ']) {
    assert.equal(
      await issueRow.evaluate((element, key) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        element.dispatchEvent(event);
        return event.defaultPrevented;
      }, key),
      true,
      'Active composition also suppresses ordinary Enter/Space events.',
    );
  }
  assert.deepEqual(await page.evaluate(() => window.locatedIssues), []);
  await issueRow.dispatchEvent('compositionend');
  await issueRow.click({ position: { x: rowBox.width / 2, y: rowBox.height / 2 } });
  assert.deepEqual(await page.evaluate(() => window.locatedIssues), ['first']);
  await issueRow.focus();
  await issueRow.press('Enter');
  await issueRow.press('Space');
  assert.deepEqual(
    await page.evaluate(() => window.locatedIssues),
    ['first', 'first', 'first'],
    'Enter and Space locate through the same whole-row action.',
  );
  await update({ blockedReason: 'Project is closing.' });
  assert.equal(await issueRow.isDisabled(), true, 'Closing projects disable whole-row locating.');
  await issueRow.evaluate((element) => element.click());
  assert.equal(await page.evaluate(() => window.locatedIssues.length), 3);
  await update({
    blockedReason: '',
    report: { ...report, issues: [{ ...report.issues[0], objectIds: [], location: undefined }] },
  });
  assert.equal(await issueRow.isDisabled(), true, 'Issues without a target remain read-only.');
  await update({ report });
  assert.equal(await erc.locator('details').count(), 0);
  assert.equal(await erc.getByText(report.notes[0], { exact: true }).count(), 0);
  await mkdir('test-results', { recursive: true });
  const powerIssue = {
    ...report.issues[0],
    id: 'power',
    ruleId: 'erc.power-undriven',
    message: 'U1 pin 3 on +5V has no power output on its network.',
    schematicContext: { components: [{ reference: 'U1', pin: '3' }], nets: ['+5V'] },
  };
  const wireIssue = {
    id: 'wire',
    ruleId: 'erc.wire-dangling',
    severity: 'warning',
    message: 'Wire endpoint has no pin, label or continuing wire.',
    objectIds: ['wire-1'],
    location: { x: 10, y: 20 },
  };
  await update({
    report: {
      ...report,
      issues: [report.issues[0], powerIssue, report.issues[1], wireIssue],
    },
  });
  assert.equal(await button(`Locate issue: ${wireIssue.message}`).innerText(), 'Dangling wire');
  const secondUnconnected = {
    ...report.issues[0],
    id: 'second-unconnected',
    message: 'R2 pin 2 is unconnected.',
    schematicContext: { components: [{ reference: 'R2', pin: '2' }], nets: [] },
    objectIds: ['part-r2'],
  };
  await update({
    report: {
      ...report,
      issues: [
        report.issues[0],
        powerIssue,
        secondUnconnected,
        wireIssue,
        { ...wireIssue, id: 'wire-other-end', location: { x: 12.5, y: 20 } },
      ],
    },
  });
  const unconnectedGroup = issueList.getByRole('list', { name: 'Unconnected pin', exact: true });
  const unconnectedRows = unconnectedGroup.getByRole('button');
  await assertGroupMarkers(erc, 'Unconnected pin', 'lucide-circle-alert');
  assert.equal(await issueList.getByText('Unconnected pin', { exact: true }).count(), 1);
  assert.deepEqual(await unconnectedRows.allInnerTexts(), ['R1 pin 1', 'R2 pin 2']);
  const groupHeading = await issueList
    .getByRole('heading', { name: 'Unconnected pin', exact: true })
    .boundingBox();
  const groupRows = await unconnectedGroup.boundingBox();
  const powerRow = await button(`Locate issue: ${powerIssue.message}`).boundingBox();
  assert.ok(
    powerRow.y - (groupRows.y + groupRows.height) >= 6,
    'Compact categories retain a gap around the separator.',
  );
  const [firstRow, secondRow] = await Promise.all([
    unconnectedRows.nth(0).boundingBox(),
    unconnectedRows.nth(1).boundingBox(),
  ]);
  assert.ok(firstRow.x > groupHeading.x, 'Grouped findings sit inside the title inset.');
  assert.ok(secondRow.y >= firstRow.y + firstRow.height);
  assert.ok(secondRow.y - firstRow.y <= 26, 'Single-line grouped findings stay compact.');
  await enterFullScreen(erc);
  await unconnectedRows.nth(1).press('Enter');
  assert.equal(await erc.evaluate((element) => element.matches(':popover-open')), false);
  await unconnectedRows.nth(0).click();
  assert.deepEqual(await page.evaluate(() => window.locatedIssues.slice(-2)), [
    'second-unconnected',
    'first',
  ]);
  const wireGroup = issueList.getByRole('list', { name: 'Dangling wire', exact: true });
  await assertGroupMarkers(erc, 'Dangling wire', 'lucide-triangle-alert');
  assert.deepEqual(await wireGroup.getByRole('button').allInnerTexts(), [
    '(10.00, 20.00) mm',
    '(12.50, 20.00) mm',
  ]);
  const screenshotGrip = erc.getByRole('separator', { name: 'Resize Rule panel' });
  for (let step = 0; step < 10; step++) await screenshotGrip.press('ArrowUp');
  await page.mouse.move(0, 0);
  await close.focus();
  await erc.screenshot({ path: 'test-results/rule-check-panel-erc.png', animations: 'disabled' });
  await screenshotGrip.press('Home');
  await close.focus();
  await update({ report });

  await update({ stale: true });
  assert.equal(await erc.getByText(/Outdated|Design or limits changed/).count(), 0);
  assert.equal(await button(`Locate issue: ${report.issues[0].message}`).isDisabled(), true);
  await button('Recheck ERC').click();
  assert.equal(await page.evaluate(() => window.checkRuns.length), 2);
  await update({ busy: true, stale: false });
  assert.equal(await button('Recheck ERC').isDisabled(), true);
  assert.equal(await button('Recheck ERC').locator('.loading-signal').count(), 0);
  const refreshSignal = erc
    .getByRole('status')
    .filter({ hasText: 'Checking ERC…' })
    .locator('.loading-signal');
  const refreshAnimation = () =>
    refreshSignal.evaluate((node) => getComputedStyle(node, '::after').animationName);
  assert.equal(await refreshAnimation(), 'loading-signal-scan');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await refreshAnimation(), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await issueRow.isDisabled(), true, 'Running checks disable whole-row locating.');
  await update({ quietRefresh: true });
  assert.equal(await erc.getByText('Checking ERC…', { exact: true }).count(), 0);
  assert.equal(await refreshSignal.count(), 0);
  assert.equal(await issueRow.isDisabled(), true, 'Silent refreshes still guard locating.');
  assert.equal(
    await button('Close Rule').isDisabled(),
    false,
    'Read-only checks remain cancellable.',
  );
  await update({
    busy: false,
    quietRefresh: false,
    sourcePending: true,
    stale: false,
    error: 'Fixture check failed.',
  });
  await button('Recheck ERC')
    .locator('svg')
    .evaluate((icon) => Promise.all(icon.getAnimations().map((animation) => animation.finished)));
  assert.equal(await erc.getByText('Apply Source edits before checking rules.').isVisible(), true);
  assert.equal(await erc.getByRole('alert').innerText(), 'Fixture check failed.');
  assert.equal(await button('Recheck ERC').isDisabled(), true);
  assert.equal(await issueRow.isDisabled(), true, 'Pending Source disables whole-row locating.');
  await update({
    sourcePending: false,
    stale: false,
    error: '',
    report: { ...clean, complete: false },
  });
  assert.equal(await erc.getByText(/Incomplete checks/).count(), 0);
  assert.equal(await erc.getByText('Partial report', { exact: true }).isVisible(), true);
  assert.equal(await erc.getByText(countText).count(), 0);
  assert.equal(await erc.getByText('No violations').count(), 0);
  await update({ report: { ...clean, truncated: true } });
  assert.equal(await erc.getByText('Issue list truncated.', { exact: true }).isVisible(), true);
  assert.equal(await erc.getByText('No violations').count(), 0);
  await update({ report: clean });
  await update({ blockedReason: 'Project is closing.' });
  assert.equal(await erc.getByText('Project is closing.', { exact: true }).isVisible(), true);
  assert.equal(await button('Recheck ERC').isDisabled(), true);
  assert.equal(await erc.getByText('No violations').count(), 0);
  const ercResize = erc.getByRole('separator', { name: 'Resize Rule panel' });
  await ercResize.focus();
  await ercResize.press('ArrowUp');
  await update({ blockedReason: '' });
  await assertFitsCleanResult(erc);
  assert.equal(await close.evaluate((element) => document.activeElement === element), true);
  assert.equal(await erc.getByText('No violations', { exact: true }).isVisible(), true);
  assert.equal(await erc.locator('svg.lucide-circle-check').count(), 1);
  assert.equal(await erc.getByText(countText).count(), 0);
  await update({ busy: true });
  assert.ok(Math.abs((await erc.boundingBox()).height - 256) <= 1);
  assert.equal(
    await erc.getByText('No violations').count(),
    0,
    'A new running check does not repeat an earlier clean conclusion.',
  );
  await update({ busy: false, error: 'Recheck failed.' });
  assert.equal(
    await erc.evaluate(
      (element) => element.contains(document.activeElement) && !document.activeElement.disabled,
    ),
    true,
    'Finishing a check retains keyboard focus on an enabled control inside the panel.',
  );
  assert.equal(
    await erc.getByText('No violations').count(),
    0,
    'A failed recheck does not repeat an earlier clean conclusion.',
  );
  await update({ error: '' });
  await close.focus();
  for (const composition of [{ keyCode: 229 }, { isComposing: true }]) {
    await close.dispatchEvent('keydown', { key: 'Escape', ...composition });
    assert.equal(await erc.isVisible(), true, 'IME Escape leaves Rule open.');
  }
  await page.keyboard.press('Escape');
  await erc.waitFor({ state: 'detached' });
  assert.equal(
    await button('Open checks').evaluate((element) => document.activeElement === element),
    true,
  );

  await update({ kind: 'drc', report: { ...clean, kind: 'drc' } });
  await button('Open checks').click();
  const drc = page.getByRole('dialog', { name: 'Rule', exact: true });
  assert.equal(await drc.getByRole('tab').count(), 0);
  assert.equal(await drc.getByRole('spinbutton').count(), 0);
  assert.equal(await drc.getByRole('combobox').count(), 0);
  assert.equal(await button('DRC settings').count(), 0);
  assert.equal(await drc.getByRole('switch').count(), 0);
  assert.equal(await drc.getByRole('combobox', { name: /severity/ }).count(), 0);
  assert.equal(await drc.getByText('No violations').isVisible(), true);
  await assertFitsCleanResult(drc);
  assert.ok(Math.abs((await drc.boundingBox()).width - 384) <= 1);
  assert.deepEqual(
    await page.evaluate(() => window.checkRuns),
    [null, null],
    'Mounting DRC does not run a check.',
  );
  assert.equal(await drc.getByRole('heading', { name: 'DRC', exact: true }).count(), 1);
  await update({ kind: 'model' });
  await drc.getByRole('heading', { name: 'ARC', exact: true }).waitFor();
  assert.equal(await button('Run ARC').isDisabled(), true);
  await drc.getByText('Not checked', { exact: true }).waitFor();
  const runsBeforeModel = await page.evaluate(() => window.checkRuns.length);
  await update({
    modelReport: {
      board: {},
      state: 'loading',
      complete: false,
      issues: [],
      canLocate: false,
      canRecheck: false,
    },
  });
  await drc.getByText('Checking ARC…', { exact: true }).waitFor();
  assert.equal(await drc.getByText('No violations', { exact: true }).count(), 0);
  const modelError = 'Assembly preview failed. '.repeat(30).trim();
  await update({
    modelReport: {
      board: {},
      state: 'error',
      complete: false,
      issues: [{ code: 'board-preview', message: modelError, severity: 'error' }],
      canLocate: false,
      canRecheck: true,
    },
  });
  const modelBody = drc.getByRole('region', { name: 'ARC report' });
  const modelText = modelBody.getByText(modelError, { exact: true });
  await assertWrappedIssue(modelBody, modelText);
  assert.equal(await drc.getByText('Check failed', { exact: true }).isVisible(), true);
  assert.equal(await button('Recheck ARC').isEnabled(), true);
  await update({
    modelReport: {
      board: {},
      state: 'ready',
      complete: true,
      issues: [],
      canLocate: true,
      canRecheck: true,
    },
  });
  await drc.getByText('No violations', { exact: true }).waitFor();
  await assertFitsCleanResult(drc);
  assert.equal(await page.evaluate(() => window.checkRuns.length), runsBeforeModel);
  const missingModelSubjects = [
    'MH1',
    'MH4',
    'MountingHole:MountingHole_3.2mm_M3_Pad_Via',
    'MH2',
    'MH3',
  ];
  await update({
    modelReport: {
      board: {},
      state: 'ready',
      complete: true,
      canLocate: true,
      canRecheck: true,
      issues: missingModelSubjects.map((subject, index) => ({
        code: 'model-unassigned',
        message: `${subject}: No model assigned`,
        footprintId: `footprint-${index}`,
        subject,
        severity: 'warning',
      })),
    },
  });
  const missingModels = modelBody.getByRole('list', { name: 'No model assigned', exact: true });
  assert.equal(await modelBody.getByText(countText).count(), 0);
  await assertGroupMarkers(drc, 'No model assigned', 'lucide-triangle-alert');
  assert.deepEqual(await missingModels.getByRole('button').allInnerTexts(), missingModelSubjects);
  assert.equal(await modelBody.evaluate((body) => body.scrollWidth <= body.clientWidth), true);
  await enterFullScreen(drc);
  await missingModels.getByRole('button').nth(1).press('Space');
  assert.equal(await drc.evaluate((element) => element.matches(':popover-open')), false);
  assert.equal(await page.evaluate(() => window.locatedIssues.at(-1)), 'footprint-1');
  await page.mouse.move(0, 0);
  await close.focus();
  await drc.screenshot({ path: 'test-results/rule-check-panel-arc.png', animations: 'disabled' });
  await update({ kind: 'drc' });
  const runsBeforeRecheck = await page.evaluate(() => window.checkRuns.length);
  await button('Recheck DRC').click();
  assert.equal(await page.evaluate(() => window.checkRuns.length), runsBeforeRecheck + 1);
  assert.equal(
    await button('Recheck DRC').locator('.loading-signal').count(),
    0,
    'A recheck that does not enter the busy state keeps the normal action icon.',
  );
  await update({ busy: true });
  assert.equal(await button('Recheck DRC').isDisabled(), true);
  assert.equal(await button('Recheck DRC').locator('.loading-signal').count(), 0);
  assert.equal(
    await drc.getByRole('status').filter({ hasText: 'Checking DRC…' }).locator('.loading-signal').count(),
    1,
  );
  await update({ busy: false, stale: false, report: { ...report, kind: 'drc' } });
  await page.setViewportSize({ width: 400, height: 540 });
  const resize = drc.getByRole('separator', { name: 'Resize Rule panel' });
  assert.equal(await resize.locator('span').isVisible(), false);
  await page.waitForFunction(() => {
    const grip = document.querySelector('[aria-label="Resize Rule panel"]');
    return Number(grip?.getAttribute('aria-valuenow')) === 240;
  });
  const bounds = await drc.boundingBox();
  const editorBounds = await editor.boundingBox();
  assert.ok(Math.abs(bounds.x - (await footer.locator('.rule-status').boundingBox()).x) <= 1);
  assert.ok(Math.abs(bounds.width - editorBounds.width + 10) <= 2);
  assert.ok(Math.abs(bounds.height - Math.min(240, editorBounds.height * 0.48)) <= 2);
  assert.ok(Math.abs(bounds.y + bounds.height + 8 - (await footer.boundingBox()).y) <= 1);
  await resize.focus();
  await resize.dispatchEvent('keydown', { key: 'ArrowUp', keyCode: 229 });
  assert.equal((await drc.boundingBox()).height, bounds.height);
  await resize.press('ArrowUp');
  assert.ok(Math.abs((await drc.boundingBox()).height - bounds.height - 16) <= 1);
  await resize.press('Home');
  assert.ok(Math.abs((await drc.boundingBox()).height - bounds.height) <= 1);
  const grip = await resize.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 24);
  await page.mouse.up();
  assert.ok(Math.abs((await drc.boundingBox()).height - bounds.height - 24) <= 1);
  await resize.press('Home');
  assert.equal(
    await drc
      .getByRole('region', { name: 'DRC report', exact: true })
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
    'Rule controls fit the narrow panel without horizontal overflow.',
  );
  const geometryWarning = `Copper on ${'LONG_NET_'.repeat(30)} is 0.08 mm from the board edge. The limit is 0.2 mm.`;
  await update({
    stale: false,
    report: {
      ...clean,
      kind: 'drc',
      complete: false,
      issues: [{ ...report.issues[1], ruleId: 'pcb.copper-edge', message: geometryWarning }],
    },
  });
  assert.equal(await drc.getByText('Partial report', { exact: true }).isVisible(), true);
  await assertWrappedIssue(
    drc.getByRole('region', { name: 'DRC report' }),
    drc.getByText(geometryWarning, { exact: true }),
  );
  await page.setViewportSize({ width: 1280, height: 850 });
  const shortMessage =
    'Zone touches R5 pad 1 on a shared copper layer with different or unassigned nets.';
  const clearanceMessage = 'Track to R6 pad 2 clearance is 0.12 mm; requires 0.25 mm.';
  const otherClearance = 'Track to R5 pad 1 clearance is 0.08 mm; requires 0.25 mm.';
  await update({
    report: {
      ...clean,
      kind: 'drc',
      issues: [
        {
          id: 'short',
          ruleId: 'pcb.short',
          severity: 'error',
          message: shortMessage,
          objectIds: ['zone', 'r5-pad'],
        },
        {
          id: 'clearance',
          ruleId: 'pcb.clearance',
          severity: 'error',
          message: clearanceMessage,
          objectIds: ['track', 'r6-pad'],
        },
        {
          id: 'width',
          ruleId: 'pcb.track-width',
          severity: 'warning',
          message: 'Track width 0.10 mm is below 0.20 mm.',
          objectIds: ['track'],
        },
        {
          id: 'second-clearance',
          ruleId: 'pcb.clearance',
          severity: 'error',
          message: otherClearance,
          objectIds: ['track', 'r5-pad'],
        },
      ],
    },
    drcSource: {
      schematic: { parts: [] },
      pcb: {
        id: 'board',
        layers: ['F.Cu', 'B.Cu'],
        nets: [
          { id: 'gnd', name: 'GND' },
          { id: 'sw', name: 'SW' },
          { id: 'vin', name: 'VIN' },
        ],
        zones: [{ id: 'zone', netId: 'gnd', layer: 'F.Cu' }],
        tracks: [{ id: 'track', netId: 'vin', layer: 'F.Cu' }],
        vias: [],
        graphics: [],
        footprints: [
          {
            id: 'r5',
            reference: 'R5',
            side: 'front',
            pads: [{ id: 'r5-pad', number: '1', type: 'smd', layers: ['F.Cu'], netId: 'sw' }],
            graphics: [],
          },
          {
            id: 'r6',
            reference: 'R6',
            side: 'front',
            pads: [{ id: 'r6-pad', number: '2', type: 'smd', layers: ['F.Cu'], netId: 'gnd' }],
            graphics: [],
          },
        ],
      },
    },
  });
  const short = button(`Locate issue: ${shortMessage}`);
  assert.equal(await short.getByText('Copper short', { exact: true }).count(), 1);
  assert.equal(
    await short.getByText('GND / SW · F.Cu · Zone / R5 pad 1', { exact: true }).count(),
    1,
  );
  assert.equal(await short.getByText(shortMessage, { exact: true }).count(), 0);
  const clearance = button(`Locate issue: ${clearanceMessage}`);
  assert.equal(await clearance.getByText('0.12 mm · min 0.25 mm', { exact: true }).count(), 1);
  const clearances = drc.getByRole('list', { name: 'Copper clearance', exact: true });
  assert.equal(await drc.getByText(countText).count(), 0);
  assert.equal(await drc.getByText('Copper clearance', { exact: true }).count(), 1);
  assert.equal(await clearances.getByRole('button').count(), 2);
  assert.equal(await clearances.getByText('0.08 mm · min 0.25 mm', { exact: true }).count(), 1);
  await assertGroupMarkers(drc, 'Copper clearance', 'lucide-circle-alert');
  for (let step = 0; step < 10; step++) await resize.press('ArrowUp');
  const beforeFullScreen = await drc.boundingBox();
  await enterFullScreen(drc);
  await button('Exit full screen').click();
  assert.deepEqual(await drc.boundingBox(), beforeFullScreen);
  await page.mouse.move(0, 0);
  await button('Close Rule').focus();
  await drc.screenshot({ path: 'test-results/rule-check-panel-drc.png', animations: 'disabled' });
  assert.equal(await drc.getByRole('spinbutton').count(), 0);
  await enterFullScreen(drc);
  await button('Close Rule').click();
  await drc.waitFor({ state: 'detached' });
  assert.equal(
    await button('Open checks').evaluate((element) => document.activeElement === element),
    true,
  );
  assert.equal(await page.evaluate(() => window.closedPanels), 2);
  assert.deepEqual(errors, []);
  console.log(
    'Rule panel: category icons, finding bullets, fullscreen and restore for ERC, DRC and ARC, independent locating, pointer/keyboard/IME guards and popup placement passed.',
  );
} finally {
  await browser.close();
}
