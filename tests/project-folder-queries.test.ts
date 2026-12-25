import test, { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createDocumentTexts, extractDocument } from '../server/document-text.mjs';
import { paragraph, pdfDocument, wordDocument, workbook } from './fixtures/office-files';

const { folderQuery, queryFolder } = createRequire(import.meta.url)(
  '../electron/project-folder.cjs',
);
const windows = process.platform === 'win32';
/** Closed files and folders stay open to root, which runs these tests in some containers. */
const asRoot = process.getuid?.() === 0;
/** In a shell script, Git answers that it ignores nothing. */
const reads = "printf '\\0\\0\\0any\\0'; exit 1";
const mac = process.platform === 'darwin';
// Git reads the ignore file of whoever runs these tests from here.
const home = mkdtempSync(path.join(tmpdir(), 'openpe-folder-home-'));
after(() => rmSync(home, { recursive: true, force: true }));
Object.assign(process.env, {
  HOME: home,
  USERPROFILE: home,
  XDG_CONFIG_HOME: path.join(home, '.config'),
});
type Match = {
  name: string;
  line?: number;
  page?: number;
  sheet?: string;
  row?: number;
  text?: string;
};
type Search = { matches: Match[]; complete: boolean; notes: string[] };
type Options = {
  signal?: AbortSignal;
  git?: string;
  milliseconds?: number;
  documents?: unknown;
};

/** Files are written below a root that holds the project folder and its surroundings. */
async function workspace(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'openpe-folder-queries-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const at = (name: string) => path.join(root, ...name.split('/'));
  const write = (files: Record<string, string | Buffer>) => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(path.dirname(at(name)), { recursive: true });
      writeFileSync(at(name), content);
    }
  };
  const git = (name: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd: at(name),
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null',
      },
    });
  const ask = (folder: string, input: object, options: Options = {}) =>
    queryFolder(folderQuery(input), at(folder), {
      signal: new AbortController().signal,
      hooksPath: at('no-hooks'),
      ...options,
    });
  const query = (input: object, options?: Options) => ask('docs', input, options);
  /** What stays private in a board folder, by name, with the reason. */
  const board = async (folder: string, names: string[], options: Options = {}) => {
    const input = { kind: 'board', names };
    const signal = new AbortController().signal;
    const answer = await queryFolder(input, at(folder), {
      signal,
      hooksPath: at('no-hooks'),
      ...options,
    });
    return Object.fromEntries(answer.withheld) as Record<string, string>;
  };
  const search = (text: string, extra: object = {}, options?: Options): Promise<Search> =>
    query({ kind: 'search', query: text, ...extra }, options);
  /** No query gives anything away, not even that a name exists. */
  async function stayPrivate(
    folder: string,
    name: string,
    withheld: string,
    message: RegExp,
    options?: Options,
  ) {
    for (const input of [
      { kind: 'search', query: 'probe' },
      { kind: 'search', query: name, by: 'name' },
      { kind: 'read', name },
      { kind: 'read', name: 'absent.md' },
      { kind: 'list' },
    ])
      await assert.rejects(ask(folder, input, options), { withheld, message });
  }
  return { root, at, write, git, ask, query, search, board, stayPrivate };
}
const found = ({ matches }: Search) => matches.map(({ name }) => name);
const names = ({ entries }: { entries: { name: string }[] }) => entries.map(({ name }) => name);

test('hidden, key, model, log and KiCad files stay out of every query', async (t) => {
  const { write, query, search } = await workspace(t);
  const open = ['decisions/0007 probe.md', 'firmware/main.c', 'notes.md'];
  const secret = [
    '.env',
    '.github/notes.md',
    'keys/board.pem',
    'keys/board.key',
    'node_modules/pkg/readme.md',
    'cache/readme.md',
    'buck-backups/notes.md',
    '~buck.kicad_sch.lck',
    '~$bom.xlsx',
  ];
  const withheld = [
    'parts/LM5164.lib',
    'models/readme.md',
    'run.log',
    'logs/readme.md',
    'hardware/buck/schematic-spice/result.json',
    'hardware/buck/buck.kicad_sch',
    'hardware/buck/fp-lib-table',
  ];
  write(
    Object.fromEntries(
      [...open, ...secret, ...withheld].map((name) => [`docs/${name}`, 'probe area\n']),
    ),
  );
  const content = await search('PROBE  area');
  assert.deepEqual(found(content), open);
  assert.equal(content.complete, true);
  assert.match(content.notes.join('\n'), /model, log and KiCad files are not shared: /);
  assert.deepEqual(found(await search('.', { by: 'name' })), open);
  for (const name of secret)
    await assert.rejects(query({ kind: 'read', name }), /not shared with the Agent/, name);
  for (const name of withheld)
    await assert.rejects(query({ kind: 'read', name }), /model contents|KiCad files/, name);
  await assert.rejects(query({ kind: 'list', folder: '.github' }), /not shared/);
  await assert.rejects(search('probe', { folder: 'models' }), /model contents/);
  const listed = await query({ kind: 'list' });
  assert.deepEqual(names(listed), [
    'decisions',
    'firmware',
    'hardware',
    'keys',
    'logs',
    'models',
    'parts',
    'notes.md',
    'run.log',
  ]);
  assert.deepEqual(
    names({ entries: listed.entries.filter((entry: { reason?: string }) => entry.reason) }),
    ['logs', 'models', 'run.log'],
    'A withheld item says why, so the Agent does not mistake it for a missing one.',
  );
  assert.deepEqual(names(await query({ kind: 'list', folder: 'keys' })), []);
});

