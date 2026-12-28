//! Ordered sheet-local contacts. Net ownership, cross-sheet links, tracing
//! and the final budget decision stay in the schematic compiler.
use index::Index;
use std::collections::HashMap;

mod index;

#[cfg(target_arch = "wasm32")]
mod wasm;

const MAX_WIRES: usize = 10_000;
const MAX_ANCHORS: usize = 30_000;
const MAX_WORK: u32 = 10_000_000;
const TOLERANCE: f64 = 0.00005;

type Point = [f64; 2];

// Equality of Number.toFixed(4) strings, including "-0.0000" for negatives
// that round to zero, but "0.0000" for -0 itself. Multiplication in f64
// can turn a value just below a decimal tie into a tie. Instead multiply
// the 53-bit significand by 625 (10^4 / 2^4) and round the integer once.
fn coordinate(value: f64) -> i64 {
    let bits = value.abs().to_bits();
    let shift = 1023 + 52 - 4 - (bits >> 52);
    let units = if shift >= 64 {
        0
    } else {
        let significand = (bits & ((1 << 52) - 1)) | (1 << 52);
        ((significand * 625 + (1 << (shift - 1))) >> shift) as i64
    };
    if value < 0.0 { !units } else { units }
}

struct Segment {
    start: Point,
    delta: Point,
    length: f64,
    min: Point,
    max: Point,
}

impl Segment {
    fn new([ax, ay, bx, by, length]: [f64; 5]) -> Self {
        Self {
            start: [ax, ay],
            delta: [bx - ax, by - ay],
            length,
            min: [ax.min(bx) - TOLERANCE, ay.min(by) - TOLERANCE],
            max: [ax.max(bx) + TOLERANCE, ay.max(by) + TOLERANCE],
        }
    }

    fn touches(&self, [x, y]: Point) -> bool {
        x >= self.min[0]
            && x <= self.max[0]
            && y >= self.min[1]
            && y <= self.max[1]
            && self.length > 0.0
            && ((x - self.start[0]) * self.delta[1] - (y - self.start[1]) * self.delta[0]).abs()
                / self.length
                < TOLERANCE
    }
}

// One row per visited anchor: previous anchor + 1 (zero for none),
// candidate count, hit count, then zero-based wire indices. A final row
// that exceeds the budget records the charge without doing its tests.
// The caller can replay earlier joins, traces and failures in order.
fn contacts(
    input: &[f64],
    wires: usize,
    unique: bool,
    mut remaining: u32,
    result: &mut Vec<u16>,
) -> Option<()> {
    if wires > MAX_WIRES || remaining > MAX_WORK {
        return None;
    }
    let (lines, anchors) = input.split_at_checked(5 * wires)?;
    let (points, tail) = anchors.as_chunks::<2>();
    if !tail.is_empty()
        || !(1..=MAX_ANCHORS).contains(&points.len())
        || points.iter().flatten().any(|v| !valid(*v))
    {
        return None;
    }
    let mut segments = Vec::with_capacity(wires);
    for line in lines.as_chunks::<5>().0 {
        if line[..4].iter().any(|&v| !valid(v)) || !line[4].is_finite() || line[4] < 0.0 {
            return None;
        }
        segments.push(Segment::new(*line));
    }
    let index = Index::build(points, &segments);
    let mut seen = HashMap::with_capacity(points.len());
    result.reserve(4 * points.len());
    for (i, &point) in points.iter().enumerate() {
        let entry = seen.entry(point.map(coordinate)).or_insert(0_u16);
        let previous = *entry;
        result.push(previous);
        if unique && previous != 0 {
            result.extend([0, 0]);
            continue;
        }
        *entry = i as u16 + 1;
        let (mut local, mut long) = index.candidates(i);
        let charge = (local.len() + long.len()) as u32;
        result.extend([charge as u16, 0]);
        let Some(left) = remaining.checked_sub(charge) else {
            break;
        };
        remaining = left;
        let start = result.len();
        // Local and long wires are disjoint, both in original wire order.
        let mut check = |wire: u16| {
            if segments[wire as usize].touches(point) {
                result.push(wire);
            }
        };
        while !local.is_empty() && !long.is_empty() {
            if local[0] < long[0] {
                check(*local.split_off_first()?);
            } else {
                check(*long.split_off_first()?);
            }
        }
        for &wire in local {
            check(wire);
        }
        for &wire in long {
            check(wire);
        }
        result[start - 1] = (result.len() - start) as u16;
    }
    Some(())
}

