// Actual retained work/history/Markdown; no Electron, providers, host writes or design files.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';
      import Process from './components/agent/AgentProcess';import ToolList from './components/agent/AgentToolList';
      import Tool from './components/agent/AgentToolCall';import Response from './components/agent/AgentResponse';
      const code='R1 '+ 'feedback_'.repeat(80)+' 0 1k\\n'+'C1 out 0 10u\\n'.repeat(60);
      const text='Checking the circuit.\\n\\n'+'Working notes.\\n\\n'.repeat(20)+'\u0060\u0060\u0060spice\\n'+code+'\u0060\u0060\u0060';
      function Fixture(){const[count,setCount]=useState(12),[version,setVersion]=useState(0),[expandedResult,setExpandedResult]=useState(false),[visible,setVisible]=useState(true),[running,setRunning]=useState(false),[deliveryError,setDeliveryError]=useState(false);
        window.addTool=()=>setCount(value=>value+1);window.updateResult=()=>setVersion(value=>value+1);window.growResult=()=>setExpandedResult(true);window.setVisible=setVisible;window.setRunning=setRunning;window.showDeliveryError=()=>setDeliveryError(true);
        return <><section hidden={!visible}><Process running={running} visible={visible} hasWork renderWork={(live)=><>
          <Response text={text} active={visible}/>
          <ToolList live={live} latestCallId={'tool-'+(count-1)}>{Array.from({length:count},(_,index)=><Tool key={index} activity={{
            id:'tool-'+index,messageId:'retained',tool:'openpe_query',name:'project.inspect.'+index,status:'completed',
            arguments:{text:index===0?JSON.stringify({name:'project.inspect',include:false,input:{limit:3}}):'Captured argument line\\n'.repeat(40),truncated:false},
            result:{text:index===0?JSON.stringify({warnings:['<img src=literal>'],count:1}):'Result '+version+'\\n'+'Read-only observation\\n'.repeat(expandedResult?40:1),truncated:index===0}}}/>)}</ToolList>
        </>}/>{deliveryError&&<Tool activity={{id:'delivery',messageId:'retained',tool:'openpe_query',name:'project.inspect.delivery',status:'completed',arguments:{text:'{}',truncated:false},result:{text:'<img alt="literal">',truncated:false},deliveryError:'Result delivery failed: disconnected.\\n'+'Retained Ω and <script>literal</script>.\\n'.repeat(40)}}/>}</section><textarea aria-label="Outside draft" defaultValue="Keep this draft"/></>}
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
      'html,body{height:auto;overflow:auto}.chat-panel{width:100%;max-width:640px;padding:16px;margin:auto}',
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const work = page.locator('.agent-process');
  const workSummary = work.locator(':scope > summary');
  const workBody = work.locator('.agent-process-body');
  const history = work.locator('.agent-tool-history');
  const historySummary = history.locator(':scope > summary');
  const list = history.locator('.agent-tool-history-body');
  const code = work.getByLabel('spice code', { exact: true });
  const wrap = work.getByRole('button', { name: 'Wrap code', exact: true });
  const draft = page.getByRole('textbox', { name: 'Outside draft', exact: true });
  await workSummary.waitFor();
  assert.equal(await workBody.count(), 0, 'Unvisited completed work stays lazy.');
  assert.equal(await wrap.count(), 0);
  await workSummary.focus();
  await workSummary.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal(await work.evaluate((element) => element.open), false);
  await work.evaluate((element) => {
    element.open = true;
  });
  await workSummary.click();
  assert.equal(
    await work.evaluate((element) => element.open),
    false,
    'One activation closes work opened by the browser, without a second click.',
  );
  await work.evaluate((element) => {
    element.open = true;
  });
  await wrap.waitFor();
  await work.evaluate((element) => {
    element.open = false;
  });
  await workSummary.press('Enter');
  await wrap.waitFor();
  assert.equal(await list.count(), 0, 'Unvisited tool bodies stay lazy after opening work.');
  await wrap.click();
  await code.evaluate((element) => {
    element.scrollTop = 120;
  });
  await history.evaluate((element) => {
    element.open = true;
  });
  await historySummary.click();
  assert.equal(
    await history.evaluate((element) => element.open),
    false,
    'One activation closes history opened by the browser.',
  );
  await history.evaluate((element) => {
    element.open = true;
  });
  await list.waitFor();
  await history.evaluate((element) => {
    element.open = false;
    element.open = true;
    element.open = false;
  });
  await historySummary.press('Enter');
  await historySummary.press('Tab');
  const firstTool = list.locator('.agent-tool-call > details > summary').first();
  assert.ok(await firstTool.evaluate((element) => element === document.activeElement));
  assert.ok((await firstTool.boundingBox()).x > (await historySummary.boundingBox()).x);
  await firstTool.press('Enter');
  const structuredArgs = list.getByRole('region', { name: 'project.inspect.0 arguments', exact: true });
  const structuredResult = list.getByRole('region', { name: 'project.inspect.0 result', exact: true });
  await structuredArgs.getByText('project.inspect', { exact: true }).waitFor();
  await structuredArgs.getByText('false', { exact: true }).waitFor();
  await structuredArgs.getByText('limit', { exact: true }).waitFor();
  await structuredResult.getByText('<img src=literal>', { exact: true }).waitFor();
  assert.equal(await structuredResult.locator('img').count(), 0);
  const resultHeading = structuredResult.locator('..').locator('.tool-preview-title');
  assert.equal(await resultHeading.locator('span').first().textContent(), 'Results');
  assert.equal(await resultHeading.getByText('Preview truncated', { exact: true }).count(), 1);
  assert.equal(await structuredArgs.locator('..').getByText('Preview truncated').count(), 0);
  assert.equal(await list.locator('.tool-preview :is(button, summary)').count(), 0);
  await firstTool.press('Enter');
  const assertFullHistory = async (count, rowsContainer = list) => {
    const layout = await rowsContainer.evaluate((element) => {
      const rows = [...element.querySelectorAll('.agent-tool-call')];
      const bounds = element.getBoundingClientRect();
      const work = element.closest('.agent-process-body');
      return {
        count: rows.length,
        full: rows.every((row) => {
          const box = row.getBoundingClientRect();
          return box.height > 0 && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1;
        }),
        listOverflow: getComputedStyle(element).overflowY,
        workOverflow: getComputedStyle(work).overflowY,
      };
    });
    assert.deepEqual(layout, { count, full: true, listOverflow: 'visible', workOverflow: 'visible' });
  };
  await assertFullHistory(12);
  const row = list.locator('.agent-tool-call > details').last();
  await row.locator(':scope > summary').click();
  const args = row.getByLabel('project.inspect.11 arguments', { exact: true });
  await args.evaluate((element) => {
    element.scrollTop = 70;
  });
  assert.equal(await args.textContent(), 'Captured argument line\n'.repeat(40));
  assert.equal(await row.getByRole('button', { name: /^Copy / }).count(), 0);
  const result = row.getByLabel('project.inspect.11 result', { exact: true });
  assert.equal(await result.textContent(), 'Result 0\nRead-only observation\n');
  await result.evaluate((element) => element.focus({ preventScroll: true }));
  await page.evaluate(() => window.growResult());
  await waitForAsync(page, () => {
    const result = document.querySelector(
      '.agent-tool-call:last-child .tool-preview:last-child pre',
    );
    return result.scrollHeight > result.clientHeight;
  });
  assert.equal(await args.evaluate((element) => element.scrollTop), 70);
  assert.equal(await result.textContent(), 'Result 0\n' + 'Read-only observation\n'.repeat(40));
  assert.equal(await result.evaluate((element) => element === document.activeElement), true);
  await assertFullHistory(12);
  await list.evaluate((element) => {
    window.retainedHistory = element;
  });
  await historySummary.click();
  assert.equal(await list.isVisible(), false);
  assert.equal(await list.count(), 1);
  await historySummary.press('Tab');
  assert.equal(
    await draft.evaluate((element) => element === document.activeElement),
    true,
    'Collapsed retained controls are excluded from keyboard navigation.',
  );
  await historySummary.click();
  assert.equal(
    await page.evaluate(
      () => window.retainedHistory === document.querySelector('.agent-tool-history-body'),
    ),
    true,
  );
  assert.equal(await row.evaluate((element) => element.open), true);
  assert.equal(await args.evaluate((element) => element.scrollTop), 70);

  const workTop = await workBody.evaluate((element) => {
    window.retainedWork = element;
    return element.scrollTop;
  });
  await workSummary.click();
  assert.equal(await workBody.isVisible(), false);
  await workSummary.press('Tab');
  assert.equal(await draft.evaluate((element) => element === document.activeElement), true);
  await draft.evaluate((element) => element.setSelectionRange(2, 6));
  await page.evaluate(() => window.updateResult());
  await waitForAsync(page, () =>
    document.querySelector('[aria-label="project.inspect.11 result"]').textContent.includes('Result 1'),
  );
  assert.equal(await draft.evaluate((element) => element === document.activeElement), true);
  await workSummary.click();
  assert.equal(
    await page.evaluate(
      () => window.retainedWork === document.querySelector('.agent-process-body'),
    ),
    true,
  );
  assert.equal(await history.evaluate((element) => element.open), true);
  assert.equal(await row.evaluate((element) => element.open), true);
  assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
  assert.equal(await code.evaluate((element) => element.scrollTop), 120);
  assert.equal(await workBody.evaluate((element) => element.scrollTop), workTop);

  // New calls fold history and retain the summary and inspected row.
  await row.locator(':scope > summary').focus();
  await page.evaluate(() => window.addTool());
  await historySummary.getByText('13 tool calls', { exact: true }).waitFor();
  assert.equal(await history.evaluate((element) => element.open), false);
  assert.equal(
    await historySummary.evaluate((element) => element === document.activeElement),
    true,
  );
  await historySummary.press('Enter');
  await assertFullHistory(13);
  assert.equal(await row.first().evaluate((element) => element.open), false);
  assert.equal(
    await list
      .locator('.agent-tool-call > details')
      .nth(11)
      .evaluate((element) => element.open),
    true,
    'Previously inspected arguments remain expanded even as new calls arrive.',
  );
  await history.evaluate((element) => {
    element.open = false;
    element.open = true;
    window.addTool();
  });
  await historySummary.getByText('14 tool calls', { exact: true }).waitFor();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await history.evaluate((element) => element.open),
    false,
    'A queued native toggle cannot reopen history folded by a newer tool call.',
  );
  await historySummary.click();
  await assertFullHistory(14);
  await firstTool.evaluate((element) => element.focus({ preventScroll: true }));
  await page.evaluate(() => window.addTool());
  await historySummary.getByText('15 tool calls', { exact: true }).waitFor();
  assert.equal(await history.evaluate((element) => element.open), false);
  assert.equal(
    await historySummary.evaluate((element) => element === document.activeElement),
    true,
  );
  await historySummary.press('Enter');
  await assertFullHistory(15);
  await draft.focus();
  await page.evaluate(() => window.setVisible(false));
  await page.locator('section[hidden]').waitFor({ state: 'attached' });
  await page.evaluate(() => window.updateResult());
  await page.evaluate(() => window.setVisible(true));
  await workSummary.waitFor();
  assert.equal(await draft.evaluate((element) => element === document.activeElement), true);
  assert.equal(await draft.inputValue(), 'Keep this draft');
  assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.setViewportSize({ width: 328, height: 900 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );
    await historySummary.focus();
    await historySummary.press('Tab');
    assert.ok(await firstTool.evaluate((element) => element === document.activeElement));
    await work.screenshot({ path: `${uiOutput}/${theme}-328.png` });
  }
  await page.evaluate(() => window.setRunning(true));
  await page.locator('.agent-process[data-running]').waitFor();
  const liveList = work.locator('.agent-tool-list[data-live]');
  const liveBatch = liveList.locator('.agent-tool-history');
  assert.equal(await liveBatch.evaluate((element) => element.open), false);
  assert.equal(await liveList.locator('.agent-tool-call').count(), 0);
  await liveBatch.locator(':scope > summary').press('Enter');
  await assertFullHistory(15, liveList.locator('.agent-tool-history-body'));
  const liveRow = liveList.locator('.agent-tool-call > details').nth(11);
  await liveRow.locator(':scope > summary').dispatchEvent('keydown', {
    key: 'Enter',
    keyCode: 229,
    isComposing: true,
  });
  assert.equal(await liveRow.evaluate((element) => element.open), false);
  await liveRow.locator(':scope > summary').click();
  const liveArguments = liveRow.getByRole('group', {
    name: 'project.inspect.11 arguments details',
    exact: true,
  });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--font-step', '4px');
  });
  const liveReader = liveArguments.locator('pre');
  await liveRow.locator(':scope > summary').press('Tab');
  assert.ok(await liveReader.evaluate((element) => element === document.activeElement));
  assert.equal(
    await liveArguments.getByText('Arguments', { exact: true }).evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    }),
    1,
    'The Arguments heading fits on one line at the narrow large font size.',
  );
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await liveReader.focus();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );
    await liveRow.screenshot({ path: `${uiOutput}/arguments-${theme}-328.png` });
  }
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--font-step');
    window.setRunning(false);
  });
  await workSummary.waitFor();
  await workSummary.press('Enter');
  await workSummary.press('Tab');
  assert.equal(
    await workBody.evaluate((element) => element === document.activeElement),
    true,
    'Immediate Enter then Tab reaches a freshly mounted completed-work reading region.',
  );
  await page.evaluate(() => window.showDeliveryError());
  await page.locator('[data-tool-delivery-error] > details > summary').press('Enter');
  const deliveryDiagnostic = page.getByRole('region', {
    name: 'Result delivery error',
    exact: true,
  });
  await deliveryDiagnostic.waitFor();
  assert.equal(await deliveryDiagnostic.locator('script').count(), 0);
  const literalResult = page.getByLabel('project.inspect.delivery result', { exact: true });
  assert.equal(await literalResult.textContent(), '<img alt="literal">');
  assert.equal(await literalResult.locator('img').count(), 0);
  assert.equal(
    await deliveryDiagnostic.textContent(),
    'Result delivery failed: disconnected.\n' +
      'Retained Ω and <script>literal</script>.\n'.repeat(40),
  );
  assert.equal(await page.getByRole('button', { name: /^Copy / }).count(), 0);
  await deliveryDiagnostic.press('End');
  assert.equal(
    await deliveryDiagnostic.evaluate((element) =>
      element.closest('.agent-tool-call').getAttribute('data-tool-status'),
    ),
    'completed',
    'Reading the delivery diagnostic keeps the completed host execution outcome.',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Agent history passed: full batches, keyboard/IME, retained disclosures and result readers, hidden controls and new-call focus.',
  );
} finally {
  await browser.close();
}
