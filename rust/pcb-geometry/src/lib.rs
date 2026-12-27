//! Bounded KiCad S-expressions, PCB contacts and copper calculations.
//! The domain retains document interpretation, ownership and edit policy.

#![cfg(any(test, target_arch = "wasm32"))]

mod airwire;
mod drag;
mod fill;
mod outline;
mod sexpr;
mod sweep;

type Point = [f64; 2];
const MAX_WORDS: usize = 1_000_000;
const MAX_WORK: u32 = 2_000_000;

#[derive(Debug, PartialEq, Eq)]
#[repr(i32)]
enum Failure {
    Invalid = -1,
    Limit = -2,
    Bridge = -3,
    Vertices = -4,
}

fn charge(left: &mut u32, cost: u32) -> Result<(), Failure> {
    *left = left.checked_sub(cost).ok_or(Failure::Limit)?;
    Ok(())
}

fn crosses_ray([x, y]: Point, a: Point, b: Point) -> bool {
    (a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]
}

fn inside_ring(point: Point, ring: &[Point]) -> bool {
    let mut odd = false;
    let mut prev = ring[ring.len() - 1];
    for &a in ring {
        odd ^= crosses_ray(point, a, prev);
        prev = a;
    }
    odd
}

fn inside(point: Point, rings: &[&[Point]], left: &mut u32) -> Result<bool, Failure> {
    // Match the exact half-open crossing rule and short-circuit order.
    for (index, &ring) in rings.iter().enumerate() {
        charge(left, ring.len() as u32)?;
        if inside_ring(point, ring) != (index == 0) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn point_distance(p: Point, a: Point, b: Point) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let length = dx * dx + dy * dy;
    let t = if length == 0.0 {
        0.0
    } else {
        (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length).clamp(0.0, 1.0)
    };
    let x = p[0] - (a[0] + t * dx);
    let y = p[1] - (a[1] + t * dy);
    x * x + y * y
}

fn cross(a: Point, b: Point, p: Point) -> f64 {
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
}

// Match boundPCBTrackAnchor and trackTouchesAnchor. Keep the rounding margin
// outside the contact tolerance and charge every skipped edge on a miss.
struct Bounds {
    min: Point,
    max: Point,
    miss_work: u32,
}

impl Bounds {
    fn new(rings: &[&[Point]]) -> Self {
        let mut min = rings[0][0];
        let mut max = min;
        let mut miss_work = 2 * rings[0].len();
        for &ring in rings {
            miss_work += ring.len();
            for p in ring {
                for i in 0..2 {
                    min[i] = min[i].min(p[i]);
                    max[i] = max[i].max(p[i]);
                }
            }
        }
        Self {
            min,
            max,
            miss_work: miss_work as u32,
        }
    }

    fn overlaps(&self, track: &[f64; 5]) -> bool {
        let margin = track[4] / 2.0 + 0.000002;
        (0..2).all(|i| {
            track[i].min(track[i + 2]) <= self.max[i] + margin
                && self.min[i] <= track[i].max(track[i + 2]) + margin
        })
    }
}

fn touches(track: &[f64; 5], rings: &[&[Point]], left: &mut u32) -> Result<bool, Failure> {
    let [x1, y1, x2, y2, width] = *track;
    let (a, b) = ([x1, y1], [x2, y2]);
    let before = *left;
    if inside(a, rings, left)? {
        return Ok(true);
    }
    // Drag probes both ends with a point track. On a miss, the second
    // containment test would visit exactly the same rings in the same order.
    if a == b {
        charge(left, before - *left)?;
    } else if inside(b, rings, left)? {
        return Ok(true);
    }
    let radius = width / 2.0 + 0.000001;
    let threshold = radius * radius;
    for ring in rings {
        for (c, d) in ring.iter().zip(ring.iter().cycle().skip(1)) {
            charge(left, 1)?;
            if (cross(a, b, *c) * cross(a, b, *d) < 0.0
                && cross(*c, *d, a) * cross(*c, *d, b) < 0.0)
                || point_distance(a, *c, *d) <= threshold
                || point_distance(b, *c, *d) <= threshold
                || point_distance(*c, a, b) <= threshold
                || point_distance(*d, a, b) <= threshold
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn count(input: &mut &[f64]) -> Result<usize, Failure> {
    let (&n, rest) = input.split_first().ok_or(Failure::Invalid)?;
    if n < 1.0 || n > rest.len() as f64 || n.fract() != 0.0 {
        return Err(Failure::Invalid);
    }
    *input = rest;
    Ok(n as usize)
}

fn valid_input(input: &[f64]) -> Result<(), Failure> {
    if input.is_empty()
        || input.len() > MAX_WORDS
        || input.iter().any(|v| !v.is_finite() || v.abs() > 1e9)
    {
        return Err(Failure::Invalid);
    }
    Ok(())
}

fn read_ring<'a>(input: &mut &'a [f64]) -> Result<&'a [Point], Failure> {
    let count = count(input)?;
    if count < 3 || count > input.len() / 2 {
        return Err(Failure::Invalid);
    }
    let (points, tail) = input.split_at(count * 2);
    *input = tail;
    Ok(points.as_chunks::<2>().0)
}

// Contact tests borrow the packed coordinates. Only fill joining needs
// writable rings for reversing winding, rotating holes and inserting bridges.
fn read_polygon<'a, R: From<&'a [Point]>>(input: &mut &'a [f64]) -> Result<Vec<R>, Failure> {
    let n = count(input)?;
    (0..n).map(|_| read_ring(input).map(R::from)).collect()
}

// Each group packs a ring count, then (vertex count, x, y, ...) per ring,
// then a track count and (start x/y, end x/y, width) per track. The sign of
// each nonzero result records contact and its magnitude records charged work.
fn run(mut input: &[f64], mut left: u32, results: &mut Vec<i32>) -> Result<(), Failure> {
    results.clear();
    valid_input(input)?;
    if left > MAX_WORK {
        return Err(Failure::Invalid);
    }
    while !input.is_empty() {
        let rings = read_polygon(&mut input)?;
        let tracks = count(&mut input)?;
        if tracks > input.len() / 5 {
            return Err(Failure::Invalid);
        }
        let bounds = Bounds::new(&rings);
        for _ in 0..tracks {
            let (track, rest) = input.split_first_chunk::<5>().ok_or(Failure::Invalid)?;
            input = rest;
            if track[4] <= 0.0 {
                return Err(Failure::Invalid);
            }
            let before = left;
            let hit = if bounds.overlaps(track) {
                touches(track, &rings, &mut left)?
            } else {
                charge(&mut left, bounds.miss_work)?;
                false
            };
            let units = (before - left) as i32;
            results.push(if hit { units } else { -units });
        }
    }
    Ok(())
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Buffer {
        input: Vec<f64>,
        results: Vec<i32>,
        outline: Option<outline::Outline>,
    }

    thread_local! {
        static BUFFER: RefCell<Buffer> = RefCell::default();
    }

    // Only the owning module allocates storage. No host-provided address is
    // dereferenced. Reacquire memory views after either call can grow memory.
    #[unsafe(no_mangle)]
    pub extern "C" fn reserve(words: usize) -> *mut f64 {
        BUFFER.with_borrow_mut(|b| {
            b.results.clear();
            b.input.clear();
            if !(1..=MAX_WORDS).contains(&words) {
                return std::ptr::null_mut();
            }
            b.input.resize(words, 0.0);
            b.input.as_mut_ptr()
        })
    }

    impl Buffer {
        fn solve(
            &mut self,
            work: impl FnOnce(&[f64], &mut Vec<i32>) -> Result<(), Failure>,
        ) -> i32 {
            self.results.clear();
            match work(&self.input, &mut self.results) {
                Ok(()) => self.results.len() as i32,
                Err(error) => {
                    self.results.clear();
                    error as i32
                }
            }
        }
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn contacts(limit: u32) -> i32 {
        BUFFER.with_borrow_mut(|b| b.solve(|input, out| run(input, limit, out)))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn footprint_leads() -> i32 {
        BUFFER.with_borrow_mut(|b| b.solve(drag::leads))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn airwire_tree() -> i32 {
        BUFFER.with_borrow_mut(|b| b.solve(airwire::tree))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn prepare_outline() -> i32 {
        BUFFER.with_borrow_mut(|b| {
            b.outline = None;
            match outline::Outline::read(&b.input) {
                Ok(outline) => {
                    b.outline = Some(outline);
                    1
                }
                Err(error) => error as i32,
            }
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn check_outline(ax: f64, ay: f64, bx: f64, by: f64, margin: f64) -> i32 {
        BUFFER.with_borrow(|b| {
            b.outline
                .as_ref()
                .map_or(0, |outline| outline.check([ax, ay], [bx, by], margin))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn check_outline_region() -> i32 {
        BUFFER.with_borrow(|b| {
            b.outline
                .as_ref()
                .map_or(0, |outline| outline.check_region(&b.input))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn segment_distance(
        ax: f64,
        ay: f64,
        bx: f64,
        by: f64,
        cx: f64,
        cy: f64,
        dx: f64,
        dy: f64,
    ) -> f64 {
        drag::segment_distance([ax, ay], [bx, by], [cx, cy], [dx, dy])
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn filter_copper(min: f64, max: f64, thickness: f64) -> i32 {
        BUFFER.with_borrow_mut(|b| {
            b.solve(|input, out| fill::filter(input, out, min, max, thickness))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn sweep_crossings() -> i32 {
        BUFFER.with_borrow_mut(|b| b.solve(sweep::crossings))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn join_contour() -> i32 {
        BUFFER.with_borrow_mut(|b| {
            b.results.clear();
            match fill::contour(&mut b.input) {
                Ok(()) => b.input.len() as i32,
                Err(error) => {
                    b.input.clear();
                    error as i32
                }
            }
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn coordinates() -> *const f64 {
        BUFFER.with_borrow(|b| {
            if b.input.is_empty() {
                std::ptr::null()
            } else {
                b.input.as_ptr()
            }
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn output() -> *const i32 {
        BUFFER.with_borrow(|b| {
            if b.results.is_empty() {
                std::ptr::null()
            } else {
                b.results.as_ptr()
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square() -> &'static [Point] {
        &[[0., 0.], [4., 0.], [4., 4.], [0., 4.]]
    }

    #[test]
    fn short_circuit_and_edge_order() {
        let rings = [square()];
        let mut left = 4;
        assert_eq!(touches(&[1., 1., 8., 1., 0.2], &rings, &mut left), Ok(true));
        assert_eq!(left, 0);
        let mut left = 10;
        assert_eq!(
            touches(&[-1., 2., 5., 2., 0.1], &rings, &mut left),
            Ok(true)
        );
        assert_eq!(left, 0);
        let mut left = 11;
        assert_eq!(
            touches(&[-2., 2., -2., 2., 0.1], &rings, &mut left),
            Err(Failure::Limit)
        );
    }

    #[test]
    fn plated_drill_and_point_tracks() {
        let rings = [square(), &[[1., 1.], [3., 1.], [3., 3.], [1., 3.]]];
        let mut left = 24;
        assert_eq!(
            touches(&[2., 2., 2., 2., 0.2], &rings, &mut left),
            Ok(false)
        );
        assert_eq!(left, 0);
        let mut left = 21;
        assert_eq!(touches(&[2., 2., 2., 2., 2.], &rings, &mut left), Ok(true));
        assert_eq!(left, 0);
    }

    #[test]
    fn closed_edges_and_radius_tolerance() {
        let rings = [square()];
        let mut left = 100;
        for (x, expected) in [(-0.100001, true), (-0.1000011, false), (0., true)] {
            assert_eq!(
                touches(&[x, 2., x, 2., 0.2], &rings, &mut left),
                Ok(expected)
            );
        }
    }

    #[test]
    fn distant_tracks_pay_for_missed_holes_and_near_tangencies_use_exact_tests() {
        let rings = [square(), &[[1., 1.], [3., 1.], [3., 3.], [1., 3.]]];
        let bounds = Bounds::new(&rings);
        for track in [[8., 1., 6., 2., 0.2], [3., -2., 2., -4., 0.2]] {
            assert!(!bounds.overlaps(&track));
            let mut left = bounds.miss_work;
            assert_eq!(touches(&track, &rings, &mut left), Ok(false));
            assert_eq!(left, 0);
        }
        for (x, expected) in [(-0.100001, true), (-0.1000015, false)] {
            let track = [x, 2., x, 2., 0.2];
            assert!(bounds.overlaps(&track));
            let mut left = bounds.miss_work;
            assert_eq!(touches(&track, &rings, &mut left), Ok(expected));
        }
    }

    #[test]
    fn batches_preserve_order_and_reject_malformed_data() {
        let group = [
            1., 4., 0., 0., 4., 0., 4., 4., 0., 4., 2., 2., 2., 2., 2., 0.2, -1., 2., -1., 2., 0.2,
        ];
        let mut results = Vec::new();
        assert_eq!(run(&group.repeat(2), 32, &mut results), Ok(()));
        assert_eq!(results, [4, -12, 4, -12]);
        assert_eq!(run(&group, 15, &mut results), Err(Failure::Limit));
        for n in 0..group.len() {
            assert_eq!(
                run(&group[..n], MAX_WORK, &mut results),
                Err(Failure::Invalid)
            );
        }
        for (index, value) in [(0, 0.), (1, 2.), (2, f64::NAN), (10, 1.5), (15, -0.01)] {
            let mut bad = group;
            bad[index] = value;
            assert_eq!(run(&bad, MAX_WORK, &mut results), Err(Failure::Invalid));
        }
    }
}
