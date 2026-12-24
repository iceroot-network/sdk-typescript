// The end-to-end harness itself (test/e2e): its environment, its verdict, its server, its Makefile and a
// dry run of the Node scenario against the recorded answers. None of it needs a chain; the chain steps
// are NOT RUN in a dry run, and these tests check that they say so.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { EnvironmentError, NAMES, ROUNDS, describe, readEnvironmentFile, settingsFrom } from "../e2e/environment.mjs";
import { judge, readAllowList, render } from "../e2e/summary.mjs";
import { ENDPOINT_MAX_BODY, NODE_API_MAX_BODY, serveE2e } from "../e2e/server.mjs";
import { root } from "./helpers.mjs";

const PHRASE_FILE = "test/vectors/id/devnet-fixtures/devnet-phrase.txt";
const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const LIVE = {
  ICEROOT_E2E_RELAY: "http://127.0.0.1:27669/api",
  ICEROOT_E2E_INDEXER: "http://127.0.0.1:27670/api",
  ICEROOT_E2E_CHAIN_ID: "27668",
  ICEROOT_E2E_GENESIS_HASH: GENESIS,
  ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE,
};

/** The process environment without what node's test runner hands to children. */
function withoutRunnerContext() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT"));
}

const refusal = (source, file) => {
  try {
    settingsFrom(source, file);
  } catch (error) {
    assert.ok(error instanceof EnvironmentError, String(error));
    return error.message;
  }
  assert.fail("the settings were accepted");
};

test("a live run is refused without the relay, the indexer, the chain or the fixture phrase", () => {
  for (const name of ["RELAY", "INDEXER", "CHAIN_ID", "GENESIS_HASH"]) {
    const source = { ...LIVE };
    delete source[`ICEROOT_E2E_${name}`];
    assert.match(refusal(source), new RegExp(name));
  }
  const noPhrase = { ...LIVE };
  delete noPhrase.ICEROOT_E2E_PHRASE_FILE;
  assert.match(refusal(noPhrase), /fixture phrase/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_PHRASE_FILE: "test/vectors/id/no-such-file.txt" }), /does not exist/);
});

test("the values are checked: chain id, genesis hash, URLs, mode", () => {
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_CHAIN_ID: "027668" }), /CHAIN_ID/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_CHAIN_ID: "18446744073709551616" }), /CHAIN_ID/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_GENESIS_HASH: GENESIS.toUpperCase() }), /GENESIS_HASH/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_RELAY: "ftp://127.0.0.1/api" }), /http or https/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_RELAY: "http://user:secret@127.0.0.1/api" }), /user name/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_MODE: "both" }), /MODE/);
  const good = settingsFrom(LIVE);
  assert.equal(good.live, true);
  assert.equal(good.relay, "http://127.0.0.1:27669/api");
  assert.equal(good.phrase.split(" ").length, 24);
});

test("the run is bounded to 2 rounds unless a named exception asks for more, and never more than 5", () => {
  assert.equal(settingsFrom(LIVE).rounds, ROUNDS.standard);
  assert.equal(settingsFrom(LIVE).maxHeight, 1 + 2 * 53);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_ROUNDS: "3" }), /exception/);
  const excepted = settingsFrom({ ...LIVE, ICEROOT_E2E_ROUNDS: "5", ICEROOT_E2E_ROUNDS_EXCEPTION: "a named exception" });
  assert.equal(excepted.rounds, 5);
  assert.equal(excepted.maxHeight, 1 + 5 * 53);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_ROUNDS: "6", ICEROOT_E2E_ROUNDS_EXCEPTION: "x" }), /ROUNDS/);
});

test("the bound cannot be widened without the named exception: not by the height, not by the slots of a round", () => {
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_MAX_HEIGHT: "100000" }), /MAX_HEIGHT/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_MAX_HEIGHT: "108" }), /MAX_HEIGHT/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_SLOTS_PER_ROUND: "10000" }), /named exception/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_SLOTS_PER_ROUND: "52" }), /named exception/);
  assert.equal(settingsFrom({ ...LIVE, ICEROOT_E2E_SLOTS_PER_ROUND: "53" }).boundHeight, 107);
  // The height may lower the bound, never raise it; the verdict still judges against the bound.
  const lowered = settingsFrom({ ...LIVE, ICEROOT_E2E_MAX_HEIGHT: "60" });
  assert.equal(lowered.maxHeight, 60);
  assert.equal(lowered.boundHeight, 107);
  assert.equal(settingsFrom({ ...LIVE, ICEROOT_E2E_MAX_HEIGHT: "107" }).maxHeight, 107);
  // A named exception allows another round length, and the bound follows it.
  const named = settingsFrom({ ...LIVE, ICEROOT_E2E_SLOTS_PER_ROUND: "100", ICEROOT_E2E_ROUNDS_EXCEPTION: "a named exception" });
  assert.equal(named.boundHeight, 201);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_SLOTS_PER_ROUND: "100", ICEROOT_E2E_ROUNDS_EXCEPTION: "a named exception", ICEROOT_E2E_MAX_HEIGHT: "202" }), /MAX_HEIGHT/);
});

