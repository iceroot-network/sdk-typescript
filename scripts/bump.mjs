#!/usr/bin/env node
// Sets the version of this repository in every file that holds it (scripts/version.mjs lists them), so a
// release bump is one command and the files cannot drift apart:
//
//   node scripts/bump.mjs <version> [--root DIR] [--no-cargo] [--allow-lower]
//
// <version>      the new version, semantic (0.1.10, 0.2.0, 0.1.10-rc.1); it must be higher than the current
//                one, compared by number per part (0.1.10 is higher than 0.1.9), unless --allow-lower
// --root DIR     bump the repository at DIR (default: this one); used by the tests
// --no-cargo     edit the files only; do not refresh wasm/Cargo.lock with cargo
// --allow-lower  allow a version that is not higher (a correction before anything was released)
//
// wasm/Cargo.lock records the version of the bindings crate and of every sdk-rust crate (path
// dependencies on ../../sdk-rust), and the build runs cargo with --locked. After the files are set, this
// script lets cargo rewrite the lock offline against the sdk-rust checkout next to this repository, then
// checks the result with --locked. Bump and tag sdk-rust first (the same version), then run this.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cargoWorkspaceVersion, checkVersions, compareVersions, isVersion, readVersions } from "./version.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}

function main() {
  const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string", default: here },
      "no-cargo": { type: "boolean", default: false },
      "allow-lower": { type: "boolean", default: false },
    },
  });
  if (positionals.length !== 1) {
    fail("usage: node scripts/bump.mjs <version> [--root DIR] [--no-cargo] [--allow-lower]");
  }
  try {
    bump(resolve(options.root), positionals[0], { cargo: !options["no-cargo"], allowLower: options["allow-lower"] });
  } catch (error) {
    fail(error.message);
  }
}

/** Sets the version of the repository at `root`; throws on a problem. */
export function bump(root, version, { cargo = true, allowLower = false, quiet = false } = {}) {
  if (!isVersion(version)) {
    throw new Error(`${JSON.stringify(version)} is not a semantic version`);
  }
  const before = checkVersions(root);
  if (before.length > 0) {
    throw new Error(`the files disagree before the bump, fix that first:\n  ${before.join("\n  ")}`);
  }
  const current = readVersions(root)[0].version;
  if (!allowLower && compareVersions(version, current) <= 0) {
    throw new Error(`${version} is not higher than the current version ${current}`);
  }

  // package.json and the lock file of the root package: the first "version" key, then the root entry.
  edit(root, "package.json", (text) => replaceFirst(text, /^(\s*"version":\s*)"[^"]+"/m, version));
  edit(root, "package-lock.json", (text) => {
    const top = replaceFirst(text, /^(\s*"version":\s*)"[^"]+"/m, version);
    return replaceFirst(top, /("packages":\s*\{\s*"":\s*\{[^}]*?"version":\s*)"[^"]+"/s, version);
  });
  edit(root, "legacy/package.json", (text) => replaceFirst(text, /^(\s*"version":\s*)"[^"]+"/m, version));
  edit(root, "legacy/package-lock.json", (text) => replaceFirst(text, /^(\s*"version":\s*)"[^"]+"/m, version));
  edit(root, "examples/vite-react-wallet/package.json", (text) =>
    replaceFirst(text, /^(\s*"version":\s*)"[^"]+"/m, version),
  );
  edit(root, "wasm/Cargo.toml", (text) => replaceFirst(text, /(^\[package\][^[]*?^version\s*=\s*)"[^"]+"/ms, version));
  edit(root, "wasm/Cargo.lock", (text) =>
    replaceFirst(text, /(\[\[package\]\]\nname = "iceroot-sdk-wasm"\nversion = )"[^"]+"/, version),
  );

  const after = checkVersions(root);
  if (after.length > 0) {
    throw new Error(`the bump left the files in disagreement:\n  ${after.join("\n  ")}`);
  }
  if (!quiet) process.stdout.write(`bump: ${current} -> ${version} in ${readVersions(root).length} places\n`);

  const sdkRust = join(root, "..", "sdk-rust");
  const sdkRustVersion = existsSync(join(sdkRust, "Cargo.toml"))
    ? cargoWorkspaceVersion(readFileSync(join(sdkRust, "Cargo.toml"), "utf8"))
    : null;
  if (sdkRustVersion !== null && sdkRustVersion !== version) {
    process.stderr.write(
      `bump: warning: sdk-rust next to this repository is ${sdkRustVersion}, not ${version}; ` +
        "bump and tag sdk-rust to the same version first, then run this again\n",
    );
  }
  if (cargo) {
    refreshLock(root, sdkRust);
  }
}

// Lets cargo rewrite the versions of the path crates in wasm/Cargo.lock, offline, then proves the lock is
// what a --locked build needs.
function refreshLock(root, sdkRust) {
  if (!existsSync(join(sdkRust, "Cargo.toml"))) {
    process.stderr.write(
      `bump: warning: no sdk-rust checkout at ${sdkRust}; wasm/Cargo.lock was not refreshed for the sdk-rust crates\n`,
    );
    return;
  }
  const manifest = join(root, "wasm", "Cargo.toml");
  const metadata = ["metadata", "--format-version", "1", "--offline", "--manifest-path", manifest];
  execFileSync("cargo", metadata, { stdio: ["ignore", "ignore", "inherit"] });
  execFileSync("cargo", [...metadata, "--locked"], { stdio: ["ignore", "ignore", "inherit"] });
  process.stdout.write("bump: wasm/Cargo.lock refreshed; cargo metadata --locked passes\n");
}

function edit(root, file, change) {
  const path = join(root, file);
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf8");
  const next = change(text);
  if (next !== text) writeFileSync(path, next);
}

function replaceFirst(text, pattern, version) {
  if (!pattern.test(text)) {
    throw new Error(`no version to replace for ${pattern}`);
  }
  return text.replace(pattern, (_, prefix) => `${prefix}"${version}"`);
}

function fail(message) {
  process.stderr.write(`bump: ${message}\n`);
  process.exit(1);
}
