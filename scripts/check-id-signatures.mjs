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

let output;
try {
  output = execFileSync("cargo", ["run", "--quiet", "--locked", "--example", "id_verify"], {
    cwd: join(root, "wasm"),
    input: JSON.stringify({ transactions: report.signed }),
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
console.log(`check-id-signatures: ${report.signed.length} transactions signed in WebAssembly verify in native Rust`);
