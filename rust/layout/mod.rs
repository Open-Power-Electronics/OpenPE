//! Layout contacts, airwires, routing, copper fills and contour queries.
mod airwire;
mod contacts;
mod drag;
mod fill;
mod grid;
mod outline;
mod sweep;
mod triangulation;
#[cfg(target_arch = "wasm32")]
mod wasm;

type Point = [f64; 2];
const MAX_WORDS: usize = 1_000_000;
const MAX_CONTOUR: usize = 400_000;
const MAX_WORK: u32 = 2_000_000;

#[derive(Debug, PartialEq, Eq)]
#[repr(i32)]
enum Failure {
    Invalid = -1,
    Limit = -2,
    Topology = -3,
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
