// Opt-in offline comparison on complete schematic operations.
// node --import tsx scripts/benchmarks/schematic.mjs
import assert from 'node:assert/strict';
import { emptyCircuit } from '../../lib/circuit.ts';
import { homeExampleCatalog } from '../../lib/home-examples.ts';
import { projectSchematicPages } from '../../lib/kicad/project.ts';
import { readExampleProject } from '../read-example-project.ts';
import { compareKernel, prepareKernelBenchmark } from './support/kernel.mjs';

function largeSheet() {
  const circuit = emptyCircuit();
  // All 30,000 anchors fit on one page. Most segments use the cell index.
  // Interleave long spans so the contact pass must preserve input order.
  for (let i = 0; i < 10_000; i++) {
    const x = (i % 100) * 7.62,
      y = Math.floor(i / 100) * 10.16;
    const a = { x, y };
    const b = { x: x + (i % 160 === 37 ? 2800 : 7.62), y: i % 10 === 5 ? y + 7.62 : y };
    circuit.wires.push({ id: 'wire-' + i, a, b });
    circuit.junctions.push({ id: 'junction-' + i, x: (x + b.x) / 2, y: (y + b.y) / 2 });
  }
  return [{ name: 'Large sheet', circuit }];
}

function measure(name, inputs, benchmark) {
  // Neither module owns a copied circuit, so both recompute its geometry.
  const projects = structuredClone(inputs);
  const pages = projects.flat();
  const connect = (ops) => projects.map((sheets) => ops.schematicConnectivity(sheets));
  const anchors = connect(benchmark.typescript).reduce((n, r) => n + r.points.length, 0);
  const connectivity = compareKernel(benchmark, 'schematic_contacts', connect, (results) =>
    results.map(({ root, points, names, pins, anchors, wireAnchors }) => ({
      roots: points.map((_, i) => root(i)),
      points,
      names,
      pins,
      anchors,
      wireAnchors,
    })),
  );
  const physicalGrouping = compareKernel(benchmark, 'schematic_contacts', (ops) =>
    pages.map(({ circuit }) => ops.projectPhysicalNetGroups(circuit)),
  );
  const check = (ops) =>
    projects.map((sheets) => ops.runSchematicERC(sheets[0].circuit, {}, sheets));
  const erc = compareKernel(benchmark, 'schematic_contacts', check);
  const reports = check(benchmark.typescript);
  const wires = pages.reduce((n, { circuit }) => n + circuit.wires.length, 0);
  assert.deepEqual(projects, inputs);
  return {
    name,
    projects: projects.length,
    pages: pages.length,
    wires,
    anchors,
    ercReports: {
      complete: reports.filter((report) => report.complete).length,
      truncated: reports.filter((report) => report.truncated).length,
      issues: reports.reduce((n, report) => n + report.issues.length, 0),
    },
    medianMs: { connectivity, physicalGrouping, erc },
  };
}

assert.equal(process.argv.length, 2, 'Usage: node --import tsx scripts/benchmarks/schematic.mjs');
const benchmark = await prepareKernelBenchmark(['schematic_contacts']);
const examples = homeExampleCatalog.map(({ id }) => projectSchematicPages(readExampleProject(id)));
const home = measure('Home', examples, benchmark);
const large = measure('Mixed spans', [largeSheet()], benchmark);
console.log(JSON.stringify([home, large], null, 2));
