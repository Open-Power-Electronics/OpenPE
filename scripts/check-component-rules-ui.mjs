import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForAsync } from './async-browser-test-helpers.mjs';

const source = await readFile('lib/emc-flyback-example.json', 'utf8');
const bundle = await build({
  stdin: {
    contents: `
      import React, {useState,useSyncExternalStore} from 'react';
      import {createRoot} from 'react-dom/client';
      import PartProperties from './components/PartProperties';
      import ComponentProperties from './components/ComponentProperties';
      import LayoutProperties from './components/LayoutProperties';
      import {createCapabilityHost} from './api/capabilities';
      import {ProjectCore} from './core/project-core';
      import {registerProjectCapabilities} from './core/register-project';
      import {parseProject,projectFromNativeFiles} from './lib/project';
      import {componentRuleParts} from './lib/component-rules';
      const project = window.nativeRuleFixture
        ? projectFromNativeFiles(window.nativeRuleFixture)
        : parseProject(${JSON.stringify(source)});
      const {pcb,schematic} = project;
      const physical = componentRuleParts(schematic);
      const {id:footprintId,symbolId:partId} = pcb.footprints.find((item) =>
        item.symbolId && physical.get(item.symbolId)?.id === item.symbolId);
      const board = window.nativeRuleFixture
        ? {...pcb,footprints:pcb.footprints.filter(({id})=>id!==footprintId)}
        : pcb;
      const core = new ProjectCore({...project,pcb:board});
      const getRevision = () => core.getSnapshot().revision;
      const host = createCapabilityHost({revision: () => String(getRevision())});
      registerProjectCapabilities(host, core);
      const input = {fileId: schematic.id, partId};
      const padOwner = board.footprints.find(({pads}) => pads.length >= 2);
      const padOwnerId = padOwner.id;
      const [padId, targetPadId] = padOwner.pads.map(({id}) => id);
      window.currentRules = () => host.query('part.rules.get', input);
      window.currentPadRules = () => host.query('pad.rules.get', {padId}, {actor:'agent'});
      window.fixturePadIds = {padId, targetPadId, padOwnerId};
      window.setComponentClearance = (clearanceMm) => host.execute('layout.drc.settings', {
        boardId: pcb.id, thresholds: {}, componentRuleBounds: {clearanceMm},
      }, {actor:'agent'});
      window.ruleSaveRequests = [];
      const requestRuleSave = (saveAs) => window.ruleSaveRequests.push(saveAs);
      let pendingPick;
      const startRuleTargetPick = (request) => {
        pendingPick = request;
        return () => {
          if (pendingPick === request) pendingPick = undefined;
        };
      };
      window.rulePickTargets = () => pendingPick?.targetIds ?? [];
      window.cancelRuleTargetPick = () => {
        const pick = pendingPick;
        pendingPick = undefined;
        pick?.onCancel();
      };
      function pickFixtureTarget() {
        const pick = pendingPick;
        if (!pick?.targetIds.includes(window.fixtureViewTargetId)) return;
        pendingPick = undefined;
        pick.onPick(window.fixtureViewTargetId);
      }
      window.agentRules = (rules) => host.execute('part.rules', {...input,rules}, {actor:'agent'});
      window.undoDepth = () => core.getSnapshot().undoDepth;
      window.undoRule = () => core.undo();
      window.nativeRuleSource = () => core.getNativeFiles().files.find(({name}) => name.endsWith('.kicad_pro')).source;
      window.sourcePending = (pending) => core.updateSource(pending ? '{' : null);
      window.closeBlocked = (blocked) => core.setEditingBlocked(blocked ? 'The project is closing.' : null);
      function Fixture() {
        const snapshot = useSyncExternalStore(core.subscribe, core.getSnapshot);
        const [mode,setMode] = useState('Schematic');
        const {pcb,schematic} = snapshot.project;
        const props = {active: snapshot.sourceDraft === null && !snapshot.editingBlocked,
          capabilityHost: host, getRevision,
          onPickRuleTarget: startRuleTargetPick, onRequestSave: requestRuleSave};
        const padOwner = pcb.footprints.find(({id}) => id === padOwnerId);
        return <><nav>{['Schematic','Layout','Assembly','Pad'].map((view) =>
          <button key={view} onClick={() => setMode(view)}>{view}</button>)}</nav>
          <button data-rule-target-pick="true" onClick={pickFixtureTarget}>Fixture view target</button>
          <div key={mode} data-rule-fixture style={{width:280,padding:12}}>
          {mode === 'Schematic' ? <PartProperties {...props} circuit={schematic}
            part={schematic.parts.find((part) => part.id === partId)} onSave={() => false}/>
            : mode === 'Pad' ? <LayoutProperties {...props} board={pcb} schematic={schematic}
                pad={padOwner.pads.find(({id}) => id === padId)} padOwner={padOwner}
                rectangle={null} selectionCount={0} lockTargets={[{kind:'pad',id:padId}]}
                onLock={() => {}} onCommit={() => false} onFootprint={() => false}
                onTrack={() => false} onZone={() => false} onRectangle={() => false}
                onError={() => {}} onInspectFootprint={() => {}} snap={(n) => n} resetKey />
            : <ComponentProperties {...props} schematic={schematic} active={props.active}
                footprint={pcb.footprints.find((item) => item.id === footprintId)} snap={(n) => n}
                onFootprint={() => false} onSavePartProperties={() => false} resetKey />}
          </div></>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);
    `,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  platform: 'browser',
  write: false,
});
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 820 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }),
  );
  const loadFixture = async (native) => {
    await page.goto('http://localhost');
    for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    if (native)
      await page.evaluate((files) => {
        window.nativeRuleFixture = files;
      }, native);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
  };
  await loadFixture();
  const rule = page.getByRole('tab', { name: /^(Setup|Rule)$/ });
  const general = page.getByRole('tab', { name: 'General', exact: true });
  const panel = page.getByRole('tabpanel', { name: /^(Setup|Rule)$/ });
  const button = (name) => panel.getByRole('button', { name, exact: true });
  await general.press('ArrowRight');
  assert.equal(await rule.getAttribute('aria-selected'), 'true');
  assert.equal(await rule.getAttribute('aria-label'), 'Setup');
  await button('Add tag').waitFor();
  await button('Add target').waitFor();
  assert.equal(await panel.getByText('Project clearance', { exact: true }).count(), 0);
  assert.equal(await button('Edit project clearance').count(), 0);
  await page.evaluate(() => window.setComponentClearance(2.5));
  const { bounds, targets: componentTargets } = await page.evaluate(() => window.currentRules());
  assert.equal(bounds.clearanceMm, 2.5);
  const [first, second] = componentTargets.filter(({ kind }) => kind !== 'pad');
  const undoDepth = () => page.evaluate(() => window.undoDepth());
  const nativeRuleSource = () => page.evaluate(() => window.nativeRuleSource());
  const originalDepth = await undoDepth();
  const originalSource = await nativeRuleSource();
  const addTarget = button('Add target');
  const viewTarget = page.getByRole('button', { name: 'Fixture view target', exact: true });
  const targetSelect = (index) =>
    panel.getByRole('combobox', {
      name: `Target ${index}`,
      exact: true,
    });
  const rows = panel.locator('[data-rule-row]');
  const directionName = (direction, target) =>
    direction === 'Minimum'
      ? `Keep away from ${target.reference}`
      : `Keep close to ${target.reference}`;
  const keepAway = (target) => button(directionName('Minimum', target));
  const keepClose = (target) => button(directionName('Maximum', target));
  const targetRow = (target, direction) =>
    rows.filter({
      has: page.getByRole('button', { name: directionName(direction, target), exact: true }),
    });
  const distance = (direction, target) =>
    targetRow(target, direction).getByRole('textbox', {
      name: `${direction} distance for ${target.reference}`,
      exact: true,
    });
  const distanceCell = (direction, target) =>
    targetRow(target, direction).locator(':scope > .component-rule-distance');
  const distanceMetric = (direction, target) =>
    distanceCell(direction, target).getByRole('button', { name: /^Distance type: / });
  const targetMenu = (index) => page.getByRole('listbox', { name: `Target ${index}`, exact: true });
  const waitForViewPick = (expected = true) =>
    waitForAsync(page, (active) => !!window.rulePickTargets().length === active, expected);
  const openTarget = async (index) => {
    if (!(await targetMenu(index).isVisible())) await targetSelect(index).click();
    await targetMenu(index).waitFor();
    await waitForViewPick();
  };
  const componentTargetMenu = (reference) =>
    page.getByRole('listbox', { name: reference, exact: true });
  const padOptionName = ({ number, value }) =>
    `${number ? `Pad ${number}` : 'Unnumbered pad'}${value ? ` · ${value}` : ''}`;
  const selectTarget = async (index, target) => {
    await openTarget(index);
    const reference = target.kind === 'pad' ? target.parent.reference : target.reference;
    const option = targetMenu(index).getByRole('option', { name: reference, exact: true });
    const submenu = (await option.getAttribute('aria-haspopup')) === 'listbox';
    if (target.kind === 'pad')
      assert.equal(submenu, true, 'Pads open from their parent component.');
    await option.click();
    if (submenu)
      await componentTargetMenu(reference)
        .getByRole('option', {
          name: target.kind === 'pad' ? padOptionName(target) : 'Whole',
          exact: true,
        })
        .click();
    await targetMenu(index).waitFor({ state: 'hidden' });
    await waitForViewPick(false);
  };
  const minimum = distance('Minimum', first);
  const maximum = (target) => distance('Maximum', target);
  const waitForRules = (expected) =>
    waitForAsync(
      page,
      async (expected) => {
        const sorted = (rules) =>
          rules
            .map(
              ({
                targetId,
                targetKind,
                minimumMm,
                maximumMm,
                minimumRoutedMm,
                maximumRoutedMm,
              }) => ({
                targetId,
                targetKind: targetKind === 'pad' ? targetKind : undefined,
                minimumMm,
                maximumMm,
                minimumRoutedMm,
                maximumRoutedMm,
              }),
            )
            .sort((a, b) => a.targetId.localeCompare(b.targetId));
        const { rules } = await window.currentRules();
        return JSON.stringify(sorted(rules)) === JSON.stringify(sorted(expected));
      },
      expected,
      { timeout: 10000 },
    );
  await addTarget.waitFor();
  assert.equal(await addTarget.innerText(), '');
  assert.equal(
    await panel.getByRole('heading', { name: 'Component rules', exact: true }).count(),
    0,
  );
  assert.equal(await button('Apply').count(), 0);
  assert.equal(await button('Reset').count(), 0);

  const assertScrollableMenu = async (menu) => {
    await menu.waitFor();
    const { height, clientHeight, scrollHeight } = await menu.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
    }));
    assert.ok(height <= 281, `The Target menu height is capped at 280 px (got ${height}).`);
    assert.ok(scrollHeight > clientHeight, 'The full option list remains scrollable.');
  };
  const assertTargetMenuAlignment = (trigger, menu) => {
    assert.ok(trigger && menu, 'The Target field and menu have visible bounds.');
    assert.ok(
      Math.abs(trigger.width - menu.width) <= 1,
      `The Target field and menu share a width (got ${trigger.width}px and ${menu.width}px).`,
    );
    assert.ok(
      Math.abs(trigger.x - menu.x) <= 1,
      'The main menu aligns with the left edge of the Target field.',
    );
  };
  const assertScrolledOption = async (option) => {
    const id = await option.getAttribute('id');
    await page.waitForFunction((id) => {
      const option = document.getElementById(id);
      const menu = option?.closest('[role="listbox"]');
      if (!menu?.scrollTop) return false;
      const row = option.getBoundingClientRect();
      const viewport = menu.getBoundingClientRect();
      return row.top >= viewport.top && row.bottom <= viewport.bottom;
    }, id);
    assert.equal(await targetSelect(1).getAttribute('aria-activedescendant'), id);
  };

  await addTarget.click();
  await openTarget(1);
  const pickLabel = targetSelect(1).getByText('Pick', { exact: true });
  await pickLabel.waitFor();
  assert.ok(
    await pickLabel.evaluate((label) => label.scrollWidth <= label.clientWidth),
    'The picking prompt fits the target field without truncation.',
  );
  assert.equal(await pickLabel.getAttribute('title'), 'Pick in view');
  assert.equal(await targetSelect(1).getAttribute('aria-description'), 'Pick in view');
  const largeTargetMenu = targetMenu(1);
  await assertScrollableMenu(largeTargetMenu);
  assertTargetMenuAlignment(
    await targetSelect(1).boundingBox(),
    await largeTargetMenu.boundingBox(),
  );
  await targetSelect(1).press('t');
  await targetSelect(1).press('1');
  await assertScrolledOption(largeTargetMenu.getByRole('option', { name: 'T1', exact: true }));
  await targetSelect(1).press('ArrowRight');
  const transformerMenu = componentTargetMenu('T1');
  await assertScrollableMenu(transformerMenu);
  const largeRootBounds = await largeTargetMenu.boundingBox();
  const transformerBounds = await transformerMenu.boundingBox();
  assertTargetMenuAlignment(await targetSelect(1).boundingBox(), largeRootBounds);
  assert.ok(
    transformerBounds.x >= largeRootBounds.x + largeRootBounds.width,
    'The pad submenu opens to the right when there is enough space.',
  );
  const finalPad = componentTargets.find(
    ({ kind, parent, number }) => kind === 'pad' && parent.reference === 'T1' && number === '12',
  );
  assert.ok(finalPad, 'The transformer fixture has an off-screen last pad.');
  await targetSelect(1).press('End');
  await assertScrolledOption(
    transformerMenu.getByRole('option', { name: padOptionName(finalPad), exact: true }),
  );
  await targetSelect(1).press('Enter');
  await waitForRules([{ targetId: finalPad.id, targetKind: 'pad', minimumRoutedMm: null }]);
  await waitForViewPick(false);
  assert.equal(await page.evaluate(() => window.undoRule()), true);
  await waitForRules([]);

  await addTarget.click();
  await waitForViewPick();
  assert.equal(await addTarget.isDisabled(), true);
  assert.equal(await panel.getByRole('button', { name: /^Pick target / }).count(), 0);
  assert.equal(await undoDepth(), originalDepth, 'An empty row does not add a rule.');
  assert.ok((await page.evaluate(() => window.rulePickTargets())).includes(first.id));
  await page.evaluate((id) => {
    window.fixtureViewTargetId = id;
  }, first.id);
  await viewTarget.click();
  const firstRule = { targetId: first.id, minimumRoutedMm: null };
  await waitForRules([firstRule]);
  await waitForViewPick(false);
  assert.equal(await undoDepth(), originalDepth + 1, 'Picking a target commits the new rule once.');
  const addedSource = await nativeRuleSource();
  assert.notEqual(addedSource, originalSource);
  const nativeRules = JSON.parse(JSON.parse(addedSource).text_variables.OPENPE_COMPONENT_RULES);
  assert.equal(nativeRules.rules.length, 1);
  const { componentId: _componentId, ...nativeRule } = nativeRules.rules[0];
  assert.deepEqual(nativeRule, firstRule);
  await keepAway(first).waitFor();
  await minimum.waitFor();
  assert.equal(await minimum.inputValue(), '');
  const minimumMetric = distanceMetric('Minimum', first);
  await minimumMetric.locator('.lucide-route').waitFor();
  await button(`Remove rule for ${first.reference}`).waitFor();
  const rowBefore = await targetRow(first, 'Minimum').boundingBox();
  await minimum.focus();
  assert.equal(await minimum.getAttribute('placeholder'), '—');
  assert.ok(
    await minimum.evaluate((input) => {
      const style = getComputedStyle(input);
      return (
        input.matches(':placeholder-shown') &&
        style.textAlign === 'center' &&
        style.paddingLeft === style.paddingRight
      );
    }),
    'The empty distance placeholder is centered in the numeric input.',
  );
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'routed');
  await minimum.press('Shift+Tab');
  assert.equal(await minimumMetric.evaluate((element) => document.activeElement === element), true);
  await minimumMetric.press('Enter');
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'euclidean');
  assert.equal(await minimumMetric.getAttribute('aria-label'), 'Distance type: Euclidean');
  await minimumMetric.locator('.lucide-euclidean-distance').waitFor();
  assert.equal(await page.getByRole('listbox').count(), 0, 'Choosing a metric opens no menu.');
  assert.equal(await page.getByRole('dialog').count(), 0, 'Distance edits stay in the rule row.');
  const rowAfter = await targetRow(first, 'Minimum').boundingBox();
  assert.equal(rowAfter.height, rowBefore.height, 'The expanded rule controls stay on one line.');
  await minimumMetric.press('Tab');
  assert.equal(await minimum.evaluate((element) => document.activeElement === element), true);
  assert.equal(
    await undoDepth(),
    originalDepth + 1,
    'Moving from the metric to its field retains a single uncommitted draft.',
  );
  await minimum.press('Escape');
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'routed');
  assert.equal(await minimum.evaluate((element) => document.activeElement === element), true);
  assert.deepEqual(await page.evaluate(() => window.rulePickTargets()), []);

  await openTarget(1);
  await page.evaluate((id) => {
    window.fixtureViewTargetId = id;
  }, second.id);
  await viewTarget.click();
  await waitForRules([{ targetId: second.id, minimumRoutedMm: null }]);
  await targetMenu(1).waitFor({ state: 'hidden' });
  await waitForViewPick(false);
  assert.equal(
    await undoDepth(),
    originalDepth + 2,
    'Picking through Target replaces the rule once.',
  );
  assert.equal(await page.evaluate(() => window.undoRule()), true);
  await waitForRules([firstRule]);

  await minimum.fill('3.125');
  await openTarget(1);
  await page.evaluate(() => window.cancelRuleTargetPick());
  await waitForViewPick(false);
  assert.equal(await minimum.inputValue(), '3.125');
  await minimum.press('Escape');
  assert.equal(await minimum.inputValue(), '');
  assert.equal(await undoDepth(), originalDepth + 1, 'Target picking retains the distance draft.');

  await addTarget.click();
  await waitForViewPick();
  assert.ok(!(await page.evaluate(() => window.rulePickTargets())).includes(first.id));
  await selectTarget(2, second);
  await waitForRules([firstRule, { targetId: second.id, minimumRoutedMm: null }]);
  assert.equal(await undoDepth(), originalDepth + 2, 'Selecting from the menu commits once.');
  await distance('Minimum', second).fill('9.75');
  await keepAway(second).click();
  const secondRule = { targetId: second.id, maximumRoutedMm: 9.75 };
  await waitForRules([firstRule, secondRule]);
  assert.equal(
    await undoDepth(),
    originalDepth + 3,
    'Changing direction commits the pending distance once.',
  );
  assert.equal(await keepAway(second).count(), 0);
  const rulesRegion = panel.getByRole('region', { name: 'Component rules' });
  assert.equal(await rulesRegion.getByRole('checkbox').count(), 0);
  assert.equal(await panel.getByRole('checkbox', { name: 'Assign tag Default' }).count(), 0);
  assert.equal(
    await panel.getByRole('checkbox', { name: /^Assign tag /, checked: true }).count(),
    0,
  );
  assert.equal(await panel.getByText(/leave a distance blank/i).count(), 0);
  await openTarget(1);
  await targetSelect(1).press('Escape');
  await targetMenu(1).waitFor({ state: 'hidden' });
  await waitForViewPick(false);
  assert.equal(
    await targetSelect(1).evaluate((element) => document.activeElement === element),
    true,
  );
  assert.equal(await maximum(second).getAttribute('placeholder'), '—');
  await maximum(second).fill('7.5');
  await maximum(second).press('Escape');
  assert.equal(await maximum(second).inputValue(), '9.75');

  const directionIcon = (control) => control.locator('svg.component-rule-direction-icon');
  assert.notEqual(
    await directionIcon(keepAway(first)).innerHTML(),
    await directionIcon(keepClose(second)).innerHTML(),
    'The two directions have distinct arrow paths.',
  );
  const fixture = page.locator('[data-rule-fixture]');
  const ruleRowsFit = () =>
    rows.evaluateAll(
      (items) =>
        items.length > 0 &&
        items.every((row) => {
          const controls = [...row.children];
          const [direction, target, distance, remove] = controls;
          const metric = distance?.querySelector('button[data-rule-metric]');
          const quantity = distance?.querySelector('.quantity-input');
          if (
            controls.length !== 4 ||
            !direction.hasAttribute('data-rule-direction') ||
            !target.matches('[role="combobox"][aria-label^="Target "]') ||
            !distance.matches('.component-rule-distance') ||
            !metric ||
            !quantity?.querySelector('input[data-rule-distance]') ||
            !remove.matches('button[aria-label^="Remove rule for "]')
          )
            return false;
          const pressed = direction.getAttribute('aria-pressed');
          const close = pressed === 'true';
          const title = close ? 'Keep close' : 'Keep away';
          const icon = direction.querySelector('svg.component-rule-direction-icon');
          const iconBounds = icon?.getBoundingClientRect();
          if (
            !parseFloat(getComputedStyle(direction).borderTopWidth) ||
            !['true', 'false'].includes(pressed) ||
            direction.textContent.trim() !== '' ||
            direction.title !== title ||
            !direction
              .getAttribute('aria-label')
              ?.startsWith(`${title} ${close ? 'to' : 'from'} `) ||
            direction.querySelectorAll('svg').length !== 1 ||
            icon?.getAttribute('aria-hidden') !== 'true' ||
            icon.getAttribute('viewBox') !== '0 0 24 24' ||
            iconBounds.width !== 16 ||
            iconBounds.height !== 16 ||
            ![metric, remove].every(
              (control) =>
                getComputedStyle(control.querySelector('svg')).strokeWidth ===
                getComputedStyle(icon).strokeWidth,
            )
          )
            return false;
          const rects = controls.map((control) => control.getBoundingClientRect());
          const bounds = row.getBoundingClientRect();
          const gap = parseFloat(getComputedStyle(row).columnGap);
          const [metricBounds, quantityBounds] = [metric, quantity].map((control) =>
            control.getBoundingClientRect(),
          );
          return (
            Math.abs(rects[0].left - bounds.left) <= 1 &&
            Math.abs(rects.at(-1).right - bounds.right) <= 1 &&
            Math.abs(rects[0].width - rects[3].width) <= 1 &&
            Math.abs(rects[1].width - rects[2].width) <= 1 &&
            metricBounds.width > 0 &&
            metricBounds.right <= quantityBounds.left + 1 &&
            quantityBounds.right <= rects[2].right + 1 &&
            rects.every(
              (rect, index) =>
                Math.abs(rect.top - rects[0].top) <= 1 &&
                Math.abs(rect.height - rects[0].height) <= 1 &&
                (index === 0 || Math.abs(rect.left - rects[index - 1].right - gap) <= 1),
            )
          );
        }),
    );
  for (const width of [224, 256, 280, 300, 480]) {
    await fixture.evaluate((element, width) => {
      element.style.width = `${width}px`;
    }, width);
    const fit = await panel.evaluate((element) => {
      const right = element.getBoundingClientRect().right;
      const overflow = [...element.querySelectorAll('*')]
        .filter((node) => node.getBoundingClientRect().right > right + 1)
        .slice(0, 8)
        .map(
          (node) =>
            `${node.getAttribute('aria-label') || node.getAttribute('class') || node.tagName} (${node.getBoundingClientRect().right - right}px)`,
        );
      return { width: element.clientWidth, scroll: element.scrollWidth, overflow };
    });
    assert.ok(
      fit.scroll <= fit.width,
      `Rules fit the ${width} px fixture with two targets: ${JSON.stringify(fit)}.`,
    );
    assert.ok(
      await ruleRowsFit(),
      `The direction/remove and Target/distance pairs share widths, and the row shares height and gaps at ${width} px.`,
    );
  }
  const expandedRow = targetRow(first, 'Minimum');
  const expandedBounds = await expandedRow.boundingBox();
  assert.ok(expandedBounds && Math.abs(expandedBounds.width - 280) <= 1);
  await openTarget(1);
  assertTargetMenuAlignment(await targetSelect(1).boundingBox(), await targetMenu(1).boundingBox());
  await targetSelect(1).press('Escape');
  await targetMenu(1).waitFor({ state: 'hidden' });
  await waitForViewPick(false);
  await fixture.evaluate((element) => {
    element.style.width = '300px';
  });
  const populatedRow = targetRow(second, 'Maximum');
  const populatedTargetBounds = await populatedRow
    .locator(':scope > [role="combobox"]')
    .boundingBox();
  const populatedDistanceBounds = await distanceCell('Maximum', second).boundingBox();
  assert.ok(
    populatedTargetBounds &&
      populatedDistanceBounds &&
      Math.abs(populatedTargetBounds.width - populatedDistanceBounds.width) <= 1,
    'Entering a distance preserves the pair of equal-width Target and distance controls.',
  );

  await minimumMetric.click();
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'euclidean');
  assert.equal(await minimum.getAttribute('placeholder'), '—');
  await minimum.fill('1');
  await minimum.press('Enter');
  await page.getByRole('alert').waitFor();
  await minimum.press('Control+s');
  assert.deepEqual(await page.evaluate(() => window.ruleSaveRequests), []);
  await general.click();
  await rule.click();
  await minimum.waitFor();
  assert.equal(Number(await minimum.inputValue()), 1, 'The rejected draft survives hiding Rule.');
  assert.equal(await undoDepth(), originalDepth + 3);
  await minimum.press('Escape');
  assert.equal(await minimum.inputValue(), '');
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'routed');
  await minimumMetric.click();

  await minimum.fill('3.125');
  await minimum.dispatchEvent('compositionstart');
  await minimum.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  await minimum.dispatchEvent('keydown', {
    key: 's',
    ctrlKey: true,
    keyCode: 229,
    isComposing: true,
  });
  await keepAway(first).dispatchEvent('click');
  await minimumMetric.dispatchEvent('click');
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'euclidean');
  assert.deepEqual(await page.evaluate(() => window.ruleSaveRequests), []);
  assert.equal(await undoDepth(), originalDepth + 3);
  await minimum.dispatchEvent('compositionend');
  await minimum.press('Enter');
  const firstEditedRule = { targetId: first.id, minimumMm: 3.125 };
  await waitForRules([firstEditedRule, secondRule]);
  await minimumMetric.locator('svg.lucide-euclidean-distance').waitFor();
  assert.equal(
    await minimum.evaluate((element) => document.activeElement === element),
    true,
    'Enter commits the edit and keeps focus on the inline field.',
  );
  assert.equal(await undoDepth(), originalDepth + 4);
  await maximum(second).fill('12.75');
  await minimumMetric.click();
  const secondEditedRule = { ...secondRule, maximumRoutedMm: 12.75 };
  await waitForRules([firstEditedRule, secondEditedRule]);
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'routed');
  assert.equal(
    await minimumMetric.evaluate((element) => document.activeElement === element),
    true,
    'A valid blur commits the edit while the next row accepts a metric change.',
  );
  await minimumMetric.press('Escape');
  assert.equal(await minimumMetric.getAttribute('data-rule-metric'), 'euclidean');
  assert.equal(await minimum.inputValue(), '3.13');
  assert.equal(await maximum(second).inputValue(), '12.75');
  await distanceMetric('Maximum', second).locator('.lucide-route').waitFor();
  await minimum.press('Control+Shift+S');
  await waitForAsync(page, () => window.ruleSaveRequests.length === 1);
  assert.deepEqual(await page.evaluate(() => window.ruleSaveRequests), [true]);
  assert.equal(await undoDepth(), originalDepth + 5, 'Blur commits a valid distance once.');

  for (const guard of ['sourcePending', 'closeBlocked']) {
    await openTarget(1);
    await page.evaluate((key) => window[key](true), guard);
    await targetMenu(1).waitFor({ state: 'hidden' });
    assert.equal(await targetSelect(1).isDisabled(), true);
    assert.equal(await minimum.isDisabled(), true);
    assert.equal(await minimumMetric.isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.rulePickTargets()), []);
    await page.evaluate((key) => window[key](false), guard);
    await waitForAsync(page, () => {
      const target = document.querySelector('[role="combobox"][aria-label="Target 1"]');
      return target && !target.disabled;
    });
  }
  assert.equal(await undoDepth(), originalDepth + 5);

  await minimum.focus();
  await minimum.fill('3.5');
  assert.equal(await minimum.inputValue(), '3.5');
  const agentEditedRule = { targetId: first.id, minimumMm: 5.5 };
  await page.evaluate((rules) => window.agentRules(rules), [agentEditedRule, secondEditedRule]);
  await waitForRules([agentEditedRule, secondEditedRule]);
  await minimum.press('Enter');
  await page
    .getByRole('alert')
    .filter({ hasText: /changed/i })
    .waitFor();
  assert.equal(await minimum.inputValue(), '3.5');
  assert.equal(
    await undoDepth(),
    originalDepth + 6,
    'A stale draft cannot overwrite the Agent edit.',
  );
  await minimum.press('Escape');
  assert.equal(Number(await minimum.inputValue()), 5.5);

  const bidirectionalRule = { ...agentEditedRule, maximumMm: 10 };
  await page.evaluate((rules) => window.agentRules(rules), [bidirectionalRule, secondEditedRule]);
  await keepClose(first).waitFor();
  assert.equal(await rows.count(), 3, 'An Agent rule with both directions occupies two rows.');
  assert.equal(await keepAway(first).isDisabled(), true);
  assert.equal(await keepClose(first).isDisabled(), true);
  const beforeRemove = await nativeRuleSource();
  await button(`Remove rule for ${first.reference} (Keep close)`).click();
  await waitForRules([agentEditedRule, secondEditedRule]);
  assert.equal(await undoDepth(), originalDepth + 8, 'Removing one direction commits once.');
  assert.equal(await page.evaluate(() => window.undoRule()), true);
  await waitForRules([bidirectionalRule, secondEditedRule]);
  assert.equal(await nativeRuleSource(), beforeRemove, 'Undo restores the exact native rules.');

  for (const mode of ['Layout', 'Assembly']) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    await rule.click();
    assert.equal(await maximum(first).inputValue(), '10.00');
  }

  const componentPad = componentTargets.find(({ kind }) => kind === 'pad');
  assert.ok(componentPad, 'A linked component exposes pad targets.');
  const componentPadRule = { targetId: componentPad.id, targetKind: 'pad', minimumRoutedMm: null };
  const componentBaseline = await undoDepth();
  await page.getByRole('button', { name: 'Schematic', exact: true }).click();
  await rule.click();
  await addTarget.click();
  await selectTarget(4, componentPad);
  await waitForRules([bidirectionalRule, secondEditedRule, componentPadRule]);
  await keepAway(componentPad).waitFor();
  assert.equal(await distance('Minimum', componentPad).inputValue(), '');
  assert.equal(await undoDepth(), componentBaseline + 1, 'Selecting a pad commits once.');
  assert.equal(await page.evaluate(() => window.undoRule()), true);
  await waitForRules([bidirectionalRule, secondEditedRule]);

  await page.getByRole('button', { name: 'Pad', exact: true }).click();
  await general.press('ArrowRight');
  assert.equal(await rule.getAttribute('aria-selected'), 'true');
  assert.equal(await rule.getAttribute('aria-label'), 'Rule');
  assert.equal(await button('Add tag').count(), 0);
  await panel.getByRole('region', { name: 'Pad rules', exact: true }).waitFor();
  assert.equal(await panel.getByText('Project clearance', { exact: true }).count(), 0);
  assert.equal(await button('Apply').count(), 0);
  const { padId, targetPadId, padOwnerId } = await page.evaluate(() => window.fixturePadIds);
  const padTargets = (await page.evaluate(() => window.currentPadRules())).targets;
  const targetPad = padTargets.find(({ id, kind }) => id === targetPadId && kind === 'pad');
  const targetFootprint = padTargets.find(
    ({ id, kind }) => id !== padOwnerId && kind === 'footprint',
  );
  assert.match(targetPad.reference, / pad /);
  assert.ok(targetFootprint.reference);
  const waitForPadRules = (expected) =>
    waitForAsync(
      page,
      async (expected) => {
        const normalized = (rules) =>
          rules
            .map(
              ({
                targetId,
                targetKind,
                minimumMm,
                maximumMm,
                minimumRoutedMm,
                maximumRoutedMm,
              }) => ({
                targetId,
                targetKind,
                minimumMm,
                maximumMm,
                minimumRoutedMm,
                maximumRoutedMm,
              }),
            )
            .sort((a, b) => a.targetId.localeCompare(b.targetId));
        const { rules } = await window.currentPadRules();
        return JSON.stringify(normalized(rules)) === JSON.stringify(normalized(expected));
      },
      expected,
      { timeout: 10000 },
    );
  const padBaseline = await undoDepth();
  await addTarget.click();
  await openTarget(1);
  const eligiblePadTargets = await page.evaluate(() => window.rulePickTargets());
  assert.ok(eligiblePadTargets.includes(targetPadId));
  assert.ok(!eligiblePadTargets.includes(padId));
  await page.evaluate((id) => {
    window.fixtureViewTargetId = id;
  }, targetPadId);
  await viewTarget.click();
  const apart = { targetId: targetPad.id, targetKind: 'pad', minimumRoutedMm: null };
  await waitForPadRules([apart]);
  assert.equal(await undoDepth(), padBaseline + 1);
  assert.equal(await distance('Minimum', targetPad).inputValue(), '');
  assert.equal(await distance('Minimum', targetPad).getAttribute('placeholder'), '—');
  await keepAway(targetPad).click();
  const near = { targetId: targetPad.id, targetKind: 'pad', maximumRoutedMm: null };
  await waitForPadRules([near]);
  assert.equal(await undoDepth(), padBaseline + 2);
  assert.equal(await maximum(targetPad).inputValue(), '');

  await addTarget.click();
  await selectTarget(2, targetFootprint);
  const apartFromFootprint = {
    targetId: targetFootprint.id,
    targetKind: 'footprint',
    minimumRoutedMm: null,
  };
  await waitForPadRules([near, apartFromFootprint]);
  const padMinimum = distance('Minimum', targetFootprint);
  await padMinimum.fill('0.001');
  await padMinimum.press('Enter');
  await waitForPadRules([near, { ...apartFromFootprint, minimumRoutedMm: 0.001 }]);
  assert.equal(await padMinimum.inputValue(), '0.001', 'Pad distances retain full precision.');
  assert.equal(
    await distanceCell('Minimum', targetFootprint).getByRole('combobox').innerText(),
    'mm',
  );
  assert.equal(
    await undoDepth(),
    padBaseline + 4,
    'Pad direction, target and distance edits each commit once.',
  );
  assert.equal(await rows.count(), 2);
  assert.equal(await page.evaluate(() => window.undoRule()), true);
  await waitForPadRules([near, apartFromFootprint]);
  await waitForAsync(
    page,
    (label) => {
      const inputs = document.querySelectorAll('input[data-rule-distance]');
      return [...inputs].some(
        (input) => input.getAttribute('aria-label') === label && input.value === '',
      );
    },
    `Minimum distance for ${targetFootprint.reference}`,
  );

  // Keep U1 assigned on the actual LM2596 schematic and unplaced on its board.
  const nativeStem = 'lm2596-to220-5-buck';
  const nativeNames = ['pro', 'sch', 'pcb'].map((ext) => `${nativeStem}.kicad_${ext}`);
  await loadFixture({
    entry: nativeNames[0],
    files: await Promise.all(
      nativeNames.map(async (name) => ({
        name,
        source: await readFile(`examples/${nativeStem}/${name}`, 'utf8'),
      })),
    ),
  });
  await fixture.evaluate((element) => {
    element.style.width = '176px';
    element.style.marginInlineStart = 'auto';
  });
  await general.press('ArrowRight');
  const nativeTargets = (await page.evaluate(() => window.currentRules())).targets;
  const nativeJ1 = nativeTargets.find(({ reference }) => reference === 'J1');
  const nativePad = nativeTargets.find(({ reference }) => reference === 'J1 pad 1');
  assert.ok(nativeJ1?.value, 'The native component includes electrical Value in discovery.');
  assert.equal(nativePad?.kind, 'pad', 'An unplaced owner can target a pad on the current board.');
  assert.deepEqual(nativePad.parent, { id: nativeJ1.id, reference: nativeJ1.reference });
  await addTarget.click();
  const nativeTargetTrigger = targetSelect(1);
  await nativeTargetTrigger.press('ArrowDown');
  const nativeRoot = targetMenu(1);
  assert.equal(await nativeRoot.getByRole('option', { name: /^(Components|Pads)$/ }).count(), 0);
  const nativeBranch = nativeRoot.getByRole('option', { name: 'J1', exact: true });
  assert.equal(await nativeBranch.getAttribute('aria-haspopup'), 'listbox');
  await nativeTargetTrigger.press('j');
  await nativeTargetTrigger.press('1');
  assert.equal(
    await nativeTargetTrigger.getAttribute('aria-activedescendant'),
    await nativeBranch.getAttribute('id'),
  );
  const initialRootBounds = await nativeRoot.boundingBox();
  const triggerBounds = await nativeTargetTrigger.boundingBox();
  await nativeTargetTrigger.press('ArrowRight');
  const nativeSubmenu = componentTargetMenu('J1');
  await nativeSubmenu.waitFor();
  const rootBounds = await nativeRoot.boundingBox();
  const submenuBounds = await nativeSubmenu.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(initialRootBounds && triggerBounds && rootBounds && submenuBounds && viewport);
  assertTargetMenuAlignment(triggerBounds, initialRootBounds);
  assertTargetMenuAlignment(triggerBounds, rootBounds);
  assert.ok(
    triggerBounds.x + rootBounds.width + submenuBounds.width > viewport.width - 8,
    'The right edge does not leave room for the submenu.',
  );
  assert.ok(
    Math.abs(initialRootBounds.x - rootBounds.x) < 1,
    'Opening a branch retains the root menu position.',
  );
  assert.ok(
    submenuBounds.x + submenuBounds.width <= rootBounds.x + 0.5,
    'The pad submenu uses the left side when the right side is too narrow.',
  );
  for (const bounds of [rootBounds, submenuBounds]) {
    assert.ok(bounds.width <= 128, 'Short target labels keep their menus compact.');
    assert.ok(
      bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= viewport.width &&
        bounds.y + bounds.height <= viewport.height,
      'Both target menus fit inside the viewport.',
    );
  }
  const nativeOptions = await nativeSubmenu.getByRole('option').allTextContents();
  const expectedPadOptions = nativeTargets
    .filter(({ kind, parent }) => kind === 'pad' && parent.id === nativeJ1.id)
    .map(padOptionName);
  assert.equal(nativeOptions[0], 'Whole');
  assert.deepEqual(nativeOptions.slice(1).sort(), expectedPadOptions.sort());
  await nativeTargetTrigger.press('ArrowLeft');
  await nativeSubmenu.waitFor({ state: 'hidden' });
  await nativeRoot.waitFor();
  await nativeTargetTrigger.press('ArrowRight');
  await nativeSubmenu.waitFor();
  await nativeTargetTrigger.press('Escape');
  await nativeSubmenu.waitFor({ state: 'hidden' });
  await nativeRoot.waitFor();
  assert.ok(await nativeTargetTrigger.evaluate((element) => document.activeElement === element));
  await nativeTargetTrigger.press('ArrowRight');
  await nativeSubmenu.waitFor();
  await nativeTargetTrigger.press('Enter');
  await waitForRules([{ targetId: nativeJ1.id, minimumRoutedMm: null }]);
  await selectTarget(1, nativePad);
  await waitForRules([{ targetId: nativePad.id, targetKind: 'pad', minimumRoutedMm: null }]);
  await selectTarget(1, nativeJ1);
  await waitForRules([{ targetId: nativeJ1.id, minimumRoutedMm: null }]);
  await selectTarget(1, nativePad);
  await waitForRules([{ targetId: nativePad.id, targetKind: 'pad', minimumRoutedMm: null }]);
  const selectedPadLabel = targetSelect(1).getByText('J1.1', { exact: true });
  await selectedPadLabel.waitFor();
  assert.ok(
    await ruleRowsFit(),
    'The pad rule row preserves the two equal-width pairs, equal heights and consistent gaps at 176 px.',
  );
  assert.ok(
    await selectedPadLabel.evaluate((label) => label.scrollWidth <= label.clientWidth),
    'The compact pad reference remains readable in the narrow inspector.',
  );
  const nativeMinimum = distance('Minimum', nativePad);
  const nativeMetric = distanceMetric('Minimum', nativePad);
  const nativeDistanceBounds = await distanceCell('Minimum', nativePad).boundingBox();
  assert.ok(
    nativeDistanceBounds &&
      nativeDistanceBounds.x >= 0 &&
      nativeDistanceBounds.x + nativeDistanceBounds.width <= viewport.width,
    'The inline distance field fits in the narrow right-edge inspector.',
  );
  await nativeMetric.click();
  await nativeMetric.locator('svg.lucide-euclidean-distance').waitFor();
  assert.equal(await nativeMetric.getAttribute('data-rule-metric'), 'euclidean');
  assert.ok(
    await nativeMinimum.evaluate((input) => {
      const { paddingLeft, paddingRight } = getComputedStyle(input);
      return input.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) >= 12;
    }),
    'The matched distance field leaves room to see the numeric value.',
  );
  await nativeMinimum.fill('12');
  assert.equal(await nativeMinimum.inputValue(), '12');
  await nativeMinimum.press('Escape');
  assert.equal(await nativeMinimum.inputValue(), '');
  assert.equal(await nativeMetric.getAttribute('data-rule-metric'), 'routed');
  assert.equal(await page.getByRole('dialog').count(), 0);

  assert.deepEqual(errors, []);
  console.log(
    'PASS: inline component and pad rules, immediate target and direction edits, Agent placement preferences, optional distances, IME and lifecycle guards, stale Agent edit protection, and native undo.',
  );
} finally {
  await browser.close();
}
