import { glob, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unified } from 'unified';
import remarkParse from 'remark-parse';

const parser = unified().use(remarkParse);
const documentationIndex = 'docs/README.md';
const exampleIndex = 'docs/examples/README.md';
const pluginIndex = 'docs/plugins/README.md';
const entryPoints = [
  'README.md',
  'README.zh-CN.md',
  'CONTRIBUTING.md',
  'AGENTS.md',
  'DESIGN.md',
  'assets/README.md',
  'references/README.md',
  'tests/fixtures/README.md',
];

function visit(node, callback) {
  callback(node);
  for (const child of node.children ?? []) visit(child, callback);
}

function nodeText(node) {
  if (node.type === 'html') return '';
  return node.value ?? node.alt ?? (node.children ?? []).map(nodeText).join('');
}

function htmlAttributes(source) {
  const attributes = [];
  const html = source.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  for (const tag of html.matchAll(/<[a-z][\w:-]*\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    for (const match of tag[1].matchAll(
      /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
    )) {
      attributes.push({
        name: match[1].toLowerCase(),
        value: match[2] ?? match[3] ?? match[4] ?? '',
      });
    }
  }
  return attributes;
}

function anchors(tree) {
  const result = new Map();
  visit(tree, (node) => {
    if (node.type === 'heading') {
      const base = nodeText(node)
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}_\-\s]/gu, '')
        .replace(/\s/g, '-');
      let slug = base;
      for (let i = 1; result.has(slug); i++) slug = `${base}-${i}`;
      result.set(slug, node);
    } else if (node.type === 'html') {
      for (const { name, value } of htmlAttributes(node.value))
        if (name === 'id' || name === 'name') result.set(value, node);
    }
  });
  return result;
}

function checkGuideTitle(file, tree, title, issues) {
  const headings = tree.children.filter((node) => node.type === 'heading' && node.depth === 1);
  if (headings.length !== 1 || nodeText(headings[0]) !== title)
    issues.push({ file, line: 1, message: `Expected one guide title: ${title}` });
}

// Shared documents use uppercase names. Item guides follow file stems and
// plugin directories. References outside the catalog may repeat any guide.
function collectionGuides(files, index) {
  const directory = path.posix.dirname(index);
  return new Set(
    files.filter(
      (file) =>
        path.posix.dirname(file) === directory &&
        !/^[A-Z][A-Z0-9-]*\.md$/.test(path.posix.basename(file)),
    ),
  );
}

function catalogLinks(tree) {
  const links = [];
  let catalog = false;
  let group;
  for (const block of tree.children) {
    if (block.type === 'heading' && block.depth <= 2) {
      catalog = block.depth === 2 && nodeText(block) === 'Catalog';
      group = undefined;
    }
    if (!catalog) continue;
    if (block.type === 'heading' && block.depth === 3) group = nodeText(block);
    visit(block, (node) => {
      if (node.type === 'link' && /^[a-z0-9][a-z0-9-]*\.md$/.test(node.url))
        links.push({ node, group });
    });
  }
  return links;
}

// A valid link to a different study in the same API file is still misleading.
function checkPluginReference(root, file, reference, capabilities, trees, issues) {
  if (!capabilities.length) return;
  if (!reference) {
    issues.push({ file, line: 1, message: 'Link to the plugin’s API section.' });
    return;
  }
  const [name, fragment] = reference.url.split('#');
  const target = trees.get(path.join(root, path.dirname(file), name));
  const heading = target?.anchors?.get(fragment);
  if (!heading) return; // Missing files and anchors are reported by link validation.
  const missing = new Set(capabilities);
  const blocks = target.tree.children;
  const index = blocks.indexOf(heading);
  if (index < 0 || heading.type !== 'heading') {
    issues.push({ file, line: reference.position.start.line, message: 'Expected an API heading.' });
    return;
  }
  for (const block of blocks.slice(index + 1)) {
    if (block.type === 'heading' && block.depth <= heading.depth) break;
    visit(block, (node) => {
      if (node.type === 'inlineCode') missing.delete(node.value);
    });
  }
  for (const id of missing)
    issues.push({
      file,
      line: reference.position.start.line,
      message: `Missing ${id} in linked API section: ${reference.url}`,
    });
}