test('links and other spellings never lead out of the folder', { skip: windows }, async (t) => {
  const { at, write, ask, query, search } = await workspace(t);
  write({
    'outside/secret.md': 'probe secret\n',
    'docs/Guide.md': 'probe guide\n',
    'docs/notes.md': 'probe area\n',
  });
  symlinkSync(at('outside/secret.md'), at('docs/link.md'));
  symlinkSync(at('outside'), at('docs/linked'));
  symlinkSync(at('docs'), at('docs/loop'));
  symlinkSync(at('docs'), at('alias'));
  assert.deepEqual(found(await search('probe')), ['Guide.md', 'notes.md']);
  assert.deepEqual(found(await search('secret', { by: 'name' })), []);
  for (const name of ['link.md', 'linked/secret.md', 'loop/notes.md'])
    await assert.rejects(query({ kind: 'read', name }), /not followed/, name);
  await assert.rejects(query({ kind: 'list', folder: 'linked' }), /not followed/);
  assert.deepEqual(names(await query({ kind: 'list' })), ['Guide.md', 'notes.md']);
  await assert.rejects(query({ kind: 'read', name: 'guide.md' }), /exact name|was not found/);
  // A link that replaced the folder after it was chosen is no longer that folder.
  await assert.rejects(ask('alias', { kind: 'list' }), /project folder was not found/);
});

test('text is found by line, whatever its line ends, case or variant of Ω', async (t) => {
  const { write, query, search } = await workspace(t);
  const long = 'x'.repeat(5000) + ' Probe pad ' + 'y'.repeat(5000);
  write({
    'docs/windows.md': '\ufeffProbe one\r\nsecond\r\nprobe three\r\n',
    'docs/long.md': `first\n${long}\n`,
    // OHM SIGN, MICRO SIGN and a narrow no-break space, as some editors write them.
    'docs/units.md': 'Use 10\u202fk\u2126 and 4.7\u202f\u00b5F.\n',
    'docs/empty.md': '',
    'docs/prüf.md': 'name\n',
  });
  const { matches } = await search('probe');
  assert.deepEqual(
    matches.filter(({ name }) => name === 'windows.md'),
    [
      { name: 'windows.md', line: 1, text: 'Probe one' },
      { name: 'windows.md', line: 3, text: 'probe three' },
    ],
  );
  const cut = matches.find(({ name }) => name === 'long.md')!;
  assert.equal(cut.line, 2);
  assert.ok(cut.text!.length <= 302);
  assert.match(cut.text!, /^…x+ Probe pad y+…$/);
  for (const text of ['10 kΩ', '4.7 μF']) assert.deepEqual(found(await search(text)), ['units.md']);
  assert.equal((await search('PRÜF.MD', { by: 'name' })).matches.length, 1);
  const { version, ...last } = await query({ kind: 'read', name: 'windows.md', start: 3 });
  assert.equal(typeof version, 'string');
  assert.deepEqual(last, {
    name: 'windows.md',
    unit: 'line',
    start: 3,
    end: 3,
    total: 3,
    text: '3\tprobe three',
    truncated: false,
    notes: ['The project folder is not in a Git repository, so no ignore rules apply.'],
  });
  const empty = await query({ kind: 'read', name: 'empty.md' });
  assert.deepEqual([empty.start, empty.end, empty.total, empty.text], [1, 0, 0, '']);
  await assert.rejects(query({ kind: 'read', name: 'windows.md', start: 4 }), /ends at line 3/);
  await assert.rejects(query({ kind: 'read', name: 'windows.md', sheet: 'A' }), /has no sheets/);
});

test('one read returns at most 400 lines and 64 KiB, from text files up to 1 MiB', async (t) => {
  const { write, query, search } = await workspace(t);
  const line = 'probe note';
  write({
    'docs/thousand.md': `${line}\n`.repeat(1000),
    'docs/wide.md': `${'é'.repeat(5000)}\n`.repeat(20),
    'docs/one-line.md': 'Ω'.repeat(100_000),
    'docs/limit.txt': 'limit'.padEnd(1024 * 1024, ' '),
    'docs/over.csv': 'limit'.padEnd(1024 * 1024 + 1, ' '),
    'docs/image.png': Buffer.from([137, 80, 78, 71, 0, 1, 2]),
    'docs/video.mp4': Buffer.alloc(1024 * 1024 + 1),
    'docs/latin1.txt': Buffer.from('limit \xfcber', 'latin1'),
  });
  const page = await query({ kind: 'read', name: 'thousand.md', start: 101 });
  assert.deepEqual([page.start, page.end, page.total, page.truncated], [101, 500, 1000, true]);
  assert.ok(page.text.startsWith(`101\t${line}\n102\t`));
  const asked = await query({ kind: 'read', name: 'thousand.md', start: 5, end: 7 });
  assert.equal(asked.text, `5\t${line}\n6\t${line}\n7\t${line}`);
  assert.equal(asked.truncated, false);
  const wide = await query({ kind: 'read', name: 'wide.md' });
  assert.deepEqual([wide.start, wide.end, wide.truncated], [1, 6, true]);
  assert.ok(Buffer.byteLength(wide.text) <= 64 * 1024);
  const single = await query({ kind: 'read', name: 'one-line.md' });
  assert.deepEqual([single.start, single.end, single.truncated], [1, 1, true]);
  assert.ok(Buffer.byteLength(single.text) <= 64 * 1024);
  assert.match(single.text, /^1\tΩ+$/);
  assert.equal((await query({ kind: 'read', name: 'limit.txt' })).total, 1);
  await assert.rejects(query({ kind: 'read', name: 'over.csv' }), /larger than 1 MiB/);
  for (const name of ['image.png', 'latin1.txt', 'video.mp4'])
    await assert.rejects(query({ kind: 'read', name }), /has no readable text/);
  const { entries } = await query({ kind: 'list' });
  assert.deepEqual(entries[0], { name: 'image.png', kind: 'file', bytes: 7 });
  const many = await search('probe');
  assert.equal(many.matches.length, 200);
  assert.equal(many.complete, false);
  assert.match(many.notes.join('\n'), /Stopped after 200 matches/);
  const { matches, notes, complete } = await search('limit');
  assert.deepEqual(found({ matches } as Search), ['limit.txt']);
  assert.equal(complete, true);
  assert.match(notes.join('\n'), /Not searched: "over\.csv" is larger than 1 MiB\./);
  assert.match(notes.join('\n'), /3 files without readable text skipped\./);
});

