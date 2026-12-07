// The sandbox page of the Manifest V3 quickstart (docs/quickstart/mv3-extension.md) is run as the page
// runs it: the two classic scripts and the page's own script in one scope with no fetch, a message in, a
// message out. The script is taken from the page's text, so the page and the test cannot differ.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";

import * as id from "../../dist/node/id.js";
import { dist, root } from "./helpers.mjs";

const PHRASE = readFileSync(join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-phrase.txt"), "utf8").trim();
const NETWORK = {
  name: "iceroot-devnet",
  chainId: 27668,
  hrp: "tice",
  genesisHash: "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb",
  epoch: "2026-01-01T00:00:00Z",
  token: { symbol: "ROOT", decimals: 18 },
  slip44: 1,
};

/** The text of the code block that begins with `first`, from the page. */
function block(first) {
  const text = readFileSync(join(root, "docs", "quickstart", "mv3-extension.md"), "utf8");
  const start = text.indexOf(first);
  assert.ok(start > 0, `${first} is in the page`);
  const open = text.lastIndexOf("```", start);
  const bodyStart = text.indexOf("\n", open) + 1;
  return text.slice(bodyStart, text.indexOf("\n```", start));
}

function sandbox() {
  const listeners = [];
  const parent = {};
  const replies = [];
  const context = vm.createContext({
    TextEncoder,
    TextDecoder,
    URL,
    WebAssembly,
    FinalizationRegistry,
    crypto: globalThis.crypto,
    atob,
    console,
    parent,
    BigInt,
  });
  context.globalThis = context;
  context.self = context;
  context.window = context;
  context.parent = parent;
  context.addEventListener = (type, listener) => listeners.push([type, listener]);
  const iife = join(dist, "iife");
  for (const file of ["iceroot-sdk-id.js", "iceroot-sdk-id-bytes.js"]) {
    vm.runInContext(readFileSync(join(iife, file), "utf8"), context, { filename: file });
  }
  vm.runInContext(block("// extension/sandbox.js"), context, { filename: "sandbox.js" });
  const post = (data, source = parent) => {
    for (const [, listener] of listeners) {
      listener({ source: Object.assign(source, { postMessage: (reply) => replies.push(reply) }), data });
    }
  };
  return { post, replies, parent };
}

function description(draftOverride = {}) {
  const profile = id.profiles.idDevnet({ relays: ["http://127.0.0.1:1/api"], chainId: "27668", genesisHash: NETWORK.genesisHash });
  const chain = id.IdChain.load(profile, NETWORK);
  const key = id.IdKey.fromPhrase(PHRASE, chain.profile, { index: 1 });
  const fees = id.FeeSchedule.firstMilestone();
  const outputs = [{ address: id.IdAddress.text("tice", new Uint8Array(32).fill(7)), amount: 12345n }];
  const draft = id.IdBuilder.create(chain, fees, key.address("tice"), 1n, { memo: "mv3" }).transfer(outputs);
  const request = {
    network: NETWORK,
    fees: fees.toJSON(),
    sender: key.address("tice"),
    nonce: "1",
    memo: "mv3",
    index: 1,
    phrase: PHRASE,
    outputs: outputs.map((output) => ({ address: output.address, amount: String(output.amount) })),
    expectedId: draft.id,
    expectedPayload: Buffer.from(draft.signingPayload).toString("hex"),
    ...draftOverride,
  };
  key.release();
  return { request, id: draft.id };
}

test("the quickstart's sandbox builds the draft again and signs the one that was reviewed", () => {
  const { post, replies } = sandbox();
  const { request, id: draftId } = description();
  post({ id: 1, op: "sign", args: request });
  assert.equal(replies.length, 1);
  assert.equal(replies[0].ok, true, replies[0].error);
  assert.equal(replies[0].result.id, draftId);
  const read = id.IdTransaction.decode(replies[0].result.hex).summary("tice");
  assert.equal(read.id, draftId);
  assert.equal(read.operation.outputs[0].amount, 12345n);
});

test("the sandbox refuses a draft that is not the one reviewed, a phrase of another wallet, and a message from another window", () => {
  const { post, replies, parent } = sandbox();
  const { request } = description();
  post({ id: 2, op: "sign", args: { ...request, outputs: [{ ...request.outputs[0], amount: "99999" }] } });
  assert.equal(replies.at(-1).ok, false);
  assert.match(replies.at(-1).error, /not the transaction you reviewed/);
  post({ id: 3, op: "sign", args: { ...request, index: 2 } });
  assert.equal(replies.at(-1).ok, false);
  assert.match(replies.at(-1).error, /another wallet/);
  const before = replies.length;
  post({ id: 4, op: "sign", args: request }, { not: "the parent" });
  assert.equal(replies.length, before, "a message from a window that is not the parent gets no answer");
  assert.ok(parent);
});
