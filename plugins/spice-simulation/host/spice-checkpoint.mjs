import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readSpiceMeasurements } from './spice-measurement.mjs';
import { spiceCheckpointUnavailable } from './spice-format.mjs';

const checkpointLimit = 2 * 1024 * 1024;
const retainedProjects = 8;
const nativeCircuit = 'checkpoint-circuit.cir';
const nativeState = 'checkpoint.snap';
const nativeWaveforms = 'resumed.raw';
const unsupported =
  'Checkpoints are available for the built-in ideal switching model. Select that model to use native continuation.';

/** Snapshot serialization cannot restore XSPICE event state or arbitrary libraries. */
export function checkpointSupportError(deck) {
  if (
    !deck ||
    spiceCheckpointUnavailable(deck) ||
    /^[ \t]*(?:a\S|\.(?:include|inc|lib|subckt|pre_osdi|codemodel)\b)/im.test(deck.netlist) ||
    /\bpoly\b/i.test(deck.netlist)
  )
    return unsupported;
  return '';
}

function analysisTiming(deck) {
  const supportError = checkpointSupportError(deck);
  if (supportError) throw new Error(supportError);
  const match = /^tran (\S+) (\S+) 0 (\S+)( uic)?$/m.exec(deck.netlist);
  if (
    !match ||
    Number(match[2]) !== deck.stop ||
    ![match[1], match[2], match[3]].every(
      (value) => Number.isFinite(Number(value)) && Number(value) > 0,
    )
  )
    throw new Error('Unsupported checkpoint transient timing. Rebuild OpenPE and retry.');
  return { step: match[1], stop: match[2], maxStep: match[3], uic: match[4] ?? '' };
}

function controlScript(commands) {
  return `OpenPE checkpoint script\n.control\n${commands.join('\n')}\nquit\n.endc\n.end\n`;
}

