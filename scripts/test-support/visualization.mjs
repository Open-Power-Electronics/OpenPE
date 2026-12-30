import assert from 'node:assert/strict';
import sharp from 'sharp';

const projectActionSize = 30;

export async function watchDrawingResize(canvas) {
  // Sample before paint. A final transform alone would miss one-frame jumps
  // while the dock changes size and the canvas compensates its viewBox.
  const observer = await canvas.evaluateHandle((svg) => {
    const read = () => {
      const { a, d, e, f } = svg.getScreenCTM();
      return { a, d, e, f };
    };
    const before = read();
    const frames = [];
    const resize = new ResizeObserver(() => frames.push(read()));
    resize.observe(svg);
    return { before, frames, resize };
  });
  return async () => {
    const { before, frames } = await observer.evaluate(({ before, frames, resize }) => {
      resize.disconnect();
      return { before, frames };
    });
    await observer.dispose();
    assert.ok(frames.length >= 2, 'Observe the canvas while its dimensions change.');
    for (const frame of frames)
      for (const key of ['a', 'd', 'e', 'f'])
        assert.ok(
          Math.abs(frame[key] - before[key]) < 0.01,
          `Canvas ${key} jumped during resize: ${before[key]} → ${frame[key]}`,
        );
  };
}

export async function selectCanvasMode(page, mode) {
  const modes = page.getByRole('group', { name: 'Canvas modes', exact: true });
  await modes.getByRole('button', { name: `${mode} mode`, exact: true }).click();
}

export async function assertTabStripDivider(header) {
  const { data, info } = await sharp(await header.screenshot())
    .raw()
    .toBuffer({ resolveWithObject: true });
  const row = (info.height - 1) * info.width * info.channels;
  const divider = data.subarray(row + info.channels, row + 2 * info.channels);
  const above = row - (info.width - 1) * info.channels;
  assert.ok(
    !divider.equals(data.subarray(above, above + info.channels)),
    'The divider is visible.',
  );
  for (let x = 2; x < info.width - 1; x++) {
    const start = row + x * info.channels;
    assert.ok(
      divider.every((value, channel) => Math.abs(data[start + channel] - value) <= 8),
      `The bottom divider is continuous at x=${x}.`,
    );
  }
}

