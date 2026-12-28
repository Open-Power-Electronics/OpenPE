import {
  MAX_NATIVE_PCB_SNAPSHOT_BYTES,
  parseProject,
  projectSchematicFingerprint,
} from '../../../server/generated/project-format.mjs';
import { POWER_SIMULATION_PLUGIN_ID } from '../../catalog.mjs';
import {
  compilePowerPlan,
  powerSummary,
  powerCircuit,
  validatePowerConfig,
  validatePowerResult,
} from './power-format.mjs';
import { detectPulsim, runPulsim } from './pulsim-runtime.mjs';
import { sha256 } from './pulsim-resources.mjs';

function model(project, config) {
  const circuit = powerCircuit(project);
  const plan = compilePowerPlan(circuit, config);
  const basis = sha256(JSON.stringify([projectSchematicFingerprint(project), config, circuit]));
  return { plan, basis };
}

export function registerPowerSimulation(
  app,
  { plugins, resourceRoot, resultFiles, detector = detectPulsim, runner = runPulsim },
) {
  const pending = new Set();
  let active = false;
  const abort = () => {
    for (const control of pending) control.abort();
  };
  const unsubscribe = plugins.subscribe((id, state) => {
    if (id === POWER_SIMULATION_PLUGIN_ID && (!state.installed || !state.enabled)) abort();
  });
  const requireEnabled = () => plugins.require(POWER_SIMULATION_PLUGIN_ID);
  const handler = (action) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const control = new AbortController();
    const { signal } = control;
    pending.add(control);
    res.once('close', () => control.abort());
    let ownsRun = false;
    let failure = 'Could not verify the bundled Pulsim solver.';
    try {
      try {
        await requireEnabled();
      } catch {
        return res.status(403).json({ error: 'Enable Pulsim before using it.' });
      }
      signal.throwIfAborted();
      if (
        Object.keys(req.query).length ||
        (action === 'status' &&
          req.body &&
          (Array.isArray(req.body) || Object.keys(req.body).length))
      )
        return res.status(400).json({ error: 'Unexpected Pulsim request parameters.' });
      if (action === 'status') {
        const status = await detector(signal, resourceRoot);
        signal.throwIfAborted();
        return res.json({
          available: status.available,
          version: status.version,
          diagnostic: status.diagnostic,
        });
      }
      const body = req.body;
      const restoring = action === 'result';
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some((key) => !['source', 'config', 'fileId'].includes(key)) ||
        typeof body.source !== 'string' ||
        Buffer.byteLength(body.source) > MAX_NATIVE_PCB_SNAPSHOT_BYTES ||
        (body.fileId !== undefined &&
          (typeof body.fileId !== 'string' ||
            !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.fileId))) ||
        (!resultFiles && body.fileId !== undefined)
      )
        return res.status(400).json({ error: 'Send a project snapshot and Pulsim settings only.' });
      let store;
      try {
        store = body.fileId && resultFiles?.forProject(body.fileId);
      } catch {
        return res.status(400).json({ error: 'Reopen the current project before using Pulsim.' });
      }
      if ((resultFiles || restoring) && !store)
        return res.status(400).json({ error: 'Save the project before running Pulsim.' });
      let project, config, prepared;
      try {
        project = parseProject(body.source);
        if (!restoring || body.config !== undefined) {
          config = validatePowerConfig(body.config);
          prepared = model(project, config);
        }
      } catch (error) {
        return res.status(400).json({ error: String(error.message).slice(0, 400) });
      }
      if (restoring) {
        failure =
          'Could not verify the saved Pulsim result. Preserve the power-simulation folder and check its contents.';
        const saved = await store.read(signal);
        signal.throwIfAborted();
        const miss = () => res.json({ result: null });
        if (!saved) return miss();
        const original = validatePowerConfig(saved.config);
        if (config && JSON.stringify(original) !== JSON.stringify(config)) return miss();
        if (!prepared) {
          try {
            prepared = model(project, original);
          } catch {
            return miss();
          }
        }
        if (prepared.basis !== saved.basis) return miss();
        const status = await detector(signal, resourceRoot);
        await requireEnabled();
        signal.throwIfAborted();
        if (!status.available || status.identity !== saved.solver) return miss();
        return res.json({ config: original, result: validatePowerResult(saved.result, original) });
      }
      if (active) return res.status(409).json({ error: 'Another Pulsim run is in progress.' });
      active = ownsRun = true;
      failure =
        'Pulsim could not complete the transient. Check solver availability, connections, circuit values, control signals and time step.';
      const completed = await runner(prepared.plan, config, signal, resourceRoot);
      await requireEnabled();
      signal.throwIfAborted();
      const result = validatePowerResult(completed.result, config);
      powerSummary(config, result);
      if (store) {
        failure =
          'Could not save Pulsim results. Check the project destination and preserve any damaged or unrelated files in power-simulation.';
        await store.write(
          { basis: prepared.basis, solver: completed.solver, config, result },
          signal,
        );
      }
      signal.throwIfAborted();
      if (!res.destroyed) res.json({ config, result });
    } catch {
      if (!res.destroyed && !res.headersSent)
        res
          .status(signal.aborted ? 409 : 422)
          .json({ error: signal.aborted ? 'Pulsim cancelled.' : failure });
    } finally {
      if (ownsRun) active = false;
      pending.delete(control);
    }
  };
  app.get('/api/power-simulation/status', handler('status'));
  app.post('/api/power-simulation/run', handler('run'));
  app.post('/api/power-simulation/result', handler('result'));
  return {
    close() {
      unsubscribe();
      abort();
    },
  };
}