test('exactly 200 matches are a complete result', async (t) => {
  const { write, search } = await workspace(t);
  write({ 'docs/a.md': 'probe\n'.repeat(120), 'docs/b.md': 'probe\n'.repeat(80) });
  const result = await search('probe');
  assert.equal(result.matches.length, 200);
  assert.equal(result.complete, true);
});

const documents = {
  'docs/rules.pdf': pdfDocument(['Layout rules', 'Keep the bring-up\nprobe area free', 'End']),
  'docs/review.docx': wordDocument(
    paragraph('Review') + paragraph('The bring-up probe needs 6 mm.') + paragraph('Done'),
  ),
  'docs/parts.xlsx': workbook([
    { name: 'BOM', rows: '<row r="1"><c><v>1</v></c></row>' },
    {
      name: 'Limits',
      rows:
        '<row r="4"><c r="B4" t="inlineStr"><is><t>Bring-up probe</t></is></c><c r="C4"><v>6</v></c></row>' +
        '<row r="9"><c r="B9" t="inlineStr"><is><t>Last</t></is></c></row>',
    },
    { name: 'Old', state: 'hidden', rows: '<row r="1"><c><v>1</v></c></row>' },
  ]),
  'docs/scan.pdf': pdfDocument(['']),
  'docs/notes.md': 'Ask for the bring-up probe.\n',
};

test('PDF, Word and Excel files are searched and read by page, line, and sheet and row', async (t) => {
  const { write, query, search } = await workspace(t);
  write(documents);
  const texts = createDocumentTexts();
  const options = { documents: texts };
  const result = await search('Bring-up PROBE', {}, options);
  assert.deepEqual(result.matches, [
    { name: 'notes.md', line: 1, text: 'Ask for the bring-up probe.' },
    { name: 'parts.xlsx', sheet: 'Limits', row: 4, text: 'B: Bring-up probe | C: 6' },
    { name: 'review.docx', line: 2, text: 'The bring-up probe needs 6 mm.' },
    { name: 'rules.pdf', page: 2, text: 'Keep the bring-up probe area free' },
  ]);
  assert.equal(result.complete, true);
  assert.match(
    result.notes.join('\n'),
    /Not searched: "scan\.pdf" has no text layer\. It may be a/,
  );

  const read = (name: string, extra = {}) => query({ kind: 'read', name, ...extra }, options);
  const page = await read('rules.pdf', { start: 2, end: 3 });
  assert.deepEqual(
    [page.unit, page.start, page.end, page.total, page.text],
    ['page', 2, 3, 3, '[Page 2]\nKeep the bring-up\nprobe area free\n[Page 3]\nEnd'],
  );
  const lines = await read('review.docx', { start: 2 });
  assert.deepEqual(
    [lines.unit, lines.start, lines.end, lines.text],
    ['line', 2, 3, '2\tThe bring-up probe needs 6 mm.\n3\tDone'],
  );
  const first = await read('parts.xlsx');
  assert.deepEqual([first.unit, first.sheet, first.text], ['row', 'BOM', '1\tA: 1']);
  assert.deepEqual(first.sheets, [
    { name: 'BOM', rows: 1 },
    { name: 'Limits', rows: 9 },
  ]);
  assert.match(first.notes.join('\n'), /1 hidden sheet left out/);
  const limits = await read('parts.xlsx', { sheet: 'limits', start: 2 });
  assert.deepEqual(
    [limits.sheet, limits.start, limits.end, limits.total, limits.text],
    ['Limits', 4, 9, 9, '4\tB: Bring-up probe | C: 6\n9\tB: Last'],
    'The range names the rows that were returned.',
  );
  await assert.rejects(
    read('parts.xlsx', { sheet: 'Old' }),
    /no sheet named "Old".*"BOM", "Limits"/,
  );
  await assert.rejects(read('parts.xlsx', { sheet: 'BOM', start: 2 }), /Sheet "BOM" ends at row 1/);
  await assert.rejects(read('rules.pdf', { start: 4 }), /ends at page 3/);
  await assert.rejects(read('scan.pdf'), /"scan\.pdf" has no text layer\. It may be a scan\./);
});

