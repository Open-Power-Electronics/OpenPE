import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkPackagedExamples,
  collectRuntimeSpecifiers,
  optionalDependencyApplies,
  packagedHost,
} from '../scripts/check-packaged-modules.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('packaged module hosts are explicit for macOS arm64, Windows x64 and Linux x64', () => {
  assert.equal(
    packagedHost('darwin', 'arm64').executable,
    path.join(root, 'release', 'mac-arm64', 'OpenPE.app', 'Contents', 'MacOS', 'OpenPE'),
  );
  assert.equal(
    packagedHost('darwin', 'arm64').resources,
    path.join(root, 'release', 'mac-arm64', 'OpenPE.app', 'Contents', 'Resources'),
  );
  assert.equal(
    packagedHost('win32', 'x64').executable,
    path.join(root, 'release', 'win-unpacked', 'OpenPE.exe'),
  );
  assert.equal(
    packagedHost('win32', 'x64').resources,
    path.join(root, 'release', 'win-unpacked', 'resources'),
  );
  assert.equal(packagedHost('darwin', 'arm64').canvas, '@napi-rs/canvas-darwin-arm64');
  assert.equal(packagedHost('win32', 'x64').canvas, '@napi-rs/canvas-win32-x64-msvc');
  assert.equal(
    packagedHost('linux', 'x64').executable,
    path.join(root, 'release/linux-unpacked/openpe'),
  );
  assert.equal(
    packagedHost('linux', 'x64').resources,
    path.join(root, 'release/linux-unpacked/resources'),
  );
  assert.equal(packagedHost('linux', 'x64').canvas, '@napi-rs/canvas-linux-x64-gnu');
  assert.throws(() => packagedHost('linux', 'arm64'), /Unsupported package host/);
});

test('Linux package checks require the GNU native canvas binding', () => {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.equal(
    optionalDependencyApplies('@napi-rs/canvas-linux-x64-gnu', lock, 'linux', 'x64'),
    true,
  );
  assert.equal(
    optionalDependencyApplies('@napi-rs/canvas-linux-x64-musl', lock, 'linux', 'x64'),
    false,
  );
});

test('service specifier scan detects literal dependencies and ignores bundled ajv source strings', () => {
  const sample = `
    import express from 'express';
    const sdk = await import('occt-import-js');
    require.resolve('occt-import-js');
    const code = 'require("ajv/dist/runtime/equal").default';
    await import('./agent-acp.mjs');
  `;
  const specifiers = collectRuntimeSpecifiers(sample, 'agent.mjs', { dynamicImports: true });
  assert.deepEqual(specifiers.imported, ['express', 'occt-import-js', './agent-acp.mjs']);
  assert.deepEqual(specifiers.resolved, ['occt-import-js']);
  assert.deepEqual(specifiers.required, []);
  const generated = readFileSync(path.join(root, 'server', 'project-format.mjs'), 'utf8');
  const format = collectRuntimeSpecifiers(generated, 'project-format.mjs', {
    dynamicImports: true,
  });
  assert.equal(
    [...format.imported, ...format.required, ...format.resolved].some((specifier) =>
      specifier.startsWith('ajv'),
    ),
    false,
  );
});

test('packaged examples carry every listed simulation model and no vendor or editor files', (t) => {
  const { extraResources } = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  ).build;
  const resources = mkdtempSync(path.join(tmpdir(), 'openpe-packaged-examples-'));
  t.after(() => rmSync(resources, { recursive: true, force: true }));
  const write = (file: string) => {
    mkdirSync(path.dirname(path.join(resources, file)), { recursive: true });
    writeFileSync(path.join(resources, file), '');
  };
  const models = [
    'emc-flyback/models/EMC_ES2D.lib',
    'emc-flyback/models/EMC_flyback_control.lib',
    'emc-flyback/models/EMC_IRF520N.lib',
    'emc-flyback/models/EMC_SS510C.lib',
    'emc-flyback/models/EMC_board.lib',
    'pfc-boost-stm32/models/OpenPE_PFC.lib',
    'usb-c-buck-boost/models/OpenPE_USB.lib',
    'bldc-inverter/models/OpenPE_BLDC.lib',
    'battery-balancer/models/OpenPE_BMS.lib',
    'llc-converter/models/OpenPE_LLC.lib',
  ].map((file) => `examples-native/${file}`);
  for (const file of [...models, 'examples-native/emc-flyback/emc-flyback.kicad_pro']) write(file);
  checkPackagedExamples(resources, extraResources);
  for (const [file, error] of [
    ['lm2596-to220-5-buck/models/LM2596-5.lib', /vendor reference asset: .*LM2596-5\.lib/],
    ['battery-balancer/OpenPE_BMS.lib', /vendor reference asset: .*OpenPE_BMS\.lib/],
    ['emc-flyback/datasheets/controller.pdf', /vendor reference asset: .*controller\.pdf/],
    ['emc-flyback/~emc-flyback.kicad_pro.lck', /local editor file: ~emc-flyback\.kicad_pro\.lck/],
  ] as const) {
    write(`examples-native/${file}`);
    assert.throws(() => checkPackagedExamples(resources, extraResources), error);
    rmSync(path.join(resources, 'examples-native', file));
  }
  rmSync(path.join(resources, models.at(-1)!));
  assert.throws(
    () => checkPackagedExamples(resources, extraResources),
    /Missing packaged example models: .*OpenPE_LLC\.lib$/,
  );
});
