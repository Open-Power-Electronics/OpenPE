//! Assign candidate wires to occupied sheet cells. Keep wire order in
//! each list and share the same cell key across coincident anchors.
use super::{MAX_ANCHORS, MAX_WIRES, Point, Segment};
use std::collections::HashMap;

const CELL: f64 = 10.0;
type Cell = [i32; 2];

fn cell(point: Point) -> Cell {
    point.map(|v| (v / CELL).floor() as i32)
}

const MISSING: u16 = u16::MAX;
const _: () = assert!(MAX_ANCHORS <= MISSING as usize && MAX_WIRES <= u16::MAX as usize);

pub(super) struct Index {
    local: Vec<Vec<u16>>,
    keys: Vec<u16>,
    long: Vec<u16>,
}

impl Index {
    pub(super) fn build(points: &[Point], segments: &[Segment]) -> Self {
        if segments.is_empty() {
            return Self {
                local: vec![Vec::new()],
                keys: vec![0; points.len()],
                long: Vec::new(),
            };
        }
        let mut index = Self {
            local: Vec::with_capacity(points.len()),
            keys: Vec::with_capacity(points.len()),
            long: Vec::new(),
        };
        let mut min = [i32::MAX; 2];
        let mut max = [i32::MIN; 2];
        let locations: Vec<_> = points
            .iter()
            .map(|&point| {
                let at = cell(point);
                for k in 0..2 {
                    min[k] = min[k].min(at[k]);
                    max[k] = max[k].max(at[k]);
                }
                at
            })
            .collect();
        // Keep one list per occupied cell. Dense pages need only a small
        // directory. Widely separated points never allocate by extent.
        let width = max[0] - min[0] + 1;
        let size = i64::from(width) * i64::from(max[1] - min[1] + 1);
        let mut register = |key: &mut u16| {
            if *key == MISSING {
                *key = index.local.len() as u16;
                index.local.push(Vec::new());
            }
            index.keys.push(*key);
        };
        if size <= 4 * points.len() as i64 {
            let slot = |[x, y]: Cell| ((x - min[0]) + width * (y - min[1])) as usize;
            let mut cells = vec![MISSING; size as usize];
            for loc in locations {
                register(&mut cells[slot(loc)]);
            }
            index.scan(segments, min, max, |at| cells[slot(at)]);
        } else {
            let mut cells = HashMap::with_capacity(points.len());
            for loc in locations {
                register(cells.entry(loc).or_insert(MISSING));
            }
            index.scan(segments, min, max, |at| *cells.get(&at).unwrap_or(&MISSING));
        }
        index
    }

    pub(super) fn candidates(&self, anchor: usize) -> (&[u16], &[u16]) {
        (&self.local[self.keys[anchor] as usize], &self.long)
    }

    fn scan(&mut self, segments: &[Segment], min: Cell, max: Cell, lookup: impl Fn(Cell) -> u16) {
        for (i, segment) in segments.iter().enumerate() {
            let [x0, y0] = cell(segment.min);
            let [x1, y1] = cell(segment.max);
            // Classify long spans before clipping the search to the anchor
            // envelope. Their charge applies even to distant anchors.
            if i64::from(x1 - x0 + 1) * i64::from(y1 - y0 + 1) > 256 {
                self.long.push(i as u16);
                continue;
            }
            for x in x0.max(min[0])..=x1.min(max[0]) {
                for y in y0.max(min[1])..=y1.min(max[1]) {
                    let key = lookup([x, y]);
                    if key != MISSING {
                        self.local[key as usize].push(i as u16);
                    }
                }
            }
        }
    }
}
