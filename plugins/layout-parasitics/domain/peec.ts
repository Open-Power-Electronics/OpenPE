import { fineMeshLimits } from './copper-sheet';
import { peecConvolution } from './peec-convolution';
import type { CopperGraph } from './analysis';
import type { CopperInductanceElement } from './path-inductance';
import { coupledInductanceNh, inductiveFilament, pairedFilaments } from './path-inductance';

/** Filament PEEC on one galvanic island. Resistance in ohms, L in nH.
 * Orientations are fixed from -> to and apply to the current as well as M. */
export type PeecBranch = CopperInductanceElement & {
  from: number;
  to: number;
  resistanceOhm: number;
};
const limit =
  'The coupled copper calculation exceeded its work limit. Increase the mesh pitch or choose a smaller net.';
const invalid = 'The coupled copper calculation did not reach a verified solution.';

function dot(a: Float64Array, b: Float64Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function axpy(out: Float64Array, a: Float64Array, scale: number) {
  for (let i = 0; i < out.length; i++) out[i] += a[i] * scale;
}

/** Sparse resistor elimination gives a reusable inverse of the grounded
 * conductance Laplacian. This enforces Kirchhoff constraints without a
 * large, ill-conditioned fundamental loop basis. */
function groundedSolve(n: number, edges: readonly PeecBranch[], spend: (n: number) => void) {
  const graph = Array.from({ length: n }, () => new Map<number, number>());
  function add(i: number, j: number, g: number) {
    const value = (graph[i].get(j) ?? 0) + g;
    if (!(value > 0 && Number.isFinite(value))) throw Error(invalid);
    graph[i].set(j, value);
    graph[j].set(i, value);
  }
  for (const e of edges) add(e.from, e.to, 1 / e.resistanceOhm);
  let fillWork = 0;
  const rows: { id: number; diagonal: number; links: [number, number][] }[] = [];
  // Degree buckets avoid a quadratic search for sparse grid pivots.
  const degrees = new Array<Set<number> | undefined>(n);
  let min = n;
  function schedule(node: number) {
    if (node === 0) return;
    const degree = graph[node].size;
    (degrees[degree] ??= new Set()).add(node);
    min = Math.min(min, degree);
  }
  for (const node of graph.keys()) schedule(node);
  while (rows.length < n - 1) {
    while (min < n && !degrees[min]?.size) min++;
    if (min === n) throw Error(invalid);
    const id = degrees[min]!.values().next().value!;
    degrees[min]!.delete(id);
    const links = [...graph[id]];
    for (const [to] of links) if (to !== 0) degrees[graph[to].size]!.delete(to);
    const diagonal = links.reduce((a, [, g]) => a + g, 0);
    if (!(diagonal > 0 && Number.isFinite(diagonal))) throw Error(invalid);
    fillWork += links.length ** 2;
    if (fillWork > 64_000_000) throw Error(limit);
    spend(links.length ** 2);
    for (let i = 0; i < links.length; i++) {
      const [u, g] = links[i];
      graph[u].delete(id);
      for (let j = 0; j < i; j++) add(u, links[j][0], (g / diagonal) * links[j][1]);
    }
    for (const [to] of links) schedule(to);
    rows.push({ id, diagonal, links });
    graph[id].clear();
  }
  return (v: Float64Array) => {
    for (const { id, diagonal, links } of rows) {
      const x = v[id] / diagonal;
      for (const [to, g] of links) v[to] += g * x;
    }
    v[0] = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      const { id, diagonal, links } = rows[i];
      let sum = v[id];
      for (const [to, g] of links) sum += g * v[to];
      v[id] = sum / diagonal;
    }
  };
}

// A real Lanczos basis gives a complex symmetric tridiagonal system
// (I + j*w*T) y = -j*w*beta*e1 for the induced circulating currents.
function shifted(diag: number[], off: number[], w: number, beta: number) {
  const n = diag.length;
  const re = new Float64Array(n),
    im = new Float64Array(n);
  const gr = new Float64Array(n),
    gi = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = i ? w * off[i - 1] : 0;
    const r = i ? 1 + a * gi[i - 1] : 1;
    const x = w * diag[i] - (i ? a * gr[i - 1] : 0);
    const norm = r * r + x * x;
    const br = i ? a * im[i - 1] : 0,
      bi = i ? -a * re[i - 1] : -w * beta;
    re[i] = (br * r + bi * x) / norm;
    im[i] = (bi * r - br * x) / norm;
    gr[i] = (w * off[i] * x) / norm;
    gi[i] = (w * off[i] * r) / norm;
  }
  for (let i = n - 2; i >= 0; i--) {
    re[i] -= gr[i] * re[i + 1] - gi[i] * im[i + 1];
    im[i] -= gi[i] * re[i + 1] + gr[i] * im[i + 1];
  }
  return { re, im };
}

