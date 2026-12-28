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

// Splitting a doubled bridge can test many other contours against the same
// outer ring. Its links stay fixed only until this parent assignment returns.
// Clipper chooses the next point itself when a vertex is on the boundary.
function indexSplitContours(engine: Clipper.Clipper) {
  const kernel = layoutKernel;
  if (!kernel) return;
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
    return kernel.clipRing(coordinates);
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
  m_SortedEdges: Edge | null;
  ProcessEdgesAtTopOfScanbeam(y: number): void;
  AddOutPt(edge: Edge, at: Clipper.IntPoint): unknown;
  UpdateEdgeIntoAEL(edge: Edge): Edge;
};
const { TopX } = Clipper.Clipper as typeof Clipper.Clipper & { TopX(e: Edge, y: number): number };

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
  if (!kernel) {
    if (!engine.Execute(kind, tree, fill, fill)) throw new Error(failure);
    return;
  }
  const sweep = engine as Sweep;
  const ordinary = sweep.BuildIntersectList;
  const edges: Edge[] = [];
  const ordinaryTop = sweep.ProcessEdgesAtTopOfScanbeam;
  const simple = !sweep.StrictlySimple && !Clipper.use_xyz;
  let active = 0;
  const endings: Edge[] = [];
  let failed = false;
  sweep.BuildIntersectList = (topY) => {
    // The dependency can catch an intersection error internally. Once a row
    // fails, no later successful row may turn its partial tree into a result.
    if (failed) throw new Error(failure);
    let count = 0;
    let ordinaryRow = !simple;
    let endCount = 0;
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
      const at = TopX(edge, topY);
      if (at < previous) inverted = true;
      previous = at;
      edge.Curr.X = at;
      edges[count++] = edge;
    }
    active = ordinaryRow ? 0 : count;
    endings.length = endCount;
    if (!inverted) return;
    failed = true;
    const complete = kernel.crossings(edges, count, (a, b) => {
      const left = edges[a],
        right = edges[b];
      const at = { X: 0, Y: 0 };
      sweep.IntersectPoint(left, right, at);
      if (at.Y < topY) {
        at.X = left.Curr.X;
        at.Y = topY;
      }
      sweep.m_IntersectList.push({ Edge1: left, Edge2: right, Pt: at });
    });
    // Rust returns no pairs at all on scratch overflow. The original scan
    // can still process the complete row under the existing geometry limits.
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
    for (const ending of endings) {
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

type Minimum = { Y: number };
type DenseSweep = Clipper.Clipper & {
  InsertLocalMinima(node: Minimum): void;
  Reset(): void;
  InsertScanbeam(y: number): void;
};

// Clipper prepends new minima on ties. Inserting a stable low-to-high
// sequence gives it the exact same linked list without scanning the list
// from the front for every vertex. Only the initial rows are known here.
function addDensePaths(engine: Clipper.Clipper, subject: Clipper.Paths, mask?: Clipper.Paths) {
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
  minima.sort((a, b) => a.Y - b.Y);
  for (const node of minima) clip.InsertLocalMinima(node);
  if (minima.length < 128) return true;

  // Reset walks those minima from high to low. Replay its row insertions
  // backwards so each is a prepend or a duplicate at the head. All later
  // insertions during clipping still go directly through Clipper.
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
  const engine = new Clipper.Clipper();
  const tree = new Clipper.PolyTree();
  engine.StrictlySimple = strictlySimple;
  const fill = Clipper.PolyFillType.pftNonZero;
  const add = mode && layoutKernel ? addDensePaths : addPaths;
  const added = add(engine, subject, mask);
  if (mode === 'surface' || mode === 'saved') {
    // All paths can collapse on the integer grid. Once a path survives,
    // a failed clip must not be reported as a successful empty layer.
    if (!added) return [];
    indexSplitContours(engine);
  }
  if (mode) sweepPolygons(engine, tree, kind, fill, clipErrors[mode]);
  else engine.Execute(kind, tree, fill, fill);
  return Clipper.JS.PolyTreeToExPolygons(tree);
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