test("the gate run (strict) is refused in a dry run", () => {
  assert.match(refusal({ ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE, ICEROOT_E2E_STRICT: "1" }), /STRICT=1.*MODE=live/);
  assert.equal(settingsFrom({ ...LIVE, ICEROOT_E2E_STRICT: "1" }).strict, true);
});

test("the other relays are a list of URLs, each different from the others and from the first", () => {
  assert.deepEqual(settingsFrom(LIVE).otherRelays, []);
  const several = settingsFrom({ ...LIVE, ICEROOT_E2E_OTHER_RELAYS: "http://127.0.0.1:27679/api, http://127.0.0.1:27689/api" });
  assert.deepEqual(several.otherRelays, ["http://127.0.0.1:27679/api", "http://127.0.0.1:27689/api"]);
  assert.match(describe(several).join("\n"), /and 2 more/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_OTHER_RELAYS: LIVE.ICEROOT_E2E_RELAY }), /twice/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_OTHER_RELAYS: "http://127.0.0.1:27679/api,http://127.0.0.1:27679/api" }), /twice/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_OTHER_RELAYS: "not a url" }), /OTHER_RELAYS/);
});

test("the three runs use three funding accounts and the two TypeScript runs two validators", () => {
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_FUNDER_RUST: "1" }), /different funding accounts/);
  assert.match(refusal({ ...LIVE, ICEROOT_E2E_VALIDATOR_CHROMIUM: "0" }), /different validators/);
  assert.equal(settingsFrom({ ...LIVE, ICEROOT_E2E_FUNDER_NODE: "2", ICEROOT_E2E_FUNDER_CHROMIUM: "1" }).funders.node, 2);
});

test("the dry run needs no chain and pins the recorded one", () => {
  const dry = settingsFrom({ ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE });
  assert.equal(dry.live, false);
  assert.equal(dry.genesisHash, GENESIS);
  assert.match(describe(dry).join("\n"), /recorded answers, no chain is contacted/);
});

