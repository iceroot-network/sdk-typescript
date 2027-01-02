// The finality surface of `@iceroot-network/sdk/id` through the WebAssembly builds in Node: the pure
// checks of test/shared/finality-checks.js (the five routes, the members of a network that enforces
// finality, the wait driven by raw responses), then the relay's methods and the wait loop against a
// fake transport that answers with the recorded and hand-written answers of test/fixtures/v2.
// The loop's sleep is recorded. The deadline checks also exercise delayed responses.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import "../shared/finality-checks.js";
import * as id from "../../dist/node/id.js";
import * as webId from "../../dist/web/id.js";
import { dist, root } from "./helpers.mjs";

const FIXTURES = join(root, "test", "fixtures", "v2");
const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const TIP = "a6e1edb0c522f458fa609ad9d1c8afbc3690da80b37ff91f383bbfbf6d48ccbe";
const TX = "ab5de93e311dd1430b1c69616b8b693028ba985dcfaef649f9a8071256f3c378";
const GENESIS_TX = "11d2fd5720628553308b0008d5b4b746246847f1e2426da7161a0a7887ef266c";
const RELAY = "http://127.0.0.1:4003/api";
const INDEXER = "http://127.0.0.1:4004/api";

const fixture = (name) => readFileSync(join(FIXTURES, name));
const json = (name) => JSON.parse(fixture(name).toString("utf8"));
const files = () => Object.fromEntries(readdirSync(FIXTURES).filter((name) => name.endsWith(".json") || name.endsWith(".txt")).map((name) => [name, fixture(name).toString("utf8")]));
const tip = { index: 2, hash: TIP };
const genesis = { index: 1, hash: GENESIS };

const profile = () => id.profiles.idDevnet({ relays: [RELAY], chainId: "27668", genesisHash: GENESIS });

// ---- the checks that run in every context -------------------------------------------------------

const EXPECTED_TALLY = {
  routes: 5,
  answers: 16,
  "typed views": 7,
  "other chains refused": 3,
  "arguments refused": 6,
  "finality members": 8,
  "relay-only operations refused": 5,
  "wait steps": 26,
  "wait stops": 4,
  refusals: 6,
};

test("the finality checks pass in the Node build", async () => {
  const report = await globalThis.IceRootFinalityChecks.run({ id, files: files() });
  assert.deepEqual(report.failures, []);
  assert.equal(report.ok, true);
  assert.deepEqual(report.tally, EXPECTED_TALLY);
});

test("the same checks in the browser build run as a second module instance", async () => {
  await webId.initId(readFileSync(join(dist, "web", "iceroot_sdk_id_bg.wasm")));
  const report = await globalThis.IceRootFinalityChecks.run({ id: webId, files: files() });
  assert.deepEqual(report.failures, []);
  assert.equal(report.ok, true);
});

// ---- a fake relay and a fake indexer ------------------------------------------------------------

/**
 * A transport that answers by path. A route is an object, or an array of them taken in turn (the
 * last one stays). `file` is a fixture, `text` a body, `until` a promise the answer waits for.
 */
function transportOf(base, routes) {
  const sent = [];
  const transport = async (url, init) => {
    const path = new URL(url).pathname.slice(new URL(base).pathname.length);
    sent.push({ path, method: init.method, body: init.body });
    const route = routes[path];
    assert.ok(route, `no route for ${path}`);
    const next = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    if (next.until !== undefined) {
      await next.until;
    }
    if (next.delayMs !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, next.delayMs));
    }
    return new Response(next.text ?? fixture(next.file), { status: next.status ?? 200, headers: next.headers ?? {} });
  };
  return { transport, sent };
}

const base = { "/network/list": { file: "network-list.answer.json" }, "/network/configuration": { file: "network-configuration.answer.json" } };

async function connect(routes) {
  const fake = transportOf(RELAY, { ...base, ...routes });
  const relay = await id.IdRelay.connect(profile(), RELAY, { transport: fake.transport, rateLimit: false });
  return { relay, sent: fake.sent };
}

async function connectIndexer(routes) {
  const fake = transportOf(INDEXER, {
    "/network/list": { file: "network-list.answer.json" },
    "/network/configuration": { file: "network-configuration.answer.json" },
    "/indexer/status": { file: "indexer-status.answer.json" },
    ...routes,
  });
  const indexer = await id.IdIndexer.connect(profile(), INDEXER, { transport: fake.transport, rateLimit: false });
  return { indexer, sent: fake.sent };
}

/** A sleep that records what it was asked and returns at once. */
function sleeps() {
  const asked = [];
  return { asked, sleep: async (milliseconds) => void asked.push(milliseconds) };
}

const requested = (sent, path) => sent.filter((request) => request.path === path).length;

// ---- the relay's methods ------------------------------------------------------------------------

