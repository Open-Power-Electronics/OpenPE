import { polygonResolution } from '../../../lib/pcb-polygons';
import { coupledInductanceNh, type inductiveFilament } from './path-inductance';

type Wire = NonNullable<ReturnType<typeof inductiveFilament>>;
type Spend = (units: number) => void;

// A zero-padded 2D translation kernel fits in a 1D circular convolution
// when the row stride covers every signed horizontal displacement.
function transform(size: number) {
  const cos = new Float64Array(size / 2),
    sin = new Float64Array(size / 2);
  const reverse = new Uint32Array(size);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = Math.sin((2 * Math.PI * i) / size);
  }
  for (let i = 1; i < size; i++) reverse[i] = (reverse[i >>> 1] >>> 1) + (i & 1 ? size / 2 : 0);
  return (z: Float64Array, inverse = false) => {
    for (let i = 0; i < size; i++) {
      const j = reverse[i];
      if (j <= i) continue;
      const a = z[2 * i],
        b = z[2 * i + 1];
      z[2 * i] = z[2 * j];
      z[2 * i + 1] = z[2 * j + 1];
      z[2 * j] = a;
      z[2 * j + 1] = b;
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half);
      for (let base = 0; base < size; base += 2 * half) {
        for (let j = 0; j < half; j++) {
          const a = 2 * (base + j),
            b = a + 2 * half;
          const c = cos[j * step],
            s = inverse ? sin[j * step] : -sin[j * step];
          const r = c * z[b] - s * z[b + 1],
            im = s * z[b] + c * z[b + 1];
          z[b] = z[a] - r;
          z[b + 1] = z[a + 1] - im;
          z[a] += r;
          z[a + 1] += im;
        }
      }
    }
    if (inverse) for (let i = 0; i < z.length; i++) z[i] /= size;
  };
}

