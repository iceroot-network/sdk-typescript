//! WebAssembly bindings of the IceRoot SDK.
//!
//! This crate is the boundary between the SDK's Rust crates (`iceroot-sdk`, `iceroot-sdk-id` and
//! the legacy proof package) and the TypeScript wrapper. It adds no logic of its own: every key,
//! address, amount, signature and rule comes from those crates, so the results are identical to
//! native Rust. Arguments are read and answers written by sdk-rust's `iceroot-sdk-bindings`, which
//! the native Tauri plugin shares, so both implementations of the TypeScript interface read and
//! write the same JSON; this crate adds the exports, the JavaScript values and the handles that
//! keep the values in WebAssembly memory.
//!
//! The package ships three modules built from this crate, by its features: `core` (recovery
//! phrases, the keystore, the vote library and the profile), `id` (the IceRoot chain's own
//! formats: ML-DSA-65 keys, Bech32m addresses, the builders of the chain's transactions, its node
//! API of version 2 and the version 2 sign-in message) and `legacy` (the ownership proofs of Solar
//! addresses, which carry the classical secp256k1 code and nothing else does). The modules share
//! nothing at run time: a profile crosses between `core` and `id` as JSON.
//!
//! Rules for the whole crate:
//!
//! - Secret keys stay in WebAssembly memory. JavaScript receives public keys, addresses and
//!   signatures only, and a key handle's `release` wipes it. Phrases and passwords given as
//!   bytes are overwritten with zeros, and the keystore gives a decrypted phrase back as a new
//!   byte array for the caller to wipe. The stack lives in WebAssembly memory too, so the
//!   wrapper calls [`wipe_stack`] after every call into the module: what hashing, derivation,
//!   signing and decryption leave in their frames does not outlive the call.
//! - Untrusted input never causes a panic: every failure is a [`BindingError`] with the stable
//!   code and details of the crate that raised it, which the wrapper turns into its typed errors.
//! - No I/O. Requests to a node are made by the host language: the bindings build each request
//!   and decode each answer with the SDK's node API client, and the host sends them.
//! - Structured values cross the boundary as JSON text. Amounts and nonces are decimal strings,
//!   because JavaScript numbers cannot hold every `u64` or `u128`; the wrapper makes them `bigint`.

#![deny(unsafe_code)]
#![cfg_attr(
    not(test),
    deny(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )
)]

mod error;
#[cfg(feature = "id")]
mod id;
#[cfg(feature = "id")]
mod id_finality;
#[cfg(feature = "id")]
mod id_indexer;
#[cfg(feature = "core")]
mod keystore;
#[cfg(feature = "core")]
mod messages;
#[cfg(feature = "legacy")]
mod ownership;
#[cfg(feature = "core")]
mod phrase;
#[cfg(any(feature = "core", feature = "id"))]
mod profile;
#[cfg(any(feature = "core", feature = "id"))]
mod relay;
#[cfg(feature = "core")]
mod vote;

use wasm_bindgen::prelude::wasm_bindgen;
use zeroize::Zeroize;

pub use crate::error::BindingError;
#[cfg(feature = "id")]
pub use crate::id::{
    CeremonyHandle, IdAuthorization, IdBuilder, IdCall, IdChain, IdDraft, IdFeeSchedule,
    IdKeyHandle, IdSession, IdSigned, id_address_bytes, id_address_of_public_key, id_address_text,
    id_check_asset_id, id_check_base_units, id_check_name, id_format_root, id_parse_root,
    id_signing_facts,
};
#[cfg(feature = "id")]
pub use crate::id_finality::{IdFinalityWait, id_profile_with_finality};
#[cfg(feature = "id")]
pub use crate::id_indexer::{
    IdIndexerSession, IdIndexerStream, id_declaration_build, id_declaration_escape,
    id_declaration_from_transaction, id_declaration_parse, id_name_facts, id_next_page,
    id_vote_snapshot_from_indexer,
};
#[cfg(feature = "core")]
pub use crate::keystore::{
    keystore_armor, keystore_change_password, keystore_check_params, keystore_dearmor,
    keystore_decrypt, keystore_encrypt, keystore_inspect, keystore_is_weaker, keystore_reencrypt,
};
#[cfg(feature = "core")]
pub use crate::messages::sha256;
#[cfg(feature = "legacy")]
pub use crate::ownership::{SolarKeyHandle, ownership_call};
#[cfg(feature = "core")]
pub use crate::phrase::{check_phrase, generate_phrase};
#[cfg(any(feature = "core", feature = "id"))]
pub use crate::profile::ProfileHandle;
#[cfg(any(feature = "core", feature = "id"))]
pub use crate::relay::{RequestBudgetHandle, backoff_delay, check_relay};
#[cfg(feature = "core")]
pub use crate::vote::vote_call;

/// The version of these bindings.
#[wasm_bindgen(js_name = bindingsVersion)]
pub fn bindings_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

