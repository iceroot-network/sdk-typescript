//! Verifies, natively, the transactions that the WebAssembly module signed.
//!
//! ```sh
//! node scripts/check-id-signatures.mjs
//! ```
//!
//! The script signs transactions in the module (the three transactions of the vectors check, a
//! transaction signed by a key the module generated, and the transactions that carry a proof of
//! possession for each role) and hands them to this program on standard input as
//! `{ "transactions": [{ "label", "hex", "account", "ceremony" }] }`. `account` is the phrase
//! account (0, 1 or 2) whose key is on record for the sender, or `null` for a transaction that
//! carries its own key; `ceremony` is the id of the genesis ceremony the transaction is signed
//! under, or `null` for the chain. A transaction of the asset release has `"configuration"` too,
//! the `/network/configuration` answer (JSON text) whose milestone turns the release on: it is
//! read under that milestone's rules ([`Signed::decode_under`]), as a wallet reads its history.
//! Each transaction is read by Heartwood's decoder and its
//! signatures and proofs of possession are verified by Heartwood's verifier, as a node would.
//! The input may also carry `"signIns": [{ "label", "request", "message", "signature", "origin",
//! "address", "nowMs", "against" }]`, the sign-in messages of version 2 that the module built and signed:
//! native Rust builds the message of the same `request` and it must equal the module's, then
//! checks the message and verifies the signature as a website's server does. `against` lists valid
//! signatures that must not verify the message (another key's, another chain's): each is refused
//! with `InvalidSignIn` and the reason `identity`.
//! The program prints one line per entry and exits with 1 if any does not verify.

use std::io::Read;

use iceroot_sdk::Profile;
use iceroot_sdk::profile::IdDevnetOptions;
use iceroot_sdk_bindings::id::api::Session;
use iceroot_sdk_bindings::id::build::Signed;
use iceroot_sdk_bindings::id::chain::{Ceremony, IdChainHandle};
use iceroot_sdk_bindings::id::keys::IdKey;
use iceroot_sdk_bindings::id::signin::{build_sign_in, verify_message, verify_sign_in};
use serde_json::{Value, json};

const PHRASE: &str = include_str!("../../test/vectors/id/devnet-fixtures/devnet-phrase.txt");
const GENESIS: &str = "5c97bf2648551e10290801149f85a3fdd5c874d9dc2b1522e834152fb2e6b0f5";

fn main() {
    let profile = Profile::id_devnet(IdDevnetOptions::default()).expect("the ID devnet profile");
    let network = json!({
        "name": "iceroot-devnet",
        "chainId": 27668,
        "hrp": "tice",
        "genesisHash": GENESIS,
        "epoch": "2026-01-01T00:00:00Z",
        "token": { "symbol": "ROOT", "decimals": 18 },
        "slip44": 1,
    });
    let chain = IdChainHandle::load(&profile, &network.to_string()).expect("the chain");

    let mut input = String::new();
    std::io::stdin()
        .read_to_string(&mut input)
        .expect("standard input");
    let input: Value = serde_json::from_str(&input).expect("the JSON on standard input");
    let transactions = input["transactions"].as_array().expect("transactions");
    assert!(!transactions.is_empty(), "no transaction to verify");

    let mut failed = 0;
    for entry in transactions {
        let label = entry["label"].as_str().expect("a label");
        let bytes = hex::decode(entry["hex"].as_str().expect("hex")).expect("hexadecimal text");
        let key = entry["account"].as_u64().map(|index| {
            IdKey::from_phrase(
                &profile,
                PHRASE.trim().to_owned(),
                0,
                u32::try_from(index).expect("an account number"),
                String::new(),
            )
            .expect("a key")
        });
        let ceremony = entry["ceremony"]
            .as_str()
            .map(|id| Ceremony::from_id(&chain, id).expect("the ceremony"));
        let decoded = match entry["configuration"].as_str() {
            None => Signed::decode(&bytes),
            Some(configuration) => {
                let mut session = Session::new(&profile, "iceroot-devnet").expect("a session");
                session
                    .accept_configuration(200, "[]", configuration.as_bytes())
                    .expect("the configuration");
                let facts = session.milestone_facts().expect("the milestone facts");
                Signed::decode_under(&bytes, &facts)
            }
        };
        let result =
            decoded.and_then(|signed| signed.verify(&chain, ceremony.as_ref(), key.as_ref()));
        match result {
            Ok(()) => println!("ok   {label}"),
            Err(error) => {
                println!("FAIL {label}: {} {}", error.code(), error);
                failed += 1;
            }
        }
    }
    println!(
        "{} transactions, {} verified, {failed} failed",
        transactions.len(),
        transactions.len() - failed
    );
    let sign_ins = input["signIns"].as_array().map_or(&[][..], Vec::as_slice);
    let mut sign_in_failed = 0;
    for entry in sign_ins {
        let text = |name: &str| entry[name].as_str().expect(name);
        let (message, signature) = (text("message"), text("signature"));
        let request = entry["request"].to_string();
        let expected =
            json!({ "origin": text("origin"), "publicKey": entry["request"]["publicKey"] });
        let now = entry["nowMs"].as_f64().expect("nowMs");
        let built = build_sign_in(&chain, &request).map(|native| native == message);
        let checked = verify_sign_in(&chain, message, &expected.to_string(), now, signature);
        let fields: Option<Value> = checked
            .as_deref()
            .ok()
            .and_then(|text| serde_json::from_str(text).ok());
        let key_hex = entry["request"]["publicKey"].as_str().expect("key");
        let plain = verify_message(&chain, message.as_bytes(), key_hex, signature);
        let refused = entry["against"]
            .as_array()
            .expect("against")
            .iter()
            .all(|other| {
                let signature = other["signature"].as_str().expect("a signature");
                let error = verify_sign_in(&chain, message, &expected.to_string(), now, signature)
                    .expect_err(other["label"].as_str().expect("a label"));
                error.code() == "InvalidSignIn"
                    && error.details()["reason"] == "identity"
                    && !verify_message(&chain, message.as_bytes(), key_hex, signature)
            });
        let ok = built == Ok(true)
            && plain
            && refused
            && fields.is_some_and(|fields| fields["address"] == text("address"));
        println!("{} {}", if ok { "ok  " } else { "FAIL" }, text("label"));
        sign_in_failed += usize::from(!ok);
    }
    println!(
        "{} sign-in messages, {} verified, {sign_in_failed} failed",
        sign_ins.len(),
        sign_ins.len() - sign_in_failed
    );
    std::process::exit(i32::from(failed + sign_in_failed != 0));
}
