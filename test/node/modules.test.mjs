// A client that does not use the IceRoot chain's formats does not load them: the package ships three
// WebAssembly modules (the core module behind the root entries, the ID module behind the `id`
// entry and the legacy module behind the `legacy` entry), and importing only the root entries
// reads, compiles and fetches the core module alone.
// Each case runs a program in a child process with a recorder (test/node/modules/record.mjs) that
// notes every module compiled, every `.wasm` file read and every fetch.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import { dist, root } from "./helpers.mjs";

const RECORDER = join(root, "test", "node", "modules", "record.mjs");
const size = (build, file) => statSync(join(dist, build, file)).size;
const CORE_BYTES = size("node", "iceroot_sdk_bg.wasm");
const ID_BYTES = size("node", "iceroot_sdk_id_bg.wasm");
const LEGACY_BYTES = size("node", "iceroot_sdk_legacy_bg.wasm");
const href = (build, file) => pathToFileURL(join(dist, build, file)).href;

/**
 * The sizes of the package's modules among the modules a process compiled. Node compiles modules of
 * its own (its HTTP parser, the first time a `Response` is used), which are not the package's.
 */
const packageModules = (record) => record.compiled.map((entry) => entry.bytes).filter((bytes) => bytes === CORE_BYTES || bytes === ID_BYTES || bytes === LEGACY_BYTES);

/** Runs `program` (an ES module) with the recorder; returns what the process did and printed. */
function run(program) {
  const stdout = execFileSync(process.execPath, ["--import", RECORDER, "--input-type=module", "-e", program], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const at = stdout.lastIndexOf("@@RECORD@@");
  assert.ok(at >= 0, stdout);
  return { record: JSON.parse(stdout.slice(at + "@@RECORD@@".length)), output: stdout.slice(0, at).trim() };
}

test("the three modules are not the same module", () => {
  assert.equal(new Set([CORE_BYTES, ID_BYTES, LEGACY_BYTES]).size, 3);
  assert.ok(CORE_BYTES > 0 && ID_BYTES > 0 && LEGACY_BYTES > 0);
});

test("importing the root entries in Node reads and compiles the core module only", () => {
  const { record, output } = run(`
    const sdk = await import(${JSON.stringify(href("node", "index.js"))});
    await import(${JSON.stringify(href("node", "vote.js"))});
    await import(${JSON.stringify(href("node", "keystore.js"))});
    console.log(sdk.isInitialized(), sdk.bindingsVersion());
  `);
  assert.equal(output, "true 0.1.0");
  assert.deepEqual(packageModules(record), [CORE_BYTES]);
  assert.deepEqual(record.read, ["iceroot_sdk_bg.wasm"]);
  assert.deepEqual(record.fetched, []);
});

test("importing the id entry in Node reads and compiles the ID module only, and works alone", () => {
  const { record, output } = run(`
    const id = await import(${JSON.stringify(href("node", "id.js"))});
    await id.initId();
    // The profile comes from the id entry too: nothing here needs the root entry.
    const profile = id.profiles.idDevnet({ relays: ["http://127.0.0.1:1/api"] });
    const key = id.IdKey.fromSeed(new Uint8Array(32).fill(9));
    const chain = id.IdChain.load(profile, {
      name: "iceroot-devnet",
      chainId: 27668,
      hrp: "tice",
      genesisHash: "5c97bf2648551e10290801149f85a3fdd5c874d9dc2b1522e834152fb2e6b0f5",
      epoch: "2026-01-01T00:00:00Z",
      token: { symbol: "ROOT", decimals: 18 },
      slip44: 1,
    });
    key.release();
    console.log(id.isIdInitialized(), chain.hrp, id.FeeSchedule.firstMilestone().toJSON().minFee.length > 0);
  `);
  assert.equal(output, "true tice true");
  assert.deepEqual(packageModules(record), [ID_BYTES]);
  assert.deepEqual(record.read, ["iceroot_sdk_id_bg.wasm"]);
  assert.deepEqual(record.fetched, []);
});

test("an application that uses both entries loads each module once, in its own instance", () => {
  const { record, output } = run(`
    const sdk = await import(${JSON.stringify(href("node", "index.js"))});
    const id = await import(${JSON.stringify(href("node", "id.js"))});
    const profile = sdk.profiles.idDevnet({ relays: ["http://127.0.0.1:1/api"] });
    const key = id.IdKey.fromSeed(new Uint8Array(32).fill(7));
    console.log(sdk.isInitialized(), id.isIdInitialized(), key.address("tice").startsWith("tice1"), profile.id);
    key.release();
  `);
  assert.equal(output, "true true true id-devnet");
  assert.deepEqual(packageModules(record).sort(), [CORE_BYTES, ID_BYTES].sort());
  assert.deepEqual(record.read.sort(), ["iceroot_sdk_bg.wasm", "iceroot_sdk_id_bg.wasm"]);
});

test("the web build of the root entry loads the core module on init and never fetches or compiles the ID module", () => {
  const { record, output } = run(`
    import { readFileSync } from "node:fs";
    const sdk = await import(${JSON.stringify(href("web", "index.js"))});
    console.log(sdk.isInitialized());
    await sdk.init(readFileSync(${JSON.stringify(join(dist, "web", "iceroot_sdk_bg.wasm"))}));
    console.log(sdk.isInitialized(), sdk.bindingsVersion());
  `);
  assert.equal(output, "false\ntrue 0.1.0");
  assert.deepEqual(packageModules(record), [CORE_BYTES]);
  assert.deepEqual(record.fetched, []);
  assert.ok(record.read.every((name) => !name.includes("_id_")), JSON.stringify(record.read));
});

test("the web build of the id entry loads the ID module on initId and not before", () => {
  const { record, output } = run(`
    import { readFileSync } from "node:fs";
    const id = await import(${JSON.stringify(href("web", "id.js"))});
    const before = id.isIdInitialized();
    let refusal;
    try {
      id.FeeSchedule.firstMilestone();
    } catch (error) {
      refusal = [error.code, error.message.includes("initId")].join(" ");
    }
    const compiledBefore = globalThis.__record.compiled.filter((entry) => entry.bytes > 100000).length;
    await id.initId(readFileSync(${JSON.stringify(join(dist, "web", "iceroot_sdk_id_bg.wasm"))}));
    await id.initId();
    console.log(before, refusal, compiledBefore, id.isIdInitialized(), id.FeeSchedule.firstMilestone().toJSON().minFee.length > 0);
  `);
  assert.equal(output, "false SdkNotInitialized true 0 true true");
  assert.deepEqual(packageModules(record), [ID_BYTES]);
  assert.deepEqual(record.fetched, []);
});

test("the web build of the root entry in a page that never imports the id entry has no reference to the ID module", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  // The files a root-side entry can reach: the entries and the chunks they import. None names the
  // ID module's files, so a bundler never emits the file.
  const names = new Set(["index.js", "vote.js", "keystore.js"]);
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(dist, "web", file), "utf8");
    assert.ok(!text.includes("iceroot_sdk_id"), `${file} names the ID module`);
    assert.ok(!text.includes("iceroot_sdk_legacy"), `${file} names the legacy module`);
    for (const match of text.matchAll(/from\s*"\.\/([^"]+\.js)"/g)) {
      visit(posix.join(dirname(file), match[1]));
    }
  };
  for (const name of names) visit(name);
  assert.ok(readdirSync(join(dist, "web", "chunks")).length > 0);
  assert.ok([...seen].some((file) => file.startsWith("chunks/")));
  // The id entry reaches the ID module's files and none of the core module's.
  const idText = readFileSync(join(dist, "web", "id.js"), "utf8");
  assert.ok(idText.includes("./iceroot_sdk_id.js"));
  assert.ok(!idText.includes("./iceroot_sdk.js") && !idText.includes("iceroot_sdk_bg.wasm"));
});

