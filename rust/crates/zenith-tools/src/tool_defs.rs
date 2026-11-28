//! Declarative JSON schemas for all Zenith agent tools.

use serde_json::Value;
use std::sync::OnceLock;

fn parse(raw: &str) -> Value {
    let mut v = serde_json::from_str(raw).expect("valid tool schema json");
    lean(&mut v);
    v
}

/// Drop what a model never needs to read and every request pays for: the description of a
/// primitive array item (the array's own description says it) and empty descriptions.
pub(crate) fn lean(v: &mut Value) {
    match v {
        Value::Object(m) => {
            if m.get("description").and_then(Value::as_str) == Some("") {
                m.remove("description");
            }
            if m.get("type").and_then(Value::as_str) == Some("array")
                && let Some(Value::Object(items)) = m.get_mut("items")
                && matches!(
                    items.get("type").and_then(Value::as_str),
                    Some("string" | "integer" | "number" | "boolean")
                )
            {
                items.remove("description");
            }
            for x in m.values_mut() {
                lean(x);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(lean),
        _ => {}
    }
}

const RAW_SHELL: &str = r#"[
  {
    "name": "shell",
    "description": "Run a command (PowerShell on Windows, bash elsewhere) in a fresh shell; use workdir, not cd. Slow runs become background jobs. Check the resolved target before deleting or moving files.",
    "parameters": {
      "type": "object",
      "properties": {
        "description": {
          "type": "string",
          "description": "5-10 word summary for the user."
        },
        "command": {
          "type": "string",
          "description": ""
        },
        "workdir": {
          "type": "string",
          "description": "Folder to run in (default: workspace root)."
        },
        "timeout_ms": {
          "type": "integer",
          "description": "Ms before it becomes a background job (default 120000).",
          "minimum": 1,
          "maximum": 600000
        },
        "background": {
          "type": "boolean",
          "description": "Start as a background job and return at once."
        }
      },
      "required": [
        "description",
        "command"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "job_output",
    "description": "Read new output of a background job, optionally waiting.",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Job id."
        },
        "wait_ms": {
          "type": "integer",
          "description": "Ms to wait for it to finish (default 0).",
          "minimum": 0,
          "maximum": 600000
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "job_input",
    "description": "Send input to a running interactive job and return the output that follows.",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Job id."
        },
        "chars": {
          "type": "string",
          "description": "Text/bytes to write to stdin (include \\n for Enter)."
        },
        "wait_ms": {
          "type": "integer",
          "description": "Ms to wait before reading (default 250).",
          "minimum": 0,
          "maximum": 30000
        }
      },
      "required": [
        "id",
        "chars"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "job_kill",
    "description": "Stop a background job cleanly.",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Job id."
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_shell() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_SHELL))
}

const RAW_FS: &str = r#"[
  {
    "name": "read",
    "description": "Read a text file from the workspace, with numbered lines; offset/limit for long files.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "File path (workspace-relative, absolute or ~)."
        },
        "offset": {
          "type": "integer",
          "description": "1-based start line.",
          "minimum": 1
        },
        "limit": {
          "type": "integer",
          "description": "Max lines.",
          "minimum": 1,
          "maximum": 10000
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "write",
    "description": "Create or overwrite a file (prefer edit to change an existing one). Write large files in chunks with append.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "File path (workspace-relative, absolute or ~)."
        },
        "content": {
          "type": "string",
          "description": "New content (or next chunk with append)."
        },
        "append": {
          "type": "boolean",
          "description": "Append instead of replacing."
        }
      },
      "required": [
        "path",
        "content"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "edit",
    "description": "Replace exact text in a previously read file. old_string must match once unless replace_all is true.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "File path (workspace-relative, absolute or ~)."
        },
        "old_string": {
          "type": "string",
          "description": "Exact text to replace."
        },
        "new_string": {
          "type": "string",
          "description": "Replacement text."
        },
        "replace_all": {
          "type": "boolean",
          "description": "Replace all matches."
        }
      },
      "required": [
        "path",
        "old_string",
        "new_string"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "apply_patch",
    "description": "Change several files at once. \"*** Begin Patch\", then \"*** Add File: p\" (lines start with +), \"*** Update File: p\" (optional \"*** Move to: p\"; hunks after \"@@\" or \"@@ line to find\": \" \" context, \"-\" removed, \"+\" added) or \"*** Delete File: p\", then \"*** End Patch\". Context must match; if any part fails nothing changes.",
    "parameters": {
      "type": "object",
      "properties": {
        "patch": {
          "type": "string",
          "description": "The whole patch."
        }
      },
      "required": [
        "patch"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "list",
    "description": "List folder tree (folders first; default depth 2).",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Folder (default: workspace root)."
        },
        "depth": {
          "type": "integer",
          "description": "Depth (1-4).",
          "minimum": 1,
          "maximum": 4
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "glob",
    "description": "Find files by glob, newest first, max 100; skips .git, node_modules and dist unless path is inside one.",
    "parameters": {
      "type": "object",
      "properties": {
        "pattern": {
          "type": "string",
          "description": "Glob pattern, e.g. \"src/**/*.js\" (no \"/\" matches any depth)."
        },
        "path": {
          "type": "string",
          "description": "Folder (default: workspace root)."
        }
      },
      "required": [
        "pattern"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "grep",
    "description": "Search file contents by regex, grouped by file; skips .git, node_modules and dist unless path is inside one.",
    "parameters": {
      "type": "object",
      "properties": {
        "pattern": {
          "type": "string",
          "description": "JS regex."
        },
        "path": {
          "type": "string",
          "description": "Folder (default: workspace root)."
        },
        "include": {
          "type": "string",
          "description": "Filename glob, e.g. \"*.js\"."
        },
        "ignore_case": {
          "type": "boolean",
          "description": "Case-insensitive."
        },
        "context": {
          "type": "integer",
          "description": "Lines before/after each match (0-5).",
          "minimum": 0,
          "maximum": 5
        },
        "files_only": {
          "type": "boolean",
          "description": "Only file paths with match counts."
        }
      },
      "required": [
        "pattern"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_fs() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_FS))
}

const RAW_VIEW: &str = r##"[
  {
    "name": "page_check",
    "description": "Load a page in a hidden window as the user would; returns load and console errors, uncaught exceptions, a draw check and the result of expression. Verifies pages, games and 3D scenes; measures positions and sizes.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Workspace HTML path (optional \"?query\") or http://localhost URL."
        },
        "html": {
          "type": "string",
          "description": "Inline HTML to test instead of a path."
        },
        "base": {
          "type": "string",
          "description": "With html: the folder it runs in (default root)."
        },
        "expression": {
          "type": "string",
          "description": "JS evaluated after wait; returns JSON (expression or statements ending with return)."
        },
        "wait_ms": {
          "type": "integer",
          "description": "Ms to wait before evaluating (default 1500).",
          "minimum": 0,
          "maximum": 15000
        },
        "width": {
          "type": "integer",
          "description": "Viewport width, default 1280.",
          "minimum": 200,
          "maximum": 2560
        },
        "height": {
          "type": "integer",
          "description": "Viewport height, default 800.",
          "minimum": 200,
          "maximum": 1600
        },
        "screenshot": {
          "type": "boolean",
          "description": "Capture PNG (returns path) and show/describe it."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "page_audit",
    "description": "Check every view of a page in one call for visual defects (clipping, overlap, low contrast, tiny text, broken or stretched images, overflow, blank views, console errors). Run once, and once after fixes.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Workspace HTML path or http://localhost URL."
        },
        "slides": {
          "type": "integer",
          "description": "Audit slides #1..#N.",
          "minimum": 1,
          "maximum": 40
        },
        "views": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "View suffixes instead of slides, e.g. [\"#home\", \"?screen=settings\"]."
        },
        "fits_window": {
          "type": "boolean",
          "description": "Require no scrolling per view (default true)."
        },
        "width": {
          "type": "integer",
          "description": "Window width, default 1440.",
          "minimum": 200,
          "maximum": 2560
        },
        "height": {
          "type": "integer",
          "description": "Window height, default 810.",
          "minimum": 200,
          "maximum": 1600
        },
        "wait_ms": {
          "type": "integer",
          "description": "Wait ms per view (default 1500).",
          "minimum": 0,
          "maximum": 8000
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  }
]"##;
fn group_view() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_VIEW))
}