test("the relay has a method for each finality route, and each answers as the node wrote", async () => {
  const { relay, sent } = await connect({
    "/finality/status": { file: "finality-status.enforced.answer.json" },
    "/finality/stall": { file: "finality-stall.stalled.answer.json" },
    "/finality/validator": { file: "finality-validator.jailed.answer.json" },
    "/finality/election": { file: "finality-election.page.answer.json" },
    "/finality/configuration": { file: "finality-configuration.answer.json" },
  });
  assert.deepEqual(await relay.finalityStatus(), json("finality-status.enforced.answer.json"));
  assert.deepEqual(await relay.finalityStall(), json("finality-stall.stalled.answer.json"));
  assert.deepEqual(await relay.finalityValidator({ name: "exampleval" }), json("finality-validator.jailed.answer.json"));
  assert.deepEqual(await relay.finalityElection({ offset: 0, limit: 2 }), json("finality-election.page.answer.json"));
  assert.deepEqual(await relay.finalityConfiguration(), json("finality-configuration.answer.json"));
  const bodies = Object.fromEntries(sent.filter((request) => request.path.startsWith("/finality/")).map((request) => [request.path, JSON.parse(request.body)]));
  assert.deepEqual(bodies["/finality/validator"], json("finality-validator.request.json"));
  assert.deepEqual(bodies["/finality/election"], json("finality-election.request.json"));
  assert.deepEqual(bodies["/finality/status"], json("request-common.json"));
  // The page is the first without an argument.
  assert.equal((await relay.finalityElection()).enforced, true);
  assert.equal(JSON.parse(sent.filter((request) => request.path === "/finality/election").at(-1).body).limit, 100);
});

test("a network that does not enforce finality answers the routes with the stamp and nothing else", async () => {
  const { relay } = await connect({
    "/finality/stall": { file: "finality-stall.not-enforced.answer.json" },
    "/finality/validator": { file: "finality-validator.not-enforced.answer.json" },
    "/finality/election": { file: "finality-election.not-enforced.answer.json" },
  });
  for (const answer of [await relay.finalityStall(), await relay.finalityValidator({ address: "tice1wehryftvx7hd6wgmx846x6u562f4gq6lzeupy0uxvnasz0rnkujqg27fry" }), await relay.finalityElection()]) {
    assert.equal(answer.enforced, false);
    assert.deepEqual(Object.keys(answer).sort(), ["block_identifier", "enforced", "timestamp"]);
  }
});

test("a relay of another chain, and a node error, keep their typed codes", async () => {
  const other = await connect({ "/finality/status": { file: "finality-status.other-genesis.answer.json" } });
  await assert.rejects(other.relay.finalityStatus(), (error) => error instanceof id.WrongChain);
  const missing = await connect({ "/finality/validator": { file: "error-validator-not-found.answer.json", status: 404 } });
  await assert.rejects(missing.relay.finalityValidator({ name: "nobody" }), (error) => error.code === "Node" && error.details.code === json("error-validator-not-found.answer.json").code);
});

test("the capabilities follow the relay's configuration: finality is on exactly when the rules are enforced", async () => {
  const enforced = await connect({ "/finality/configuration": { file: "finality-configuration.answer.json" } });
  const on = await enforced.relay.capabilities();
  assert.equal(on.has("finality"), true);
  assert.ok(on.list().includes("finality"));
  const shadow = await connect({ "/finality/configuration": { file: "finality-configuration.not-enforced.answer.json" } });
  const off = await shadow.relay.capabilities();
  assert.equal(off.has("finality"), false);
  // Nothing else changes with it.
  assert.deepEqual(on.list().filter((name) => name !== "finality"), off.list());
  assert.equal(off.has("transfer"), true);
  // The profile itself never says so: the capability is read from the relay, never assumed.
});

test("capabilities() reads /network/configuration again so asset, lock and swap switches follow a milestone without mutating relay.configuration", async () => {
  const ASSET_CAPS = ["assets", "migration-exit", "time-locks", "htlc", "swaps"];
  const withMilestone = (patch) => {
    const body = json("network-configuration.answer.json");
    body.milestone = { ...body.milestone, ...patch };
    return { text: JSON.stringify(body) };
  };
  const before = { file: "network-configuration.answer.json" };
  const allOn = withMilestone({
    "seedbed.assets": true,
    "seedbed.timeLocks": true,
    "seedbed.htlc": true,
    "seedbed.swaps": true,
    "timeLocks.maxEntries": 256,
    "timeLocks.minEntryWholeUnits": 1,
    "htlc.minLockBlocks": 10,
  });
  const noSwaps = withMilestone({
    "seedbed.assets": true,
    "seedbed.timeLocks": true,
    "seedbed.htlc": true,
    "seedbed.swaps": false,
    "timeLocks.maxEntries": 256,
    "timeLocks.minEntryWholeUnits": 1,
    "htlc.minLockBlocks": 10,
  });
  const { relay, sent } = await connect({
    "/network/configuration": [before, before, allOn, noSwaps, { file: "network-configuration.other-genesis.answer.json" }],
    "/finality/configuration": [
      { file: "finality-configuration.not-enforced.answer.json" },
      { file: "finality-configuration.answer.json" },
      { file: "finality-configuration.answer.json" },
      { file: "finality-configuration.answer.json" },
    ],
  });

  const initial = await relay.capabilities();
  for (const name of [...ASSET_CAPS, "finality"]) {
    assert.equal(initial.has(name), false, `before milestone: ${name}`);
  }

  const after = await relay.capabilities();
  for (const name of [...ASSET_CAPS, "finality"]) {
    assert.equal(after.has(name), true, `after milestone: ${name}`);
  }
  assert.equal(relay.configuration.milestone["seedbed.assets"], undefined, "relay.configuration stays as accepted at connect");

  const partial = await relay.capabilities();
  for (const name of ["assets", "migration-exit", "time-locks", "htlc", "finality"]) {
    assert.equal(partial.has(name), true, `partial milestone: ${name}`);
  }
  assert.equal(partial.has("swaps"), false, "partial milestone: swaps off");

  await assert.rejects(relay.capabilities(), (error) => error instanceof id.WrongChain);
  assert.equal(requested(sent, "/network/configuration"), 5);
});

