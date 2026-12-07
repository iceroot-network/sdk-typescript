//! The client of the IceRoot indexer, in the ID module only.
//!
//! Every type and function here wraps the one of the same name in the shared bindings'
//! `id::indexer`, `id::stream` and `id::facts` modules, which the native plugin shares: this
//! module adds the exports and the handles, and no logic. Structured values cross as JSON text,
//! the body of a response as a byte array, and the 64-bit values the bindings make as decimal
//! strings, as the shared bindings document. Nothing here waits, reads a clock or does I/O; the
//! host sends each request and feeds each chunk of the event stream.

use iceroot_sdk_bindings::id as shared;
use iceroot_sdk_bindings::id::indexer::IndexerSession;
use iceroot_sdk_bindings::id::stream::IndexerStream;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::error::Result;
use crate::id::IdCall;
use crate::profile::ProfileHandle;

/// The state of one indexer of the node API: held to the profile's chain, and checked once its
/// configuration and its status were read and agree.
#[wasm_bindgen]
#[derive(Debug)]
pub struct IdIndexerSession {
    session: IndexerSession,
}

#[wasm_bindgen]
impl IdIndexerSession {
    /// A session for an indexer of the network `network`, held to the chain `profile` pins.
    #[wasm_bindgen(constructor)]
    pub fn new(profile: &ProfileHandle, network: &str) -> Result<IdIndexerSession> {
        IndexerSession::new(profile.profile(), network).map(|session| IdIndexerSession { session })
    }

    /// Whether both answers were read and the indexer was accepted.
    #[wasm_bindgen(getter)]
    pub fn checked(&self) -> bool {
        self.session.is_checked()
    }

    /// The configuration request: one of the two calls an unchecked indexer can be asked.
    pub fn configuration(&self) -> IdCall {
        IdCall::of(self.session.configuration())
    }

    /// The status request: the other of the two.
    pub fn status(&self) -> IdCall {
        IdCall::of(self.session.status())
    }

    /// Reads the answer to [`IdIndexerSession::configuration`]; an indexer of another chain is
    /// refused. Returns the configuration in JSON.
    #[wasm_bindgen(js_name = acceptConfiguration)]
    pub fn accept_configuration(
        &mut self,
        status: u16,
        headers: &str,
        body: &[u8],
    ) -> Result<String> {
        self.session.accept_configuration(status, headers, body)
    }

    /// Reads the answer to [`IdIndexerSession::status`]; an indexer of another chain is refused.
    /// Returns the status in JSON.
    #[wasm_bindgen(js_name = acceptStatus)]
    pub fn accept_status(&mut self, status: u16, headers: &str, body: &[u8]) -> Result<String> {
        self.session.accept_status(status, headers, body)
    }

    /// Accepts the indexer once both answers are held. Returns the pin in JSON.
    pub fn accept(&mut self) -> Result<String> {
        self.session.accept()
    }

    /// The chain the indexer was found to serve, in JSON, once it is checked.
    pub fn pin(&self) -> Option<String> {
        self.session.pin()
    }

    /// Whether the status held says the indexer has indexed `height` (a decimal string).
    pub fn reaches(&self, height: &str) -> Result<()> {
        self.session.reaches(height)
    }

    /// How many blocks the indexer is behind its relay by the status held (a decimal string).
    pub fn lag(&self) -> Result<Option<String>> {
        self.session.lag()
    }

    /// One connection of the event stream, resuming at `cursor` (JSON, or empty text).
    #[wasm_bindgen(js_name = eventStream)]
    pub fn event_stream(&self, cursor: &str) -> Result<IdIndexerStream> {
        self.session
            .event_stream(cursor)
            .map(|stream| IdIndexerStream { stream })
    }

    /// Prepares `operation` with its arguments `args` (a JSON object), refused with
    /// `RelayNotChecked` until the indexer was accepted.
    pub fn prepare(&self, operation: &str, args: &str) -> Result<IdCall> {
        self.session.prepare(operation, args).map(IdCall::of)
    }
}

impl IdIndexerSession {
    /// The shared bindings' session, for the wait for finality.
    pub(crate) fn inner(&self) -> &IndexerSession {
        &self.session
    }
}

/// One connection of the indexer's event stream.
#[wasm_bindgen]
#[derive(Debug)]
pub struct IdIndexerStream {
    stream: IndexerStream,
}

#[wasm_bindgen]
impl IdIndexerStream {
    /// The request that opens this connection, in JSON.
    pub fn request(&self) -> String {
        self.stream.request()
    }

    /// Reads the head of the response before any byte of its body.
    pub fn open(&mut self, status: u16, headers: &str, body: &[u8]) -> Result<()> {
        self.stream.open(status, headers, body)
    }

    /// Reads the next chunk of the body (any size), in JSON: `{ outputs, error }`.
    pub fn push(&mut self, chunk: &[u8]) -> String {
        self.stream.push(chunk)
    }

    /// The connection ended, in JSON: `{ partialDropped, reconnect }`.
    pub fn end(&self) -> String {
        self.stream.end()
    }

    /// The advice for the next connection, in JSON: `{ delayMs, cursor, request }`.
    pub fn reconnect(&self) -> String {
        self.stream.reconnect()
    }

    /// Where a new connection resumes, in JSON.
    pub fn cursor(&self) -> String {
        self.stream.cursor()
    }

    /// The error that stopped the stream, in JSON, if one did.
    pub fn error(&self) -> Option<String> {
        self.stream.error()
    }
}

/// The page after the paged `answer`, given the `{ offset, limit }` that asked for it, in JSON; no
/// value when the list ends.
#[wasm_bindgen(js_name = idNextPage)]
pub fn id_next_page(answer: &str, asked: &str) -> Result<Option<String>> {
    shared::indexer::next_page(answer, asked)
}

/// The declaration a memo makes, in JSON: `{ operator?, host?, country?, complete }`.
#[wasm_bindgen(js_name = idDeclarationParse)]
pub fn id_declaration_parse(memo: &str) -> Result<String> {
    shared::facts::declaration_parse(memo)
}

/// The memo of the declaration `declaration` (JSON `{ operator?, host?, country? }`).
#[wasm_bindgen(js_name = idDeclarationBuild)]
pub fn id_declaration_build(declaration: &str) -> Result<String> {
    shared::facts::declaration_build(declaration)
}

/// `text` safe to show: every character a declaration refuses is written as an escape.
#[wasm_bindgen(js_name = idDeclarationEscape)]
pub fn id_declaration_escape(text: &str) -> String {
    shared::facts::declaration_escape(text)
}

/// The declaration the memo of `transaction` (JSON, the node's form) makes, if it has a memo.
#[wasm_bindgen(js_name = idDeclarationFromTransaction)]
pub fn id_declaration_from_transaction(transaction: &str) -> Result<Option<String>> {
    shared::facts::declaration_from_transaction(transaction)
}

/// The facts a display shows about a name, in JSON, from a `name` answer; the seconds need
/// `block_time_seconds`.
#[wasm_bindgen(js_name = idNameFacts)]
pub fn id_name_facts(answer: &str, block_time_seconds: Option<u32>) -> Result<String> {
    shared::facts::name_facts(answer, block_time_seconds)
}

/// The vote library's snapshot (JSON) of one read of the indexer's snapshot route: `pages` is a
/// JSON array of the answers in order.
#[wasm_bindgen(js_name = idVoteSnapshotFromIndexer)]
pub fn id_vote_snapshot_from_indexer(pages: &str) -> Result<String> {
    shared::facts::vote_snapshot_from_indexer(pages)
}
