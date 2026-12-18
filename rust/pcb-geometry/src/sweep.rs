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
    let mut start = 1;
    let mut end = x.len();
    let mut remaining = 4 * MAX_WORDS;
    while start < end {
        remaining = remaining.checked_sub(end - start).ok_or(Failure::Limit)?;
        let mut first = end;
        let mut last = 0;
        for i in start..end {
            let a = order[i - 1];
            let b = order[i];
            if x[a] > x[b] {
                if out.len() >= MAX_WORDS {
                    return Err(Failure::Limit);
                }
                out.push(a as i32);
                out.push(b as i32);
                order.swap(i - 1, i);
                first = first.min(i);
                last = i;
            }
        }
        // Only a neighbour of an exchange can become out of order.
        start = first.saturating_sub(1).max(1);
        end = last;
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
