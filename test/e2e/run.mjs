#!/usr/bin/env node
// `make sdk-3b-e2e`: the end-to-end run of the SDK against a devnet, or a dry run against the recorded
// answers of the specification's examples.
//
//   node test/e2e/run.mjs [--print]      (environment: ICEROOT_E2E_ENV_FILE and the variables of environment.mjs)
//
// It refuses to start without the environment, prints what it will run, runs the Node run and the
// Chromium run at the same time (each funded by its own account), then the reduced native Rust run (which
// also reads the signed messages the two TypeScript runs left), then the Go leg when a Go checkout is
// named, writes every result under the artifacts directory, and judges them (summary.mjs). The exit
// status is the verdict's: 0 only when no case failed and nothing was left out without an excuse.
//
// ICEROOT_E2E_RUNNERS (default node,chromium,rust,go) names the runners to start; a runner left out has
// its cells NOT RUN, which the verdict does not excuse.
//
// Build the package first (npm run build); Chromium needs Playwright's browser.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, EnvironmentError, ROOT, settingsFromProcess } from "./environment.mjs";
import { judge, leftovers, readAllowList, readResults, render } from "./summary.mjs";

const RUNNERS = ["node", "chromium", "rust", "go"];

function fail(message) {
  console.error(`e2e: ${message}`);
  process.exit(2);
}

let settings;
try {
  settings = settingsFromProcess();
} catch (error) {
  if (error instanceof EnvironmentError) {
    fail(error.message);
  }
  throw error;
}
if (settings.artifacts === undefined) {
  fail("ICEROOT_E2E_ARTIFACTS is not set (the Makefile names a directory for it)");
}
const selected = (process.env.ICEROOT_E2E_RUNNERS ?? RUNNERS.join(",")).split(",").map((name) => name.trim());
for (const name of selected) {
  if (!RUNNERS.includes(name)) {
    fail(`ICEROOT_E2E_RUNNERS takes ${RUNNERS.join(", ")}, not ${name}`);
  }
}

const cargo = (process.env.ICEROOT_E2E_CARGO ?? "cargo").split(/\s+/).filter(Boolean);
const go = (process.env.ICEROOT_E2E_GO ?? "go").split(/\s+/).filter(Boolean);
const playwright = join(ROOT, "node_modules", ".bin", "playwright");

const legacyJob = {
  label: "rust-legacy",
  command: cargo[0],
  args: [...cargo.slice(1), "test", "--manifest-path", join(settings.rustDir, "Cargo.toml"), "-p", "iceroot-sdk-legacy"],
  cwd: settings.rustDir,
};

const jobs = {
  node: { label: "node", command: process.execPath, args: ["test/e2e/node.e2e.mjs"], cwd: ROOT },
  chromium: { label: "chromium", command: playwright, args: ["test", "-c", "playwright.e2e.config.ts"], cwd: ROOT },
  rust: {
    label: "rust",
    command: cargo[0],
    args: [...cargo.slice(1), "test", "--manifest-path", join(settings.rustDir, "Cargo.toml"), "-p", "iceroot-sdk", "--features", "e2e", "--test", "e2e", "--", "--nocapture", "--test-threads=1"],
    cwd: settings.rustDir,
  },
  "rust-legacy": legacyJob,
  go: settings.goDir && {
    label: "go",
    command: go[0],
    args: [...go.slice(1), "test", "-count=1", "-v", "-run", "^TestIDSignIn|^TestIDMessages", "."],
    cwd: settings.goDir,
  },
};

const lines = [
  "e2e: what this run does",
  "",
  ...describe(settings).map((line) => `  ${line}`),
  "",
  `  runners         ${selected.join(", ")}`,
  ...selected.map((name) => `  ${name.padEnd(15)} ${jobs[name] ? `${jobs[name].command} ${jobs[name].args.join(" ")}` : "(not run: GO_DIR is not set)"}`),
  ...(selected.includes("rust") ? [`  ${"rust (case 15)".padEnd(15)} ${legacyJob.command} ${legacyJob.args.join(" ")}`] : []),
  `  verdict         node test/e2e/summary.mjs (${settings.live ? "a live run" : "a dry run, not a gate result"})`,
  "",
];
console.log(lines.join("\n"));
if (process.argv.includes("--print")) {
  process.exit(0);
}

