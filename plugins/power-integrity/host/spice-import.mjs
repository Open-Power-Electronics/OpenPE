import { POWER_INTEGRITY_PLUGIN_ID, SPICE_PLUGIN_ID } from '../../catalog.mjs';
import limits from '../resources/dc-limits.json' with { type: 'json' };
import { readSteadySpiceInputs, SpiceSteadyInputError } from './spice-steady.mjs';

export const powerIntegritySpiceInputsRoute = '/api/power-integrity/spice-inputs';

const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const exactFields = (value, names) =>
  object(value) &&
  Object.keys(value).length === names.length &&
  names.every((name) => Object.hasOwn(value, name));
const vector = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256;

/** @returns {import('../domain/spice-import').SpiceImportSelection} */
function validateSelection(value) {
  if (
    !exactFields(value, ['resultId', 'startS', 'endS', 'positive', 'negative', 'loads']) ||
    typeof value.resultId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.resultId) ||
    !Number.isFinite(value.startS) ||
    !Number.isFinite(value.endS) ||
    value.startS < 0 ||
    value.endS <= value.startS ||
    !vector(value.positive) ||
    (value.negative !== null && !vector(value.negative)) ||
    !Array.isArray(value.loads) ||
    value.loads.length < 1 ||
    value.loads.length > limits.loads
  )
    throw new SpiceSteadyInputError('Select a steady time interval and SPICE traces.');
  if (value.positive === value.negative)
    throw new SpiceSteadyInputError('Select different positive and negative voltage probes.');
  const rows = new Set();
  const currents = new Set();
  for (const load of value.loads) {
    if (
      !exactFields(load, ['index', 'vector', 'reverse']) ||
      !Number.isInteger(load.index) ||
      load.index < 0 ||
      load.index >= limits.loads ||
      !vector(load.vector) ||
      typeof load.reverse !== 'boolean'
    )
      throw new SpiceSteadyInputError(
        'Select a valid SPICE current trace and direction for each load.',
      );
    if (rows.has(load.index) || currents.has(load.vector))
      throw new SpiceSteadyInputError('Select each load and current trace once.');
    rows.add(load.index);
    currents.add(load.vector);
  }
  return value;
}

class StaleSpiceResultError extends Error {
  constructor() {
    super('The completed SPICE result changed. Reopen Import from SPICE and select traces again.');
  }
}

export function registerPowerIntegritySpice(app, { plugins, prepareWaveform }) {
  const pluginIds = [POWER_INTEGRITY_PLUGIN_ID, SPICE_PLUGIN_ID];
  const active = new Set();
  let closed = false;
  const unsubscribe = plugins.subscribe((id, state) => {
    if (pluginIds.includes(id) && (!state.installed || !state.enabled))
      for (const control of active) control.abort();
  });
  app.post(powerIntegritySpiceInputsRoute, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body;
    if (
      !object(body) ||
      !exactFields(
        body,
        Object.hasOwn(body, 'selection') ? ['source', 'fileId', 'selection'] : ['source', 'fileId'],
      ) ||
      typeof body.source !== 'string' ||
      typeof body.fileId !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.fileId)
    )
      return res
        .status(400)
        .json({ error: 'Send current project source and a saved project file ID.' });

    const control = new AbortController();
    const cancel = () => control.abort();
    active.add(control);
    res.on('close', cancel);
    try {
      if (closed) cancel();
      control.signal.throwIfAborted();
      try {
        await Promise.all(pluginIds.map((id) => plugins.require(id)));
      } catch {
        return res.status(403).json({
          error: 'Install and enable Power Integrity and SPICE to import SPICE inputs.',
        });
      }
      control.signal.throwIfAborted();

      let prepared, selection;
      try {
        selection = Object.hasOwn(body, 'selection')
          ? validateSelection(body.selection)
          : undefined;
        prepared = prepareWaveform({ source: body.source, fileId: body.fileId });
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const inputs = await prepared.read(control.signal, (deck, raw, signal) => {
        if (selection) {
          if (selection.resultId !== raw.resultId) throw new StaleSpiceResultError();
          return readSteadySpiceInputs(raw.file, deck, selection, signal, raw.expectedRaw);
        }
        const traces = (unit) =>
          deck.traces
            .filter((trace) => trace.unit === unit)
            .map(({ vector, label }) => ({ vector, label }));
        return {
          resultId: raw.resultId,
          startS: deck.stop * 0.8,
          endS: deck.stop,
          voltages: traces('V'),
          currents: traces('A'),
        };
      });
      await Promise.all(pluginIds.map((id) => plugins.require(id)));
      control.signal.throwIfAborted();
      prepared.assertDestination();
      if (!res.destroyed) {
        if (inputs) res.json(inputs);
        else
          res
            .status(422)
            .json({ error: 'Run and save a completed SPICE transient for the current schematic.' });
      }
    } catch (error) {
      if (!res.destroyed) {
        if (control.signal.aborted)
          res.status(409).json({ error: 'SPICE input lookup cancelled.' });
        else if (error instanceof StaleSpiceResultError)
          res.status(409).json({ error: error.message });
        else if (error.code === 'OPENPE_SPICE_FULL_WAVEFORMS_REQUIRED')
          res.status(422).json({
            error: 'In SPICE, enable Keep full waveforms and click Run before importing inputs.',
          });
        else if (error instanceof SpiceSteadyInputError)
          res.status(422).json({ error: error.message });
        else
          res.status(422).json({
            error:
              'Could not read the completed SPICE waveforms. Check the saved result and retry.',
          });
      }
    } finally {
      res.off('close', cancel);
      active.delete(control);
    }
  });
  return () => {
    closed = true;
    unsubscribe();
    for (const control of active) control.abort();
  };
}