export function peecIsland(nodeCount: number, edges: readonly PeecBranch[]) {
  const m = edges.length;
  if (nodeCount < 2 || nodeCount > fineMeshLimits.nodes || m > fineMeshLimits.branches)
    throw Error(limit);
  for (const e of edges) {
    if (
      !Number.isInteger(e.from) ||
      !Number.isInteger(e.to) ||
      e.from === e.to ||
      Math.min(e.from, e.to) < 0 ||
      Math.max(e.from, e.to) >= nodeCount ||
      !(
        e.resistanceOhm > 0 &&
        e.selfPartialInductanceNh > 0 &&
        Number.isFinite(e.resistanceOhm + e.selfPartialInductanceNh)
      )
    )
      throw Error(invalid);
  }
  let work = 0;
  let workBudget = 6_000_000_000;
  const spend = (n: number) => {
    work += n;
    if (work > workBudget) throw Error(limit);
  };
  const scale = Float64Array.from(edges, (b) => 1 / Math.sqrt(b.resistanceOhm));
  const wires = edges.map(inductiveFilament);
  const diagonal = Float64Array.from(edges, (e, i) => e.selfPartialInductanceNh * scale[i] ** 2);
  // Only parallel axes couple in a rectilinear grid. The convolution
  // covers regular pairs. Store the remaining lower triangle explicitly.
  const groups = wires.map((wire) => {
    if (!wire) return -1;
    const { x, y, z } = wire.wire.direction;
    return y === 0 && z === 0 ? 0 : x === 0 && z === 0 ? 1 : x === 0 && y === 0 ? 2 : 3;
  });
  const convolution = peecConvolution(wires, scale, spend);
  const ends = new Uint32Array(m + 1);
  const lattice = [0, 0];
  const counts = [0, 0, 0, 0];
  for (let i = 0; i < m; i++) {
    const axis = groups[i];
    ends[i + 1] = ends[i];
    if (axis < 0) continue;
    ends[i + 1] += axis === 3 ? counts.reduce((s, n) => s + n, 0) : counts[axis] + counts[3];
    if (convolution.packed[i]) {
      ends[i + 1] -= lattice[axis];
      lattice[axis]++;
    }
    counts[axis]++;
  }
  // Cut cells at fine pitch leave more off-lattice pairs around terminals.
  const mixed = lattice[0] + lattice[1] > 0 && m > 8192;
  if (ends[m] > (mixed ? 144_000_000 : 40_000_000)) throw Error(limit);
  if (mixed) workBudget = 18_000_000_000;
  const solve = groundedSolve(nodeCount, edges, spend);
  const column = new Uint16Array(ends[m]),
    entry = new Float64Array(ends[m]);
  const exceptions: number[] = [];
  for (let i = 0; i < m; i++) {
    if (groups[i] < 0) continue;
    const regular = convolution.packed[i];
    let k = ends[i];
    const count = regular ? exceptions.length : i;
    for (let pos = 0; pos < count; pos++) {
      const j = regular ? exceptions[pos] : pos;
      if (groups[j] < 0 || (groups[i] !== groups[j] && groups[i] !== 3 && groups[j] !== 3))
        continue;
      const value =
        (groups[i] === groups[j] && groups[i] !== 3
          ? pairedFilaments(wires[i]!, wires[j]!, groups[i], spend)
          : coupledInductanceNh(wires[i], wires[j], spend)) *
        scale[i] *
        scale[j];
      if (
        !Number.isFinite(value) ||
        Math.abs(value) > Math.sqrt(diagonal[i] * diagonal[j]) * (1 + 1e-8)
      )
        throw Error(invalid);
      column[k] = j;
      entry[k++] = value;
    }
    if (!regular) exceptions.push(i);
    if (k !== ends[i + 1]) throw Error(invalid);
  }
  // Coordinates u = sqrt(R) i. H = R^(-1/2) L R^(-1/2).
  function field(u: Float64Array) {
    spend(m + 2 * entry.length);
    const v = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const ui = u[i];
      let vi = diagonal[i] * ui;
      for (let k = ends[i]; k < ends[i + 1]; k++) {
        const j = column[k],
          h = entry[k];
        vi += h * u[j];
        v[j] += h * ui;
      }
      v[i] = vi;
    }
    convolution.apply(u, v);
    return v;
  }
  function divergences(u: Float64Array) {
    const b = new Float64Array(nodeCount);
    for (let i = 0; i < m; i++) {
      const value = scale[i] * u[i];
      b[edges[i].from] += value;
      b[edges[i].to] -= value;
    }
    return b;
  }
  function gradient(b: Float64Array) {
    solve(b);
    const u = new Float64Array(m);
    for (let i = 0; i < m; i++) u[i] = scale[i] * (b[edges[i].from] - b[edges[i].to]);
    return u;
  }
  function drive(source: number, sink: number) {
    if (
      !Number.isInteger(source) ||
      !Number.isInteger(sink) ||
      source === sink ||
      Math.min(source, sink) < 0 ||
      Math.max(source, sink) >= nodeCount
    )
      throw Error(invalid);
    const b = new Float64Array(nodeCount);
    b[source] = 1;
    b[sink] = -1;
    return gradient(b);
  }
  function project(v: Float64Array) {
    axpy(v, gradient(divergences(v)), -1);
    return v;
  }

  function terminal(source: number, sink: number, frequencyHz: number) {
    if (!(Number.isFinite(frequencyHz) && frequencyHz >= 0)) throw Error(invalid);
    const w = 2 * Math.PI * frequencyHz * 1e-9;
    const base = drive(source, sink);
    const baseNorm = Math.sqrt(dot(base, base));
    const u = base.slice(),
      v = new Float64Array(m);
    if (w > 0 && m >= nodeCount) {
      const initial = project(project(field(base)));
      const beta = Math.sqrt(dot(initial, initial));
      if (w * beta > baseNorm * 1e-10) {
        const basis: Float64Array[] = [];
        const diag: number[] = [],
          off: number[] = [];
        let norm = beta;
        let next = initial;
        for (let i = 0; i < Math.min(256, m - nodeCount + 1); i++) {
          const q = next;
          for (let j = 0; j < m; j++) q[j] /= norm;
          basis.push(q);
          next = project(field(q));
          if (i) axpy(next, basis[i - 1], -off[i - 1]);
          diag.push(dot(q, next));
          // Roundoff in a constrained Krylov basis is amplified by the
          // high-frequency shift. Restore both constraints before scaling.
          spend(8 * basis.length * m);
          for (let pass = 0; pass < 2; pass++) {
            project(next);
            for (const prev of basis) axpy(next, prev, -dot(prev, next));
          }
          norm = Math.sqrt(dot(next, next));
          off.push(norm);
          const y = shifted(diag, off, w, beta);
          if (!Number.isFinite(norm)) throw Error(invalid);
          if (
            w * norm * Math.hypot(y.re[i], y.im[i]) <= baseNorm * 1e-8 ||
            i + 1 === m - nodeCount + 1
          ) {
            for (let j = 0; j < basis.length; j++) {
              axpy(u, basis[j], y.re[j]);
              axpy(v, basis[j], y.im[j]);
            }
            break;
          }
        }
      }
    }
    const a = divergences(u),
      b = divergences(v);
    a[source] -= 1;
    a[sink] += 1;
    const hu = field(u),
      hv = field(v);
    const resistanceOhm = dot(u, u) + dot(v, v);
    const inductanceNh = dot(u, hu) + dot(v, hv);
    // Verify KCL and the loop residual against the original R+jwL operator.
    const real = u.slice(),
      imag = v.slice();
    axpy(real, hv, -w);
    axpy(imag, hu, w);
    project(real);
    project(imag);
    if (!(
      resistanceOhm > 0 &&
      inductanceNh > 0 &&
      Number.isFinite(resistanceOhm + inductanceNh) &&
      dot(a, a) + dot(b, b) < 1e-12 &&
      dot(real, real) + dot(imag, imag) < 1e-12 * resistanceOhm
    ))
      throw Error(invalid);
    return { resistanceOhm, inductanceNh };
  }

  // Port currents sum to zero. Use the first terminal as the common
  // reference. T is the minimum-loss unit-current basis. T' H T preserves
  // magnetic energy for every superposition of those current patterns.
  function projectPorts(nodes: readonly number[]) {
    if (nodes.length > 256) throw Error(limit);
    const columns = nodes.slice(1).map((node) => drive(node, nodes[0]));
    return columns.map((col, i) => {
      const h = field(col);
      spend((i + 1) * m);
      const row = columns.slice(0, i + 1).map((other) => dot(other, h));
      if (!row.every(Number.isFinite) || row[i] <= 0) throw Error(invalid);
      return row;
    });
  }
  return { terminal, projectPorts };
}