test("importing the legacy entry in Node reads and compiles the legacy module only, and works alone", () => {
  const { record, output } = run(`
    const legacy = await import(${JSON.stringify(href("node", "legacy.js"))});
    await legacy.initLegacy();
    const account = legacy.IceRootAccount.parse("ice1q8y55x5z8dr5uepshat727uvt328lfkklzwvvmt4p42qlcrggxtsk8zw2r");
    console.log(legacy.isLegacyInitialized(), account.network);
  `);
  assert.equal(output, "true mainnet");
  assert.deepEqual(packageModules(record), [LEGACY_BYTES]);
  assert.deepEqual(record.read, ["iceroot_sdk_legacy_bg.wasm"]);
  assert.deepEqual(record.fetched, []);
});

test("the web build of the legacy entry loads the legacy module on initLegacy and not before", () => {
  const { record, output } = run(`
    import { readFileSync } from "node:fs";
    const legacy = await import(${JSON.stringify(href("web", "legacy.js"))});
    const before = legacy.isLegacyInitialized();
    let refusal;
    try {
      legacy.IceRootAccount.parse("ice1x");
    } catch (error) {
      refusal = [error.code, error.message.includes("initLegacy")].join(" ");
    }
    await legacy.initLegacy(readFileSync(${JSON.stringify(join(dist, "web", "iceroot_sdk_legacy_bg.wasm"))}));
    await legacy.initLegacy();
    console.log(before, refusal, legacy.isLegacyInitialized());
  `);
  assert.equal(output, "false SdkNotInitialized true true");
  assert.deepEqual(packageModules(record), [LEGACY_BYTES]);
  assert.deepEqual(record.fetched, []);
});

test("the web build of the legacy entry reaches the legacy module's files and none of the other modules'", async () => {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(join(dist, "web", "legacy.js"), "utf8");
  assert.ok(text.includes("./iceroot_sdk_legacy.js"));
  assert.ok(!text.includes("./iceroot_sdk.js") && !text.includes("iceroot_sdk_bg.wasm") && !text.includes("iceroot_sdk_id"));
});
