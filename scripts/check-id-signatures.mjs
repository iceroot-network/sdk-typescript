#!/usr/bin/env node
// Checks, natively, the signatures that the WebAssembly module makes.
//
//   node scripts/check-id-signatures.mjs
//
// test/shared/id-checks.js builds and signs transactions in the module: the three transactions
// of the vectors check, a transaction signed by a key the module generated, and the transactions
// that carry a proof of possession for each role (also in the genesis block, under the
// ceremony). This script hands them to wasm/examples/id_verify.rs, which reads each with
// Heartwood's decoder and verifies its signatures and proofs with Heartwood's verifier, as a node
// would. A signer that is wrong only in the WebAssembly build, or signs the wrong bytes, fails
// here although it still decodes. The published build (npm run build) is the one signing.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import "../test/shared/id-checks.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sdk = await import(join(root, "dist", "node", "index.js"));
const id = await import(join(root, "dist", "node", "id.js"));

const vectors = join(root, "test", "vectors");
const text = (file) => readFileSync(join(vectors, "id", file), "utf8");
const files = {
  I01: text("I01.jsonl"),
  I02: text("I02.jsonl"),
  I03: text("I03.jsonl"),
  I07: text("I07.jsonl"),
  I09: text("I09.jsonl"),
  I10: text("I10.jsonl"),
  I14: text("I14.jsonl"),
  phrase: text("devnet-fixtures/devnet-phrase.txt"),
  seeds: text("devnet-fixtures/devnet-seeds.json"),
  native: readFileSync(join(vectors, "wasm-native-id.json"), "utf8"),
};

function fail(message) {
  console.error(`check-id-signatures: ${message}`);
  process.exit(1);
}

const report = await globalThis.IceRootIdChecks.run({ sdk, id, files });
if (!report.ok) {
  fail(`the module's own checks failed first: ${JSON.stringify(report.failures)}`);
}
// 3 transactions of the vectors check, 1 of a generated key, 5 with a proof, 1 in the genesis block.
if (report.signed.length !== 10) {
  fail(`${report.signed.length} signed transactions were listed, not 10`);
}

// Sign-in messages of version 2, built and signed in the module: native Rust builds the same
// message from the same request, checks it and verifies the signature as a server does.
const signIns = [];
{
  const network = {
    name: "iceroot-devnet",
    chainId: 27668,
    hrp: "tice",
    genesisHash: "5c97bf2648551e10290801149f85a3fdd5c874d9dc2b1522e834152fb2e6b0f5",
    epoch: "2026-01-01T00:00:00Z",
    token: { symbol: "ROOT", decimals: 18 },
    slip44: 1,
  };
  const chain = id.IdChain.load(sdk.profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] }), network);
  const origin = "https://validators.example";
  const issued = 1_790_426_096;
  for (const label of ["first", "second"]) {
    const key = id.IdKey.fromSeed(new Uint8Array(createHash("sha256").update(`sign-in check/${label}`).digest()));
    try {
      const request = {
        origin,
        publicKey: key.publicKey,
        nonce: createHash("sha256").update(`nonce/${label}`).digest("hex"),
        issuedAt: issued,
        expiresAt: issued + 300,
      };
      const message = id.IdSignIn.build(chain, {
        ...request,
        issuedAt: new Date(issued * 1000),
        expiresAt: new Date((issued + 300) * 1000),
      });
      const now = new Date((issued + 1) * 1000);
      const signed = id.IdSignIn.sign(key, chain, message, { origin, now });
      // Valid signatures that must not verify this message: the other key's own, and one made on a
      // chain of the same name and another genesis hash.
      const another = id.IdKey.fromSeed(new Uint8Array(createHash("sha256").update("sign-in check/other").digest()));
      const theirs = id.IdSignIn.sign(
        another,
        chain,
        id.IdSignIn.build(chain, { ...request, publicKey: another.publicKey, issuedAt: new Date(issued * 1000), expiresAt: new Date((issued + 300) * 1000) }),
        { origin, now },
      );
      another.release();
      const elsewhere = id.IdChain.load(sdk.profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] }), { ...network, genesisHash: "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb" });
      const there = id.IdSignIn.sign(key, elsewhere, message, { origin, now });
      signIns.push({
        against: [
          { label: "a valid signature by another key", signature: theirs.signature },
          { label: "a valid signature made on another chain", signature: there.signature },
        ],
        label: `sign-in message of the key ${label}`,
        request,
        message,
        signature: signed.signature,
        origin,
        address: key.address("tice"),
        nowMs: now.getTime(),
      });
    } finally {
      key.release();
    }
  }
}