test('a search that runs out of time goes on from its documents the next time', async (t) => {
  const { write, search, query } = await workspace(t);
  const count = 12;
  for (let i = 0; i < count; i++) write({ [`docs/${i}.docx`]: wordDocument(paragraph('probe')) });
  write({ 'docs/notes.md': 'probe\n' });
  const opened: string[] = [];
  const texts = createDocumentTexts({
    extract: async (document: Parameters<typeof extractDocument>[0], signal: AbortSignal) => {
      opened.push(path.basename(document.file));
      await new Promise((resolve) => setTimeout(resolve, 250));
      return extractDocument(document, signal);
    },
  });
  const options = { documents: texts, milliseconds: 700 };
  const first = await search('probe', {}, options);
  assert.equal(first.complete, false);
  assert.ok(found(first).includes('notes.md'), 'Text files come first.');
  const unopened = Number(
    /with (\d+) PDF, Word or Excel files? still unopened/.exec(first.notes.join())?.[1],
  );
  assert.ok(unopened > 0 && unopened < count, first.notes.join());
  let last = first;
  for (let i = 0; i < 10 && !last.complete; i++) last = await search('probe', {}, options);
  assert.equal(last.complete, true);
  assert.equal(last.matches.length, count + 1);
  assert.equal(new Set(opened).size, opened.length, 'No document was opened twice.');
  const started = performance.now();
  await search('probe', {}, options);
  assert.ok(performance.now() - started < 600, 'Known documents need no opening.');
  assert.equal((await query({ kind: 'read', name: '3.docx' }, options)).text, '1\tprobe');
  assert.equal(opened.length, count);
});

test('a Git folder follows its ignore rules, down through nested repositories', async (t) => {
  const { write, git, ask, stayPrivate } = await workspace(t);
  const text = 'probe area\n';
  write({
    'repo/.gitignore': 'build/\n*.tmp\nprivate/\n',
    'repo/docs/tracked.md': text,
    'repo/docs/untracked.md': text,
    'repo/docs/scratch.tmp': text,
    'repo/docs/.gitignore': 'local.md\n',
    'repo/docs/local.md': text,
    'repo/build/output.md': text,
    'repo/build/kept.md': text,
    'repo/private/plan.md': text,
    'repo/vendor/lib/.gitignore': 'generated/\n',
    'repo/vendor/lib/readme.md': text,
    'repo/vendor/lib/generated/api.md': text,
  });
  git('repo', 'init', '-q');
  git('repo', 'add', 'docs/tracked.md', '.gitignore');
  git('repo', 'add', '-f', 'build/kept.md');
  git('repo/vendor/lib', 'init', '-q');
  const probe = (folder: string, extra = {}): Promise<Search> =>
    ask(folder, { kind: 'search', query: 'probe', ...extra });
  const visible = ['build/kept.md', 'docs/tracked.md', 'docs/untracked.md', 'vendor/lib/readme.md'];
  const all = await probe('repo');
  assert.deepEqual(found(all), visible);
  assert.deepEqual(all.notes, [], 'Rules that apply need no remark.');
  assert.deepEqual(found(await probe('repo', { folder: 'docs' })), visible.slice(1, 3));
  for (const name of visible)
    assert.equal((await ask('repo', { kind: 'read', name })).text, '1\tprobe area');
  for (const name of [
    'docs/scratch.tmp',
    'docs/local.md',
    'build/output.md',
    'private/plan.md',
    'vendor/lib/generated/api.md',
  ])
    await assert.rejects(ask('repo', { kind: 'read', name }), /excluded by Git/, name);
  await assert.rejects(ask('repo', { kind: 'list', folder: 'private' }), /excluded by Git/);
  const list = async (folder?: string) => names(await ask('repo', { kind: 'list', folder }));
  assert.deepEqual(await list(), ['build', 'docs', 'vendor']);
  assert.deepEqual(await list('build'), ['build/kept.md']);
  assert.deepEqual(await list('vendor/lib'), ['vendor/lib/readme.md']);

  // A subfolder obeys the repository around it, even when that hides all of it.
  assert.deepEqual(found(await probe('repo/docs')), ['tracked.md', 'untracked.md']);
  await stayPrivate('repo/private', 'plan.md', 'ignored', /^Git ignores the project folder, .*/);

  // The innermost repository decides, also about a file that the outer one records.
  git('repo', 'add', '-f', 'vendor/lib/readme.md');
  write({ 'repo/vendor/lib/.gitignore': '*.md\n' });
  assert.deepEqual(found(await probe('repo')), visible.slice(0, 3));
  await assert.rejects(
    ask('repo', { kind: 'read', name: 'vendor/lib/readme.md' }),
    /excluded by Git/,
  );

  // The user can keep one ignore file for every repository.
  writeFileSync(path.join(home, 'ignore'), 'untracked.md\n');
  writeFileSync(path.join(home, '.gitconfig'), '[core]\n\texcludesFile = ~/ignore\n');
  assert.deepEqual(found(await probe('repo', { folder: 'docs' })), ['docs/tracked.md']);
  assert.deepEqual(await list('docs'), ['docs/tracked.md']);
  await assert.rejects(ask('repo', { kind: 'read', name: 'docs/untracked.md' }), /excluded by Git/);
  rmSync(path.join(home, '.gitconfig'));

  // The files on disk count, not what Git has recorded of them.
  write({ 'repo/docs/tracked.md': 'clearance\n' });
  assert.deepEqual(found(await probe('repo', { query: 'clearance' })), ['docs/tracked.md']);
  assert.deepEqual(found(await probe('repo', { folder: 'docs' })), ['docs/untracked.md']);
});