// What the runs load: the package, and the legacy package with its test build (case 15 runs its own tests).
for (const [required, build] of [
  ["dist/node/index.js", "npm run build"],
  ["dist/node/id.js", "npm run build"],
  ["dist/web/id.js", "npm run build"],
  ["dist/web/iceroot_sdk_id_bg.wasm", "npm run build"],
  ["legacy/dist/node/index.js", "npm run build:legacy"],
  ["legacy/build/test/dist/node/index.js", "npm run build:legacy:test"],
]) {
  if (!existsSync(join(ROOT, required))) {
    fail(`${required} is missing: run ${build} first`);
  }
}
// A directory that holds the results of an earlier run is refused: its files would be read as this run's.
const earlier = existsSync(settings.artifacts) ? leftovers(readdirSync(settings.artifacts)) : [];
if (earlier.length > 0) {
  fail(`${settings.artifacts} already holds the files of an earlier run (${earlier.slice(0, 4).join(", ")}${earlier.length > 4 ? ", ..." : ""}): choose a new directory`);
}
mkdirSync(settings.artifacts, { recursive: true });
// Every result this run writes carries this id; the verdict reads no result without it.
settings = Object.freeze({ ...settings, runId: randomUUID() });
writeFileSync(join(settings.artifacts, "RUN-ID"), `${settings.runId}\n`);
const logFile = join(settings.artifacts, "run.log");
writeFileSync(logFile, `${new Date().toISOString()} start ${settings.mode}\n`);
const children = new Map();

function stamp(text) {
  appendFileSync(logFile, `${new Date().toISOString()} ${text}\n`);
}

/** The resolved settings as variables: every runner reads the same values, whatever file they came from. */
function exportEnvironment() {
  const values = {
    MODE: settings.mode,
    RELAY: settings.relay,
    OTHER_RELAYS: settings.otherRelays.length > 0 ? settings.otherRelays.join(",") : undefined,
    INDEXER: settings.indexer,
    CHAIN_ID: settings.chainId,
    GENESIS_HASH: settings.genesisHash,
    PHRASE: settings.phrase,
    FUNDER_NODE: settings.funders.node,
    FUNDER_CHROMIUM: settings.funders.chromium,
    FUNDER_RUST: settings.funders.rust,
    VALIDATOR_NODE: settings.validators.node,
    VALIDATOR_CHROMIUM: settings.validators.chromium,
    ENDPOINT: settings.endpoint,
    ENDPOINT_TOKEN: settings.endpointToken,
    ROUNDS: settings.rounds,
    ROUNDS_EXCEPTION: settings.roundsException,
    SLOT_SECONDS: settings.slotSeconds,
    SLOTS_PER_ROUND: settings.slotsPerRound,
    MAX_HEIGHT: settings.maxHeight,
    TX_TIMEOUT_SECONDS: settings.txTimeoutMs / 1000,
    POLL_MS: settings.pollMs,
    ARTIFACTS: settings.artifacts,
    RUN_ID: settings.runId,
    RUST_DIR: settings.rustDir,
  };
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.startsWith("ICEROOT_E2E_")) {
      delete env[name];
    }
  }
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) {
      env[`ICEROOT_E2E_${name}`] = String(value);
    }
  }
  return env;
}

