import Clipper from 'clipper-lib';
import { pcbGeometry } from './pcb-geometry-kernel';

// The pinned clipper-lib 6.4.2 exposes its integer scanbeam only on the
// engine. Keep these details here, on a private instance for one pour.
// Clipper still owns coordinates (including platform rounding), winding,
// same-height ordering, offsets and the final polygon tree.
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

export function sweepCopper(
  engine: Clipper.Clipper,
  tree: Clipper.PolyTree,
  kind: Clipper.ClipType,
  fill: Clipper.PolyFillType,
) {
  const kernel = pcbGeometry;
  if (!kernel) {
    engine.Execute(kind, tree, fill, fill);
    return;
  }
  const sweep = engine as Sweep;
  const ordinary = sweep.BuildIntersectList;
  const edges: Edge[] = [];
  const x: number[] = [];
  const ordinaryTop = sweep.ProcessEdgesAtTopOfScanbeam;
  const simple = !sweep.StrictlySimple && !Clipper.use_xyz;
  let active = 0;
  let ending: Edge | null = null;
  let failed = false;
  sweep.BuildIntersectList = (topY) => {
    // The dependency can catch an intersection error internally. Once a row
    // fails, no later successful row may turn its partial tree into a result.
    if (failed) throw new Error('Copper clipping did not complete.');
    let count = 0;
    let unique = simple;
    ending = null;
    let previous = -Infinity;
    let inverted = false;
    for (let edge = sweep.m_ActiveEdges; edge; edge = edge.NextInAEL) {
      if (edge.Top.Y === topY) {
        if (ending || !edge.NextInLML || edge.NextInLML.Delta.Y === 0) unique = false;
        ending = edge;
      }
      const at = TopX(edge, topY);
      if (at < previous) inverted = true;
      previous = at;
      edge.Curr.X = at;
      x[count] = at;
      edges[count++] = edge;
    }
    active = unique ? count : 0;
    if (!inverted) return;
    failed = true;
    const complete = kernel.crossings(x, count, (a, b) => {
      const left = edges[a],
        right = edges[b];
      const at = { X: 0, Y: 0 };
      sweep.IntersectPoint(left, right, at);
      if (at.Y < topY) {
        at.X = x[a];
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
    // Closed edges only change order at crossings. Their rounded top X is
    // already exact. With at most one non-horizontal promotion there is no
    // maximum, horizontal pass or second ending edge for a shared-top join.
    for (let i = 0; i < count; i++) edges[i].Curr.Y = topY;
    if (ending) {
      if (ending.OutIdx >= 0) sweep.AddOutPt(ending, ending.Top);
      sweep.UpdateEdgeIntoAEL(ending);
    }
  };
  if (!sweep.Execute(kind, tree, fill, fill) || failed)
    throw new Error('Copper clipping did not complete.');
}

// Offset.Execute normally creates a second, inaccessible Clipper for the
// positive union. Split only that step so it uses the same isolated sweep.
export function expandClearance(
  engine: Clipper.ClipperOffset,
  tree: Clipper.PolyTree,
  delta: number,
) {
  const offset = engine as Clipper.ClipperOffset & {
    FixOrientations(): void;
    DoOffset(delta: number): void;
    m_destPolys: Clipper.Paths;
  };
  offset.FixOrientations();
  offset.DoOffset(delta);
  const clipper = new Clipper.Clipper();
  if (!clipper.AddPaths(offset.m_destPolys, Clipper.PolyType.ptSubject, true)) return;
  sweepCopper(clipper, tree, Clipper.ClipType.ctUnion, Clipper.PolyFillType.pftPositive);
}