async function assertHeaderProjectActions(page) {
  const actions = page.locator('.app-header-actions:visible');
  const draw = actions.locator('.header-project-draw');
  const close = actions.getByRole('button', { name: 'Close project', exact: true });
  assert.equal(await draw.getAttribute('aria-label'), 'Draw component');
  assert.equal(await draw.getAttribute('aria-expanded'), 'false');
  const icon = draw.locator('svg.lucide-pencil-ruler');
  const drawingIcon = await icon.evaluate(async (svg) => {
    await Promise.allSettled(
      svg.parentElement.getAnimations().map((animation) => animation.finished),
    );
    const probe = document.createElement('span');
    probe.style.color = 'var(--profile-accent)';
    svg.parentElement.append(probe);
    const interfaceGreen = getComputedStyle(probe).color;
    probe.remove();
    const { width, height } = svg.getBoundingClientRect();
    return { width, height, green: getComputedStyle(svg).color === interfaceGreen };
  });
  assert.deepEqual(drawingIcon, { width: 16, height: 16, green: true });
  assert.equal(await actions.locator('.header-project-draw + .header-project-close').count(), 1);
  assert.equal(await page.locator('.editor-mode-bar .header-project-draw').count(), 0);
  assert.equal(await close.count(), 1);
  const closeGeometry = await close.evaluate((button) => {
    const bounds = button.getBoundingClientRect(),
      row = button.closest('.app-header').getBoundingClientRect();
    const style = getComputedStyle(button);
    return {
      width: bounds.width,
      height: bounds.height,
      inset: row.right - bounds.right,
      offset: bounds.y + bounds.height / 2 - row.y - row.height / 2,
      color: style.color,
    };
  });
  assert.deepEqual(
    [closeGeometry.width, closeGeometry.height],
    [projectActionSize, projectActionSize],
  );
  const drawBox = await draw.boundingBox();
  const closeBox = await close.boundingBox();
  assert.ok(
    drawBox &&
      drawBox.width === projectActionSize &&
      drawBox.height === closeBox.height &&
      Math.abs(drawBox.y - closeBox.y) < 1 &&
      Math.abs(closeBox.x - drawBox.x - drawBox.width - 6) < 1,
    'Draw component is on the same row immediately left of Close project.',
  );
  const [red, green, blue] = closeGeometry.color.match(/[\d.]+/g).map(Number);
  assert.ok(red > green && red > blue, 'Header project close uses red ink.');
  const closeIcon = await close.locator('svg.lucide-x').boundingBox();
  assert.deepEqual([closeIcon.width, closeIcon.height], [drawingIcon.width, drawingIcon.height]);
  const inkSize = (button) =>
    button.locator('svg').evaluate((svg) => {
      const { width } = svg.getBBox();
      const stroke = parseFloat(getComputedStyle(svg).strokeWidth);
      return ((width + stroke) / svg.viewBox.baseVal.width) * svg.getBoundingClientRect().width;
    });
  const [drawInk, closeInk] = await Promise.all([inkSize(draw), inkSize(close)]);
  assert.ok(
    closeInk >= 9 && closeInk <= 10 && closeInk < drawInk,
    'The compact project close cross stays visually smaller than the drawing icon.',
  );
  assert.equal(await page.locator('.editor-mode-bar .header-project-close').count(), 0);
  assert.ok(Math.abs(closeGeometry.inset - 12) <= 1 && Math.abs(closeGeometry.offset) <= 1);
}

export async function assertEditorViewLabels(page, selectedView, compact = false) {
  await page.waitForFunction(
    ({ name, compact }) => {
      const buttons = [...document.querySelectorAll('.editor-view-switch [aria-pressed]')].filter(
        (button) => button.offsetWidth,
      );
      return (
        buttons.length === 4 &&
        buttons.every((button) => {
          const label = button.querySelector('.reveal-button-label');
          const width = label.getBoundingClientRect().width;
          const opacity = Number(getComputedStyle(label).opacity);
          const selected = button.getAttribute('aria-label') === name;
          if (button.getAttribute('aria-pressed') !== String(selected)) return false;
          const hint = button.querySelector('.editor-view-hint');
          return compact
            ? width === 0 &&
                hint.offsetWidth > 0 &&
                hint.title === button.getAttribute('aria-label')
            : hint.offsetWidth === 0 &&
                opacity === 1 &&
                width >= label.firstElementChild.scrollWidth - 1;
        })
      );
    },
    { name: selectedView, compact },
  );
}

