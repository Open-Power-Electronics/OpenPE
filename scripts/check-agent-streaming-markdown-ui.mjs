// Controlled 40 ms text updates through the lazy reply component, without a service or provider.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createEventNormalizer } from '../server/agent-events.mjs';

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
  for (const init of [{ isComposing: true, keyCode: 13 }, { keyCode: 229 }]) {
    assert.ok(
      await wrap.evaluate((button, init) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          ...init,
        });
        button.dispatchEvent(event);
        return event.defaultPrevented;
      }, init),
    );
  }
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
  // Type a display formula across a blank line one character at a time.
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
  await checkStreamBoundaries(page, wrap);
  assert.deepEqual(errors, []);
  console.log(`Streaming Markdown passed. Median batch cost ratio ${ratio.toFixed(2)}x.`);
} finally {
  await browser.close();
}

async function checkList(page, wrap, start, item, indent, tail) {
  const text = await page.evaluate(
    ({ start, item, indent }) => {
      window.reply(start, true, true, start);
      const blocks = '| Part | Value |\n| --- | --- |\n| L2 | 5 uH |\n\n~~~spice\nL2 out 0 5u\n~~~';
      const text = start + item + '\n\n' + blocks.replace(/^./gm, indent + '$&');
      window.reply(text, true, true, start);
      return text;
    },
    { start, item, indent },
  );
  await wrap.last().press('Enter');
  return page.evaluate(
    ({ start, text, tail }) => {
      const root = document.querySelector('.agent-markdown');
      const table = root.querySelector('table');
      const reader = [...root.querySelectorAll('pre')].at(-1);
      const states = [];
      function record() {
        const lists = [...root.querySelectorAll(':scope > ol, :scope > ul')];
        states.push({
          lists: lists.map((list) => [list.localName, list.start ?? null, list.children.length]),
          parent: root.querySelector('table').parentElement.localName,
          retained:
            table === root.querySelector('table') &&
            reader === [...root.querySelectorAll('pre')].at(-1),
          wrap: [...root.querySelectorAll('[aria-label="Wrap code"]')]
            .at(-1)
            .getAttribute('aria-pressed'),
        });
      }
      record();
      if (tail) {
        text += tail;
        window.reply(text, true, true, start);
        record();
      }
      const summary = text + '\n\nSummary.';
      window.reply(summary, true, true, start);
      record();
      window.reply(summary, false, true, start);
      record();
      return states;
    },
    { start, text, tail },
  );
}

async function checkQuotedCode(page, wrap, addFence) {
  const key = addFence ? 'quote-fence' : 'quote-summary';
  const start = '> ## Values\n    R2\n    C2';
  const text = start + (addFence ? '\n\n~~~spice\nR1 out 0 100\n~~~\n\nEnd.' : '\n\nSummary.');
  const states = await page.evaluate(
    ({ key, start, text }) => {
      window.reply(start, true, true, key);
      const initial = [...document.querySelectorAll('pre')];
      window.codeState = () => {
        const readers = [...document.querySelectorAll('pre')];
        return {
          code: readers.map((node) => node.textContent),
          retained: initial.every((node, index) => node === readers[index]),
          wrapped: readers.map((node) => node.dataset.wrap === 'true'),
        };
      };
      const first = window.codeState();
      window.reply(text, true, true, key);
      const next = window.codeState();
      window.spiceReader = document.querySelector('pre[aria-label="spice code"]');
      return [first, next];
    },
    { key, start, text },
  );
  if (addFence) await wrap.last().click();
  const end = await page.evaluate(
    ({ key, text, addFence }) => {
      const before = window.codeState();
      window.reply(text + (addFence ? ' Check.' : ''), false, true, key);
      return {
        before,
        final: window.codeState(),
        sameFence: window.spiceReader === document.querySelector('pre[aria-label="spice code"]'),
      };
    },
    { key, text, addFence },
  );
  return { states, ...end };
}

