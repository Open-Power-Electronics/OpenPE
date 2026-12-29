//! Flat preorder BVH for the Assembly Render ray loop. Keep the same bins,
//! strict cost comparison, primitive order and escape offsets as studioTree.
use super::{BINDING_BYTES, Face, Failure, MAX_INPUT, Vertex};

const MAX_NODES: usize = BINDING_BYTES / 32;

#[derive(Clone, Copy)]
struct Bounds {
    low: Vertex,
    high: Vertex,
}

impl Bounds {
    const EMPTY: Self = Self {
        low: [f32::INFINITY; 3],
        high: [f32::NEG_INFINITY; 3],
    };

    fn triangle(positions: &[Vertex], face: Face) -> Result<Self, Failure> {
        let vertex = |i: u32| positions.get(i as usize).ok_or(Failure::Bounds);
        let a = vertex(face[0])?;
        let b = vertex(face[1])?;
        let c = vertex(face[2])?;
        let mut bounds = Self::EMPTY;
        for axis in 0..3 {
            let (x, y, z) = (a[axis], b[axis], c[axis]);
            if !x.is_finite() || !y.is_finite() || !z.is_finite() {
                return Err(Failure::Bounds);
            }
            // All three values are finite. Use ordered comparisons so the
            // Wasm loop does not need NaN handling for every min and max.
            let (low, high) = if x < y { (x, y) } else { (y, x) };
            let low = f64::from(if z < low { z } else { low });
            let high = f64::from(if z > high { z } else { high });
            // Include points reconstructed from the rounded base and edges.
            let magnitude = if -low > high { -low } else { high };
            let margin = (magnitude + 1.0) / 4_194_304.0;
            bounds.low[axis] = (low - margin) as f32;
            bounds.high[axis] = (high + margin) as f32;
            if !bounds.low[axis].is_finite() || !bounds.high[axis].is_finite() {
                return Err(Failure::Bounds);
            }
        }
        Ok(bounds)
    }

    // Every non-empty bound has already passed the finite checks.
    fn include(&mut self, other: Self) {
        for i in 0..3 {
            if self.low[i] > other.low[i] {
                self.low[i] = other.low[i];
            }
            if self.high[i] < other.high[i] {
                self.high[i] = other.high[i];
            }
        }
    }

    fn center_twice(self, axis: usize) -> f64 {
        f64::from(self.low[axis]) + f64::from(self.high[axis])
    }

    fn area(self) -> f64 {
        let [x, y, z] = self.low.map(f64::from);
        let [u, v, w] = self.high.map(f64::from);
        // Keep the addition and subtraction order of the JS cost comparisons.
        (u - x) * (v - y) + (u - x + v - y) * (w - z)
    }

    fn node(self) -> [u32; 8] {
        let [x, y, z] = self.low.map(f32::to_bits);
        let [u, v, w] = self.high.map(f32::to_bits);
        [x, y, z, 0, u, v, w, 0]
    }
}

struct Triangle {
    bounds: Bounds,
    source: u32,
}

#[derive(Clone, Copy)]
struct Bin {
    bounds: Bounds,
    count: usize,
}

impl Bin {
    const EMPTY: Self = Self {
        bounds: Bounds::EMPTY,
        count: 0,
    };

    fn merge(&mut self, other: Self) -> f64 {
        self.bounds.include(other.bounds);
        self.count += other.count;
        self.count as f64 * self.bounds.area()
    }
}

struct Split {
    axis: usize,
    cut: f64,
}

fn split<const N: usize>(
    triangles: &[Triangle],
    min: [f64; 3],
    max: [f64; 3],
) -> Option<(Bounds, Split)> {
    let mut scales = [0.0; 3];
    for axis in 0..3 {
        let span = max[axis] - min[axis];
        if span > 0.0 {
            scales[axis] = N as f64 / span;
        }
    }

    // Load each triangle once for all three axes. Explicit calls let Wasm
    // use fixed offsets for each pair of centre coordinates.
    let mut axes = [[Bin::EMPTY; N]; 3];
    for triangle in triangles {
        let mut place = |axis: usize| {
            let scale = scales[axis];
            if scale == 0.0 {
                return;
            }
            let position = (triangle.bounds.center_twice(axis) - min[axis]) * scale;
            let bin = &mut axes[axis][(position as usize).min(N - 1)];
            bin.bounds.include(triangle.bounds);
            bin.count += 1;
        };
        place(0);
        place(1);
        place(2);
    }

    let mut bounds = Bounds::EMPTY;
    let mut best = None;
    let mut chosen = None;
    for axis in 0..3 {
        let scale = scales[axis];
        if scale == 0.0 {
            continue;
        }
        let bins = &axes[axis];
        let mut suffix = [0.0; N];
        let mut right = Bin::EMPTY;
        for i in (1..N).rev() {
            suffix[i] = right.merge(bins[i]);
        }
        // The suffix and bin zero on any active axis cover every triangle.
        // Recover the parent bounds once and keep the JS branch cost.
        let cost_limit = best.get_or_insert_with(|| {
            bounds = right.bounds;
            bounds.include(bins[0].bounds);
            bounds.area() * (triangles.len() as f64 - 0.8)
        });
        let mut left = Bin::EMPTY;
        for i in 1..N {
            let cost = left.merge(bins[i - 1]) + suffix[i];
            if cost < *cost_limit {
                *cost_limit = cost;
                chosen = Some(Split {
                    axis,
                    cut: min[axis] + i as f64 / scale,
                });
            }
        }
    }
    chosen.map(|split| (bounds, split))
}

fn partition(triangles: &mut [Triangle], split: Split) -> usize {
    let mut left = 0;
    let mut right = triangles.len();
    while left < right {
        if triangles[left].bounds.center_twice(split.axis) < split.cut {
            left += 1;
        } else {
            right -= 1;
            triangles.swap(left, right);
        }
    }
    left
}