// The transactions of the asset release (native assets, time locks, hash locks, a swap, the key
// operations), built and signed in the module under a milestone that turns the release on: native
// Rust reads each under the same milestone and verifies its signature.
const assetSigned = [];
{
  const configuration = JSON.parse(readFileSync(join(root, "test", "fixtures", "v2", "network-configuration.full-milestone.answer.json"), "utf8"));
  configuration.milestone = {
    ...configuration.milestone,
    "dynamicFees.addonBytes": {
      transfer: 85, vote: 98, multiSignature: 16, secondKeyRegister: 99, keyRotate: 99,
      assetCreate: 2400000, assetMetadataUpdate: 32000, authorityPropose: 32000, authorityAccept: 32000,
      authorityCancel: 32000, authorityRenounce: 32000, timeLockTransfer: 32000, timeLockClaim: 0,
      htlcLock: 32000, htlcClaim: 0, htlcRefund: 0, swap: 0, assetExit: 0,
    },
    "seedbed.assets": true,
    "seedbed.timeLocks": true,
    "seedbed.htlc": true,
    "seedbed.swaps": true,
    "timeLocks.maxEntries": 256,
    "timeLocks.minEntryWholeUnits": 1,
    "htlc.minLockBlocks": 10,
  };
  const configurationText = JSON.stringify(configuration);
  const profile = sdk.profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });
  const session = new id.IdSession(profile, "iceroot-devnet");
  session.acceptConfiguration({ status: 200, headers: [], body: configurationText });
  const native = JSON.parse(files.native);
  const chain = id.IdChain.load(profile, native.network);
  const fees = id.FeeSchedule.fromConfiguration(configuration);
  const phrase = files.phrase.trim();
  const keyAt = (index) => id.IdKey.fromPhrase(phrase, profile, { index });
  const [alice, bob] = [keyAt(0), keyAt(1)];
  const [A, B] = [alice.address("tice"), bob.address("tice")];
  const asset = "4ea3d4721eb4bce4cc37c5dd45029b533787da31dcf5ad2b90ab4d8d179dfbf9";
  const lockId = "33".repeat(32);
  const builder = (sender, options = {}) =>
    id.IdBuilder.create(chain, fees, sender, 2n, options).withRelayMilestone(session);
  const offer = id.IdOffer.create(chain, {
    maker: A,
    give: { asset, amount: 2_000_000n },
    want: { asset: id.ROOT_ASSET_ID, amount: 10n ** 18n },
    expiryHeight: 600,
    makerNonce: 1n,
  }).sign(alice);
  const cases = [
    ["asset creation", 0, alice, (b) => b.assetCreate({ name: "Test Coin", symbol: "TSTX", decimals: 6, supply: 1_000_000_000n, distribution: [{ address: B, amount: 50_000_000n }] })],
    ["asset transfer", 0, alice, (b) => b.transferAsset(asset, [{ address: B, amount: 1n }])],
    ["asset burn", 0, alice, (b) => b.burnAsset(asset, 5n)],
    ["asset metadata update", 0, alice, (b) => b.assetMetadataUpdate(asset, { uri: "https://example.com/a.json", contentHash: "ab".repeat(32) })],
    ["authority proposal", 0, alice, (b) => b.authorityPropose(asset, B)],
    ["authority acceptance", 1, bob, (b) => b.authorityAccept(asset)],
    ["authority cancellation", 0, alice, (b) => b.authorityCancel(asset)],
    ["authority renouncement", 0, alice, (b) => b.authorityRenounce(asset)],
    ["asset exit", 0, alice, (b) => b.assetExit(asset, 10n), { memo: "eth:0x00000000000000000000000000000000000000aa" }],
    ["time-locked transfer", 0, alice, (b) => b.timeLockTransfer(asset, [{ address: B, amount: 5_000_000n, unlockSlot: 900 }])],
    ["time-lock claim", 1, bob, (b) => b.timeLockClaim(asset, ["11".repeat(32)])],
    ["hash lock", 0, alice, (b) => b.htlcLock(asset, { recipient: B, amount: 10n, hashLock: id.IdHtlc.hashLock("22".repeat(32)), expiryHeight: 5000 })],
    ["hash-lock claim", 1, bob, (b) => b.htlcClaim(asset, lockId, "22".repeat(32))],
    ["hash-lock refund", 0, alice, (b) => b.htlcRefund(asset, lockId)],
    ["swap", 1, bob, (b) => b.swap(offer)],
  ];
  for (const [label, account, key, make, options] of cases) {
    const sender = key.address("tice");
    const signed = make(builder(sender, options)).sign(key);
    assetSigned.push({ label: `asset release: ${label}`, hex: signed.hex, account, ceremony: null, configuration: configurationText });
  }
  alice.release();
  bob.release();
}

let output;
try {
  output = execFileSync("cargo", ["run", "--quiet", "--locked", "--example", "id_verify"], {
    cwd: join(root, "wasm"),
    input: JSON.stringify({ transactions: [...report.signed, ...assetSigned], signIns }),
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  });
} catch (error) {
  if (typeof error.stdout === "string") {
    process.stdout.write(error.stdout);
  }
  fail("native Rust did not verify every signature the module made");
}
process.stdout.write(output);
console.log(
  `check-id-signatures: ${report.signed.length + assetSigned.length} transactions and ${signIns.length} sign-in messages signed in WebAssembly verify in native Rust`,
);
