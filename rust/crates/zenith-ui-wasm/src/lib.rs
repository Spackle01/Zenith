//! Thin WASM C-ABI boundary wrapping safe `zenith_ui` linear-memory calls.

use serde_json::Value;
use std::cell::RefCell;
use std::slice;

thread_local! {
    static LAST_RESULT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Allocate `len` bytes inside linear memory for host UTF-8 input.
#[unsafe(no_mangle)]
pub extern "C" fn zui_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer previously allocated by `zui_alloc`.
///
/// # Safety
/// `ptr` and `cap` must match an unfreed allocation returned by `zui_alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zui_free(ptr: *mut u8, cap: usize) {
    if !ptr.is_null() && cap > 0 {
        // SAFETY: caller passes exact pointer/capacity obtained from `zui_alloc`.
        let _ = unsafe { Vec::from_raw_parts(ptr, 0, cap) };
    }
}

/// Invoke `zenith_ui::dispatch(op, params)` and store serialized JSON result in `LAST_RESULT`.
/// Returns `0` on success, `1` on error.
///
/// # Safety
/// `op_ptr..op_ptr+op_len` and `arg_ptr..arg_ptr+arg_len` must point to readable UTF-8 bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zui_call(
    op_ptr: *const u8,
    op_len: usize,
    arg_ptr: *const u8,
    arg_len: usize,
) -> u32 {
    // SAFETY: host allocated buffers of these lengths in linear memory.
    let op_bytes = unsafe { slice::from_raw_parts(op_ptr, op_len) };
    // SAFETY: host allocated buffers of these lengths in linear memory.
    let arg_bytes = unsafe { slice::from_raw_parts(arg_ptr, arg_len) };
    let op = std::str::from_utf8(op_bytes).unwrap_or("");
    let params: Value = std::str::from_utf8(arg_bytes)
        .ok()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or(Value::Null);

    let (code, payload) = match zenith_ui::dispatch(op, &params) {
        Ok(val) => (
            0u32,
            serde_json::to_vec(&val).unwrap_or_else(|_| b"null".to_vec()),
        ),
        Err(err) => (1u32, err.into_bytes()),
    };
    LAST_RESULT.with(|cell| *cell.borrow_mut() = payload);
    code
}

/// Pointer to the latest UTF-8 response buffer written by `zui_call`.
#[unsafe(no_mangle)]
pub extern "C" fn zui_result_ptr() -> *const u8 {
    LAST_RESULT.with(|cell| cell.borrow().as_ptr())
}

/// Byte length of the latest UTF-8 response buffer written by `zui_call`.
#[unsafe(no_mangle)]
pub extern "C" fn zui_result_len() -> usize {
    LAST_RESULT.with(|cell| cell.borrow().len())
}