// ---- the wait loop -------------------------------------------------------------------------------

test("a wait from a known block runs to final, sleeping between two requests and never before the first", async () => {
  const { relay, sent } = await connect({
    "/block/transaction": [{ file: "block-transaction.pending.answer.json" }, { file: "block-transaction.pending-final.answer.json" }],
    "/network/status": [{ file: "network-status.enforced.answer.json" }, { file: "network-status.enforced-two.answer.json" }],
    "/finality/stall": { file: "finality-stall.ok.answer.json" },
  });
  const { asked, sleep } = sleeps();
  const progress = [];
  const result = await relay.waitFinal(TX, { block: tip, sleep, onProgress: (known, step) => progress.push([known.finalizedHeight, step.next]) });
  assert.equal(result.final, true);
  assert.deepEqual(result.block, tip);
  assert.equal(result.progress.finalizedHeight, 2);
  // Four requests, in the order the machine asked: the block, the status twice, the block again. The stall state goes beside the first status.
  assert.deepEqual(sent.filter((request) => request.path !== "/network/list" && request.path !== "/network/configuration").map((request) => request.path), ["/block/transaction", "/network/status", "/finality/stall", "/network/status", "/block/transaction"]);
  // One sleep between two requests (the interval, 2 seconds by default), none after the last answer.
  assert.deepEqual(asked, [2000, 2000, 2000]);
  assert.deepEqual(progress.map(([, next]) => next), ["ask", "ask", "ask", "final"]);
  assert.deepEqual(progress.map(([height]) => height), [null, 1, 2, 2]);
});

test("a wait from the pool asks the indexer where the transaction went, and reads the block it names", async () => {
  const viewed = json("block-transaction.pending.answer.json");
  const found = { block_identifier: tip, timestamp: 1767225608000, transactions: [{ block_identifier: tip, transaction: viewed.transaction }], total_count: 1 };
  const { relay, sent } = await connect({
    "/mempool/transaction": [{ file: "mempool-transaction.answer.json" }, { file: "error-transaction-not-found.answer.json", status: 404 }],
    "/block/transaction": [{ file: "block-transaction.pending-final.answer.json" }],
  });
  const { indexer, sent: indexerSent } = await connectIndexer({ "/search/transactions": { text: JSON.stringify(found) } });
  const { asked, sleep } = sleeps();
  const result = await relay.waitFinal(TX, { indexer, sleep, intervalMs: 500 });
  assert.equal(result.final, true);
  assert.deepEqual(result.block, tip);
  assert.equal(requested(sent, "/mempool/transaction"), 2);
  assert.equal(requested(indexerSent, "/search/transactions"), 1);
  const search = JSON.parse(indexerSent.find((request) => request.path === "/search/transactions").body);
  assert.equal(search.transaction_identifier.hash, TX);
  // A pause after each answer that asked for more: the pool held it, the pool let go (the indexer is asked), the index named the block.
  assert.deepEqual(asked, [500, 500, 500]);
});

test("without an indexer and without a block, the wait says the block is unknown once the pool lets go, with no pause after that answer", async () => {
  const gone = await connect({ "/mempool/transaction": [{ file: "error-transaction-not-found.answer.json", status: 404 }] });
  const first = sleeps();
  const result = await gone.relay.waitFinal(TX, { sleep: first.sleep });
  assert.deepEqual([result.final, result.reason], [false, "blockUnknown"]);
  assert.deepEqual(first.asked, []);
  // The pool held it at the first request: one pause, and the answer that lets go is the end.
  const held = await connect({ "/mempool/transaction": [{ file: "mempool-transaction.answer.json" }, { file: "error-transaction-not-found.answer.json", status: 404 }] });
  const second = sleeps();
  const later = await held.relay.waitFinal(TX, { sleep: second.sleep, intervalMs: 500 });
  assert.deepEqual([later.final, later.reason], [false, "blockUnknown"]);
  assert.deepEqual(second.asked, [500]);
  assert.equal(requested(held.sent, "/mempool/transaction"), 2);
});

test("a transaction the pool took out itself ends the wait with the node's code, with and without an indexer", async () => {
  const gone = { text: JSON.stringify({ ...json("error-transaction-not-found.answer.json"), details: { dropped: "unlock_not_in_future" } }), status: 404 };
  const nothing = { block_identifier: tip, timestamp: 1767225608000, transactions: [], total_count: 0 };
  const { relay, sent } = await connect({ "/mempool/transaction": [{ file: "mempool-transaction.answer.json" }, gone] });
  const { indexer, sent: asked } = await connectIndexer({ "/search/transactions": { text: JSON.stringify(nothing) } });
  // The timeout is only there for a wait that would not end.
  const result = await relay.waitFinal(TX, { indexer, intervalMs: 1, timeoutMs: 2000 });
  assert.deepEqual([result.final, result.reason, result.progress.dropped], [false, "dropped", "unlock_not_in_future"]);
  assert.equal(requested(sent, "/mempool/transaction"), 2);
  assert.equal(requested(asked, "/search/transactions"), 1);
  const alone = await connect({ "/mempool/transaction": gone });
  const ended = await alone.relay.waitFinal(TX, { sleep: sleeps().sleep });
  assert.deepEqual([ended.reason, ended.progress.dropped], ["dropped", "unlock_not_in_future"]);
  await assert.rejects(alone.relay.request("mempoolTransaction", { transaction: TX }), (error) => error.code === "Node" && error.details.dropped === "unlock_not_in_future");
});