test('an ignored file stays private however a Mac spells its name', { skip: !mac }, async (t) => {
  const { at, write, git, ask, stayPrivate } = await workspace(t);
  // Finder stores ü as u and ¨, and leaves the ohm sign alone. People type ü in a rule.
  const stored = (name: string) => name.replace(/[^\u2126]+/g, (part) => part.normalize('NFD'));
  const ignored = [
    'prüfung.md',
    '비밀.md',
    'ガイド.md',
    'Prüfung 10k\u2126.md',
    'docs/Kalkulation für Müller.md',
    'Entwürfe/geheim.md',
  ];
  const rules = [...ignored.slice(0, 5), 'Entwürfe/', '*.txt', '!Übersicht.txt'];
  write({ 'repo/.gitignore': rules.join('\n') });
  for (const name of [...ignored, 'Übersicht.txt', 'notiz.txt', 'docs/größe.md'])
    write({ [`repo/${stored(name)}`]: 'probe\n' });
  git('repo', 'init', '-q');
  const list = async (folder?: string) =>
    names(await ask('repo', { kind: 'list', folder })).map((name) => name.normalize('NFC'));
  const probe = { kind: 'search', query: 'probe' };
  assert.deepEqual(await list(), ['docs', 'Übersicht.txt']);
  assert.deepEqual(await list('docs'), ['docs/größe.md']);
  assert.deepEqual(found(await ask('repo', probe)), ['docs/größe.md', 'Übersicht.txt']);
  for (const name of [...ignored, ...ignored.map(stored)])
    await assert.rejects(ask('repo', { kind: 'read', name }), /excluded by Git ignore rules/, name);
  for (const name of ['Übersicht.txt', stored('Übersicht.txt')])
    assert.equal((await ask('repo', { kind: 'read', name })).text, '1\tprobe', name);
  await stayPrivate(`repo/${stored('Entwürfe')}`, 'geheim.md', 'ignored', /^Git ignores/);

  // A repository from another system can lack this setting. Git then compares names as stored.
  git('repo', 'config', 'core.precomposeunicode', 'false');
  writeFileSync(at('repo/.gitignore'), `${stored('prüfung.md')}\n비밀.md\n`);
  const listed = await list();
  assert.ok(!listed.includes('prüfung.md') && listed.includes('비밀.md'), listed.join());
  await assert.rejects(ask('repo', { kind: 'read', name: 'prüfung.md' }), /excluded by Git/);
});

test('a name that Git could take for a pattern gets an answer of its own', async (t) => {
  const { write, git, ask, stayPrivate } = await workspace(t);
  write({
    'repo/.gitignore': 'drafts/\n:(top)docs/\n',
    'repo/drafts/a1.md': 'probe\n',
    'repo/drafts/a[1].md': 'probe\n',
    'repo/docs/plan [2].md': 'probe\n',
  });
  git('repo', 'init', '-q');
  git('repo', 'add', '-f', 'drafts/a1.md');
  const list = async (folder: string) => names(await ask('repo', { kind: 'list', folder }));
  assert.deepEqual(await list('drafts'), ['drafts/a1.md']);
  assert.deepEqual(await list('docs'), ['docs/plan [2].md']);
  assert.deepEqual(found(await ask('repo', { kind: 'search', query: 'probe' })), [
    'docs/plan [2].md',
    'drafts/a1.md',
  ]);
  const read = (name: string) => ask('repo', { kind: 'read', name });
  await assert.rejects(read('drafts/a[1].md'), /excluded by Git ignore rules/);
  assert.equal((await read('docs/plan [2].md')).text, '1\tprobe');
  assert.equal((await read('drafts/a1.md')).text, '1\tprobe');
  if (windows) return;
  write({ 'repo/:(top)docs/plan.md': 'probe\n' });
  await stayPrivate('repo/:(top)docs', 'plan.md', 'ignored', /^Git ignores the project folder/);
});

test('a search tells of a folder Git cannot open', { skip: windows || asRoot }, async (t) => {
  const { at, write, git, ask } = await workspace(t);
  write({
    'repo/docs/notes.md': 'probe\n',
    'repo/docs/closed/plan.md': 'probe\n',
    'repo/docs/cache/closed/plan.md': 'probe\n',
  });
  git('repo', 'init', '-q');
  const closed = [at('repo/docs/closed'), at('repo/docs/cache/closed')];
  execFileSync('chmod', ['000', ...closed]);
  try {
    for (const folder of ['repo', 'repo/docs']) {
      const answer: Search = await ask(folder, { kind: 'search', query: 'probe' });
      assert.equal(found(answer).length, 1);
      assert.deepEqual([answer.complete, answer.notes], [false, ['1 item could not be read.']]);
    }
  } finally {
    execFileSync('chmod', ['755', ...closed]);
  }
});