export async function assertEditorViewControls(page, selectedView) {
  const views = page.getByRole('group', { name: 'Editor view', exact: true });
  assert.deepEqual(
    await views
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
    ['Schematic', 'Layout', 'Assembly', 'Source'],
  );
  assert.equal(await page.locator('.project-file-tabs').count(), 0);
  assert.equal(await views.locator('[aria-pressed="true"]').count(), 1);
  await assertHeaderProjectActions(page);
  await assertEditorViewLabels(page, selectedView);
  const selected = views.getByRole('button', { name: selectedView, exact: true });
  const geometry = await selected.evaluate((button) => {
    const header = button.closest('.editor-mode-bar'),
      editor = button.closest('.editor');
    const bounds = button.getBoundingClientRect(),
      bar = header.getBoundingClientRect(),
      root = editor.getBoundingClientRect();
    const targets = [...header.querySelectorAll('.editor-view-switch button')].map(
      (element) => element.getBoundingClientRect().width,
    );
    const icons = [...header.querySelectorAll('button > svg')].map((element) => {
      const { y, width, height } = element.getBoundingClientRect();
      return { offset: y + height / 2 - bar.y - bar.height / 2, width, height };
    });
    const style = getComputedStyle(button);
    const colorProbe = document.createElement('canvas').getContext('2d');
    const background = (element) => {
      colorProbe.fillStyle = getComputedStyle(element).backgroundColor;
      colorProbe.fillRect(0, 0, 1, 1);
      return [...colorProbe.getImageData(0, 0, 1, 1).data];
    };
    const tabAt = (y) => button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, y));
    return {
      left: bar.x - root.x,
      top: bar.y - root.y,
      inset: bounds.left - bar.left,
      height: bounds.height,
      headerHeight: bar.height,
      expectedHeight: parseFloat(getComputedStyle(header).minHeight),
      weight: style.fontWeight,
      targets,
      icons,
      tabColor: background(button),
      stripColor: background(header),
      bottomOffset: bounds.bottom - bar.bottom,
      hitsTabInside: tabAt(bounds.bottom - 1),
      hitsTabBelow: tabAt(bar.bottom + 1),
    };
  });
  assert.ok(geometry.left >= 0 && geometry.left <= 1);
  assert.ok(geometry.top >= 0 && geometry.top <= 1);
  assert.ok(
    geometry.inset >= 8 &&
      geometry.height >= 36 &&
      geometry.headerHeight + geometry.top >= 44 &&
      Math.abs(geometry.headerHeight - geometry.expectedHeight) < 1,
    `${selectedView}: the tab and its header meet their minimum sizes (${geometry.height}px, ${geometry.headerHeight + geometry.top}px).`,
  );
  assert.ok(Number(geometry.weight) >= 600);
  assert.ok(
    geometry.tabColor.some((channel, index) => Math.abs(channel - geometry.stripColor[index]) >= 8),
    `${selectedView}: the selected tab background is distinct from the strip.`,
  );
  assert.ok(geometry.targets.every((width) => width >= 44));
  assert.ok(
    geometry.icons.every(
      ({ offset, width, height }) => width === 17 && height === 17 && Math.abs(offset) <= 0.5,
    ),
    `${selectedView}: view and project-action icons are the same size and centered in the mode row.`,
  );
  assert.ok(
    Math.abs(geometry.bottomOffset + 1) < 0.5 && geometry.hitsTabInside && !geometry.hitsTabBelow,
    `${selectedView}: the active tab reaches the bottom divider and stays inside the mode row.`,
  );
}

export async function assertToolbarSidebarPlacement(
  toolbar,
  expectedActions = ['List', 'Git', 'Rules', 'Split editor', 'Toggle right sidebar'],
) {
  const editor = toolbar.locator(
    'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " editor ")][1]',
  );
  const actions = editor.locator('.editor-mode-actions');
  const toggle = actions.getByRole('button', { name: 'Toggle right sidebar', exact: true });
  assert.equal(await toggle.count(), 1);
  assert.deepEqual(
    await actions
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
    expectedActions,
  );
  const geometry = await actions.evaluate((group) => {
    const row = group.closest('.editor-mode-bar').getBoundingClientRect();
    const buttons = [...group.querySelectorAll('button')].map((button) =>
      button.getBoundingClientRect(),
    );
    return buttons.map((box, index) => ({
      width: box.width,
      height: box.height,
      offset: box.y + box.height / 2 - row.y - row.height / 2,
      gap: index ? box.left - buttons[index - 1].right : 0,
    }));
  });
  assert.ok(
    geometry.every(
      (button) => button.width === 30 && button.height === 30 && Math.abs(button.offset) <= 1,
    ),
  );
  geometry.forEach((button, index) => {
    const gap = expectedActions[index] === 'Split editor' ? 13 : 4;
    if (index) assert.ok(Math.abs(button.gap - gap) <= 0.1);
  });
}

