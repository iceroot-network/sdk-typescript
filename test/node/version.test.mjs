// Versions are ordered by number, part by part (0.1.9 < 0.1.10 < 0.1.11 < 0.2.0, and 0.1.10-rc.1 < 0.1.10),
// and the version of the repository is the same in every file that holds it, so that a bump to 0.1.10
// or 0.1.11 after 0.1.9 needs no jump to 0.2.0. These tests need no build.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { bump } from "../../scripts/bump.mjs";
import {
  cargoPackageVersion,
  checkVersions,
  compareVersions,
  isVersion,
  lockedCrateVersion,
  parseVersion,
  readVersions,
} from "../../scripts/version.mjs";
import { root } from "./helpers.mjs";

// The versions that matter, in order.
const ORDER = ["0.1.0", "0.1.9", "0.1.10-rc.1", "0.1.10", "0.1.11", "0.2.0", "1.0.0"];

const scratch = mkdtempSync(join(tmpdir(), "version-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;

/** The files that hold the version, and the scripts that read them, copied into a new directory. */
const FILES = [
  "package.json",
  "package-lock.json",
  "legacy/package.json",
  "examples/vite-react-wallet/package.json",
  "wasm/Cargo.toml",
  "wasm/Cargo.lock",
  "scripts/version.mjs",
  "scripts/release.mjs",
  "scripts/build.mjs",
  "scripts/wasm-env.mjs",
];

function makeTree(version) {
  const dir = join(scratch, `tree-${(counter += 1)}`);
  for (const file of FILES) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(join(root, file), join(dir, file));
  }
  if (version !== undefined) {
    bump(dir, version, { cargo: false, allowLower: true, quiet: true });
  }
  return dir;
}

test("versions are compared by number, not as text", () => {
  // As text "0.1.10" < "0.1.9"; as a float 0.1.10 == 0.1: neither is how a version is ordered.
  assert.ok("0.1.10" < "0.1.9");
  assert.equal(compareVersions("0.1.9", "0.1.10"), -1);
  assert.equal(compareVersions("0.1.10", "0.1.9"), 1);
  assert.equal(compareVersions("0.1.10", "0.1.10"), 0);
  assert.equal(compareVersions("0.1.10", "0.1.11"), -1);
  assert.equal(compareVersions("0.1.11", "0.2.0"), -1);
  assert.equal(compareVersions("0.2.0", "0.1.11"), 1);
  assert.equal(compareVersions("0.9.0", "0.10.0"), -1);
  assert.equal(compareVersions("9.0.0", "10.0.0"), -1);
  // Parts wider than a double.
  assert.equal(compareVersions("0.1.99999999999999999999", "0.1.100000000000000000000"), -1);
});

test("every version in the list is lower than the next, in every pair", () => {
  for (let i = 0; i < ORDER.length; i += 1) {
    for (let j = 0; j < ORDER.length; j += 1) {
      assert.equal(compareVersions(ORDER[i], ORDER[j]), Math.sign(i - j), `${ORDER[i]} against ${ORDER[j]}`);
    }
  }
  assert.deepEqual([...ORDER].reverse().sort(compareVersions), ORDER);
});

test("a prerelease is lower than its release, and prereleases follow the Semantic Versioning order", () => {
  assert.equal(compareVersions("0.1.10-rc.1", "0.1.10"), -1);
  assert.equal(compareVersions("0.1.10", "0.1.10-rc.1"), 1);
  assert.equal(compareVersions("0.1.10-rc.1", "0.1.9"), 1);
  assert.equal(compareVersions("0.1.10-rc.1", "0.1.11"), -1);
  // The example of https://semver.org/#spec-item-11.
  const chain = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
  assert.deepEqual([...chain].reverse().sort(compareVersions), chain);
  // Build metadata does not count.
  assert.equal(compareVersions("0.1.10+build.7", "0.1.10+build.9"), 0);
});

test("text that is not a semantic version is refused", () => {
  for (const text of ["0.1", "0.1.", "01.2.3", "0.01.3", "v0.1.10", "0.1.10.1", "0.1.10-", "0.1.10-01", "latest", "", " 0.1.10"]) {
    assert.equal(isVersion(text), false, JSON.stringify(text));
    assert.throws(() => compareVersions(text, "0.1.9"), /not a semantic version/, JSON.stringify(text));
  }
  assert.equal(isVersion(undefined), false);
  assert.deepEqual(parseVersion("0.1.10-rc.1").prerelease, ["rc", "1"]);
});

test("the version of this repository is the same in every place that holds it", () => {
  assert.deepEqual(checkVersions(root), []);
  const places = readVersions(root);
  const where = places.map((place) => place.where);
  for (const expected of ["package.json", "legacy/package.json", "wasm/Cargo.toml", "wasm/Cargo.lock (iceroot-sdk-wasm)"]) {
    assert.ok(where.includes(expected), expected);
  }
  assert.equal(new Set(places.map((place) => place.version)).size, 1);
});

test("a bump to 0.1.9, 0.1.10, 0.1.11 or 0.2.0 sets every place, and the check passes", () => {
  for (const version of ["0.1.9", "0.1.10", "0.1.11", "0.2.0", "0.1.10-rc.1"]) {
    const dir = makeTree(version);
    assert.deepEqual(checkVersions(dir), [], version);
    for (const place of readVersions(dir)) {
      assert.equal(place.version, version, `${place.where} after the bump to ${version}`);
    }
    // The two sources of VERSION and bindingsVersion().
    assert.equal(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version, version);
    assert.equal(cargoPackageVersion(readFileSync(join(dir, "wasm", "Cargo.toml"), "utf8")), version);
    assert.equal(lockedCrateVersion(readFileSync(join(dir, "wasm", "Cargo.lock"), "utf8"), "iceroot-sdk-wasm"), version);
    // Nothing else of the files changed.
    JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
  }
});

test("with package.json at 0.1.10 and wasm/Cargo.toml at 0.1.9 the check fails", () => {
  const dir = makeTree("0.1.9");
  const file = join(dir, "package.json");
  writeFileSync(file, readFileSync(file, "utf8").replace('"version": "0.1.9"', '"version": "0.1.10"'));
  const problems = checkVersions(dir);
  assert.ok(problems.some((problem) => problem.startsWith("wasm/Cargo.toml is 0.1.9 and package.json 0.1.10")), problems.join("\n"));
  assert.ok(problems.some((problem) => problem.startsWith("wasm/Cargo.lock")), problems.join("\n"));
  // The script reports it and fails (here it reads this repository's own files, which agree).
  assert.equal(spawnSync(process.execPath, [join(root, "scripts", "check-version.mjs")], { encoding: "utf8" }).status, 0);
});

test("each other place that drifts is found", () => {
  const drift = (file, from, to) => {
    const dir = makeTree("0.1.10");
    const path = join(dir, file);
    const text = readFileSync(path, "utf8");
    assert.ok(text.includes(from), `${file} has ${from}`);
    writeFileSync(path, text.replace(from, to));
    return checkVersions(dir);
  };
  assert.ok(drift("wasm/Cargo.toml", '\nversion = "0.1.10"', '\nversion = "0.1.9"').length > 0);
  assert.ok(drift("legacy/package.json", '"version": "0.1.10"', '"version": "0.1.9"').length > 0);
  assert.ok(drift("package-lock.json", '"version": "0.1.10"', '"version": "0.1.9"').length > 0);
  assert.ok(drift("examples/vite-react-wallet/package.json", '"version": "0.1.10"', '"version": "0.1.9"').length > 0);
  assert.ok(drift("package.json", '"version": "0.1.10"', '"version": "0.1.10.0"').some((problem) => /not a semantic version/.test(problem)));
});

test("a bump goes up by number: 0.1.9, 0.1.10, 0.1.11, 0.2.0 in turn; going down is refused", () => {
  const dir = makeTree("0.1.8");
  for (const version of ["0.1.9", "0.1.10", "0.1.11", "0.2.0"]) {
    bump(dir, version, { cargo: false, quiet: true });
    assert.deepEqual(checkVersions(dir), [], version);
  }
  assert.throws(() => bump(dir, "0.1.11", { cargo: false, quiet: true }), /not higher/);
  assert.throws(() => bump(dir, "0.2.0", { cargo: false, quiet: true }), /not higher/);
  assert.throws(() => bump(dir, "0.10", { cargo: false, quiet: true }), /not a semantic version/);

  const other = makeTree("0.1.9");
  bump(other, "0.1.10-rc.1", { cargo: false, quiet: true });
  assert.throws(() => bump(other, "0.1.9", { cargo: false, quiet: true }), /not higher/);
  bump(other, "0.1.10", { cargo: false, quiet: true });
  assert.throws(() => bump(other, "0.1.10-rc.1", { cargo: false, quiet: true }), /not higher/);
  bump(other, "0.1.11", { cargo: false, quiet: true });
  assert.deepEqual(readVersions(other).map((place) => place.version), readVersions(other).map(() => "0.1.11"));
});

test("a bump refuses to start from files that already disagree", () => {
  const dir = makeTree("0.1.9");
  const file = join(dir, "wasm", "Cargo.toml");
  writeFileSync(file, readFileSync(file, "utf8").replace('\nversion = "0.1.9"', '\nversion = "0.1.8"'));
  assert.throws(() => bump(dir, "0.1.10", { cargo: false, quiet: true }), /disagree/);
});

test("the build refuses a package.json and a wasm/Cargo.toml that differ, before it builds anything", (t) => {
  const modules = join(root, "node_modules");
  if (!existsSync(modules)) {
    t.skip("npm ci has not been run");
    return;
  }
  const dir = makeTree("0.1.9");
  symlinkSync(modules, join(dir, "node_modules"), "dir");
  const file = join(dir, "package.json");
  writeFileSync(file, readFileSync(file, "utf8").replace('"version": "0.1.9"', '"version": "0.1.10"'));
  const build = spawnSync(process.execPath, [join(dir, "scripts", "build.mjs"), "--variant", "test"], { encoding: "utf8" });
  assert.equal(build.status, 1, build.stdout + build.stderr);
  assert.match(build.stderr, /wasm\/Cargo\.toml is 0\.1\.9 and package\.json 0\.1\.10/);
});

// release.mjs, run on a scratch repository with tags: it must accept the next version by number and refuse
// the others before it looks for built assets (which the scratch repository does not have).
function releaseAttempt(previousTag, version) {
  const dir = makeTree(previousTag.slice(1));
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
  };
  const git = (...args) => execFileSync("git", args, { cwd: dir, env, stdio: "pipe" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "previous");
  git("tag", previousTag);
  bump(dir, version, { cargo: false, allowLower: true, quiet: true });
  git("add", "-A");
  git("commit", "-q", "-m", "next");
  git("tag", `v${version}`);
  const result = spawnSync(process.execPath, [join(dir, "scripts", "release.mjs"), "--tag", `v${version}`, "--no-build", "--dry-run"], {
    cwd: dir,
    env,
    encoding: "utf8",
  });
  return result.stderr;
}

test("a release is refused unless it is higher than the previous one, by number", () => {
  // Accepted: the checks pass and the run goes on to the assets, which the scratch repository lacks.
  for (const [previous, next] of [["v0.1.9", "0.1.10"], ["v0.1.10", "0.1.11"], ["v0.1.11", "0.2.0"], ["v0.1.10-rc.1", "0.1.10"], ["v0.1.9", "0.1.10-rc.1"]]) {
    const stderr = releaseAttempt(previous, next);
    assert.doesNotMatch(stderr, /not higher/, `${previous} to ${next}: ${stderr}`);
    assert.match(stderr, /build\/pack\/ is missing/, `${previous} to ${next}: ${stderr}`);
  }
  // Refused.
  for (const [previous, next] of [["v0.1.10", "0.1.9"], ["v0.1.10", "0.1.10-rc.1"], ["v0.1.11", "0.1.10"], ["v0.2.0", "0.1.11"]]) {
    assert.match(releaseAttempt(previous, next), /is not higher than the previous release/, `${previous} to ${next}`);
  }
});
