//! Prints the native Rust results that the IceRoot chain's builders in every JavaScript context
//! must reproduce.
//!
//! ```sh
//! cargo run --example id_vectors > ../test/vectors/wasm-native-id.json
//! ```
//!
//! Three transactions are built with the SDK's shared bindings, natively, from the development
//! recovery phrase of the stored vectors: a transfer, a name registration and a vote. For each, the
//! file holds the request (the scenario every context replays), the account it is built for, and
//! the results that do not depend on randomness: the transaction id, the unsigned bytes, the
//! signing payload, the fee and its floor, and the length. Signatures of ML-DSA-65 are hedged and
//! differ on every signing, so a signed transaction is checked by the decoder instead.

use iceroot_sdk::Profile;
use iceroot_sdk::profile::{Hrp, IdDevnetOptions};
use iceroot_sdk_bindings::id::build::Builder;
use iceroot_sdk_bindings::id::chain::{FeeScheduleHandle, IdChainHandle};
use iceroot_sdk_bindings::id::keys::IdKey;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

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
    let phrase = PHRASE.trim();
    let key = |index: u32| {
        IdKey::from_phrase(&profile, phrase.to_owned(), 0, index, String::new()).expect("a key")
    };
    let address = |index: u32| key(index).address(Hrp::Tice).expect("an address");

    let accounts: Vec<Value> = (0..3)
        .map(|index| {
            let key = key(index);
            let identity: Value = serde_json::from_str(&key.identity().expect("identity")).unwrap();
            json!({
                "index": index,
                "path": key.path(),
                "address": key.address(Hrp::Tice).unwrap(),
                "addressBytes": identity["address"],
                "keyId": identity["keyId"],
                "nodeId": identity["nodeId"],
                "publicKeySha256": hex::encode(Sha256::digest(key.public_key().unwrap())),
            })
        })
        .collect();

    let votes: Vec<Value> = (0..20)
        .map(|n| {
            let name = format!("validator{}{}", 'a', char::from(b'a' + n));
            json!({ "validator": name, "basisPoints": 500 })
        })
        .collect();
    let scenarios = [
        json!({
            "name": "transfer to two recipients",
            "kind": "transfer",
            "sender": 1,
            "nonce": "1",
            "options": { "memo": "gate" },
            "outputs": [
                { "address": address(2), "amount": "1500000000000000000" },
                { "address": address(0), "amount": "1" },
            ],
        }),
        json!({
            "name": "name registration",
            "kind": "name-register",
            "sender": 2,
            "nonce": "1",
            "options": { "nameListVersion": 1 },
            "nameToRegister": "alice",
        }),
        json!({
            "name": "vote for twenty validators",
            "kind": "vote",
            "sender": 0,
            "nonce": "2",
            "options": {},
            "entries": votes,
        }),
    ];

    let built: Vec<Value> = scenarios
        .iter()
        .map(|scenario| {
            let sender = u32::try_from(scenario["sender"].as_u64().unwrap()).unwrap();
            let builder = Builder::new(
                &chain,
                &FeeScheduleHandle::first_milestone(),
                &address(sender),
                scenario["nonce"].as_str().unwrap(),
                &scenario["options"].to_string(),
            )
            .expect("a builder");
            let draft = match scenario["kind"].as_str().unwrap() {
                "transfer" => builder.transfer(&scenario["outputs"].to_string()),
                "name-register" => {
                    builder.name_register(scenario["nameToRegister"].as_str().unwrap())
                }
                "vote" => builder.vote(&scenario["entries"].to_string()),
                other => panic!("no scenario of kind {other}"),
            }
            .expect("a draft");
            let summary: Value = serde_json::from_str(&draft.summary()).unwrap();
            json!({
                "scenario": scenario,
                "id": draft.id(),
                "unsignedHex": hex::encode(draft.unsigned_bytes().unwrap()),
                "signingPayload": hex::encode(draft.signing_payload()),
                "fee": summary["fee"],
                "feeFloor": summary["feeFloor"],
                "length": summary["length"],
                "signatureCount": summary["signatureCount"],
                "members": summary["members"],
            })
        })
        .collect();

    let out = json!({
        "format": "iceroot-sdk-native-id/1",
        "network": network,
        "accounts": accounts,
        "builds": built,
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}
