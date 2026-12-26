import { exampleWorkspaceSource } from './format-test-project.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Real inspector controls in an isolated browser; no Electron, service or solver.
const source = exampleWorkspaceSource('emc-flyback-demo');
const bundle = await build({
  entryPoints: ['scripts/fixtures/properties-ui.jsx'],
  bundle: true,
  write: false,
  outfile: 'test-results/compact-properties.js',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1510, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addStyleTag({
    content: `body{overflow:auto}nav{display:flex;flex-wrap:wrap;gap:8px;padding:12px}nav button{padding:6px}main{display:flex;gap:20px;padding:12px}.column{width:var(--inspector-width);height:740px;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line)}.column>header{padding:10px 12px;background:var(--panel);font-weight:600}.column>.inspector,.column>.layout-inspector{position:static;width:100%;min-height:0;flex:1;border:0;box-shadow:none;max-height:none;max-width:none}.inspector-body{padding:var(--properties-inset)}.layout-inspector{display:flex;flex-direction:column}`,
  });
  await page.evaluate((project) => {
    window.propertiesProject = project;
  }, source);
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const fields = page.locator('.part-properties .property-fields').first();
  try {
    await fields.waitFor();
  } catch (error) {
    assert.deepEqual(errors, [], 'The inspector fixture mounts without renderer errors.');
    throw error;
  }
  assert.equal(
    await page
      .locator('.part-properties summary')
      .filter({ hasText: /^Fields$/ })
      .count(),
    0,
  );
  await fields.getByRole('button', { name: 'Add field', exact: true }).click();
  const name = fields.getByPlaceholder('Name', { exact: true }).last();
  assert.equal(await name.evaluate((element) => element === document.activeElement), true);
  const fieldCount = await fields.locator('.property-field').count();
  await name.fill('未完成');
  await name.dispatchEvent('compositionstart');
  await fields.getByRole('button', { name: 'Add field', exact: true }).click();
  assert.equal(await fields.locator('.property-field').count(), fieldCount);
  assert.equal(await name.evaluate((element) => element === document.activeElement), true);
  await name.dispatchEvent('keydown', { key: 'Escape' });
  assert.equal(await name.inputValue(), '未完成');
  await name.dispatchEvent('compositionend');
  await name.fill('Retained field');
  await name.press('Tab');
  const fieldValue = fields.getByPlaceholder('Value', { exact: true }).last();
  await fieldValue.fill('draft');
  await page.getByRole('button', { name: 'Toggle assembly', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle assembly', exact: true }).click();
  assert.equal(await name.inputValue(), 'Retained field');
  assert.equal(await fieldValue.inputValue(), 'draft');

  const componentX = page.getByLabel('Component X position', { exact: true });
  const savesBeforeGeometry = await page.evaluate(() => window.inspectorSaves);
  await componentX.fill('235.6');
  await componentX.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  await componentX.press('Tab');
  assert.equal(
    await page.evaluate(() => window.inspectorSaves),
    savesBeforeGeometry,
    'Geometry edits keep their own commit handling without applying unrelated property drafts.',
  );

  const model = page.getByRole('complementary', { name: 'Solid properties settings', exact: true });
  const sectionTab = (name) => model.getByRole('tab', { name, exact: true });
  assert.equal(await model.getByRole('button', { name: 'Apply', exact: true }).count(), 0);
  await model.getByRole('tab', { name: 'General', selected: true }).waitFor();
  assert.equal(await model.locator('details').count(), 0);
  assert.equal(await model.getByRole('button', { name: 'Add hole', exact: true }).count(), 0);
  const x = model.getByLabel('Solid X position (mm)', { exact: true });
  await mkdir('test-results/compact-properties', { recursive: true });
  await page.screenshot({ path: 'test-results/compact-properties/light-model-placement.png' });
  const originalX = await x.inputValue();
  await x.fill('12.345');
  await x.press('Escape');
  assert.equal(await x.inputValue(), originalX);
  await x.fill('12.345');
  await x.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  await x.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
  await x.dispatchEvent('keydown', { key: 's', ctrlKey: true, keyCode: 229 });
  assert.equal(await x.inputValue(), '12.345');
  await x.press('Tab');
  assert.equal(await model.getByLabel('Solid X position (mm) unit').evaluate(
    (element) => element === document.activeElement,
  ), true);
  assert.equal(await page.evaluate(() => window.solidApplies), 0);
  await page.keyboard.press('Tab');
  const y = model.getByLabel('Solid Y position (mm)', { exact: true });
  assert.equal(await y.evaluate((element) => element === document.activeElement), true);
  assert.equal(await page.evaluate(() => window.solidApplies), 1);
  assert.equal(await page.evaluate(() => window.draft.position.x), 12.345);
  const originalY = await y.inputValue();
  await y.fill('1');
  await y.press('Escape');
  assert.equal(await y.inputValue(), originalY);
  await y.fill('-');
  await y.press('ControlOrMeta+s');
  await sectionTab('Geometry').click();
  assert.equal(await sectionTab('General').getAttribute('aria-selected'), 'true');
  assert.equal(await y.inputValue(), '-');
  assert.equal(await page.evaluate(() => window.solidApplies), 1);
  await page.getByRole('button', { name: 'Toggle assembly', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle assembly', exact: true }).click();
  assert.equal(await y.inputValue(), '-');
  assert.equal(await x.inputValue(), '12.35');
  await page.evaluate(() => (window.rejectSolid = true));
  await y.fill('19.75');
  await y.press('ControlOrMeta+s');
  await model.getByText('Rejected solid edit').waitFor();
  assert.equal(await y.inputValue(), '19.75');
  assert.deepEqual(await page.evaluate(() => window.solidSaves), []);
  assert.equal(await page.evaluate(() => window.solidApplies), 1);
  await page.evaluate(() => (window.rejectSolid = false));
  await y.press('ControlOrMeta+Shift+s');
  assert.deepEqual(await page.evaluate(() => window.solidSaves), [[true, 2]]);
  await y.blur();
  assert.equal(await page.evaluate(() => window.solidApplies), 2);
  assert.equal(await page.evaluate(() => window.draft.position.y), 19.75);
  await page.getByRole('button', { name: 'pillar', exact: true }).click();
  const faceButton = model.getByRole('button', { name: 'Edit sketch', exact: true });
  const geometryTab = sectionTab('Geometry');
  const flats = model.getByLabel('Across flats (mm)', { exact: true });
  const depth = model.getByLabel('Extrusion distance (mm)', { exact: true });
  assert.equal(await flats.count(), 0);
  await model.screenshot({ path: 'test-results/compact-properties/pillar.png' });
  await faceButton.click();
  assert.equal(await page.evaluate(() => window.sketchPath), '');
  await sectionTab('General').dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229 });
  assert.equal(await sectionTab('General').getAttribute('aria-selected'), 'true');
  await sectionTab('General').press('ArrowRight');
  assert.ok(await geometryTab.evaluate((tab) => tab === document.activeElement));
  assert.equal(Number(await flats.inputValue()), 5.5);
  assert.equal(
    Number(await model.getByLabel('Bore diameter (mm)', { exact: true }).inputValue()),
    2.5,
  );
  assert.equal(Number(await depth.inputValue()), 30);
  assert.ok(await page.evaluate(() => !window.locatedId));
  await model.getByRole('button', { name: 'Locate solid', exact: true }).click();
  assert.equal(await page.evaluate(() => window.locatedId === window.draft.id), true);
  await model.screenshot({ path: 'test-results/compact-properties/pillar-solid.png' });
  await depth.fill('40');
  await depth.press('Enter');
  await geometryTab.press('ArrowRight');
  await model.getByRole('combobox', { name: 'Solid material', exact: true }).waitFor();
  assert.ok(await depth.isHidden());
  await sectionTab('Appearance').press('Home');
  assert.ok(await faceButton.isVisible());
  assert.deepEqual(
    await page.evaluate(() =>
      window.draft.boolean.operands.map((op) => [op.shape.size.y, op.shape.size.z]),
    ),
    [
      [5.5, 40],
      [2.5, 42],
    ],
  );
  assert.equal(await page.evaluate(() => window.solidApplies), 3);
  await page.getByRole('button', { name: 'pad', exact: true }).click();

  await mkdir('test-results/compact-properties', { recursive: true });
  const assertControlBounds = async (context) => {
    const misalignedNumbers = await page
      .locator(
        'input:is([data-quantity-value], [type="number"], [inputmode="numeric"], [inputmode="decimal"])',
      )
      .evaluateAll((inputs) =>
        inputs
          .filter(
            (input) =>
              input.getClientRects().length &&
              (getComputedStyle(input).textAlign !== 'center' ||
                (input.placeholder &&
                  getComputedStyle(input, '::placeholder').textAlign !== 'center')),
          )
          .map((input) => input.getAttribute('aria-label')),
      );
    assert.deepEqual(
      misalignedNumbers,
      [],
      `${context}: numeric values and their placeholders are centered.`,
    );
    const malformedNumbers = await page
      .locator('.quantity-input > input')
      .evaluateAll((inputs) =>
        inputs
          .filter(
            (input) =>
              input.getClientRects().length &&
              input !== document.activeElement &&
              input.value &&
              input.getAttribute('aria-invalid') !== 'true' &&
              !/^-?\d+\.\d{2}$/.test(input.value),
          )
          .map((input) => ({ label: input.getAttribute('aria-label'), value: input.value })),
      );
    assert.deepEqual(
      malformedNumbers,
      [],
      `${context}: inactive engineering quantities show exactly two decimal places.`,
    );
    const clippedNumbers = await page.locator('.quantity-input > input').evaluateAll((inputs) => {
      const canvas = document.createElement('canvas'),
        context = canvas.getContext('2d');
      return inputs
        .filter(
          (input) =>
            input.getClientRects().length && input !== document.activeElement && input.value,
        )
        .flatMap((input) => {
          const style = getComputedStyle(input);
          context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const required = context.measureText(input.value).width;
          const available =
            input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return required > available + 1
            ? [{ label: input.getAttribute('aria-label'), value: input.value, required, available }]
            : [];
        });
    });
    assert.deepEqual(clippedNumbers, [], `${context}: two-decimal values remain readable.`);
    const nameAlignment = await page.evaluate(() => {
      const name = document.querySelector('[aria-label="Solid name"]');
      const link = document.querySelector('[aria-label="Linked footprint"]');
      return (
        !name ||
        !link ||
        Math.abs(name.getBoundingClientRect().left - link.getBoundingClientRect().left) < 1
      );
    });
    assert.equal(nameAlignment, true, `${context}: Model name aligns with the other value fields.`);
    const spacing = await page.evaluate(() => {
      const stacks = [
        ...document.querySelectorAll(
          '.inspector-body, .part-properties, .field-properties, .layout-inspector-content, .layout-properties-fields, .model-properties-body',
        ),
      ];
      const modelBody = document.querySelector('[aria-label="Solid dimensions"]')?.parentElement;
      if (modelBody) stacks.push(modelBody);
      return stacks.flatMap((stack) => {
        if (!stack.getClientRects().length) return [];
        const children = [...stack.children].filter(
          (child) =>
            child.getClientRects().length && getComputedStyle(child).position !== 'absolute',
        );
        return children
          .slice(1)
          .map((child, index) => ({
            stack: stack.className,
            child: child.className || child.tagName,
            gap: child.getBoundingClientRect().top - children[index].getBoundingClientRect().bottom,
          }))
          .filter((item) => Math.abs(item.gap - 8) > 1);
      });
    });
    assert.deepEqual(
      spacing,
      [],
      `${context}: property groups use one 8 px gap without stacked margins.`,
    );
    assert.equal(
      await page
        .locator('.layout-inspector summary')
        .filter({ hasText: /^(Drill offset|Fabrication|Pad details)$/ })
        .count(),
      0,
      `${context}: pad-only secondary groups stay out of Properties.`,
    );
    const fieldsBeforeIdentity = await page.locator('.column').evaluateAll((columns) =>
      columns.flatMap((column) => {
        const primary = column.querySelector('.property-primary');
        if (!primary) return [];
        return [...column.querySelectorAll('input, textarea, [role="combobox"]')]
          .filter(
            (control) =>
              control.getClientRects().length &&
              !primary.contains(control) &&
              !control.closest('details') &&
              primary.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING,
          )
          .map((control) => control.getAttribute('aria-label'));
      }),
    );
    assert.deepEqual(
      fieldsBeforeIdentity,
      [],
      `${context}: Reference/Value stay above all other property fields.`,
    );
    const singlesAfterGroups = await page.locator('.column').evaluateAll((columns) =>
      columns.flatMap((column) => {
        const groups = [
          ...column.querySelectorAll(
            '.layout-property-grid, .geometry-fields, [aria-label="Solid dimensions"]',
          ),
        ].filter((group) => group.getClientRects().length && !group.closest('details'));
        const first = groups[0];
        if (!first) return [];
        return [...column.querySelectorAll('input, textarea, [role="combobox"]')]
          .filter(
            (control) =>
              control.getClientRects().length &&
              !control.closest('details') &&
              !groups.some((group) => group.contains(control)) &&
              first.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING,
          )
          .map((control) => control.getAttribute('aria-label'));
      }),
    );
    assert.deepEqual(
      singlesAfterGroups,
      [],
      `${context}: single fields precede multi-column fields in DOM and Tab order.`,
    );
    const geometryGroups = await page.locator('.layout-property-grid').evaluateAll((groups) =>
      groups
        .filter((group) => group.getClientRects().length)
        .map((group) => {
          if (
            [...group.children].some(
              (field) => !field.matches('.layout-field, .layout-property-select'),
            )
          )
            return true;
          const columns = getComputedStyle(group).gridTemplateColumns.split(' ').length;
          const fields = [...group.children].map((field) => field.getBoundingClientRect());
          const tail = fields.at(-1);
          const bounds = group.getBoundingClientRect();
          const completeTail =
            columns !== 2 || fields.length % 2 === 0 || Math.abs(tail.width - bounds.width) < 1;
          const preferred = Number(group.dataset.columns);
          return (
            columns === preferred &&
            completeTail &&
            fields.every(
              (field, index) =>
                index % columns === 0 || Math.abs(field.top - fields[index - 1].top) < 1,
            )
          );
        }),
    );
    assert.ok(geometryGroups.every(Boolean), `${context}: grouped geometry retains compact rows.`);
    const solidDimensions = await page
      .locator('[aria-label="Solid dimensions"] .layout-property-grid input:visible')
      .evaluateAll((inputs) => {
        if (!inputs.length) return true;
        const columns = getComputedStyle(
          inputs[0].closest('label').parentElement,
        ).gridTemplateColumns.split(' ').length;
        return (
          (inputs.length !== 3 || columns === 3) &&
          inputs.every(
            (input, index) =>
              index % columns === 0 ||
              Math.abs(
                input.getBoundingClientRect().top - inputs[index - 1].getBoundingClientRect().top,
              ) < 1,
          )
        );
      });
    assert.equal(
      solidDimensions,
      true,
      `${context}: solid dimensions use three columns when available.`,
    );
    const transformGroups = await page
      .locator('[aria-label="Solid position"] > div, [aria-label="Solid rotation"] > div')
      .evaluateAll((groups) =>
        groups
          .filter((group) => group.getClientRects().length)
          .every((group) => getComputedStyle(group).gridTemplateColumns.split(' ').length === 3),
      );
    assert.equal(
      transformGroups,
      true,
      `${context}: XYZ position and rotation stay in three columns.`,
    );
    const coordinates = await page
      .locator('.geometry-fields.component-geometry')
      .evaluateAll((groups) =>
        groups.map((group) => {
          const fields = [...group.children].map((field) => field.getBoundingClientRect());
          const columns = getComputedStyle(group).gridTemplateColumns.split(' ').length;
          return (
            fields.length === 3 &&
            columns === 3 &&
            fields.every(
              (field, index) =>
                index % columns === 0 || Math.abs(field.top - fields[index - 1].top) < 1,
            )
          );
        }),
      );
    assert.ok(
      coordinates.every(Boolean),
      `${context}: component X/Y/Rotation retain compact aligned rows.`,
    );
    const units = await page
      .locator('.quantity-input > .select-trigger')
      .evaluateAll((controls) =>
        controls.every(
          (control) =>
            !control.querySelector('svg') &&
            getComputedStyle(control.querySelector('.select-value')).textAlign === 'center',
        ),
      );
    assert.equal(units, true, `${context}: centered units have no chevron.`);
    const clippedUnits = await page
      .locator('.quantity-input > .select-trigger > .select-value')
      .evaluateAll((labels) =>
        labels
          .filter(
            (label) => label.getClientRects().length && label.scrollWidth > label.clientWidth + 1,
          )
          .map((label) => ({
            unit: label.textContent,
            available: label.clientWidth,
            required: label.scrollWidth,
          })),
      );
    assert.deepEqual(clippedUnits, [], `${context}: units remain fully readable.`);
    const misplaced = await page.locator('.column').evaluateAll((columns) =>
      columns.flatMap((column) => {
        const disclosure = column.querySelector('details');
        if (!disclosure) return [];
        return Array.from(column.querySelectorAll('input, textarea, .select-trigger'))
          .filter(
            (control) =>
              control.getClientRects().length &&
              !control.closest('details') &&
              !(control.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING),
          )
          .map((control) => control.getAttribute('aria-label'));
      }),
    );
    assert.deepEqual(misplaced, [], `${context}: ordinary fields precede all disclosures.`);
    const overflows = await page
      .locator('.column input, .column textarea, .column .select-trigger')
      .evaluateAll((controls) =>
        controls
          .filter((control) => {
            if (!control.getClientRects().length) return false;
            const column = control.closest('.column').getBoundingClientRect();
            const rect = control.getBoundingClientRect();
            return rect.left < column.left - 1 || rect.right > column.right + 1;
          })
          .map((control) => control.getAttribute('aria-label')),
      );
    assert.deepEqual(overflows, [], `${context}: controls stay in the dock.`);
    assert.equal(
      await page
        .locator('.layout-inspector .quantity-input > input')
        .evaluateAll((controls) =>
          controls.every((control) => getComputedStyle(control).borderWidth === '0px'),
        ),
      true,
      'Quantity controls have one outer outline.',
    );
  };

  const assertInlineQuantities = async (fields, context) => {
    const quantities = await fields.evaluateAll((items) =>
      items.map((field) => {
        const input = field.querySelector('input');
        const unit = field.querySelector('.select-trigger');
        const label = field.parentElement.firstElementChild;
        const valueBounds = input.getBoundingClientRect();
        const unitBounds = unit.getBoundingClientRect();
        return {
          label: label.textContent,
          inline:
            Math.abs(valueBounds.top - unitBounds.top) < 1 &&
            Math.abs(valueBounds.right - unitBounds.left) < 1 &&
            label.getBoundingClientRect().bottom <= field.getBoundingClientRect().top,
        };
      }),
    );
    assert.equal(quantities.length, 3, `${context}: the geometry group contains three quantities.`);
    assert.deepEqual(
      quantities.filter(({ inline }) => !inline).map(({ label }) => label),
      [],
      `${context}: the numbers and units share a row beneath their labels.`,
    );
  };
  const main = page.locator('main');
  const fixtureWidth = await main.evaluate((element) => {
    const width = element.style.getPropertyValue('--inspector-width');
    element.style.setProperty('--inspector-width', 'var(--editor-sidebar-default-width)');
    return width;
  });
  const dockWidths = await page
    .locator('.column')
    .evaluateAll((columns) => columns.map((column) => column.getBoundingClientRect().width));
  assert.deepEqual(dockWidths, [300, 300, 300]);
  await page.getByRole('button', { name: 'footprint', exact: true }).click();
  for (const mode of ['Schematic', 'Layout', 'Assembly']) {
    const dock = page.locator('.column').filter({
      has: page.locator('header').filter({ hasText: new RegExp(`^${mode}$`) }),
    });
    await assertInlineQuantities(
      dock.locator('.geometry-fields.component-geometry .quantity-input:visible'),
      `Default ${mode} component dock`,
    );
  }
  await assertControlBounds('300px default component docks');
  await page.getByRole('button', { name: 'pad', exact: true }).click();
  await assertInlineQuantities(
    page.locator(
      '.layout-inspector .layout-property-grid[data-columns="3"] .quantity-input:visible',
    ),
    'Default Layout pad dock',
  );
  for (const section of ['Solid dimensions', 'Solid position', 'Solid rotation']) {
    await sectionTab(section === 'Solid dimensions' ? 'Geometry' : 'General').click();
    await assertControlBounds('300px default Assembly ' + section);
    await assertInlineQuantities(
      model.locator(`[aria-label="${section}"] .quantity-input:visible`),
      `Default Assembly dock, ${section}`,
    );
  }
  await assertControlBounds('300px default Assembly placement');
  await main.evaluate((element, width) => {
    element.style.setProperty('--inspector-width', width);
  }, fixtureWidth);

  const audit = [];
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    for (const width of [280, 480]) {
      if (width === 480) await page.getByRole('button', { name: 'Resize', exact: true }).click();
      for (const choice of await page.evaluate(() => window.propertiesChoices)) {
        await page.getByRole('button', { name: choice, exact: true }).click();
        const disclosure = page.locator('.layout-inspector summary');
        const summaries = await disclosure.all();
        const inspector = page.locator('.layout-inspector');
        const tabList = inspector.getByRole('tablist', { name: 'Property sections' });
        const tabs = await tabList.getByRole('tab').all();
        if (choice === 'footprint') {
          assert.equal(tabs.length, 2);
          const general = tabList.getByRole('tab', { name: 'General', selected: true });
          const rule = tabList.getByRole('tab', { name: 'Setup', exact: true });
          assert.equal(await general.innerText(), 'General');
          assert.ok(await inspector.getByRole('tabpanel', { name: 'General' }).isVisible());
          await general.press('ArrowRight');
          assert.ok(await rule.evaluate((tab) => document.activeElement === tab));
        }
        for (const tab of tabs) {
          await tab.click();
          await assertControlBounds(
            `${theme} ${width}px ${choice} ${await tab.getAttribute('title')}`,
          );
        }
        if (tabs.length) await tabs[0].click();
        for (const summary of summaries) {
          await summary.click();
          await assertControlBounds(`${theme} ${width}px ${choice} expanded`);
        }
        for (const summary of summaries.reverse()) await summary.click();
        await assertControlBounds(`${theme} ${width}px ${choice}`);
        audit.push({ theme, width, choice, disclosures: summaries.length, tabs: tabs.length });
        await page.locator('.layout-inspector-content').evaluate((element) => {
          element.scrollTop = 0;
        });
        await page.mouse.move(1490, 20);
        if (width === 280 || choice === 'footprint')
          await page.screenshot({
            path: `test-results/compact-properties/${theme}-${choice}${width === 480 ? '-wide' : ''}.png`,
          });
      }
      if (width === 480) await page.getByRole('button', { name: 'Resize', exact: true }).click();
    }
  }
  await page.getByRole('button', { name: 'via', exact: true }).click();
  await page
    .locator('.column')
    .nth(1)
    .evaluate((column) => {
      column.style.width = '224px';
    });
  await assertControlBounds('224px via');
  audit.push({ theme: 'dark', width: 224, choice: 'via' });
  const viaFields = await page
    .locator('.layout-inspector .layout-property-grid input')
    .evaluateAll((inputs) =>
      inputs.map((input) => {
        const { left, top, width } = input.getBoundingClientRect();
        return { left, top, width };
      }),
    );
  assert.equal(viaFields.length, 4);
  assert.ok(Math.abs(viaFields[0].top - viaFields[1].top) < 1);
  assert.ok(Math.abs(viaFields[2].top - viaFields[3].top) < 1);
  assert.ok(viaFields[2].top > viaFields[0].top);
  assert.ok(Math.abs(viaFields[0].left - viaFields[2].left) < 1);
  assert.ok(Math.abs(viaFields[1].left - viaFields[3].left) < 1);
  await page.screenshot({ path: 'test-results/compact-properties/dark-via-narrow.png' });
  await page
    .locator('.column')
    .nth(1)
    .evaluate((column) => {
      column.style.width = '';
    });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--font-step', '4px');
  });
  for (const width of [280, 480]) {
    if (width === 480) await page.getByRole('button', { name: 'Resize', exact: true }).click();
    for (const choice of ['pad', 'footprint', 'dimension', 'cylinder', 'extrusion', 'boolean']) {
      await page.getByRole('button', { name: choice, exact: true }).click();
      await assertControlBounds(`19px UI ${width}px ${choice}`);
      audit.push({ theme: 'dark', width, choice, interfaceSize: 19 });
      await page.screenshot({
        path: `test-results/compact-properties/large-${choice}-${width}.png`,
      });
    }
  }
  assert.deepEqual(errors, []);
  await writeFile(
    'test-results/compact-properties/audit.json',
    JSON.stringify({ scenarios: audit }, null, 2) + '\n',
  );
  console.log(
    'PASS: inline default-width geometry, 27 inspector cases in light/dark at 280/480 px, measured 8 px group spacing, 224 px vias, 19 px UI, retained drafts, keyboard/IME and Assembly field commits.',
  );
} finally {
  await browser.close();
}
