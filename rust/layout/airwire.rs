use super::{Failure, MAX_WORK, Point, count, valid_input};

// Pending edges are private to the kernel. Widen indices only at the ABI.
const MAX_PADS: usize = 15_000;
const _: () = assert!(MAX_PADS <= u16::MAX as usize);

struct Island<'a> {
    first: usize,
    pads: &'a [Point],
    distance: f64,
    edge: [u16; 2],
}

impl Island<'_> {
    fn consider(&mut self, a: &Point, b: &Point, from: usize, to: usize) {
        let dx = a[0] - b[0];
        let dy = a[1] - b[1];
        let distance = dx * dx + dy * dy;
        if distance < self.distance {
            self.distance = distance;
            self.edge = [from as u16, to as u16];
        }
    }
}

// Each physical island supplies a count followed by its ordered pad centres.
// Return ordered pairs of indices into the flattened pads, never document IDs.
pub(super) fn tree(mut input: &[f64], out: &mut Vec<i32>) -> Result<(), Failure> {
    valid_input(input)?;
    let mut pending = Vec::new();
    let mut total = 0;
    let mut work = 0;
    while !input.is_empty() {
        let n = count(&mut input)?;
        if total + n > MAX_PADS {
            return Err(Failure::Limit);
        }
        work += total * n;
        if work > MAX_WORK as usize {
            return Err(Failure::Limit);
        }
        let (points, rest) = input.split_at_checked(2 * n).ok_or(Failure::Invalid)?;
        pending.push(Island {
            first: total,
            pads: points.as_chunks::<2>().0,
            distance: f64::INFINITY,
            edge: [0; 2],
        });
        total += n;
        input = rest;
    }

    // Prim's algorithm. Keep the first equal pad pair and choose equal-cost
    // islands by their original order, independent of swap_remove.
    let mut source = pending.swap_remove(0);
    while !pending.is_empty() {
        let mut best = f64::INFINITY;
        let mut first = usize::MAX;
        let mut next = 0;
        for (index, target) in pending.iter_mut().enumerate() {
            // Unrouted pads often stand alone. Avoid two nested loops for that pair.
            if let ([a], [b]) = (source.pads, target.pads) {
                target.consider(a, b, source.first, target.first);
            } else {
                for (i, a) in source.pads.iter().enumerate() {
                    for (j, b) in target.pads.iter().enumerate() {
                        target.consider(a, b, source.first + i, target.first + j);
                    }
                }
            }
            if target.distance < best || (target.distance == best && target.first < first) {
                best = target.distance;
                first = target.first;
                next = index;
            }
        }
        source = pending.swap_remove(next);
        out.extend_from_slice(&source.edge.map(i32::from));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn equal_distances_keep_island_and_pad_order() {
        let mut out = Vec::new();
        let input = [
            2., 0., 0., 0., 2., 2., 1., 0., 1., 2., 1., -1., 0., 1., 2., 0.,
        ];
        tree(&input, &mut out).unwrap();
        assert_eq!(out, [0, 2, 0, 4, 2, 5]);
    }

    #[test]
    fn last_allowed_pad_keeps_its_flat_index() {
        let last = MAX_PADS - 1;
        let mut input = vec![last as f64];
        for i in 0..last {
            input.extend_from_slice(&[i as f64, 0.]);
        }
        input.extend_from_slice(&[1., last as f64, 0.]);
        let mut out = Vec::new();
        tree(&input, &mut out).unwrap();
        assert_eq!(out, [last as i32 - 1, last as i32]);

        input.extend_from_slice(&[1., 0., 0.]);
        out.clear();
        assert_eq!(tree(&input, &mut out), Err(Failure::Limit));
        assert!(out.is_empty());
    }

    #[test]
    fn malformed_or_oversized_islands_publish_no_edges() {
        let mut out = Vec::new();
        for case in [
            &[][..],
            &[0.],
            &[1., 0.],
            &[1., 1., f64::NAN],
            &[1.5, 0., 1.],
        ] {
            assert_eq!(tree(case, &mut out), Err(Failure::Invalid));
        }
        assert_eq!(
            tree(&[1., 0., 0.].repeat(2001), &mut out),
            Err(Failure::Limit)
        );
        assert!(out.is_empty());
    }
}
