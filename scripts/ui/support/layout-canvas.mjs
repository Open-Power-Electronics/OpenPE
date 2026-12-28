export async function openLayoutPage(browser, input, mount) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  try {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('http://localhost/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('http://localhost');
    await page.evaluate((value) => {
      window.fixture = value;
      window.lastBoard = value.board;
      window.commits = 0;
    }, input);
    await mount(page);
    const canvas = page.getByTestId('layout-canvas');
    await canvas.waitFor();
    return { page, canvas, errors };
  } catch (error) {
    await page.close();
    throw error;
  }
}

export function trackGeometry(tracks) {
  return tracks
    .map(({ id, start, end, width }) => ({ id, start, end, width }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function layoutCanvas(page, canvas, { hoverBeforeModifiers = false } = {}) {
  const screen = (position) =>
    canvas.evaluate((svg, p) => {
      const at = new DOMPoint(p.x, p.y).matrixTransform(svg.getScreenCTM());
      return { x: at.x, y: at.y };
    }, position);
  const point = async (position, click = false, modifiers = []) => {
    const at = await screen(position);
    // Track editing hovers before pressing the keys that modify the click.
    if (hoverBeforeModifiers) await page.mouse.move(at.x, at.y);
    for (const key of modifiers) await page.keyboard.down(key);
    if (!hoverBeforeModifiers) await page.mouse.move(at.x, at.y);
    if (click) await page.mouse.click(at.x, at.y);
    for (const key of [...modifiers].reverse()) await page.keyboard.up(key);
    return at;
  };
  const preview = async () =>
    trackGeometry(
      await canvas.evaluate((svg) =>
        [...svg.querySelectorAll('[data-selection-id][data-net-id]')].flatMap((group) => {
          const line = [...group.querySelectorAll('line')].at(-1);
          if (!line) return [];
          return [
            {
              id: group.getAttribute('data-selection-id'),
              start: { x: Number(line.getAttribute('x1')), y: Number(line.getAttribute('y1')) },
              end: { x: Number(line.getAttribute('x2')), y: Number(line.getAttribute('y2')) },
              width: Number(line.getAttribute('stroke-width')),
            },
          ];
        }),
      ),
    );
  return { screen, point, preview };
}
