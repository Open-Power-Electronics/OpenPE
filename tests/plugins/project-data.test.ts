import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bundledPlugins } from '../../plugins/catalog.mjs';
import {
  pluginProjectDirectory,
  isPluginProjectData,
  isPluginProjectDirectory,
} from '../../plugins/runtime/project-data.mjs';
import { isAgentRestrictedFile } from '../../lib/agent/file-policy';

test('the desktop directory resolver and Agent worker exclude the same plugin results', () => {
  const load = createRequire(import.meta.url);
  const desktop = load('../../server/generated/plugin-project-format.cjs');
  const agent = load('../../server/generated/agent-file-policy-format.cjs');
  for (const id of [...bundledPlugins.map((plugin) => plugin.id), 'summary@alice']) {
    const directory = pluginProjectDirectory(id);
    assert.equal(desktop.pluginProjectDirectory(id), directory);
    const file = directory.toUpperCase() + '/report.txt';
    assert.equal(desktop.isPluginProjectData(file), true);
    assert.equal(agent.isAgentRestrictedFile(file), true);
  }
  for (const file of ['notes.txt', 'models/a.lib', 'spice-simulation/run.txt', 'plots/chart.csv']) {
    assert.equal(desktop.isPluginProjectData(file), isPluginProjectData(file));
    assert.equal(agent.isAgentRestrictedFile(file), isAgentRestrictedFile(file));
  }
});

test('project data uses the package directory and qualified local IDs without publisher collisions', () => {
  assert.equal(pluginProjectDirectory('spice-simulation@openpe'), 'schematic-spice');
  assert.equal(isPluginProjectDirectory('schematic-spice'), true);
  assert.equal(isPluginProjectDirectory('spice-simulation'), false);
  assert.equal(pluginProjectDirectory('pcb-thermal@openpe'), 'layout-thermal');
  assert.equal(pluginProjectDirectory('ai-pcb-layout@openpe'), 'pe-layout-skill');
  assert.equal(pluginProjectDirectory('layout-parasitics@openpe'), 'layout-parasitics');
  assert.equal(pluginProjectDirectory('summary@alice'), 'summary@alice');
  assert.equal(pluginProjectDirectory('summary@bob'), 'summary@bob');
  for (const id of ['../outside', 'folder/file@publisher', '', 'summary'])
    assert.throws(() => pluginProjectDirectory(id), /identity/);
});

test('portable models remain native while plugin results and metadata stay outside native data and Agent file access', () => {
  for (const file of ['models/vendor.lib', 'models/nested/vendor.cir']) {
    assert.equal(isPluginProjectData(file), false, file);
    assert.equal(isAgentRestrictedFile(file), true, file);
  }
  for (const file of [
    'schematic-spice/board.circuit.cir',
    'schematic-spice/models/obsolete.lib',
    'spice-simulation/board.result.json',
    'layout-thermal/board.input.json',
    'pe-layout-skill/state.json',
    'layout-parasitics/measurements.json',
    'summary@alice/state.json',
  ]) {
    assert.equal(isPluginProjectData(file), true, file);
    assert.equal(isAgentRestrictedFile(file), true, file);
  }
  assert.equal(isPluginProjectData('symbols/custom.kicad_sym'), false);
  assert.equal(isAgentRestrictedFile('notes.txt'), false);
});