fn choose_split(triangles: &[Triangle]) -> Option<(Bounds, Split)> {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for triangle in triangles.iter() {
        for axis in 0..3 {
            let value = triangle.bounds.center_twice(axis);
            if min[axis] > value {
                min[axis] = value;
            }
            if max[axis] < value {
                max[axis] = value;
            }
        }
    }
    if min == max {
        None
    } else if triangles.len() > 64 {
        split::<16>(triangles, min, max)
    } else {
        split::<6>(triangles, min, max)
    }
}

fn branch(
    nodes: &mut Vec<[u32; 8]>,
    triangles: &mut [Triangle],
    start: usize,
    depth: u8,
) -> Result<(), Failure> {
    let node = nodes.len();
    if node >= MAX_NODES {
        return Err(Failure::Nodes);
    }
    let count = triangles.len();
    if count > 3
        && depth < 48
        && let Some((bounds, split)) = choose_split(triangles)
    {
        let middle = partition(triangles, split);
        if middle > 0 && middle < count {
            nodes.push(bounds.node());
            let (left, right) = triangles.split_at_mut(middle);
            branch(nodes, left, start, depth + 1)?;
            branch(nodes, right, start + middle, depth + 1)?;
            nodes[node][3] = nodes.len() as u32;
            return Ok(());
        }
    }
    if count > 0xffff {
        return Err(Failure::Coincident);
    }
    let mut bounds = Bounds::EMPTY;
    for triangle in triangles.iter() {
        bounds.include(triangle.bounds);
    }
    let mut leaf = bounds.node();
    leaf[3] = start as u32;
    leaf[7] = count as u32;
    nodes.push(leaf);
    Ok(())
}

#[derive(Default)]
pub(super) struct Tree {
    pub nodes: Vec<[u32; 8]>,
    pub order: Vec<u32>,
}

pub(super) fn build(positions: &[Vertex], faces: &[Face]) -> Result<Tree, Failure> {
    if faces.is_empty() || faces.len().max(positions.len()) > MAX_INPUT {
        return Err(Failure::Invalid);
    }
    let mut triangles = Vec::with_capacity(faces.len());
    for (i, face) in faces.iter().enumerate() {
        triangles.push(Triangle {
            bounds: Bounds::triangle(positions, *face)?,
            source: i as u32,
        });
    }
    let mut nodes = Vec::with_capacity((2 * faces.len() - 1).min(MAX_NODES));
    branch(&mut nodes, &mut triangles, 0, 0)?;
    let order = triangles.iter().map(|t| t.source).collect();
    Ok(Tree { nodes, order })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sparse_bins_recover_parent_bounds_and_keep_the_first_tied_axis() {
        // Cross the 6-bin / 16-bin threshold with zero, one or two flat axes.
        for count in [64, 65] {
            for first in 0..3 {
                let mut expected = Bounds::EMPTY;
                let mut triangles = Vec::new();
                for source in 0..count {
                    let offset = if source % 2 == 0 { -16. } else { 8. };
                    let mut bounds = Bounds {
                        low: [-1.; 3],
                        high: [1.; 3],
                    };
                    for axis in first..3 {
                        bounds.low[axis] += offset;
                        bounds.high[axis] += offset;
                    }
                    expected.include(bounds);
                    triangles.push(Triangle { bounds, source });
                }
                let (bounds, split) = choose_split(&triangles).unwrap();
                assert_eq!(bounds.node(), expected.node());
                assert_eq!(split.axis, first);
                assert_eq!(
                    partition(&mut triangles, split),
                    (count as usize).div_ceil(2)
                );
            }
        }
    }

    #[test]
    fn branch_skips_both_leaves_and_preserves_coincident_faces() {
        let positions = [[0., 0., 1.], [1., 0., 1.], [0., 1., 1.], [9., 9., 1.]];
        let faces = [[0, 1, 2], [3; 3], [0, 1, 2], [3; 3]];
        let tree = build(&positions, &faces).unwrap();
        assert_eq!(tree.order, [0, 2, 3, 1]);
        assert_eq!(tree.nodes.len(), 3);
        assert_eq!(tree.nodes[0][3], 3);
        assert_eq!(tree.nodes[0][7], 0);
        for (i, leaf) in tree.nodes[1..].iter().enumerate() {
            assert_eq!(leaf[3], 2 * i as u32);
            assert_eq!(leaf[7], 2);
            assert!(f32::from_bits(leaf[2]) < 1.);
            assert!(f32::from_bits(leaf[6]) > 1.);
        }
    }

    #[test]
    fn invalid_or_overflowing_bounds_are_rejected() {
        assert!(matches!(build(&[], &[]), Err(Failure::Invalid)));
        assert!(matches!(build(&[], &[[0; 3]]), Err(Failure::Bounds)));
        for value in [f32::NAN, f32::INFINITY, f32::MAX, f32::MIN] {
            let positions = [[value, 1., 2.], [0.; 3]];
            assert!(matches!(
                build(&positions, &[[0, 1, 1]]),
                Err(Failure::Bounds)
            ));
            assert!(build(&positions, &[[1; 3]]).is_ok());
        }
    }

    #[test]
    fn reject_an_oversized_coincident_leaf_without_dropping_triangles() {
        let positions = [[0.; 3]];
        let mut faces = vec![[0; 3]; 65535];
        let tree = build(&positions, &faces).unwrap();
        assert_eq!(tree.nodes[0][7], 65535);
        assert_eq!(tree.order.len(), 65535);
        faces.push([0; 3]);
        assert!(matches!(
            build(&positions, &faces),
            Err(Failure::Coincident)
        ));
    }
}