test("a block that was replaced sends the wait back to the pool and, without an indexer, ends it as unknown", async () => {
  const { relay, sent } = await connect({
    "/block/transaction": { file: "error-block-not-found.answer.json", status: 404 },
    "/mempool/transaction": { file: "error-transaction-not-found.answer.json", status: 404 },
  });
  const { asked, sleep } = sleeps();
  const result = await relay.waitFinal(TX, { block: tip, sleep });
  assert.deepEqual([result.final, result.reason], [false, "blockUnknown"]);
  assert.equal(requested(sent, "/block/transaction"), 1);
  assert.equal(requested(sent, "/mempool/transaction"), 1);
  assert.deepEqual(asked, [2000]);
});

test("a network that does not enforce finality ends the wait with its reason, never as final or as not yet", async () => {
  const { relay } = await connect({ "/block/transaction": { file: "block-transaction.answer.json" } });
  const { asked, sleep } = sleeps();
  const result = await relay.waitFinal(GENESIS_TX, { block: genesis, sleep });
  assert.deepEqual([result.final, result.reason], [false, "notEnforced"]);
  assert.deepEqual(asked, []);
});

test("a rate limit that names a wait is waited out and the same request is asked again", async () => {
  const limited = { status: 429, file: "rate-limited.answer.json" };
  const { relay, sent } = await connect({ "/block/transaction": [limited, { file: "block-transaction.enforced.answer.json" }] });
  const { asked, sleep } = sleeps();
  const result = await relay.waitFinal(GENESIS_TX, { block: genesis, sleep, intervalMs: 100 });
  assert.equal(result.final, true);
  // The node asked for 60 seconds: longer than the interval, so that is the wait.
  assert.deepEqual(asked, [60_000]);
  assert.equal(requested(sent, "/block/transaction"), 2);
});

test("a wait of a node's rate limit is capped at a minute, whatever the node asks", async () => {
  const limited = { status: 429, file: "error-rate-limited-no-wait.answer.json", headers: { "retry-after": "3600" } };
  const { relay } = await connect({ "/block/transaction": [limited, { file: "block-transaction.enforced.answer.json" }] });
  const { asked, sleep } = sleeps();
  const result = await relay.waitFinal(GENESIS_TX, { block: genesis, sleep, intervalMs: 100 });
  assert.equal(result.final, true);
  assert.deepEqual(asked, [60_000]);
});

test("a signal that is aborted before the call sends no request", async () => {
  const { relay, sent } = await connect({ "/block/transaction": { file: "block-transaction.pending.answer.json" } });
  const controller = new AbortController();
  controller.abort();
  const before = sent.length;
  await assert.rejects(relay.waitFinal(TX, { block: tip, signal: controller.signal }), (error) => error.name === "AbortError");
  assert.equal(sent.length, before);
});

test("an error that repeating does not mend is thrown with its code, and one that may is asked again", async () => {
  const { relay } = await connect({ "/mempool/transaction": [{ file: "error-unavailable.answer.json", status: 503 }, { file: "error-node-syncing.answer.json", status: 503 }, { file: "error-not-supported.answer.json", status: 501 }] });
  const { asked, sleep } = sleeps();
  await assert.rejects(relay.waitFinal(TX, { sleep }), (error) => error.code === "Node" && error.details.status === 501);
  assert.deepEqual(asked, [2000, 2000]);
});

