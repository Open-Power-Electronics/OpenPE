import { homeExampleNativePath, homeExamples, homeReferences } from '../../lib/home-examples';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { pcbPadGroups } from '../../lib/pcb/connectivity';
import { findSchematic, projectFromNativeFiles } from '../../lib/project/model';
import {
  extractLayoutParasiticsNetwork,
  type LayoutParasiticsNetwork,
} from '../../plugins/layout-parasitics/domain/network';
import { reduceCopperNetwork } from '../../plugins/layout-parasitics/domain/connection-simplification';
import { prepareParasiticsSchematicImport } from '../../plugins/layout-parasitics/domain/schematic-import';
import { measureLayoutParasitics } from '../../plugins/layout-parasitics/domain/measurement';

const { readNativeProject } = createRequire(import.meta.url)(
  '../../electron/native-project.cjs',
) as {
  readNativeProject: (path: string) => Promise<Parameters<typeof projectFromNativeFiles>[0]>;
};
const pair = (a: string, b: string) => [a, b].sort().join(' / ');

// Independent traversal: an equivalent edge exists exactly when some path
// joins the two retained terminals without crossing a third one.
function checkEdges(network: LayoutParasiticsNetwork) {
  const reduced = reduceCopperNetwork(network);
  const boundary = new Set([...reduced.ports, ...reduced.junctions.keys()]);
  const raw = new Map(network.nodes.map((n) => [n.id, new Set<string>()]));
  for (const { from, to, kind } of network.branches) {
    assert.notEqual(kind, 'track');
    raw.get(from)!.add(to);
    raw.get(to)!.add(from);
  }
  const expected = new Set<string>();
  for (const start of boundary) {
    const reached = new Set([start]);
    for (const node of reached)
      for (const other of raw.get(node)!) {
        if (other === start) continue;
        if (boundary.has(other)) expected.add(pair(start, other));
        else reached.add(other);
      }
  }
  const actual = new Set<string>();
  for (const { from, to, resistanceOhm, inductanceNh } of reduced.branches) {
    assert.ok(resistanceOhm > 0 && Number.isFinite(resistanceOhm));
    assert.ok(inductanceNh > 0 && Number.isFinite(inductanceNh));
    actual.add(pair(from, to));
  }
  assert.equal(actual.size, reduced.branches.length);
  assert.deepEqual(actual, expected);
  return { actual, reduced };
}

const flybackExample = homeExamples.find(({ id }) => id === 'emc-flyback-demo')!;
for (const { id, file: key } of [...homeReferences, flybackExample]) {
  test(`native ${key}: every copper island and R/L connection follows physical connectivity`, async (t) => {
    const flyback = key === 'emc-flyback';
    const entry = homeExampleNativePath(id);
    const native = await readNativeProject(entry);
    const project = projectFromNativeFiles(native);
    const pcb = project.pcb!;
    const { groups, warnings } = pcbPadGroups(pcb);
    assert.deepEqual(
      warnings,
      key === 'tps61046-bga6-boost'
        ? [
            'Unfilled zones are excluded from airwire connectivity. Fill copper zones to update connections.',
          ]
        : [],
    );
    const allPads = pcb.footprints.flatMap((f) => f.pads);
    let comparisons = 0,
      edges = 0,
      imports = 0,
      splits = 0;
    for (const net of pcb.nets) {
      const ids = allPads.filter((p) => p.netId === net.id).map((p) => p.id);
      const input = { boardId: pcb.id, netId: net.id, frequencyHz: 100000 };
      const g = extractLayoutParasiticsNetwork(pcb, project.schematic, input);
      const byId = new Map(
        g.nodes.flatMap((n) => (n.pad ? [[n.pad.id, n.island ?? n.id] as const] : [])),
      );
      assert.deepEqual(new Set(byId.keys()), new Set(ids), net.name);
      for (const [i, a] of ids.entries())
        for (const b of ids.slice(i + 1)) {
          assert.ok(groups.has(a) && groups.has(b), net.name);
          assert.equal(byId.get(a) === byId.get(b), groups.get(a) === groups.get(b), net.name);
          comparisons++;
        }
      const { actual, reduced } = checkEdges(g);
      edges += actual.size;
      const dc = extractLayoutParasiticsNetwork(pcb, project.schematic, { netId: net.id });
      assert.deepEqual(checkEdges(dc).actual, actual, net.name);
      // Re-segment the longest trace without changing its copper. Reverse
      // the new records and include a tiny intermediate piece on the line.
      const length = (t: (typeof pcb.tracks)[number]) =>
        Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y);
      const longest = pcb.tracks
        .filter((t) => t.netId === net.id)
        .sort((a, b) => length(b) - length(a))[0];
      if (longest && length(longest) > 0.06) {
        const { start, end } = longest;
        const at = (d: number) => ({
          x: start.x + ((end.x - start.x) * d) / length(longest),
          y: start.y + ((end.y - start.y) * d) / length(longest),
        });
        const mid = length(longest) / 2;
        const points = [start, at(mid), at(mid + 0.025), end];
        const tracks = pcb.tracks.flatMap((t) =>
          t !== longest
            ? [t]
            : points
                .slice(1)
                .map((a, i) => ({ ...t, id: t.id + '-cut-' + i, start: a, end: points[i] })),
        );
        const after = extractLayoutParasiticsNetwork({ ...pcb, tracks }, project.schematic, input);
        const pairs = (net: LayoutParasiticsNetwork) => {
          const graph = reduceCopperNetwork(net);
          const endpoint = (id: string) =>
            net.nodes.find((n) => n.id === id)!.pad?.id ?? graph.junctions.get(id)!.name;
          return graph.branches.map((b) => pair(endpoint(b.from), endpoint(b.to))).sort();
        };
        assert.deepEqual(pairs(after), pairs(g), net.name);
        splits++;
      }
      if (!actual.size || flyback) continue; // Native Flyback imports and undo have a dedicated suite.
      const result = prepareParasiticsSchematicImport(project, input);
      assert.equal(result.branchCount, actual.size);
      assert.equal(result.portCount, reduced.ports.length);
      const sheet = findSchematic(result.project, result.schematicId)!;
      const map = new Map<string, string>();
      for (const [i, b] of reduced.branches.entries()) {
        for (const [offset, id] of [b.from, b.to].entries()) {
          const label = sheet.labels[2 * i + offset].text;
          if (map.has(id)) assert.equal(label, map.get(id));
          else map.set(id, label);
        }
      }
      assert.equal(new Set(map.values()).size, reduced.ports.length + reduced.junctions.size);
      assert.equal(sheet.parts.length, actual.size * 2);
      imports++;
    }
    t.diagnostic(
      `${pcb.nets.length} nets, ${comparisons} pad pairs, ${edges} branches, ${imports} AC imports, ${splits} re-segmented nets`,
    );
    assert.deepEqual(await readNativeProject(entry), native);
  });
}

