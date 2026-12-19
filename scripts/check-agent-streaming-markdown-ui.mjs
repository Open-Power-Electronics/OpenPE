// Controlled 40 ms text updates through the lazy reply component, without a service or provider.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

function section(index) {
  const code = Array.from({ length: 32 }, (_, i) => `R${i + 1} out tap_${i + 1} ${i + 10}k`).join(
    '\n',
  );
  const rows = Array.from(
    { length: 64 },
    (_, i) =>
      `| R${i + 1} | ${i + 10} kOhm | ${i + 1} mA | Feedback divider, test point ${i + 1} |`,
  ).join('\n');
  const notes = Array.from(
    { length: 24 },
    (_, i) =>
      `**Test ${i + 1}.** Sweep the load from 0.1 A to 2 A and measure the average output voltage at the terminals. Record the peak ripple across the output capacitor. Keep the input at 12 V and repeat with the probe at the load.`,
  ).join('\n\n');
  return [
    `## Output stage ${index}`,
    `Use the [test procedure][bench] and record the measurement bandwidth.[^scope]`,
    '```spice\n' + code + '\n```',
    '$$\nV_{out} = D V_{in}\n$$',
    '| Part | Value | Current | Notes |\n| --- | ---: | ---: | --- |\n' + rows,
    notes,
    '```text\n' + code + '\n```',
    '$$\n\\Delta I_L = \\frac{(V_{in}-V_{out})D}{L f_s}\n$$',
    '| Part | Value | Current | Notes |\n| --- | ---: | ---: | --- |\n' + rows,
    notes,
  ].join('\n\n');
}

