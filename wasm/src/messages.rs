//! The SHA-256 digest, for the test seams of the package.

use iceroot_sdk_bindings::digest;
use wasm_bindgen::prelude::wasm_bindgen;

/// The SHA-256 of `data` (32 bytes).
#[wasm_bindgen]
pub fn sha256(data: &[u8]) -> Vec<u8> {
    digest::sha256(data)
}
