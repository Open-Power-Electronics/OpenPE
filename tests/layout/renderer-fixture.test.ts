import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Script } from 'node:vm';
import { buildRendererFixture } from '../../scripts/test-support/renderer.mjs';

test('Layout and inspector fixtures load generated CSS before their single browser script', async () => {
  const sheets = await Promise.all(
    ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'].map((file) =>
      readFile(file, 'utf8'),
    ),
  );
  for (const options of [
    {
      layoutEditor:
        "import Editor from './components/layout/LayoutEditor'; window.Editor = Editor;",
    },
    {
      entry: new URL('../../scripts/ui/support/compact-properties.jsx', import.meta.url),
      reactMode: 'production',
    },
  ]) {
    const styles: string[] = [];
    let loaded = false;
    const mount = await buildRendererFixture(options);
    await mount({
      addStyleTag({ content }: { content: string }) {
        assert.equal(loaded, false);
        styles.push(content);
      },
      addScriptTag({ content }: { content: string }) {
        assert.equal(loaded, false);
        new Script(content);
        loaded = true;
      },
    });
    assert.ok(loaded);
    assert.deepEqual(styles.slice(0, sheets.length), sheets);
    assert.match(styles[sheets.length], /\.module\.css/);
    if (options.layoutEditor) assert.match(styles[sheets.length + 1], /\.layout-editor\{/);
  }
});

test('Inline JSX uses the same automatic runtime as the workspace entry', async () => {
  const mount = await buildRendererFixture({
    entry: 'globalThis.element = <article id="fixture" />;',
    layoutStyles: false,
  });
  const context: { element?: { type: string; props: { id: string } } } = {};
  await mount({
    addStyleTag() {},
    addScriptTag({ content }: { content: string }) {
      new Script(content).runInNewContext(context);
    },
  });
  assert.equal(context.element?.type, 'article');
  assert.equal(context.element.props.id, 'fixture');
});
