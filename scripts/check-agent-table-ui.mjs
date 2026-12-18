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
  const tables = page.getByRole('table', { name: 'Response table', exact: true });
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
      const bounds = await region.evaluate((element) => {
        const cells = [...element.querySelectorAll('th, td')];
        const allTextFits = cells.every((cell) => {
          const bounds = cell.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(cell);
          return Array.from(range.getClientRects()).every(
            (line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1,
          );
        });
        const style = getComputedStyle(element);
        return {
          height: element.clientHeight,
          width: element.clientWidth,
          containingWidth: element.parentElement.clientWidth,
          allTextFits,
          scrolls: /auto|scroll/.test(style.overflowX) || /auto|scroll/.test(style.overflowY),
        };
      });
      assert.ok(bounds.height > 360, 'The complete table is laid out in the reply.');
      assert.ok(bounds.width <= bounds.containingWidth + 1, 'The table fits the reply.');
      assert.equal(bounds.scrolls, false);
      assert.equal(bounds.allTextFits, true, 'Long text wraps inside the cells.');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({
        path: `test-results/agent-table/${theme}-${width}.png`,
        fullPage: true,
      });
    }
  }
  await region.evaluate((element) => { window.retainedTable = element; });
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
  await setReply([
    '| 范围 | 说明 |',
    '| --- | --- |',
    '| 原理图 | 查看主图和子图，查找并放置符号，修改元件参数，整理连线和标注。 |',
    '| 数据手册与工程文件 | 查阅器件手册和图表，查询记录，查看版本历史并导出相关工程文件。 |',
  ].join('\n'));
  await region.getByRole('columnheader', { name: '说明', exact: true }).waitFor();
  for (const width of [760, 328]) {
    await page.setViewportSize({ width, height: 900 });
    const [label, description] = await region.getByRole('columnheader').evaluateAll((headers) =>
      headers.map((header) => header.getBoundingClientRect().width),
    );
    assert.ok(label < description * 0.75, 'The explanation column receives the majority of the width.');
  }
  await setReply('| Part | Value |\n| --- | --- |\n| R1 | 1 kΩ |');
  await waitForAsync(page, () => {
    const element = document.querySelector('.message-table');
    return element.scrollHeight === element.clientHeight && element.clientHeight < 120;
  });
  assert.deepEqual(errors, []);
  console.log(
    'Agent tables passed: formulas and alignment, streaming and hidden identity, and full-width wrapping without nested scrolling.',
  );
} finally {
  await browser.close();
}