function checkPluginGuides(root, files, plugins, trees, issues) {
  const index = pluginIndex;
  const catalog = trees.get(path.join(root, index))?.tree;
  if (!catalog) return;
  const guides = collectionGuides(files, index);
  const links = catalogLinks(catalog);
  for (const [file, { name, id, contributes }] of plugins) {
    const url = path.posix.basename(file);
    const matches = links.filter(({ node }) => node.url === url);
    if (matches.length !== 1 || nodeText(matches[0].node) !== name)
      issues.push({
        file: index,
        line: matches[0]?.node.position.start.line ?? 1,
        message: `Expected plugin guide: [${name}](${url})`,
      });
    if (!guides.delete(file)) {
      issues.push({ file: index, line: 1, message: `Missing plugin guide: ${file}` });
      continue;
    }
    const tree = trees.get(path.join(root, file))?.tree;
    if (!tree) continue;
    checkGuideTitle(file, tree, name, issues);
    const identifiers = new Set([id, ...contributes.capabilities]);
    const sections = new Set(['Quick start', 'Capabilities', 'Verification']);
    let reference;
    visit(tree, (node) => {
      if (node.type === 'inlineCode') identifiers.delete(node.value);
      if (node.type === 'heading' && node.depth === 2) sections.delete(nodeText(node));
      if (node.type === 'link' && /^(?:[A-Z]+-)*API\.md#[\w-]+$/.test(node.url)) reference ??= node;
    });
    for (const section of sections)
      issues.push({ file, line: 1, message: `Missing plugin section: ${section}` });
    for (const identifier of identifiers)
      issues.push({ file, line: 1, message: `Undocumented plugin identifier: ${identifier}` });
    checkPluginReference(root, file, reference, contributes.capabilities, trees, issues);
  }
  for (const file of guides)
    issues.push({ file, line: 1, message: 'Plugin guide has no matching built-in manifest.' });
}

// Guides follow Home labels and file stems, independently of runtime IDs.
// Only the Catalog section lists projects in menu order.
function checkExampleGuides(root, files, trees, projects, issues) {
  const index = exampleIndex;
  const tree = trees.get(path.join(root, index))?.tree;
  if (!tree) return; // Already reported as unreadable.

  const guides = collectionGuides(files, index);
  const links = catalogLinks(tree);
  for (const [position, { project, title, guide, group: expectedGroup }] of projects.entries()) {
    const url = path.posix.basename(guide);
    const { node: link, group } = links[position] ?? {};
    if (!link || group !== expectedGroup || link.url !== url || nodeText(link) !== title)
      issues.push({
        file: index,
        line: link?.position.start.line ?? 1,
        message: `Catalog entry ${position + 1} must be [${title}](${url}) under ${expectedGroup}.`,
      });
    if (!guides.delete(guide)) {
      issues.push({ file: index, line: 1, message: `Missing example guide: ${guide}` });
      continue;
    }
    const guideTree = trees.get(path.join(root, guide))?.tree;
    if (!guideTree) continue;
    checkGuideTitle(guide, guideTree, title, issues);
    let linked = false;
    visit(guideTree, (node) => {
      if (node.type === 'link' && node.url === project) linked = true;
    });
    if (!linked)
      issues.push({ file: guide, line: 1, message: `Missing original project link: ${project}` });
  }
  for (const { node: link } of links.slice(projects.length))
    issues.push({ file: index, line: link.position.start.line, message: 'Extra catalog entry.' });
  for (const file of guides)
    issues.push({ file, line: 1, message: 'Example guide has no matching Home project.' });
}

/**
 * Check maintained application docs only; upstream material stays byte-for-byte intact.
 * @param {string} root
 * @param {string[]} [files]
 */
export async function checkDocumentation(root, files) {
  root = path.resolve(root);
  const projects = [];
  if (!files || files.includes(exampleIndex)) {
    const { examples, references } = JSON.parse(
      await readFile(path.join(root, 'resources/example-catalog/home-manifest.json'), 'utf8'),
    );
    for (const [group, entries] of [
      ['Examples', examples],
      ['Reference circuits', references],
    ]) {
      for (const { root, directory, file, title } of entries)
        projects.push({
          title,
          group,
          guide: `docs/examples/${file}.md`,
          project: `../../${root}/${directory}/${file}.kicad_pro`,
        });
    }
  }
  const plugins = new Map();
  if (!files || files.includes(pluginIndex)) {
    // Pinned resources may contain independent upstream manifests.
    for await (const manifest of glob('plugins/*/manifest.json', { cwd: root })) {
      const directory = path.basename(path.dirname(manifest));
      plugins.set(
        `docs/plugins/${directory}.md`,
        JSON.parse(await readFile(path.join(root, manifest), 'utf8')),
      );
    }
  }
  if (!files) {
    const documents = new Set([...entryPoints, documentationIndex, exampleIndex, pluginIndex]);
    for await (const file of glob('docs/**/*.md', { cwd: root }))
      documents.add(file.split(path.sep).join('/'));
    files = [...documents].sort();
  }
  const { scripts = {} } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const issues = [];
  const trees = new Map();
  const targets = new Map();
  const navigation = new Map();
  async function document(file) {
    if (!trees.has(file)) {
      const source = await readFile(file, 'utf8');
      trees.set(file, { source, tree: parser.parse(source) });
    }
    return trees.get(file);
  }
  async function targetInfo(file) {
    if (!targets.has(file)) targets.set(file, await stat(file));
    return targets.get(file);
  }
  let links = 0;
  for (const file of files) {
    const absolute = path.resolve(root, file);
    if (file.startsWith('docs/') || file === 'DESIGN.md') navigation.set(file, new Set());
    const report = (line, message) => issues.push({ file, line, message });
    let source, tree;
    try {
      ({ source, tree } = await document(absolute));
    } catch {
      report(1, 'Document is missing or unreadable.');
      continue;
    }
    const references = [];
    const usedDefinitions = new Set();
    visit(tree, (node) => {
      // Verification tables use bare script names. Commands use repository paths.
      if (node.type === 'inlineCode') {
        for (const word of node.value.split(/\s+/)) {
          if (/^(?:tests|scripts)\/[\w./-]+\.(?:[cm]?[jt]s|tsx|py)$/.test(word))
            references.push({ url: '/' + word, line: node.position.start.line });
          else if (/^(?:check|benchmark)-[\w-]+\.(?:mjs|ts|py)$/.test(word))
            references.push({ url: '/scripts/' + word, line: node.position.start.line });
        }
      }
      // Product copy uses one spelling. Code spans/fences can represent current
      // protocol and storage identifiers, or quoted source evidence.
      if (node.type === 'text' || node.type === 'image') {
        const value = node.type === 'image' ? (node.alt ?? '') : node.value;
        for (const match of value.matchAll(/\bopen(?:ee|pe)\b/gi)) {
          if (match[0] !== 'OpenPE')
            report(
              node.position.start.line + value.slice(0, match.index).split('\n').length - 1,
              `Product name must be OpenPE, not ${JSON.stringify(match[0])}; format code and quoted source identifiers as inline code.`,
            );
        }
      }
      if (node.type === 'linkReference') usedDefinitions.add(node.identifier);
      if (['link', 'image', 'definition'].includes(node.type))
        references.push({
          url: node.url,
          line: node.position.start.line,
          link: node.type === 'link',
          definition: node.type === 'definition' ? node.identifier : undefined,
        });
      if (node.type === 'html') {
        for (const { name, value } of htmlAttributes(node.value))
          if (name === 'href' || name === 'src')
            references.push({ url: value, line: node.position.start.line, link: name === 'href' });
      }
    });
    for (const { url, line, link, definition } of references) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) continue;
      links++;
      try {
        const [target, fragment] = url.split('#', 2);
        const filename = decodeURIComponent(target.split('?', 1)[0]);
        const resolved = !filename
          ? absolute
          : filename.startsWith('/')
            ? path.resolve(root, `.${filename}`)
            : path.resolve(path.dirname(absolute), filename);
        const relative = path.relative(root, resolved);
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
          throw new Error('Target leaves the repository.');
        const info = await targetInfo(resolved);
        if ((link || usedDefinitions.has(definition)) && info.isFile() && resolved.endsWith('.md'))
          navigation.get(file)?.add(relative.split(path.sep).join('/'));
        if (fragment && info.isFile() && resolved.endsWith('.md')) {
          const targetDoc = await document(resolved);
          targetDoc.anchors ??= anchors(targetDoc.tree);
          if (!targetDoc.anchors.has(decodeURIComponent(fragment)))
            throw new Error('Heading or explicit anchor is missing.');
        }
      } catch (error) {
        report(line, `Invalid local link ${JSON.stringify(url)}: ${error.message}`);
      }
    }
    for (const match of source.matchAll(/\bnpm run ([a-z\d:_.-]+)/gi)) {
      if (!Object.hasOwn(scripts, match[1]))
        report(source.slice(0, match.index).split('\n').length, `Unknown npm script: ${match[1]}`);
    }
  }
  // Links back to an index or within an isolated group do not make a guide discoverable.
  if (navigation.has(documentationIndex)) {
    const reachable = new Set([documentationIndex]);
    for (const file of reachable)
      for (const target of navigation.get(file) ?? []) reachable.add(target);
    for (const file of navigation.keys())
      if (!reachable.has(file))
        issues.push({
          file,
          line: 1,
          message: `No link from ${documentationIndex} reaches this page.`,
        });
  }
  if (files.includes(exampleIndex)) checkExampleGuides(root, files, trees, projects, issues);
  if (files.includes(pluginIndex)) checkPluginGuides(root, files, plugins, trees, issues);
  return { documents: files.length, links, issues };
}

export async function reportDocumentation(root) {
  const result = await checkDocumentation(root);
  for (const issue of result.issues) console.error(`${issue.file}:${issue.line}: ${issue.message}`);
  if (result.issues.length) process.exitCode = 1;
  else
    console.log(
      `Documentation passed (${result.documents} documents, ${result.links} local links).`,
    );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await reportDocumentation(fileURLToPath(new URL('..', import.meta.url)));
