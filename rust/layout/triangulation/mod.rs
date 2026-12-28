//! Display tessellation for clipped plane polygons. Ear selection, winding
//! and bridge order follow Mapbox Earcut 3.0.2 (ISC, copyright Mapbox 2024).
//! See public/licenses/earcut.txt. We keep indices in one contiguous arena,
//! query a grid of vertices and publish only completed triangles.
use super::{Failure, MAX_CONTOUR, Point, valid_input};

mod bridges;

// Limit this optional display pass separately from the native vertex limit.
// The caller retains the original renderer for more complex polygons.
const MAX_SEARCH: usize = 128_000_000;

#[derive(Clone, Copy)]
struct Vertex {
    xy: Point,
    source: i32,
    prev: usize,
    next: usize,
    alive: bool,
}

// Keep the subtraction order of the display implementation near collinear cuts.
fn turn(a: Point, b: Point, c: Point) -> f64 {
    (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
}

fn contains(a: Point, b: Point, c: Point, p: Point) -> bool {
    let side = |u: Point, v: Point| (u[0] - p[0]) * (v[1] - p[1]) >= (v[0] - p[0]) * (u[1] - p[1]);
    side(c, a) && side(a, b) && side(b, c)
}

fn remove(nodes: &mut [Vertex], i: usize) {
    let Vertex { prev, next, .. } = nodes[i];
    nodes[prev].next = next;
    nodes[next].prev = prev;
    nodes[i].alive = false;
}

// Drop adjacent duplicates and collinear points around a bridge. A removal
// reopens the preceding corner, so both outgoing edges lose their skip span.
fn remove_flat(
    nodes: &mut [Vertex],
    mut i: usize,
    mut stop: usize,
    mut changed: impl FnMut(usize),
) -> Result<usize, Failure> {
    // At most one loop plus two visits per removed vertex.
    for _ in 0..3 * nodes.len() {
        let Vertex { xy, prev, next, .. } = nodes[i];
        if prev == next {
            return Ok(i);
        }
        if turn(nodes[prev].xy, xy, nodes[next].xy) == 0.0 {
            changed(prev);
            changed(i);
            remove(nodes, i);
            i = prev;
            stop = i;
        } else {
            i = next;
            if i == stop {
                return Ok(stop);
            }
        }
    }
    Err(Failure::Topology)
}

// Candidate points for a convex ear lie in its bounding rectangle. A
// uniform grid is conservative, even for narrow or highly offset boards.
// Removing an ear takes one swap and updates only the moved slot.
struct Grid {
    low: Point,
    scale: Point,
    size: usize,
    cells: Vec<Vec<usize>>,
    slots: Vec<[usize; 2]>,
}

impl Grid {
    fn new(nodes: &[Vertex], outer: usize) -> Result<Self, Failure> {
        let size = (nodes.len() / 4).isqrt().clamp(8, 256);
        let mut low = [f64::INFINITY; 2];
        let mut high = [f64::NEG_INFINITY; 2];
        for v in &nodes[..outer] {
            for j in 0..2 {
                low[j] = low[j].min(v.xy[j]);
                high[j] = high[j].max(v.xy[j]);
            }
        }
        let scale = [0, 1].map(|j| size as f64 / (high[j] - low[j]).max(1e-10));
        let mut grid = Self {
            low,
            scale,
            size,
            cells: vec![vec![]; size * size],
            slots: vec![[0; 2]; nodes.len()],
        };
        for (i, v) in nodes.iter().enumerate() {
            if (0..2).any(|j| v.xy[j] < low[j] || v.xy[j] > high[j]) {
                return Err(Failure::Topology);
            }
            if v.alive {
                let [x, y] = grid.cell(v.xy);
                let cell = y * size + x;
                grid.slots[i] = [cell, grid.cells[cell].len()];
                grid.cells[cell].push(i);
            }
        }
        Ok(grid)
    }

    fn erase(&mut self, i: usize) {
        let [cell, slot] = self.slots[i];
        let entries = &mut self.cells[cell];
        entries.swap_remove(slot);
        if slot < entries.len() {
            self.slots[entries[slot]][1] = slot
        }
    }

    fn cell(&self, p: Point) -> [usize; 2] {
        [0, 1].map(|k| (((p[k] - self.low[k]) * self.scale[k]) as usize).min(self.size - 1))
    }

    fn ear(&self, nodes: &[Vertex], i: usize, work: &mut usize) -> Result<bool, Failure> {
        let Vertex {
            xy: b, prev, next, ..
        } = nodes[i];
        let a = nodes[prev].xy;
        let c = nodes[next].xy;
        if turn(a, b, c) <= 0.0 {
            return Ok(false);
        }
        let mut low = a;
        let mut high = a;
        for v in [b, c] {
            for j in 0..2 {
                if low[j] > v[j] {
                    low[j] = v[j]
                }
                if high[j] < v[j] {
                    high[j] = v[j]
                }
            }
        }
        let [x0, y0] = self.cell(low);
        let [x1, y1] = self.cell(high);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let bucket = &self.cells[y * self.size + x];
                *work = work.checked_sub(1 + bucket.len()).ok_or(Failure::Limit)?;
                for &j in bucket {
                    let v = nodes[j];
                    let p = v.xy;
                    if v.alive
                        && j != prev
                        && j != i
                        && j != next
                        && p[0] >= low[0]
                        && p[0] <= high[0]
                        && p[1] >= low[1]
                        && p[1] <= high[1]
                        && p != a
                        && contains(a, b, c, p)
                        && turn(nodes[v.prev].xy, p, nodes[v.next].xy) <= 0.0
                    {
                        return Ok(false);
                    }
                }
            }
        }
        Ok(true)
    }
}