test("a web server page with 502, 503 or 504 keeps waitFinal asking, and a contradictory node error stops it", async () => {
  const { relay, sent } = await connect({
    "/mempool/transaction": [
      { status: 502, text: "<html><body>502 Bad Gateway</body></html>", headers: { "content-type": "text/html" } },
      { status: 503, text: "<html><body>503 Service Unavailable</body></html>", headers: { "content-type": "text/html" } },
      { status: 504, text: "<html><body>504 Gateway Time-out</body></html>", headers: { "content-type": "text/html" } },
      { file: "error-transaction-not-found.answer.json", status: 404 },
    ],
    "/block/transaction": [
      { status: 502, text: "" },
      { file: "block-transaction.pending.answer.json" },
      { file: "block-transaction.pending-final.answer.json" },
    ],
    "/network/status": [
      { status: 504, text: JSON.stringify({ error: "gateway timeout" }), headers: { "content-type": "application/json" } },
      { file: "network-status.enforced-two.answer.json" },
    ],
  });
  const viewed = json("block-transaction.pending.answer.json");
  const found = { block_identifier: tip, timestamp: 1767225608000, transactions: [{ block_identifier: tip, transaction: viewed.transaction }], total_count: 1 };
  const { indexer, sent: indexerSent } = await connectIndexer({
    "/search/transactions": [
      { status: 503, text: "<html><body>503 Service Unavailable</body></html>", headers: { "content-type": "text/html" } },
      { text: JSON.stringify(found) },
    ],
  });
  const { asked, sleep } = sleeps();
  const result = await relay.waitFinal(TX, { indexer, sleep, intervalMs: 500 });
  assert.equal(result.final, true);
  assert.deepEqual(result.block, tip);
  assert.equal(requested(sent, "/mempool/transaction"), 4);
  assert.equal(requested(indexerSent, "/search/transactions"), 2);
  assert.equal(requested(sent, "/block/transaction"), 3);
  assert.equal(requested(sent, "/network/status"), 2);
  assert.equal(asked.length, 10);

  // A node error whose code contradicts its HTTP status stops the wait immediately with BadResponse,
  // even on HTTP 502, 503 or 504; a web server error page on another status (such as 500) stops it too.
  for (const [status, route, expectedDetail] of [
    [502, { status: 502, file: "error-unavailable.answer.json" }, "the error code does not belong to the HTTP status"],
    [503, { status: 503, file: "error-invalid-request.answer.json" }, "the error code does not belong to the HTTP status"],
    [504, { status: 504, file: "error-node-syncing.answer.json" }, "the error code does not belong to the HTTP status"],
    [500, { status: 500, text: "<html><body>500 Internal Server Error</body></html>", headers: { "content-type": "text/html" } }, "the answer is not a node error"],
  ]) {
    const contradictory = await connect({ "/block/transaction": route });
    const waitSleeps = sleeps();
    await assert.rejects(
      contradictory.relay.waitFinal(TX, { block: tip, sleep: waitSleeps.sleep, intervalMs: 500 }),
      (error) => error.code === "BadResponse" && error.details.status === status && error.details.detail === expectedDetail,
      `HTTP ${status}`,
    );
    assert.deepEqual(waitSleeps.asked, [], `HTTP ${status} stops without retrying`);
    assert.equal(requested(contradictory.sent, "/block/transaction"), 1, `HTTP ${status} asks once`);
  }
});

test("the events of the indexer's stream wake the sleep and make the wait read again", async () => {
  const { relay, sent } = await connect({
    "/block/transaction": [{ file: "block-transaction.pending.answer.json" }, { file: "block-transaction.pending-final.answer.json" }],
    "/network/status": { file: "network-status.enforced.answer.json" },
  });
  // The stream tells, at the first sleep, that block 2 is final. The sleep itself never ends: only the
  // event can wake the wait.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  async function* events() {
    await gate;
    yield { kind: "event", id: "1", name: "block.applied", data: {}, cursor: { lastId: "1", epoch: null } };
    yield { kind: "event", id: "2", name: "block.finalized", data: { network_identifier: { blockchain: "iceroot", network: "iceroot-devnet" }, block_identifier: tip }, cursor: { lastId: "2", epoch: null } };
  }
  let sleepsAsked = 0;
  const sleep = () => {
    sleepsAsked += 1;
    release();
    return new Promise(() => {});
  };
  const result = await relay.waitFinal(TX, { block: tip, sleep, events: events() });
  assert.equal(result.final, true);
  assert.ok(sleepsAsked >= 1);
  assert.equal(requested(sent, "/block/transaction"), 2);
});

test("a stream that fails costs only the early wake-up: the wait polls and goes on", async () => {
  const { relay } = await connect({ "/block/transaction": { file: "block-transaction.enforced.answer.json" } });
  async function* failing() {
    throw new Error("the stream broke");
    yield undefined;
  }
  const result = await relay.waitFinal(GENESIS_TX, { block: genesis, events: failing() });
  assert.equal(result.final, true);
});