test('a repository that Git cannot check stays private until it can', async (t) => {
  const { at, write, git, ask, stayPrivate } = await workspace(t);
  write({
    'repo/.gitignore': 'build/\n',
    'repo/build/output.md': 'probe\n',
    'repo/notes.md': 'probe\n',
    'repo/docs/plan.md': 'probe\n',
  });
  git('repo', 'init', '-q');
  const missing = { git: at('no-such-git') };
  const advice = / or choose another folder\.$/;
  for (const folder of ['repo', 'repo/docs']) {
    const name = folder === 'repo' ? 'notes.md' : 'plan.md';
    await stayPrivate(
      folder,
      name,
      'no-git',
      /Git was not found.* Install Git and restart/,
      missing,
    );
    await stayPrivate(folder, name, 'no-git', advice, missing);
    // Git is back, and the same folder answers again.
    assert.ok(found(await ask(folder, { kind: 'search', query: 'probe' })).includes(name));
  }
  assert.deepEqual(names(await ask('repo', { kind: 'list' })), ['docs', 'notes.md']);

  // Git fails: a damaged repository, one that it distrusts, and a Git that
  // cannot start but ends like one that found nothing to ignore.
  const head = readFileSync(at('repo/.git/HEAD'));
  rmSync(at('repo/.git/HEAD'));
  await stayPrivate('repo', 'notes.md', 'unreadable', /Git could not read.* Check the repository/);
  await stayPrivate('repo', 'notes.md', 'unreadable', advice);
  writeFileSync(at('repo/.git/HEAD'), head);
  assert.deepEqual(found(await ask('repo', { kind: 'search', query: 'probe' })), [
    'docs/plan.md',
    'notes.md',
  ]);
  if (windows) return;
  for (const code of [0, 1, 128]) {
    writeFileSync(at('git'), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
    await stayPrivate('repo', 'notes.md', 'unreadable', advice, { git: at('git') });
  }
  // Git goes on without a rule file that it cannot open, whichever level it is on.
  write({ 'repo/docs/.gitignore': 'secret.md\n', 'repo/docs/secret.md': 'probe\n' });
  for (const name of asRoot ? [] : ['repo/.gitignore', 'repo/docs/.gitignore']) {
    execFileSync('chmod', ['000', at(name)]);
    for (const input of [
      { kind: 'search', query: 'probe' },
      { kind: 'list', folder: 'docs' },
      { kind: 'read', name: 'docs/secret.md' },
    ])
      await assert.rejects(ask('repo', input), { withheld: 'unreadable' });
    execFileSync('chmod', ['644', at(name)]);
  }
  // It reads the repository, but gives no list or one without an end.
  writeFileSync(at('git'), `#!/bin/sh\n[ "$6" = check-ignore ] && { ${reads}; }\nexit 1\n`);
  await assert.rejects(ask('repo', { kind: 'search', query: 'probe' }, { git: at('git') }), {
    withheld: 'unreadable',
  });
  writeFileSync(
    at('git'),
    `#!/bin/sh\n[ "$6" = check-ignore ] && { ${reads}; }\nexec head -c 40000000 /dev/zero\n`,
  );
  await assert.rejects(
    ask('repo', { kind: 'search', query: 'probe' }, { git: at('git') }),
    /too many files to search at once/,
  );
});

test('a Mac without developer tools counts as one without Git', { skip: !mac }, async (t) => {
  const { git, write, stayPrivate } = await workspace(t);
  write({ 'repo/.gitignore': 'secret.md\n', 'repo/secret.md': 'probe\n' });
  git('repo', 'init', '-q');
  const { PATH, DEVELOPER_DIR } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    if (DEVELOPER_DIR === undefined) delete process.env.DEVELOPER_DIR;
    else process.env.DEVELOPER_DIR = DEVELOPER_DIR;
  });
  process.env.PATH = '/usr/bin:/bin';
  process.env.DEVELOPER_DIR = '/no/developer/tools';
  await stayPrivate('repo', 'secret.md', 'no-git', /Git was not found/);
});

test('outside a repository there are no rules, except in repositories below', async (t) => {
  const { at, write, git, ask } = await workspace(t);
  write({
    'plain/notes.md': 'probe\n',
    'plain/tool/.gitignore': 'out/\n',
    'plain/tool/readme.md': 'probe\n',
    'plain/tool/out/api.md': 'probe\n',
  });
  git('plain/tool', 'init', '-q');
  const none = 'The project folder is not in a Git repository, so no ignore rules apply.';
  const search = { kind: 'search', query: 'probe' };
  const plain: Search = await ask('plain', search);
  assert.deepEqual(found(plain), ['notes.md', 'tool/readme.md']);
  assert.deepEqual([plain.complete, plain.notes], [true, [none]]);

  const missing = { git: at('no-such-git') };
  const without: Search = await ask('plain', search, missing);
  assert.deepEqual(found(without), ['notes.md']);
  assert.equal(without.complete, false);
  assert.deepEqual(without.notes, [
    none,
    'Git repositories not searched, as Git was not found: "tool". Git may ignore some of their files. Install Git and restart OpenPE.',
  ]);
  assert.deepEqual(names(await ask('plain', { kind: 'list' }, missing)), ['tool', 'notes.md']);
  const read = await ask('plain', { kind: 'read', name: 'notes.md' }, missing);
  assert.equal(read.text, '1\tprobe');
  for (const input of [
    { kind: 'read', name: 'tool/readme.md' },
    { kind: 'list', folder: 'tool' },
    { ...search, folder: 'tool' },
  ])
    await assert.rejects(
      ask('plain', input, missing),
      /^Error: "tool" is in a Git repository, but Git was not found\..* restart OpenPE\.$/,
    );
  rmSync(at('plain/tool/.git/HEAD'));
  const damaged: Search = await ask('plain', search);
  assert.deepEqual(found(damaged), ['notes.md']);
  assert.match(damaged.notes.join(), /not searched, as Git could not read them: "tool"\./);
});