test("an environment file: names are checked, the process wins, and a token is kept from others", () => {
  const directory = mkdtempSync(join(tmpdir(), "e2e-env-"));
  try {
    const file = join(directory, "e2e.env");
    const lines = Object.entries(LIVE).map(([name, value]) => `${name}=${value}`);
    writeFileSync(file, `# a comment\n${lines.join("\n")}\nICEROOT_E2E_ENDPOINT=https://devnet-api.example/api\nICEROOT_E2E_ENDPOINT_TOKEN=secret-token\n`);
    chmodSync(file, 0o644);
    assert.throws(() => readEnvironmentFile(file), /chmod 600/);
    chmodSync(file, 0o600);
    const pairs = readEnvironmentFile(file);
    const settings = settingsFrom({ ICEROOT_E2E_CHAIN_ID: "17668" }, pairs);
    assert.equal(settings.chainId, "17668", "a variable of the process wins over the file");
    assert.equal(settings.relay, LIVE.ICEROOT_E2E_RELAY);
    assert.equal(settings.endpointToken, "secret-token");
    assert.ok(!describe(settings).join("\n").includes("secret-token"), "the description never shows the token");
    assert.match(describe(settings).join("\n"), /token set/);
    writeFileSync(file, "ICEROOT_E2E_NOT_A_NAME=1\n");
    assert.throws(() => readEnvironmentFile(file), /not a name/);
    writeFileSync(file, "just words\n");
    assert.throws(() => readEnvironmentFile(file), /expected NAME=value/);
    assert.throws(() => readEnvironmentFile(join(directory, "missing.env")), /does not exist/);
    assert.throws(() => settingsFrom({ ...LIVE, ICEROOT_E2E_ENDPOINT_TOKEN: "x" }), /without ICEROOT_E2E_ENDPOINT/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the template names only names the environment takes, and with its values filled in it is a valid live environment", () => {
  const text = readFileSync(join(root, "test", "e2e", "e2e.env.template"), "utf8");
  const active = [...text.matchAll(/^ICEROOT_E2E_([A-Z_]+)=/gm)].map((match) => match[1]);
  const commented = [...text.matchAll(/^#(ICEROOT_E2E_[A-Z_]+)=/gm)].map((match) => match[1].slice("ICEROOT_E2E_".length));
  for (const name of [...active, ...commented]) {
    assert.ok(name in NAMES, `${name} is not documented in environment.mjs`);
  }
  const directory = mkdtempSync(join(tmpdir(), "e2e-template-"));
  try {
    const file = join(directory, "e2e.env");
    writeFileSync(file, text);
    const settings = settingsFrom({}, readEnvironmentFile(file));
    assert.equal(settings.live, true);
    assert.equal(settings.rounds, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// ---- the verdict ---------------------------------------------------------------------------------

const RUN = "run-under-test";
const step = (status, extra = {}) => ({ name: extra.name ?? "a step", status, detail: "", ...extra });
const fullResults = (override = {}) => {
  const matrix = JSON.parse(readFileSync(join(root, "test", "e2e", "matrix.json"), "utf8"));
  const results = {};
  for (const entry of matrix.cases) {
    for (const runner of entry.runners) {
      results[runner] ??= { runner, runId: RUN, mode: "live", cases: {}, tips: [{ at: "end", height: 90 }] };
      results[runner].cases[String(entry.case)] = { steps: [step("PASS")] };
    }
  }
  results.node.cases["14"] = { steps: [step("PASS")] };
  results.rust.cases["16"] = {
    steps: [
      step("PASS", { name: "native Rust verified the artifacts of the node run" }),
      step("PASS", { name: "native Rust verified the artifacts of the chromium run" }),
    ],
  };
  results.chromium.cases["14"] = { steps: [step("PASS")] };
  for (const [runner, cases] of Object.entries(override)) {
    Object.assign(results[runner].cases, cases);
  }
  return results;
};
const live = settingsFrom({ ...LIVE, ICEROOT_E2E_RUN_ID: RUN });

test("a live run where every cell passes exits 0; a failed step exits 1 whatever the allow-list says", () => {
  assert.equal(judge({ settings: live, results: fullResults(), allow: [] }).exit, 0);
  const failed = fullResults({ node: { 4: { steps: [step("PASS"), step("FAIL", { detail: "a balance" })] } } });
  const allow = [{ case: 4, runner: "node", reason: "a reason" }];
  const verdict = judge({ settings: live, results: failed, allow });
  assert.equal(verdict.exit, 1);
  assert.equal(verdict.cells.find((cell) => cell.case === 4 && cell.runner === "node").status, "FAIL");
});

test("a NOT RUN step fails a live run unless the allow-list excuses it with a reason, and never under strict", () => {
  const results = fullResults({ node: { 16: { steps: [step("NOT RUN", { name: "the connection through the app-wiring endpoint", reason: "not set" })] } } });
  assert.equal(judge({ settings: live, results, allow: [] }).exit, 1);
  const allow = [{ case: 16, runner: "node", step: "the connection through the app-wiring endpoint", reason: "the endpoint is set only in the gate run" }];
  const excused = judge({ settings: live, results, allow });
  assert.equal(excused.exit, 0);
  assert.equal(excused.totals.allowed, 1);
  assert.match(render(excused), /allowed: the endpoint is set only/);
  // Another step of the same cell is not excused by an entry for one step.
  const other = fullResults({ node: { 16: { steps: [step("NOT RUN", { name: "another step", reason: "not set" })] } } });
  assert.equal(judge({ settings: live, results: other, allow }).exit, 1);
  const strict = settingsFrom({ ...LIVE, ICEROOT_E2E_STRICT: "1", ICEROOT_E2E_RUN_ID: RUN });
  assert.equal(judge({ settings: strict, results, allow }).exit, 1);
});

test("a runner that produced no result, or stopped, fails the run", () => {
  const missing = fullResults();
  delete missing.chromium;
  const verdict = judge({ settings: live, results: missing, allow: [] });
  assert.equal(verdict.exit, 1);
  assert.ok(verdict.cells.filter((cell) => cell.runner === "chromium").every((cell) => cell.status === "NOT RUN"));
  const stopped = fullResults();
  stopped.node = { runner: "node", runId: RUN, error: "WasmLoadFailed: the module", cases: {} };
  const crashed = judge({ settings: live, results: stopped, allow: [] });
  assert.equal(crashed.exit, 1);
  assert.ok(crashed.cells.filter((cell) => cell.runner === "node").every((cell) => cell.status === "FAIL"));
});

test("a result of another run, or one without a run id, is not this run's: the cell is NOT RUN and the run fails", () => {
  for (const [label, edit] of [
    ["another run", (report) => ({ ...report, runId: "an-earlier-run" })],
    ["no run id", ({ runId, ...report }) => report],
  ]) {
    const results = fullResults();
    results.chromium = edit(results.chromium);
    results.rust = edit(results.rust);
    const verdict = judge({ settings: live, results, allow: [] });
    assert.equal(verdict.exit, 1, label);
    const cells = verdict.cells.filter((cell) => cell.runner === "chromium" || cell.runner === "rust");
    assert.ok(cells.every((cell) => cell.status === "NOT RUN" && cell.reasons.includes("no result")), label);
    assert.match(render(verdict), /not a result of this run/, label);
    // Not in a dry run either, where the cells that wait for a chain are the only excuse.
    const dry = settingsFrom({ ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE, ICEROOT_E2E_RUN_ID: RUN });
    assert.equal(judge({ settings: dry, results, allow: [] }).exit, 1, `${label}, dry`);
  }
  // A verdict asked for without a run id accepts nothing.
  const noId = judge({ settings: settingsFrom(LIVE), results: fullResults(), allow: [] });
  assert.equal(noId.exit, 1);
  assert.equal(noId.totals.pass, 0);
});

test("a run refuses an artifacts directory that holds the files of an earlier run", () => {
  const directory = mkdtempSync(join(tmpdir(), "e2e-stale-"));
  try {
    // The results of a run that passed everything, as an earlier run left them.
    writeFileSync(join(directory, "results-node.json"), JSON.stringify(fullResults().node));
    for (const name of ["typescript-node.json", "summary.json"]) {
      const clean = mkdtempSync(join(tmpdir(), "e2e-stale-one-"));
      try {
        writeFileSync(join(clean, name), "{}");
        const run = spawnSync(process.execPath, ["test/e2e/run.mjs"], {
          cwd: root,
          encoding: "utf8",
          env: { ...withoutRunnerContext(), ...LIVE, ICEROOT_E2E_ARTIFACTS: clean, ICEROOT_E2E_RUNNERS: "go" },
        });
        assert.equal(run.status, 2, `${name}: ${run.stdout}${run.stderr}`);
        assert.match(run.stderr, /choose a new directory/);
      } finally {
        rmSync(clean, { recursive: true, force: true });
      }
    }
    const run = spawnSync(process.execPath, ["test/e2e/run.mjs"], {
      cwd: root,
      encoding: "utf8",
      env: { ...withoutRunnerContext(), ...LIVE, ICEROOT_E2E_ARTIFACTS: directory, ICEROOT_E2E_RUNNERS: "go" },
    });
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /results-node\.json/);
    assert.doesNotMatch(run.stdout, /PASS/, "no cell of the old file is printed as this run's");
    // The summary run by hand over such a directory has no run id to tie the files to.
    const summary = spawnSync(process.execPath, ["test/e2e/summary.mjs"], {
      cwd: root,
      encoding: "utf8",
      env: { ...withoutRunnerContext(), ...LIVE, ICEROOT_E2E_ARTIFACTS: directory },
    });
    assert.equal(summary.status, 2, summary.stdout + summary.stderr);
    assert.match(summary.stderr, /no run id/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("case 16 needs both TypeScript runs, the native reading of their artifacts, and a chain that stayed within its bound", () => {
  const unread = fullResults({ rust: { 16: { steps: [step("PASS", { name: "native Rust verified the artifacts of the node run" })] } } });
  const verdict = judge({ settings: live, results: unread, allow: [] });
  assert.equal(verdict.cells.find((cell) => cell.case === 16 && cell.runner === "meta").status, "FAIL");
  const over = fullResults();
  over.node.tips = [{ at: "end", height: 108 }];
  assert.equal(judge({ settings: live, results: over, allow: [] }).cells.find((cell) => cell.case === 16 && cell.runner === "meta").status, "FAIL");
  // The meta cell compares the tips with the bound of the rounds (107), not with a lower height the run was asked to stop at.
  const lowered = settingsFrom({ ...LIVE, ICEROOT_E2E_MAX_HEIGHT: "60", ICEROOT_E2E_RUN_ID: RUN });
  const between = fullResults();
  between.node.tips = [{ at: "end", height: 90 }];
  assert.equal(judge({ settings: lowered, results: between, allow: [] }).cells.find((cell) => cell.case === 16 && cell.runner === "meta").status, "PASS");
});

test("a dry run exits 0 only when nothing failed and every step that did not run waits for a chain", () => {
  const dry = settingsFrom({ ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE, ICEROOT_E2E_RUN_ID: RUN });
  const waiting = fullResults({ node: { 5: { steps: [step("PASS"), step("NOT RUN", { reason: "chain" })] } } });
  const verdict = judge({ settings: dry, results: waiting, allow: [] });
  assert.equal(verdict.gate, false);
  assert.match(render(verdict), /not a result of the gate/);
  assert.equal(verdict.cells.find((cell) => cell.case === 5 && cell.runner === "node").expectedWithoutChain, true);
  const other = fullResults({ node: { 5: { steps: [step("NOT RUN", { reason: "dependency" })] } } });
  assert.equal(judge({ settings: dry, results: other, allow: [] }).exit, 1);
});

test("the allow-list is a list with a reason for every entry", () => {
  const directory = mkdtempSync(join(tmpdir(), "e2e-allow-"));
  try {
    const file = join(directory, "allow.json");
    writeFileSync(file, JSON.stringify({ format: "iceroot-e2e-allow-list/1", allow: [{ case: 14, runner: "go", reason: "the Go suite runs it" }] }));
    assert.equal(readAllowList(file).length, 1);
    writeFileSync(file, JSON.stringify({ format: "iceroot-e2e-allow-list/1", allow: [{ case: 14, runner: "go" }] }));
    assert.throws(() => readAllowList(file), /reason/);
    writeFileSync(file, JSON.stringify({ allow: [] }));
    assert.throws(() => readAllowList(file), /format/);
    assert.equal(readAllowList(join(root, "test", "e2e", "allow-list.json")).every((entry) => entry.reason.length > 0), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the matrix names sixteen cases, each with runners the harness knows", () => {
  const matrix = JSON.parse(readFileSync(join(root, "test", "e2e", "matrix.json"), "utf8"));
  assert.deepEqual(matrix.cases.map((entry) => entry.case), Array.from({ length: 16 }, (_, index) => index + 1));
  for (const entry of matrix.cases) {
    assert.ok(entry.runners.length > 0 && entry.runners.every((runner) => matrix.runners.includes(runner)), `case ${entry.case}`);
  }
});

// ---- the dry run of the Node scenario ------------------------------------------------------------

test("the dry run of the Node scenario passes every step that needs no chain and says so for the others", () => {
  const directory = mkdtempSync(join(tmpdir(), "e2e-dry-"));
  try {
    const run = spawnSync(process.execPath, ["test/e2e/node.e2e.mjs"], {
      cwd: root,
      encoding: "utf8",
      env: { ...withoutRunnerContext(), ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE, ICEROOT_E2E_ARTIFACTS: directory, ICEROOT_E2E_RUN_ID: RUN },
    });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(readFileSync(join(directory, "results-node.json"), "utf8"));
    assert.equal(report.mode, "dry");
    assert.equal(report.runId, RUN, "the result carries the id of the run");
    assert.deepEqual(Object.keys(report.cases).sort((a, b) => a - b), Array.from({ length: 16 }, (_, index) => String(index + 1)));
    const steps = Object.values(report.cases).flatMap((entry) => entry.steps);
    assert.deepEqual(steps.filter((entry) => entry.status === "FAIL"), []);
    assert.ok(steps.every((entry) => entry.status !== "NOT RUN" || entry.reason === "chain"), "every step that did not run needs the chain");
    assert.equal(steps.filter((entry) => entry.status === "PASS").length, 21);
    assert.equal(report.cases["12"].steps.find((entry) => entry.name.startsWith("recorded history:"))?.status, "PASS");
    for (const number of ["12", "13", "14", "15"]) {
      assert.ok(report.cases[number].steps.some((entry) => entry.status === "PASS"), `case ${number} ran something`);
    }
    assert.equal(report.cases["14"].status, "PASS");
    assert.equal(report.cases["15"].status, "PASS");
    for (const number of ["3", "4", "5", "8", "10", "11", "12"]) {
      assert.equal(report.cases[number].status, "NOT RUN", `case ${number} is not a pass without a chain`);
    }
    const artifacts = JSON.parse(readFileSync(join(directory, "typescript-node.json"), "utf8"));
    assert.equal(artifacts.runId, RUN, "the artifact for native Rust carries the id of the run");
    assert.equal(artifacts.signIn.signature.algorithm, "ml-dsa-65");
    assert.equal(artifacts.network.chainId, 27668);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// ---- the server of the Chromium run --------------------------------------------------------------

function upstream() {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, authorization: request.headers.authorization, lastEventId: request.headers["last-event-id"] });
    if (request.url?.includes("/events")) {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write("event: hello\ndata: {}\n\n");
      setTimeout(() => {
        response.write("id: 1\nevent: block\ndata: {}\n\n");
        response.end();
      }, 20);
      return;
    }
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ echo: Buffer.concat(chunks).toString("utf8") }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

test("the Chromium run's server serves files under the page policy and forwards the services on the page's own origin", async () => {
  const relay = await upstream();
  const indexer = await upstream();
  const web = await serveE2e(root, {
    services: { relay: { url: `${relay.url}/api` }, indexer: { url: `${indexer.url}/api` }, endpoint: { url: `${relay.url}/api`, token: "secret-token" } },
    config: { live: true, chainId: "27668" },
  });
  try {
    const page = await fetch(`${web.url}/test/e2e/page.html`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy"), /script-src 'self' 'wasm-unsafe-eval'/);
    assert.match(page.headers.get("content-security-policy"), /connect-src 'self'/);
    const worker = await fetch(`${web.url}/sandboxed/test/e2e/signer-worker.js`);
    assert.equal(worker.status, 200);
    assert.match(worker.headers.get("content-security-policy"), /default-src 'none'/);
    assert.deepEqual(await (await fetch(`${web.url}/config.json`)).json(), { live: true, chainId: "27668" });
    assert.equal((await fetch(`${web.url}/test/e2e/no-such-file.js`)).status, 404);
    // A path that climbs out of the repository is not served (sent as written: fetch would tidy it).
    const climbing = await new Promise((resolve, reject) => {
      const { port } = new URL(web.url);
      http.get({ host: "127.0.0.1", port, path: "/../../../../../../etc/hostname" }, (answer) => {
        answer.resume();
        resolve(answer.statusCode);
      }).on("error", reject);
    });
    assert.equal(climbing, 404, "no file outside the repository");

    const posted = await fetch(`${web.url}/relay/network/list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"a":1}' });
    assert.deepEqual(await posted.json(), { echo: '{"a":1}' });
    assert.deepEqual(relay.seen[0], { method: "POST", url: "/api/network/list", authorization: undefined, lastEventId: undefined });
    await (await fetch(`${web.url}/indexer/search/transactions`, { method: "POST", body: "{}" })).text();
    assert.equal(indexer.seen[0].url, "/api/search/transactions");
    // The token is added by the server and never reaches the page.
    const through = await fetch(`${web.url}/endpoint/network/list`, { method: "POST", body: "{}" });
    assert.equal(through.headers.get("authorization"), null);
    await through.text();
    assert.equal(relay.seen.at(-1).authorization, "Bearer secret-token");
    // An event stream is passed on as it arrives, with the header that resumes it.
    const stream = await fetch(`${web.url}/indexer/events?epoch=`, { headers: { Accept: "text/event-stream", "Last-Event-ID": "5" } });
    assert.match(stream.headers.get("content-type"), /text\/event-stream/);
    assert.match(await stream.text(), /event: hello[\s\S]*id: 1/);
    assert.equal(indexer.seen.at(-1).lastEventId, "5");
  } finally {
    await web.close();
    relay.server.close();
    indexer.server.close();
  }
});

// A service that records what reaches it: the method, the path, the headers and the whole body.
function recorder() {
  const seen = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      if (request.url?.includes("/events")) {
        response.writeHead(200, { "Content-Type": "text/event-stream", "Content-Security-Policy": "default-src 'none'" });
        response.write("event: hello\ndata: {}\n\n");
        setTimeout(() => response.end("id: 1\nevent: block\ndata: {}\n\n"), 20);
        return;
      }
      response.writeHead(200, { "Content-Type": "application/json", "Content-Security-Policy": "default-src 'none'", "X-Upstream": "yes" });
      response.end(JSON.stringify({ length: Buffer.byteLength(request.method === "GET" ? "" : seen.at(-1).body) }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

/** A POST that the client sends chunked (no Content-Length), as a page's streamed body would be; resolves to { status, text }. */
function postChunked(base, path, parts) {
  return new Promise((resolve, reject) => {
    const { port } = new URL(base);
    const request = http.request({ host: "127.0.0.1", port, path, method: "POST", headers: { "Content-Type": "application/json", "Transfer-Encoding": "chunked" } }, (answer) => {
      const chunks = [];
      answer.on("data", (chunk) => chunks.push(chunk));
      answer.on("end", () => resolve({ status: answer.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", reject);
    for (const part of parts) {
      request.write(part);
    }
    request.end();
  });
}

test("the Chromium run's server sends a POST on with a Content-Length equal to the body, never chunked", async () => {
  const service = await recorder();
  const web = await serveE2e(root, { services: { endpoint: { url: `${service.url}/api`, token: "secret-token", maxBody: ENDPOINT_MAX_BODY } } });
  try {
    // The page's own request carries a length.
    const body = JSON.stringify({ accounts: ["a", "b"], note: "héllo" });
    const direct = await fetch(`${web.url}/endpoint/network/list`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    assert.equal(direct.status, 200);
    await direct.text();
    assert.equal(service.seen[0].headers["content-length"], String(Buffer.byteLength(body)), "the length of the bytes, not of the characters");
    assert.equal(service.seen[0].headers["transfer-encoding"], undefined);
    assert.equal(service.seen[0].body, body);
    assert.equal(service.seen[0].headers.authorization, "Bearer secret-token");
    // A body that reaches the server chunked still leaves it with a length and in one piece.
    const chunked = await postChunked(web.url, "/endpoint/network/list", ['{"a":', "1,", '"b":2}']);
    assert.equal(chunked.status, 200);
    assert.equal(service.seen[1].body, '{"a":1,"b":2}');
    assert.equal(service.seen[1].headers["content-length"], "13");
    assert.equal(service.seen[1].headers["transfer-encoding"], undefined);
    // An empty POST carries a zero length.
    await (await fetch(`${web.url}/endpoint/network/list`, { method: "POST" })).text();
    assert.equal(service.seen[2].headers["content-length"], "0");
    assert.equal(service.seen[2].headers["transfer-encoding"], undefined);
    // A body of exactly the bound passes.
    const full = "x".repeat(ENDPOINT_MAX_BODY);
    const atBound = await fetch(`${web.url}/endpoint/network/list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: full });
    assert.equal(atBound.status, 200);
    await atBound.text();
    assert.equal(service.seen[3].headers["content-length"], String(ENDPOINT_MAX_BODY));
    assert.equal(service.seen.length, 4);
  } finally {
    await web.close();
    service.server.close();
  }
});

test("the Chromium run's server refuses a body over the service's bound itself, and passes nothing on", async () => {
  assert.equal(ENDPOINT_MAX_BODY, 16384);
  assert.equal(NODE_API_MAX_BODY, 4194304);
  const endpoint = await recorder();
  const relay = await recorder();
  const web = await serveE2e(root, {
    services: { endpoint: { url: `${endpoint.url}/api`, maxBody: ENDPOINT_MAX_BODY }, relay: { url: `${relay.url}/api` }, small: { url: `${relay.url}/api`, maxBody: 8 } },
  });
  try {
    // With a length declared.
    const over = await fetch(`${web.url}/endpoint/network/list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "x".repeat(ENDPOINT_MAX_BODY + 1) });
    assert.equal(over.status, 413);
    const text = await over.text();
    assert.match(text, /endpoint/, "the answer names the service");
    assert.match(text, /16384/, "the answer names the bound");
    // Chunked, so the size is known only as it arrives.
    const chunked = await postChunked(web.url, "/endpoint/network/list", ["y".repeat(ENDPOINT_MAX_BODY), "y"]);
    assert.equal(chunked.status, 413);
    assert.match(chunked.text, /endpoint.*16384/);
    // A bound set on another service is that service's own.
    const small = await fetch(`${web.url}/small/x`, { method: "POST", body: "123456789" });
    assert.equal(small.status, 413);
    assert.match(await small.text(), /small.*8 bytes/);
    // The relay states no bound: it takes the node API's, so a body the endpoint would refuse passes.
    const ok = await fetch(`${web.url}/relay/transactions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "z".repeat(ENDPOINT_MAX_BODY + 1) });
    assert.equal(ok.status, 200);
    await ok.text();
    assert.equal(endpoint.seen.length, 0, "nothing reached the endpoint");
    assert.equal(relay.seen.length, 1, "only the relay's request reached a service");
    assert.equal(relay.seen[0].headers["content-length"], String(ENDPOINT_MAX_BODY + 1));
    // The node API's own bound is refused too (one byte over).
    const huge = await fetch(`${web.url}/relay/transactions`, { method: "POST", body: "w".repeat(NODE_API_MAX_BODY + 1) });
    assert.equal(huge.status, 413);
    assert.match(await huge.text(), /relay.*4194304/);
    assert.equal(relay.seen.length, 1);
  } finally {
    await web.close();
    endpoint.server.close();
    relay.server.close();
  }
});

test("the Chromium run's server forwards a GET and a request with no body as before, and the answer unchanged but for the page policy", async () => {
  const service = await recorder();
  const web = await serveE2e(root, { services: { indexer: { url: `${service.url}/api`, maxBody: 4 } } });
  try {
    const get = await fetch(`${web.url}/indexer/status?x=1`, { headers: { Accept: "application/json" } });
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("x-upstream"), "yes", "the answer's headers are passed on");
    assert.equal(get.headers.get("content-security-policy"), null, "the service's own policy is dropped");
    await get.text();
    assert.equal(service.seen[0].method, "GET");
    assert.equal(service.seen[0].url, "/api/status?x=1");
    assert.equal(service.seen[0].headers["content-length"], undefined);
    assert.equal(service.seen[0].headers["transfer-encoding"], undefined);
    assert.equal(service.seen[0].headers.accept, "application/json");
    // A request with no body is not bounded (a bound of 4 bytes does not touch it).
    const head = await fetch(`${web.url}/indexer/status`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(service.seen[1].method, "HEAD");
    assert.equal(service.seen[1].headers["content-length"], undefined);
    // The event stream arrives in pieces, in order, with its resume header.
    const stream = await fetch(`${web.url}/indexer/events`, { headers: { Accept: "text/event-stream", "Last-Event-ID": "5" } });
    assert.match(stream.headers.get("content-type"), /text\/event-stream/);
    assert.equal(stream.headers.get("content-security-policy"), null);
    const reader = stream.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /event: hello/);
    assert.doesNotMatch(first, /id: 1/, "the first event is passed on before the stream ends");
    let rest = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      rest += new TextDecoder().decode(chunk.value);
    }
    assert.match(rest, /id: 1/);
    assert.equal(service.seen[2].headers["last-event-id"], "5");
    assert.equal(service.seen[2].headers["content-length"], undefined);
  } finally {
    await web.close();
    service.server.close();
  }
});

test("the Chromium run's server serves only the parts of the repository the run needs, and nothing beside the directory", async () => {
  const parent = mkdtempSync(join(tmpdir(), "e2e-serve-"));
  try {
    const base = join(parent, "package");
    const sibling = join(parent, "package-other");
    for (const directory of [join(base, "dist"), join(base, "build"), join(base, "test", "e2e"), join(sibling, "dist")]) {
      mkdirSync(directory, { recursive: true });
    }
    writeFileSync(join(base, "dist", "a.js"), "export {};");
    writeFileSync(join(base, "build", "e2e.env"), "ICEROOT_E2E_ENDPOINT_TOKEN=secret-token\n");
    writeFileSync(join(base, "test", "e2e", ".hidden"), "x");
    writeFileSync(join(base, "package.json"), "{}");
    writeFileSync(join(sibling, "dist", "b.js"), "export const other = 1;");
    const web = await serveE2e(base);
    try {
      const status = (path) =>
        new Promise((resolve, reject) => {
          const { port } = new URL(web.url);
          http.get({ host: "127.0.0.1", port, path }, (answer) => {
            answer.resume();
            resolve(answer.statusCode);
          }).on("error", reject);
        });
      assert.equal(await status("/dist/a.js"), 200);
      assert.equal(await status("/build/e2e.env"), 404, "the environment file of a gate run is not served");
      assert.equal(await status("/package.json"), 404, "only the build, the run's files and the fixtures");
      assert.equal(await status("/test/e2e/.hidden"), 404, "no dot file");
      // A path that leaves the directory for a sibling whose name starts with the same text.
      assert.equal(await status("/dist/../../package-other/dist/b.js"), 404, "no sibling directory");
      assert.equal(await status("/dist/..%2F..%2Fpackage-other%2Fdist%2Fb.js"), 404, "no sibling directory, encoded");
    } finally {
      await web.close();
    }
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a service that cannot be reached is a 502 with its reason", async () => {
  const dead = await upstream();
  const url = dead.url;
  dead.server.close();
  const web = await serveE2e(root, { services: { relay: { url: `${url}/api` } } });
  try {
    const answer = await fetch(`${web.url}/relay/network/list`, { method: "POST", body: "{}" });
    assert.equal(answer.status, 502);
    assert.match(await answer.text(), /could not be reached/);
  } finally {
    await web.close();
  }
});

// ---- the Makefile -----------------------------------------------------------------------------------

test("the live target refuses to start without an environment and the plan prints what a run would do", () => {
  const clean = { ...withoutRunnerContext() };
  for (const name of Object.keys(clean)) {
    if (name.startsWith("ICEROOT_E2E_")) {
      delete clean[name];
    }
  }
  const refused = spawnSync("make", ["e2e"], { cwd: root, encoding: "utf8", env: clean });
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /no environment/);
  const directory = mkdtempSync(join(tmpdir(), "e2e-make-"));
  try {
    const plan = spawnSync("make", ["e2e-plan", `E2E_ARTIFACTS=${directory}`], {
      cwd: root,
      encoding: "utf8",
      env: { ...clean, ...LIVE },
    });
    assert.equal(plan.status, 0, plan.stdout + plan.stderr);
    assert.match(plan.stdout, /what this run does/);
    assert.match(plan.stdout, /chromium/);
    assert.match(plan.stdout, /--features e2e --test e2e/);
    assert.match(plan.stdout, /27668/);
    const names = spawnSync("make", ["e2e-env"], { cwd: root, encoding: "utf8", env: clean });
    assert.match(names.stdout, /ICEROOT_E2E_GENESIS_HASH/);
    // The gate target is always live: a mode of dry in the environment file does not make it a dry run.
    const file = join(directory, "dry.env");
    writeFileSync(file, `${Object.entries(LIVE).map(([name, value]) => `${name}=${value}`).join("\n")}\nICEROOT_E2E_MODE=dry\n`);
    const target = spawnSync("make", ["-n", "e2e", `E2E_ENV=${file}`, `E2E_ARTIFACTS=${directory}`], { cwd: root, encoding: "utf8", env: clean });
    assert.match(target.stdout, /ICEROOT_E2E_MODE=live .*test\/e2e\/run\.mjs/);
    // Even then the process wins over the file: the run's settings are live.
    assert.equal(settingsFrom({ ICEROOT_E2E_MODE: "live" }, { ...readEnvironmentFile(file) }).live, true);
    const dryStrict = spawnSync(process.execPath, ["test/e2e/run.mjs"], {
      cwd: root,
      encoding: "utf8",
      env: { ...clean, ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: PHRASE_FILE, ICEROOT_E2E_STRICT: "1", ICEROOT_E2E_ARTIFACTS: directory },
    });
    assert.equal(dryStrict.status, 2, dryStrict.stdout + dryStrict.stderr);
    assert.match(dryStrict.stderr, /MODE=live/);
    const noBuild = spawnSync(process.execPath, ["test/e2e/run.mjs"], { cwd: root, encoding: "utf8", env: { ...clean, ...LIVE, ICEROOT_E2E_ARTIFACTS: directory, ICEROOT_E2E_RUNNERS: "go" } });
    assert.notEqual(noBuild.status, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