test("waitFinal takes a dedicated IdEventStream, closes it when done, and refuses one already read before any request", async () => {
  const EPOCH = "0123456789abcdef";
  const encode = (text) => new TextEncoder().encode(text);
  const hello = `event: hello\ndata: ${JSON.stringify({ epoch: EPOCH, oldest_id: 0, newest_id: 0 })}\n\n`;
  const finalized =
    `id: 1\nevent: block.finalized\ndata: ${JSON.stringify({
      network_identifier: { blockchain: "iceroot", network: "iceroot-devnet" },
      block_identifier: tip,
    })}\n\n`;
  let cancelled = false;
  let pushEvent;
  const openStream = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encode(hello));
          pushEvent = () => controller.enqueue(encode(finalized));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );

  // A dedicated IdEventStream wakes the wait, is closed when the wait ends (even while still open),
  // and cannot be read again afterwards.
  const sentIndexer = [];
  const baseIndexer = transportOf(INDEXER, {
    "/network/list": { file: "network-list.answer.json" },
    "/network/configuration": { file: "network-configuration.answer.json" },
    "/indexer/status": { file: "indexer-status.answer.json" },
  });
  const indexer = await id.IdIndexer.connect(profile(), INDEXER, {
    rateLimit: false,
    transport: async (url, init) => {
      const path = new URL(url).pathname.slice(new URL(INDEXER).pathname.length);
      sentIndexer.push(path);
      if (path === "/events") return openStream();
      return baseIndexer.transport(url, init);
    },
  });
  const { relay, sent } = await connect({
    "/block/transaction": [{ file: "block-transaction.pending.answer.json" }, { file: "block-transaction.pending-final.answer.json" }],
    "/network/status": { file: "network-status.enforced.answer.json" },
  });
  const dedicated = indexer.events();
  let sleepsAsked = 0;
  const sleep = () => {
    sleepsAsked += 1;
    pushEvent();
    return new Promise(() => {});
  };
  const result = await relay.waitFinal(TX, { block: tip, sleep, events: dedicated });
  assert.equal(result.final, true);
  assert.ok(sleepsAsked >= 1);
  assert.equal(requested(sent, "/block/transaction"), 2);
  assert.equal(cancelled, true);
  assert.throws(() => dedicated[Symbol.asyncIterator](), (error) => error.code === "InvalidArgument");

  // Passing an already-read IdEventStream is refused immediately with InvalidArgument, before any request.
  const beforeRelay = sent.length;
  const beforeIndexer = sentIndexer.length;
  await assert.rejects(
    relay.waitFinal(TX, { block: tip, events: dedicated }),
    (error) => error.code === "InvalidArgument",
  );
  assert.equal(sent.length, beforeRelay);
  assert.equal(sentIndexer.length, beforeIndexer);

  // Passing a stream the caller is already reading is refused without closing or disturbing it.
  cancelled = false;
  const shared = indexer.events();
  const caller = shared[Symbol.asyncIterator]();
  const first = await caller.next();
  assert.equal(first.done, false);
  assert.equal(first.value.name, "hello");
  await assert.rejects(
    relay.waitFinal(TX, { block: tip, events: shared }),
    (error) => error.code === "InvalidArgument",
  );
  assert.equal(sent.length, beforeRelay);
  assert.equal(cancelled, false);
  pushEvent();
  const second = await caller.next();
  assert.equal(second.done, false);
  assert.equal(second.value.name, "block.finalized");
  shared.close();
  await caller.return();

  // An already-aborted signal opens no /events request, and an invalid transaction leaves a fresh stream unread.
  const aborted = new AbortController();
  aborted.abort();
  const unread = indexer.events();
  const beforeAbortIndexer = sentIndexer.length;
  await assert.rejects(
    relay.waitFinal(TX, { block: tip, signal: aborted.signal, events: unread }),
    (error) => error.name === "AbortError",
  );
  assert.equal(sent.length, beforeRelay);
  assert.equal(sentIndexer.length, beforeAbortIndexer);

  const untouched = indexer.events();
  await assert.rejects(
    relay.waitFinal("abc", { events: untouched }),
    (error) => error.code === "InvalidArgument",
  );
  const untouchedIterator = untouched[Symbol.asyncIterator]();
  untouched.close();
  await untouchedIterator.return();
});

test("the wait ends on a timeout and on an abort, and refuses bad options", async (t) => {
  const { relay } = await connect({
    "/block/transaction": { file: "block-transaction.pending.answer.json" },
    "/network/status": { file: "network-status.enforced.answer.json" },
  });
  // Advance the deadline only between polls so both replies reach the progress tracker
  // even on a busy host. The next test exercises real deadlines during an outstanding call.
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const result = await relay.waitFinal(TX, {
    block: tip, intervalMs: 5, timeoutMs: 40,
    sleep: async (ms) => t.mock.timers.tick(ms),
  });
  t.mock.timers.reset();
  assert.deepEqual([result.final, result.reason], [false, "timeout"]);
  assert.equal(result.progress.finalizedHeight, 1);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(relay.waitFinal(TX, { block: tip, signal: controller.signal }), (error) => error.name === "AbortError");
  const later = new AbortController();
  const { asked } = sleeps();
  await assert.rejects(
    relay.waitFinal(TX, { block: tip, signal: later.signal, intervalMs: 60_000, sleep: (_ms, signal) => new Promise((_resolve, reject) => { asked.push(1); signal.addEventListener("abort", () => reject(signal.reason)); setTimeout(() => later.abort(new Error("stop")), 5); }) }),
    (error) => error.message === "stop",
  );

  for (const options of [{ intervalMs: -1 }, { intervalMs: 1.5 }, { intervalMs: 2 ** 31 }, { timeoutMs: -5 }, { timeoutMs: "soon" }]) {
    await assert.rejects(relay.waitFinal(TX, options), (error) => error.code === "InvalidArgument", JSON.stringify(options));
  }
  await assert.rejects(relay.waitFinal("abc"), (error) => error.code === "InvalidArgument");
  await assert.rejects(relay.waitFinal(TX, { block: { index: 2 } }), (error) => error.code === "InvalidArgument");
});

