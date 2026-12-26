//! Streaming KiCad S-expression lexer. Offsets index the original JavaScript
//! string, so quoted spelling, lone surrogates and whitespace survive verbatim.
//! Returned words are OPEN, CLOSE or a half-open pair of atom offsets.
const OPEN: i32 = -1;
const CLOSE: i32 = -2;
const QUOTE: u16 = b'"' as u16;
const ESCAPE: u16 = b'\\' as u16;
const LEFT: u16 = b'(' as u16;
const RIGHT: u16 = b')' as u16;

// ECMAScript WhiteSpace + LineTerminator, including BOM and excluding NEL.
fn separator(c: u16) -> bool {
    if c < 0x80 {
        return c == 0x20 || (9..=13).contains(&c);
    }
    matches!(
        c,
        0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff
    )
}

#[derive(Default, PartialEq, Eq)]
enum State {
    #[default]
    Space,
    Bare,
    Quoted,
    Escaped,
}

#[derive(Default)]
struct Scanner {
    start: i32,
    state: State,
}

impl Scanner {
    fn atom(&mut self, end: i32, words: &mut Vec<i32>) {
        words.extend_from_slice(&[self.start, end]);
        self.state = State::Space;
    }

    fn scan(&mut self, text: &[u16], base: i32, last: bool, words: &mut Vec<i32>) {
        if base == 0 {
            *self = Self::default();
        }
        words.clear();
        // Two words per code unit and at most one carried atom.
        words.reserve_exact(2 * text.len() + 2);
        // Scan runs without dispatching on the state for each code unit.
        let mut i = 0;
        while i < text.len() {
            match self.state {
                State::Bare => {
                    while i < text.len() {
                        let c = text[i];
                        if c == LEFT || c == RIGHT || separator(c) {
                            self.atom(base + i as i32, words);
                            break;
                        }
                        i += 1;
                    }
                }
                State::Quoted => {
                    while i < text.len() {
                        let c = text[i];
                        i += 1;
                        if c == QUOTE {
                            self.atom(base + i as i32, words);
                            break;
                        }
                        if c == ESCAPE {
                            if i == text.len() {
                                self.state = State::Escaped;
                                break;
                            }
                            i += 1;
                        }
                    }
                }
                State::Escaped => {
                    i += 1;
                    self.state = State::Quoted;
                }
                State::Space => {
                    match text[i] {
                        LEFT => words.push(OPEN),
                        RIGHT => words.push(CLOSE),
                        c if separator(c) => {}
                        c => {
                            self.start = base + i as i32;
                            self.state = if c == QUOTE {
                                State::Quoted
                            } else {
                                State::Bare
                            };
                        }
                    }
                    i += 1;
                }
            }
        }
        // Even incomplete quotes must reach the shared string validator at
        // their original position, after structure, depth and node checks.
        if last && self.state != State::Space {
            self.atom(base + text.len() as i32, words);
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::cell::RefCell;

    const WINDOW: usize = 32_768;
    const MAX_SOURCE: usize = 20_000_000;

    #[derive(Default)]
    struct Scratch {
        scanner: Scanner,
        input: Vec<u16>,
        words: Vec<i32>,
    }

    thread_local! {
        static SCRATCH: RefCell<Scratch> = RefCell::default();
    }

    // Only the module allocates storage. No host-supplied pointer is read.
    #[unsafe(no_mangle)]
    pub extern "C" fn sexpr_input(length: usize) -> *mut u16 {
        SCRATCH.with_borrow_mut(|s| {
            if !(1..=WINDOW).contains(&length) {
                return std::ptr::null_mut();
            }
            s.input.resize(length, 0);
            s.input.as_mut_ptr()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn sexpr_scan(base: usize, last: bool) -> i32 {
        SCRATCH.with_borrow_mut(|s| {
            if s.input.is_empty() || base > MAX_SOURCE - s.input.len() {
                s.input.fill(0);
                return -1;
            }
            s.scanner.scan(&s.input, base as i32, last, &mut s.words);
            s.input.fill(0);
            s.words.len() as i32
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn sexpr_output() -> *const i32 {
        SCRATCH.with_borrow(|s| s.words.as_ptr())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lex(text: &[u16], size: usize) -> Vec<i32> {
        let mut scanner = Scanner::default();
        let mut words = Vec::new();
        let mut result = Vec::new();
        for (i, chunk) in text.chunks(size).enumerate() {
            let base = i * size;
            scanner.scan(
                chunk,
                base as i32,
                base + chunk.len() == text.len(),
                &mut words,
            );
            assert!(words.len() <= chunk.len() * 2 + 2);
            result.extend_from_slice(&words);
        }
        result
    }

    #[test]
    fn splits_inside_atoms_escapes_and_utf16_pairs() {
        let text: Vec<u16> = "(ab \"x\\\"()\u{1f50c}\"(c))".encode_utf16().collect();
        for size in 1..=text.len() {
            assert_eq!(
                lex(&text, size),
                [OPEN, 1, 3, 4, 13, OPEN, 14, 15, CLOSE, CLOSE]
            );
        }
    }

    #[test]
    fn bare_quotes_whitespace_and_unterminated_strings() {
        let text: Vec<u16> = "\u{feff}(a\"b\u{2028}\u{85}\u{a0}\"end\\"
            .encode_utf16()
            .collect();
        for size in 1..=text.len() {
            assert_eq!(lex(&text, size), [OPEN, 2, 5, 6, 7, 8, 13]);
        }
    }

    #[test]
    fn reset_discards_partial_input() {
        let mut scanner = Scanner::default();
        let mut words = Vec::new();
        scanner.scan(&[QUOTE, LEFT], 0, false, &mut words);
        assert!(words.is_empty());
        scanner.scan(&[LEFT, RIGHT], 0, true, &mut words);
        assert_eq!(words, [OPEN, CLOSE]);
    }
}