const sizes = [1, 5, 20];
const corpus = sizes.map((count) =>
  [
    ...Array.from({ length: count }, (_, i) => section(i + 1)),
    '[bench]: https://example.com/bench',
    '[^scope]: 20 MHz bandwidth limit.',
  ].join('\n\n'),
);

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import { createRoot } from 'react-dom/client';
      import { flushSync } from 'react-dom';
      import Response from './components/AgentResponse';
      const root = createRoot(document.getElementById('root'));
      window.reply = (text, streaming = true, active = true, key = 'reply') =>
        flushSync(() => root.render(
          <article className="message assistant" hidden={!active}>
            <Response key={key} text={text} active={active} streaming={streaming}/>
          </article>
        ));
      window.reply('**Ready**', false, true, 'warmup');
    `,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  // Observe the input of the real remark parser (including math normalization).
  // Recording is enabled only for the small incremental and hidden checks below.
  plugins: [
    {
      name: 'observe-markdown-input',
      setup(builder) {
        builder.onResolve({ filter: /^remark-parse$/ }, ({ namespace }) =>
          namespace === 'observer' ? undefined : { path: 'remark-parse', namespace: 'observer' },
        );
        builder.onLoad({ filter: /.*/, namespace: 'observer' }, () => ({
          resolveDir: process.cwd(),
          contents: `
            import remarkParse from 'remark-parse';
            export default function observe(...args) {
              remarkParse.apply(this, args);
              const parse = this.parser;
              this.parser = (source, file) => {
                window.parsed?.push(source);
                return parse(source, file);
              };
            }
          `,
        }));
      },
    },
  ],
  define: { 'process.env.NODE_ENV': '"production"' },
});

const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 620, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (/^\/fonts\/[A-Za-z0-9_-]+\.woff2$/.test(pathname))
      return route.fulfill({ body: await readFile('node_modules/katex/dist' + pathname) });
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<main class="chat-panel"><div id="root"></div></main>',
      });
    return route.abort();
  });
  await page.goto('http://localhost/');
  for (const file of [
    'node_modules/katex/dist/katex.min.css',
    'app/globals.css',
    'app/workspace.css',
  ])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({
    content:
      'html,body{height:auto;overflow:auto}.chat-panel{width:100%;padding:20px}.message.assistant[hidden]{display:none}',
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.locator('.agent-markdown strong').waitFor();
  await page.evaluate(async (text) => {
    window.reply(text, true, true, 'warmup');
    await document.fonts.ready;
    // useId is mount-specific. Preserve the relationships between controls,
    // descriptions, footnotes and their targets when comparing distinct mounts.
    window.snapshot = () => {
      const copy = document.querySelector('.agent-markdown').cloneNode(true);
      const ids = new Map();
      for (const element of copy.querySelectorAll('[id]')) {
        if (ids.has(element.id)) throw new Error('Duplicate id ' + element.id);
        ids.set(element.id, 'target-' + ids.size);
        element.id = ids.get(element.id);
      }
      for (const attr of ['aria-controls', 'aria-describedby', 'href']) {
        for (const element of copy.querySelectorAll('[' + attr + ']')) {
          const value = element.getAttribute(attr);
          if (attr === 'href' && !value.startsWith('#')) continue;
          const id = value.replace(/^#/, '');
          if (!ids.has(id)) throw new Error('Missing target ' + id);
          element.setAttribute(attr, (attr === 'href' ? '#' : '') + ids.get(id));
        }
      }
      return copy;
    };
  }, corpus[0]);

  const results = [];
  for (const text of corpus) {
    const result = await page.evaluate(async (text) => {
      const batch = 2048; // All corpus text is ASCII.
      const times = [];
      const retained = new Map();
      const changed = new Set();
      const key = text.length;
      // Unmount the previous sample before starting this one.
      window.reply('', true, true, key);
      document.getElementById('root').offsetHeight;
      const checkNodes = () => {
        for (const selector of ['p', 'table', '.agent-code-block', 'pre', '.agent-math-scroll']) {
          const nodes = [...document.querySelectorAll('.agent-markdown ' + selector)];
          const previous = retained.get(selector) ?? [];
          if (previous.some((node, index) => node !== nodes[index])) changed.add(selector);
          if (nodes.length && !nodes.at(-1).closest('.agent-markdown > *').nextElementSibling)
            nodes.pop();
          if (nodes.length) retained.set(selector, nodes);
        }
      };
      for (let end = batch; end < text.length + batch; end += batch) {
        const prefix = text.slice(0, end);
        const start = performance.now();
        window.reply(prefix, true, true, key);
        // Include synchronous style and layout. Timer waits and identity checks are outside the sample.
        document.getElementById('root').offsetHeight;
        times.push(performance.now() - start);
        checkNodes();
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, 40 - (performance.now() - start))),
        );
      }
      const start = performance.now();
      window.reply(text, false, true, key);
      document.getElementById('root').offsetHeight;
      const finishMs = performance.now() - start;
      checkNodes();
      const final = window.snapshot();
      window.reply(text, false, true, 'one-shot');
      const sorted = times.toSorted((a, b) => a - b);
      const median = (values) =>
        (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
      return {
        bytes: text.length,
        batches: times.length,
        median: median(sorted),
        lastFiveMedian: median(times.slice(-5).sort((a, b) => a - b)),
        mean: times.reduce((a, b) => a + b) / times.length,
        p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
        finishMs,
        equivalent: final.isEqualNode(window.snapshot()),
        citations: final.querySelectorAll('[data-footnote-ref]').length,
        links: final.querySelectorAll('a[href="https://example.com/bench"]').length,
        tracked: Object.fromEntries(
          [...retained].map(([selector, nodes]) => [selector, nodes.length]),
        ),
        changed: [...changed],
        ms: times.map((n) => +n.toFixed(2)),
      };
    }, text);
    console.log(
      JSON.stringify(result, (_, value) => (typeof value === 'number' ? +value.toFixed(2) : value)),
    );
    results.push(result);
  }
  assert.deepEqual(errors, []);
  for (const [index, result] of results.entries()) {
    const count = sizes[index];
    assert.equal(result.equivalent, true, 'Streamed and one-shot DOM trees must match.');
    assert.equal(result.citations, count);
    assert.equal(result.links, count);
    assert.equal(Object.keys(result.tracked).length, 5);
    assert.equal(result.tracked.table, count * 2);
    assert.equal(result.tracked.pre, count * 2);
    assert.deepEqual(result.changed, []);
  }
  const ratio = results.at(-1).median / results[0].median;
  assert.ok(ratio <= 3, `Median batch cost grew by ${ratio.toFixed(2)}x (limit 3x).`);

  const header =
    '## Buck converter\n\nAt 12 V input, the ideal duty cycle is **0.5**.\n\n| Part | Value |';
  const table = header + '\n| --- | ---: |\n| L1 | 100 µH |\n| C1 | 22 µF |';
  const code = table + '\n\n```spice\nL1 sw out 100u\n\nC1 out 0 22u\n```';
  const formula = code + '\n\n$$\nV_{out} = D V_{in} = 6\\,\\mathrm{V}\n$$';
  const update = (text, streaming = true, active = true) =>
    page.evaluate(
      ([text, streaming, active]) => window.reply(text, streaming, active),
      [text, streaming, active],
    );
  for (const fragment of [header, header + '\n| --', table.slice(0, -4), table])
    await update(fragment);
  assert.equal(await page.locator('td').last().textContent(), '22 µF');
  await page.evaluate(() => {
    window.table = document.querySelector('table');
  });
  for (const fragment of [code.slice(0, -14), code.slice(0, -1), code]) await update(fragment);
  assert.equal(await page.locator('pre').textContent(), 'L1 sw out 100u\n\nC1 out 0 22u\n');
  await page.evaluate(() => {
    window.reader = document.querySelector('pre');
  });
  for (const fragment of [formula.slice(0, -18), formula.slice(0, -1), formula])
    await update(fragment);
  assert.equal(
    await page.locator('.agent-math-scroll annotation').textContent(),
    'V_{out} = D V_{in} = 6\\,\\mathrm{V}',
  );
  const live = formula + '\n\nNext, check the inductor ripple.';
  await update(live);
  const extended = live + ' Use \\(L_1\\).';
  await page.evaluate(() => {
    window.parsed = [];
  });
  await update(extended);
  const parsed = await page.evaluate(() => window.parsed);
  assert.ok(
    parsed.length > 0 && parsed.every((source) => source.startsWith('Next,')),
    'Closed prose, code, tables and formulas must not reach either parser again.',
  );
  await page.evaluate(() => document.fonts.ready);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.locator('main').screenshot({
      path: join(
        process.env.OPENPE_SCREENSHOT_DIR || 'test-results/agent-streaming-markdown',
        'streaming-blocks-' + theme + '.png',
      ),
    });
  }
  const wrap = page.getByRole('button', { name: 'Wrap code', exact: true });
  await wrap.focus();
  await wrap.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal(await wrap.getAttribute('aria-pressed'), 'false');
  await wrap.press('Enter');
  assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
  const long =
    extended + '\n\n~~~text\n' + 'Measure at the load terminals.\n'.repeat(60) + '~~~\n\nNotes.';
  await update(long);
  await page.getByRole('button', { name: 'Collapse code' }).first().press('Space');
  await page.evaluate(() => {
    window.second = document.querySelectorAll('pre')[1];
    window.second.scrollTop = window.second.scrollHeight / 2;
    window.offset = window.second.scrollTop;
    const input = document.createElement('input');
    document.body.append(input);
    input.focus({ preventScroll: true });
    window.draft = input;
    window.parsed = [];
  });
  const latest = long + '\n\n**Updated while hidden**';
  await update(latest, true, false);
  assert.equal(await page.getByText('Updated while hidden').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.parsed), []);
  await update(latest);
  assert.equal(await page.getByText('Updated while hidden').count(), 1);
  await page.evaluate(() => {
    window.parsed = [];
  });
  await update(latest + '\n\nDone.', false, false);
  assert.equal(await page.getByText('Done.').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.parsed), []);
  await update(latest + '\n\nDone.', false);
  assert.equal(await page.getByText('Done.').count(), 1);
  assert.equal(await wrap.first().getAttribute('aria-pressed'), 'true');
  assert.ok(
    await page.evaluate(
      () =>
        window.table === document.querySelector('table') &&
        window.reader === document.querySelector('pre') &&
        window.reader.hidden &&
        window.second === document.querySelectorAll('pre')[1] &&
        window.offset > 0 &&
        window.second.scrollTop === window.offset &&
        document.activeElement === window.draft,
    ),
  );
  assert.deepEqual(errors, []);
  // A replacement can discard the entire cached prefix. Exercise a display
  // formula whose opening delimiter spans a blank line and a changing tail.
  const replacement = 'Replacement.\r\n\r\n\\[Q_1\n\n= D\\]';
  for (let i = 1; i <= replacement.length; i++) await update(replacement.slice(0, i));
  assert.equal(await page.locator('.agent-math-scroll annotation').textContent(), 'Q_1\n\n= D');
  assert.equal(await page.locator('pre, table').count(), 0);
  const notes = replacement + '\n\nMeasured.[^a]\n\n[^a]: At 12 V.\n\nNext.';
  await update(notes);
  const complete = notes + ' More.[^b]\n\n[^b]: At 24 V.';
  await update(complete);
  assert.equal(await page.locator('.footnotes').count(), 1);
  await update(complete, false);
  assert.equal(await page.locator('.footnotes li').count(), 2);
  assert.ok(
    await page.evaluate((text) => {
      const final = window.snapshot();
      window.reply(text, false, true, 'complete');
      return final.isEqualNode(window.snapshot());
    }, complete),
  );
  assert.deepEqual(errors, []);
  console.log(`Streaming Markdown passed. Median batch cost ratio ${ratio.toFixed(2)}x.`);
} finally {
  await browser.close();
}
