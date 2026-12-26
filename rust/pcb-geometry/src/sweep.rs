//! Adjacent crossings of edges in a single integer scanbeam. Return original
//! edge indices. Equal X coordinates must never cross. Emit in left-to-right
//! pass order because equal-height intersections are processed in that order.
use super::{Failure, MAX_WORDS};

pub(super) fn crossings(x: &[f64], out: &mut Vec<i32>) -> Result<(), Failure> {
    if x.len() < 2
        || x.len() > MAX_WORDS
        || x.iter()
            .any(|v| !v.is_finite() || v.fract() != 0. || v.abs() > 4_503_599_627_370_495.)
    {
        return Err(Failure::Invalid);
    }
    let mut order: Vec<usize> = (0..x.len()).collect();
    let mut compare = |i: usize, out: &mut Vec<i32>| {
        let a = order[i - 1];
        let b = order[i];
        if x[a] > x[b] {
            if out.len() >= MAX_WORDS {
                return Err(Failure::Limit);
            }
            out.push(a as i32);
            out.push(b as i32);
            order.swap(i - 1, i);
        }
        Ok(())
    };
    for i in 1..x.len() {
        compare(i, out)?;
    }
    // Each pass compares an edge to the maximum of its left prefix. It
    // moves left once or has no larger predecessor left to cross, ever.
    // After p passes, candidates for the next pass are therefore exactly
    // the previous right-hand indices minus p, already in scan order.
    // This costs at most one comparison per edge plus one per emitted pair.
    let mut start = 0;
    let mut pass = 1;
    while start < out.len() {
        let end = out.len();
        for right in (start + 1..end).step_by(2) {
            let i = out[right] as usize - pass;
            if i > 0 {
                compare(i, out)?;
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
