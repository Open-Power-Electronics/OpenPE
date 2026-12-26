//! Router-only numeric snapshot. One ring span owns up to 16 consecutive
//! edges. Skipping a span preserves the same edge order and work charges.
use super::{
    Bounds, Failure, MAX_WORK, Point, crosses_ray, drag::segment_distance, inside_ring,
    read_polygon, read_ring, valid_input,
};

const SPAN: usize = 16;
const MAX_VERTICES: usize = 120_000;

struct Ring {
    closed: Vec<Point>,
    spans: Vec<Bounds>,
}

impl Ring {
    fn new(points: &[Point]) -> Self {
        let mut closed = Vec::with_capacity(points.len() + 1);
        closed.extend_from_slice(points);
        closed.push(points[0]);
        let spans = (0..points.len())
            .step_by(SPAN)
            .map(|i| Bounds::new(&[&closed[i..=(i + SPAN).min(points.len())]]))
            .collect();
        Self { closed, spans }
    }

    fn edges(&self) -> impl Iterator<Item = (&Bounds, &[Point])> {
        self.spans.iter().enumerate().map(|(i, bounds)| {
            let start = i * SPAN;
            let end = (start + SPAN + 1).min(self.closed.len());
            (bounds, &self.closed[start..end])
        })
    }

    fn contains(&self, point: Point, work: &mut i32) -> bool {
        *work += (self.closed.len() - 1) as i32;
        let mut odd = false;
        for (bounds, points) in self.edges() {
            if point[1] < bounds.min[1] || point[1] >= bounds.max[1] {
                continue;
            }
            for edge in points.windows(2) {
                // insideRing uses the current vertex and then its predecessor.
                odd ^= crosses_ray(point, edge[1], edge[0]);
            }
        }
        odd
    }
}

pub(super) struct Outline(Vec<Vec<Ring>>);

impl Outline {
    pub(super) fn read(mut input: &[f64]) -> Result<Self, Failure> {
        valid_input(input)?;
        let mut polygons = Vec::new();
        let mut vertices = 0;
        while !input.is_empty() {
            let mut rings = Vec::new();
            for points in read_polygon::<&[Point]>(&mut input)? {
                vertices += points.len();
                if vertices > MAX_VERTICES {
                    return Err(Failure::Limit);
                }
                rings.push(Ring::new(points));
            }
            polygons.push(rings);
        }
        Ok(Self(polygons))
    }

    fn inside(&self, point: Point, work: &mut i32) -> bool {
        self.0.iter().any(|rings| {
            rings
                .iter()
                .enumerate()
                .all(|(i, ring)| ring.contains(point, work) == (i == 0))
        })
    }

    // Positive for clear, negative for blocked. Magnitude is the exact number
    // of vertex and edge visits, at most three times MAX_VERTICES. Zero
    // signals invalid input and can never be the result of a valid query.
    pub(super) fn check(&self, a: Point, b: Point, margin: f64) -> i32 {
        if margin < 0.0 || valid_input(&[a[0], a[1], b[0], b[1], margin]).is_err() {
            return 0;
        }
        let mut work = 0;
        if !self.inside(a, &mut work) || !self.inside(b, &mut work) {
            return -work;
        }
        let min = [a[0].min(b[0]), a[1].min(b[1])];
        let max = [a[0].max(b[0]), a[1].max(b[1])];
        let reach = margin + 0.000002;
        let outside =
            |lo: Point, hi: Point| (0..2).any(|i| max[i] + reach < lo[i] || hi[i] + reach < min[i]);
        for ring in self.0.iter().flatten() {
            for (bounds, points) in ring.edges() {
                if outside(bounds.min, bounds.max) {
                    work += (points.len() - 1) as i32;
                    continue;
                }
                for edge in points.windows(2) {
                    work += 1;
                    let (c, d) = (edge[0], edge[1]);
                    let lo = [c[0].min(d[0]), c[1].min(d[1])];
                    let hi = [c[0].max(d[0]), c[1].max(d[1])];
                    if !outside(lo, hi) && segment_distance(a, b, c, d) < margin * margin {
                        return -work;
                    }
                }
            }
        }
        work
    }