const RAW_WEB: &str = r#"[
  {
    "name": "web_search",
    "description": "Search the web for titles, URLs and snippets; read hits with web_fetch.",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": ""
        },
        "limit": {
          "type": "integer",
          "description": "Max results, default 8.",
          "minimum": 1,
          "maximum": 15
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "web_fetch",
    "description": "Fetch public web page text, or download a file to workspace with save_as.",
    "parameters": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": ""
        },
        "save_as": {
          "type": "string",
          "description": "Save the file to this workspace path instead, e.g. \"assets/photo.jpg\"."
        },
        "offset": {
          "type": "integer",
          "description": "Start char offset for long pages.",
          "minimum": 0
        },
        "max_chars": {
          "type": "integer",
          "description": "Max chars (default 12000).",
          "minimum": 500,
          "maximum": 40000
        }
      },
      "required": [
        "url"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "image_search",
    "description": "Find free Wikimedia Commons images with author and licence. Download with web_fetch save_as; keep credit.",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": ""
        },
        "limit": {
          "type": "integer",
          "description": "Max results, default 6.",
          "minimum": 1,
          "maximum": 12
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_web() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_WEB))
}

const RAW_BROWSER: &str = r#"[
  {
    "name": "browser_open",
    "description": "Open a URL or workspace HTML file in Zenith's visible built-in browser; returns the tab id, title and an interactive snapshot. The other browser_* tools arrive once a tab is open.",
    "parameters": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "http(s) or localhost URL."
        },
        "path": {
          "type": "string",
          "description": "Workspace HTML path (optional ?query or #hash)."
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        },
        "new_tab": {
          "type": "boolean",
          "description": "Open in a new tab."
        },
        "snapshot": {
          "type": "boolean",
          "description": "Return the snapshot (default true)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_snapshot",
    "description": "Read a tab: URL, title, tabs, scroll position, console errors, text and numbered interactive elements [1..N].",
    "parameters": {
      "type": "object",
      "properties": {
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        },
        "wait_for": {
          "type": "string",
          "description": "CSS selector or text to wait for first."
        },
        "timeout_ms": {
          "type": "integer",
          "description": "Wait timeout in ms (default 5000).",
          "minimum": 200,
          "maximum": 10000
        },
        "offset": {
          "type": "integer",
          "description": "Text start offset.",
          "minimum": 0
        },
        "max_chars": {
          "type": "integer",
          "description": "Max text chars (default 6000).",
          "minimum": 500,
          "maximum": 24000
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_click",
    "description": "Click by snapshot index, CSS selector or viewport x, y.",
    "parameters": {
      "type": "object",
      "properties": {
        "index": {
          "type": "integer",
          "description": "Snapshot element index.",
          "minimum": 1
        },
        "selector": {
          "type": "string",
          "description": "CSS selector (without index)."
        },
        "x": {
          "type": "integer",
          "description": "Viewport x.",
          "minimum": 0
        },
        "y": {
          "type": "integer",
          "description": "Viewport y.",
          "minimum": 0
        },
        "button": {
          "type": "string",
          "description": "Default left.",
          "enum": [
            "left",
            "right",
            "middle"
          ]
        },
        "double": {
          "type": "boolean",
          "description": "Double-click."
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_type",
    "description": "Type into an input, textarea or editable element by snapshot index or selector.",
    "parameters": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "description": ""
        },
        "index": {
          "type": "integer",
          "description": "Snapshot element index.",
          "minimum": 1
        },
        "selector": {
          "type": "string",
          "description": "CSS selector (without index)."
        },
        "clear": {
          "type": "boolean",
          "description": "Clear existing value first (default true)."
        },
        "submit": {
          "type": "boolean",
          "description": "Press Enter after typing."
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [
        "text"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_key",
    "description": "Press a key or shortcut, e.g. \"Enter\", \"Escape\", \"Control+A\".",
    "parameters": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string",
          "description": ""
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [
        "key"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_scroll",
    "description": "Scroll the page, or a snapshot element into view.",
    "parameters": {
      "type": "object",
      "properties": {
        "direction": {
          "type": "string",
          "description": "Default down.",
          "enum": [
            "down",
            "up",
            "top",
            "bottom",
            "left",
            "right"
          ]
        },
        "amount": {
          "type": "integer",
          "description": "Pixels (default 520).",
          "minimum": 40,
          "maximum": 5000
        },
        "index": {
          "type": "integer",
          "description": "Snapshot element index.",
          "minimum": 1
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_select",
    "description": "Select an option in a <select> dropdown by value or visible label.",
    "parameters": {
      "type": "object",
      "properties": {
        "index": {
          "type": "integer",
          "description": "Snapshot element index.",
          "minimum": 1
        },
        "selector": {
          "type": "string",
          "description": "CSS selector (without index)."
        },
        "value": {
          "type": "string",
          "description": "Option value."
        },
        "label": {
          "type": "string",
          "description": "Visible option text."
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_eval",
    "description": "Run JavaScript in a tab; returns its JSON result and console errors.",
    "parameters": {
      "type": "object",
      "properties": {
        "expression": {
          "type": "string",
          "description": "JS expression or function body returning JSON."
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [
        "expression"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_screenshot",
    "description": "Save a PNG of a tab and return its path (look at it with view_image).",
    "parameters": {
      "type": "object",
      "properties": {
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_tabs",
    "description": "List, open, switch, close or navigate tabs.",
    "parameters": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "",
          "enum": [
            "list",
            "new",
            "switch",
            "close",
            "back",
            "forward",
            "reload"
          ]
        },
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        },
        "url": {
          "type": "string",
          "description": "For \"new\": URL."
        },
        "path": {
          "type": "string",
          "description": "For \"new\": workspace HTML path."
        }
      },
      "required": [
        "action"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_close",
    "description": "Close a tab; without tab, close all tabs and the browser.",
    "parameters": {
      "type": "object",
      "properties": {
        "tab": {
          "type": "string",
          "description": "Tab id (default: active tab)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  }
]"#;
fn group_browser() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_BROWSER))
}

const RAW_BRAIN_RO: &str = r#"[
  {
    "name": "brain_search",
    "description": "Search project brains before exploring, deciding or asking (captures prior lessons and choices). Query with task nouns; returns brain, path, title, snippet.",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Search words."
        },
        "brain": {
          "type": "string",
          "description": "Brain name. Default: selected (search: all)."
        },
        "limit": {
          "type": "integer",
          "description": "Max notes (1-20, default 8)."
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_read",
    "description": "Read one brain note in full before editing or building on it. Omit brain to try selected first, then others.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Note path, e.g. Decisions/Refresh tokens rotate on use.md."
        },
        "brain": {
          "type": "string",
          "description": "Brain name. Default: selected (search: all)."
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_list",
    "description": "List project brains and note summaries. Use to discover contents before brain_read/brain_search.",
    "parameters": {
      "type": "object",
      "properties": {
        "brain": {
          "type": "string",
          "description": "Brain to list; default all brains in outline plus selected."
        },
        "folder": {
          "type": "string",
          "description": "Filter to folder."
        },
        "limit": {
          "type": "integer",
          "description": "Max notes (1-200, default 80)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_tasks",
    "description": "Read Brain todo lists (Tasks/): states, owners, unblocked items and results. Check at start, between tasks and before reporting.",
    "parameters": {
      "type": "object",
      "properties": {
        "file": {
          "type": "string",
          "description": "Task file name, e.g. Deck look; omit for yours and job's."
        },
        "show": {
          "type": "string",
          "description": "open (default), mine, or all.",
          "enum": [
            "open",
            "mine",
            "all"
          ]
        }
      },
      "required": [],
      "additionalProperties": false
    }
  }
]"#;
fn group_brain_ro() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_BRAIN_RO))
}

const RAW_BRAIN_RW: &str = r#"[
  {
    "name": "brain_search",
    "description": "Search project brains before exploring, deciding or asking (captures prior lessons and choices). Query with task nouns; returns brain, path, title, snippet.",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Search words."
        },
        "brain": {
          "type": "string",
          "description": "Brain name. Default: selected (search: all)."
        },
        "limit": {
          "type": "integer",
          "description": "Max notes (1-20, default 8)."
        }
      },
      "required": [
        "query"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_read",
    "description": "Read one brain note in full before editing or building on it. Omit brain to try selected first, then others.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Note path, e.g. Decisions/Refresh tokens rotate on use.md."
        },
        "brain": {
          "type": "string",
          "description": "Brain name. Default: selected (search: all)."
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_list",
    "description": "List project brains and note summaries. Use to discover contents before brain_read/brain_search.",
    "parameters": {
      "type": "object",
      "properties": {
        "brain": {
          "type": "string",
          "description": "Brain to list; default all brains in outline plus selected."
        },
        "folder": {
          "type": "string",
          "description": "Filter to folder."
        },
        "limit": {
          "type": "integer",
          "description": "Max notes (1-200, default 80)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_tasks",
    "description": "Read Brain todo lists (Tasks/): states, owners, unblocked items and results. Check at start, between tasks and before reporting.",
    "parameters": {
      "type": "object",
      "properties": {
        "file": {
          "type": "string",
          "description": "Task file name, e.g. Deck look; omit for yours and job's."
        },
        "show": {
          "type": "string",
          "description": "open (default), mine, or all.",
          "enum": [
            "open",
            "mine",
            "all"
          ]
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_write",
    "description": "Write or update one short note (<140 lines / 6000 chars): decision, fact, how-to, gotcha, source or concept. Filename is title, links are [[Title]]. Search and update existing notes first; link >=2 notes. Updates Home.md and reports dead links.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Note path, e.g. Decisions/Refresh tokens rotate on use.md (reuse to update)."
        },
        "body": {
          "type": "string",
          "description": "Markdown body without frontmatter: answer first, facts, [[links]]."
        },
        "summary": {
          "type": "string",
          "description": "One-line index summary; omit to auto-derive."
        },
        "brain": {
          "type": "string",
          "description": "Brain name. Default: selected (search: all)."
        },
        "title": {
          "type": "string",
          "description": "Only if title differs from filename."
        },
        "color": {
          "type": "string",
          "description": "Optional dot colour (red, orange, yellow, green, cyan, blue, purple, pink)."
        },
        "tags": {
          "type": "array",
          "description": "Optional lowercase tags without #.",
          "items": {
            "type": "string",
            "description": "Tag."
          }
        },
        "append": {
          "type": "boolean",
          "description": "Append to note instead of replacing (for logs/tables)."
        }
      },
      "required": [
        "path",
        "body"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_new",
    "description": "Create a new brain vault (with Home.md), one per subject; check brain_list first to avoid duplicates.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Short subject name (no slashes/colons)."
        },
        "purpose": {
          "type": "string",
          "description": "One line for Home.md."
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_group",
    "description": "Colour a brain folder group in the graph (e.g. red Gotchas, green Decisions) or sub-folder; returns group list.",
    "parameters": {
      "type": "object",
      "properties": {
        "folder": {
          "type": "string",
          "description": "Group folder, e.g. Decisions or Decisions/Auth."
        },
        "color": {
          "type": "string",
          "description": "red, orange, yellow, green, cyan, blue, purple or pink.",
          "enum": [
            "red",
            "orange",
            "yellow",
            "green",
            "cyan",
            "blue",
            "purple",
            "pink"
          ]
        },
        "brain": {
          "type": "string",
          "description": "Brain name. Default: selected (search: all)."
        },
        "remove": {
          "type": "boolean",
          "description": "Remove group colouring."
        }
      },
      "required": [
        "folder"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_task_plan",
    "description": "Create a linked todo list (Tasks/<name>.md) for a job, area or phase.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Short list/file name."
        },
        "goal": {
          "type": "string",
          "description": "One-line completion goal."
        },
        "items": {
          "type": "array",
          "description": "Ordered work items (up to 60).",
          "items": {
            "type": "object",
            "properties": {
              "text": {
                "type": "string",
                "description": "Imperative checkable item."
              },
              "owner": {
                "type": "string",
                "description": "Agent id (m1.w2), lead or user; omit if open."
              },
              "after": {
                "type": "array",
                "description": "Prerequisite item ids, e.g. [\"T1\"].",
                "items": {
                  "type": "string",
                  "description": "Item id."
                }
              }
            },
            "required": [
              "text"
            ],
            "additionalProperties": false
          }
        },
        "part_of": {
          "type": "string",
          "description": "Parent task file; default yours or job's."
        }
      },
      "required": [
        "name",
        "items"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "brain_task",
    "description": "Update brain todo list: claim, done (with proof), block (reason), add, assign, reopen or drop. Returns progress and free items. Defaults to your list.",
    "parameters": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "claim, done, block, add, assign, reopen, or drop.",
          "enum": [
            "claim",
            "done",
            "block",
            "add",
            "assign",
            "reopen",
            "drop"
          ]
        },
        "ids": {
          "type": "array",
          "description": "Item ids, e.g. [\"T2\",\"T3\"].",
          "items": {
            "type": "string",
            "description": "Item id."
          }
        },
        "result": {
          "type": "string",
          "description": "done: proof (path/command). block/drop: reason. reopen: defect."
        },
        "text": {
          "type": "string",
          "description": "add: single imperative item."
        },
        "items": {
          "type": "array",
          "description": "add: batch of items.",
          "items": {
            "type": "object",
            "properties": {
              "text": {
                "type": "string",
                "description": "Item."
              },
              "owner": {
                "type": "string",
                "description": "Agent id, lead or user; omit if open."
              },
              "after": {
                "type": "array",
                "description": "Prerequisite ids.",
                "items": {
                  "type": "string",
                  "description": "Item id."
                }
              }
            },
            "required": [
              "text"
            ],
            "additionalProperties": false
          }
        },
        "owner": {
          "type": "string",
          "description": "assign/add: target owner (agent id, lead or user)."
        },
        "file": {
          "type": "string",
          "description": "Task file name; omit for your list."
        }
      },
      "required": [
        "action"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_brain_rw() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_BRAIN_RW))
}

const RAW_MANAGER_ALL: &str = r#"[
  {
    "name": "manager_list",
    "description": "List all available managers (built-in and custom) with their id, title, short selection instruction, section, skills, and node/file counts, plus which manager (if any) is currently open in the UI.",
    "parameters": {
      "type": "object",
      "properties": {
        "section": {
          "type": "string",
          "description": "Optional section id or title filter."
        },
        "include_skills": {
          "type": "boolean",
          "description": "Set true to also include available library skill ids, titles, and use lines for wiring skill nodes."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_get",
    "description": "Read one manager in full: title, selection instruction (use), system prompt, skills, workerSkills, and full node-graph environment (nodes, edges, spaces).",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Manager preset id (e.g. \"design\", \"research\", or custom id)."
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_save",
    "description": "Create a new custom manager or update an existing manager (title, short selection instruction seen by the main AI, system prompt, skills, worker_skills, files/folders, level, effort, minutes, delegate/preset flags, or section).",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Lowercase kebab-case id (e.g. \"security-auditor\"). Omit on create to auto-generate from title."
        },
        "title": {
          "type": "string",
          "description": "Display name (e.g. \"Security Auditor\")."
        },
        "use": {
          "type": "string",
          "description": "Short selection instruction (<=320 chars) the main AI reads when deciding whether to pick this manager."
        },
        "prompt": {
          "type": "string",
          "description": "Core system prompt / behavior instructions for the manager."
        },
        "phase": {
          "type": "string",
          "description": "concept | research | design | build | compose | review",
          "enum": [
            "concept",
            "research",
            "design",
            "build",
            "compose",
            "review"
          ]
        },
        "skills": {
          "type": "array",
          "description": "Skill ids attached to this manager.",
          "items": {
            "type": "string",
            "description": "Skill id."
          }
        },
        "worker_skills": {
          "type": "array",
          "description": "Default skill ids this manager passes to its workers.",
          "items": {
            "type": "string",
            "description": "Skill id."
          }
        },
        "files": {
          "type": "array",
          "description": "Reference files/folders to wire into the manager environment.",
          "items": {
            "type": "string",
            "description": "File or folder path."
          }
        },
        "level": {
          "type": "string",
          "description": "low | medium | high",
          "enum": [
            "low",
            "medium",
            "high"
          ]
        },
        "effort": {
          "type": "string",
          "description": "low | medium | high | xhigh | max",
          "enum": [
            "low",
            "medium",
            "high",
            "xhigh",
            "max"
          ]
        },
        "minutes": {
          "type": "integer",
          "description": "Timeout in minutes (1-120).",
          "minimum": 1,
          "maximum": 120
        },
        "delegate": {
          "type": "boolean",
          "description": "Whether this manager can spawn workers (default true)."
        },
        "architect": {
          "type": "boolean",
          "description": "Whether this manager publishes build structure for waiting builders."
        },
        "early": {
          "type": "boolean",
          "description": "Whether waiting managers can start once it publishes its contract."
        },
        "reopen": {
          "type": "boolean",
          "description": "Whether it may reopen finished agents with feedback."
        },
        "tests": {
          "type": "boolean",
          "description": "Whether it runs only after all needed inputs finish."
        },
        "coach": {
          "type": "boolean",
          "description": "Whether it coaches running teammates with skills."
        },
        "alone": {
          "type": "boolean",
          "description": "Whether this specialist commonly runs as a solo lane."
        },
        "beside": {
          "type": "boolean",
          "description": "Whether this manager starts alongside primary lanes."
        },
        "section_id": {
          "type": "string",
          "description": "Target section id in the Managers list."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_node",
    "description": "Create, edit, scale, wire, or organize nodes and spaces directly inside a manager's ComfyUI-style environment graph (including hub node, prompt, skill, subskill, file/created file, folder, wires, and spaces).",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Manager id."
        },
        "action": {
          "type": "string",
          "description": "add_node | update_node | remove_node | connect | disconnect | add_space | update_space | remove_space",
          "enum": [
            "add_node",
            "update_node",
            "remove_node",
            "connect",
            "disconnect",
            "add_space",
            "update_space",
            "remove_space"
          ]
        },
        "node_type": {
          "type": "string",
          "description": "For add_node: prompt | skill | subskill | file | folder",
          "enum": [
            "prompt",
            "skill",
            "subskill",
            "file",
            "folder"
          ]
        },
        "node_id": {
          "type": "string",
          "description": "Target node id for update_node / remove_node (use the manager node id e.g. \"n-hub\" to edit the core Manager hub node)."
        },
        "title": {
          "type": "string",
          "description": "Node or space title."
        },
        "name": {
          "type": "string",
          "description": "Filename when creating a new file node (e.g. \"rules.md\")."
        },
        "use": {
          "type": "string",
          "description": "Short trigger/instruction: \"When to pick\" on manager hub, \"What this skill holds / when to read it\" on skill, or \"When to read this sub-skill\" on subskill."
        },
        "text": {
          "type": "string",
          "description": "Prompt body, full Markdown skill/subskill instructions, or contents for a new file node."
        },
        "skill_id": {
          "type": "string",
          "description": "Library skill id for skill or subskill node."
        },
        "path": {
          "type": "string",
          "description": "Existing file or folder path for file/folder node."
        },
        "note": {
          "type": "string",
          "description": "Short note for file/folder context."
        },
        "phase": {
          "type": "string",
          "description": "Manager hub phase: concept | research | design | build | compose | review",
          "enum": [
            "concept",
            "research",
            "design",
            "build",
            "compose",
            "review"
          ]
        },
        "level": {
          "type": "string",
          "description": "Manager hub reasoning level: low | medium | high",
          "enum": [
            "low",
            "medium",
            "high"
          ]
        },
        "effort": {
          "type": "string",
          "description": "Manager hub effort: low | medium | high | xhigh | max",
          "enum": [
            "low",
            "medium",
            "high",
            "xhigh",
            "max"
          ]
        },
        "minutes": {
          "type": "integer",
          "description": "Manager hub timeout in minutes (1-120).",
          "minimum": 1,
          "maximum": 120
        },
        "delegate": {
          "type": "boolean",
          "description": "Manager hub flag: whether it can spawn workers."
        },
        "to_port": {
          "type": "string",
          "description": "Target port when connecting: prompt | skills | worker_skills | subskills | context",
          "enum": [
            "prompt",
            "skills",
            "worker_skills",
            "subskills",
            "context"
          ]
        },
        "from": {
          "type": "string",
          "description": "Source node id for connect/disconnect."
        },
        "to": {
          "type": "string",
          "description": "Target node id (for connect/disconnect, or target node when adding a node e.g. parent skill id for a subskill or skill id for a context file)."
        },
        "edge_id": {
          "type": "string",
          "description": "Edge id for disconnect."
        },
        "space_id": {
          "type": "string",
          "description": "Space id for update_space / remove_space."
        },
        "x": {
          "type": "integer",
          "description": "Canvas X position for node or space."
        },
        "y": {
          "type": "integer",
          "description": "Canvas Y position for node or space."
        },
        "w": {
          "type": "integer",
          "description": "Width in canvas px (nodes: 190-760; spaces: >=160)."
        },
        "h": {
          "type": "integer",
          "description": "Height in canvas px (nodes: 90-960; spaces: >=120)."
        },
        "connect": {
          "type": "boolean",
          "description": "Auto-connect newly added node (default true)."
        }
      },
      "required": [
        "id",
        "action"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_section",
    "description": "Organize the Managers list: create, rename, collapse/expand, or delete sections, or move/reorder a manager into a section.",
    "parameters": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "create | rename | toggle | delete | move_manager",
          "enum": [
            "create",
            "rename",
            "toggle",
            "delete",
            "move_manager"
          ]
        },
        "section_id": {
          "type": "string",
          "description": "Section id (required for rename, toggle, delete, move_manager)."
        },
        "title": {
          "type": "string",
          "description": "Section title (for create/rename)."
        },
        "collapsed": {
          "type": "boolean",
          "description": "Explicit collapse state (for toggle)."
        },
        "manager_id": {
          "type": "string",
          "description": "Manager id (for move_manager)."
        },
        "index": {
          "type": "integer",
          "description": "Optional 0-based index within target section (for move_manager).",
          "minimum": 0
        }
      },
      "required": [
        "action"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_delete",
    "description": "Delete a custom manager, or revert a customized built-in manager back to its built-in defaults.",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Manager id to delete or revert."
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_open",
    "description": "Open the Managers Studio UI in the middle of the Zenith window, optionally opening a specific manager's node environment (and optionally its Skill markdown editor window).",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Optional manager id to open straight into its node canvas; omit to show the Managers list."
        },
        "node_id": {
          "type": "string",
          "description": "Optional skill or subskill node id inside `id` to open directly in the Skill markdown editor window."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  }
]"#;
fn group_manager_all() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_MANAGER_ALL))
}

const RAW_MANAGER_READ: &str = r#"[
  {
    "name": "manager_list",
    "description": "List all available managers (built-in and custom) with their id, title, short selection instruction, section, skills, and node/file counts, plus which manager (if any) is currently open in the UI.",
    "parameters": {
      "type": "object",
      "properties": {
        "section": {
          "type": "string",
          "description": "Optional section id or title filter."
        },
        "include_skills": {
          "type": "boolean",
          "description": "Set true to also include available library skill ids, titles, and use lines for wiring skill nodes."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "manager_get",
    "description": "Read one manager in full: title, selection instruction (use), system prompt, skills, workerSkills, and full node-graph environment (nodes, edges, spaces).",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Manager preset id (e.g. \"design\", \"research\", or custom id)."
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_manager_read() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_MANAGER_READ))
}

const RAW_DECISION: &str = r#"[
  {
    "name": "decision_ask",
    "description": "Ask TypeSafe Jev fast typed questions (~0.1-0.5s) for repeated/batched bounded judgements (classify, route, gate, score, yes/no). Ask judgements, not decisions; 1 judgement/question; noul >0.7 yes, <0.3 no. Not for system questions, health checks, or trivial single checks; writes no text.",
    "parameters": {
      "type": "object",
      "properties": {
        "state": {
          "type": "string",
          "description": "Relevant text/record with named fields (omit unneeded prose)."
        },
        "questions": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "description": "Short snake_case id for the answer key."
              },
              "type": {
                "type": "string",
                "enum": [
                  "noul",
                  "choice",
                  "score"
                ],
                "description": "noul (P(true)), choice (one option), score (ordered level)."
              },
              "instructions": {
                "type": "string",
                "description": "One concrete at-a-glance judgement (no preamble, no \"and\"/\"or\" conditions)."
              },
              "options": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "choice only: 2-255 option names."
              },
              "descriptions": {
                "type": "object",
                "description": "choice only: optional option -> meaning map."
              },
              "levels": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "score only: 2-10 standalone level descriptions, lowest first."
              },
              "criteria": {
                "type": "object",
                "description": "noul only: optional {\"true\": \"...\", \"false\": \"...\"}."
              }
            },
            "required": [
              "name",
              "type",
              "instructions"
            ],
            "additionalProperties": false
          },
          "description": "1-32 questions evaluated together against state."
        }
      },
      "required": [
        "state",
        "questions"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_decision() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_DECISION))
}

const RAW_DECISION_GRANT: &str = r#"[
  {
    "name": "decision_grant",
    "description": "Grant or revoke decision_ask for an agent (effective next step). Give for repeated bounded judgements; omit for pure building/writing/single checks.",
    "parameters": {
      "type": "object",
      "properties": {
        "agent": {
          "type": "string",
          "description": "Agent id (e.g. \"m2\", \"m1.w1\") or exact name."
        },
        "use": {
          "type": "boolean",
          "description": "true grants decision_ask; false revokes."
        }
      },
      "required": [
        "agent",
        "use"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_decision_grant() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_DECISION_GRANT))
}

const RAW_SKILL_ALL: &str = r#"[
  {
    "name": "get_skill",
    "description": "Find and read skills (tested procedures, rules and checks for a domain or workflow): search by task (`query`), read one in full (`id`), load a companion file (`file`), or list all (no arguments). Call it before domain, workflow, debugging, design or verification work instead of guessing a procedure.",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Task, domain or symptom in plain words, e.g. \"debug flaky test\", \"slide deck\", \"three.js performance\"."
        },
        "id": {
          "type": "string",
          "description": "Exact skill id to read in full."
        },
        "file": {
          "type": "string",
          "description": "With id: a file inside a folder skill, e.g. \"references/model-profiles.md\"."
        },
        "tags": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Optional tag filter(s)."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 15,
          "description": "Maximum ranked matches to return (default 6)."
        },
        "full": {
          "type": "boolean",
          "description": "When searching by query, include the top matching skill's full body inline."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "skill_save",
    "description": "Save a custom skill for all agents (only when user asks or in Skillcreator; see skill-creator). Keep body short since every using agent loads it. Needs replace: true to overwrite.",
    "parameters": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Lowercase kebab-case (<=40 chars), e.g. \"release-notes\"."
        },
        "title": {
          "type": "string",
          "description": "Short title (<=60 chars)."
        },
        "use": {
          "type": "string",
          "description": "One sentence (<=220 chars) opening with \"Use when...\": trigger and scope (used to select skills)."
        },
        "body": {
          "type": "string",
          "description": "Short imperative rules, numbers, checks, traps (15-45 lines, <4000 chars; max 8000)."
        },
        "tags": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Optional domain tags for smart search."
        },
        "triggers": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Optional realistic trigger phrases for smart search."
        },
        "sources": {
          "type": "string",
          "description": "Optional origin/licence."
        },
        "replace": {
          "type": "boolean",
          "description": "true to overwrite existing id (read first)."
        }
      },
      "required": [
        "id",
        "title",
        "use",
        "body"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_skill_all() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_SKILL_ALL))
}

const RAW_SKILL_READ: &str = r#"[
  {
    "name": "get_skill",
    "description": "Find and read skills (tested procedures, rules and checks for a domain or workflow): search by task (`query`), read one in full (`id`), load a companion file (`file`), or list all (no arguments). Call it before domain, workflow, debugging, design or verification work instead of guessing a procedure.",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Natural-language task, domain, symptom, or keywords (e.g. \"debug flaky test\", \"faux product ui demo\", \"context budget\")."
        },
        "id": {
          "type": "string",
          "description": "Exact skill id to read in full."
        },
        "file": {
          "type": "string",
          "description": "With id: a file inside a folder skill, e.g. \"references/model-profiles.md\"."
        },
        "tags": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Optional tag filter(s)."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 15,
          "description": "Maximum ranked matches to return (default 6)."
        },
        "full": {
          "type": "boolean",
          "description": "When searching by query, include the top matching skill's full body inline."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  }
]"#;
fn group_skill_read() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_SKILL_READ))
}

const RAW_PLUGIN: &str = r#"[
  {
    "name": "plugin_list",
    "description": "List installed plugins and MCP servers (ids, versions, capabilities); check before editing or /plugin.",
    "parameters": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "plugin_read",
    "description": "Read a file inside an installed plugin before editing.",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "path"
      ],
      "properties": {
        "id": {
          "type": "string",
          "description": "Plugin id."
        },
        "path": {
          "type": "string",
          "description": "Plugin-relative path, e.g. package.json."
        }
      }
    }
  },
  {
    "name": "plugin_write",
    "description": "Write a file in an installed plugin (manifest must still declare skills/tools). Call plugin_reload afterwards.",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "path",
        "content"
      ],
      "properties": {
        "id": {
          "type": "string",
          "description": "Plugin id."
        },
        "path": {
          "type": "string",
          "description": "Plugin-relative path."
        },
        "content": {
          "type": "string",
          "description": "Full new file content."
        }
      }
    }
  },
  {
    "name": "plugin_reload",
    "description": "Reload an edited plugin to apply changes after plugin_write.",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "type": "string",
          "description": "Plugin id."
        }
      }
    }
  },
  {
    "name": "connect_mcp",
    "description": "Connect an MCP server the user asked for, after reading its docs: GitHub url (repo with server.json), npm package + args, a program on this computer (command and args, with env and cwd), or a hosted server (endpoint + sign-in headers). Read its README first (outside the workspace is fine), install dependencies via shell. The user approves it.",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "url": {
          "type": "string",
          "description": "GitHub repo URL (with plugin for a marketplace)."
        },
        "plugin": {
          "type": "string",
          "description": "Marketplace plugin name."
        },
        "package": {
          "type": "string",
          "description": "npm package name."
        },
        "version": {
          "type": "string",
          "description": "Exact version, optional."
        },
        "command": {
          "type": "string",
          "description": "Program on this computer: PATH name or full path."
        },
        "args": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "Arguments from the docs."
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          },
          "description": "Environment variables the docs or user name."
        },
        "cwd": {
          "type": "string",
          "description": "Working folder, full path."
        },
        "endpoint": {
          "type": "string",
          "description": "Hosted server: its https address (http only for this computer)."
        },
        "headers": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          },
          "description": "With endpoint: sign-in headers, e.g. {\"Authorization\":\"Bearer <token>\"}."
        },
        "title": {
          "type": "string",
          "description": "Display name."
        }
      }
    }
  }
]"#;
fn group_plugin() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_PLUGIN))
}

