//! No foreign pointers. The caller copies the current sheet into the input
//! window and the ordered contact rows out before running any callbacks.
use super::{MAX_ANCHORS, MAX_WIRES, contacts};
use std::cell::RefCell;

#[derive(Default)]
struct Buffer {
    input: Vec<f64>,
    output: Vec<u16>,
}

thread_local! {
    static BUFFER: RefCell<Buffer> = RefCell::default();
}

#[unsafe(no_mangle)]
pub extern "C" fn schematic_input(words: usize) -> *mut f64 {
    BUFFER.with_borrow_mut(|b| {
        b.output.clear();
        b.input.clear();
        if !(2..=2 * MAX_ANCHORS + 5 * MAX_WIRES).contains(&words) {
            return std::ptr::null_mut();
        }
        b.input.resize(words, 0.0);
        b.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn schematic_contacts(wires: usize, unique: u32, remaining: u32) -> i32 {
    BUFFER.with_borrow_mut(|b| {
        b.output.clear();
        if unique > 1 || contacts(&b.input, wires, unique == 1, remaining, &mut b.output).is_none()
        {
            b.output.clear();
            return -1;
        }
        b.output.len() as i32
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn schematic_output() -> *const u16 {
    BUFFER.with_borrow(|b| crate::output_ptr(&b.output))
}