test("the overall deadline and an abort bind a request in flight, and a late answer is not the result", async () => {
  const slow = (delayMs) => ({ "/block/transaction": { file: "block-transaction.enforced.answer.json", delayMs } });
  const elapsedOf = async (promise) => {
    const started = Date.now();
    const outcome = await promise.then((value) => ({ value }), (error) => ({ error }));
    return { ...outcome, elapsed: Date.now() - started };
  };

  // A relay that answers after 400 ms: the wait with a 30 ms deadline ends at the deadline, not at the answer.
  const late = await connect(slow(400));
  const timedOut = await elapsedOf(late.relay.waitFinal(GENESIS_TX, { block: genesis, timeoutMs: 30, intervalMs: 5 }));
  assert.deepEqual([timedOut.value?.final, timedOut.value?.reason], [false, "timeout"], JSON.stringify(timedOut));
  assert.ok(timedOut.elapsed < 250, `the wait took ${timedOut.elapsed} ms for a 30 ms deadline`);

  // An answer that is final but arrives just past the deadline is not taken as success.
  const justLate = await connect(slow(40));
  const beyond = await justLate.relay.waitFinal(GENESIS_TX, { block: genesis, timeoutMs: 35, intervalMs: 5 });
  assert.deepEqual([beyond.final, beyond.reason], [false, "timeout"]);

  // The same answer within the deadline is the result.
  const inTime = await connect(slow(10));
  const done = await inTime.relay.waitFinal(GENESIS_TX, { block: genesis, timeoutMs: 2_000, intervalMs: 5 });
  assert.equal(done.final, true);

  // An abort reaches the caller while the request is in flight.
  const aborting = await connect(slow(400));
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("stop now")), 30);
  const aborted = await elapsedOf(aborting.relay.waitFinal(GENESIS_TX, { block: genesis, signal: controller.signal }));
  assert.equal(aborted.error?.message, "stop now", JSON.stringify(aborted));
  assert.ok(aborted.elapsed < 250, `the abort took ${aborted.elapsed} ms`);

  // An abort that was already made leaves the request unsent and unreported.
  const before = new AbortController();
  before.abort();
  await assert.rejects(aborting.relay.waitFinal(GENESIS_TX, { block: genesis, signal: before.signal }), (error) => error.name === "AbortError");
});

test("the progress of a wait says that the network has stalled, asked for at most once a minute", async (t) => {
  const { relay, sent } = await connect({
    "/block/transaction": [{ file: "block-transaction.pending.answer.json" }, { file: "block-transaction.pending-final.answer.json" }],
    "/network/status": [...Array(8).fill({ file: "network-status.enforced.answer.json" }), { file: "network-status.enforced-two.answer.json" }],
    "/finality/stall": [{ file: "finality-stall.stalled.answer.json" }, { status: 503, file: "error-unavailable.answer.json" }, { file: "finality-stall.paused.answer.json" }, { file: "finality-stall.ok.answer.json" }],
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const levels = [];
  const result = await relay.waitFinal(TX, {
    block: tip,
    intervalMs: 25_000,
    sleep: async (ms) => {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(ms);
    },
    onProgress: (known) => levels.push(known.stall?.level ?? null),
  });
  assert.equal(result.final, true);
  // The level of an answer is seen from the next step on. The second question fails and leaves the last level.
  assert.deepEqual([...new Set(levels)], [null, "stalled", "paused"]);
  assert.deepEqual(result.progress.stall, { enforced: true, level: "paused", roundsSinceProgress: 40, lastFinalizedAt: 1 });
  // Nine questions for the finalized height, 25 seconds apart, and three for the stall state, 75 seconds apart.
  assert.equal(requested(sent, "/network/status"), 9);
  assert.equal(requested(sent, "/finality/stall"), 3);
});

test("a stall state that is refused, unreadable or of another chain ends no wait, and the state is not known then", async () => {
  for (const route of [
    { status: 501, file: "error-not-supported.answer.json" },
    { status: 404, text: "<html><body>404 Not Found</body></html>", headers: { "content-type": "text/html" } },
    { status: 429, file: "rate-limited.answer.json" },
    { text: "{" },
    { file: "finality-stall.other-genesis.answer.json" },
  ]) {
    const { relay, sent } = await connect({
      "/block/transaction": [{ file: "block-transaction.pending.answer.json" }, { file: "block-transaction.pending-final.answer.json" }],
      "/network/status": [{ file: "network-status.enforced.answer.json" }, { file: "network-status.enforced.answer.json" }, { file: "network-status.enforced-two.answer.json" }],
      "/finality/stall": route,
    });
    const { asked, sleep } = sleeps();
    const result = await relay.waitFinal(TX, { block: tip, sleep });
    assert.equal(result.final, true, JSON.stringify(route));
    assert.equal(result.progress.stall, null, JSON.stringify(route));
    assert.deepEqual(asked, [2000, 2000, 2000, 2000], JSON.stringify(route));
    assert.equal(requested(sent, "/finality/stall"), 1);
  }
});

test("a stall state that is slow to come delays neither the steps, the deadline nor an abort of a wait", async () => {
  let release;
  const until = new Promise((resolve) => {
    release = resolve;
  });
  const slow = (last) => ({
    "/block/transaction": [{ file: "block-transaction.pending.answer.json" }, { file: "block-transaction.pending-final.answer.json" }],
    "/network/status": [{ file: "network-status.enforced.answer.json" }, { file: last }],
    "/finality/stall": { file: "finality-stall.stalled.answer.json", until },
  });
  const passing = await connect(slow("network-status.enforced-two.answer.json"));
  const done = await passing.relay.waitFinal(TX, { block: tip, intervalMs: 0 });
  assert.deepEqual([done.final, done.progress.stall], [true, null]);

  const late = await connect(slow("network-status.enforced.answer.json"));
  const timedOut = await late.relay.waitFinal(TX, { block: tip, intervalMs: 5, timeoutMs: 60 });
  assert.deepEqual([timedOut.final, timedOut.reason, timedOut.progress.stall], [false, "timeout", null]);
  // One question stays open however long the wait goes on.
  assert.equal(requested(late.sent, "/finality/stall"), 1);

  const aborting = await connect(slow("network-status.enforced.answer.json"));
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("stop now")), 30);
  await assert.rejects(aborting.relay.waitFinal(TX, { block: tip, intervalMs: 5, signal: controller.signal }), (error) => error.message === "stop now");

  // The answer that comes after the end changes no result.
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([done.progress.stall, timedOut.progress.stall], [null, null]);
});

