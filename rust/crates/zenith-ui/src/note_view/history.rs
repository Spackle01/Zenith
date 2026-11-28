use super::parse_blocks_at;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::VecDeque;

const MAX_UNDO_STATES: usize = 300;
const TYPING_WINDOW_MS: u64 = 700;

#[derive(Debug, Deserialize, Serialize)]
struct Selection {
    caret: i64,
    end: i64,
}

#[derive(Debug, Serialize)]
struct Snapshot {
    src: String,
    #[serde(flatten)]
    selection: Selection,
}

#[derive(Debug, Default)]
struct NoteHistory {
    snapshots: VecDeque<Snapshot>,
    cursor: usize,
    last_edit: Option<u64>,
}

thread_local! {
    static HISTORY: RefCell<NoteHistory> = RefCell::new(NoteHistory::default());
}

impl NoteHistory {
    fn reset(&mut self, src: &str) {
        self.snapshots.clear();
        self.snapshots.push_back(Snapshot {
            src: src.to_owned(),
            selection: Selection { caret: -1, end: -1 },
        });
        self.cursor = 0;
        self.last_edit = None;
    }

    fn record(&mut self, next: Snapshot, p: &Value) {
        let now = p["timeMs"].as_u64().unwrap_or_default();
        let group = p["step"].as_bool() != Some(true)
            && self.cursor + 1 == self.snapshots.len()
            && self.last_edit.is_some_and(|last| now.saturating_sub(last) < TYPING_WINDOW_MS);
        if group && let Some(current) = self.snapshots.back_mut() {
            *current = next;
        } else {
            if let Some(current) = self.snapshots.get_mut(self.cursor)
                && let Ok(left) = serde_json::from_value::<Selection>(p["left"].clone())
            {
                current.selection = left;
            }
            self.snapshots.truncate(self.cursor + 1);
            self.snapshots.push_back(next);
            if self.snapshots.len() > MAX_UNDO_STATES {
                self.snapshots.pop_front();
            }
            self.cursor = self.snapshots.len() - 1;
        }
        self.last_edit = Some(now);
    }
}

pub(super) fn parse_note(p: &Value) -> Value {
    let text = p["text"].as_str().unwrap_or_default();
    let caret = p["at"].as_i64().unwrap_or(-1);
    let history = &p["history"];
    match history["kind"].as_str() {
        Some("reset") => HISTORY.with_borrow_mut(|h| h.reset(text)),
        Some("record") => HISTORY.with_borrow_mut(|h| {
            let selection = Selection {
                caret,
                end: history["end"].as_i64().unwrap_or(caret),
            };
            h.record(Snapshot { src: text.to_owned(), selection }, history);
        }),
        _ => {}
    }
    parse_blocks_at(text, caret)
}

pub(super) fn move_cursor(p: &Value) -> Result<Value, String> {
    HISTORY.with_borrow_mut(|h| {
        let target = match p["dir"].as_str() {
            Some("undo") => h.cursor.checked_sub(1),
            Some("redo") => Some(h.cursor.saturating_add(1)),
            _ => return Err("Unknown note history direction.".to_string()),
        };
        if let Some((at, snapshot)) = target.and_then(|at| h.snapshots.get(at).map(|s| (at, s))) {
            h.cursor = at;
            serde_json::to_value(snapshot).map_err(|e| e.to_string())
        } else {
            Ok(Value::Null)
        }
    })
}