const RAW_DESIGN_ALL: &str = r#"[
  {
    "name": "design_list",
    "description": "List Zenith design systems (Void & Silk, Nordic Paper, Poster Giant, Amber CRT, Atelier Stone, System.css, Field Hardware, Monograph E-Ink, Broadsheet, Bauhaus Dessau, Precision Studio, NeoBrutalism, Swiss International, Liquid Glass, 98.css, NES.css, TuiCss, Arwes, Wired Elements, ascii/ui, clay.css, Frontend Slides), slide templates, and custom designs.",
    "parameters": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "design_get",
    "description": "Read a design in full: design systems return tokens, colours, typography, layout, depth, motion, component CSS and rules; slide templates return overview plus sections (pass section to read one); custom designs return style guide. Read before styling.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Design name or id from design_list."
        },
        "section": {
          "type": "string",
          "description": "Optional section heading, e.g. \"Components\"."
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "design_use",
    "description": "Copy picked design to design/<id>/ (DESIGN.md plus template.html/scripts for slide templates). Run once, then point builders to design/<id>/DESIGN.md.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Design name or id from design_list."
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "design_save",
    "description": "Save a custom design to \"Custom designs\" (/design <name>); overwrites matching name. Renders html offscreen at 1200x630 as preview (build a real screen, not swatches).",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Design name (2-40 chars), e.g. \"Copper Editorial\"."
        },
        "description": {
          "type": "string",
          "description": "One sentence (<=160 chars): look and fit."
        },
        "style": {
          "type": "string",
          "description": "1-2 word style family, e.g. \"Editorial\"."
        },
        "colors": {
          "type": "array",
          "items": {
            "type": "string",
            "description": "Hex colour."
          },
          "description": "3-6 palette colours, primary first."
        },
        "fonts": {
          "type": "array",
          "items": {
            "type": "string",
            "description": "Font family."
          },
          "description": "1-3 typefaces."
        },
        "guide": {
          "type": "string",
          "description": "Plain style guide (<=4000 chars): bg/text hex, accent, type scale, radii, spacing, signature effect, 1 do and 1 avoid."
        },
        "html": {
          "type": "string",
          "description": "Self-contained sample HTML/CSS rendered at 1200x630 (no external scripts; inline SVG only)."
        }
      },
      "required": [
        "name",
        "description",
        "guide",
        "html"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_design_all() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_DESIGN_ALL))
}

