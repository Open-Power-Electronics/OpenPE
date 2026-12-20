import { createHash } from 'node:crypto';

/** Ordered numerical plan for every compiled circuit; never selected by identity. */
export const convergencePolicy = 'convergence-v2-100000-native-points-within-one-requested-step';

// Opt-in measurement protocol. Desktop simulations keep their own independent plan.
export const referenceTransient = Object.freeze({
  id: 'ngspice-gear200-gear1000-trap1000-optional-noshunt-window1024-v2',
  maxNativePoints: 4_000_000,
  maxPointsPerStep: 50_000,
  windowPoints: 1_000_000,
  windowSteps: 1024,
  cpuSecondsPerAttempt: 480,
});

function referenceDeck(deck, method, iterations) {
  const options = /^\.options\b[^\r\n]*/gim;
  const lines = deck.netlist.match(options) ?? [];
  let netlist = deck.netlist;
  for (const [name, value] of [
    ['method', method],
    ['itl4', iterations],
  ]) {
    const token = new RegExp('\\b' + name + '\\s*=\\s*[^\\s]+', 'gi');
    const count = lines.reduce((n, line) => n + Array.from(line.matchAll(token)).length, 0);
    if (count > 1) throw new Error('Ambiguous transient option ' + name);
    if (count)
      netlist = netlist.replace(options, (line) => line.replace(token, name + '=' + value));
    else {
      if (!/^\.control$/m.test(netlist)) throw new Error('Missing trusted analysis block');
      netlist = netlist.replace(/^\.control$/m, '.options ' + name + '=' + value + '\n.control');
    }
  }
  return { ...deck, netlist };
}

export function referenceDecks(deck, policy) {
  if (policy !== referenceTransient.id) throw new Error('Unknown transient solver policy');
  const plan = [
    referenceDeck(deck, 'gear', 200),
    referenceDeck(deck, 'gear', 1000),
    referenceDeck(deck, 'trap', 1000),
  ];
  // Only the compiler's 2 fF convergence aid is eligible. Preserve all
  // three original attempts in order. Do not run a duplicate fourth
  // attempt on circuits without the aid or change any physical capacitor.
  const normal = plan[1];
  const netlist = normal.netlist.replace(/^\.options\b[^\r\n]*/gim, (line) =>
    line.replace(/\bcshunt=2f(?=\s|$)/gi, 'cshunt=0'),
  );
  if (netlist !== normal.netlist) plan.push({ ...normal, netlist });
  return plan;
}

/** Detect collapsed numerical steps by accepted solver work, never wall time. */
export function convergenceProgress(deck, bounded = false) {
  const step = Number(/^tran\s+(\S+)/m.exec(deck.netlist)?.[1]);
  let start = -1,
    count = 0,
    total = 0,
    windowStart = -1,
    windowCount = 0;
  return (time) => {
    if (bounded && ++total > referenceTransient.maxNativePoints)
      throw Object.assign(new Error('Transient native-point budget exhausted.'), {
        code: 'OPENPE_SPICE_WORK_LIMIT',
      });
    if (!(step > 0)) return;
    // Bound sustained chatter as well as a collapse at one instant. Use
    // accepted points and simulated time, independent of CPU speed or I/O.
    if (bounded) {
      if (windowStart < 0 || time - windowStart >= step * referenceTransient.windowSteps) {
        windowStart = time;
        windowCount = 0;
      }
      if (++windowCount >= referenceTransient.windowPoints)
        throw Object.assign(new Error('Insufficient progress over the transient work window.'), {
          code: 'OPENPE_SPICE_CONVERGENCE',
        });
    }
    if (start < 0 || time - start >= step) {
      start = time;
      count = 0;
    }
    if (++count >= (bounded ? referenceTransient.maxPointsPerStep : 100_000))
      throw Object.assign(new Error('The solver time step collapsed. Retrying convergence.'), {
        code: 'OPENPE_SPICE_CONVERGENCE',
      });
  };
}

export function spiceConvergenceDecks(deck) {
  const options = [...deck.netlist.matchAll(/^\.options\b[^\r\n]*/gim)];
  const limits = options.flatMap(([line]) => [...line.matchAll(/\bitl4\s*=\s*(\d+)\b/gi)]);
  if (limits.length > 1 || (limits.length === 1 && Number(limits[0][1]) >= 1000)) return [deck];
  const netlist = limits.length
    ? deck.netlist.replace(/^\.options\b[^\r\n]*/gim, (line) =>
        line.replace(/\bitl4\s*=\s*\d+\b/i, 'itl4=1000'),
      )
    : deck.netlist.replace(/^\.control$/m, '.options itl4=1000\n.control');
  return netlist === deck.netlist ? [deck] : [deck, { ...deck, netlist }];
}

/** Retry only an explicit convergence failure, after discarding its preview. */
export async function runSpiceAttempts(decks, signal, run, reset, profile) {
  const attempts = [];
  const checkCancellation = () => {
    if (signal.aborted) throw new Error('Simulation cancelled.');
  };
  for (let index = 0; index < decks.length; index++) {
    checkCancellation();
    const deck = decks[index];
    const receipt = profile && {
      method: index === 2 ? 'trap' : 'gear',
      planLength: decks.length,
      ...(index === 3 && { numericalShuntRemoved: true }),
      itl4: index === 0 ? 200 : 1000,
      netlistSha256: createHash('sha256').update(deck.netlist).digest('hex'),
    };
    try {
      const log = await run(deck, index);
      checkCancellation();
      if (profile)
        return { deck, log, attempts: [...attempts, { ...receipt, outcome: 'completed' }] };
      return {
        deck,
        log: index ? `${log}\nConvergence retry: transient iteration limit raised to 1000.\n` : log,
      };
    } catch (error) {
      checkCancellation();
      if (profile) {
        if (!['OPENPE_SPICE_CONVERGENCE', 'OPENPE_SPICE_WORK_LIMIT'].includes(error.code))
          throw error;
        // Host CPU limits are infrastructure evidence. Never advance to
        // a different numerical method in response to a slower machine.
        if (
          error.code === 'OPENPE_SPICE_WORK_LIMIT' &&
          error.message !== 'Transient native-point budget exhausted.'
        ) {
          error.attempts = [
            ...attempts,
            { ...receipt, outcome: error.code, reason: error.message.split('\n')[0] },
          ];
          throw error;
        }
        const diagnostic = error.message.match(/timestep too small[^\r\n]*/i)?.[0];
        attempts.push({
          ...receipt,
          outcome: error.code,
          reason: diagnostic ?? error.message.split('\n')[0],
        });
        if (index + 1 === decks.length)
          throw Object.assign(
            new Error('All ' + decks.length + ' published transient attempts failed to complete.'),
            {
              code: 'OPENPE_SPICE_POLICY_EXHAUSTED',
              attempts,
            },
          );
      } else if (error.code !== 'OPENPE_SPICE_CONVERGENCE' || index + 1 === decks.length)
        throw error;
    }
    await reset?.();
  }
  throw new Error('Invalid SPICE execution plan.');
}
