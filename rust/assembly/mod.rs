//! Numeric processing of private Assembly meshes. No project, CAD recipe,
//! material, scene graph or GPU handle crosses this boundary.
mod surface;
mod tree;
#[cfg(target_arch = "wasm32")]
mod wasm;

type Vertex = [f32; 3];
type Face = [u32; 3];

const BINDING_BYTES: usize = 128 * 1024 * 1024;
const MAX_INPUT: usize = BINDING_BYTES / 48;

#[derive(Debug, PartialEq, Eq)]
#[repr(i32)]
enum Failure {
    Invalid = -1,
    Bounds = -2,
    Nodes = -3,
    Coincident = -4,
}