// Input is packed XY coordinates followed by the starting vertex index
// of each hole. No renderer object or foreign address crosses the boundary.
pub(super) fn indices(data: &[f64], holes: usize, out: &mut Vec<i32>) -> Result<(), Failure> {
    valid_input(data)?;
    let last = data.len().checked_sub(holes).ok_or(Failure::Invalid)?;
    let (coords, offsets) = data.split_at(last);
    let (points, tail) = coords.as_chunks::<2>();
    if !tail.is_empty() || points.len() > MAX_CONTOUR || points.len() < 3 * (holes + 1) {
        return Err(Failure::Invalid);
    }
    let total = points.len() + 2 * holes;
    if holes > MAX_SEARCH / total {
        return Err(Failure::Limit);
    }
    let mut nodes = Vec::with_capacity(total);
    let mut head = bridges::connect(&mut nodes, points, offsets)?;
    let outer = offsets.first().map_or(points.len(), |&n| n as usize);
    let mut grid = Grid::new(&nodes, outer)?;
    out.reserve(3 * (total - 2));
    let mut stop = head;
    let mut filtered = false;
    let mut work = MAX_SEARCH;
    while nodes[head].prev != nodes[head].next {
        work = work.checked_sub(1).ok_or(Failure::Limit)?;
        if !nodes[head].alive || out.len() >= 3 * (total - 2) {
            return Err(Failure::Topology);
        }
        if grid.ear(&nodes, head, &mut work)? {
            let v = nodes[head];
            out.extend([nodes[v.prev].source, v.source, nodes[v.next].source]);
            grid.erase(head);
            remove(&mut nodes, head);
            // Advance past the adjacent vertex to keep the display order.
            head = nodes[v.next].next;
            stop = head;
        } else {
            head = nodes[head].next;
            if head == stop {
                // Full self-intersection repair stays with Earcut.
                if filtered {
                    return Err(Failure::Topology);
                }
                head = remove_flat(&mut nodes, head, head, |_| {})?;
                stop = head;
                filtered = true;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn triangulate(data: &[f64], holes: usize) -> Result<Vec<i32>, Failure> {
        let mut out = vec![];
        indices(data, holes, &mut out)?;
        Ok(out)
    }

    #[test]
    fn both_windings_keep_input_indices_and_skip_the_duplicate_endpoint() {
        let cw = [3., 3., 3., 5., 5., 5., 5., 3.];
        assert_eq!(triangulate(&cw, 0).unwrap(), [1, 0, 3, 3, 2, 1]);
        let closed = [0., 0., 3., 0., 3., 3., 0., 3., 0., 0.];
        assert_eq!(triangulate(&closed, 0).unwrap(), [3, 0, 1, 1, 2, 3]);
    }

    #[test]
    fn aligned_hole_bridges_keep_the_renderers_ear_order() {
        let data = [
            0., 0., 8., 0., 8., 8., 0., 8., 1., 1., 1., 3., 3., 3., 3., 1., 4., 1., 4., 3., 6., 3.,
            6., 1., 4., 8.,
        ];
        assert_eq!(
            triangulate(&data, 2).unwrap(),
            [
                7, 8, 9, 11, 4, 0, 3, 0, 4, 6, 7, 9, 11, 0, 1, 3, 4, 5, 10, 11, 1, 2, 3, 5, 10, 1,
                2, 2, 5, 6, 9, 10, 2, 2, 6, 9
            ]
        );
    }

    #[test]
    fn rejects_invalid_buffers_outside_holes_and_oversized_searches() {
        for (input, holes) in [
            (&[0., 1.][..], usize::MAX),
            (&[0., 1., 2., 3., 4., 5., 6.], 0),
            (&[0., 1., 2., 3., 4., f64::NAN], 0),
            (&[0., 0., 3., 0., 3., 3., 1., 1., 1., 2., 2., 1., 3.5], 1),
            (&[0., 0., 3., 0., 3., 3., 1., 1., 1., 2., 2., 1., 7.], 1),
        ] {
            assert_eq!(triangulate(input, holes), Err(Failure::Invalid))
        }
        let outside = [
            0., 0., 3., 0., 3., 3., 0., 3., -2., 1., -2., 2., -1., 1., 4.,
        ];
        assert_eq!(triangulate(&outside, 1), Err(Failure::Topology));
        assert_eq!(
            triangulate(&vec![0.; 7 * 6000 + 6], 6000),
            Err(Failure::Limit)
        );
    }
}