test("the wait's state machine is exported for hosts with a transport of their own", async () => {
  const wait = id.IdFinalityWait.inBlock(GENESIS_TX, genesis);
  const session = new id.IdSession(profile(), "iceroot-devnet");
  assert.throws(() => wait.request(session), (error) => error.code === "RelayNotChecked");
  session.acceptConfiguration({ status: 200, headers: [], body: fixture("network-configuration.answer.json") });
  const request = wait.request(session);
  assert.equal(request.target, "/block/transaction");
  assert.deepEqual(wait.feed({ status: 200, headers: [], body: fixture("block-transaction.enforced.answer.json") }), { next: "final", block: genesis });
  assert.deepEqual(wait.next(), { next: "final", block: genesis });
  assert.throws(() => wait.request({}), (error) => error.code === "InvalidArgument");
});

const sealed = (name) => ({ file: "sealed-v1/" + name + ".json" });
const required = { ...sealed("error-history-version-required"), status: 400 };
const finalView = json(sealed("block-transaction.sealed-unknown-size").file);
const finalHash = finalView.transaction.transaction_identifier.hash;
const finalBlock = json(sealed("block.mixed").file).block.block_identifier;

test("a wait negotiates on the same step and checks the sealed row's own finality", async () => {
  const pending = structuredClone(finalView);
  pending.transaction.metadata.finalized = false;
  const { relay, sent } = await connect({
    "/network/options": sealed("options.history.relay"),
    "/block/transaction": [required, { text: JSON.stringify(pending) }, sealed("block-transaction.sealed-unknown-size")],
    "/network/status": { file: "network-status.enforced-two.answer.json" },
  });
  const result = await relay.waitFinal(finalHash, { block: finalBlock, intervalMs: 0, timeoutMs: 2000 });
  assert.equal(result.final, true);
  assert.deepEqual(result.block, finalBlock);
  assert.deepEqual(sent.slice(2).map(({ path, body }) => [path, JSON.parse(body).history_version]), [
    ["/block/transaction", undefined], ["/network/options", undefined], ["/block/transaction", 1],
    ["/network/status", undefined], ["/finality/stall", undefined], ["/block/transaction", 1],
  ]);
});

test("a sealed row without finality cannot complete a wait as final", async () => {
  const { relay } = await connect({
    "/network/options": sealed("options.history.relay"),
    "/block/transaction": sealed("block-transaction.sealed"),
  });
  await relay.request("networkOptions");
  const block = json(sealed("block.sealed").file).block;
  const result = await relay.waitFinal(block.transactions[0].transaction_identifier.hash, { block: block.block_identifier });
  assert.deepEqual([result.final, result.reason], [false, "notEnforced"]);
});

test("history lookup negotiates independently and even a finalized search hit needs a valid block read", async () => {
  const { indexer, sent } = await connectIndexer({
    "/network/options": sealed("options.history.indexer"),
    "/search/transactions": [{ ...sealed("error-search-history-version-required"), status: 400 }, sealed("search.sealed")],
  });
  const { relay, sent: relaySent } = await connect({
    "/mempool/transaction": { file: "error-transaction-not-found.answer.json", status: 404 },
    "/block/transaction": { ...sealed("error-unknown-field"), status: 400 },
  });
  const hash = json(sealed("search.sealed").file).transactions[0].transaction.transaction_identifier.hash;
  await assert.rejects(relay.waitFinal(hash, { indexer, intervalMs: 0, timeoutMs: 2000 }),
    (e) => e instanceof id.NodeError && e.historyRefusal === "unknown_field");
  assert.deepEqual(sent.slice(3).map(({ path, body }) => [path, JSON.parse(body).history_version]), [
    ["/search/transactions", undefined], ["/network/options", undefined], ["/search/transactions", 1],
  ]);
  assert.deepEqual(relaySent.slice(2).map(({ path, body }) => [path, JSON.parse(body).history_version]), [
    ["/mempool/transaction", undefined], ["/block/transaction", undefined],
  ]);
});

test("a malformed sealed row and terminal history refusals fail the wait", async () => {
  const malformed = structuredClone(finalView);
  delete malformed.transaction.metadata.witness_digest;
  for (const [last, options, code, reads] of [
    [{ text: JSON.stringify(malformed) }, "options.history.relay", "BadResponse", 2],
    [required, "options.history.relay", "Node", 2],
    [required, "options.unconfigured.relay", "Node", 1],
  ]) {
    const { relay, sent } = await connect({
      "/network/options": sealed(options),
      "/block/transaction": [required, last],
    });
    await assert.rejects(relay.waitFinal(finalHash, { block: finalBlock, intervalMs: 0, timeoutMs: 2000 }), { code });
    assert.equal(requested(sent, "/network/options"), 1);
    assert.equal(requested(sent, "/block/transaction"), reads);
  }
});
