//! Layout owns the numeric input, results, prepared outline and clip ring.
//! Each worker has independent scratch storage.
use super::{
    Failure, MAX_WORDS, airwire, contacts, drag, fill, grid, outline, sweep, triangulation,
};
use std::cell::RefCell;

#[derive(Default)]
struct Buffer {
    input: Vec<f64>,
    results: Vec<i32>,
    clip_ring: grid::Ring,
    outline: Option<outline::Outline>,
}

thread_local! {
    static BUFFER: RefCell<Buffer> = RefCell::default();
}

// Only the owning module allocates storage. No host-provided address is
// dereferenced. Reacquire memory views after either call can grow memory.
#[unsafe(no_mangle)]
pub extern "C" fn layout_reserve(words: usize) -> *mut f64 {
    BUFFER.with_borrow_mut(|b| {
        b.results.clear();
        b.clip_ring.clear();
        b.input.clear();
        if !(1..=MAX_WORDS).contains(&words) {
            return std::ptr::null_mut();
        }
        b.input.resize(words, 0.0);
        b.input.as_mut_ptr()
    })
}

impl Buffer {
    fn solve(&mut self, work: impl FnOnce(&[f64], &mut Vec<i32>) -> Result<(), Failure>) -> i32 {
        self.results.clear();
        match work(&self.input, &mut self.results) {
            Ok(()) => self.results.len() as i32,
            Err(error) => {
                self.results.clear();
                error as i32
            }
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_contacts(limit: u32) -> i32 {
    BUFFER.with_borrow_mut(|b| b.solve(|input, out| contacts::run(input, limit, out)))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_footprint_leads() -> i32 {
    BUFFER.with_borrow_mut(|b| b.solve(drag::leads))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_airwire_tree() -> i32 {
    BUFFER.with_borrow_mut(|b| b.solve(airwire::tree))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_prepare_outline() -> i32 {
    BUFFER.with_borrow_mut(|b| {
        b.outline = None;
        match outline::Outline::read(&b.input) {
            Ok(outline) => {
                b.outline = Some(outline);
                1
            }
            Err(error) => error as i32,
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_check_outline(ax: f64, ay: f64, bx: f64, by: f64, margin: f64) -> i32 {
    BUFFER.with_borrow(|b| {
        b.outline
            .as_ref()
            .map_or(0, |outline| outline.check([ax, ay], [bx, by], margin))
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_check_outline_region() -> i32 {
    BUFFER.with_borrow(|b| {
        b.outline
            .as_ref()
            .map_or(0, |outline| outline.check_region(&b.input))
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_segment_distance(
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    cx: f64,
    cy: f64,
    dx: f64,
    dy: f64,
) -> f64 {
    drag::segment_distance([ax, ay], [bx, by], [cx, cy], [dx, dy])
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_filter_copper(min: f64, max: f64, thickness: f64) -> i32 {
    BUFFER.with_borrow_mut(|b| b.solve(|input, out| fill::filter(input, out, min, max, thickness)))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_sweep_crossings() -> i32 {
    BUFFER.with_borrow_mut(|b| b.solve(sweep::crossings))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_triangulate(holes: usize) -> i32 {
    BUFFER.with_borrow_mut(|b| b.solve(|input, out| triangulation::indices(input, holes, out)))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_prepare_clip_ring() -> i32 {
    BUFFER.with_borrow_mut(|b| {
        b.clip_ring
            .prepare(&b.input)
            .map_or_else(|e| e as i32, |()| 1)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_clip_point(x: f64, y: f64) -> i32 {
    // Encode boundary as zero, reserving negative values for failure.
    BUFFER.with_borrow(|b| {
        b.clip_ring
            .locate(&b.input, [x, y])
            .map_or_else(|e| e as i32, |position| position + 1)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_join_contour() -> i32 {
    BUFFER.with_borrow_mut(|b| {
        b.results.clear();
        b.clip_ring.clear();
        match fill::contour(&mut b.input) {
            Ok(()) => b.input.len() as i32,
            Err(error) => {
                b.input.clear();
                error as i32
            }
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_coordinates() -> *const f64 {
    BUFFER.with_borrow(|b| crate::output_ptr(&b.input))
}

#[unsafe(no_mangle)]
pub extern "C" fn layout_output() -> *const i32 {
    BUFFER.with_borrow(|b| crate::output_ptr(&b.results))
}
