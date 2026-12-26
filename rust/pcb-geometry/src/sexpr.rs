//! Bounded streaming KiCad S-expressions. The tree stream contains UTF-16
//! atom ranges, list headers and closes. Headers within one window carry
//! the final arity; parents spanning windows need no input or output replay.
const OPEN: i32 = -1;
const CLOSE: i32 = -2;
const SIZED: i32 = -3;
// Below every possible arity in a 32,768-unit input window.
const PAIR: i32 = -65_536;
const QUOTE: u16 = b'"' as u16;
const ESCAPE: u16 = b'\\' as u16;
const LEFT: u16 = b'(' as u16;
const RIGHT: u16 = b')' as u16;

#[derive(Debug, PartialEq, Eq)]
#[repr(i32)]
enum Error {
    Limit = -2,
    Structure = -3,
    Unbalanced = -4,
    Trailing = -5,
    String = -6,
}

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

// Common board and drawing records fit in one window and use a single ASCII
// space between bare atoms. Keep the two numeric spellings intact. The caller
// applies the same units, precision and domain validation to every spelling.
fn pair(text: &[u16], base: i32, words: &mut Vec<i32>) -> Option<usize> {
    let (tag, head): (i32, &[u8]) = match u8::try_from(*text.get(1)?).ok()? {
        b'x' => (0, b"xy "),
        b's' if *text.get(2)? == b'i' as u16 => (1, b"size "),
        b's' => (2, b"start "),
        b'e' => (3, b"end "),
        b'a' => (4, b"at "),
        _ => return None,
    };
    if !text
        .get(1..=head.len())?
        .iter()
        .zip(head)
        .all(|(&c, &b)| c == u16::from(b))
    {
        return None;
    }
    let first = 1 + head.len();
    let end_of_atom = |start, stop| {
        let mut i = start;
        while let b'-' | b'.' | b'0'..=b'9' = u8::try_from(*text.get(i)?).ok()? {
            i += 1;
        }
        (i > start && text[i] == stop).then_some(i)
    };
    let middle = end_of_atom(first, b' ' as u16)?;
    let end = end_of_atom(middle + 1, RIGHT)?;
    words.extend_from_slice(&[
        PAIR - tag,
        base + first as i32,
        base + middle as i32,
        base + end as i32,
    ]);
    Some(end + 1)
}

#[derive(Default, PartialEq, Eq)]
enum State {
    #[default]
    Space,
    Bare,
    Quoted,
    Escaped,
    Hex(u8),
}

struct Frame {
    header: usize,
    arity: i32,
}

#[derive(Default)]
struct Parser {
    start: i32,
    state: State,
    stack: Vec<Frame>,
    started: bool,
    remaining: u32,
    owned: bool,
}

impl Parser {
    fn reset(&mut self, limit: u32, owned: bool) {
        self.stack.clear();
        self.state = State::Space;
        self.started = false;
        self.remaining = limit;
        self.owned = owned;
    }

    fn atom(&mut self, end: i32, words: &mut Vec<i32>) {
        words.extend_from_slice(&[self.start, end]);
        self.state = State::Space;
    }

    fn begin(&mut self, c: u16, offset: i32, words: &mut Vec<i32>) -> Result<(), Error> {
        if self.stack.is_empty() && self.started {
            return Err(Error::Trailing);
        }
        if c == RIGHT
            && let Some(frame) = self.stack.pop()
        {
            if frame.header != usize::MAX {
                words[frame.header] = SIZED - frame.arity;
            }
            words.push(CLOSE);
            return Ok(());
        }
        // Charge an attempted node before its spelling or shape is checked.
        // A close and trailing input do not consume a node.
        if self.remaining == 0 || (self.owned && self.stack.len() > 80) {
            return Err(Error::Limit);
        }
        self.remaining -= 1;
        if let Some(frame) = self.stack.last_mut() {
            frame.arity += 1;
        } else if c != LEFT {
            return Err(Error::Structure);
        }
        if c == LEFT {
            if self.stack.len() > 100 {
                return Err(Error::Structure);
            }
            self.started = true;
            self.stack.push(Frame {
                header: words.len(),
                arity: 0,
            });
            words.push(OPEN);
        } else {
            self.start = offset;
            self.state = if c == QUOTE {
                State::Quoted
            } else {
                State::Bare
            };
        }
        Ok(())
    }