fn valid(value: f64) -> bool {
    value.is_finite() && value.abs() <= 1e9
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decimal_keys_match_signed_fixed_point_rounding() {
        assert_eq!(coordinate(-0.0), coordinate(0.0));
        assert_ne!(coordinate(-0.00001), coordinate(0.00001));
        assert_eq!(coordinate(0.00005), 1);
        assert_eq!(coordinate(0.00015), 1);
        assert_eq!(coordinate(0.03125), 313);
        assert_eq!(coordinate(0.03125_f64.next_down()), 312);
        assert_eq!(coordinate(-0.03125), !313);
        assert_eq!(coordinate(-f64::MIN_POSITIVE), !0);
        assert_eq!(coordinate(1e9), 10_000_000_000_000);
    }

    #[test]
    fn wire_order_spans_duplicates_and_exact_test_costs() {
        let input = [
            -3000., 0., 3000., 0., 6000., 0., -1., 0., 1., 2., -3000., 0., 3000., 0., 6000., 0.,
            0., 0., 0., 0., 0., 0., 0., 0., 0., 0.,
        ];
        let run = |unique, remaining| {
            let mut rows = vec![];
            contacts(&input, 4, unique, remaining, &mut rows).unwrap();
            rows
        };
        assert_eq!(
            run(false, 12),
            [0, 4, 3, 0, 1, 2, 1, 4, 3, 0, 1, 2, 2, 4, 3, 0, 1, 2]
        );
        assert_eq!(run(true, 4), [0, 4, 3, 0, 1, 2, 1, 0, 0, 1, 0, 0]);
        assert_eq!(run(false, 7), [0, 4, 3, 0, 1, 2, 1, 4, 0]);
    }

    #[test]
    fn dense_and_sparse_pages_preserve_long_span_charges_and_wire_order() {
        let segments = [
            [-4000., 10., 4000., 10., 8000.],
            [0., 10., 30., 10., 30.],
            [-1e9, -200., 1e9, -200., 2e9],
            [1., 10., 8., 10., 7.],
            [700., 700., 710., 700., 10.],
        ];
        // The last anchor changes the cell envelope, never the contacts.
        // Both long wires count even when the second one lies off the page.
        for far in [[46., 25.], [1e9, -1e9], [-1e9, 1e9]] {
            let input = [segments.as_flattened(), &[5., 10., 5., 10., 22., 10.], &far].concat();
            let mut rows = vec![];
            contacts(&input, segments.len(), false, 13, &mut rows).unwrap();
            assert_eq!(
                rows,
                [0, 4, 3, 0, 1, 3, 1, 4, 3, 0, 1, 3, 0, 3, 2, 0, 1, 0, 2, 0]
            );
        }
    }

    #[test]
    fn points_without_wires_still_join_at_the_same_coordinate() {
        let mut rows = vec![];
        contacts(&[0., 1., 0.00001, 1., 0., 1.], 0, false, 0, &mut rows).unwrap();
        assert_eq!(rows, [0, 0, 0, 1, 0, 0, 2, 0, 0]);
    }

    #[test]
    fn contact_boundary_is_strict_and_endpoints_have_a_margin() {
        let segment = Segment::new([0., 0., 1., 0., 1.]);
        assert!(segment.touches([-TOLERANCE, 0.]));
        assert!(segment.touches([0.5, TOLERANCE.next_down()]));
        assert!(!segment.touches([0.5, TOLERANCE]));
        assert!(!segment.touches([1. + 2. * TOLERANCE, 0.]));
    }

    #[test]
    fn reject_invalid_ranges_before_indexing() {
        for (data, wires) in [
            (&[0., 1.][..], MAX_WIRES + 1),
            (&[0., 1.], 1),
            (&[1.], 0),
            (&[f64::NAN, 1.], 0),
            (&[1e18, 1.], 0),
            (&[0., 0., 1., 0., -1., 0., 0.], 1),
        ] {
            assert!(contacts(data, wires, false, 1, &mut vec![]).is_none());
        }
    }
}
