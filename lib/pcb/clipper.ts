import Clipper from 'clipper-lib';
import { layoutKernel } from '../kernel/runtime';
import { MAX_SAVED_PCB_FILL_VERTICES } from '../project/size-limits';

// The pinned clipper-lib 6.4.2 exposes split contours and its integer scanbeam
// only on the engine. All hooks are private to a single clipping operation.
// Clipper still owns coordinates (including platform rounding), winding,
// same-height ordering, offsets and the final polygon tree.
type Vertex = { Pt: Clipper.IntPoint; Next: Vertex };
type Contour = { Pts: Vertex };
type SavedClip = Clipper.Clipper & {
  FixupFirstLefts2(inner: Contour, outer: Contour): void;
  PointInPolygon(point: Clipper.IntPoint, start: Vertex): number;
};

// Match the integer ray in rust/layout/grid.rs when no module is installed.
// Each block includes its incoming edge, including the closing edge at zero.
function scalarClipRing(points: number[]) {
  const stride = 2 * 32;
  const spans: number[] = [];
  const size = points.length;
  for (let i = 0; i < size; i += stride) {
    let right = points[(i || size) - 2];
    let low = points[(i || size) - 1];
    let high = low;
    const end = Math.min(size, i + stride);
    for (let j = i; j < end; j += 2) {
      right = Math.max(right, points[j]);
      low = Math.min(low, points[j + 1]);
      high = Math.max(high, points[j + 1]);
    }
    spans.push(right, low, high);
  }
  return (x: number, y: number) => {
    let parity = 0;
    for (let b = 0, i = 0; b < spans.length; b += 3, i += stride) {
      if (x > spans[b] || y < spans[b + 1] || y > spans[b + 2]) continue;
      let ax = points[(i || size) - 2];
      let ay = points[(i || size) - 1];
      const end = Math.min(size, i + stride);
      for (let j = i; j < end; j += 2) {
        const bx = points[j];
        const by = points[j + 1];
        if (by === y && (bx === x || (ay === y && (bx > x) === (ax < x)))) return -1;
        if ((ay < y) !== (by < y)) {
          if (ax >= x && bx > x) parity ^= 1;
          else if (ax >= x || bx > x) {
            // Preserve Clipper's product order, including at the grid limits.
            const cross = (ax - x) * (by - y) - (bx - x) * (ay - y);
            if (cross === 0) return -1;
            if ((cross > 0) === (by > ay)) parity ^= 1;
          }
        }
        ax = bx;
        ay = by;
      }
    }
    return parity;
  };
}

// Splitting a doubled bridge can test many other contours against the same
// outer ring. Its links stay fixed only until this parent assignment returns.
// Clipper chooses the next point itself when a vertex is on the boundary.
export function indexSplitContours(engine: Clipper.Clipper) {
  const kernel = layoutKernel;
  const clip = engine as SavedClip;
  const split = clip.FixupFirstLefts2;
  const ordinary = clip.PointInPolygon;
  const coordinates: number[] = [];
  const prepare = (start: Vertex) => {
    let used = 0;
    let node = start;
    do {
      if (used >= 2 * MAX_SAVED_PCB_FILL_VERTICES) return;
      coordinates[used++] = node.Pt.X;
      coordinates[used++] = node.Pt.Y;
      node = node.Next;
    } while (node !== start);
    if (used < 2 * 128) return;
    coordinates.length = used;
    return kernel ? kernel.clipRing(coordinates) : scalarClipRing(coordinates);
  };
  clip.FixupFirstLefts2 = (inner, outer) => {
    // Null marks a ring outside the supported range for the rest of this split.
    let locate: ReturnType<typeof prepare> | null;
    clip.PointInPolygon = (point, start) => {
      if (start === outer.Pts) {
        if (locate === undefined) locate = prepare(start) ?? null;
        if (locate) return locate(point.X, point.Y);
      }
      return ordinary.call(clip, point, start);
    };
    try {
      split.call(clip, inner, outer);
    } finally {
      clip.PointInPolygon = ordinary;
    }
  };
}