async function checkStreamBoundaries(page, wrap) {
  const ordered = await checkList(
    page,
    wrap,
    '1. Check L1.\n\n1',
    '. Check L2.',
    '   ',
    '\n\n1. Check L3.',
  );
  const unordered = await checkList(page, wrap, '* Check L1.\n\n* **', 'Check L2.**', '  ');
  const indented = await checkList(
    page,
    wrap,
    'Output.\n\n    R1 out 0 5k\n\n2',
    '. Check L2.',
    '   ',
  );

  const links = await page.evaluate(() => {
    const prefix = 'See [manual][m].\n\nNotes.';
    const definition = '\n\n[m]: https://example.org/';
    return ['A', 'AB.pdf', 'NEW.pdf', '', 'final.pdf'].map((target, index) => {
      window.reply(prefix + (target && definition + target), index < 4, true, 'links');
      return document.querySelector('.agent-markdown a')?.getAttribute('href') ?? null;
    });
  });

  const manual = 'https://example.org/manual.pdf';
  const targets = await page.evaluate((url) => {
    const start = '[doc]: ' + url + '\n\nNotes.\n\nSee [' + url + '][doc].';
    const more = start + ' More.';
    const end = more + '\n\nDone.';
    return [start, more, end, end].map((text, i) => {
      window.reply(text, i < 3, true, 'manual');
      const root = document.querySelector('.agent-markdown');
      return {
        links: [...root.querySelectorAll('a')].map((a) => a.getAttribute('href')),
        prose: root.querySelectorAll('p')[1]?.textContent,
      };
    });
  }, manual);
  const summary = await checkQuotedCode(page, wrap, false);
  const fence = await checkQuotedCode(page, wrap, true);
  const tables = await page.evaluate(() => {
    const start = '- | R | V |\n  |---|---|\n  | R1 | 5 |\n| L | I |\n|';
    const end = start + '---|---|\n| L1 | 1 |\n\n| C | V |\n|---|---|\n| C1 | 6 |\n\nDone.';
    const saved = new Map();
    return [start, end, end].map((text, i) => {
      window.reply(text, i < 2, true, 'list-table');
      const root = document.querySelector('.agent-markdown');
      return {
        order: [...root.children].map((node) => node.localName),
        prose: root.querySelector(':scope > p')?.textContent,
        tables: [...root.querySelectorAll('table')].map((table) => {
          const part = table.querySelector('td').textContent;
          if (!saved.has(part)) saved.set(part, table);
          return {
            parent: table.parentElement.localName,
            cells: [...table.querySelectorAll('th, td')].map((cell) => cell.textContent),
            retained: saved.get(part) === table,
          };
        }),
      };
    });
  });

  const paragraphs = await page.evaluate(() => {
    const text = 'Voltage: \\(V_1\n\n= D\\)';
    return [text, text + ' V', text + ' V\n\nNext.'].map((source) => {
      window.reply(source, true, true, 'inline');
      return [...document.querySelectorAll('.agent-markdown p')].map((node) => node.textContent);
    });
  });

  const aligned = '\\begin{aligned}a&=b \\\\[1ex]\n\nc&=d \\end{aligned}';
  const formulas = await page.evaluate(() => {
    const start = 'Voltage:\n\n\\[\n\\begin{aligned}a&=b \\\\[1ex]\n\nc&=';
    window.reply(start);
    const closed = start + 'd \\end{aligned}\n\\]';
    return [closed, closed + '\n\nNext.'].map((text) => {
      window.reply(text);
      return [...document.querySelectorAll('.agent-math-scroll annotation')].map(
        (node) => node.textContent,
      );
    });
  });

  const shaped = await page.evaluate(() => {
    const text = '$$\nV_d=D\n$$';
    window.reply('$$\nV', true, true, 'glyphs');
    const viewport = document.querySelector('.agent-math-scroll');
    window.reply(text, true, true, 'glyphs');
    window.reply(text, false, true, 'glyphs');
    const retained = viewport && viewport === document.querySelector('.agent-math-scroll');
    const final = window.snapshot();
    window.reply(text, false, true, 'glyphs-once');
    return { retained, equivalent: final.isEqualNode(window.snapshot()) };
  });

  const resume = await page.evaluate(
    (text) => {
      const key = 'resume';
      window.reply('', true, true, key);
      window.parsed = [];
      window.reply(text, true, false, key);
      const hidden = window.parsed.length;
      window.reply(text, true, true, key);
      const readers = [...document.querySelectorAll('pre, table')];
      const updates = ['0', '0 M', '0 MHz'].map((suffix) => {
        window.parsed = [];
        window.reply(text + suffix, true, true, key);
        const note = window.snapshot().querySelector('.footnotes li');
        return {
          lengths: window.parsed.map((source) => source.length),
          repeated: window.parsed.some(
            (source) => source.includes('tap_1') || source.includes('| Part |'),
          ),
          current: note
            ? note.textContent.includes('2' + suffix)
            : !document.querySelector('[data-footnote-ref]'),
          retained: readers.length === 4 && readers.every((node) => node.isConnected),
        };
      });
      window.reply(text.slice(0, text.indexOf('[^scope]:')), true, true, key);
      const removed = window.snapshot().querySelectorAll('.footnotes, [data-footnote-ref]').length;
      window.reply(text + '0 MHz', true, true, key);
      const restored = window.snapshot().querySelector('.footnotes li')?.textContent;
      window.reply(text + '0 MHz', false, true, key);
      return {
        hidden,
        updates,
        removed,
        restored,
        final: window.snapshot().querySelector('.footnotes li').textContent,
      };
    },
    corpus[0].slice(0, corpus[0].indexOf('20 MHz') + 1),
  );

  function correction(prefix, tail = '') {
    const normalize = createEventNormalizer('codex');
    const [delta] = normalize({
      method: 'item/agentMessage/delta',
      params: { itemId: 'reply', delta: prefix + 'Voltage is 6 V.' + tail },
    });
    const [corrected] = normalize({
      method: 'item/completed',
      params: {
        item: { type: 'agentMessage', id: 'reply', text: prefix + 'Voltage is 7 V.' + tail },
      },
    });
    assert.equal(delta.type, 'text-delta');
    assert.equal(corrected.type, 'text-replace');
    return { delta: delta.delta, corrected: corrected.text };
  }
  const penultimate = await page.evaluate(
    ({ delta, corrected }) => {
      window.reply(delta, true, true, 'correction');
      const readers = [...document.querySelectorAll('pre, table')];
      window.parsed = [];
      window.reply(corrected, true, true, 'correction');
      return {
        lengths: window.parsed.map((source) => source.length),
        repeated: window.parsed.some(
          (source) => source.includes('tap_1') || source.includes('| Part |'),
        ),
        end: [...document.querySelectorAll('p')].slice(-2).map((node) => node.textContent),
        retained: readers.length === 4 && readers.every((node) => node.isConnected),
      };
    },
    correction(section(1) + '\n\n', '\n\nSummary.'),
  );

  const prefix = '~~~spice\nL1 out 0 5u\n~~~\n\n|Part|Value|\n|---|---|\n|L1|5uH|\n\n';
  const parsing = await page.evaluate(
    ({ prefix, delta, corrected }) => {
      function update(text, key) {
        window.parsed = [];
        window.reply(text, true, true, key);
        if (!window.parsed.length) throw new Error('Expected the changing text to be parsed.');
        return window.parsed.filter(
          (source) => source.includes('L1 out') || source.includes('|Part|'),
        ).length;
      }
      function append(tail) {
        // The first visible frame may already contain a complete table and code block.
        const text = prefix + tail;
        window.reply(text, true, true, tail);
        return ['2', '23', '234'].map((digits) => update(text + digits, tail));
      }
      const prose = append('Voltage.');
      const note = append('Voltage.[^a]\n\n[^a]: 20 MHz.');
      const updatedNote = window
        .snapshot()
        .querySelector('.footnotes li')
        .textContent.includes('20 MHz.234');
      const definitionFirst = append('[^a]: 20 MHz.\n\nVoltage.[^a]');
      const citations = window.snapshot().querySelectorAll('[data-footnote-ref]').length;
      const manual = '[doc]: https://example.org/revised.pdf\n\n[^a]: 20 MHz.\n\n' + prefix;
      // The math pass must also recognize a reference label as literal text.
      const reference = manual + 'See [https://example.org/old.pdf][DOC] and [\\(D\\)][doc].[^a]';
      window.reply(reference, true, true, 'references');
      const repeated = update(reference + ' More.', 'references');
      const references = window.snapshot();
      const targets = [...references.querySelectorAll('a[target="_blank"]')].map((link) => [
        link.textContent,
        link.getAttribute('href'),
      ]);
      const notes = references.querySelectorAll('[data-footnote-ref]').length;
      const math = append('\\[x\n\n= 1');
      const code = prefix.split('\n\n')[0] + '\n\n';
      window.reply(code + 'Voltage is 6 V.', true, true, 'code');
      const codeCorrection = update(code + 'Voltage is 7 V.', 'code');
      // Keep this mount streaming across both replacements, including the first block rewrite.
      window.reply(delta, true, true, 'snapshot');
      const snapshot = update(corrected, 'snapshot');
      const voltage = document.querySelector('p').textContent;
      window.reply('Corrected from the start.', true, true, 'snapshot');
      const rewritten = document.querySelector('.agent-markdown').textContent;
      const readers = document.querySelectorAll('pre, table').length;
      window.reply('1. Check L1.\n\nSummary.', true, true, 'snapshot');
      window.reply('1. Check L1.\n\n1. Check L2.', true, true, 'snapshot');
      const merged = document.querySelector('ol').children.length;
      return {
        prose,
        note,
        updatedNote,
        definitionFirst,
        citations,
        repeated,
        targets,
        notes,
        math,
        codeCorrection,
        snapshot,
        voltage,
        rewritten,
        readers,
        merged,
      };
    },
    { prefix, ...correction(prefix) },
  );
  console.log(
    JSON.stringify({
      ordered,
      unordered,
      indented,
      links,
      targets,
      summary,
      fence,
      tables,
      paragraphs,
      formulas,
      shaped,
      resume,
      penultimate,
      parsing,
    }),
  );
  const retained = { retained: true, wrap: 'true' };
  assert.deepEqual(
    ordered,
    [2, 3, 3, 3].map((count) => ({ lists: [['ol', 1, count]], parent: 'li', ...retained })),
  );
  assert.deepEqual(
    unordered,
    Array(3).fill({ lists: [['ul', null, 2]], parent: 'li', ...retained }),
  );
  assert.deepEqual(indented, Array(3).fill({ lists: [], parent: 'div', ...retained }));
  for (const [index, expected] of ['A', 'AB.pdf', 'NEW.pdf', null].entries()) {
    const href = expected && 'https://example.org/' + expected;
    assert.ok(links[index] === null || links[index] === href, 'Stale link: ' + links[index]);
  }
  assert.equal(links.at(-1), 'https://example.org/final.pdf');
  for (const [index, target] of targets.entries()) {
    const literal = index < 3 && !target.links.length;
    assert.deepEqual(target.links, literal ? [] : [manual]);
    assert.equal(
      target.prose,
      'See ' + (literal ? '[' + manual + '][doc]' : manual) + (index ? '. More.' : '.'),
    );
  }
  const pair = { code: ['R2\n', 'C2\n'], retained: true, wrapped: [false, false] };
  const triple = {
    ...pair,
    code: [...pair.code, 'R1 out 0 100\n'],
    wrapped: [false, false, false],
  };
  const wrapped = { ...triple, wrapped: [false, false, true] };
  assert.deepEqual(summary, { states: [pair, pair], before: pair, final: pair, sameFence: true });
  assert.deepEqual(fence, {
    states: [pair, triple],
    before: wrapped,
    final: wrapped,
    sameFence: true,
  });
  const nested = { parent: 'li', cells: ['R', 'V', 'R1', '5'], retained: true };
  const top = { parent: 'div', cells: ['C', 'V', 'C1', '6'], retained: true };
  const both = {
    order: ['ul', 'p', 'table', 'p'],
    prose: '| L | I |\n|---|---|\n| L1 | 1 |',
    tables: [nested, top],
  };
  assert.deepEqual(tables, [
    { order: ['ul', 'p'], prose: '| L | I |\n|', tables: [nested] },
    both,
    both,
  ]);
  assert.deepEqual(paragraphs, [
    ['Voltage: $V_1', '= D$'],
    ['Voltage: $V_1', '= D$ V'],
    ['Voltage: $V_1', '= D$ V', 'Next.'],
  ]);
  assert.equal(resume.hidden, 0);
  for (const update of [...resume.updates, penultimate]) {
    assert.ok(update.lengths.length > 0);
    assert.equal(update.repeated, false);
    assert.equal(update.retained, true);
  }
  assert.ok(resume.updates.every((update) => update.current));
  assert.equal(resume.removed, 0);
  assert.match(resume.restored, /20 MHz/);
  assert.match(resume.final, /20 MHz/);
  assert.deepEqual(shaped, { retained: true, equivalent: true });
  assert.deepEqual(penultimate.end, ['Voltage is 7 V.', 'Summary.']);
  assert.deepEqual(formulas, [[aligned], [aligned]]);
  assert.deepEqual(parsing, {
    prose: [0, 0, 0],
    note: [0, 0, 0],
    updatedNote: true,
    definitionFirst: [0, 0, 0],
    citations: 1,
    repeated: 0,
    targets: [
      ['https://example.org/old.pdf', 'https://example.org/revised.pdf'],
      ['(D)', 'https://example.org/revised.pdf'],
    ],
    notes: 1,
    math: [0, 0, 0],
    codeCorrection: 0,
    snapshot: 0,
    voltage: 'Voltage is 7 V.',
    rewritten: 'Corrected from the start.',
    readers: 0,
    merged: 2,
  });
}
