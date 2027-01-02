import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../fixtures/temporary-directory';
import { startServer } from '../../server/index.mjs';
import { gridSpacingOptions } from '../../lib/schematic/layers';
import { layoutGridSpacingOptions } from '../../lib/layout-grid';
import { leftButtonDragOptions } from '../../lib/selection-drag';
import {
  defaultAppearance,
  parseAppearance,
  textSizePresets,
  sourceWhitespaceOptions,
  validateAppearance,
  appearanceVariables,
  appearanceSizes,
  activeProfile,
  profileColors,
  smartPunctuationEdit,
} from '../../lib/appearance';
import { defaultPartsList } from '../../lib/parts-list-preferences';

test('appearance persists across service origins without creating or changing project recovery', async (t) => {
  assert.equal(defaultAppearance.gridSpacing, 0.5);
  assert.equal(defaultAppearance.layoutGridSpacing, defaultAppearance.gridSpacing);
  assert.equal(defaultAppearance.modelGridSpacing, defaultAppearance.gridSpacing);
  const dir = await temporaryDirectory(t, 'appearance');
  let server = await startServer({ dataDir: dir });
  const request = (body?: unknown, origin?: string) =>
    fetch(server.base + '/api/appearance', {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'X-OpenPE-Token': server.token,
        'Content-Type': 'application/json',
        ...(origin ? { Origin: origin } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    assert.deepEqual(await (await request()).json(), defaultAppearance);
    assert.equal((await readdir(dir)).includes('appearance-v1.json'), false);
    assert.equal((await readdir(dir)).includes('openpe-workspace-v2.json'), false);
    assert.equal((await fetch(server.base + '/api/appearance')).status, 401);
    assert.equal((await request(defaultAppearance, 'https://example.com')).status, 403);
    const recovery = '{preserved recovery}';
    await writeFile(path.join(dir, 'openpe-workspace-v2.json'), recovery);
    const chosen = {
      ...structuredClone(defaultAppearance),
      theme: 'dark',
      textSize: 'large',
      motion: 'reduced',
      homeColumns: 4,
      partsLists: {
        ['recent:' + 'c'.repeat(64)]: { ...defaultPartsList, order: [...defaultPartsList.order].reverse(), widths: { value: 214 } },
      },
      showSubsheetPreviews: false,
      showLayoutScaleBar: true,
      sourceWhitespace: 'rainbow',
      gridSpacing: 5,
      modelGridSpacing: 10,
      schematicLayers: {
        ...defaultAppearance.schematicLayers,
        values: false,
        pinNumbers: false,
        grid: false,
      },
    };
    for (const textSize of Object.keys(textSizePresets)) {
      const settings = { ...chosen, textSize };
      assert.equal((await request(settings)).status, 200);
      assert.deepEqual(await (await request()).json(), settings);
      assert.deepEqual(
        parseAppearance(await readFile(path.join(dir, 'appearance-v1.json'), 'utf8')),
        settings,
      );
    }
    for (const { value: sourceWhitespace } of sourceWhitespaceOptions) {
      const settings = { ...chosen, sourceWhitespace };
      assert.equal((await request(settings)).status, 200);
      assert.deepEqual(await (await request()).json(), settings);
    }
    for (const { value: leftButtonDrag } of leftButtonDragOptions) {
      const settings = { ...chosen, leftButtonDrag };
      assert.equal((await request(settings)).status, 200);
      assert.deepEqual(await (await request()).json(), settings);
    }
    for (const gridSpacing of gridSpacingOptions) {
      const settings = { ...chosen, gridSpacing };
      assert.equal((await request(settings)).status, 200);
      assert.deepEqual(await (await request()).json(), settings);
    }
    assert.equal((await request(chosen)).status, 200);
    for (const layoutGridSpacing of layoutGridSpacingOptions) {
      const settings = { ...chosen, layoutGridSpacing };
      assert.equal((await request(settings)).status, 200);
      assert.deepEqual(await (await request()).json(), settings);
      assert.deepEqual(
        parseAppearance(await readFile(path.join(dir, 'appearance-v1.json'), 'utf8')),
        settings,
      );
    }
    for (const modelGridSpacing of gridSpacingOptions) {
      const settings = { ...chosen, modelGridSpacing };
      assert.equal((await request(settings)).status, 200);
      assert.deepEqual(await (await request()).json(), settings);
      assert.deepEqual(
        parseAppearance(await readFile(path.join(dir, 'appearance-v1.json'), 'utf8')),
        settings,
      );
    }
    assert.equal((await request(chosen)).status, 200);
    const saved = await readFile(path.join(dir, 'appearance-v1.json'), 'utf8');
    for (const invalid of [
      ...[0, -2, 3, 100, '2', null, [2]].map((gridSpacing) => ({ ...chosen, gridSpacing })),
      ...[0, -2, 3, 100, '2', null, [2]].map((modelGridSpacing) => ({
        ...chosen,
        modelGridSpacing,
      })),
      ...[0, 0.01, 0.05, 0.6, 1.1, 2, '0.1', null, [0.1]].map((layoutGridSpacing) => ({
        ...chosen,
        layoutGridSpacing,
      })),
      { ...chosen, schematicLayers: { wires: 'hidden' } },
      { ...chosen, schematicLayers: { unknown: true } },
      { ...chosen, schematicLayers: null },
      { ...chosen, theme: ['dark'] },
      { ...chosen, theme: 'unknown' },
      { ...chosen, textSize: 'huge' },
      { ...chosen, textSize: 19 },
      { ...chosen, motion: 'fast' },
      { ...chosen, sourceWhitespace: 'unknown' },
      { ...chosen, leftButtonDrag: 'unknown' },
      { ...chosen, leftButtonDrag: null },
      { ...chosen, leftButtonDrag: ['select'] },
      { ...chosen, sourceWhitespace: null },
      { ...chosen, sourceWhitespace: ['rainbow'] },
      { ...chosen, sourceWhitespace: 'markers' },
      { ...chosen, sourceWhitespace: 'none' },
      { ...chosen, path: '../openpe-workspace-v2.json' },
      { ...chosen, partsLists: { '../project': defaultPartsList } },
      { ...chosen, partsLists: { 'drawing:root': { ...defaultPartsList, widths: { ref: -1 } } } },
      { ...chosen, partsLists: { 'drawing:root': { ...defaultPartsList, order: ['value','value'] } } },
      { ...chosen, uiSize: 21 },
      { ...chosen, contentSize: 11 },
      { ...chosen, codeSize: 14.5 },
      { ...chosen, contrast: 101 },
      { ...chosen, sidebarOpacity: 0 },
      { ...chosen, fullWidth: 'true' },
      ...[null, 1, 'false', [true], {}].flatMap((value) => [
        { ...chosen, showSubsheetPreviews: value },
        { ...chosen, showLayoutScaleBar: value },
      ]),
      ...[null, 0, 7, 1.5, '3', true].map((homeColumns) => ({ ...chosen, homeColumns })),
      {
        ...chosen,
        profiles: {
          ...chosen.profiles,
          shared: { ...chosen.profiles.shared, background: 'url(file:///secret)' },
        },
      },
      {
        ...chosen,
        profiles: {
          ...chosen.profiles,
          shared: { ...chosen.profiles.shared, uiFont: 'remote-font' },
        },
      },
      { ...chosen, profiles: { ...chosen.profiles, extra: {} } },
      {},
    ])
      assert.equal((await request(invalid)).status, 400);
    assert.equal(await readFile(path.join(dir, 'appearance-v1.json'), 'utf8'), saved);
    const originalBase = server.base;
    const restarted = await startServer({ dataDir: dir });
    await server.close();
    server = restarted;
    assert.notEqual(server.base, originalBase);
    assert.deepEqual(await (await request()).json(), chosen);
    for (const retired of [
      { theme: 'dark', textSize: 'large', motion: 'reduced' },
      ...['markers', 'none'].map((sourceWhitespace) => ({ ...chosen, sourceWhitespace })),
      { ...chosen, layoutGridSpacing: 0.05 },
      ...Object.keys(defaultAppearance).map((missing) =>
        Object.fromEntries(Object.entries(chosen).filter(([key]) => key !== missing)),
      ),
    ]) {
      const oldText = JSON.stringify(retired);
      await writeFile(path.join(dir, 'appearance-v1.json'), oldText);
      assert.equal((await request()).status, 500);
      assert.equal(await readFile(path.join(dir, 'appearance-v1.json'), 'utf8'), oldText);
    }
    assert.equal(await readFile(path.join(dir, 'openpe-workspace-v2.json'), 'utf8'), recovery);
    const customized = structuredClone(defaultAppearance);
    customized.separateModes = true;
    customized.uiSize = 18;
    customized.contentSize = 22;
    customized.codeSize = 16;
    customized.fullWidth = true;
    customized.smartPunctuation = true;
    customized.motion = 'full';
    customized.contrast = 75;
    customized.profiles.light = {
      ...customized.profiles.light,
      preset: 'paper',
      uiFont: 'technical',
      contentStyle: 'italic',
    };
    customized.profiles.dark = {
      ...customized.profiles.dark,
      background: '#181b22',
      foreground: '#eeeeee',
      accent: '#88aaff',
      codeFont: 'consolas',
      codeStyle: 'medium',
    };
    // The v1 storage fields must round-trip without affecting either theme.
    const savedProfile = { ...customized, translucentSidebar: true, sidebarOpacity: 70 };
    assert.equal((await request(savedProfile)).status, 200);
    const nextServer = await startServer({ dataDir: dir });
    await server.close();
    server = nextServer;
    const restored = await (await request()).json();
    assert.deepEqual(restored, savedProfile);
    for (const mode of ['light', 'dark'] as const)
      assert.deepEqual(appearanceVariables(restored, mode), appearanceVariables(customized, mode));
    assert.equal(await readFile(path.join(dir, 'openpe-workspace-v2.json'), 'utf8'), recovery);
    await writeFile(path.join(dir, 'appearance-v1.json'), '{broken');
    assert.equal((await request()).status, 500);
    assert.equal(await readFile(path.join(dir, 'appearance-v1.json'), 'utf8'), '{broken');
  } finally {
    await server.close();
  }
});

test('Layout preference is authenticated, strictly validated and persists independently', async (t) => {
  const dir = await temporaryDirectory(t, 'layout-preferences');
  const file = path.join(dir, 'layout-preferences-v1.json');
  let server = await startServer({ dataDir: dir });
  const request = (body?: unknown, origin?: string) =>
    fetch(server.base + '/api/layout-preferences', {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'X-OpenPE-Token': server.token,
        'Content-Type': 'application/json',
        ...(origin ? { Origin: origin } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    assert.equal((await fetch(server.base + '/api/layout-preferences')).status, 401);
    assert.deepEqual(await (await request()).json(), { placementSuggestions: false });
    const enabled = { placementSuggestions: true };
    assert.equal((await request(enabled, 'https://example.com')).status, 403);
    assert.deepEqual(await (await request(enabled)).json(), enabled);
    for (const invalid of [{}, { placementSuggestions: 'true' }, { ...enabled, extra: true }])
      assert.equal((await request(invalid)).status, 400);
    const nextServer = await startServer({ dataDir: dir });
    await server.close();
    server = nextServer;
    assert.deepEqual(await (await request()).json(), enabled);
    const files = await readdir(dir);
    assert.ok(!files.includes('appearance-v1.json'));
    assert.ok(!files.includes('openpe-workspace-v2.json'));
    await writeFile(file, '{}');
    assert.equal((await request()).status, 500);
    assert.equal(await readFile(file, 'utf8'), '{}');
  } finally {
    await server.close();
  }
});

test('appearance profiles, independent typography and reset produce isolated style variables', () => {
  const a = structuredClone(defaultAppearance);
  assert.equal(profileColors(activeProfile(a, 'light'), 'light').accent, '#47933c');
  assert.equal(profileColors(activeProfile(a, 'dark'), 'dark').accent, '#47933c');
  assert.equal(appearanceVariables(a, 'light')['--profile-accent'], '#47933c');
  assert.equal(appearanceVariables(a, 'dark')['--profile-accent'], '#47933c');
  const strongerContrast = appearanceVariables({ ...a, contrast: 80 }, 'light');
  assert.equal(strongerContrast['--profile-accent'], '#47933c');
  assert.deepEqual(appearanceSizes(a), { ui: 15, content: 15, code: 14 });
  a.textSize = 'large';
  assert.deepEqual(appearanceSizes(a), { ui: 17, content: 17, code: 16 });
  a.uiSize = 13;
  a.contentSize = 24;
  a.codeSize = 18;
  a.separateModes = true;
  a.profiles.light = { ...a.profiles.light, preset: 'paper', uiFont: 'technical' };
  assert.deepEqual(profileColors(a.profiles.light, 'dark'), {
    background: '#2d261e',
    foreground: '#eee2ca',
    accent: '#b1c58a',
  });
  a.profiles.dark = {
    ...a.profiles.dark,
    background: '#121212',
    foreground: '#efefef',
    accent: '#66ccff',
    contentFont: 'serif',
    codeFont: 'courier',
    codeStyle: 'italic',
  };
  assert.equal(activeProfile(a, 'light').preset, 'paper');
  const light = appearanceVariables(a, 'light');
  const dark = appearanceVariables(a, 'dark');
  assert.equal(light['--surface'], '#f7f1e3');
  assert.equal(light['--text-strong'], '#3d3328');
  assert.equal(light['--profile-accent'], '#526a3b');
  assert.match(light['--ui-font'], /Bahnschrift/);
  assert.equal(dark['--surface'], '#121212');
  assert.equal(dark['--profile-accent'], '#66ccff');
  assert.equal(dark['--font-step'], '-2px');
  assert.equal(dark['--content-size'], '24px');
  assert.equal(dark['--code-size'], '18px');
  assert.match(dark['--content-font'], /Georgia/);
  assert.match(dark['--code-font'], /Courier/);
  assert.equal(dark['--code-style'], 'italic');
  a.separateModes = false;
  const sharedDefaults = { light: appearanceVariables(a, 'light'), dark: appearanceVariables(a, 'dark') };
  a.profiles.shared.accent = '#f97316';
  for (const mode of ['light', 'dark'] as const) {
    assert.deepEqual(appearanceVariables(a, mode), {
      ...sharedDefaults[mode],
      '--profile-accent': '#f97316',
    });
  }
  assert.equal(appearanceVariables(a, 'dark')['--surface'], undefined);
  a.contrast = 100;
  assert.notEqual(
    appearanceVariables(a, 'dark')['--line'],
    appearanceVariables({ ...a, contrast: 10 }, 'dark')['--line'],
  );
  assert.equal(appearanceVariables(defaultAppearance, 'light')['--surface'], undefined);
  const restored = parseAppearance(JSON.stringify(a));
  assert.deepEqual(restored, a);
  restored.profiles.light.accent = '#ff0000';
  assert.equal(a.profiles.light.accent, null);
  for (const bad of [NaN, Infinity, -1, '16', 16.5])
    assert.throws(() => validateAppearance({ ...a, uiSize: bad }));
});

test('smart punctuation edits only the typed prose suffix and preserves numeric units and code', () => {
  for (const [input, expected] of [
    ['Wait...', 'Wait…'],
    ['Input ->', 'Input →'],
    ['Output <-', 'Output ←'],
    ['power--', 'power—'],
    ['"', '“'],
    ['“ready"', '“ready”'],
    ["don't", "don't"],
    ["don'", 'don’'],
    ['5"', '5"'],
    ["12'", "12'"],
    ['`x--', '`x--'],
    ['```\nx--', '```\nx--'],
    ['```x```\nWait...', '```x```\nWait…'],
  ])
    assert.deepEqual(smartPunctuationEdit(input, input.length), {
      value: expected,
      caret: expected.length,
    });
  assert.deepEqual(smartPunctuationEdit('Wait... here', 7), { value: 'Wait… here', caret: 5 });
});

test('appearance restoration rejects malformed storage instead of applying arbitrary styles', () => {
  assert.deepEqual(parseAppearance(null), defaultAppearance);
  assert.throws(() =>
    parseAppearance(JSON.stringify({ theme: 'light', textSize: 'standard', motion: 'system' })),
  );
  for (const textSize of ['standard', 'large']) {
    const saved = { ...defaultAppearance, textSize };
    assert.deepEqual(
      parseAppearance(JSON.stringify(saved)),
      saved,
      'Existing text-size preferences keep their original meaning.',
    );
  }
  for (const raw of [
    '{',
    'null',
    '[]',
    '{"theme":"dark"}',
    JSON.stringify({ ...defaultAppearance, theme: ['dark'] }),
  ]) {
    assert.throws(() => parseAppearance(raw));
  }
});
