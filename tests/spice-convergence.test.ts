import test from 'node:test';
import assert from 'node:assert/strict';
import {
  spiceConvergenceDecks,
  runSpiceAttempts,
  convergenceProgress,
  referenceDecks,
  referenceTransient,
} from '../plugins/spice-simulation/host/spice-convergence.mjs';
import { spiceFailure } from '../plugins/spice-simulation/host/spice-errors.mjs';

const deck = {
  netlist:
    '* ordinary circuit\n.options itl4=50 reltol=0.005 method=gear\n.control\ntran 2e-7 .002 uic\n.endc\n.end\n',
  stop: 0.002,
  traces: [],
};
const convergence = () => spiceFailure('Timestep too small; time = 0.001');

test('opt-in reference plan preserves non-numerical deck bytes and stops on the first complete attempt', async () => {
  const plan = referenceDecks(deck, referenceTransient.id);
  const options = plan.map((p: typeof deck) =>
    /itl4=(\d+).*method=(\w+)/.exec(p.netlist)?.slice(1),
  );
  assert.deepEqual(options, [
    ['200', 'gear'],
    ['1000', 'gear'],
    ['1000', 'trap'],
  ]);
  assert.equal(plan[2].netlist.replace('method=trap', 'method=gear'), plan[1].netlist);
  const signal = new AbortController().signal;
  const result = await runSpiceAttempts(
    plan,
    signal,
    async (_p: typeof deck, i: number) => {
      if (i < 2) throw convergence();
      return 'completed';
    },
    undefined,
    referenceTransient.id,
  );
  assert.equal(result.attempts?.length, 3);
  assert.equal(result.attempts?.at(-1)?.method, 'trap');
  await assert.rejects(
    runSpiceAttempts(
      plan,
      signal,
      async () => {
        throw convergence();
      },
      undefined,
      referenceTransient.id,
    ),
    { code: 'OPENPE_SPICE_POLICY_EXHAUSTED' },
  );
  let count = 0;
  await assert.rejects(
    runSpiceAttempts(
      plan,
      signal,
      async () => {
        count++;
        throw new Error('missing executable');
      },
      undefined,
      referenceTransient.id,
    ),
    /missing executable/,
  );
  assert.equal(count, 1);
});

test('accepted solver work detects collapsed steps without a runtime deadline or rejecting normal progress', () => {
  const normal = convergenceProgress(deck);
  for (let i = 0; i < 200000; i++) normal(i * 1e-9);
  const stalled = convergenceProgress(deck);
  for (let i = 0; i < 99999; i++) stalled(0.001 + i * 1e-15);
  assert.throws(() => stalled(0.001 + 99999 * 1e-15), { code: 'OPENPE_SPICE_CONVERGENCE' });
});

test('convergence retry changes only the iteration ceiling, independent of circuit identity', () => {
  const [first, second] = spiceConvergenceDecks(deck);
  assert.equal(first, deck);
  assert.deepEqual(second, { ...deck, netlist: deck.netlist.replace('itl4=50', 'itl4=1000') });
  assert.equal(spiceConvergenceDecks(second).length, 1);
  assert.equal(
    spiceConvergenceDecks({ ...deck, netlist: deck.netlist.replace('itl4=50', 'itl4=2000') })
      .length,
    1,
  );
  const implicit = { ...deck, netlist: deck.netlist.replace('itl4=50 ', '') };
  assert.match(spiceConvergenceDecks(implicit)[1].netlist, /\.options itl4=1000\n\.control/);
});

test('successful initial attempt is not retried; convergence clears previews before exactly one retry', async () => {
  const plan = spiceConvergenceDecks(deck);
  const signal = new AbortController().signal;
  const calls: string[] = [];
  assert.deepEqual(
    await runSpiceAttempts(
      plan,
      signal,
      async () => 'completed',
      () => assert.fail('no retry'),
    ),
    { deck, log: 'completed' },
  );
  const result = await runSpiceAttempts(
    plan,
    signal,
    async (candidate: typeof deck, index: number) => {
      calls.push(`attempt ${index}`);
      if (!index) throw convergence();
      assert.match(candidate.netlist, /itl4=1000/);
      return 'completed';
    },
    async () => {
      calls.push('reset');
    },
  );
  assert.deepEqual(calls, ['attempt 0', 'reset', 'attempt 1']);
  assert.equal(result.deck, plan[1]);
  assert.match(result.log, /Convergence retry/);
  let count = 0;
  await assert.rejects(
    runSpiceAttempts(plan, signal, async () => {
      count++;
      throw convergence();
    }),
    /could not converge/,
  );
  assert.equal(count, 2);
});