const RAW_DESIGN_READ: &str = r#"[
  {
    "name": "design_list",
    "description": "List Zenith design systems (Void & Silk, Nordic Paper, Poster Giant, Amber CRT, Atelier Stone, System.css, Field Hardware, Monograph E-Ink, Broadsheet, Bauhaus Dessau, Precision Studio, NeoBrutalism, Swiss International, Liquid Glass, 98.css, NES.css, TuiCss, Arwes, Wired Elements, ascii/ui, clay.css, Frontend Slides), slide templates, and custom designs.",
    "parameters": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "design_get",
    "description": "Read a design in full: design systems return tokens, colours, typography, layout, depth, motion, component CSS and rules; slide templates return overview plus sections (pass section to read one); custom designs return style guide. Read before styling.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Design name or id from design_list."
        },
        "section": {
          "type": "string",
          "description": "Optional section heading, e.g. \"Components\"."
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "design_use",
    "description": "Copy picked design to design/<id>/ (DESIGN.md plus template.html/scripts for slide templates). Run once, then point builders to design/<id>/DESIGN.md.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Design name or id from design_list."
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_design_read() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_DESIGN_READ))
}

const RAW_DESIGN_LOOK: &str = r#"[
  {
    "name": "design_list",
    "description": "List Zenith design systems (Void & Silk, Nordic Paper, Poster Giant, Amber CRT, Atelier Stone, System.css, Field Hardware, Monograph E-Ink, Broadsheet, Bauhaus Dessau, Precision Studio, NeoBrutalism, Swiss International, Liquid Glass, 98.css, NES.css, TuiCss, Arwes, Wired Elements, ascii/ui, clay.css, Frontend Slides), slide templates, and custom designs.",
    "parameters": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "design_get",
    "description": "Read a design in full: design systems return tokens, colours, typography, layout, depth, motion, component CSS and rules; slide templates return overview plus sections (pass section to read one); custom designs return style guide. Read before styling.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Design name or id from design_list."
        },
        "section": {
          "type": "string",
          "description": "Optional section heading, e.g. \"Components\"."
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  }
]"#;
fn group_design_look() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_DESIGN_LOOK))
}

