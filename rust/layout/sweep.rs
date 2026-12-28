//! Adjacent crossings of edges in a single integer scanbeam. Return original
//! edge indices. Equal X coordinates must never cross. Emit in left-to-right
//! pass order because equal-height intersections are processed in that order.
use super::{Failure, MAX_WORDS, grid};

fn emit(a: usize, b: usize, out: &mut Vec<i32>) -> Result<(), Failure> {
    if out.len() >= MAX_WORDS {
        return Err(Failure::Limit);
    }
    out.push(a as i32);
    out.push(b as i32);
    Ok(())
}

pub(super) fn crossings(x: &[f64], out: &mut Vec<i32>) -> Result<(), Failure> {
    if x.len() < 2 || x.len() > MAX_WORDS || !x.iter().copied().all(grid::coordinate) {
        return Err(Failure::Invalid);
    }
    // Carry the largest X through the first pass. Only a smaller right
    // edge can land to the left of the preceding output. If none does,
    // the row is sorted and needs no permutation buffer.
    let mut leader = 0;
    let mut previous = f64::NEG_INFINITY;
    let mut first_descent = None;
    for b in 1..x.len() {
        if x[leader] > x[b] {
            if first_descent.is_none() && previous > x[b] {
                first_descent = Some(out.len());
            }
            emit(leader, b, out)?;
            previous = x[b];
        } else {
            previous = x[leader];
            leader = b;
        }
    }
    let Some(mut start) = first_descent else {
        return Ok(());
    };

    // Right indices in the first pass are untouched until visited. Replay
    // each recorded exchange at its original adjacent positions.
    let mut order: Vec<usize> = (0..x.len()).collect();
    for pair in out.chunks_exact(2) {
        let i = pair[1] as usize;
        order.swap(i - 1, i);
    }
    // Each pass compares an edge to the maximum of its left prefix. It
    // moves left once or has no larger predecessor left to cross, ever.
    // After p passes, candidates for the next pass are therefore exactly
    // the previous right-hand indices minus p, already in scan order.
    // The second pass skips the sorted prefix. Only the first descent is
    // tested twice, so there are at most x.len() + out.len()/2 comparisons.
    let mut pass = 1;
    while start < out.len() {
        let end = out.len();
        for right in (start + 1..end).step_by(2) {
            let i = out[right] as usize - pass;
            if i > 0 {
                let a = order[i - 1];
                let b = order[i];
                if x[a] > x[b] {
                    emit(a, b, out)?;
                    order.swap(i - 1, i);
                }
            }
        }
        start = end;
        pass += 1;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defer_permutation_until_a_second_pass_is_needed() {
        let mut out = vec![];
        crossings(&[2., 0., 1., 3., 2., 4., 3.], &mut out).unwrap();
        assert_eq!(out, [0, 1, 0, 2, 3, 4, 5, 6]);
        out.clear();
        // The last edge crosses both tied sevens, rightmost first.
        crossings(&[1., 0., 3., 2., 5., 4., 7., 7., 6.], &mut out).unwrap();
        assert_eq!(out, [0, 1, 2, 3, 4, 5, 7, 8, 6, 8]);
        out.clear();
        crossings(&[3., 1., 4., 2., 3., 1.], &mut out).unwrap();
        assert_eq!(out, [0, 1, 2, 3, 2, 4, 2, 5, 0, 3, 4, 5, 0, 5, 3, 5]);
    }

    #[test]
    fn exact_crossing_order_even_at_ties() {
        let mut out = vec![];
        crossings(&[0., 4., 4., 2., 3., 1., 5.], &mut out).unwrap();
        assert_eq!(out, [2, 3, 2, 4, 2, 5, 1, 3, 1, 4, 1, 5, 4, 5, 3, 5]);
        out.clear();
        crossings(&[-1., -1., 0., 3.], &mut out).unwrap();
        assert!(out.is_empty());
        assert_eq!(crossings(&[0., f64::NAN], &mut out), Err(Failure::Invalid));
        assert_eq!(crossings(&[1., 0.5], &mut out), Err(Failure::Invalid));
        let reversed: Vec<_> = (0..1001).rev().map(f64::from).collect();
        assert_eq!(crossings(&reversed, &mut out), Err(Failure::Limit));
    }
}