export async function assertProjectActionReveal(page, theme, uiOutput) {
  const actions = page.locator('.app-header-actions:visible');
  const draw = actions.locator('.header-project-draw');
  const close = actions.locator('.header-project-close');
  const selectedView = page.locator('.editor-mode-bar .editor-view-switch [aria-pressed="true"]');
  const waitForLabel = (kind, expanded) =>
    page.waitForFunction(
      ({ kind, expanded }) => {
        const label = document.querySelector(
          `.app-header-actions .header-project-${kind} .reveal-button-label`,
        );
        if (!label) return false;
        const width = label.getBoundingClientRect().width;
        const opacity = Number(getComputedStyle(label).opacity);
        return expanded
          ? opacity >= 0.99 && width >= label.firstElementChild.scrollWidth - 1
          : opacity <= 0.01 && width < 1;
      },
      { kind, expanded },
    );
  await page.mouse.move(0, 0);
  await selectedView.focus();
  await waitForLabel('draw', false);
  await waitForLabel('close', false);
  const closeBox = await close.boundingBox();
  const bar = await page.locator('.editor-mode-bar:visible').boundingBox();
  await page.screenshot({
    path: `${uiOutput}/project-actions-${theme}.png`,
    clip: { x: bar.x, y: 0, width: page.viewportSize().width - bar.x, height: bar.y + bar.height },
  });
  const buttons = [
    ['draw', draw, 'Draw component'],
    ['close', close, 'Close project'],
  ];
  const assertExpanded = async (kind, button) => {
    await waitForLabel(kind, true);
    const box = await button.boundingBox();
    assert.ok(box.width > 82 && box.height === projectActionSize);
    const current = await close.boundingBox();
    assert.ok(Math.abs(current.x + current.width - closeBox.x - closeBox.width) < 1);
    if (kind === 'draw') {
      assert.deepEqual(current, closeBox, 'Revealing Draw component keeps Close project fixed.');
      assert.ok(box.x + box.width <= current.x && Math.abs(box.y - current.y) < 1);
    }
  };
  for (const [kind, button, label] of buttons) {
    assert.equal((await button.boundingBox()).width, projectActionSize);
    const caption = button.locator('.reveal-button-label');
    assert.equal(await caption.textContent(), label);
    assert.equal(
      await button.getAttribute('title'),
      null,
      'The revealed label replaces the tooltip.',
    );
    if ((await page.locator('html').getAttribute('data-motion')) === 'full') {
      const animated = await caption.evaluate((element) => {
        const style = getComputedStyle(element);
        const properties = style.transitionProperty.split(', ');
        const durations = style.transitionDuration.split(', ').map(parseFloat);
        return ['grid-template-columns', 'opacity'].every(
          (property) => durations[properties.indexOf(property) % durations.length] > 0,
        );
      });
      assert.ok(animated, `${label} animates both width and opacity.`);
    }
    await button.hover();
    await assertExpanded(kind, button);
    await page.screenshot({ path: `${uiOutput}/project-${kind}-reveal-${theme}.png` });
    await page.mouse.move(0, 0);
    await waitForLabel(kind, false);
  }
  await page.getByRole('combobox', { name: 'File', exact: true }).focus();
  for (const [kind, button] of buttons) {
    await page.keyboard.press('Tab');
    assert.equal(await button.evaluate((element) => element === document.activeElement), true);
    await assertExpanded(kind, button);
  }
  await selectedView.focus();
  await waitForLabel('close', false);
  const motion = await page.evaluate(() => {
    const previous = document.documentElement.getAttribute('data-motion');
    document.documentElement.setAttribute('data-motion', 'reduced');
    return previous;
  });
  try {
    for (const [kind, button] of buttons) {
      await button.hover();
      await waitForLabel(kind, true);
      assert.equal(
        await button
          .locator('.reveal-button-label')
          .evaluate((label) => getComputedStyle(label).transitionDuration),
        '0s',
      );
      await page.mouse.move(0, 0);
      await waitForLabel(kind, false);
    }
  } finally {
    await page.mouse.move(0, 0);
    await page.evaluate((previous) => {
      if (previous === null) document.documentElement.removeAttribute('data-motion');
      else document.documentElement.setAttribute('data-motion', previous);
    }, motion);
  }
}