function runJob(name) {
  return new Promise((resolve) => {
    const job = jobs[name];
    if (!job) {
      resolve(undefined);
      return;
    }
    stamp(`start ${name}: ${job.command} ${job.args.join(" ")}`);
    const child = spawn(job.command, job.args, { cwd: job.cwd, env: exportEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
    children.set(name, child);
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk) => {
        const parts = (rest + chunk).split("\n");
        rest = parts.pop() ?? "";
        for (const line of parts) {
          console.log(line.startsWith(`[${job.label}] `) ? line : `[${job.label}] ${line}`);
        }
      });
      stream.on("end", () => rest && console.log(rest.startsWith(`[${job.label}] `) ? rest : `[${job.label}] ${rest}`));
    }
    child.on("error", (error) => {
      console.log(`[${job.label}] could not start ${job.command}: ${error.message}`);
      stamp(`error ${name}: ${error.message}`);
      resolve(127);
    });
    child.on("close", (code, signal) => {
      children.delete(name);
      stamp(`end ${name}: status ${code ?? signal}`);
      resolve(code ?? 128);
    });
  });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const child of children.values()) {
      child.kill(signal);
    }
    process.exit(130);
  });
}

/** Runs a job and returns its status and its output lines. */
async function captured(name) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => {
    lines.push(args.join(" "));
    original(...args);
  };
  let status;
  try {
    status = await runJob(name);
  } finally {
    console.log = original;
  }
  return { status, text: lines.join("\n") };
}

/** The Go leg: the output of `go test -v` becomes one step of case 14. */
async function goLeg() {
  const { status, text } = await captured("go");
  const passed = (text.match(/--- PASS: Test/g) ?? []).length;
  const failed = (text.match(/--- FAIL: Test/g) ?? []).length;
  const ok = status === 0 && failed === 0 && passed > 0;
  const report = {
    runner: "go",
    runId: settings.runId,
    mode: settings.mode,
    cases: {
      14: {
        title: "Sign-in version 2 in Go",
        steps: [{ name: "the Go module's sign-in and message tests", status: ok ? "PASS" : "FAIL", detail: `${passed} tests passed, ${failed} failed (status ${status})` }],
      },
    },
  };
  writeFileSync(join(settings.artifacts, "results-go.json"), `${JSON.stringify(report, null, 2)}\n`);
}

/** The native legacy proof crate's tests: one step of case 15 in the Rust results. */
async function rustLegacy() {
  const { status, text } = await captured("rust-legacy");
  const passed = [...text.matchAll(/test result: ok\. (\d+) passed/g)].reduce((sum, match) => sum + Number(match[1]), 0);
  const failed = [...text.matchAll(/(\d+) failed/g)].reduce((sum, match) => sum + Number(match[1]), 0);
  const ok = status === 0 && failed === 0 && passed > 0;
  const file = join(settings.artifacts, "results-rust.json");
  // The step is added only to the result this run's Rust job wrote; otherwise it stands alone.
  const written = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  const report = written?.runId === settings.runId ? written : { runner: "rust", runId: settings.runId, mode: settings.mode, cases: {} };
  report.cases["15"] ??= { title: "case 15", steps: [] };
  report.cases["15"].steps.push({
    name: "the legacy proof crate's tests replay the stored Solar proofs natively",
    status: ok ? "PASS" : "FAIL",
    detail: `${passed} tests passed, ${failed} failed (status ${status})`,
  });
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
}

const started = Date.now();
const typescript = selected.filter((name) => name === "node" || name === "chromium").map((name) => runJob(name));
await Promise.all(typescript);
if (selected.includes("rust")) {
  await runJob("rust");
  await rustLegacy();
}
if (selected.includes("go") && jobs.go) {
  await goLeg();
}
stamp(`runs done in ${Math.round((Date.now() - started) / 1000)} s`);

const verdict = judge({
  settings,
  results: readResults(settings.artifacts),
  allow: settings.strict ? [] : readAllowList(settings.allowList),
});
const text = render(verdict);
writeFileSync(join(settings.artifacts, "SUMMARY.md"), `${text}\n`);
writeFileSync(join(settings.artifacts, "summary.json"), `${JSON.stringify(verdict, null, 2)}\n`);
stamp(`verdict exit ${verdict.exit}`);
console.log(`\n${text}`);
console.log(`\ne2e: results and artifacts are in ${settings.artifacts}`);
process.exit(verdict.exit);
