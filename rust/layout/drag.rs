use super::{
    Bounds, Failure, MAX_WORK, Point, charge, contacts::touches, count, cross, inside,
    point_distance, read_polygon,
};

// The caller selects unlocked tracks on the affected nets in board order.
// One group per net carries the original pad order and copper-layer masks.
struct Pad<'a> {
    layers: u32,
    rings: Vec<&'a [Point]>,
    bounds: Bounds,
}

fn layer(bits: f64) -> Result<u32, Failure> {
    let mask = bits as u32;
    if mask == 0 || f64::from(mask) != bits {
        return Err(Failure::Invalid);
    }
    Ok(mask)
}

fn attached(
    pads: &[Pad],
    track: &[f64; 5],
    layer: u32,
    end: usize,
    left: &mut u32,
) -> Result<i32, Failure> {
    let (x, y) = (track[end], track[end + 1]);
    let cap = [x, y, x, y, track[4]];
    for (index, pad) in pads.iter().enumerate() {
        charge(left, 1)?;
        if pad.layers & layer == 0 {
            continue;
        }
        if !pad.bounds.overlaps(&cap) {
            charge(left, pad.bounds.miss_work)?;
            // The centre is also outside the plated pad's outer contour.
            if pad.rings.len() > 1 {
                charge(left, pad.rings[0].len() as u32)?;
            }
            continue;
        }
        // A centre in a plated hole still anchors the trace if the trace
        // reaches the annulus. Preserve the order of the three exact tests.
        if touches(&cap, &pad.rings, left)?
            || (pad.rings.len() > 1
                && inside([x, y], &pad.rings[..1], left)?
                && touches(track, &pad.rings, left)?)
        {
            return Ok((index + 1) as i32);
        }
    }
    Ok(0)
}

// [group count, (pad count, (mask, polygon)... )..., track count,
// (zero-based group, layer bit, x1, y1, x2, y2, width)...].
// The result is the work charge followed by one-based pad pairs, zero for none.
pub(super) fn leads(mut input: &[f64], out: &mut Vec<i32>) -> Result<(), Failure> {
    if input.is_empty()
        || input.len() > super::MAX_WORDS
        || input
            .iter()
            .any(|x| !x.is_finite() || x.abs() > u32::MAX as f64)
    {
        return Err(Failure::Invalid);
    }
    let n = count(&mut input)?;
    let mut groups = Vec::new();
    let mut vertices = 0;
    for _ in 0..n {
        let count = count(&mut input)?;
        let mut pads = Vec::new();
        for _ in 0..count {
            let (&bits, tail) = input.split_first().ok_or(Failure::Invalid)?;
            input = tail;
            let layers = layer(bits)?;
            let rings: Vec<&[Point]> = read_polygon(&mut input)?;
            for ring in &rings {
                if ring.as_flattened().iter().any(|x| x.abs() > 1e9) {
                    return Err(Failure::Invalid);
                }
                vertices += ring.len();
            }
            if vertices > 120_000 {
                return Err(Failure::Limit);
            }
            pads.push(Pad {
                layers,
                bounds: Bounds::new(&rings),
                rings,
            });
        }
        groups.push(pads);
    }
    let count = count(&mut input)?;
    if count > 15_000 || input.len() != count * 7 {
        return Err(Failure::Invalid);
    }
    let mut left = MAX_WORK;
    out.push(0);
    for row in input.chunks_exact(7) {
        let group = row[0] as usize;
        let bit = layer(row[1])?;
        if group as f64 != row[0]
            || !bit.is_power_of_two()
            || row[6] <= 0.
            || row[2..].iter().any(|n| n.abs() > 1e9)
        {
            return Err(Failure::Invalid);
        }
        let track = row[2..].try_into().map_err(|_| Failure::Invalid)?;
        let pads = groups.get(group).ok_or(Failure::Invalid)?;
        for end in [0, 2] {
            out.push(attached(pads, track, bit, end, &mut left)?);
        }
    }
    out[0] = (MAX_WORK - left) as i32;
    Ok(())
}

pub(super) fn segment_distance(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> f64 {
    if cross(a, b, c) * cross(a, b, d) < 0. && cross(c, d, a) * cross(c, d, b) < 0. {
        return 0.;
    }
    point_distance(a, c, d)
        .min(point_distance(b, c, d))
        .min(point_distance(c, a, b))
        .min(point_distance(d, a, b))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layers_order_and_plated_drills() {
        let mut data = vec![1., 2.];
        for mask in [1., 2147483648.] {
            data.extend([
                mask, 2., 4., 0., 0., 4., 0., 4., 4., 0., 4., 4., 1., 1., 3., 1., 3., 3., 1., 3.,
            ]);
        }
        data.extend([
            2.,
            0.,
            2147483648.,
            2.,
            2.,
            6.,
            2.,
            0.2,
            0.,
            1.,
            2.,
            2.,
            2.,
            2.,
            0.2,
        ]);
        let mut out = vec![];
        leads(&data, &mut out).unwrap();
        // Includes a distant plated miss and a point track inside a drill.
        // Both must spend the same work as full containment and edge scans.
        assert_eq!(out, [174, 2, 0, 0, 0]);
        data[2] = 0.;
        assert_eq!(leads(&data, &mut vec![]), Err(Failure::Invalid));
    }

    #[test]
    fn finite_segments_and_point_tracks() {
        assert_eq!(
            segment_distance([1., 0.], [1., 1.], [0., 0.5], [2., 0.5]),
            0.
        );
        assert_eq!(segment_distance([1., 0.], [1., 0.], [2., 1.], [2., 1.]), 2.);
    }
}
