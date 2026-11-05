#!/usr/bin/env node
// Checks that test/vectors/wasm-native.json and test/vectors/wasm-native-id.json are what native
// Rust produces today.
//
//   node scripts/check-vectors.mjs [--write]
//
// The files hold the native results that every JavaScript context must reproduce. They are
// regenerated from wasm/examples/vectors.rs and wasm/examples/id_vectors.rs; --write replaces them
// instead of comparing.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = [
  { file: join(root, "test", "vectors", "wasm-native.json"), example: "vectors", features: ["--features", "fixed-aux"] },
  { file: join(root, "test", "vectors", "wasm-native-id.json"), example: "id_vectors", features: [] },
];

let failed = false;
for (const { file, example, features } of files) {
  const generated = execFileSync("cargo", ["run", "--quiet", "--locked", "--example", example, ...features], {
    cwd: join(root, "wasm"),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  const name = file.slice(root.length + 1);
  if (process.argv.includes("--write")) {
    writeFileSync(file, generated);
    console.log(`check-vectors: wrote ${name}`);
  } else if (generated !== readFileSync(file, "utf8")) {
    console.error(`check-vectors: ${name} differs from native Rust; run with --write and review the change`);
    failed = true;
  } else {
    console.log(`check-vectors: ${name} matches native Rust`);
  }
}
process.exit(failed ? 1 : 0);
