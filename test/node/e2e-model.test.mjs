// The live steps of the end-to-end cases run against a model of the chain (test/e2e/model-chain.mjs): a
// process-local stand-in for the node API and the indexer with the rules of a transfer, a name
// registration, a share declaration, a vote, the declarations and the event stream. It finds mistakes in the harness (a wrong field, a wrong wait, a wrong sum)
// before a run against a devnet. It is not a chain and says nothing about the chain's behaviour.

import { replayHistory } from "../e2e/history.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import * as sdk from "../../dist/node/index.js";
import * as id from "../../dist/node/id.js";
import * as vote from "../../dist/node/vote.js";
import * as webId from "../../dist/web/id.js";
import { ConsoleCheck, EXPECTED_CONSOLE_ERRORS, STEP_MARKER } from "../e2e/console-check.mjs";
import { modelChain } from "../e2e/model-chain.mjs";
import { makeSigner } from "../e2e/signer.mjs";
import "../e2e/cases.js";
import { dist, root } from "./helpers.mjs";

const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const FIXTURES = join(root, "test", "fixtures", "v2");
const SEEDS = readFileSync(join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-seeds.json"), "utf8");
const PHRASE = readFileSync(join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-phrase.txt"), "utf8").trim();

/** The whole run against a model of the chain; `modelOptions` and `env` change the model's indexer and the settings. */
async function runAgainstModel(modelOptions = {}, env = {}, context = {}) {
  await webId.initId(readFileSync(join(dist, "web", "iceroot_sdk_id_bg.wasm")));
  const model = modelChain({ id, phrase: PHRASE, fixtures: FIXTURES, seeds: SEEDS, genesisHash: GENESIS, ...modelOptions });
  const report = await globalThis.IceRootE2e.run({
    runner: "node",
    label: "model",
    env: {
      live: true,
      relay: "http://relay.model/api",
      otherRelays: ["http://relay2.model/api"],
      indexer: "http://indexer.model/api",
      chainId: "27668",
      genesisHash: GENESIS,
      phrase: PHRASE,
      funderIndex: 1,
      validatorIndex: 0,
      pollMs: 1,
      txTimeoutMs: 30_000,
      maxHeight: 5_000,
      indexerWaitMs: 30_000,
      ...env,
    },
    connect: { transport: model.transport, rateLimit: false },
    sdk,
    id,
    vote,
    seeds: SEEDS,
    recorded: async (name) => readFileSync(join(FIXTURES, name), "utf8"),
    replayHistory,
    signer: makeSigner(webId),
    log: () => {},
    ...context,
  });
  return { model, report };
}

test("the live steps of cases 1 to 4, 6, 7, 11, 12 and 13 pass against the model of the chain, and what the model does not have is not a pass", async () => {
  const { model, report } = await runAgainstModel();
  const status = (number, text) => report.cases[number].steps.find((step) => step.name.includes(text));
  const failures = Object.values(report.cases).flatMap((entry) => entry.steps).filter((step) => step.status === "FAIL" && !/claim|stale|validator registers|node key is replaced|consensus key|2 of 3|one signature|authorizes/.test(step.name));
  assert.deepEqual(failures.map((step) => `${step.name}: ${step.detail}`), []);
  for (const [number, text] of [
    [1, "held to the pinned chain on first contact"],
    [1, "held to the same chain"],
    [1, "each further relay"],
    [1, "relay pinned to another genesis"],
    [2, "funded accounts hold ROOT"],
    [3, "funder pays the new account"],
    [4, "one recipient with a memo"],
    [4, "256 recipients"],
    [4, "at the fee floor is accepted"],
    [4, "one unit below the floor is refused"],
    [5, "registers a name"],
    [6, "validator declares its terms"],
    [7, "declaration is read back from the indexer's /validator/declarations"],
    [7, "VoteSnapshot.fromIndexer"],
    [12, "event stream resumes"],
    [11, "twenty validators"],
    [11, "validator account's vote is refused"],
    [13, "first instance submits"],
    [12, "in the indexer's search"],
  ]) {
    assert.equal(status(number, text)?.status, "PASS", `case ${number}, ${text}: ${JSON.stringify(status(number, text))}`);
  }
  // The model refuses a fee one unit below the floor and a vote of a validator, and says why.
  assert.ok(model.refusals.includes("fee_too_low"));
  assert.ok(model.refusals.includes("validator_cannot_vote"));
  // Cases the model cannot serve do not pass.
  assert.notEqual(report.cases["9"].status, "PASS");
  assert.notEqual(report.cases["10"].status, "PASS");
  assert.equal(report.cases["16"].steps.some((step) => step.status === "PASS"), false, "no endpoint is set: nothing passed in case 16");
});

test("the browser checks the refusal of a validator vote without a share declaration", async () => {
  const { model, report } = await runAgainstModel({}, {}, { runner: "chromium", label: "web", id: webId });
  assert.equal(report.cases[6].steps.length, 0);
  assert.equal(report.cases[11].status, "PASS", JSON.stringify(report.cases[11].steps));
  assert.ok(model.refusals.includes("validator_cannot_vote"));
});

test("an indexer that takes a few status reads for each block is waited for, within the bound: cases 7 and 12 pass", async () => {
  const { report } = await runAgainstModel({ indexerReadsPerBlock: 2 });
  for (const [number, text] of [
    [7, "declaration is read back from the indexer's /validator/declarations"],
    [7, "VoteSnapshot.fromIndexer"],
    [12, "in the indexer's search"],
  ]) {
    const step = report.cases[number].steps.find((entry) => entry.name.includes(text));
    assert.equal(step?.status, "PASS", `case ${number}, ${text}: ${JSON.stringify(step)}`);
  }
});

test("an indexer that never reaches the block fails the steps that need it, naming the case and the step, and the later steps do not run", async () => {
  const { report } = await runAgainstModel({ indexerReadsPerBlock: Infinity }, { indexerWaitMs: 150 });
  const declared = report.cases["7"].steps.find((entry) => entry.name.includes("/validator/declarations"));
  assert.equal(declared.status, "FAIL");
  assert.match(declared.detail, /^case 7, step "the declaration is read back from the indexer's \/validator\/declarations": the indexer did not reach height \d+ within 150 ms/);
  const snapshot = report.cases["7"].steps.find((entry) => entry.name.includes("VoteSnapshot.fromIndexer"));
  assert.equal(snapshot.status, "NOT RUN", "a step that needs the declaration does not run after it failed");
  const search = report.cases["12"].steps.find((entry) => entry.name.includes("in the indexer's search"));
  assert.equal(search.status, "FAIL");
  assert.match(search.detail, /^case 12, step "the transactions of the earlier cases are in the indexer's search": the indexer did not reach height \d+ within 150 ms/);
  assert.equal(report.cases["7"].status, "FAIL");
  assert.equal(report.cases["12"].status, "FAIL");
});

test("an indexer that has stalled behind the node's tip fails the search step of case 12, naming the case and the step", async () => {
  const { report } = await runAgainstModel({ indexerStopsAtLastTransaction: true }, { indexerWaitMs: 150 });
  const search = report.cases["12"].steps.find((entry) => entry.name.includes("in the indexer's search"));
  assert.equal(search.status, "FAIL");
  assert.match(search.detail, /^case 12, step "the transactions of the earlier cases are in the indexer's search": the indexer did not reach height \d+ within 150 ms/);
  // The steps of case 7 only need the block of their own transaction, which the stalled indexer has indexed.
  for (const text of ["/validator/declarations", "VoteSnapshot.fromIndexer"]) {
    assert.equal(report.cases["7"].steps.find((entry) => entry.name.includes(text)).status, "PASS", text);
  }
});

test("the steps that submit a transaction to be refused announce themselves to the console check, and the model refuses the submissions two of the table's entries expect", async () => {
  const check = new ConsoleCheck();
  const announced = [];
  const { model, report } = await runAgainstModel({}, {}, {
    stepStarted: (number, name) => {
      announced.push(`${number} ${name}`);
      check.message({ type: () => "log", text: () => STEP_MARKER + JSON.stringify([number, name]), location: () => ({ url: "" }) });
    },
  });
  // The model answers a refused submission with HTTP 422, as the node does: every such answer reaches the console of
  // a browser, so the model's refusals stand in for those lines, each in the step that was running.
  assert.deepEqual(model.refusals.sort(), ["fee_too_low", "validator_cannot_vote"]);
  for (const entry of EXPECTED_CONSOLE_ERRORS) {
    assert.ok(announced.includes(`${entry.case} ${entry.step}`), `the step ${entry.case} ${entry.step} announces itself`);
  }
  assert.equal(announced.length, Object.values(report.cases).reduce((sum, entry) => sum + entry.steps.length, 0), "every step announces itself once, before it runs");
});
