import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ProjectFileComparison from '../../components/project/ProjectFileComparison';
import { compareProjectFiles } from '../../lib/project/history';
import type { KiCadProjectFile } from '../../lib/kicad/project';

const name = 'notes.txt';

function compare(before: KiCadProjectFile[], after: KiCadProjectFile[]) {
  const [change] = compareProjectFiles(
    { entry: name, files: before },
    { entry: name, files: after },
  );
  return renderToStaticMarkup(
    createElement(ProjectFileComparison, {
      change,
      beforeLabel: 'Initial design',
      afterLabel: 'Worktree',
    }),
  );
}

test('a pure insertion or deletion keeps the untouched side neutral', () => {
  const original = [{ name, source: 'a\nb\n' }];
  const inserted = [{ name, source: 'a\nnew\nb\n' }];
  const added = compare(original, inserted);
  assert.match(added, /<strong>Before<\/strong><span>Initial design<\/span>/);
  assert.match(added, /<strong>After<\/strong><span>Worktree<\/span>/);
  assert.doesNotMatch(added, /data-change="removed"/);
  assert.match(added, /<span>\+<\/span><\/span><code>new<\/code>/);
  const removed = compare(inserted, original);
  assert.doesNotMatch(removed, /data-change="added"/);
  assert.match(removed, /<span>−<\/span><\/span><code>new<\/code>/);
});

test('file comparisons identify encoding-only changes, missing revisions and binary sizes', () => {
  const latin1 = [{ name, source: 'µF', encoding: 'latin1' as const }];
  const utf8 = [{ name, source: 'µF' }];
  const html = compare(latin1, utf8);
  assert.match(html, /ISO-8859-1/);
  assert.match(html, /UTF-8/);
  assert.doesNotMatch(html, /data-change="(?:added|removed)"/);
  const binary = compare([], [{ name, source: '\u0000Ω' }]);
  assert.match(binary, /File not present in this version/);
  assert.match(binary, /Binary file · 3 bytes/);
  assert.doesNotMatch(binary, /history-diff-line/);
});

test('long comparisons keep excerpt notices outside both scrolling code areas', () => {
  const lines = 'a\n'.repeat(250);
  const html = compare([{ name, source: lines }], [{ name, source: lines.replaceAll('a', 'b') }]);
  assert.equal(
    html.match(/<\/pre><\/div><p class="history-preview-notice">File excerpt · Lines 1–160/g)
      ?.length,
    2,
  );
  assert.equal(html.match(/class="history-diff-line"/g)?.length, 320);
});
