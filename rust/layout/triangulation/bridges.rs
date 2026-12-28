//! Hole ordering and bridges for the Earcut display path. See the parent
//! module and public/licenses/earcut.txt for attribution.
use super::{Failure, Point, Vertex, contains, remove, remove_flat, turn};

const NONE: usize = usize::MAX;

// Link the source indices in winding order, without reordering input
// coordinates. Earcut starts at the last linked outer vertex and takes the
// leftmost, then uppermost (minimum y), point of each hole.
fn ring(nodes: &mut Vec<Vertex>, points: &[Point], outer: bool) -> Result<usize, Failure> {
    if points.len() < 3 {
        return Err(Failure::Invalid);
    }
    let start = nodes.len();
    let end = start + points.len();
    let mut previous = points[points.len() - 1];
    let mut sum = 0.0;
    for &p in points {
        sum += (previous[0] - p[0]) * (p[1] + previous[1]);
        previous = p;
    }
    if sum == 0.0 {
        return Err(Failure::Topology);
    }
    let forward = (sum > 0.0) == outer;
    for &xy in points {
        let i = nodes.len();
        let lower = if i == start { end - 1 } else { i - 1 };
        let upper = if i + 1 == end { start } else { i + 1 };
        let (prev, next) = if forward {
            (lower, upper)
        } else {
            (upper, lower)
        };
        nodes.push(Vertex {
            xy,
            source: i as i32,
            prev,
            next,
            alive: true,
        });
    }
    let mut last = if forward { end - 1 } else { start };
    if nodes[last].xy == nodes[nodes[last].next].xy {
        let next = nodes[last].next;
        remove(nodes, last);
        last = next;
    }
    if nodes[last].next == nodes[last].prev {
        return Err(Failure::Topology);
    }
    if !outer {
        let mut i = nodes[last].next;
        let mut left = last;
        while i != last {
            if nodes[i].xy < nodes[left].xy {
                left = i;
            }
            i = nodes[i].next;
        }
        last = left;
    }
    Ok(last)
}

fn inside_corner(nodes: &[Vertex], i: usize, p: Point) -> bool {
    let v = nodes[i];
    let a = nodes[v.prev].xy;
    let c = nodes[v.next].xy;
    if turn(a, v.xy, c) > 0.0 {
        turn(v.xy, p, c) <= 0.0 && turn(v.xy, a, p) <= 0.0
    } else {
        turn(v.xy, p, a) > 0.0 || turn(v.xy, c, p) > 0.0
    }
}

fn narrower(nodes: &[Vertex], m: usize, i: usize) -> bool {
    let b = nodes[m];
    turn(nodes[b.prev].xy, b.xy, nodes[nodes[i].prev].xy) > 0.0
        && turn(nodes[nodes[i].next].xy, b.xy, nodes[b.next].xy) > 0.0
}

// A block describes consecutive outgoing edges of the current polygon.
// Skip whole intervals without changing the order at shared endpoints.
#[derive(Clone, Copy)]
struct Span {
    start: usize,
    after: usize,
    low: Point,
    high: Point,
}

#[derive(Default)]
struct Walk {
    owners: Vec<usize>,
    blocks: Vec<Span>,
}

impl Walk {
    fn invalidate(&mut self, i: usize) {
        if let Some(&block) = self.owners.get(i)
            && block != NONE
        {
            self.blocks[block].start = NONE;
        }
    }

    fn span(&mut self, nodes: &[Vertex], i: usize, stop: usize) -> Option<Span> {
        let mut block = self.owners[i];
        if block == NONE || self.blocks[block].start == NONE {
            if self.blocks.len() >= nodes.len() {
                return None;
            }
            block = self.blocks.len();
            let mut s = Span {
                start: i,
                after: i,
                low: nodes[i].xy,
                high: nodes[i].xy,
            };
            for _ in 0..32 {
                self.owners[s.after] = block;
                s.after = nodes[s.after].next;
                for axis in 0..2 {
                    let a = nodes[s.after].xy[axis];
                    if s.low[axis] > a {
                        s.low[axis] = a
                    }
                    if s.high[axis] < a {
                        s.high[axis] = a
                    }
                }
                let next = self.owners[s.after];
                if next == block || (next != NONE && self.blocks[next].start != NONE) {
                    break;
                }
            }
            self.blocks.push(s)
        }
        let s = self.blocks[block];
        (s.start == i && self.owners[stop] != block).then_some(s)
    }
}

