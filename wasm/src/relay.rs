//! What a host needs to talk to any node, whichever chain's formats it uses: the check of a relay's
//! URL, the node's request allowance and the wait after a refusal for too many requests.
//!
//! These exports are in both WebAssembly modules (the core module and the module of the IceRoot
//! chain's own formats), because each module's wrapper keeps to the node's rate limit by itself and
//! the two modules share nothing at run time.

use iceroot_sdk_bindings::api::{self, Budget};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::error::Result;

/// The node's request allowance, spent before each request (the reference implementation allows
/// 100 requests per 60 seconds per client address by default).
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct RequestBudgetHandle {
    budget: Budget,
}

#[wasm_bindgen]
impl RequestBudgetHandle {
    /// A budget of `requests` per `window_ms` milliseconds.
    #[wasm_bindgen(constructor)]
    pub fn new(requests: u32, window_ms: f64) -> RequestBudgetHandle {
        RequestBudgetHandle {
            budget: Budget::new(requests, window_ms),
        }
    }

    /// Takes one request at `now_ms` (any monotonic clock): 0 when granted, else the milliseconds
    /// to wait before asking again.
    pub fn acquire(&mut self, now_ms: f64) -> f64 {
        self.budget.acquire(now_ms)
    }

    /// Records that the node asked to wait `wait_ms` milliseconds at `now_ms`.
    #[wasm_bindgen(js_name = blockFor)]
    pub fn block_for(&mut self, now_ms: f64, wait_ms: f64) {
        self.budget.block_for(now_ms, wait_ms);
    }
}

/// The wait in milliseconds before retry number `attempt` (from 0) after HTTP 429, or `undefined`
/// when the retries are spent: 2 s doubling up to 30 s, three retries, or the node's own
/// `Retry-After` when that is longer.
#[wasm_bindgen(js_name = backoffDelay)]
pub fn backoff_delay(attempt: u32, retry_after_ms: Option<f64>) -> Option<f64> {
    api::backoff_delay(attempt, retry_after_ms)
}

/// `url` as a relay URL: `http` or `https`, a host, no credentials, query string or fragment;
/// trailing slashes removed.
#[wasm_bindgen(js_name = checkRelay)]
pub fn check_relay(url: &str) -> Result<String> {
    api::check_relay(url)
}
