//! Positions and indices are numeric copies. The tree and exploded-view
//! operations share this realm's mesh input, never a renderer-owned buffer.
use super::{Face, MAX_INPUT, Vertex, surface, tree};
use std::cell::RefCell;

#[derive(Default)]
struct Buffer {
    positions: Vec<Vertex>,
    faces: Vec<Face>,
    tree: tree::Tree,
    matrix: [f64; 16],
    sums: [f64; 3],
}

thread_local! {
    static BUFFER: RefCell<Buffer> = RefCell::default();
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_mesh(vertices: usize, triangles: usize) -> *mut Vertex {
    BUFFER.with_borrow_mut(|b| {
        b.tree = tree::Tree::default();
        b.matrix.fill(f64::NAN);
        b.positions.clear();
        b.faces.clear();
        if vertices == 0 || vertices.max(triangles) > MAX_INPUT {
            return std::ptr::null_mut();
        }
        b.positions.resize(vertices, [0.; 3]);
        b.faces.resize(triangles, [0; 3]);
        b.positions.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_indices() -> *mut Face {
    BUFFER.with_borrow_mut(|b| {
        if b.faces.is_empty() {
            std::ptr::null_mut()
        } else {
            b.faces.as_mut_ptr()
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_tree() -> i32 {
    BUFFER.with_borrow_mut(|b| {
        b.tree = tree::Tree::default();
        match tree::build(&b.positions, &b.faces) {
            Ok(tree) => {
                b.tree = tree;
                b.tree.nodes.len() as i32
            }
            Err(error) => error as i32,
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_nodes() -> *const [u32; 8] {
    BUFFER.with_borrow(|b| crate::output_ptr(&b.tree.nodes))
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_order() -> *const u32 {
    BUFFER.with_borrow(|b| crate::output_ptr(&b.tree.order))
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_transform() -> *mut f64 {
    BUFFER.with_borrow_mut(|b| b.matrix.as_mut_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn assembly_surface(
    thickness: f64,
    area: f64,
    above: f64,
    below: f64,
) -> *const f64 {
    BUFFER.with_borrow_mut(|b| {
        match surface::measure(
            &b.positions,
            &b.faces,
            &b.matrix,
            thickness,
            [area, above, below],
        ) {
            Ok(sums) => {
                b.sums = sums;
                b.sums.as_ptr()
            }
            Err(_) => std::ptr::null(),
        }
    })
}
