// The live steps of the end-to-end cases run against a model of the chain (test/e2e/model-chain.mjs): a
// process-local stand-in for the node API and the indexer with the rules of a transfer, a name
// registration, a share declaration, a vote, the declarations and the event stream. It finds mistakes in the harness (a wrong field, a wrong wait, a wrong sum)
// before a run against a devnet. It is not a chain and says nothing about the chain's behaviour.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import * as sdk from "../../dist/node/index.js";
import * as id from "../../dist/node/id.js";
import * as vote from "../../dist/node/vote.js";
import * as webId from "../../dist/web/id.js";
import { modelChain } from "../e2e/model-chain.mjs";
import { makeSigner } from "../e2e/signer.mjs";
import "../e2e/cases.js";
import { dist, root } from "./helpers.mjs";

const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const FIXTURES = join(root, "test", "fixtures", "v2");
const SEEDS = readFileSync(join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-seeds.json"), "utf8");
const PHRASE = readFileSync(join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-phrase.txt"), "utf8").trim();

test("the live steps of cases 1 to 4, 6, 7, 11, 12 and 13 pass against the model of the chain, and what the model does not have is not a pass", async () => {
  await webId.initId(readFileSync(join(dist, "web", "iceroot_sdk_id_bg.wasm")));
  const model = modelChain({ id, phrase: PHRASE, fixtures: FIXTURES, seeds: SEEDS, genesisHash: GENESIS });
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
    },
    connect: { transport: model.transport, rateLimit: false },
    sdk,
    id,
    vote,
    seeds: SEEDS,
    recorded: async (name) => readFileSync(join(FIXTURES, name), "utf8"),
    signer: makeSigner(webId),
    log: () => {},
  });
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
