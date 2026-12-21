// Run from the repository root with node --import tsx. Does not write any example.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { projectFromNativeFiles } from '../lib/project';
import { pcbPadGroups } from '../lib/pcb-connectivity';
import { preparePCBTrackAnchors } from '../lib/pcb-track-anchors';
import examples from '../lib/reference-examples.json';
import { prepareCopperGraph } from '../plugins/layout-parasitics/domain/analysis';
import { meshPeec } from '../plugins/layout-parasitics/domain/peec';
import { extractLayoutParasiticsNetwork } from '../plugins/layout-parasitics/domain/network';
import { reduceCopperNetwork } from '../plugins/layout-parasitics/domain/connection-simplification';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const frequencyHz = 100_000;
const settings = { frequencyHz, copperThicknessMm: 0.035, viaPlatingMm: 0.025 };
const refinement = new Map([
  [
    'lm25017-wson8-flybuck',
    { net: 'GND2', pitch: [0.6, 0.48, 0.4, 0.35, 0.3, 0.25, 0.2, 0.18, 0.16, 0.15] },
  ],
  [
    'lm2598-to220-7-buck',
    { net: 'GND', pitch: [1.2, 1, 0.9, 0.8, 0.75, 0.65, 0.6, 0.5, 0.45, 0.4, 0.375, 0.36] },
  ],
  ['emc-flyback', { net: 'SGND', pitch: [2, 1.5, 1.25, 1, 0.875, 0.75, 0.625, 0.55, 0.5] }],
]);
const phases = process.argv.includes('--phase');
const refine = phases || process.argv.includes('--refine');
async function run() {
  const keys = [
    ...Object.keys(examples).map((key) => key.slice('reference-'.length)),
    'emc-flyback',
  ];
  for (const key of keys) {
    const subset = refine ? refinement.get(key) : undefined;
    if (refine && !subset) continue;
    const entry =
      'examples/' + (key === 'emc-flyback' ? 'project/' : '') + key + '/' + key + '.kicad_pro';
    const native = await readNativeProject(entry);
    const { pcb, schematic } = projectFromNativeFiles(native);
    assert.ok(pcb);
    const { groups, warnings } = pcbPadGroups(pcb);
    const positions = new Map(
      preparePCBTrackAnchors(pcb, { centers: true, limitMessage: 'anchor limit' }).map((a) => [
        a.id,
        a.center,
      ]),
    );
    if (subset) assert.ok(pcb.nets.some((n) => n.name === subset.net));
    for (const net of pcb.nets) {
      if (subset && net.name !== subset.net) continue;
      const netId = net.id;
      const input = { ...settings, netId };
      const network = extractLayoutParasiticsNetwork(pcb, schematic, input);
      const reduced = reduceCopperNetwork(network);
      const pads = network.nodes.flatMap((n) =>
        n.pad ? [{ ...n.pad, label: n.pad.reference + '.' + n.pad.number }] : [],
      );
      const expectedPads = pcb.footprints.flatMap((f) =>
        f.pads.filter((p) => p.netId === netId).map((p) => p.id),
      );
      assert.deepEqual(new Set(pads.map((p) => p.id)), new Set(expectedPads));
      const named = new Set([...reduced.ports, ...reduced.junctions.keys()]);
      const neighbors = new Map(network.nodes.map((n) => [n.id, new Set<string>()]));
      for (const { from, to } of network.branches) {
        neighbors.get(from)!.add(to);
        neighbors.get(to)!.add(from);
      }
      const pair = (a: string, b: string) => [a, b].sort().join('/');
      const expected = new Set<string>();
      for (const start of named) {
        const seen = new Set([start]);
        for (const node of seen)
          for (const other of neighbors.get(node)!) {
            if (other === start) continue;
            if (named.has(other)) expected.add(pair(start, other));
            else seen.add(other);
          }
      }
      assert.deepEqual(new Set(reduced.branches.map((b) => pair(b.from, b.to))), expected);
      assert.equal(reduced.branches.length, expected.size);
      let count = 0,
        max = -1,
        candidate: typeof pads = [];
      for (const [i, a] of pads.entries())
        for (const b of pads.slice(i + 1)) {
          assert.ok(groups.has(a.id) && groups.has(b.id));
          count++;
          if (groups.get(a.id) !== groups.get(b.id)) continue;
          const p = positions.get(a.id)!,
            q = positions.get(b.id)!;
          const distance = Math.hypot(p.x - q.x, p.y - q.y);
          if (distance > max) {
            candidate = [a, b];
            max = distance;
          }
        }
      const base = network.meshLayers[0]?.pitchMm;
      const info = {
        key,
        net: net.name,
        pads: pads.length,
        pairs: count,
        links: reduced.branches.length,
        terminals: candidate.map((p) => p.label),
        warnings,
      };
      if (!base || !candidate.length) {
        assert.ok(!subset, 'Expected two connected reference pads');
        console.log(JSON.stringify({ ...info, levels: [] }));
        continue;
      }
      const levels = [];
      const pitches =
        subset?.pitch ??
        [1.5, 1, 0.75, 0.6, 0.5, 0.375, 0.25].map((factor) => Number((factor * base).toFixed(4)));
      // Translate the lattice only. Reuse identical native bytes and electrode IDs.
      const sweep = pitches.flatMap((pitch, i) => {
        const offsets =
          phases && i === 1
            ? [
                [0, 0],
                [0.5, 0],
                [0, 0.5],
                [0.5, 0.5],
                [0.25, 0.25],
                [0.75, 0.75],
              ]
            : phases && i === pitches.length - 1
              ? [
                  [0, 0],
                  [0.5, 0],
                  [0, 0.5],
                  [0.5, 0.5],
                ]
              : phases
                ? []
                : [[0, 0]];
        return offsets.map(([x, y]) => ({ pitch, phase: { x, y } }));
      });
      for (const { pitch, phase } of sweep) {
        try {
          const { graph, padNodes, meshLayers } = prepareCopperGraph(
            pcb,
            netId,
            {
              ...settings,
              meshPitchMm: pitch,
            },
            phase,
          );
          for (const pad of pads) assert.ok(padNodes.has(pad.id));
          const islands = new Int32Array(graph.length).fill(-1);
          for (let i = 0; i < graph.length; i++) {
            if (islands[i] >= 0) continue;
            islands[i] = i;
            const queue = [i];
            for (const node of queue)
              for (const edge of graph[node]) {
                if (islands[edge.to] !== -1) continue;
                islands[edge.to] = i;
                queue.push(edge.to);
              }
          }
          let mismatches = 0;
          for (const [i, a] of pads.entries())
            for (const b of pads.slice(i + 1)) {
              const linked = islands[padNodes.get(a.id)!] === islands[padNodes.get(b.id)!];
              if (linked !== (groups.get(a.id) === groups.get(b.id))) mismatches++;
            }
          const [a, b] = candidate.map((p) => padNodes.get(p.id)!);
          const nodes = [...graph.keys()].filter((k) => islands[k] === islands[a]);
          const values = mismatches ? null : meshPeec(graph, nodes).terminal(a, b, frequencyHz);
          levels.push({
            pitch: meshLayers[0].pitchMm,
            ...(phases && { phase }),
            n: graph.length,
            edges: graph.reduce((s, n) => s + n.length, 0) / 2,
            mismatches,
            ...values,
          });
        } catch (error) {
          if (subset || !/work limit|exceeds \d+ grid cells/.test(String(error))) throw error;
          levels.push({ pitch, error: String(error) });
        }
      }
      console.log(JSON.stringify({ ...info, levels }));
      assert.ok(
        levels.every((l) => !(l as { mismatches?: number }).mismatches),
        net.name,
      );
      assert.ok(levels.filter((l) => 'inductanceNh' in l).length >= 3, net.name);
    }
    assert.deepEqual(await readNativeProject(entry), native);
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