type Edge = {
  Curr: Clipper.IntPoint;
  Top: Clipper.IntPoint;
  Bot: Clipper.IntPoint;
  Dx: number;
  Delta: Clipper.IntPoint;
  OutIdx: number;
  NextInAEL: Edge | null;
  NextInLML: Edge | null;
};
type Crossing = { Edge1: Edge; Edge2: Edge; Pt: Clipper.IntPoint };
type Sweep = Clipper.Clipper & {
  m_ActiveEdges: Edge | null;
  m_IntersectList: Crossing[];
  IntersectPoint(a: Edge, b: Edge, at: Clipper.IntPoint): void;
  BuildIntersectList(y: number): void;
  FixupIntersectionOrder(): boolean;
  m_SortedEdges: Edge | null;
  ProcessEdgesAtTopOfScanbeam(y: number): void;
  AddOutPt(edge: Edge, at: Clipper.IntPoint): unknown;
  UpdateEdgeIntoAEL(edge: Edge): Edge;
};
const { Round } = Clipper.Clipper as typeof Clipper.Clipper & { Round(value: number): number };

const clipErrors = {
  pour: 'Copper clipping did not complete.',
  saved: 'Saved copper clipping did not complete.',
  surface: 'Board surface clipping did not complete.',
};

export function sweepPolygons(
  engine: Clipper.Clipper,
  tree: Clipper.PolyTree,
  kind: Clipper.ClipType,
  fill: Clipper.PolyFillType,
  failure = clipErrors.pour,
) {
  const kernel = layoutKernel;
  const sweep = engine as Sweep;
  const ordinary = sweep.BuildIntersectList;
  const edges: Edge[] = [];
  const ordinaryTop = sweep.ProcessEdgesAtTopOfScanbeam;
  const reorder = sweep.FixupIntersectionOrder;
  sweep.FixupIntersectionOrder = () => {
    // Both sweeps emit adjacent exchanges in pass order. Two consecutive
    // exchanges on four distinct edges commute, so they remain adjacent
    // after sorting. Never swap equal heights. Clipper's stable sort and
    // replay can therefore take over at any point with the same result.
    const events = sweep.m_IntersectList;
    for (let i = 1; i < events.length; i++) {
      const event = events[i];
      if (events[i - 1].Pt.Y >= event.Pt.Y) continue;
      if (events.length > 32) return reorder.call(sweep);
      for (let j = i; j > 0; j--) {
        const other = events[j - 1];
        if (other.Pt.Y >= event.Pt.Y) break;
        if (
          other.Edge1 === event.Edge1 ||
          other.Edge1 === event.Edge2 ||
          other.Edge2 === event.Edge1 ||
          other.Edge2 === event.Edge2
        )
          return reorder.call(sweep);
        events[j] = other;
        events[j - 1] = event;
      }
    }
    return true;
  };
  const simple = !sweep.StrictlySimple && !Clipper.use_xyz;
  let active = 0;
  const endings: Edge[] = [];
  let failed = false;
  let endCount = 0;
  let rowY = 0;
  // IntersectPoint overwrites both coordinates and the pinned 2D engine
  // copies points into its output. Reuse a bounded prefix between rows of
  // this clip only. Larger lists still emit every crossing.
  const crossings: Crossing[] = [];
  const cross = (a: number, b: number) => {
    const left = edges[a];
    const right = edges[b];
    const slot = sweep.m_IntersectList.length;
    let event = crossings[slot];
    if (!event) {
      event = { Edge1: left, Edge2: right, Pt: { X: 0, Y: 0 } };
      if (slot < 256 && !Clipper.use_xyz) crossings.push(event);
    } else {
      event.Edge1 = left;
      event.Edge2 = right;
    }
    const at = event.Pt;
    sweep.IntersectPoint(left, right, at);
    if (at.Y < rowY) {
      at.X = left.Curr.X;
      at.Y = rowY;
    }
    sweep.m_IntersectList.push(event);
  };
  sweep.BuildIntersectList = (topY) => {
    // The dependency can catch an intersection error internally. Once a row
    // fails, no later successful row may turn its partial tree into a result.
    if (failed) throw new Error(failure);
    let count = 0;
    let ordinaryRow = !simple;
    endCount = 0;
    let previous = -Infinity;
    let inverted = false;
    for (let edge = sweep.m_ActiveEdges; edge; edge = edge.NextInAEL) {
      if (!ordinaryRow && edge.Top.Y === topY) {
        if (
          !edge.NextInLML ||
          edge.NextInLML.Delta.Y === 0 ||
          (endCount > 0 && edge.Top.X <= endings[endCount - 1].Top.X)
        )
          ordinaryRow = true;
        else endings[endCount++] = edge;
      }
      // Same operation order as Clipper.TopX, including its platform Round.
      const at =
        edge.Top.Y === topY ? edge.Top.X : edge.Bot.X + Round(edge.Dx * (topY - edge.Bot.Y));
      if (at < previous) {
        inverted = true;
        // Without the kernel Clipper will scan this entire row itself.
        if (!kernel) break;
      }
      previous = at;
      edge.Curr.X = at;
      edges[count++] = edge;
    }
    active = ordinaryRow ? 0 : count;
    if (!inverted) return;
    failed = true;
    rowY = topY;
    const complete = kernel?.crossings(edges, count, cross);
    // Missing kernel and scratch overflow both leave the crossing list
    // untouched. Clipper recomputes all X coordinates from the active list.
    if (!complete) {
      active = 0;
      ordinary.call(sweep, topY);
    }
    failed = false;
  };
  sweep.ProcessEdgesAtTopOfScanbeam = (topY) => {
    const count = active;
    active = 0;
    if (!count || sweep.m_SortedEdges) return ordinaryTop.call(sweep, topY);
    // Closed edges change order only at crossings. Continuing non-horizontal
    // edges with strictly increasing top X cannot cross one another or share
    // a top vertex. Clipper has already computed the rounded coordinates.
    for (let i = 0; i < count; i++) edges[i].Curr.Y = topY;
    for (let i = 0; i < endCount; i++) {
      const ending = endings[i];
      if (ending.OutIdx >= 0) sweep.AddOutPt(ending, ending.Top);
      sweep.UpdateEdgeIntoAEL(ending);
    }
  };
  if (!sweep.Execute(kind, tree, fill, fill) || failed) throw new Error(failure);
}