    // A clear perimeter can still enclose an entire board cutout. Preserve
    // the original edge, start and end visit order. One past the local work
    // limit is sufficient for the caller to reject an over-budget result.
    pub(super) fn check_region(&self, mut input: &[f64]) -> i32 {
        if valid_input(input).is_err() {
            return 0;
        }
        let Ok(region) = read_ring(&mut input) else {
            return 0;
        };
        if !input.is_empty() {
            return 0;
        }
        let bounds = Bounds::new(&[region]);
        let cost = region.len() as u32;
        let mut work = 0;
        for ring in self.0.iter().flatten() {
            for (span, points) in ring.edges() {
                if (0..2).any(|i| {
                    span.max[i] + 0.000002 < bounds.min[i] || bounds.max[i] + 0.000002 < span.min[i]
                }) {
                    work += (points.len() as u32 - 1) * (1 + 2 * cost);
                    if work > MAX_WORK {
                        return MAX_WORK as i32 + 1;
                    }
                    continue;
                }
                for edge in points.windows(2) {
                    work += 1;
                    for &p in edge {
                        work += cost;
                        if work > MAX_WORK {
                            return MAX_WORK as i32 + 1;
                        }
                        if inside_ring(p, region) {
                            return -(work as i32);
                        }
                    }
                }
            }
        }
        work as i32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_circuit_holes_margins_and_multiple_islands() {
        let board = Outline::read(&[
            2., 4., 0., 0., 12., 0., 12., 12., 0., 12., 4., 4., 4., 8., 4., 8., 8., 4., 8., 1., 4.,
            20., 0., 22., 0., 22., 2., 20., 2.,
        ])
        .unwrap();
        assert_eq!(board.check([1., 1.], [3., 1.], 1.), 28);
        assert_eq!(board.check([1., 1.], [3., 1.], 1.000001), -17);
        assert_eq!(board.check([-1., 1.], [1., 1.], 0.1), -8);
        assert_eq!(board.check([1., 1.], [6., 6.], 0.1), -20);
        assert_eq!(board.check([6., 1.], [6., 9.], 0.1), -21);
        assert_eq!(board.check([21., 1.], [21., 1.], 0.5), 28);
        assert_eq!(board.check([21., 1.], [1., 1.], 0.1), -18);
        assert_eq!(board.check([1., 1.], [1., 1.], -0.1), 0);
        assert_eq!(board.check([1., f64::NAN], [1., 1.], 0.1), 0);
    }

    #[test]
    fn swept_region_detects_enclosed_cutouts_and_preserves_early_exit_work() {
        let board = Outline::read(&[
            2., 4., 0., 0., 12., 0., 12., 12., 0., 12., 4., 4., 4., 8., 4., 8., 8., 4., 8.,
        ])
        .unwrap();
        assert_eq!(
            board.check_region(&[4., 3., 3., 9., 3., 9., 9., 3., 9.]),
            -41
        );
        assert_eq!(
            board.check_region(&[4., 7., 3., 9., 3., 9., 5., 7., 5.]),
            -45
        );
        assert_eq!(board.check_region(&[3., 1., 1., 2., 1., 2., 2.]), 56);
        assert_eq!(board.check_region(&[3., 0., 0., 1., 1.]), 0);
        assert_eq!(board.check_region(&[3., 0., 0., 1., 1., 1., 0., 1.]), 0);
        let mut large = vec![130000.];
        large.resize(260001, 100.);
        assert_eq!(board.check_region(&large), MAX_WORK as i32 + 1);
    }

    #[test]
    fn invalid_or_oversized_input_never_prepares_a_partial_outline() {
        for data in [&[][..], &[1., 2., 0., 0., 1., 1.], &[1., 3., 0., 0.]] {
            assert!(matches!(Outline::read(data), Err(Failure::Invalid)));
        }
        let mut data = vec![1., (MAX_VERTICES + 1) as f64];
        data.resize(2 + 2 * (MAX_VERTICES + 1), 0.);
        assert!(matches!(Outline::read(&data), Err(Failure::Limit)));
    }
}