/** Use a single orientation for the raw mesh in every analysis. */
export function meshPeec(graph: CopperGraph, nodes: readonly number[]) {
  const local = new Map(nodes.map((n, i) => [n, i]));
  const branches: PeecBranch[] = [];
  for (const node of nodes)
    for (const edge of graph[node]) {
      if (edge.to <= node) continue;
      branches.push({
        from: local.get(node)!,
        to: local.get(edge.to)!,
        resistanceOhm: edge.resistance,
        selfPartialInductanceNh: edge.selfPartialInductanceNh,
        segment: edge.segment,
      });
    }
  const model = peecIsland(nodes.length, branches);
  return {
    terminal: (from: number, to: number, frequencyHz: number) =>
      model.terminal(local.get(from)!, local.get(to)!, frequencyHz),
    projectPorts: (terminals: number[]) => model.projectPorts(terminals.map((n) => local.get(n)!)),
  };
}

export type PeecPorts = { nodes: string[]; inductanceNh: number[][] };

export function portInductanceNh(ports: PeecPorts, a: string, b: string) {
  const i = ports.nodes.indexOf(a) - 1,
    j = ports.nodes.indexOf(b) - 1;
  if (Math.min(i, j) < -1 || i === j) throw Error(invalid);
  const m = ports.inductanceNh;
  const l =
    i < 0 ? m[j][j] : j < 0 ? m[i][i] : m[i][i] + m[j][j] - 2 * m[Math.max(i, j)][Math.min(i, j)];
  if (!(l > 0 && Number.isFinite(l))) throw Error(invalid);
  return l;
}
