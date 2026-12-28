//! Integer coordinates used by the pinned clipping engine. Its boundary
//! classification differs from the half-open ray for floating-point PCB data.
use super::{Failure, MAX_WORDS, Point};

pub(super) fn coordinate(value: f64) -> bool {
    value.abs() <= 4_503_599_627_370_495.0 && value.fract() == 0.0
}

const BLOCK: usize = 32;

struct Span {
    right: f64,
    top: f64,
    bottom: f64,
}

/// Bounds for one closed ring in the current scratch input. Every block
/// includes its incoming edge, including the last-to-first edge of the ring.
#[derive(Default)]
pub(super) struct Ring {
    spans: Vec<Span>,
}

impl Ring {
    pub(super) fn clear(&mut self) {
        self.spans.clear();
    }

    pub(super) fn prepare(&mut self, data: &[f64]) -> Result<(), Failure> {
        self.clear();
        let (points, extra) = data.as_chunks::<2>();
        if !extra.is_empty() || points.len() < 3 || data.len() > MAX_WORDS {
            return Err(Failure::Invalid);
        }
        let mut previous = points[points.len() - 1];
        for block in points.chunks(BLOCK) {
            let [mut right, mut top] = previous;
            let mut bottom = top;
            for &[x, y] in block {
                // Validate while building bounds. A late failure must not
                // leave any earlier block available to the next query.
                if !coordinate(x) || !coordinate(y) {
                    self.clear();
                    return Err(Failure::Invalid);
                }
                right = right.max(x);
                top = top.min(y);
                bottom = bottom.max(y);
            }
            self.spans.push(Span { right, top, bottom });
            previous = block[block.len() - 1];
        }
        Ok(())
    }

    /// Return Clipper's three states: -1 on an edge, 0 outside, 1 inside.
    pub(super) fn locate(&self, data: &[f64], [x, y]: Point) -> Result<i32, Failure> {
        let (points, extra) = data.as_chunks::<2>();
        if self.spans.is_empty()
            || points.len().div_ceil(BLOCK) != self.spans.len()
            || !extra.is_empty()
            || !coordinate(x)
            || !coordinate(y)
        {
            return Err(Failure::Invalid);
        }
        let mut parity = 0;
        let mut previous = points[points.len() - 1];
        for (block, span) in points.chunks(BLOCK).zip(&self.spans) {
            let [mut ax, mut ay] = previous;
            previous = block[block.len() - 1];
            if x > span.right || y < span.top || y > span.bottom {
                continue;
            }
            for &[bx, by] in block {
                if by == y && (bx == x || (ay == y && (bx > x) == (ax < x))) {
                    return Ok(-1);
                }
                if (ay < y) != (by < y) {
                    if ax >= x && bx > x {
                        parity ^= 1;
                    } else if ax >= x || bx > x {
                        // Keep the order of the two products. Large integer
                        // coordinates can have inexact products in binary64.
                        let cross = (ax - x) * (by - y) - (bx - x) * (ay - y);
                        if cross == 0.0 {
                            return Ok(-1);
                        }
                        if (cross > 0.0) == (by > ay) {
                            parity ^= 1;
                        }
                    }
                }
                ax = bx;
                ay = by;
            }
        }
        Ok(parity)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boundary_across_blocks_and_closing_edge() {
        let mut ring = Ring::default();
        let mut points = Vec::new();
        for x in 0..BLOCK {
            points.extend([x as f64, 0.0]);
        }
        let last = (BLOCK - 1) as f64;
        points.extend([last, 10.0, 0.0, 10.0]);
        ring.prepare(&points).unwrap();
        for p in [[last, 3.], [0., 4.], [6., 10.], [0., 0.], [last, 0.]] {
            assert_eq!(ring.locate(&points, p), Ok(-1));
        }
        assert_eq!(ring.locate(&points, [2., 3.]), Ok(1));
        assert_eq!(ring.locate(&points, [-1., 3.]), Ok(0));
        assert_eq!(ring.locate(&points, [last + 1., 3.]), Ok(0));
    }

    #[test]
    fn invalid_grid_cannot_reuse_a_previous_ring() {
        let mut ring = Ring::default();
        let mut data = [0., 0., 3., 0., 0., 3.];
        ring.prepare(&data).unwrap();
        assert_eq!(ring.locate(&data, [1., 2.]), Ok(-1));
        assert_eq!(ring.locate(&data, [1.5, 1.]), Err(Failure::Invalid));
        for n in [0, 2, 4, 5] {
            assert_eq!(ring.prepare(&data[..n]), Err(Failure::Invalid));
            assert_eq!(ring.locate(&data, [1., 1.]), Err(Failure::Invalid));
        }
        for x in [0.25, f64::NAN, f64::INFINITY, 4_503_599_627_370_496.] {
            data[0] = x;
            assert_eq!(ring.prepare(&data), Err(Failure::Invalid));
        }
        let mut late = [0.; 4 * BLOCK];
        late[2 * BLOCK + 1] = f64::NAN;
        assert_eq!(ring.prepare(&late), Err(Failure::Invalid));
        assert!(ring.spans.is_empty());
        data[0] = 0.;
        ring.prepare(&data).unwrap();
        assert_eq!(ring.locate(&data, [1., 1.]), Ok(1));
    }
}
