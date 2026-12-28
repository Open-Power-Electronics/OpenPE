//! Operations on the solver's closed polygon rings, in millimetres.
//! Preserve the clipping lattice, traversal order and the stored six-decimal bridge.
use super::{Failure, MAX_CONTOUR, Point, read_polygon, read_ring, valid_input};

const SCALE: f64 = 10_000.;
const RESOLUTION: f64 = 1. / SCALE;
const MAX_BRIDGE_WORK: usize = 3_000_000;

// Math.round chooses the higher integer on ties, including at negative X.
fn integer(v: f64) -> f64 {
    let v = v * SCALE;
    let low = v.floor();
    if v - low >= 0.5 { low + 1. } else { low }
}

fn positive(ring: &[Point]) -> bool {
    let mut previous = ring[ring.len() - 1].map(integer);
    let mut total = 0.;
    for &point in ring {
        let p = point.map(integer);
        total += (previous[0] + p[0]) * (previous[1] - p[1]);
        previous = p;
    }
    total <= 0.
}

// Equivalent to Number(x.toFixed(6)). Round the exact binary value to
// millionths before converting back. Multiplying in f64 first can turn a
// near tie into a tie. The input bound keeps the integer below 2^53.
fn bridge_x(x: f64) -> f64 {
    if x == 0. {
        return 0.;
    }
    let bits = x.abs().to_bits();
    let shift = 1075 - ((bits >> 52) as u32);
    if shift >= 128 {
        return 0.0_f64.copysign(x);
    }
    let significand = u128::from((bits & ((1u64 << 52) - 1)) | (1u64 << 52));
    let rounded = (significand * 1_000_000 + (1u128 << (shift - 1))) >> shift;
    (rounded as f64 / 1_000_000.).copysign(x)
}

