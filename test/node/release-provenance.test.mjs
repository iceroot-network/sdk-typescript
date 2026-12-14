// The release notes name where heartwood-crypto comes from. The package is built on sdk-rust next to
// this repository, which vendors the crate, so wasm/Cargo.lock has no git source for it and the
// commit is the one in sdk-rust/vendor/heartwood/SOURCE (the full dry-run of scripts/release.mjs
// failed on exactly this line once).

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { heartwoodSource, releaseTag } from "../../scripts/release-provenance.mjs";
import { root } from "./helpers.mjs";

const sdkRust = resolve(root, "..", "sdk-rust");
const lock = readFileSync(join(root, "wasm", "Cargo.lock"), "utf8");

test("the committed lockfile and the sibling sdk-rust give the vendored Heartwood revision", () => {
  const commit = /^commit:\s*([0-9a-f]{40})$/m.exec(readFileSync(join(sdkRust, "vendor", "heartwood", "SOURCE"), "utf8"))[1];
  const version = /name = "heartwood-crypto"\nversion = "([^"]+)"/.exec(lock)[1];
  assert.equal(heartwoodSource(lock, sdkRust), `${version} vendored under sdk-rust/vendor/heartwood (commit ${commit})`);
});

test("a git source in the lockfile still names its repository, pin and commit", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const gitLock = lock.replace(
    /(name = "heartwood-crypto"\nversion = "[^"]+")\n/,
    `$1\nsource = "git+https://github.com/iceroot-network/heartwood-core.git?tag=v1#${commit}"\n`,
  );
  assert.notEqual(gitLock, lock);
  assert.match(heartwoodSource(gitLock, sdkRust), new RegExp(`^0\\.1\\.0 from https://github.com/iceroot-network/heartwood-core at v1 \\(commit ${commit}\\)$`));
});

test("without a git source and without a commit in SOURCE the notes step names what is missing", () => {
  const empty = mkdtempSync(join(tmpdir(), "provenance-"));
  mkdirSync(join(empty, "vendor", "heartwood"), { recursive: true });
  writeFileSync(join(empty, "vendor", "heartwood", "SOURCE"), "no commit here\n");
  assert.throws(() => heartwoodSource(lock, empty), /no commit for heartwood-crypto/);
});

test("only a dry run without an explicit tag can preview a version before tagging", () => {
  const state = { version: "1.2.3", head: "abc", tagged: null };
  assert.equal(releaseTag({ ...state, dryRun: true }), "v1.2.3");
  assert.throws(() => releaseTag({ ...state, dryRun: false }), /tag .* is not v1.2.3/);
  for (const dryRun of [true, false]) {
    const requested = "v1.2.3";
    assert.throws(() => releaseTag({ ...state, dryRun, requested }), /does not exist/);
    assert.throws(() => releaseTag({ ...state, dryRun, requested: "v1.2.4" }), /is not v1.2.3/);
    assert.throws(() => releaseTag({ ...state, dryRun, requested, tagged: "def" }), /checkout is abc/);
    assert.equal(releaseTag({ ...state, dryRun, requested, tagged: state.head }), requested);
  }
  assert.throws(() => releaseTag({ ...state, dryRun: true, tagged: "def" }), /checkout is abc/);
});
