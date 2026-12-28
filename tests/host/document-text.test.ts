import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDocumentTexts, extractDocument } from '../../server/document-text.mjs';
import { officeLimits, officeText } from '../../server/office-text.mjs';
import { displayedNumber } from '../../server/spreadsheet-number.mjs';
import {
  paragraph,
  pdfDocument,
  relationships,
  wordDocument,
  workbook,
  zip,
} from '../fixtures/office-files';

const cell = (ref: string, value: string, attributes = '') =>
  `<c r="${ref}" ${attributes}><v>${value}</v></c>`;

test('numbers read the way a spreadsheet shows them', () => {
  for (const [value, code, shown] of [
    [0.1 + 0.2, 'General', '0.3'],
    [1.005, '0.00', '1.01'],
    [1234567.891, '#,##0.00', '1,234,567.89'],
    [-1234.5, '#,##0.00;[Red](#,##0.00)', '(1,234.50)'],
    [-40, '0', '-40'],
    [0.0525, '0.00%', '5.25%'],
    [8, '0.0" mm"', '8.0 mm'],
    [7, '000', '007'],
    [12345678, '0.0,,"M"', '12.3M'],
    [0.00000123, '0.00E+00', '1.23E-06'],
    [1234.5, '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', '1,234.50'],
    [0, '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', '-'],
    [1999.5, '[$€-407] #,##0.00', '€ 1,999.50'],
    [46082, 'yyyy-mm-dd', '2026-03-01'],
    [46082.604166666664, 'dd/mm/yyyy hh:mm', '01/03/2026 14:30'],
    [46082.75, 'd-mmm-yy h:mm AM/PM', '1-Mar-26 6:00 PM'],
    [46082, 'yyyy"年"m"月"d"日"', '2026年3月1日'],
    [1.25, '[h]:mm:ss', '30:00:00'],
    [5, ';;;', ''],
    // Codes outside this subset keep the value. A date never turns into its serial number.
    [0.25, '# ?/?', '0.25'],
    [5, '[>=100]0;0.0', '5'],
    [46082, '[$-411]ggge"年"m"月"d"日"', '2026-03-01'],
  ] as [number, string, string][])
    assert.equal(displayedNumber(value, code), shown, `${value} as ${code}`);
  assert.equal(displayedNumber(44620, 'yyyy-mm-dd', true), '2026-03-01');
});

test('a workbook gives its visible sheets by name, with displayed values and saved results', async () => {
  const bytes = workbook(
    [
      {
        name: 'BOM',
        rows:
          `<row r="1">${cell('A1', '0', 't="s"')}${cell('B1', '1', 't="s"')}${cell('D1', '2', 't="s"')}</row>` +
          `<row r="2">${cell('A2', '3', 't="s"')}${cell('B2', '0.01', 's="1"')}${cell('D2', '46082', 's="3"')}</row>` +
          `<row r="3" hidden="1">${cell('AB3', '1', 't="b"')}${cell('AC3', '#N/A', 't="e"')}</row>` +
          `<row r="4"><c r="A4" s="1"/></row>` +
          `<row r="9"><c r="A9"><f>SUM(B2:B3)</f><v>8.5</v></c><c r="B9"><f>NOW()</f></c><c r="C9" t="str"><f>""</f><v></v></c></row>`,
      },
      {
        name: 'Limits &amp; rules',
        rows: `<row><c t="inlineStr"><is><t>Creepage</t></is></c><c s="2"><v>8</v></c></row>`,
      },
      { name: 'Scratch', state: 'hidden', rows: `<row r="1">${cell('A1', '4', 't="s"')}</row>` },
    ],
    {
      strings: [
        '<t>Ref</t>',
        '<r><t>Toler</t></r><r><rPr><b/></rPr><t>ance</t></r>',
        '<t>発注</t><rPh sb="0" eb="2"><t>ハッチュウ</t></rPh>',
        '<t xml:space="preserve">10 kΩ\npull-up </t>',
        '<t>hidden probe</t>',
      ],
      formats: ['0%', '0.0" mm"'],
    },
  );
  assert.deepEqual(await officeText(bytes, 'xlsx'), {
    unit: 'row',
    sheets: [
      {
        name: 'BOM',
        rows: [
          [1, 'A: Ref | B: Tolerance | D: 発注'],
          [2, 'A: 10 kΩ pull-up | B: 1% | D: 2026-03-01'],
          [3, 'AB: TRUE | AC: #N/A'],
          [9, 'A: 8.5 | B: (not calculated)'],
        ],
      },
      { name: 'Limits & rules', rows: [[1, 'A: Creepage | B: 8.0 mm']] },
    ],
    hidden: 1,
    uncalculated: 1,
  });
});