const RAW_IMAGE: &str = r#"[
  {
    "name": "view_image",
    "description": "See a picture (png, jpg, webp, gif, bmp, svg, avif) after this call; paths for several. A model without vision gets a description, steered by question.",
    "parameters": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Image path."
        },
        "paths": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "Several image paths (max 6)."
        },
        "question": {
          "type": "string",
          "description": "What to look for (steers the description)."
        }
      },
      "required": [],
      "additionalProperties": false
    }
  }
]"#;
fn group_image() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| parse(RAW_IMAGE))
}

/// Return the declared tool definition list for a named tool group.
#[must_use]
pub fn defs_for(group: &str) -> Option<Value> {
    match group {
        "shell" => Some(group_shell().clone()),
        "fs" => Some(group_fs().clone()),
        "view" => Some(group_view().clone()),
        "web" => Some(group_web().clone()),
        "browser" => Some(group_browser().clone()),
        "brain_ro" => Some(group_brain_ro().clone()),
        "brain_rw" => Some(group_brain_rw().clone()),
        "manager_all" => Some(group_manager_all().clone()),
        "manager_read" => Some(group_manager_read().clone()),
        "decision" => Some(group_decision().clone()),
        "decision_grant" => Some(group_decision_grant().clone()),
        "skill_all" => Some(group_skill_all().clone()),
        "skill_read" => Some(group_skill_read().clone()),
        "plugin" => Some(group_plugin().clone()),
        "design_all" => Some(group_design_all().clone()),
        "design_read" => Some(group_design_read().clone()),
        "design_look" => Some(group_design_look().clone()),
        "image" => Some(group_image().clone()),
        _ => None,
    }
}
