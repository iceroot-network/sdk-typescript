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
//! under, or `null` for the chain. Each transaction is read by Heartwood's decoder and its
//! signatures and proofs of possession are verified by Heartwood's verifier, as a node would.
//! The program prints one line per transaction and exits with 1 at the first that does not verify.

use std::io::Read;

use iceroot_sdk::Profile;
use iceroot_sdk::profile::IdDevnetOptions;
use iceroot_sdk_bindings::id::build::Signed;
use iceroot_sdk_bindings::id::chain::{Ceremony, IdChainHandle};
use iceroot_sdk_bindings::id::keys::IdKey;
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
        let result = Signed::decode(&bytes)
            .and_then(|signed| signed.verify(&chain, ceremony.as_ref(), key.as_ref()));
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
    std::process::exit(i32::from(failed != 0));
}