fn join(mut rings: Vec<Vec<Point>>) -> Result<Vec<Point>, Failure> {
    let mut contour = std::mem::take(&mut rings[0]);
    if !positive(&contour) {
        contour.reverse();
    }
    let holes = &mut rings[1..];
    let mut vertices = contour.len();
    for hole in holes.iter_mut() {
        vertices += hole.len() + 2;
        if vertices > MAX_CONTOUR {
            return Err(Failure::Vertices);
        }
        if positive(hole) {
            hole.reverse();
        }
        let mut first = 0;
        for i in 1..hole.len() {
            if hole[i] < hole[first] {
                first = i;
            }
        }
        hole.rotate_left(first);
    }
    holes.sort_by(|a, b| a[0].partial_cmp(&b[0]).expect("finite coordinates"));
    let mut work = 0;
    for hole in holes {
        work += contour.len();
        if work > MAX_BRIDGE_WORK {
            return Err(Failure::Limit);
        }
        let h = hole[0];
        let mut x = f64::NEG_INFINITY;
        let mut bridge = None;
        for i in 0..contour.len() {
            let a = contour[i];
            let b = contour[(i + 1) % contour.len()];
            if (a[1] > h[1]) == (b[1] > h[1]) {
                continue;
            }
            let hit = a[0] + ((h[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
            if hit <= h[0] && hit > x {
                x = hit;
                bridge = Some(i);
            }
        }
        let mut i = bridge.ok_or(Failure::Topology)?;
        let at = [bridge_x(x), h[1]];
        if contour[i] != at {
            let next = (i + 1) % contour.len();
            if contour[next] == at {
                i = next;
            } else {
                vertices += 1;
                if vertices > MAX_CONTOUR {
                    return Err(Failure::Vertices);
                }
                i += 1;
                contour.insert(i, at);
            }
        }
        hole.push(h);
        hole.push(contour[i]);
        contour.splice(i + 1..i + 1, hole.drain(..));
    }
    Ok(contour)
}

pub(super) fn contour(input: &mut Vec<f64>) -> Result<(), Failure> {
    valid_input(input)?;
    let mut cursor = &input[..];
    let rings = read_polygon(&mut cursor)?;
    if !cursor.is_empty() {
        return Err(Failure::Invalid);
    }
    let result = join(rings)?;
    if result.len() > MAX_CONTOUR {
        return Err(Failure::Vertices);
    }
    *input = result.into_flattened();
    Ok(())
}

// The entire horizontal sweep matters even for obstacles at distant X.
// Exact offsets have already been applied. Only cull beyond the Y band.
// The same bounds pass also prunes undersized minimum-width cores.
pub(super) fn filter(
    mut input: &[f64],
    out: &mut Vec<i32>,
    min: f64,
    max: f64,
    thickness: f64,
) -> Result<(), Failure> {
    valid_input(input)?;
    if !min.is_finite() || !max.is_finite() || min > max || !thickness.is_finite() || thickness < 0.
    {
        return Err(Failure::Invalid);
    }
    while !input.is_empty() {
        let points = read_ring(&mut input)?;
        // The obstacle pass only needs a Y overlap. Once a vertex is in
        // range, or two vertices straddle the band, the rest cannot change
        // the answer. valid_input already checked the complete buffer.
        if thickness == 0. {
            let first = points[0][1];
            let keep = if first < min {
                points[1..].iter().any(|p| p[1] >= min)
            } else if first > max {
                points[1..].iter().any(|p| p[1] <= max)
            } else {
                true
            };
            out.push(i32::from(keep));
            continue;
        }
        let (mut x0, mut y0, mut x1, mut y1) = (
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        );
        for p in points {
            x0 = x0.min(p[0]);
            y0 = y0.min(p[1]);
            x1 = x1.max(p[0]);
            y1 = y1.max(p[1]);
        }
        out.push(i32::from(
            y1 >= min && y0 <= max && (x1 - x0).max(y1 - y0) + RESOLUTION >= thickness,
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn obstacle_scan_keeps_crossings_and_checks_the_full_input() {
        let mut out = vec![];
        for ys in [
            [-2., -1., 4.],
            [4., 3., -2.],
            [0., -3., -2.],
            [4., 2., 3.],
            [-1., -2., -3.],
        ] {
            filter(&[3., 1., ys[0], 2., ys[1], 3., ys[2]], &mut out, 0., 1., 0.).unwrap();
        }
        assert_eq!(out, [1, 1, 1, 0, 0]);
        assert_eq!(
            filter(&[3., 1., 0., 2., 1., f64::NAN, 4.], &mut out, 0., 1., 0.),
            Err(Failure::Invalid)
        );
    }

    #[test]
    fn keeps_vertical_scanlines_and_exact_thickness() {
        let row = [3., 555., -1., 555.5, 0., 556., -1.];
        let mut out = vec![];
        filter(&row, &mut out, 0., 5., 1.0001).unwrap();
        filter(&row, &mut out, 0.001, 5., 0.).unwrap();
        filter(&row, &mut out, 0., 5., 1.0002).unwrap();
        assert_eq!(out, [1, 0, 0]);
        assert_eq!(
            filter(&row[..5], &mut out, 0., 5., 0.),
            Err(Failure::Invalid)
        );
    }

    #[test]
    fn joins_drills_in_stable_order_and_rejects_missing_bridge() {
        let mut input = vec![
            2., 4., 0., 0., 4., 0., 4., 4., 0., 4., 4., 1., 1., 3., 1., 3., 3., 1., 3.,
        ];
        let mut outside = input.clone();
        outside[11] = -1.;
        assert_eq!(contour(&mut outside), Err(Failure::Topology));
        contour(&mut input).unwrap();
        assert_eq!(
            input,
            [
                0., 0., 4., 0., 4., 4., 0., 4., 0., 1., 1., 1., 1., 3., 3., 3., 3., 1., 1., 1., 0.,
                1.
            ]
        );
    }

    #[test]
    fn rounding_is_not_double_rounded() {
        assert_eq!(bridge_x(0.0000005), 0.);
        assert_eq!(bridge_x(-1.0078125), -1.007813);
        assert_eq!(bridge_x(123456.1234567), 123456.123457);
        assert_eq!(integer(-0.00005), 0.);
    }
}
