// Actual deferred Markdown/table presentation; no native/provider access.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForAsync } from './async-browser-test-helpers.mjs';

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';
      import Response from './components/AgentResponse';
      function Fixture(){const[text,setText]=useState('Ready.'),[active,setActive]=useState(true);
        window.setReply=setText;window.setVisible=setActive;window.reply=text;
        return <article className="message assistant" hidden={!active}><Response text={text} active={active}/></article>}
      createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  jsx: 'automatic',
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<main class="chat-panel"><div id="root"></div></main>');
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({
    content:
      'html,body{height:auto;overflow:auto}.chat-panel{width:100%;max-width:640px;padding:16px;margin:auto}.message.assistant[hidden]{display:none}',
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const setReply = (text) => page.evaluate((text) => window.setReply(text), text);
  const firstTable =
    '| Part | Value | Notes |\n| :--- | ---: | --- |\n| **R1** | 5 Ω | $V_{OUT}$ and `a\\|b` |';
  const secondTable = '| Controller | Supply |\n| --- | --- |\n| LM2596 | 12 V |';
  const reserved = '```openpe_session\n{"title":"Reserved title"}\n```\n\n';
  await setReply(
    reserved + 'Component summary.\n\n' + firstTable + '\n\nSecond table:\n\n' + secondTable,
  );
  const tables = page.getByRole('region', { name: 'Response table', exact: true });
  await tables.nth(1).waitFor();
  await tables.first().locator('.katex').waitFor();
  assert.equal(
    await tables
      .first()
      .getByRole('columnheader', { name: 'Value' })
      .evaluate((element) => getComputedStyle(element).textAlign),
    'right',
  );
  assert.equal(await page.getByRole('button', { name: /^Copy / }).count(), 0);
  assert.equal(
    await page.getByRole('button', { name: 'Freeze first column', exact: true }).count(),
    0,
  );
  assert.doesNotMatch(await page.locator('article').innerText(), /Reserved title|openpe_session/);

  // Streaming updates change the rendered rows while preserving each mounted table.
  await tables.evaluateAll((elements) => (window.streamingTables = elements));
  const updated = firstTable + '\n| C1 | 10 µF | Feedback |';
  await setReply(
    'A longer introduction changes every parser offset.\n\n' + updated + '\n\n' + secondTable,
  );
  await tables.first().getByRole('cell', { name: 'C1', exact: true }).waitFor();
  assert.equal(
    await tables.evaluateAll((elements) =>
      elements.every((element, index) => element === window.streamingTables[index]),
    ),
    true,
  );
  assert.equal(await tables.nth(1).getByRole('cell', { name: 'LM2596', exact: true }).count(), 1);
  const latest = updated + '\n| L1 | 100 µH | Output filter |';
  await setReply(latest);
  await tables.first().getByRole('cell', { name: 'L1', exact: true }).waitFor();

  const header =
    '| Part | Value | Voltage | Current | Tolerance | Notes |\n| --- | ---: | --- | --- | --- | --- |';
  const longTable =
    header +
    '\n' +
    Array.from(
      { length: 60 },
      (_, index) =>
        `| ${index === 0 ? 'LongReference'.repeat(10) : `R${index + 1}`} | ${index + 1} kΩ | 24 V | 1 A | 1% | Parameter selection ${index + 1} |`,
    ).join('\n');
  await setReply(longTable + '\n\n' + secondTable);
  await tables
    .first()
    .getByRole('cell', { name: 'R60', exact: true })
    .waitFor({ state: 'attached' });
  const region = tables.first();
  await mkdir('test-results/agent-table', { recursive: true });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    for (const width of [760, 328]) {
      await page.setViewportSize({ width, height: 900 });
      await region.evaluate((element) => {
        element.scrollTop = 150;
      });
      const bounds = await region.evaluate((element) => ({
        height: element.clientHeight,
        scrollHeight: element.scrollHeight,
        width: element.clientWidth,
        scrollWidth: element.scrollWidth,
        top: element.getBoundingClientRect().top,
        headerTop: element.querySelector('th').getBoundingClientRect().top,
        containment: getComputedStyle(element).overscrollBehavior,
      }));
      assert.ok(bounds.height <= 360 && bounds.scrollHeight > bounds.height);
      assert.ok(
        Math.abs(bounds.headerTop - bounds.top) < 2,
        'Column headings remain visible while scrolling.',
      );
      if (theme === 'light' && width === 760) {
        const probe = await page.addStyleTag({
          content: '.message-table tbody td { color: #f0f; }',
        });
        const png = await region.screenshot({ scale: 'css' });
        const leaks = await page.evaluate(async (encoded) => {
          const bytes = Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const strip = new OffscreenCanvas(bitmap.width, 6);
          const context = strip.getContext('2d');
          context.drawImage(bitmap, 0, 0);
          const { data } = context.getImageData(0, 0, strip.width, strip.height);
          bitmap.close();
          for (let index = 0; index < data.length; index += 4) {
            if (data[index] - data[index + 1] > 12 && data[index + 2] - data[index + 1] > 12)
              return true;
          }
          return false;
        }, png.toString('base64'));
        await probe.evaluate((style) => style.remove());
        assert.equal(leaks, false, 'Body text never appears above the sticky table header.');
      }
      assert.equal(bounds.containment, 'contain');
      if (width === 328) {
        assert.ok(bounds.scrollWidth > bounds.width);
        const cues = async (index, left, right) =>
          waitForAsync(
            page,
            ({ index, left, right }) => {
              const block = document.querySelectorAll('.agent-table-block')[index];
              return (
                Math.abs(Number(getComputedStyle(block, '::before').opacity) - left) < 0.01 &&
                Math.abs(Number(getComputedStyle(block, '::after').opacity) - right) < 0.01
              );
            },
            { index, left, right },
          );
        await region.evaluate((element) => (element.scrollLeft = 0));
        await cues(0, 0, 1);
        await cues(1, 0, 0);
        await region.focus();
        await region.evaluate((element) => {
          window.tableKeyboardScrollEnded = false;
          const onScrollEnd = () => {
            if (element.scrollLeft <= 0) return;
            element.removeEventListener('scrollend', onScrollEnd);
            window.tableKeyboardScrollEnded = true;
          };
          element.addEventListener('scrollend', onScrollEnd);
        });
        await region.press('ArrowRight');
        await waitForAsync(page, () => window.tableKeyboardScrollEnded);
        const horizontal = await region.evaluate((element) => {
          const firstCell = element.querySelector('tbody td');
          element.scrollTop = 150;
          element.scrollLeft = 0;
          const start = firstCell.getBoundingClientRect().left;
          element.scrollLeft = 120;
          return {
            cellShift: start - firstCell.getBoundingClientRect().left,
            top: element.scrollTop,
            left: element.scrollLeft,
          };
        });
        assert.deepEqual([horizontal.top, horizontal.left], [150, 120]);
        assert.ok(
          Math.abs(horizontal.cellShift - horizontal.left) < 2,
          'The first column scrolls with the table.',
        );
        await cues(0, 1, 1);
        await region.evaluate((element) => (element.scrollLeft = element.scrollWidth));
        await cues(0, 1, 0);
        await region.evaluate((element) => (element.scrollLeft = 120));
        await cues(0, 1, 1);
      }
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );
      await page.screenshot({
        path: `test-results/agent-table/${theme}-${width}.png`,
        fullPage: true,
      });
    }
  }
  const retained = await region.evaluate((element) => {
    element.scrollTop = 240;
    element.scrollLeft = 80;
    window.retainedTable = element;
    return [element.scrollTop, element.scrollLeft];
  });
  await page.evaluate(() => window.setVisible(false));
  const hiddenArticle = page.locator('article[hidden]');
  await hiddenArticle.waitFor({ state: 'attached' });
  await hiddenArticle.waitFor({ state: 'hidden' });
  const hiddenLatest = longTable + '\n| R61 | 61 kΩ | 24 V | 1 A | 1% | Added while hidden |';
  const hiddenReply = hiddenLatest + '\n\n' + secondTable;
  await setReply(hiddenReply);
  await waitForAsync(page, (text) => window.reply === text, hiddenReply);
  await page.evaluate(() => window.setVisible(true));
  await region.getByRole('cell', { name: 'R61', exact: true }).waitFor({ state: 'attached' });
  assert.equal(
    await page.evaluate(() => window.retainedTable === document.querySelector('.message-table')),
    true,
  );
  assert.deepEqual(
    await region.evaluate((element) => [element.scrollTop, element.scrollLeft]),
    retained,
  );
  await setReply('| Part | Value |\n| --- | --- |\n| R1 | 1 kΩ |');
  await waitForAsync(page, () => {
    const element = document.querySelector('.message-table');
    return element.scrollHeight === element.clientHeight && element.clientHeight < 120;
  });
  assert.deepEqual(errors, []);
  console.log(
    'Agent tables passed: formulas/alignment, keyboard scrolling, streaming/hidden identity, sticky headers and bounded responsive scrolling.',
  );
} finally {
  await browser.close();
}