function addPaths(engine: Clipper.Clipper, subject: Clipper.Paths, mask?: Clipper.Paths) {
  // Always add both sets. Clip paths participate even when the subject
  // has already supplied all of its minima.
  const a = engine.AddPaths(subject, Clipper.PolyType.ptSubject, true);
  const b = mask ? engine.AddPaths(mask, Clipper.PolyType.ptClip, true) : false;
  return a || b;
}

type Minimum = { Y: number; LeftBound: Edge | null; RightBound: Edge | null };
type DenseSweep = Clipper.Clipper & {
  EdgesAdjacent(event: Crossing): boolean;
  InsertLocalMinima(node: Minimum): void;
  Reset(): void;
  InsertScanbeam(y: number): void;
  PopScanbeam(out: { v: number }): boolean;
};
type MaskRange = { left: number; right: number; retry?: true };

// Only a difference can discard whole components of the mask outside the
// subject. Include any chain of touching X ranges, with eight grid units of
// separation. A cut through a connected component could change winding.
function maskRange(subject: Clipper.Paths, mask: Clipper.Paths): MaskRange | undefined {
  if (!subject.length || mask.length < 48) return;
  const target = { left: Infinity, right: -Infinity };
  for (const path of subject)
    for (const p of path) {
      target.left = Math.min(target.left, p.X);
      target.right = Math.max(target.right, p.X);
    }
  if (!Number.isFinite(target.left + target.right)) return;
  const ranges = [target];
  for (const path of mask) {
    let left = Infinity;
    let right = -Infinity;
    for (const p of path) {
      left = Math.min(left, p.X);
      right = Math.max(right, p.X);
    }
    if (!Number.isFinite(left + right)) return;
    if (left < target.left || right > target.right) ranges.push({ left, right });
  }
  ranges.sort((a, b) => a.left - b.left);
  let first = 0;
  let right = ranges[0].right;
  for (let i = 1; i < ranges.length; i++) {
    const next = ranges[i];
    if (next.left > right + 8) {
      if (right >= target.right) return { left: ranges[first].left, right };
      first = i;
    }
    right = Math.max(right, next.right);
  }
  if (first) return { left: ranges[first].left, right };
}

