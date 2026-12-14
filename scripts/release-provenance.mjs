// Where heartwood-crypto comes from, for the release notes (scripts/release.mjs).
//
// A dependency from Git has a `source = "git+..."` line in the lockfile, and the notes name its
// repository, its pin and its commit. The package is built from sdk-rust next to this repository,
// which mirrors the crypto crates under vendor/heartwood/: the lockfile then has no source for
// heartwood-crypto, and the commit is the one that vendor/heartwood/SOURCE records. sdk-rust's own
// release script reads the same two places in the same order.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { compareVersions, isVersion } from "./version.mjs";

// `lock` is the text of wasm/Cargo.lock; `sdkRust` the checkout of sdk-rust that the build uses.
// Returns the text for the notes, or throws an Error naming what is missing.
export function heartwoodSource(lock, sdkRust) {
  const fromGit = /\[\[package\]\]\nname = "heartwood-crypto"\nversion = "([^"]+)"\nsource = "git\+([^"]+)"/.exec(lock);
  if (fromGit !== null) {
    const [, version, source] = fromGit;
    const [location, commit] = source.split("#");
    const url = new URL(location.replace(/^ssh:\/\/git@[^/]+\//, "https://github.com/"));
    const pin = url.searchParams.get("tag") ?? url.searchParams.get("rev") ?? url.searchParams.get("branch");
    const repo = `${url.origin}${url.pathname.replace(/\.git$/, "")}`;
    return `${version} from ${repo}${pin ? ` at ${pin}` : ""} (commit ${commit})`;
  }
  const vendored = /\[\[package\]\]\nname = "heartwood-crypto"\nversion = "([^"]+)"/.exec(lock);
  const sourceFile = join(sdkRust, "vendor", "heartwood", "SOURCE");
  if (vendored !== null && existsSync(sourceFile)) {
    const commit = /^commit:\s*([0-9a-f]{40})$/m.exec(readFileSync(sourceFile, "utf8"))?.[1];
    if (commit) {
      return `${vendored[1]} vendored under sdk-rust/vendor/heartwood (commit ${commit})`;
    }
  }
  throw new Error("wasm/Cargo.lock has no git source and sdk-rust/vendor/heartwood/SOURCE has no commit for heartwood-crypto");
}

// Only an implicit dry run may preview an untagged version. If the version is already
// tagged, the preview must describe exactly the commit that would be published.
export function releaseTag({ version, requested, dryRun, head, tagged }) {
  const expected = `v${version}`;
  if (dryRun && requested === undefined && tagged === null) {
    return expected;
  }
  const tag = requested ?? (dryRun ? expected : undefined);
  if (tag !== expected) {
    throw new Error(`the tag ${tag ?? "(none)"} is not ${expected}, the version in package.json`);
  }
  if (tagged === null) {
    throw new Error(`the tag ${tag} does not exist here`);
  }
  if (tagged !== head) {
    throw new Error(`the tag ${tag} is ${tagged}, but the checkout is ${head}`);
  }
  return tag;
}

// Return the same tag for the version check and the release notes. Git lists
// refs by name, so v0.1.10 can appear before v0.1.9.
export function previousRelease(version, tags) {
  let previous = null;
  for (const tag of tags) {
    if (!tag.startsWith("v") || !isVersion(tag.slice(1))) continue;
    if (previous === null || compareVersions(tag.slice(1), previous.slice(1)) > 0) {
      previous = tag;
    }
  }
  if (previous !== null && compareVersions(version, previous.slice(1)) <= 0) {
    throw new Error(`version ${version} is not higher than the previous release ${previous}`);
  }
  return previous;
}
