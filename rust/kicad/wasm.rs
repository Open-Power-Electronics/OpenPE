use super::*;
use std::cell::RefCell;

const WINDOW: usize = 32_768;
const MAX_SOURCE: usize = 20_000_000;

#[derive(Default)]
struct Scratch {
    parser: Parser,
    input: Vec<u16>,
    words: Vec<i32>,
    next: usize,
}

thread_local! {
    static SCRATCH: RefCell<Scratch> = RefCell::default();
}

// Only the module allocates storage. No host-supplied pointer is read.
#[unsafe(no_mangle)]
pub extern "C" fn kicad_sexpr_input(length: usize) -> *mut u16 {
    SCRATCH.with_borrow_mut(|s| {
        s.words.clear();
        if !(1..=WINDOW).contains(&length) {
            s.input.clear();
            s.next = 0;
            return std::ptr::null_mut();
        }
        s.input.resize(length, 0);
        s.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kicad_sexpr_parse(base: usize, last: bool, limit: u32, owned: bool) -> i32 {
    SCRATCH.with_borrow_mut(|s| {
        if s.input.is_empty() || base > MAX_SOURCE - s.input.len() || (base != 0 && base != s.next)
        {
            s.input.fill(0);
            s.words.clear();
            s.next = 0;
            return -1;
        }
        if base == 0 {
            s.parser.reset(limit, owned);
        }
        let result = s.parser.parse(&s.input, base as i32, last, &mut s.words);
        s.next = if !last && result.is_ok() {
            base + s.input.len()
        } else {
            0
        };
        s.input.fill(0);
        match result {
            Ok(()) => s.words.len() as i32,
            Err(error) => {
                s.words.clear();
                error as i32
            }
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kicad_sexpr_output() -> *const i32 {
    SCRATCH.with_borrow(|s| crate::output_ptr(&s.words))
}