test('a board folder names the files that Git keeps private, each with the reason', async (t) => {
  const { at, write, git, board } = await workspace(t);
  const listed = ['notes.md', 'quotes.md', 'output', 'output/bom.csv', 'lib', 'lib/readme.md'];
  const all = [...listed, 'lib/generated/api.md'];
  for (const name of all) if (/\./.test(name)) write({ [`repo/board/${name}`]: 'probe\n' });
  write({ 'repo/.gitignore': 'quotes.md\noutput/\n', 'repo/board/lib/.gitignore': 'generated\n' });
  assert.deepEqual(await board('repo/board', all), {}, 'No repository has no rules.');
  git('repo', 'init', '-q');
  git('repo/board/lib', 'init', '-q');
  const excluded = (...names: string[]) =>
    Object.fromEntries(names.map((name) => [name, `"${name}" is excluded by Git ignore rules.`]));
  const own = ['quotes.md', 'output', 'output/bom.csv'];
  assert.deepEqual(await board('repo/board', all), excluded(...own, 'lib/generated/api.md'));
  assert.deepEqual(await board('repo/board', []), {});

  // A repository below keeps only its own files back.
  rmSync(at('repo/board/lib/.git/HEAD'));
  const { 'lib/readme.md': nested, ...rest } = await board('repo/board', listed);
  assert.deepEqual(rest, excluded(...own));
  assert.match(nested, /^"lib" is in a Git repository that Git could not read\./);
  await assert.rejects(board('repo/board', listed, { git: at('no-such-git') }), {
    withheld: 'no-git',
    message:
      'The board folder is in a Git repository, but Git was not found. Its files stay private, because Git may ignore some of them. Install Git and restart OpenPE, or stop using the project folder.',
  });
  write({ 'repo/.gitignore': 'board/\n' });
  await assert.rejects(board('repo/board', listed), {
    withheld: 'ignored',
    message:
      'Git ignores the board folder, so its files stay private. To share them, stop using the project folder.',
  });
});

test('Git runs with fixed arguments and ends with its request', { skip: windows }, async (t) => {
  const { at, write, query } = await workspace(t);
  write({ 'docs/.git/HEAD': '', 'docs/$(touch pwned) note.md': 'probe\n' });
  // Record how this Git was started. It reads the repository, then keeps running.
  writeFileSync(
    at('git'),
    `#!/bin/sh\nprintf '%s\\n' "$@" >> '${at('arguments')}'\n[ -e '${at('environment')}' ] || { env > '${at('environment')}'; ${reads}; }\necho $$ > '${at('pid')}'\nexec sleep 30\n`,
    { mode: 0o755 },
  );
  process.env.GIT_DIR = at('elsewhere');
  t.after(() => delete process.env.GIT_DIR);
  const control = new AbortController();
  const reading = query(
    { kind: 'read', name: '$(touch pwned) note.md' },
    { git: at('git'), signal: control.signal },
  );
  const stopped = assert.rejects(reading, /stopped by the user/);
  const until = async (done: () => boolean) => {
    const deadline = performance.now() + 5000;
    while (!done() && performance.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(done());
  };
  await until(() => existsSync(at('pid')) && Boolean(readFileSync(at('pid'), 'utf8').trim()));
  const pid = Number(readFileSync(at('pid'), 'utf8'));
  const fixed = [
    '--no-pager',
    '-c',
    'core.fsmonitor=false',
    '-c',
    `core.hooksPath=${at('no-hooks')}`,
  ];
  assert.deepEqual(readFileSync(at('arguments'), 'utf8').trim().split('\n'), [
    ...[...fixed, 'check-ignore', '--verbose', '--non-matching', '-z', '--stdin'],
    ...[...fixed, 'check-ignore', '--verbose', '--non-matching', '-z', '--stdin'],
  ]);
  const environment = readFileSync(at('environment'), 'utf8');
  assert.match(environment, /^GIT_OPTIONAL_LOCKS=0$/m);
  assert.doesNotMatch(environment, /^GIT_DIR=/m);
  process.kill(pid, 0);
  const cancelled = performance.now();
  control.abort(new Error('stopped by the user'));
  await stopped;
  assert.ok(performance.now() - cancelled < 500);
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  });
  assert.equal(existsSync(at('docs/pwned')), false);
});

