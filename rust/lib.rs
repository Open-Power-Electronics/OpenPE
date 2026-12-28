//! OpenPE's import-free WebAssembly kernel. Domain modules exchange only
//! bounded numeric buffers or UTF-16 windows with their TypeScript adapters.

#![cfg(any(test, target_arch = "wasm32"))]

mod assembly;
mod kicad;
mod layout;
mod schematic;

// Empty Vec pointers are non-null sentinels. Reserve address zero for
// empty results so an adapter cannot read a previous calculation's data.
#[cfg(target_arch = "wasm32")]
fn output_ptr<T>(values: &[T]) -> *const T {
    if values.is_empty() {
        std::ptr::null()
    } else {
        values.as_ptr()
    }
}