test('a Word document reads in order, one line for a paragraph or a table row', async () => {
  const run = (content: string) => `<w:r>${content}</w:r>`;
  const table = (rows: string[][]) =>
    `<w:tbl>${rows.map((cells) => `<w:tr>${cells.map((text) => `<w:tc>${text}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
  const body = [
    `<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs><w:rPr><w:vanish/></w:rPr></w:pPr>${run('<w:t>Layout rules</w:t>')}</w:p>`,
    `<w:p>${run('<w:t xml:space="preserve">Keep </w:t>')}${run('<w:rPr><w:b/></w:rPr><w:t>6 mm</w:t><w:tab/><w:t>free</w:t><w:br/><w:t>below L1</w:t><w:br w:type="page"/>')}</w:p>`,
    '<w:p/>',
    table([
      [paragraph('Rule'), paragraph('Limit')],
      [paragraph('Creepage') + paragraph('HV to LV'), table([[paragraph('8'), paragraph('mm')]])],
    ]),
    `<w:p><w:del>${run('<w:delText>removed</w:delText>')}</w:del><w:ins>${run('<w:t>kept</w:t>')}</w:ins><w:moveFrom>${run('<w:t>moved</w:t>')}</w:moveFrom></w:p>`,
    `<w:p>${run('<w:t>10 k</w:t><w:sym w:font="Symbol" w:char="F057"/><w:t xml:space="preserve"> </w:t><w:sym w:font="Symbol" w:char="F0B1"/><w:t>1 %</w:t><w:sym w:font="Wingdings" w:char="F0FC"/>')}</w:p>`,
    `<w:p>${run('<w:rPr><w:vanish/></w:rPr><w:t>secret</w:t>')}${run('<w:instrText>PAGE</w:instrText>')}${run('<w:t>shown</w:t>')}</w:p>`,
    `<w:p>${run(`<mc:AlternateContent><mc:Choice><wps:txbx><w:txbxContent>${paragraph('In a box')}</w:txbxContent></wps:txbx></mc:Choice><mc:Fallback>${paragraph('In a box')}</mc:Fallback></mc:AlternateContent>`)}${run('<w:t>Around it</w:t>')}</w:p>`,
  ].join('');
  // Word for the web saves the body under another part name.
  assert.deepEqual(await officeText(wordDocument(body, 'word/document2.xml'), 'docx'), {
    unit: 'line',
    parts: [
      'Layout rules',
      'Keep 6 mm\tfree',
      'below L1',
      '',
      'Rule | Limit',
      'Creepage HV to LV | 8 | mm',
      'kept',
      '10 kΩ ±1 %\ufffd',
      'shown',
      'In a box',
      'Around it',
    ],
  });
});

test('a damaged, hostile or oversized Office file ends with a reason', async () => {
  const reason = async (bytes: Buffer, type: string, limits = {}) =>
    (await officeText(bytes, type, { ...officeLimits, ...limits })).reason;
  const document = wordDocument(paragraph('text'));
  const damaged = /damaged, password protected or not a real Office file/;
  for (const bytes of [
    Buffer.alloc(0),
    Buffer.from('plain text'),
    // Office keeps a password-protected file in an older container.
    Buffer.from('d0cf11e0a1b11ae1'.padEnd(1024, '0'), 'hex'),
    document.subarray(0, document.length - 40),
    zip({ 'readme.txt': 'no parts' }),
    zip({ '_rels/.rels': relationships([['a', 'officeDocument', 'word/missing.xml']]) }),
    zip({ '_rels/.rels': '<Relationships><Relationship></Relationships>' }),
    zip({
      '_rels/.rels': relationships([['a', 'officeDocument', 'word/document.xml']]),
      'word/document.xml': '<!DOCTYPE d [<!ENTITY a "aaaa">]><d>&a;</d>',
    }),
  ])
    for (const type of ['docx', 'xlsx']) assert.match((await reason(bytes, type))!, damaged);
  const large = wordDocument(paragraph('x'.repeat(2_000_000)));
  assert.ok(large.length < 20_000, 'A small archive can hold a large part.');
  const bomb = { expandedBytes: 1_000_000 };
  assert.match((await reason(large, 'docx', bomb))!, /expands to more than 128 MiB/);
  const lying = zip(
    {
      '_rels/.rels': relationships([['a', 'officeDocument', 'word/document.xml']]),
      'word/document.xml': 'x'.repeat(2_000_000),
    },
    400,
  );
  assert.ok(await reason(lying, 'docx', bomb), 'A false size does not get around the limit.');
  assert.match((await reason(document, 'docx', { parts: 1 }))!, /too many parts/);
  const long = await officeText(
    wordDocument(Array.from({ length: 50 }, (_, i) => paragraph(`Paragraph ${i}`)).join('')),
    'docx',
    { ...officeLimits, textBytes: 200 },
  );
  assert.equal(long.cut, true);
  assert.equal(long.parts![0], 'Paragraph 0');
  assert.ok(long.parts!.length < 20);
});

async function directory(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'openpe-document-text-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const document = async (name: string, content: Buffer | string) => {
    const file = path.join(root, name);
    await writeFile(file, content);
    const { size, mtimeMs } = await stat(file);
    return { file, size, mtimeMs, type: name.split('.').pop() as 'pdf' | 'docx' | 'xlsx' };
  };
  return { root, document };
}
const decode = (text: SharedArrayBuffer) => JSON.parse(Buffer.from(text).toString('utf8'));
const never = new AbortController().signal;

test('documents are read apart from the main process, with the limits of PDF attachments', async (t) => {
  const { document } = await directory(t);
  const read = async (name: string, content: Buffer | string) =>
    decode(await extractDocument(await document(name, content), never));
  assert.deepEqual(await read('rules.pdf', pdfDocument(['Probe  access\narea', 'Second page'])), {
    unit: 'page',
    parts: ['Probe access\narea', 'Second page'],
  });
  assert.deepEqual(await read('rules.docx', wordDocument(paragraph('Probe access'))), {
    unit: 'line',
    parts: ['Probe access'],
  });
  assert.equal(
    (await read('bom.xlsx', workbook([{ name: 'BOM', rows: '<row><c><v>1</v></c></row>' }]))).unit,
    'row',
  );
  for (const [name, content, reason] of [
    ['scan.pdf', pdfDocument(['', '']), /no text layer\. It may be a scan/],
    ['long.pdf', pdfDocument(Array(65).fill('Page')), /more than 64 pages/],
    [
      'dense.pdf',
      pdfDocument(Array(60).fill(Array(50).fill('Creepage rule '.repeat(4)).join('\n'))),
      /more than 128 KiB of text/,
    ],
    ['broken.pdf', '%PDF-1.7 nothing else', /damaged or password protected/],
    ['notes.pdf', 'plain text', /not a PDF file/],
    ['large.pdf', Buffer.alloc(12 * 1024 * 1024 + 1), /larger than 12 MiB/],
    ['broken.docx', 'plain text', /damaged/],
    ['large.xlsx', Buffer.alloc(32 * 1024 * 1024 + 1), /larger than 32 MiB/],
  ] as [string, Buffer | string, RegExp][])
    assert.match((await read(name, content)).reason, reason, name);
  const changed = await document('changed.docx', wordDocument(paragraph('old')));
  await writeFile(changed.file, wordDocument(paragraph('new text')));
  await assert.rejects(extractDocument(changed, never), /changed/);
});

function share(content: unknown, size = 0) {
  const bytes = Buffer.from(JSON.stringify(content).padEnd(size));
  const text = new SharedArrayBuffer(bytes.length);
  new Uint8Array(text).set(bytes);
  return text;
}

test('text stays in memory until its file changes or the total is used up', async () => {
  const opened: string[] = [];
  const texts = createDocumentTexts({
    maxBytes: 1000,
    extract: async ({ file }: { file: string }) => {
      opened.push(path.basename(file));
      return share({ unit: 'line', parts: [file] }, 400);
    },
  });
  const folder = path.resolve('/work/docs');
  const other = path.resolve('/work/plans');
  const item = (root: string, name: string, mtimeMs = 1) => ({
    file: path.join(root, name),
    size: 10,
    mtimeMs,
    type: 'pdf' as const,
  });
  const read = (root: string, name: string, mtimeMs?: number) =>
    texts.request(root, item(root, name, mtimeMs)).text;
  await read(folder, 'a.pdf');
  await Promise.all([read(folder, 'a.pdf'), read(folder, 'b.pdf'), read(folder, 'b.pdf')]);
  assert.deepEqual(opened, ['a.pdf', 'b.pdf'], 'Each file opens once.');
  assert.equal(texts.known(folder).size, 2);
  await read(folder, 'a.pdf', 2);
  assert.deepEqual(opened.splice(0), ['a.pdf', 'b.pdf', 'a.pdf'], 'A changed file opens again.');
  assert.equal(texts.known(folder).get(path.join(folder, 'a.pdf'))!.mtimeMs, 2);
  await read(folder, 'c.pdf');
  assert.equal(texts.known(folder).size, 2, 'A folder in use keeps what it already has.');
  await read(other, 'd.pdf');
  assert.deepEqual([texts.known(folder).size, texts.known(other).size], [1, 1]);
  assert.equal(texts.known(path.resolve('/work/doc')).size, 0, 'A similar name is another folder.');
  texts.drop(folder);
  assert.deepEqual([texts.known(folder).size, texts.known(other).size], [0, 1]);
});

test('a document outlasts the search that opened it, but not a cancelled one', async () => {
  const jobs = new Map<
    string,
    { finish: (text: SharedArrayBuffer) => void; signal: AbortSignal }
  >();
  const folder = path.resolve('/work/docs');
  const texts = createDocumentTexts({
    parallel: 2,
    timeoutMs: 200,
    extract: ({ file }: { file: string }, signal: AbortSignal) =>
      new Promise<SharedArrayBuffer>((resolve, reject) => {
        jobs.set(path.basename(file), { finish: resolve, signal });
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
  });
  const request = (name: string) =>
    texts.request(folder, { file: path.join(folder, name), size: 1, mtimeMs: 1, type: 'pdf' });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(request);
  await settle();
  assert.deepEqual([...jobs.keys()], ['a', 'b'], 'Two documents open at a time.');
  // The search ran out of time: a and b go on, c never starts.
  a.leave(false);
  c.leave(false);
  jobs.get('a')!.finish(share('a'));
  await settle();
  assert.deepEqual(
    [...texts.known(folder).keys()].map((file) => path.basename(file)),
    ['a'],
  );
  assert.deepEqual([...jobs.keys()], ['a', 'b', 'd']);
  // The user stopped: b ends, unless somebody else still waits for it.
  const again = request('b');
  b.leave(true);
  assert.equal(jobs.get('b')!.signal.aborted, false);
  again.leave(true);
  assert.equal(jobs.get('b')!.signal.aborted, true);
  const fresh = request('b');
  await settle();
  jobs.get('b')!.finish(share('b'));
  assert.equal(decode(await fresh.text), 'b', 'A cancelled document can be asked for again.');
  assert.match(decode(await d.text).reason, /longer than 0\.2 seconds to open/);
  assert.equal(texts.known(folder).size, 3, 'A document that takes too long is not tried again.');
});

test('a changed modification time is enough to read a document again', async (t) => {
  const { root, document } = await directory(t);
  const texts = createDocumentTexts();
  const first = await document('rules.docx', wordDocument(paragraph('Rule A')));
  assert.deepEqual(decode(await texts.request(root, first).text).parts, ['Rule A']);
  await writeFile(first.file, wordDocument(paragraph('Rule B')));
  await utimes(first.file, new Date(), new Date(Date.now() + 5000));
  const { size, mtimeMs } = await stat(first.file);
  assert.equal(size, first.size);
  const next = await texts.request(root, { ...first, mtimeMs }).text;
  assert.deepEqual(decode(next).parts, ['Rule B']);
});