test('LMR12010 SW remains a three-arm star after short collinear cuts, reversal and a bend edit', async () => {
  const project = projectFromNativeFiles(
    await readNativeProject(homeExampleNativePath('reference-lmr12010-sot236-buck')),
  );
  const board = project.pcb!;
  const netId = board.nets.find((n) => n.name === 'Net-(D2-K)')!.id;
  const input = { boardId: board.id, netId, frequencyHz: 100000 };
  const turn = { x: 45, y: 57.9 };
  const tracks = board.tracks.flatMap((t) => {
    if (t.netId !== netId) return [t];
    if (t.start.x === 45 && t.start.y === 57.925) return [];
    if (t.end.x === 45 && t.end.y === 57.925) return [{ ...t, end: turn }];
    if (t.start.x === 44.975 && t.start.y === 57.925) return [{ ...t, start: turn }];
    return [t];
  });
  assert.equal(tracks.length, board.tracks.length - 1);
  const split = (ts: typeof tracks) =>
    ts.flatMap((t) => {
      if (t.netId !== netId || t.start.x !== 45 || t.start.y !== 56.75) return [t];
      const points = [t.start, { x: 45, y: 57.3 }, { x: 45, y: 57.325 }, t.end];
      return points
        .slice(1)
        .map((end, i) => ({ ...t, id: `${t.id}-${i}`, start: end, end: points[i] }));
    });
  function check(ts: typeof tracks) {
    const pcb = { ...board, tracks: ts };
    const network = extractLayoutParasiticsNetwork(pcb, project.schematic, input);
    const { reduced } = checkEdges(network);
    const pads = new Map(network.nodes.flatMap((n) => (n.pad ? [[n.id, n.pad] as const] : [])));
    const label = (id: string) => pads.get(id)!.reference + '.' + pads.get(id)!.number;
    assert.deepEqual(reduced.branches.map((b) => pair(label(b.from), label(b.to))).sort(), [
      'C3.2 / D2.1',
      'C3.2 / L1.2',
      'C3.2 / U1.6',
    ]);
    const padId = (ref: string) => [...pads.values()].find((p) => p.reference === ref)!.id;
    return measureLayoutParasitics(pcb, { ...input, startId: padId('D2'), endId: padId('L1') });
  }
  for (const basis of [board.tracks, tracks]) {
    const cut = split(basis);
    assert.equal(cut.length, basis.length + 2);
    assert.deepEqual(check(cut), check(basis));
  }
  assert.ok(
    Math.abs(
      check(tracks).equivalentResistanceOhm / check(board.tracks).equivalentResistanceOhm - 1,
    ) < 0.01,
  );
});