    fn parse(
        &mut self,
        text: &[u16],
        base: i32,
        last: bool,
        words: &mut Vec<i32>,
    ) -> Result<(), Error> {
        words.clear();
        words.reserve_exact(2 * text.len() + 2);
        // Headers already delivered belong to previous windows.
        for parent in &mut self.stack {
            parent.header = usize::MAX;
        }
        let mut i = 0;
        while i < text.len() {
            match self.state {
                State::Space => {
                    let c = text[i];
                    if c == LEFT
                        && self.remaining >= 4
                        && self.stack.len() <= if self.owned { 79 } else { 100 }
                        && let Some(parent) = self.stack.last_mut()
                        && let Some(length) = pair(&text[i..], base + i as i32, words)
                    {
                        parent.arity += 1;
                        self.remaining -= 4;
                        i += length;
                        continue;
                    }
                    if !separator(c) {
                        self.begin(c, base + i as i32, words)?;
                    }
                    i += 1;
                }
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
                            self.state = State::Escaped;
                            break;
                        }
                        // KiCad also accepts literal tabs in string properties.
                        if c < 0x20 && c != 9 {
                            return Err(Error::String);
                        }
                    }
                }
                State::Escaped => {
                    if text[i] > 127 {
                        return Err(Error::String);
                    }
                    self.state = match text[i] as u8 {
                        b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => State::Quoted,
                        b'u' => State::Hex(4),
                        _ => return Err(Error::String),
                    };
                    i += 1;
                }
                State::Hex(left) => {
                    if text[i] > 127 || !(text[i] as u8).is_ascii_hexdigit() {
                        return Err(Error::String);
                    }
                    self.state = if left == 1 {
                        State::Quoted
                    } else {
                        State::Hex(left - 1)
                    };
                    i += 1;
                }
            }
        }
        if last {
            if !self.started {
                return Err(if self.remaining == 0 {
                    Error::Limit
                } else {
                    Error::Structure
                });
            }
            match self.state {
                State::Bare => self.atom(base + text.len() as i32, words),
                State::Space => {}
                _ => return Err(Error::String),
            }
            if !self.stack.is_empty() {
                return Err(Error::Unbalanced);
            }
        }
        Ok(())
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
    pub extern "C" fn sexpr_parse(base: usize, last: bool, limit: u32, owned: bool) -> i32 {
        SCRATCH.with_borrow_mut(|s| {
            if s.input.is_empty()
                || base > MAX_SOURCE - s.input.len()
                || (base != 0 && base != s.next)
            {
                s.input.fill(0);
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
            result.map_or_else(|e| e as i32, |_| s.words.len() as i32)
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

    fn parse(text: &str, size: usize, limit: u32, owned: bool) -> Result<Vec<i32>, Error> {
        let units: Vec<u16> = text.encode_utf16().collect();
        let mut parser = Parser::default();
        parser.reset(limit, owned);
        let mut words = Vec::new();
        let mut result = Vec::new();
        for (i, chunk) in units.chunks(size).enumerate() {
            let base = i * size;
            parser.parse(
                chunk,
                base as i32,
                base + chunk.len() == units.len(),
                &mut words,
            )?;
            assert!(words.len() <= chunk.len() * 2 + 2);
            result.extend_from_slice(&words);
        }
        Ok(result)
    }

    #[test]
    fn coordinate_records_charge_all_four_nodes() {
        let text = "(a (xy -0.5 01))";
        assert_eq!(
            parse(text, 64, 6, true).unwrap(),
            [SIZED - 2, 1, 2, PAIR, 7, 11, 14, CLOSE]
        );
        for size in 1..=text.len() {
            assert_eq!(parse(text, size, 5, true), Err(Error::Limit));
            assert!(parse(text, size, 6, true).is_ok());
        }
        for (depth, accepted) in [(79, true), (80, false)] {
            let nested = "(".repeat(depth) + "(xy 1 2)" + &")".repeat(depth);
            assert_eq!(parse(&nested, 512, 200, true).is_ok(), accepted);
        }
    }

    #[test]
    fn splits_inside_atoms_escapes_and_utf16_pairs() {
        let text = "(ab \"x\\\"()\u{1f50c}\"(c))";
        for size in 1..=text.len() {
            let mut words = parse(text, size, 5, true).unwrap();
            assert!(words[0] == OPEN || words[0] == SIZED - 3);
            assert!(words[5] == OPEN || words[5] == SIZED - 1);
            words[0] = OPEN;
            words[5] = OPEN;
            assert_eq!(words, [OPEN, 1, 3, 4, 13, OPEN, 14, 15, CLOSE, CLOSE]);
        }
        assert_eq!(
            parse("(x()a)", 6, 4, false).unwrap(),
            [SIZED - 3, 1, 2, SIZED, CLOSE, 4, 5, CLOSE]
        );
    }

    #[test]
    fn bare_quotes_whitespace_and_strings() {
        let text = "\u{feff}(a\"b\u{2028}\u{85}\u{a0}\"\\u0030\t\")";
        for size in 1..=text.len() {
            assert_eq!(
                &parse(text, size, 4, false).unwrap()[1..],
                [2, 5, 6, 7, 8, 17, CLOSE]
            );
        }
        for text in [
            "(\"end\\",
            "(\"\n\")",
            "(\"\\\t\")",
            "(\"\\uD0gx\")",
            "(\"\\uD00",
            "(\"\\q\")",
        ] {
            for size in 1..=text.len() {
                assert_eq!(parse(text, size, 1, false), Err(Error::Limit));
                assert_eq!(parse(text, size, 2, false), Err(Error::String));
            }
        }
    }

    #[test]
    fn grammar_checks_and_error_precedence() {
        assert_eq!(parse("  ", 1, 0, true), Err(Error::Limit));
        assert_eq!(parse(")", 1, 1, false), Err(Error::Structure));
        assert_eq!(parse("(((a))", 1, 4, false), Err(Error::Unbalanced));
        assert_eq!(parse("() \"", 1, 1, true), Err(Error::Trailing));
        assert_eq!(parse("bad", 1, 1, true), Err(Error::Structure));
        let nested = |n| "(".repeat(n) + "x" + &")".repeat(n);
        assert!(parse(&nested(80), 3, 81, true).is_ok());
        assert_eq!(parse(&nested(81), 3, 82, true), Err(Error::Limit));
        assert!(parse(&nested(101), 3, 102, false).is_ok());
        assert_eq!(parse(&nested(102), 3, 103, false), Err(Error::Structure));
        assert_eq!(parse(&nested(102), 3, 101, false), Err(Error::Limit));
    }

    #[test]
    fn reset_discards_partial_input() {
        let mut parser = Parser::default();
        let mut words = Vec::new();
        parser.reset(2, false);
        parser
            .parse(&[LEFT, QUOTE, LEFT], 0, false, &mut words)
            .unwrap();
        parser.reset(1, true);
        parser.parse(&[LEFT, RIGHT], 0, true, &mut words).unwrap();
        assert_eq!(words, [SIZED, CLOSE]);
    }
}