test('a search that waits for Git too long returns what it has', { skip: windows }, async (t) => {
  const { at, write, git, ask } = await workspace(t);
  write({ 'docs/notes.md': 'probe\n', 'docs/repo/HEAD': '', 'docs/repo/notes.md': 'probe\n' });
  git('docs/repo', 'init', '-q');
  writeFileSync(at('git'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const options = { git: at('git'), milliseconds: 600 };
  const started = performance.now();
  const result = await ask('docs', { kind: 'search', query: 'probe' }, options);
  assert.ok(performance.now() - started < 3000);
  assert.deepEqual(result.matches, [{ name: 'notes.md', line: 1, text: 'probe' }]);
  assert.equal(result.complete, false);
  assert.match(result.notes.join('\n'), /Stopped after 0\.6 seconds\. Some files were not checked/);
  await assert.rejects(
    ask('docs/repo', { kind: 'read', name: 'notes.md' }, options),
    /did not answer in 0\.6 seconds/,
  );
});

test('a whole file opens with its lines, rows or pages where the Agent counted them', async (t) => {
  const { at, write, query } = await workspace(t);
  const lone = 'one\r\ntwo\rstill two\r\nthree\r\n';
  write({ ...documents, 'docs/lone.md': lone, 'docs/large.txt': 'x'.repeat(1024 * 1024 + 1) });
  const texts = createDocumentTexts();
  /** Opening is for the window alone. An Agent query cannot ask for it. */
  const open = (name: string, sheet?: string) =>
    queryFolder({ kind: 'open', name, sheet }, at('docs'), {
      signal: new AbortController().signal,
      hooksPath: at('no-hooks'),
      documents: texts,
    });
  assert.throws(() => folderQuery({ kind: 'open', name: 'notes.md' }), /Invalid project folder/);
  const text = await open('lone.md');
  assert.equal(text.text, 'one\ntwo\rstill two\nthree');
  assert.deepEqual([text.extracted, text.notes], [false, []]);
  const word = await open('review.docx');
  assert.equal(word.text.split('\n')[1], 'The bring-up probe needs 6 mm.');
  assert.equal(word.extracted, true);
  const sheet = await open('parts.xlsx', 'Limits');
  assert.equal(sheet.text, '\n\n\nB: Bring-up probe | C: 6\n\n\n\n\nB: Last');
  assert.deepEqual(sheet.notes, ['1 hidden sheet left out.']);
  await assert.rejects(open('parts.xlsx', 'Old'), /no sheet named "Old"/);
  await assert.rejects(open('large.txt'), /larger than 1 MiB/);
  const { pdf, version } = await open('rules.pdf');
  assert.deepEqual(Buffer.from(pdf.base64, 'base64'), readFileSync(at('docs/rules.pdf')));

  const read = () => query({ kind: 'read', name: 'rules.pdf' }, { documents: texts });
  assert.equal((await read()).version, version, 'Reading and opening agree on the version.');
  writeFileSync(at('docs/rules.pdf'), pdfDocument(['Scope', 'Another page']));
  assert.notEqual((await open('rules.pdf')).version, version);
  assert.equal((await read()).version, (await open('rules.pdf')).version);
});

test('no answer or error names a path on this computer', { skip: windows }, async (t) => {
  const { root, at, write, query } = await workspace(t);
  write({
    'docs/notes.md': 'probe\n',
    'docs/broken.pdf': '%PDF-1.7 probe',
    'docs/broken.xlsx': 'probe',
    'docs/locked/notes.md': 'probe\n',
  });
  execFileSync('chmod', ['000', at('docs/locked')]);
  try {
    const answers = await Promise.all(
      [
        { kind: 'list' },
        { kind: 'search', query: 'probe' },
        { kind: 'read', name: 'locked/notes.md' },
        { kind: 'read', name: 'missing.md' },
        { kind: 'read', name: 'broken.pdf' },
        { kind: 'read', name: 'broken.xlsx' },
        { kind: 'list', folder: 'locked' },
        { kind: 'list', folder: 'notes.md' },
        { kind: 'read', name: 'locked' },
      ].map((input) => query(input).catch((error: Error) => ({ error: error.message }))),
    );
    assert.ok(!JSON.stringify(answers).includes(path.basename(root)), JSON.stringify(answers));
    if (!asRoot) {
      assert.equal(answers[1].complete, false);
      assert.match(answers[1].notes.join(), /1 item could not be read/);
      assert.match(answers[2].error, /no permission/);
    }
  } finally {
    execFileSync('chmod', ['755', at('docs/locked')]);
  }
});

test('searching 50,000 files leaves the main process free and stops when asked', async (t) => {
  const { at, query } = await workspace(t);
  const text = 'Layout notes for the converter.\n'.repeat(30);
  for (let group = 0; group < 250; group++) {
    const directory = at(`docs/part-${group % 10}/group-${group}`);
    mkdirSync(directory, { recursive: true });
    for (let i = 0; i < 200; i++) writeFileSync(path.join(directory, `note-${i}.md`), text);
  }
  writeFileSync(at('docs/part-9/group-249/last.md'), 'Keep the probe area free.\n');
  const observe = async (action: () => Promise<any>) => {
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 5);
    const started = last;
    const result = await action();
    clearInterval(timer);
    return { result, longest, elapsed: performance.now() - started };
  };
  const searching = await observe(() => query({ kind: 'search', query: 'probe area' }));
  t.diagnostic(
    `${Math.round(searching.elapsed)} ms, longest pause ${searching.longest.toFixed(1)}`,
  );
  assert.ok(searching.elapsed < 5500);
  assert.ok(searching.longest < 100, `The main process paused for ${searching.longest} ms.`);
  // A slow computer may run out of time, and then has to say so.
  if (searching.result.complete)
    assert.deepEqual(found(searching.result), ['part-9/group-249/last.md']);
  else assert.match(searching.result.notes.join(), /Stopped after 5 seconds/);
  const control = new AbortController();
  const cancelling = await observe(() => {
    setTimeout(() => control.abort(new Error('cancelled')), 100);
    return query({ kind: 'search', query: 'absent' }, { signal: control.signal }).catch(
      (error: Error) => error.message,
    );
  });
  t.diagnostic(`cancelled after ${Math.round(cancelling.elapsed)} ms`);
  assert.equal(cancelling.result, 'cancelled');
  assert.ok(cancelling.elapsed < 1000);
  const settled = performance.now() + 2000;
  const workers = () => process.getActiveResourcesInfo().filter((name) => /Worker/.test(name));
  while (workers().length && performance.now() < settled)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(workers(), [], 'The search itself ended too.');
});
