import assert from 'node:assert/strict';

export async function assertIconAction(button, label, { title = label, icons = [18] } = {}) {
  const action = await button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const svgs = [...element.querySelectorAll('svg')];
    const bounds = svgs.map((svg) => svg.getBoundingClientRect());
    return {
      label: element.getAttribute('aria-label'),
      title: element.title,
      text: element.innerText.trim(),
      size: [box.width, box.height],
      // A rotating busy icon has a changing bounding box, but a fixed layout size.
      icons: svgs.map((svg) => [svg.clientWidth, svg.clientHeight]),
      centered:
        bounds.length > 0 &&
        Math.abs(bounds[0].left + bounds.at(-1).right - box.left - box.right) < 2 &&
        bounds.every(
          (icon, i) =>
            Math.abs(icon.top + icon.bottom - box.top - box.bottom) < 2 &&
            (!i || bounds[i - 1].right <= icon.left + 0.5),
        ),
    };
  });
  assert.deepEqual(
    action,
    { label, title, text: '', size: [30, 30], icons: icons.map((n) => [n, n]), centered: true },
    label,
  );
}

export async function assertTextAction(button, label, { title = label, text = label } = {}) {
  const action = await button.evaluate((element) => ({
    label: element.getAttribute('aria-label'),
    title: element.title,
    text: element.innerText.trim(),
    icons: element.querySelectorAll('svg').length,
    height: element.getBoundingClientRect().height,
  }));
  const { height, ...content } = action;
  assert.deepEqual(content, { label, title, text, icons: 0 }, label);
  assert.ok(height >= 30, `${label} keeps the standard hit target height.`);
}

// Inspect the rendered controls, including disabled actions and nested button groups.
export async function assertFooterActions(footer, actions) {
  const controls = actions.map((action) => (typeof action === 'string' ? { label: action } : action));
  const labels = controls.map((control) => control.label).join(', ');
  const buttons = footer.locator('button:visible');
  assert.equal(await buttons.count(), controls.length, labels);
  const isDialog = await footer.evaluate((element) => element.classList.contains('dialog-footer'));
  if (isDialog) {
    const sizes = await footer.locator('.dialog-footer-text:visible').evaluateAll((buttons) =>
      buttons.map(({ offsetWidth, offsetHeight }) => [offsetWidth, offsetHeight]),
    );
    for (const size of sizes.slice(1)) assert.deepEqual(size, sizes[0], labels);
  }
  for (const [index, { label, iconOnly, ...options }] of controls.entries()) {
    const isIcon = iconOnly ?? (!isDialog && index < controls.length - 1);
    const assertAction = isIcon ? assertIconAction : assertTextAction;
    await assertAction(buttons.nth(index), label, options);
  }
  const frame = await footer.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    return {
      center: (frame.top + frame.bottom) / 2,
      right: frame.right - parseFloat(getComputedStyle(element).paddingRight),
    };
  });
  // Closed placement details can retain layout boxes for their hidden unit controls.
  const boxes = await buttons.evaluateAll((actions) =>
    actions.map((button) => {
      const { top, bottom, right } = button.getBoundingClientRect();
      return { center: (top + bottom) / 2, right };
    }),
  );
  for (const [index, box] of boxes.entries())
    assert.ok(Math.abs(box.center - frame.center) < 1, `${controls[index].label} is centered.`);
  assert.ok(Math.abs(boxes.at(-1).right - frame.right) < 1, `${labels} respect the right inset.`);
}
