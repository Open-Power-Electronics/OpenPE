import assert from 'node:assert/strict';
import test from 'node:test';
import { installOpenPEKernel } from '../../lib/kernel/runtime';
import { projectFromNativeFiles, projectNativeFiles } from '../../lib/project/model';
import {
  compilePowerPlan,
  powerCircuit,
  validatePowerConfig,
} from '../../plugins/power-simulation/domain/power';
import { kernel } from '../fixtures/kernel';
import {
  boostExample,
  bridgeExample,
  buckExample,
  cascadedExample,
  filterExample,
  nativeFixture,
} from '../fixtures/pulsim';

test('Pulsim native circuits produce the same networks and controller inputs with the kernel', () => {
  const cases = [
    [filterExample, 4, 0],
    [boostExample, 5, 1],
    [buckExample, 6, 1],
    [bridgeExample, 10, 4],
    [cascadedExample, 5, 1],
  ] as const;
  const expected = cases.map(([make, branches, gates]) => {
    const { circuit, config } = make();
    const project = nativeFixture(circuit);
    const network = powerCircuit(project);
    const plan = compilePowerPlan(network, validatePowerConfig(config));
    assert.deepEqual(
      plan.input.slice(6, 9),
      [network.nodes.length, branches, gates],
      circuit.title,
    );
    assert.deepEqual(
      plan.traces.map(({ vector }) => vector),
      [...config.probes, ...config.blocks.map(({ id }) => id)],
      circuit.title,
    );
    return { files: projectNativeFiles(project), config, network, plan };
  });
  installOpenPEKernel(kernel);
  for (const { files, config, network, plan } of expected) {
    const project = projectFromNativeFiles(files);
    const actual = powerCircuit(project);
    assert.deepEqual(actual, network);
    assert.deepEqual(compilePowerPlan(actual, validatePowerConfig(config)), plan);
    assert.deepEqual(projectNativeFiles(project), files);
  }
});

test('Pulsim rejects forward control references and incomplete complementary gate assignments', () => {
  const loop = cascadedExample();
  const { blocks } = loop.config;
  const reordered = [blocks[1], blocks[0], ...blocks.slice(2)];
  const boost = powerCircuit(nativeFixture(loop.circuit));
  assert.throws(
    () => compilePowerPlan(boost, { ...loop.config, blocks: reordered }),
    /available signal.*B1/,
  );
  const { circuit, config } = bridgeExample();
  const bridge = powerCircuit(nativeFixture(circuit));
  assert.throws(
    () => compilePowerPlan(bridge, { ...config, pwm: config.pwm.slice(0, 1) }),
    /Assign a PWM channel to Q3/,
  );
});
