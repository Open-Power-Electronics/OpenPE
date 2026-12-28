//! Exploded-view side estimates in the assembled PCB frame. Match Three's
//! matrix, interpolation, clipping and accumulation order before comparing
//! either side with the footprint's native placement.
use super::{Face, Failure, Vertex};

type Point = [f64; 3];

fn transform([x, y, z]: Vertex, matrix: &[f64; 16]) -> Point {
    let (x, y, z) = (f64::from(x), f64::from(y), f64::from(z));
    let row = |i| matrix[i] * x + matrix[i + 4] * y + matrix[i + 8] * z + matrix[i + 12];
    let w = 1.0 / row(3);
    [row(0) * w, row(1) * w, row(2) * w]
}

fn area(a: Point, b: Point, c: Point) -> f64 {
    let [x, y, z] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let [u, v, w] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let p = y * w - z * v;
    let q = z * u - x * w;
    let r = x * v - y * u;
    (p * p + q * q + r * r).sqrt() / 2.0
}

fn clipped(triangle: [Point; 3], plane: f64, sign: f64, full: f64) -> f64 {
    let inside = triangle.map(|p| sign * (p[2] - plane) >= 0.0);
    if inside[0] == inside[1] && inside[1] == inside[2] {
        return if inside[0] { full } else { 0.0 };
    }
    // A plane clips a triangle to at most four vertices.
    let mut polygon = [[0.0; 3]; 4];
    let mut count = 0;
    for i in 0..3 {
        let j = (i + 1) % 3;
        let (from, to) = (triangle[i], triangle[j]);
        if inside[i] {
            polygon[count] = from;
            count += 1;
        }
        if inside[i] != inside[j] {
            let t = (plane - from[2]) / (to[2] - from[2]);
            polygon[count] = std::array::from_fn(|k| from[k] + (to[k] - from[k]) * t);
            count += 1;
        }
    }
    let first = area(polygon[0], polygon[1], polygon[2]);
    if count == 4 {
        first + area(polygon[0], polygon[2], polygon[3])
    } else {
        first
    }
}

pub(super) fn measure(
    positions: &[Vertex],
    faces: &[Face],
    matrix: &[f64; 16],
    thickness: f64,
    mut sums: [f64; 3],
) -> Result<[f64; 3], Failure> {
    if positions.is_empty()
        || !thickness.is_finite()
        || thickness <= 0.0
        || matrix.iter().chain(&sums).any(|v| !v.is_finite())
    {
        return Err(Failure::Invalid);
    }
    let mut add = |a, b, c| {
        let full = area(a, b, c);
        if full.is_finite() && full > 1e-12 {
            sums[0] += full;
            sums[1] += clipped([a, b, c], thickness / 2.0, 1.0, full);
            sums[2] += clipped([a, b, c], -thickness / 2.0, -1.0, full);
        }
    };
    if faces.is_empty() {
        let (triangles, tail) = positions.as_chunks::<3>();
        if !tail.is_empty() {
            return Err(Failure::Invalid);
        }
        for &[a, b, c] in triangles {
            add(
                transform(a, matrix),
                transform(b, matrix),
                transform(c, matrix),
            );
        }
    } else {
        let vertices: Vec<_> = positions.iter().map(|&v| transform(v, matrix)).collect();
        let vertex = |i: u32| vertices.get(i as usize).copied().ok_or(Failure::Bounds);
        for &[a, b, c] in faces {
            add(vertex(a)?, vertex(b)?, vertex(c)?);
        }
    }
    Ok(sums)
}

#[cfg(test)]
mod tests {
    use super::*;

    const IDENTITY: [f64; 16] = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
    ];

    #[test]
    fn one_triangle_crosses_both_planes() {
        let points = [[0., 0., -2.], [2., 0., -2.], [0., 0., 2.]];
        let sums = measure(&points, &[], &IDENTITY, 2., [0.; 3]).unwrap();
        assert_eq!(sums, [4., 0.25, 1.75]);
        let mut flip = IDENTITY;
        flip[10] = -1.;
        let result = measure(&points, &[[0, 1, 2]], &flip, 2., sums).unwrap();
        assert_eq!(result, [8., 2., 2.]);
    }

    #[test]
    fn transformed_planar_faces_include_the_laminate_boundary() {
        let points = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
        let mut matrix = IDENTITY;
        matrix[0] = 2.;
        matrix[5] = 3.;
        matrix[14] = -0.8;
        let result = measure(&points, &[[0, 0, 0], [1, 0, 2]], &matrix, 1.6, [0.; 3]);
        assert_eq!(result, Ok([3., 0., 3.]));
        assert_eq!(
            measure(&points, &[[0, 1, 3]], &matrix, 1.6, [0.; 3]),
            Err(Failure::Bounds)
        );
    }
}
