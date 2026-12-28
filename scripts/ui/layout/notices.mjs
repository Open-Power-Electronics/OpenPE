import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { mountLayout } from '../support/layout-workspace.mjs';

const { readExampleProject } = await tsImport('../../read-example-project.ts', import.meta.url);
const { serializeProject } = await tsImport('../../../lib/project/model.ts', import.meta.url);
const source = serializeProject(readExampleProject('adp1074-forward'));
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1460, height: 900 } });
  const { canvas, button, errors } = await mountLayout(page, {
    source,
    save: () => assert.fail('Viewing a routing restriction must not save a project'),
    library: (route) => route.fulfill({ json: [] }),
  });
  const notice = page.locator('.layout-canvas > .workbench-operation-notice');
  await canvas.focus();
  assert.equal(await notice.count(), 0);
  assert.equal(await page.getByText(/connection-dependent via copper layers/).count(), 0);
  const close = notice.getByRole('button', { name: 'Dismiss message' });
  for (const action of ['Route tracks', 'Place through via', 'x']) {
    if (action === 'x') await canvas.press('x');
    else await button(action).click();
    await close.waitFor();
    assert.match(
      await notice.getByRole('alert').innerText(),
      /connection-dependent via copper layers.*Source/,
    );
    const frame = await canvas.boundingBox(),
      box = await notice.boundingBox();
    assert.ok(frame && box);
    const right = frame.x + frame.width - box.x - box.width;
    const bottom = frame.y + frame.height - box.y - box.height;
    assert.ok(
      right >= 0 && right <= 16 && bottom >= 0 && bottom <= 16,
      JSON.stringify({ frame, box }),
    );
    await close.click();
    await notice.waitFor({ state: 'detached' });
    assert.equal(await page.getByText(/connection-dependent via copper layers/).count(), 0);
    assert.ok(await canvas.isVisible());
  }
  assert.equal(await button('Undo').isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log(
    'Forward converter opens without a warning. Rejected edits show a dismissible bottom-right notice.',
  );
} finally {
  await browser.close();
}
