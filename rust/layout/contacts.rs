//! Bounded track contacts for connected drag and offline batch comparisons.
use super::{
    Bounds, Failure, MAX_WORK, Point, charge, count, cross, inside, point_distance, read_polygon,
    valid_input,
};

pub(super) fn touches(
    track: &[f64; 5],
    rings: &[&[Point]],
    left: &mut u32,
) -> Result<bool, Failure> {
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

// Each group packs a ring count, then (vertex count, x, y, ...) per ring,
// then a track count and (start x/y, end x/y, width) per track. The sign of
// each nonzero result records contact and its magnitude records charged work.
pub(super) fn run(mut input: &[f64], mut left: u32, results: &mut Vec<i32>) -> Result<(), Failure> {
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