// Clipper normalizes every path first. A distant component contributes no
// output or winding, but every height on its edge chains can affect rounding.
function retainRows(clip: DenseSweep, minima: Minimum[], range: MaskRange) {
  const heights = new Set<number>();
  const horizontal = new Map<number, number>();
  const kept = minima.filter((node) => {
    const x = node.LeftBound?.Bot.X;
    if (x === undefined || (x >= range.left && x <= range.right)) return true;
    heights.add(node.Y);
    for (let edge of [node.LeftBound, node.RightBound])
      for (; edge; edge = edge.NextInLML) heights.add(edge.Top.Y);
    const right = node.RightBound;
    if (right && right.Delta.Y === 0 && right.NextInLML)
      horizontal.set(node.Y, Math.max(horizontal.get(node.Y) ?? -Infinity, right.NextInLML.Top.Y));
    return false;
  });
  // A small reduction rarely pays for the extra scanline bookkeeping
  // or for a possible second pass over coincident crossings.
  if (!kept.length || kept.length * 8 > minima.length * 7) return { kept: minima };

  // Independent events cannot change the local order while the next local
  // pair is adjacent. If Clipper needs to exchange a nonadjacent pair, a
  // distant event might affect its choice. Repeat with all edges.
  const adjacent = clip.EdgesAdjacent;
  clip.EdgesAdjacent = (event) => {
    const ok = adjacent.call(clip, event);
    if (!ok) range.retry = true;
    return ok;
  };
  if (horizontal.size) {
    // At a minimum Clipper queues the row above a horizontal twice, first
    // at insertion and again after popping the next height. Only an immediate
    // successor can repeat. The second visit inserts no new minima.
    const pop = clip.PopScanbeam;
    let previous: number | undefined;
    let repeat: number | undefined;
    clip.PopScanbeam = (out) => {
      if (!pop.call(clip, out)) return false;
      if (out.v === repeat) clip.InsertScanbeam(out.v);
      repeat = out.v === previous ? undefined : horizontal.get(out.v);
      previous = out.v;
      return true;
    };
  }
  return { kept, heights };
}

// Clipper prepends new minima on ties. Inserting a stable low-to-high
// sequence gives it the exact same linked list without scanning the list
// from the front for every vertex.
function addDensePaths(
  engine: Clipper.Clipper,
  subject: Clipper.Paths,
  mask?: Clipper.Paths,
  range?: MaskRange,
) {
  const clip = engine as DenseSweep;
  const insert = clip.InsertLocalMinima;
  const minima: Minimum[] = [];
  clip.InsertLocalMinima = (node) => minima.push(node);
  try {
    // Collect both sets in one pass so equal-height clip edges still
    // precede subject edges after Clipper prepends each minimum.
    if (!addPaths(clip, subject, mask)) return false;
  } finally {
    clip.InsertLocalMinima = insert;
  }
  const { kept, heights } = range ? retainRows(clip, minima, range) : { kept: minima };
  kept.sort((a, b) => a.Y - b.Y);
  for (const node of kept) clip.InsertLocalMinima(node);
  if (kept.length < 128 && !heights) return true;

  // Reset walks those minima from high to low. Replay its row insertions
  // backwards, merging any heights from omitted components. Each insertion
  // is a prepend or a duplicate at the head.
  const reset = clip.Reset;
  clip.Reset = () => {
    const rows: number[] = [];
    const scan = clip.InsertScanbeam;
    clip.InsertScanbeam = (y) => rows.push(y);
    try {
      reset.call(clip);
    } finally {
      clip.InsertScanbeam = scan;
    }
    if (heights) {
      for (const y of heights) rows.push(y);
      rows.sort((a, b) => b - a);
    }
    for (let i = rows.length - 1; i >= 0; i--) clip.InsertScanbeam(rows[i]);
  };
  return true;
}

