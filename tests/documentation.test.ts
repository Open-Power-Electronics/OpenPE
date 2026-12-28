import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { checkDocumentation } from '../scripts/check-docs.mjs';

async function fixture(t: TestContext, files: Record<string, string>, selected = ['README.md']) {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, 'documentation-'));
  t.after(async () => {
    assert.ok(path.resolve(directory).startsWith(`${parent}${path.sep}`));
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({ scripts: { test: 'test' } }),
  );
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(directory, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return checkDocumentation(directory, selected);
}

test('maintained documentation has consistent branding, local links and npm commands', async () => {
  const result = await checkDocumentation(path.resolve('.'));
  assert.deepEqual(result.issues, []);
});

test('feature guides need a path from the documentation index, including across folders', async (t) => {
  const files = {
    'docs/README.md':
      '[Design](../DESIGN.md)\n\n[Feature][guide]\n\n[guide]: feature/README.md\n[unused]: other/README.md',
    'DESIGN.md': '[Controls](docs/feature/controls.md)',
    'docs/feature/README.md': '[API](API.md#queries)',
    'docs/feature/API.md': '# Example API\n\n## Queries\n\n[Feature](README.md)',
    'docs/feature/controls.md': '[Design](../../DESIGN.md)',
    'docs/other/README.md': '[Topic](topic.md) · [Index](../README.md)',
    'docs/other/topic.md': '[Other](README.md)',
  };
  const result = await fixture(t, files, Object.keys(files));
  assert.deepEqual(
    result.issues.map(({ file }) => file),
    ['docs/other/README.md', 'docs/other/topic.md'],
  );
  assert.ok(result.issues.every(({ message }) => message.includes('docs/README.md')));
});

test('plugin guides match their own manifests without checking pinned reference documents', async (t) => {
  const index = 'docs/plugins/README.md';
  const guide = 'docs/plugins/example.md';
  const files = {
    'plugins/example/manifest.json': JSON.stringify({
      name: 'Sample Tool',
      id: 'tool@openpe',
      projectDirectory: 'saved-tool-results',
      contributes: { capabilities: ['tool.inspect', 'tool.cancel'] },
    }),
    'plugins/example/resources/manifest.json': '{}',
    'plugins/example/resources/SKILL.md': '[Upstream](absent.md)',
    'docs/plugins/ANALYSIS-API.md':
      '# Shared analysis commands\n\n## Tool\n\n`tool.inspect`\n\n### Stop\n\n`tool.cancel`',
    [index]: '## Catalog\n\n[Sample Tool](example.md)\n\n## See also\n\n[Sample Tool](example.md)',
    [guide]:
      '# Sample Tool\n\n[API](ANALYSIS-API.md#tool)\n\n`tool@openpe`\n\n## Quick start\n\n## Capabilities\n\n`tool.inspect` and `tool.cancel`\n\n## Verification',
  };
  const selected = [index, guide, 'docs/plugins/ANALYSIS-API.md'];
  assert.deepEqual((await fixture(t, files, selected)).issues, []);
  const misplaced = await fixture(
    t,
    {
      ...files,
      'docs/plugins/ANALYSIS-API.md':
        '# Shared analysis commands\n\n## Tool\n\n`tool.inspect`\n\n## Other\n\n`tool.cancel`',
    },
    selected,
  );
  assert.deepEqual(
    misplaced.issues.map(({ message }) => message),
    ['Missing tool.cancel in linked API section: ANALYSIS-API.md#tool'],
  );
  const result = await fixture(
    t,
    {
      ...files,
      [index]: '## Catalog\n\n[Old name](example.md)\n\n## See also\n\n[Sample Tool](example.md)',
      [guide]: '# Old name\n\n`tool@openpe`\n\n## Capabilities\n\n`tool.inspect`',
    },
    selected,
  );
  assert.deepEqual(
    result.issues.map(({ message }) => message),
    [
      'Expected plugin guide: [Sample Tool](example.md)',
      'Expected one guide title: Sample Tool',
      'Missing plugin section: Quick start',
      'Missing plugin section: Verification',
      'Undocumented plugin identifier: tool.cancel',
      'Link to the plugin’s API section.',
    ],
  );

  const extra = 'docs/plugins/retired.md';
  const mismatch = await fixture(t, { ...files, [extra]: '# Retired' }, [index, extra]);
  assert.deepEqual(
    mismatch.issues.map(({ message }) => message),
    [
      'Missing plugin guide: docs/plugins/example.md',
      'Plugin guide has no matching built-in manifest.',
    ],
  );
});

test('example guides follow Home groups, titles, file stems and original projects', async (t) => {
  const project = { root: 'examples', directory: 'flyback-board', file: 'flyback' };
  const example = '[Flyback](flyback.md)';
  const reference = '[Buck](buck.md)';
  const files = {
    'resources/example-catalog/home-manifest.json': JSON.stringify({
      examples: [{ ...project, id: 'flyback-demo', title: 'Flyback' }],
      references: [{ root: 'examples', directory: 'references/buck', file: 'buck', title: 'Buck' }],
    }),
    'docs/examples/README.md': `## Catalog\n\n### Examples\n\n${example}\n\n### Reference circuits\n\n${reference}\n\n## Enclosures\n\n${example}`,
    'docs/examples/flyback.md':
      '# Flyback\n\n[Project](../../examples/flyback-board/flyback.kicad_pro)',
    'docs/examples/buck.md': '# Buck\n\n[Project](../../examples/references/buck/buck.kicad_pro)',
    'examples/flyback-board/flyback.kicad_pro': '{}',
    'examples/references/buck/buck.kicad_pro': '{}',
  };
  const selected = Object.keys(files).filter((file) => file.endsWith('.md'));
  assert.deepEqual((await fixture(t, files, selected)).issues, []);

  const result = await fixture(
    t,
    {
      ...files,
      'docs/examples/README.md': `## Catalog\n\n### Examples\n\n${reference}\n${example}\n${reference}`,
      'docs/examples/buck.md':
        '# Old title\n\n[Missing](missing.md)\n[Project](../../examples/flyback-board/flyback.kicad_pro)',
      'docs/examples/extra.md': '# Extra',
    },
    [...selected, 'docs/examples/extra.md'],
  );
  const messages = result.issues.map(({ message }) => message).join('\n');
  assert.match(messages, /entry 1 must be \[Flyback\]/);
  assert.match(messages, /Expected one guide title: Buck/);
  assert.match(messages, /Missing original project link: .*buck\.kicad_pro/);
  assert.match(messages, /Extra catalog entry/);
  assert.match(messages, /missing\.md/);
  assert.match(messages, /no matching Home project/);

  const missing = await fixture(
    t,
    {
      ...files,
      'docs/examples/README.md': `## Catalog\n\n### Examples\n\n${example}\n${reference}`,
    },
    ['docs/examples/README.md', 'docs/examples/flyback.md'],
  );
  assert.deepEqual(
    missing.issues.map(({ message }) => message),
    [
      `Catalog entry 2 must be ${reference} under Reference circuits.`,
      'Missing example guide: docs/examples/buck.md',
    ],
  );
});

test('documentation rejects retired branding and inconsistent case in visible copy', async (t) => {
  const retiredBrand = ['Open', 'EE'].join('');
  const result = await fixture(t, {
    'README.md': `# ${retiredBrand}\n\nUse OpenPe with [Openpe](https://example.invalid).\n\n![${retiredBrand} Home](assets/home.svg)\n\nOpenPE is the product name.`,
    'assets/home.svg': '<svg/>',
  });
  assert.deepEqual(
    result.issues.map((issue: { line: number }) => issue.line),
    [1, 3, 3, 5],
  );
  assert.ok(result.issues.every((issue: { message: string }) => issue.message.includes('OpenPE')));
});

test('documentation permits current identifiers and original source URLs in code and links', async (t) => {
  const result = await fixture(t, {
    'README.md':
      '# OpenPE\n\nUse `window.openpe`, `X-OpenPE-Token`, `OPENPE_DATA_DIR`, `OpenPE`, `openpe` and `spice-simulation@openpe`.\n\n[Source](https://openpe.invalid/OpenPE)\n\n```json\n{"format":"openpe","author":"OpenPE"}\n```',
  });
  assert.deepEqual(result.issues, []);
});

test('documentation resolves relative, root, encoded and reference links with heading anchors', async (t) => {
  const result = await fixture(t, {
    'README.md':
      '[Native](docs/Native%20Source.md#source--value)\n[Again][native]\n\n[native]: /docs/Native%20Source.md#source--value-1\n\n<img src="assets/mark.svg" />\n\n[Explicit](docs/Native%20Source.md#custom)\n`npm run test`',
    'docs/Native Source.md': '# Source & `Value`\n# Source & `Value`\n<a id="custom"></a>',
    'assets/mark.svg': '<svg/>',
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.links, 4);
});

test('documentation reports broken files, anchors, escaping paths and npm scripts', async (t) => {
  const result = await fixture(t, {
    'README.md':
      '[Missing](missing.md)\n[Anchor](target.md#removed)\n[Outside](../outside.md)\n`npm run removed`',
    'target.md': '# Current',
  });
  assert.equal(result.issues.length, 4);
  assert.deepEqual(
    result.issues.map((issue: { line: number }) => issue.line),
    [1, 2, 3, 4],
  );
});

test('documentation ignores external URLs and link examples inside code fences', async (t) => {
  const result = await fixture(t, {
    'README.md':
      '[Remote](https://example.invalid/page#heading)\n[Mail](mailto:example@example.invalid)\n```md\n[Example](missing.md)\n```',
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.links, 0);
});

test('verification references resolve exact test and script names while allowing patterns', async (t) => {
  const result = await fixture(t, {
    'README.md': [
      '`npm test -- tests/active.test.ts tests/removed.test.ts`',
      '`node --import tsx scripts/check-current.ts` and `check-removed.mjs --quick`',
      '`tests/*.test.ts` and `node scripts/<name>.mjs`',
      '`benchmark-active.mjs`',
    ].join('\n'),
    'tests/active.test.ts': '',
    'scripts/check-current.ts': '',
    'scripts/benchmark-active.mjs': '',
  });
  assert.equal(result.links, 5);
  assert.deepEqual(
    result.issues.map(({ line }) => line),
    [1, 2],
  );
  assert.match(result.issues[0].message, /removed\.test\.ts/);
  assert.match(result.issues[1].message, /check-removed\.mjs/);
});

test('documentation reads real HTML attributes and excludes tags from heading anchors', async (t) => {
  const result = await fixture(t, {
    'README.md':
      '[Heading](target.md#native-source)\n[Missing anchor](target.md#absent)\n\n<div data-src="missing.png" title="src=missing.png"></div>\n\n<!-- <img src="missing.png"> -->\n\n<img src="assets/mark.svg">\n\n`npm run test.missing`',
    'target.md':
      '# Native <code>Source</code>\n\n<div data-id="absent"></div>\n\n<!-- <a id="absent"></a> -->',
    'assets/mark.svg': '<svg/>',
  });
  assert.equal(result.links, 3);
  assert.deepEqual(
    result.issues.map((issue: { message: string }) => issue.message),
    [
      'Invalid local link "target.md#absent": Heading or explicit anchor is missing.',
      'Unknown npm script: test.missing',
    ],
  );
});