async function withCheckpointDirectory(signal, run) {
  signal.throwIfAborted();
  try {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-spice-checkpoint-'));
    try {
      signal.throwIfAborted();
      return await run(directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } catch (error) {
    if (typeof error.path === 'string')
      throw new Error('Could not access the private ngspice checkpoint files.', { cause: error });
    throw error;
  }
}

function reportedTime(log, name) {
  const prefix = `${name} = `;
  const matches = log
    .split(/[\r\n]/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith(prefix));
  const value = matches[0]?.slice(prefix.length);
  const time = Number(value);
  if (matches.length !== 1 || !value || !Number.isFinite(time) || time < 0)
    throw new Error('ngspice did not report valid checkpoint coverage.');
  return time;
}

function verifyNativeOutput(log) {
  // Some ngspice control-command failures still exit 0. Failed snload can
  // leave a parsed circuit behind and resume then starts that circuit at zero.
  if (/\berror\b[^\r\n]*:|abort(?:ed|ing)|snsave not implemented/i.test(log))
    throw new Error('ngspice could not create or restore the native checkpoint.');
}

async function readCheckpointBytes(file, signal) {
  const initial = await lstat(file);
  if (!initial.isFile() || initial.size < 1 || initial.size > checkpointLimit)
    throw new Error('The native checkpoint failed its storage limit or file validation.');
  const fileHandle = await open(file, 'r');
  try {
    const info = await fileHandle.stat();
    if (
      !info.isFile() ||
      info.ino !== initial.ino ||
      info.dev !== initial.dev ||
      info.size !== initial.size
    )
      throw new Error('The native checkpoint changed while opening.');
    const bytes = Buffer.alloc(info.size);
    for (let offset = 0; offset < bytes.length;) {
      signal.throwIfAborted();
      const { bytesRead } = await fileHandle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('The native checkpoint is incomplete.');
      offset += bytesRead;
    }
    const final = await fileHandle.stat();
    if (['mtimeMs', 'ctimeMs', 'size'].some((key) => final[key] !== info[key]))
      throw new Error('The native checkpoint changed while reading.');
    signal.throwIfAborted();
    return bytes;
  } finally {
    await fileHandle.close();
  }
}

/** Capture one verified, service-private snapshot using the original TSTOP. */
export async function captureSpiceCheckpoint(prepared, { traces, time }, signal, launch) {
  const deck = prepared.deck;
  const timing = analysisTiming(deck);
  if (!Number.isFinite(time) || time <= 0 || time >= deck.stop)
    throw new Error('Choose a checkpoint time strictly within the configured Duration.');
  const vectors = [...new Set(traces.map(({ vector }) => vector))];
  if (
    !vectors.length ||
    vectors.some((vector) => !deck.traces.some((trace) => trace.vector === vector))
  )
    throw new Error('Choose supported checkpoint probes.');
  const selected = vectors.map((vector) => deck.traces.find((trace) => trace.vector === vector));
  const maxStep = Number(timing.maxStep);
  const start = Math.max(0, time - 4 * Math.min(time, maxStep));
  const netlist = deck.netlist
    .replace(/^\.save .+$/m, `.save ${vectors.join(' ')}`)
    .replace(
      /^\.control\n[\s\S]+?^\.endc$/m,
      `.tran ${timing.step} ${timing.stop} ${start} ${timing.maxStep}${timing.uic}`,
    );
  return withCheckpointDirectory(signal, async (directory) => {
    await writeFile(path.join(directory, nativeCircuit), netlist, 'utf8');
    const log = await launch(
      directory,
      controlScript([
        `source ${nativeCircuit}`,
        `stop when time > ${time}`,
        'run',
        'set numdgt=17',
        'print time[length(time)-1]',
        `snsave ${nativeState}`,
      ]),
    );
    signal.throwIfAborted();
    verifyNativeOutput(log);
    if (
      !/\bpause requested\b/i.test(log) ||
      !/^Snapshot saved to checkpoint\.snap\.[ \t]*\r?$/m.test(log)
    )
      throw new Error('ngspice did not pause and save a native checkpoint.');
    const pausedAt = reportedTime(log, 'time[length(time)-1]');
    if (pausedAt <= time || pausedAt >= deck.stop)
      throw new Error('The native checkpoint must precede the end of the transient.');
    return {
      bytes: await readCheckpointBytes(path.join(directory, nativeState), signal),
      netlist,
      traces: selected.map(({ vector, unit, label }) => ({ vector, unit, label })),
      time: pausedAt,
      stop: deck.stop,
      maxStep,
      version: prepared.solver.version,
    };
  });
}

/** Restore native state and sample a prefix of the remaining transient. */
export async function resumeSpiceCheckpoint(checkpoint, { points, end }, signal, launch) {
  if (
    !points.length ||
    !Number.isFinite(end) ||
    end > checkpoint.stop ||
    end !== Math.max(...points.map(({ time }) => time)) ||
    points.some(
      ({ trace, time }) =>
        !Number.isFinite(time) ||
        time <= checkpoint.time ||
        !checkpoint.traces.some(({ vector }) => vector === trace.vector),
    )
  )
    throw new Error('Choose saved checkpoint probes at times strictly after the checkpoint.');
  const margin = Math.max(4 * checkpoint.maxStep, 128 * Number.EPSILON * end);
  const through = Math.min(checkpoint.stop, end + margin);
  return withCheckpointDirectory(signal, async (directory) => {
    await writeFile(path.join(directory, nativeCircuit), checkpoint.netlist, 'utf8');
    await writeFile(path.join(directory, nativeState), checkpoint.bytes, { signal });
    const log = await launch(
      directory,
      controlScript([
        `snload ${nativeCircuit} ${nativeState}`,
        ...(through < checkpoint.stop ? [`stop when time > ${through}`] : []),
        'resume',
        'set numdgt=17',
        'print time[0]',
        'print time[length(time)-1]',
        'set filetype=binary',
        `write ${nativeWaveforms} all`,
      ]),
    );
    signal.throwIfAborted();
    verifyNativeOutput(log);
    const first = reportedTime(log, 'time[0]');
    const last = reportedTime(log, 'time[length(time)-1]');
    const endTolerance = Math.max(Number.MIN_VALUE, 128 * Number.EPSILON * checkpoint.stop);
    const finished = Math.abs(last - checkpoint.stop) <= endTolerance;
    if (
      first <= checkpoint.time ||
      last < end - endTolerance ||
      last > checkpoint.stop + endTolerance ||
      (!finished && (last <= through || !/\bpause requested\b/i.test(log)))
    )
      throw new Error('ngspice did not resume through the requested time range.');
    const measurements = await readSpiceMeasurements(
      path.join(directory, nativeWaveforms),
      {
        netlist: checkpoint.netlist,
        traces: checkpoint.traces,
        stop: finished ? checkpoint.stop : last,
        assumptions: [],
      },
      points,
      signal,
    );
    return {
      measurements: measurements.map((result) => ({ ...result, version: checkpoint.version })),
      resumedFrom: checkpoint.time,
      simulatedThrough: last,
    };
  });
}

/** One replaceable in-memory checkpoint per verified project grant, never a project file. */
export function createSpiceCheckpoints() {
  const entries = new Map();
  return {
    save(owner, key, checkpoint, probes = []) {
      if (
        !owner ||
        !key ||
        !Buffer.isBuffer(checkpoint.bytes) ||
        !checkpoint.bytes.length ||
        checkpoint.bytes.length > checkpointLimit
      )
        throw new Error('Invalid project checkpoint.');
      const id = randomUUID();
      const { time, stop, version, traces } = checkpoint;
      entries.delete(owner);
      if (entries.size >= retainedProjects) entries.delete(entries.keys().next().value);
      entries.set(owner, {
        ...checkpoint,
        bytes: Buffer.from(checkpoint.bytes),
        traces: structuredClone(traces),
        id,
        key,
      });
      return {
        id,
        time,
        stop,
        version,
        traces: structuredClone(traces),
        probes: structuredClone(probes),
      };
    },
    read(owner, id, key) {
      const entry = entries.get(owner);
      if (!entry || entry.id !== id || entry.key !== key)
        throw new Error('The checkpoint is unavailable or its circuit or settings have changed.');
      return { ...entry, bytes: Buffer.from(entry.bytes), traces: structuredClone(entry.traces) };
    },
    clear(owner) {
      if (owner === undefined) entries.clear();
      else entries.delete(owner);
    },
  };
}