type Sample = { edge: number; x: number; y: number; factor: number };
type Lattice = {
  origin: Wire;
  pitch: number;
  samples: Sample[];
  seen: Set<string>;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

// Group equal length, equal radius, parallel filaments by plane and
// lattice origin. Only clipping-grid coordinates are eligible. Clipped
// widths, off-grid electrodes and vias remain ordinary direct pairs.
function lattices(wires: readonly (Wire | undefined)[], scale: Float64Array, axis: 'x' | 'y') {
  const grids = new Map<string, Lattice>();
  const unit = polygonResolution / 2;
  for (const [edge, item] of wires.entries()) {
    if (!item) continue;
    const { wire } = item;
    const sign = wire.direction[axis];
    if (
      Math.abs(sign) !== 1 ||
      wire.direction.z !== 0 ||
      wire.direction[axis === 'x' ? 'y' : 'x'] !== 0
    )
      continue;
    const a = sign > 0 ? wire.start : wire.end;
    const p = Math.round(wire.length / unit),
      x = Math.round(a.x / unit),
      y = Math.round(a.y / unit);
    if (
      p < 1 ||
      ![x, y, p].every(Number.isSafeInteger) ||
      Math.max(
        Math.abs(p * unit - wire.length),
        Math.abs(x * unit - a.x),
        Math.abs(y * unit - a.y),
      ) > 1e-10
    )
      continue;
    const key = [p, wire.radiusMm, a.z, ((x % p) + p) % p, ((y % p) + p) % p].join('/');
    let g = grids.get(key);
    if (!g) {
      const direction = { x: axis === 'x' ? 1 : 0, y: axis === 'y' ? 1 : 0, z: 0 };
      g = {
        origin: {
          wire: {
            ...wire,
            start: a,
            end: sign > 0 ? wire.end : wire.start,
            direction,
            length: p * unit,
          },
          scale: 1,
        },
        pitch: p * unit,
        samples: [],
        seen: new Set(),
        minX: Infinity,
        maxX: -Infinity,
        minY: Infinity,
        maxY: -Infinity,
      };
      grids.set(key, g);
    }
    const u = Math.floor(x / p),
      v = Math.floor(y / p),
      id = u + '/' + v;
    if (g.seen.has(id)) continue;
    g.seen.add(id);
    g.minX = Math.min(g.minX, u);
    g.maxX = Math.max(g.maxX, u);
    g.minY = Math.min(g.minY, v);
    g.maxY = Math.max(g.maxY, v);
    g.samples.push({ edge, x: u, y: v, factor: sign * item.scale * scale[edge] });
  }
  return [...grids.values()]
    .filter((g) => g.samples.length >= 128)
    .sort((a, b) => b.samples.length - a.samples.length);
}

function shifted(origin: Wire, dx: number, dy: number): Wire {
  const { wire } = origin;
  const move = ({ x, y, z }: typeof wire.start) => ({ x: x + dx, y: y + dy, z });
  return { wire: { ...wire, start: move(wire.start), end: move(wire.end) }, scale: 1 };
}

/** Apply the same signed Neumann kernel by translation. The transpose
 * interaction uses the conjugate spectrum. No interaction is truncated. */
export function peecConvolution(
  wires: readonly (Wire | undefined)[],
  scale: Float64Array,
  spend: Spend,
) {
  const packed = new Uint8Array(wires.length);
  const plans: ((u: Float64Array, v: Float64Array) => void)[] = [];
  if (wires.length >= 1024)
    for (const axis of ['x', 'y'] as const) {
      const grids = lattices(wires, scale, axis);
      if (!grids.length) continue;
      const group = grids.filter((g) => g.pitch === grids[0].pitch).slice(0, 6);
      const stride = 2 * Math.max(...group.map((g) => g.maxX - g.minX)) + 1;
      const height = 2 * Math.max(...group.map((g) => g.maxY - g.minY)) + 1;
      const size = 2 ** Math.ceil(Math.log2(stride * height));
      while (
        group.length &&
        size * ((group.length * (group.length + 1)) / 2 + 2 * group.length) > 2_000_000
      )
        group.pop();
      if (!group.length) continue;
      const fft = transform(size);
      const lanes = group.map((g) => {
        const samples = g.samples.map(({ edge, x, y, factor }) => {
          packed[edge] = 1;
          return { edge, factor, index: 2 * (x - g.minX + (y - g.minY) * stride) };
        });
        const { x, y } = g.samples[0];
        const origin = shifted(g.origin, (g.minX - x) * g.pitch, (g.minY - y) * g.pitch);
        return {
          samples,
          origin,
          columns: g.maxX - g.minX,
          rows: g.maxY - g.minY,
          input: new Float64Array(2 * size),
          output: new Float64Array(2 * size),
        };
      });
      type Lane = (typeof lanes)[number];
      const blocks: { a: Lane; b: Lane; kernel: Float64Array }[] = [];
      for (const [i, a] of lanes.entries())
        for (const b of lanes.slice(0, i + 1)) {
          const kernel = new Float64Array(2 * size);
          spend(size * Math.log2(size));
          for (let dy = -b.rows; dy <= a.rows; dy++)
            for (let dx = -b.columns; dx <= a.columns; dx++) {
              if (a === b && dx === 0 && dy === 0) continue;
              const translated = shifted(a.origin, dx * group[0].pitch, dy * group[0].pitch);
              const value = coupledInductanceNh(translated, b.origin, spend);
              if (!Number.isFinite(value)) throw Error('Invalid copper mesh coupling.');
              kernel[2 * ((dx + dy * stride + size) % size)] = value;
            }
          fft(kernel);
          blocks.push({ a, b, kernel });
        }
      plans.push((u, v) => {
        spend(size * (2 * lanes.length * Math.log2(size) + blocks.length));
        for (const lane of lanes) {
          lane.output.fill(0);
          lane.input.fill(0);
          for (const { edge, factor, index } of lane.samples) lane.input[index] = factor * u[edge];
          fft(lane.input);
        }
        for (const { a, b, kernel } of blocks) {
          for (let k = 0; k < kernel.length; k += 2) {
            const r = kernel[k],
              s = kernel[k + 1];
            a.output[k] += r * b.input[k] - s * b.input[k + 1];
            a.output[k + 1] += s * b.input[k] + r * b.input[k + 1];
            if (a !== b) {
              b.output[k] += r * a.input[k] + s * a.input[k + 1];
              b.output[k + 1] += r * a.input[k + 1] - s * a.input[k];
            }
          }
        }
        for (const lane of lanes) {
          fft(lane.output, true);
          for (const { edge, factor, index } of lane.samples)
            v[edge] += factor * lane.output[index];
        }
      });
    }
  return {
    packed,
    apply(u: Float64Array, v: Float64Array) {
      for (const plan of plans) plan(u, v);
    },
  };
}