/// How much of the stack [`wipe_stack`] overwrites: more than a call into the module reaches,
/// except the ML-DSA-65 signer's. Hashing, the keystore's key derivation (about 11 KiB) and the
/// bindings' own frames stay within it. Key generation and signing work far deeper (a frame of
/// about 146 KiB), and the ID crate clears that part of the stack itself after each use of the
/// signer, so a copy of a key's seed is not found below this range.
const WIPED_STACK_BYTES: usize = 64 * 1024;

/// Overwrites with zeros the stack below the caller's frame.
///
/// In WebAssembly the stack of Rust (and of any C code linked into it) lives in the module's
/// memory, and a function that returns leaves the contents of its frame there until later calls
/// overwrite them. Hashing a phrase's checksum, deriving a key, signing and decrypting a keystore
/// leave copies of secrets in such frames: a keystore's entropy, the bytes of a key that
/// `release` wiped from its handle. The wrapper calls this after every call into the module,
/// when no frame of the module is in use, so none of those copies outlives the call. It writes
/// only to its own frame, below every frame in use, so it is safe at any time.
#[wasm_bindgen(js_name = wipeStack)]
pub fn wipe_stack() {
    let mut frame = [0u64; WIPED_STACK_BYTES / 8];
    frame.zeroize();
    core::hint::black_box(&frame);
}

/// Test seam of the bindings only (feature `fixed-aux`, which the test build of the package turns
/// on and the published build never does): the module's memory, so that the tests can check that
/// no copy of a secret is left in it.
#[cfg(feature = "fixed-aux")]
#[wasm_bindgen(js_name = wasmMemory)]
pub fn wasm_memory() -> wasm_bindgen::JsValue {
    wasm_bindgen::memory()
}

#[cfg(test)]
mod tests {
    //! The exports over the shared bindings, natively: the logic itself is tested in
    //! `iceroot-sdk-bindings`, and every export in WebAssembly by the package's tests.

    use super::*;
    #[cfg(feature = "id")]
    use serde_json::{Value, json};

    #[cfg(feature = "id")]
    #[test]
    fn an_id_transaction_is_built_signed_and_read_back_through_the_exports() {
        const ID_PROFILE: &str = r#"{"id":"id-devnet","backend":"iceroot","api":{"relays":["http://127.0.0.1:4003/api"]},"chain":{},"keyScheme":"slip10-mldsa65","coinType":1}"#;
        const NETWORK: &str = r#"{"name":"iceroot-devnet","chainId":27668,"hrp":"tice","genesisHash":"5c97bf2648551e10290801149f85a3fdd5c874d9dc2b1522e834152fb2e6b0f5","epoch":"2026-01-01T00:00:00Z","token":{"symbol":"ROOT","decimals":18},"slip44":1}"#;
        let profile = ProfileHandle::from_json(ID_PROFILE).unwrap();
        let chain = IdChain::load(&profile, NETWORK).unwrap();
        let phrase = "clean nice own erosion game hello beach side marble rescue civil airport song hand embody clay neutral leisure romance improve income genre work crouch";
        let mut key =
            IdKeyHandle::from_phrase(&profile, phrase.to_owned(), 0, 1, String::new()).unwrap();
        let sender = key.address("tice").unwrap();
        assert!(sender.starts_with("tice1"));
        let builder = IdBuilder::new(
            &chain,
            &IdFeeSchedule::first_milestone(),
            &sender,
            "1",
            r#"{"memo":"export"}"#,
        )
        .unwrap();
        let outputs = json!([{ "address": sender, "amount": id_parse_root("1.5").unwrap() }]);
        let draft = builder.transfer(&outputs.to_string()).unwrap();
        let signed = draft
            .attach(&format!("[{}]", draft.witness(0, &key).unwrap()))
            .unwrap();
        assert_eq!(signed.id(), draft.id());
        let read = IdSigned::decode(&signed.bytes()).unwrap();
        assert_eq!(read.id(), draft.id());
        let summary: Value = serde_json::from_str(&read.summary("tice").unwrap()).unwrap();
        assert_eq!(summary["kind"], "transfer");
        assert_eq!(summary["memo"], "export");
        key.release();
        assert!(key.released());
        assert_eq!(draft.witness(0, &key).unwrap_err().code(), "KeyReleased");
        // A valid address of the test network is no address of the main network.
        let refused = id_address_bytes("ice", &sender).unwrap_err();
        assert_eq!(refused.code(), "InvalidAddress");
        assert_eq!(refused.details()["reason"], "wrong_network");
    }

    #[cfg(feature = "core")]
    #[test]
    fn errors_keep_their_code_and_details() {
        assert_eq!(
            vote_call("nothing", "", "", "").unwrap_err().code(),
            "InvalidArgument"
        );
        assert_eq!(keystore_armor(b"x").len(), "irks:".len() + 2);
        assert_eq!(sha256(b"").len(), 32);
    }

    #[cfg(feature = "legacy")]
    #[test]
    fn a_solar_key_is_held_and_released() {
        let mut key = SolarKeyHandle::from_passphrase(&mut b"export test".to_vec()).unwrap();
        assert!(key.address().unwrap().starts_with('S'));
        key.release();
        assert_eq!(key.address().unwrap_err().code(), "KeyReleased");
        assert_eq!(ownership_call("nonce", "", "", 0.0).unwrap().len(), 64);
    }
}