// Cast a leftward ray from the leftmost hole point. When its closest
// intersection lies inside an edge, refine the endpoint inside that wedge.
fn bridge(nodes: &[Vertex], head: usize, h: Point, walk: &mut Walk) -> Result<usize, Failure> {
    let [x, y] = h;
    walk.owners.resize(nodes.len(), NONE);
    let mut right = f64::NEG_INFINITY;
    let mut best = NONE;
    let mut i = head;
    let mut visits = 2 * nodes.len() + 2;
    if nodes[i].xy == h {
        return Ok(i);
    }
    loop {
        visits = visits.checked_sub(1).ok_or(Failure::Topology)?;
        if let Some(s) = walk.span(nodes, i, head)
            && (s.low[1] > y || s.high[1] < y)
        {
            i = s.after;
            if i == head {
                break;
            }
            continue;
        }
        let a = nodes[i];
        let b = nodes[a.next];
        if b.xy == h {
            return Ok(a.next);
        }
        if a.xy[1] >= y && b.xy[1] <= y && a.xy[1] != b.xy[1] {
            let at = a.xy[0] + (y - a.xy[1]) * (b.xy[0] - a.xy[0]) / (b.xy[1] - a.xy[1]);
            if at <= x && at > right {
                right = at;
                best = if a.xy[0] < b.xy[0] { i } else { a.next };
                if at == x {
                    return Ok(best);
                }
            }
        }
        i = a.next;
        if i == head {
            break;
        }
    }
    if best == NONE {
        return Err(Failure::Topology);
    }
    let stop = best;
    let base = nodes[best].xy;
    let hit = [right, y];
    let (a, c) = if y < base[1] { (h, hit) } else { (hit, h) };
    let mut slope = f64::INFINITY;
    i = stop;
    loop {
        visits = visits.checked_sub(1).ok_or(Failure::Topology)?;
        if let Some(s) = walk.span(nodes, i, stop)
            && (s.low[0] >= x || s.high[0] < base[0])
        {
            i = s.after;
            if i == stop {
                break;
            }
            continue;
        }
        let p = nodes[i].xy;
        if p[0] >= base[0] && p[0] < x && contains(a, base, c, p) {
            let angle = (y - p[1]).abs() / (x - p[0]);
            let previous = nodes[best].xy[0];
            if inside_corner(nodes, i, h)
                && (angle < slope
                    || (angle == slope
                        && (p[0] > previous || (p[0] == previous && narrower(nodes, best, i)))))
            {
                slope = angle;
                best = i;
            }
        }
        i = nodes[i].next;
        if i == stop {
            break;
        }
    }
    Ok(best)
}

fn splice(
    nodes: &mut Vec<Vertex>,
    head: usize,
    hole: usize,
    walk: &mut Walk,
) -> Result<usize, Failure> {
    let m = bridge(nodes, head, nodes[hole].xy, walk)?;
    walk.invalidate(m);
    // Enter the hole at its leftmost corner. Two copies of the original
    // endpoints carry the return edge and keep the original vertex indices.
    let left = nodes.len();
    let right = left + 1;
    let before = nodes[hole].prev;
    let after = nodes[m].next;
    nodes.push(Vertex {
        prev: right,
        ..nodes[m]
    });
    nodes.push(Vertex {
        next: left,
        ..nodes[hole]
    });
    nodes[after].prev = left;
    nodes[before].next = right;
    nodes[m].next = hole;
    nodes[hole].prev = m;
    remove_flat(nodes, right, left, |p| walk.invalidate(p))?;

    let next = nodes[m].next;
    remove_flat(nodes, m, next, |p| walk.invalidate(p))
}

pub(super) fn connect(
    nodes: &mut Vec<Vertex>,
    points: &[Point],
    offsets: &[f64],
) -> Result<usize, Failure> {
    let mut queue = Vec::with_capacity(offsets.len());
    let mut head = 0;
    let mut start = 0;
    for end in offsets.iter().copied().chain([points.len() as f64]) {
        if end.fract() != 0.0 {
            return Err(Failure::Invalid);
        }
        let end = end as usize;
        let slice = points.get(start..end).ok_or(Failure::Invalid)?;
        let at = ring(nodes, slice, start == 0)?;
        if start == 0 {
            head = at
        } else {
            queue.push(at)
        }
        start = end;
    }
    queue.sort_by(|&a, &b| nodes[a].xy.partial_cmp(&nodes[b].xy).unwrap());
    // A shared start requires an additional angular tie-break in Earcut.
    for pair in queue.windows(2) {
        if nodes[pair[0]].xy == nodes[pair[1]].xy {
            return Err(Failure::Topology);
        }
    }
    let mut walk = Walk::default();
    for hole in queue {
        head = splice(nodes, head, hole, &mut walk)?;
    }
    Ok(head)
}
