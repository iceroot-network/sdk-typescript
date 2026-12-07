//! The wait for a transaction to be final and the finality capability, in the ID module only.
//!
//! Every type and function here wraps the one of the same name in the shared bindings'
//! `id::wait` and `id::api` modules, which the native plugin shares: this module adds the exports
//! and the handles, and no logic. Structured values cross as JSON text and the body of a response
//! as a byte array. Nothing here waits, reads a clock or does I/O: the host sends each request and
//! sleeps between two of them.

use iceroot_sdk_bindings::id as shared;
use iceroot_sdk_bindings::id::wait::FinalityWait;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::error::Result;
use crate::id::IdSession;
use crate::id_indexer::IdIndexerSession;
use crate::profile::ProfileHandle;

/// The wait for one transaction to be final: a state machine the host drives. It says what to ask
/// next, keeps the decoder of the request that is outstanding, and reads each answer.
#[wasm_bindgen]
#[derive(Debug)]
pub struct IdFinalityWait {
    wait: FinalityWait,
}

#[wasm_bindgen]
impl IdFinalityWait {
    /// A wait for the transaction `transaction` (64 hexadecimal digits) whose block is not known.
    #[wasm_bindgen(constructor)]
    pub fn new(transaction: &str) -> Result<IdFinalityWait> {
        FinalityWait::new(transaction).map(|wait| IdFinalityWait { wait })
    }

    /// A wait for a transaction whose block is known: `block` is JSON `{ index, hash }`.
    #[wasm_bindgen(js_name = inBlockOf)]
    pub fn in_block_of(transaction: &str, block: &str) -> Result<IdFinalityWait> {
        FinalityWait::in_block_of(transaction, block).map(|wait| IdFinalityWait { wait })
    }

    /// What to ask next, or the end of the wait, in JSON.
    pub fn next(&self) -> String {
        self.wait.next()
    }

    /// What the wait knows, in JSON.
    pub fn progress(&self) -> String {
        self.wait.progress()
    }

    /// The request for the step `pool`, `inBlock` or `status`, to send to the relay of `session`,
    /// in JSON.
    pub fn request(&mut self, session: &IdSession) -> Result<String> {
        self.wait.request(session.inner())
    }

    /// The request for the step `locate`, to send to the indexer of `indexer`, in JSON.
    #[wasm_bindgen(js_name = requestLocate)]
    pub fn request_locate(&mut self, indexer: &IdIndexerSession) -> Result<String> {
        self.wait.request_locate(indexer.inner())
    }

    /// Hands the wait the answer to the request that is outstanding: the HTTP status, the response
    /// headers (a JSON array of `[name, value]` pairs) and the body. Returns the next step, in JSON.
    pub fn feed(&mut self, status: u16, headers: &str, body: &[u8]) -> Result<String> {
        self.wait.feed(status, headers, body)
    }

    /// The data (JSON) of a `block.finalized` event of the indexer's stream. Returns the next step.
    #[wasm_bindgen(js_name = finalizedBlock)]
    pub fn finalized_block(&mut self, data: &str) -> Result<String> {
        self.wait.finalized_block(data)
    }

    /// The answer of `finalityStall` (JSON), kept for `progress`.
    pub fn stall(&mut self, answer: &str) -> Result<()> {
        self.wait.stall(answer)
    }
}

/// The profile `profile` with the finality capability read from `configuration`, the answer to
/// `finalityConfiguration` (JSON): on exactly when it says the network enforces finality.
#[wasm_bindgen(js_name = idProfileWithFinality)]
pub fn id_profile_with_finality(
    profile: &ProfileHandle,
    configuration: &str,
) -> Result<ProfileHandle> {
    shared::api::profile_with_finality(profile.profile(), configuration).map(ProfileHandle::of)
}