test('cancellation, invalid samples, syntax failures and reset failures cannot launch another attempt', async () => {
  for (const reason of [
    'Simulation cancelled.',
    'Invalid native waveform samples.',
    'Error on line 4',
  ]) {
    let calls = 0;
    await assert.rejects(
      runSpiceAttempts(
        spiceConvergenceDecks(deck),
        new AbortController().signal,
        async () => {
          calls++;
          throw spiceFailure('Timestep too small', reason);
        },
        () => assert.fail('no reset'),
      ),
    );
    assert.equal(calls, 1);
  }
  for (const at of ['failure', 'reset']) {
    const control = new AbortController();
    let calls = 0;
    await assert.rejects(
      runSpiceAttempts(
        spiceConvergenceDecks(deck),
        control.signal,
        async () => {
          calls++;
          if (at === 'failure') control.abort();
          throw convergence();
        },
        () => {
          control.abort();
        },
      ),
      /Simulation cancelled\./,
    );
    assert.equal(calls, 1);
  }
  let calls = 0;
  await assert.rejects(
    runSpiceAttempts(
      spiceConvergenceDecks(deck),
      new AbortController().signal,
      async () => {
        calls++;
        throw convergence();
      },
      () => {
        throw new Error('stream disconnected');
      },
    ),
    /stream disconnected/,
  );
  assert.equal(calls, 1);
});

test('reference retry only disables the numerical shunt and never retries CPU failures', async () => {
  const input = {
    ...deck,
    netlist: deck.netlist
      .replace('itl4=50', 'itl4=200 cshunt=2f')
      .replace('.control', 'C1 1 0 2f\n.control'),
  };
  const plan = referenceDecks(input, referenceTransient.id);
  assert.equal(plan[0].netlist, input.netlist);
  assert.equal(plan.length, 4);
  assert.equal(plan[1].netlist, input.netlist.replace('200', '1000'));
  assert.equal(plan[3].netlist, input.netlist.replace('2f', '0').replace('200', '1000'));
  const complete = await runSpiceAttempts(
    plan,
    new AbortController().signal,
    async (_p: typeof deck, index: number) => {
      if (index < 3) throw convergence();
      return 'completed';
    },
    undefined,
    referenceTransient.id,
  );
  assert.equal(complete.attempts?.length, 4);
  assert.equal(complete.attempts?.at(-1)?.method, 'gear');
  assert.equal(complete.attempts?.at(-1)?.numericalShuntRemoved, true);
  for (const row of complete.attempts ?? []) assert.equal(row.planLength, 4);
  assert.match(plan[2].netlist, /cshunt=2f/);
  let tries = 0;
  await assert.rejects(
    runSpiceAttempts(
      plan,
      new AbortController().signal,
      async () => {
        tries++;
        throw Object.assign(new Error('Transient solver exhausted its per-attempt CPU budget.'), {
          code: 'OPENPE_SPICE_WORK_LIMIT',
        });
      },
      undefined,
      referenceTransient.id,
    ),
    { code: 'OPENPE_SPICE_WORK_LIMIT' },
  );
  assert.equal(tries, 1);
});

test('reference work limits distinguish local stalls, dense windows and total work', () => {
  for (const [n, dt] of [
    [referenceTransient.maxPointsPerStep, 1e-14],
    [referenceTransient.windowPoints, 1e-10],
  ]) {
    const check = convergenceProgress(deck, true);
    for (let i = 0; i < n - 1; i++) check(i * dt);
    assert.throws(() => check((n - 1) * dt), { code: 'OPENPE_SPICE_CONVERGENCE' });
  }
  // 400 native points per output step is dense but advancing switching.
  // A 4096-step window incorrectly flagged this as a solver failure.
  const advancing = convergenceProgress(deck, true);
  const { maxNativePoints } = referenceTransient;
  for (let i = 0; i < maxNativePoints; i++) advancing(i * 5e-10);
  assert.throws(() => advancing(maxNativePoints * 5e-10), { code: 'OPENPE_SPICE_WORK_LIMIT' });
});

// Dense switching events can settle after tens of thousands of native
// samples. A progress monitor must not force a method change at 10k.
test('reference accepts two dense but finite events separated in simulated time', () => {
  const check = convergenceProgress(deck, true);
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 35000; i++) check(j * 1e-6 + i * 1e-14);
  }
  check(1e-4);
});