export async function openDisplayDrawer(page, name) {
  const drawer = page.getByRole('group', { name, exact: true });
  // Returning from Source can mount the toolbar before the drawer. Toggling
  // on missing content alone would close a sidebar that is already opening.
  if (!(await drawer.isVisible())) {
    const toggle = page.getByRole('button', { name: 'Toggle right sidebar', exact: true });
    if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
    await drawer.waitFor();
  }
  const disclosure = drawer.getByRole('button', { name, exact: true });
  if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.click();
  return drawer.locator('.editor-display-drawer-body');
}

export async function closeDisplayDrawer(page, name) {
  const drawer = page.getByRole('group', { name, exact: true });
  if (!(await drawer.isVisible())) return;
  const disclosure = drawer.getByRole('button', { name, exact: true });
  if ((await disclosure.getAttribute('aria-expanded')) === 'true') await disclosure.click();
}

export async function openVisualization(page) {
  return openDisplayDrawer(page, 'Visualization');
}

export async function selectModelVisualizationTab(page, name) {
  const body = await openVisualization(page);
  await body.getByRole('tab', { name, exact: true }).click();
  return body;
}

export async function closeVisualization(page) {
  await closeDisplayDrawer(page, 'Visualization');
}

const layoutSections = new WeakMap();
const layoutObjectVisibility = new Set([
  'Footprints',
  'Pad numbers',
  'Pad net names',
  'Airwires',
  'Zone outlines',
  'Filled zones',
]);
const layoutAppearance = (page) =>
  page.locator('section.layout-appearance[aria-label="Appearance"]');

async function showLayoutSection(page, section) {
  if (section === 'Selection') {
    await openDisplayDrawer(page, section);
    return;
  }
  await closeDisplayDrawer(page, 'Selection');
  const visualization = await openVisualization(page);
  const tab =
    section === 'Net visibility' ? 'Nets' : section === 'Visible objects' ? 'Objects' : 'Layers';
  await visualization.getByRole('tab', { name: tab, exact: true }).click();
}

export async function toggleLayoutVisualization(page, section) {
  if (layoutSections.get(page) === section) {
    layoutSections.delete(page);
    await closeDisplayDrawer(page, section === 'Selection' ? section : 'Visualization');
    await page.getByTestId('layout-canvas').focus();
    return;
  }
  layoutSections.set(page, section);
  await showLayoutSection(page, section);
}

/** Choose an explicit drawing layer without toggling an already selected row off. */
export async function selectLayoutLayer(page, name) {
  await showLayoutSection(page, 'Visible layers');
  const button = layoutAppearance(page)
    .getByRole('group', { name: 'Visible layers', exact: true })
    .getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await page.getByTestId('layout-canvas').focus();
}

/** Locate object visibility independently from same-named selection filters. */
export async function setLayoutVisibility(page, name, checked) {
  const section = layoutObjectVisibility.has(name) ? 'Visible objects' : 'Visible layers';
  await showLayoutSection(page, section);
  await layoutAppearance(page)
    .getByRole('group', { name: section, exact: true })
    .getByRole('checkbox', { name, exact: true })
    .setChecked(checked);
  layoutSections.delete(page);
  await page.getByTestId('layout-canvas').focus();
}

export async function readModelVisibility(page, name) {
  const body = await selectModelVisualizationTab(page, 'Objects');
  const checked = await body.getByRole('checkbox', { name, exact: true }).isChecked();
  await closeVisualization(page);
  return checked;
}

export async function toggleModelVisibility(page, name) {
  const body = await selectModelVisualizationTab(page, 'Objects');
  await body.getByRole('checkbox', { name, exact: true }).click();
  await closeVisualization(page);
}

export async function selectModelView(page, name) {
  const body = await selectModelVisualizationTab(page, 'Views');
  await body.getByRole('button', { name, exact: true }).click();
}