export type ClipOptions = { strictlySimple?: boolean; mode?: keyof typeof clipErrors };

/** Run one integer clip. Callers own the unit conversion and orientation. */
export function clipPaths(
  subject: Clipper.Paths,
  mask: Clipper.Paths,
  kind: Clipper.ClipType,
  { strictlySimple = false, mode }: ClipOptions = {},
): Clipper.ExPolygons {
  let range =
    mode === 'pour' && kind === Clipper.ClipType.ctDifference && !strictlySimple && !Clipper.use_xyz
      ? maskRange(subject, mask)
      : undefined;
  for (;;) {
    const engine = new Clipper.Clipper();
    const tree = new Clipper.PolyTree();
    engine.StrictlySimple = strictlySimple;
    const fill = Clipper.PolyFillType.pftNonZero;
    const added =
      range || (mode && layoutKernel)
        ? addDensePaths(engine, subject, mask, range)
        : addPaths(engine, subject, mask);
    if (mode === 'surface' || mode === 'saved') {
      // All paths can collapse on the integer grid. Once a path survives,
      // a failed clip must not be reported as a successful empty layer.
      if (!added) return [];
      indexSplitContours(engine);
    }
    if (mode) sweepPolygons(engine, tree, kind, fill, clipErrors[mode]);
    else engine.Execute(kind, tree, fill, fill);
    if (!range?.retry) return Clipper.JS.PolyTreeToExPolygons(tree);
    range = undefined;
  }
}

// Keep ClipperOffset's integer geometry and winding. Its internal union
// needs a private engine so it can also use the Rust crossing sweep.
export function offsetCopper(engine: Clipper.ClipperOffset, delta: number): Clipper.ExPolygons {
  const offset = engine as Clipper.ClipperOffset & {
    FixOrientations(): void;
    DoOffset(delta: number): void;
    m_destPolys: Clipper.Paths;
  };
  offset.FixOrientations();
  offset.DoOffset(delta);
  const clipper = new Clipper.Clipper();
  const tree = new Clipper.PolyTree();
  const paths = offset.m_destPolys;
  const shrink = delta < 0;
  if (shrink) {
    // Match the pinned engine's ten-unit exterior frame for inward offsets.
    const { left, right, top, bottom } = Clipper.JS.BoundsOfPaths(paths);
    paths.push([
      { X: left - 10, Y: bottom + 10 },
      { X: right + 10, Y: bottom + 10 },
      { X: right + 10, Y: top - 10 },
      { X: left - 10, Y: top - 10 },
    ]);
    clipper.ReverseSolution = true;
  }
  if (!addDensePaths(clipper, paths)) return [];
  sweepPolygons(
    clipper,
    tree,
    Clipper.ClipType.ctUnion,
    shrink ? Clipper.PolyFillType.pftNegative : Clipper.PolyFillType.pftPositive,
  );
  if (shrink && tree.ChildCount() !== 1) return [];
  // The pinned reader walks Childs() only. Start below the frame for an
  // inward offset so the parent and sibling links never need rewriting.
  const read = Clipper.JS.PolyTreeToExPolygons as (root: Clipper.PolyNode) => Clipper.ExPolygons;
  return read(shrink ? tree.Childs()[0] : tree);
}
