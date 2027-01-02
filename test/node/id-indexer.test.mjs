// The client of the IceRoot indexer (`@iceroot-network/sdk/id`) in the Node and browser builds:
// the pure checks of test/shared/indexer-checks.js (pinning, every route, the stream in every
// cutting, the declaration memo, the vote snapshot) run in both builds, then the transport against
// a fake `fetch` that answers with the recorded answers: every route sent as a POST, the pinning at
// connection, a rate limit waited out once, and the event stream read as it arrives, resumed after a
// drop with no gap and no duplicate.
//
// Recorded answers and frames supply the fixtures. The roster tests edit copies in memory to
// separate vote rank from membership and to exercise incomplete and inconsistent replies.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import "../shared/indexer-checks.js";
import { historyServer } from "../e2e/history.mjs";
import * as sdk from "../../dist/node/index.js";
import * as id from "../../dist/node/id.js";
import * as vote from "../../dist/node/vote.js";
import * as webSdk from "../../dist/web/index.js";
import * as webVote from "../../dist/web/vote.js";
import * as webId from "../../dist/web/id.js";
import { dist, root } from "./helpers.mjs";

const FIXTURES = join(root, "test", "fixtures", "v2");
const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const EPOCH = "0123456789abcdef";
const BASE = "http://127.0.0.1:4003/api";

const fixture = (name) => readFileSync(join(FIXTURES, name));
const fixtureText = (name) => fixture(name).toString("utf8");
const json = (name) => JSON.parse(fixtureText(name));
const files = () => Object.fromEntries(readdirSync(FIXTURES).filter((name) => name.endsWith(".json") || name.endsWith(".txt")).map((name) => [name, fixtureText(name)]));
const pinned = () => sdk.profiles.idDevnet({ relays: [BASE], chainId: "27668", genesisHash: GENESIS });

// ---- the pure checks, in both builds -----------------------------------------------------------

const EXPECTED_TALLY = {
  pinning: 15,
  "reaches": 6,
  routes: 14,
  "corrected examples": 2,
  "relay-only operations refused": 8,
  "route errors": 3,
  paging: 3,
  "stream requests": 4,
  "stream heads": 4,
  "stream events": 11,
  cuttings: 7,
  resumptions: 4,
  resets: 1,
  "stream errors as values": 4,
  "declaration round trips": 5,
  declarations: 7,
  "name facts": 6,
  "vote snapshot": 12,
  "error classes": 7,
};

test("the indexer checks pass in the Node build", async () => {
  const report = await globalThis.IceRootIndexerChecks.run({ id, files: files() });
  assert.deepEqual(report.failures, []);
  assert.equal(report.ok, true);
  assert.deepEqual(report.tally["two-chunk splits"] > 1000, true);
  const { ["two-chunk splits"]: _splits, ...rest } = report.tally;
  assert.deepEqual(rest, EXPECTED_TALLY);
});

test("a height or a page that is not a finite number is refused, not left out", () => {
  const address = JSON.parse(fixtureText("account-details.request.json")).account_identifier.address;
  const configuration = { status: 200, headers: [], body: fixtureText("network-configuration.answer.json") };
  const relay = new id.IdSession(pinned(), "iceroot-devnet");
  relay.acceptConfiguration(configuration);
  const indexer = new id.IdIndexerSession(pinned(), "iceroot-devnet");
  indexer.acceptConfiguration(configuration);
  indexer.acceptStatus({ status: 200, headers: [], body: fixtureText("indexer-status.answer.json") });
  indexer.accept();
  const calls = {
    "a balance at a height": (n) => relay.prepare("accountBalance", { address, block: { index: n } }),
    "a block": (n) => relay.prepare("block", { block: { index: n } }),
    "the offset of a page": (n) => relay.prepare("mempool", { page: { offset: n, limit: 50 } }),
    "the limit of a page": (n) => relay.prepare("mempool", { page: { offset: 0, limit: n } }),
    "a balance of the indexer": (n) => indexer.prepare("accountBalance", { address, block: { index: n } }),
    "the first block of a search": (n) => indexer.prepare("searchBlocks", { minBlock: n }),
    "the last block of a search": (n) => indexer.prepare("searchTransactions", { address, maxBlock: n }),
  };
  for (const [what, call] of Object.entries(calls)) {
    for (const value of [Number("1,000"), Infinity, -Infinity]) {
      assert.throws(() => call(value), (error) => error instanceof sdk.InvalidArgument, `${what}: ${value}`);
    }
    assert.match(String(call(5).request.body), /:5\b/, what);
  }
});

test("a number in a list that is not finite is named by its place", () => {
  const { network } = JSON.parse(readFileSync(join(root, "test", "vectors", "wasm-native-id.json"), "utf8"));
  const chain = id.IdChain.load(sdk.profiles.idDevnet(), network);
  const sender = JSON.parse(fixtureText("account-details.request.json")).account_identifier.address;
  const create = (signers) => id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), sender, 2n, { signers });
  assert.throws(() => create([0, NaN]), (error) => error instanceof sdk.InvalidArgument && /item 2 of a list is not a finite number/.test(error.message));
  create([0, 1]);
});

test("a number of a vote snapshot that is not finite is refused, not read as not known", () => {
  const letters = (i) => `v${[...String(i).padStart(3, "0")].map((digit) => "abcdefghij"[digit]).join("")}`;
  const record = (i) => ({ name: letters(i), address: `account${i}`, rank: i + 1, seated: true, status: "active", registeredHeight: 5n, seatedDaysInWindow: 30, voteWeight: 10n ** 20n, voters: 5, production: { forged: 100, assigned: 100 }, penalties: null, declarations: null, payouts: null, selfFundedWeightBp: 5 });
  const snapshot = (over) => ({ height: 100000n, windowDays: 30, seats: 53, blockTimeSeconds: 8, source: "indexer", records: Array.from({ length: 24 }, (_, i) => ({ ...record(i), ...(i === 0 ? over : {}) })) });
  assert.equal(vote.evaluate(snapshot({ rank: null }), "reliability").length, 24);
  for (const field of ["rank", "seatedDaysInWindow", "selfFundedWeightBp"]) {
    for (const value of [NaN, Infinity]) {
      assert.throws(() => vote.evaluate(snapshot({ [field]: value }), "reliability"), (error) => error instanceof sdk.InvalidArgument && error.message.includes(field), `${field}: ${value}`);
    }
  }
});

test("the same checks in the browser build run as a second module instance", async () => {
  await webId.initId(readFileSync(join(dist, "web", "iceroot_sdk_id_bg.wasm")));
  const report = await globalThis.IceRootIndexerChecks.run({ id: webId, files: files() });
  assert.deepEqual(report.failures, []);
  assert.equal(report.ok, true);
});

// ---- a fake relay ------------------------------------------------------------------------------

const bytes = (text) => new TextEncoder().encode(text);

/** A body that gives `chunks` one at a time, then ends (or fails with `failure`). */
function body(chunks, failure) {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at < chunks.length) {
        controller.enqueue(chunks[at++]);
      } else if (failure !== undefined) {
        controller.error(failure);
      } else {
        controller.close();
      }
    },
  });
}

/** The chunks of `text` of `size` bytes (one piece when 0). */
function cut(text, size) {
  const all = bytes(text);
  if (size === 0) return [all];
  const out = [];
  for (let at = 0; at < all.length; at += size) out.push(all.subarray(at, at + size));
  return out;
}

/**
 * A transport that answers by path. A route is an object, or an array of them taken in turn (the
 * last one stays). `file` is a fixture, `text` a body, `stream` the chunks of an event stream.
 */
function indexerTransport(routes) {
  const sent = [];
  const transport = async (url, init) => {
    const parsed = new URL(url);
    const path = parsed.pathname.slice("/api".length);
    sent.push({ path, search: parsed.search, method: init.method, headers: init.headers, redirect: init.redirect, body: init.body });
    const route = routes[path];
    assert.ok(route, `no route for ${path}`);
    const next = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    const headers = { ...(next.headers ?? {}) };
    if (next.stream !== undefined) {
      headers["content-type"] ??= "text/event-stream";
      return new Response(body(next.stream, next.failure), { status: next.status ?? 200, headers });
    }
    return new Response(next.text ?? fixture(next.file), { status: next.status ?? 200, headers });
  };
  return { transport, sent };
}

const BASIC = {
  "/network/list": { file: "network-list.answer.json" },
  "/network/configuration": { file: "network-configuration.answer.json" },
  "/indexer/status": { file: "indexer-status.answer.json" },
};

const hello = (epoch, oldest, newest) => `event: hello\ndata: ${JSON.stringify({ epoch, oldest_id: oldest, newest_id: newest })}\n\n`;
const recorded = () => fixtureText("indexer-events.stream.txt");
const frames = (text) => text.match(/[\s\S]*?\n\n/g);
const frameId = (frame) => Number(/^id: (\d+)$/m.exec(frame)?.[1] ?? NaN);
const fromEvent = (first) => {
  const all = frames(recorded());
  return all.slice(all.findIndex((frame) => frameId(frame) === first)).join("");
};
const throughEvent = (last) => {
  const all = frames(recorded());
  return all.slice(0, all.findIndex((frame) => frameId(frame) === last) + 1).join("");
};
const headerOf = (request, name) => {
  const found = Object.entries(request.headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return found?.[1];
};

async function collect(stream) {
  const outputs = [];
  for await (const output of stream) outputs.push(output);
  return outputs;
}
const eventIds = (outputs) => outputs.filter((output) => output.kind === "event" && output.id !== null).map((output) => output.id);
const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => String(from + index));

// ---- connecting: the indexer is held to the chain before any fact of it is used --------------

test("an indexer is asked its network, its configuration and its status, and is accepted", async () => {
  const { transport, sent } = indexerTransport(BASIC);
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  assert.equal(indexer.configuration.network, "iceroot-devnet");
  assert.deepEqual(indexer.status, json("indexer-status.answer.json"));
  assert.equal(indexer.session.checked, true);
  assert.deepEqual(indexer.session.pin, { chainId: "27668", genesisHash: GENESIS, network: "iceroot-devnet", hrp: "tice" });
  assert.deepEqual(sent.map((request) => request.path), ["/network/list", "/network/configuration", "/indexer/status"]);
  assert.ok(sent.every((request) => request.method === "POST" && request.redirect === "manual"));
  assert.ok(sent.every((request) => headerOf(request, "content-type") === "application/json"));
  assert.deepEqual(JSON.parse(sent[2].body).network_identifier, { blockchain: "iceroot", network: "iceroot-devnet" });
});

test("an indexer of another chain, ceremony or state is refused when it is connected, before any route is asked", async () => {
  for (const [route, file, check] of [
    ["/indexer/status", "indexer-status.other-genesis.answer.json", (error) => error instanceof id.WrongChain && error.details.problem === "genesis-hash"],
    ["/indexer/status", "indexer-status.other-chain-id.answer.json", (error) => error instanceof id.WrongChain && error.details.problem === "chain-id"],
    ["/indexer/status", "indexer-status.other-ceremony.answer.json", (error) => error instanceof id.WrongChain && error.details.problem === "ceremony-id"],
    ["/indexer/status", "indexer-status.chain-mismatch.answer.json", (error) => error instanceof id.IndexerUnusable && error.details.problem === "relay-of-other-chain"],
    ["/indexer/status", "indexer-status.halted.answer.json", (error) => error instanceof id.IndexerUnusable && error.details.problem === "halted"],
    ["/network/configuration", "network-configuration.other-genesis.answer.json", (error) => error instanceof id.WrongChain && error.details.problem === "genesis-hash"],
  ]) {
    const { transport, sent } = indexerTransport({ ...BASIC, [route]: { file } });
    await assert.rejects(id.IdIndexer.connect(pinned(), BASE, { transport }), check, file);
    assert.ok(sent.every((request) => ["/network/list", "/network/configuration", "/indexer/status"].includes(request.path)), file);
  }
});

// ---- the routes through the transport -------------------------------------------------------

test("every route is sent as a POST of its body and the recorded answer comes back unchanged", async () => {
  const ALICE = "tice1wehryftvx7hd6wgmx846x6u562f4gq6lzeupy0uxvnasz0rnkujqg27fry";
  const routes = [
    ["searchTransactions", { account: ALICE }, "/search/transactions", "indexer-search-transactions.answer.json"],
    ["eventsBlocks", {}, "/events/blocks", "indexer-events-blocks.answer.json"],
    ["searchBlocks", {}, "/search/blocks", "indexer-search-blocks.answer.json"],
    ["searchMissedSlots", {}, "/search/missed-slots", "indexer-search-missed-slots.answer.json"],
    ["searchVotes", {}, "/search/votes", "indexer-search-votes.answer.json"],
    ["accountReceived", { address: ALICE }, "/account/received", "indexer-account-received.answer.json"],
    ["accountKeys", { address: ALICE }, "/account/keys", "indexer-account-keys.answer.json"],
    ["validatorRounds", { validator: { name: "exampleval" } }, "/validator/rounds", "indexer-validator-rounds.answer.json"],
    ["validatorTerms", { validator: { name: "exampleval" } }, "/validator/terms", "indexer-validator-terms.answer.json"],
    ["validatorSharing", { validator: { name: "exampleval" }, windowDays: 30 }, "/validator/sharing", null],
    ["validatorDeclarations", { validator: { name: "exampleval" } }, "/validator/declarations", "indexer-validator-declarations.answer.json"],
    ["validatorFunding", { validator: { name: "exampleval" } }, "/validator/funding", "indexer-validator-funding.answer.json"],
    ["validatorReliability", { validator: { name: "exampleval" } }, "/validator/reliability", "indexer-validator-reliability.answer.json"],
    ["validatorSnapshot", {}, "/validator/snapshot", "indexer-validator-snapshot.answer.json"],
    ["networkStatus", {}, "/network/status", "indexer-network-status.answer.json"],
  ];
  const served = { ...BASIC };
  for (const [, , path, file] of routes) if (file !== null) served[path] = { file };
  // The sharing example carries the voter line: it answers the request that names the voter.
  served["/validator/sharing"] = { file: "indexer-validator-sharing.answer.json" };
  const { transport, sent } = indexerTransport(served);
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  sent.length = 0;
  for (const [operation, args, path, file] of routes) {
    const call = operation === "validatorSharing" ? { ...args, voter: "tice1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0sfws6vj" } : args;
    const answer = await indexer.request(operation, call);
    assert.deepEqual(answer, json(file ?? "indexer-validator-sharing.answer.json"), operation);
    const request = sent.at(-1);
    assert.equal(request.path, path, operation);
    assert.equal(request.method, "POST", operation);
    assert.equal(headerOf(request, "content-type"), "application/json", operation);
    assert.deepEqual(JSON.parse(request.body).network_identifier, { blockchain: "iceroot", network: "iceroot-devnet" }, operation);
  }
  assert.equal(sent.length, routes.length);
  // The pool and live-state operations are the relay's: refused at the call, nothing is sent.
  assert.throws(() => indexer.session.prepare("mempool"), (error) => error.code === "InvalidArgument");
  assert.equal(sent.length, routes.length);
});

test("a paged list is read page after page until it ends", async () => {
  // The second page is the recorded answer of two blocks with its first block taken out of the list
  // (a plain list edit: no block is altered).
  const two = json("indexer-search-blocks.two.answer.json");
  const last = { ...two, blocks: two.blocks.slice(1) };
  const { transport, sent } = indexerTransport({
    ...BASIC,
    "/search/blocks": [{ file: "indexer-search-blocks.page.answer.json" }, { text: JSON.stringify(last) }],
  });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  sent.length = 0;
  const pages = [];
  for await (const page of indexer.pages("searchBlocks", { page: { offset: 0, limit: 1 } })) pages.push(page);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].next_offset, 1);
  assert.deepEqual(sent.map((request) => [JSON.parse(request.body).offset, JSON.parse(request.body).limit]), [[0, 1], [1, 1]]);
  assert.deepEqual(sent.map((request) => JSON.parse(request.body).max_block), [undefined, pages[0].block_identifier.index]);
});

test("later pages keep the first block and any tighter bounds", async () => {
  const { transport } = indexerTransport(BASIC);
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  const block = { index: 12, hash: "12".repeat(32) };
  const validator = { name: "exampleval" };
  const address = json("indexer-account-received.answer.json").rows[0].address;
  for (const [operation, args, bound] of [
    ["accountReceived", { address }, { maxBlock: block.index }],
    ["searchTransactions", { account: address, minBlock: 2 }, { maxBlock: block.index }],
    ["searchMissedSlots", { validator, maxBlock: 20n }, { maxBlock: block.index }],
    ["searchVotes", { maxBlock: "9" }, { maxBlock: "9" }],
    ["validatorTerms", { validator }, { block }],
    ["validatorSharing", { validator, windowDays: 30 }, { block }],
    ["validatorDeclarations", { validator, block: {} }, { block }],
    ["validatorSnapshot", { block: { index: 12 } }, {}],
    ["validatorRounds", { validator, maxRound: 7 }, {}],
  ]) {
    const sent = [];
    indexer.request = async (name, query) => {
      assert.equal(name, operation);
      sent.push(query);
      const stamp = sent.length === 1 ? block : { index: 15, hash: "15".repeat(32) };
      return { block_identifier: stamp, total_count: 3, next_offset: sent.length < 3 ? sent.length : undefined };
    };
    const first = Object.freeze({ ...args, page: { limit: 1 } });
    await collect(indexer.pages(operation, first));
    assert.deepEqual(sent, [first, ...[1, 2].map((offset) => ({ ...args, ...bound, page: { offset, limit: 1 } }))], operation);
  }
});

test("an empty first page ends the read", async () => {
  const empty = { ...json("indexer-search-blocks.answer.json"), blocks: [], total_count: 0 };
  const { transport, sent } = indexerTransport({ ...BASIC, "/search/blocks": { text: JSON.stringify(empty) } });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  assert.deepEqual(await collect(indexer.pages("searchBlocks")), [empty]);
  assert.equal(sent.filter(({ path }) => path === "/search/blocks").length, 1);
});

test("the indexer's height is judged from its status, which is read again once when it is behind", async () => {
  const { transport, sent } = indexerTransport(BASIC);
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  sent.length = 0;
  await indexer.ensureIndexed(2);
  assert.equal(sent.length, 0, "a height already indexed asks nothing");
  await assert.rejects(
    indexer.ensureIndexed(3),
    (error) => error instanceof id.IndexerUnusable && error.details.problem === "behind" && error.details.needed === "3" && error.details.indexed === "2",
  );
  assert.deepEqual(sent.map((request) => request.path), ["/indexer/status"], "the status was read once more");
  assert.equal(indexer.session.lag(), 0n);
  // A status that shows the indexer halted is kept, and refused.
  const halting = indexerTransport({ ...BASIC, "/indexer/status": [{ file: "indexer-status.answer.json" }, { file: "indexer-status.halted.answer.json" }] });
  const other = await id.IdIndexer.connect(pinned(), BASE, { transport: halting.transport });
  await assert.rejects(other.refresh(), (error) => error instanceof id.IndexerUnusable && error.details.problem === "halted");
  assert.equal(other.status.state, "halted");
});

test("a rate limit is waited out once and then returned as the typed value, for a route and for the stream", async () => {
  const limited = { status: 429, file: "error-rate-limited-no-wait.answer.json", headers: { "retry-after": "1" } };
  const once = indexerTransport({ ...BASIC, "/search/blocks": [limited, { file: "indexer-search-blocks.answer.json" }] });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport: once.transport });
  const started = Date.now();
  assert.deepEqual(await indexer.request("searchBlocks"), json("indexer-search-blocks.answer.json"));
  assert.ok(Date.now() - started >= 900);
  assert.equal(once.sent.filter((request) => request.path === "/search/blocks").length, 2);

  const twice = indexerTransport({ ...BASIC, "/search/blocks": [limited, limited] });
  const stuck = await id.IdIndexer.connect(pinned(), BASE, { transport: twice.transport });
  await assert.rejects(stuck.request("searchBlocks"), (error) => error.code === "RateLimited");
  assert.equal(twice.sent.filter((request) => request.path === "/search/blocks").length, 2);

  // The stream: one 429 on opening is waited out and the stream then read; a second is the error.
  const open = indexerTransport({ ...BASIC, "/events": [limited, { stream: cut(hello(EPOCH, 0, 0) + recorded(), 0) }] });
  const streaming = await id.IdIndexer.connect(pinned(), BASE, { transport: open.transport });
  const begun = Date.now();
  const outputs = await collect(streaming.events());
  assert.ok(Date.now() - begun >= 900);
  assert.deepEqual(eventIds(outputs), numbers(1, 10));
  assert.equal(open.sent.filter((request) => request.path === "/events").length, 2);

  const refused = indexerTransport({ ...BASIC, "/events": [limited, limited] });
  const failing = await id.IdIndexer.connect(pinned(), BASE, { transport: refused.transport });
  await assert.rejects(collect(failing.events()), (error) => error.code === "RateLimited" && error.details.retryAfterSeconds === 1);
  assert.equal(refused.sent.filter((request) => request.path === "/events").length, 2);
});

// ---- the event stream through the transport ---------------------------------------------------

test("the stream is a GET with the headers of its state machine and the outputs come in order, in any cutting", async () => {
  const all = hello(EPOCH, 0, 0) + recorded();
  let reference;
  for (const size of [0, 1, 7, 64, 1000]) {
    const { transport, sent } = indexerTransport({ ...BASIC, "/events": { stream: cut(all, size) } });
    const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
    sent.length = 0;
    const stream = indexer.events();
    assert.equal(stream.request.method, "GET");
    const outputs = await collect(stream);
    assert.deepEqual(eventIds(outputs), numbers(1, 10), `${size}`);
    reference ??= outputs;
    assert.deepEqual(outputs, reference, `${size}`);
    assert.equal(sent.length, 1);
    const request = sent[0];
    assert.equal(request.path, "/events");
    assert.equal(request.search, "?epoch=");
    assert.equal(request.method, "GET");
    assert.equal(request.redirect, "manual");
    assert.equal(request.body, undefined);
    assert.equal(headerOf(request, "accept"), "text/event-stream");
    assert.equal(headerOf(request, "last-event-id"), undefined);
    assert.deepEqual(stream.cursor, { lastId: "10", epoch: EPOCH });
    assert.equal(stream.reconnect().delayMs, 5000);
    assert.equal(stream.partialDropped, false);
    assert.equal(stream.error, null);
  }
  assert.deepEqual(reference.filter((output) => output.kind === "event").map((event) => event.name).slice(0, 3), ["hello", "block.applied", "transaction.applied"]);
});

test("a dropped connection resumes with Last-Event-ID, with no gap and no duplicate", async () => {
  for (const size of [0, 1, 5, 17]) {
    // The first connection ends in the middle of the frame of event 6.
    const next = fromEvent(6);
    const sentFirst = hello(EPOCH, 0, 0) + throughEvent(5) + next.slice(0, next.indexOf("data: ") + 10);
    const { transport, sent } = indexerTransport({
      ...BASIC,
      "/events": [{ stream: cut(sentFirst, size) }, { stream: cut(hello(EPOCH, 1, 10) + next, size) }],
    });
    const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
    sent.length = 0;
    const one = indexer.events();
    const first = await collect(one);
    assert.deepEqual(eventIds(first), numbers(1, 5), `${size}`);
    assert.equal(one.partialDropped, true);
    const advice = one.reconnect();
    assert.equal(advice.delayMs, 3000);
    assert.deepEqual(advice.cursor, { lastId: "5", epoch: EPOCH });
    // The delay is a value: nothing waited, and nothing reconnected by itself.
    assert.equal(sent.length, 1);
    const two = indexer.events(advice.cursor);
    assert.deepEqual(two.request, advice.request);
    const second = await collect(two);
    assert.deepEqual(eventIds([...first, ...second]), numbers(1, 10), `${size}`);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].search, `?after=5&epoch=${EPOCH}`);
    assert.equal(headerOf(sent[1], "last-event-id"), "5");
    assert.deepEqual(two.cursor, { lastId: "10", epoch: EPOCH });
  }
});

test("the stream's own error is thrown after the events before it, and the position is kept", async () => {
  // A client that saw only event 1 is sent the recording from event 3: event 2 is missing.
  const stream = (cursor, data) => {
    const { transport } = indexerTransport({ ...BASIC, "/events": { stream: cut(data, 9) } });
    return id.IdIndexer.connect(pinned(), BASE, { transport }).then((indexer) => indexer.events(cursor));
  };
  const gap = await stream({ lastId: "1", epoch: EPOCH }, hello(EPOCH, 1, 10) + fromEvent(3));
  const outputs = [];
  await assert.rejects(
    (async () => {
      for await (const output of gap) outputs.push(output);
    })(),
    (error) => error instanceof id.EventStreamError && error.code === "EventStream" && error.details.problem === "gap" && error.details.expected === "2" && error.details.got === "3",
  );
  assert.deepEqual(eventIds(outputs), []);
  assert.deepEqual(gap.cursor, { lastId: "1", epoch: EPOCH });
  assert.equal(gap.error.details.problem, "gap");
  assert.ok(gap.reconnect().delayMs >= 3000);
  assert.equal(gap.reconnect().request.target, `/events?after=1&epoch=${EPOCH}`);
  // A client that saw event 3 is sent event 3 again: the events before the repeat arrive first.
  const repeated = await stream({ lastId: "3", epoch: EPOCH }, hello(EPOCH, 1, 10) + fromEvent(3));
  await assert.rejects(collect(repeated), (error) => error.details.problem === "duplicate");
  // A stream that does not begin with hello is not used.
  const unsaid = await stream(undefined, recorded());
  await assert.rejects(collect(unsaid), (error) => error.details.problem === "hello-missing");
});

test("a refusal on opening is the node's typed error, a wait is advice, and a redirect is not followed", async () => {
  const refused = indexerTransport({ ...BASIC, "/events": { status: 400, file: "indexer-events.invalid-epoch.answer.json" } });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport: refused.transport });
  await assert.rejects(collect(indexer.events()), (error) => error instanceof id.NodeError && error.details.field === "epoch");

  const unavailable = indexerTransport({
    ...BASIC,
    "/events": { status: 503, file: "indexer-events.unavailable.answer.json", headers: { "retry-after": "12" } },
  });
  const waiting = await id.IdIndexer.connect(pinned(), BASE, { transport: unavailable.transport });
  const stream = waiting.events();
  const started = Date.now();
  await assert.rejects(collect(stream), (error) => error instanceof id.NodeError && error.details.retriable === true);
  assert.ok(Date.now() - started < 1000, "the advised wait of 12 seconds was not waited");
  assert.equal(stream.reconnect().delayMs, 12000);
  assert.equal(unavailable.sent.filter((request) => request.path === "/events").length, 1);

  const elsewhere = indexerTransport({ ...BASIC, "/events": { status: 302, text: "", headers: { location: "http://example.invalid/events" } } });
  const redirected = await id.IdIndexer.connect(pinned(), BASE, { transport: elsewhere.transport });
  await assert.rejects(collect(redirected.events()), (error) => error.code === "NodeUnavailable");

  const html = indexerTransport({ ...BASIC, "/events": { text: "<html></html>", headers: { "content-type": "text/html" } } });
  const notStream = await id.IdIndexer.connect(pinned(), BASE, { transport: html.transport });
  await assert.rejects(collect(notStream.events()), (error) => error.code === "BadResponse");
});

test("a connection that breaks is NodeUnavailable with the advice to resume, and a stream can be closed or aborted", async () => {
  const sentFirst = hello(EPOCH, 0, 0) + throughEvent(3);
  const broken = indexerTransport({ ...BASIC, "/events": { stream: cut(sentFirst, 0), failure: new TypeError("terminated") } });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport: broken.transport });
  const stream = indexer.events();
  const outputs = [];
  await assert.rejects(
    (async () => {
      for await (const output of stream) outputs.push(output);
    })(),
    (error) => error.code === "NodeUnavailable",
  );
  assert.deepEqual(eventIds(outputs), numbers(1, 3));
  assert.deepEqual(stream.reconnect().cursor, { lastId: "3", epoch: EPOCH });
  assert.ok(stream.reconnect().delayMs >= 3000);

  // The host closes the stream while reading: the iteration ends without an error.
  const open = indexerTransport({ ...BASIC, "/events": { stream: cut(hello(EPOCH, 0, 0) + recorded(), 1) } });
  const closing = await id.IdIndexer.connect(pinned(), BASE, { transport: open.transport });
  const closed = closing.events();
  const seen = [];
  for await (const output of closed) {
    seen.push(output);
    if (eventIds(seen).length === 2) closed.close();
  }
  assert.ok(eventIds(seen).length >= 2 && eventIds(seen).length < 10);
  // A signal that aborts ends it the same way, and an iteration already used is not run twice.
  const controller = new AbortController();
  const aborting = await id.IdIndexer.connect(pinned(), BASE, { transport: open.transport });
  const aborted = aborting.events(undefined, { signal: controller.signal });
  const got = [];
  for await (const output of aborted) {
    got.push(output);
    if (eventIds(got).length === 3) controller.abort();
  }
  assert.ok(eventIds(got).length >= 3 && eventIds(got).length < 10);
  await assert.rejects(collect(aborted), (error) => error.code === "InvalidArgument");

  // Taking a second iterator throws synchronously, even before the first has read anything.
  const fresh = indexerTransport({ ...BASIC, "/events": { stream: cut(hello(EPOCH, 0, 0) + recorded(), 0) } });
  const freshIndexer = await id.IdIndexer.connect(pinned(), BASE, { transport: fresh.transport });
  fresh.sent.length = 0;
  const once = freshIndexer.events();
  const iterator = once[Symbol.asyncIterator]();
  assert.throws(() => once[Symbol.asyncIterator](), (error) => error.code === "InvalidArgument");
  assert.equal(fresh.sent.length, 0);
  await iterator.return();
});

/** A transport that serves the connection routes and gives `/events` to `events(init)`. */
function withEvents(events) {
  const basic = indexerTransport(BASIC).transport;
  const sent = [];
  const transport = async (url, init) => {
    const path = new URL(url).pathname.slice("/api".length);
    if (path !== "/events") return basic(url, init);
    sent.push({ path, headers: init.headers, signal: init.signal });
    return events(init, sent.length);
  };
  return { transport, sent };
}

/** A promise that rejects as `fetch` does when the request is aborted. */
const untilAborted = (signal) =>
  new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });

test("a stream stopped before it opens, while it opens or while it waits out a rate limit ends without an error", async () => {
  // Closed before the first read: nothing is sent.
  const idle = withEvents(async () => assert.fail("no request was expected"));
  const first = await id.IdIndexer.connect(pinned(), BASE, { transport: idle.transport });
  const closed = first.events();
  closed.close();
  assert.deepEqual(await collect(closed), []);
  assert.equal(idle.sent.length, 0);
  assert.equal(closed.partialDropped, undefined, "no connection was opened");
  // A signal that already aborted is the same.
  const early = new AbortController();
  early.abort();
  assert.deepEqual(await collect(first.events(undefined, { signal: early.signal })), []);
  assert.equal(idle.sent.length, 0);

  // Aborted while the head is awaited: the request is cancelled and the iteration ends quietly.
  const pending = withEvents((init) => untilAborted(init.signal));
  const second = await id.IdIndexer.connect(pinned(), BASE, { transport: pending.transport });
  const controller = new AbortController();
  const waiting = collect(second.events(undefined, { signal: controller.signal }));
  setTimeout(() => controller.abort(), 50);
  assert.deepEqual(await waiting, []);
  assert.equal(pending.sent.length, 1);

  // Closed while a rate limit is waited out (the node asked for 30 seconds): the wait ends at once.
  const limited = withEvents(async () => new Response(fixture("error-rate-limited-no-wait.answer.json"), { status: 429, headers: { "retry-after": "30" } }));
  const third = await id.IdIndexer.connect(pinned(), BASE, { transport: limited.transport });
  const stream = third.events();
  const started = Date.now();
  setTimeout(() => stream.close(), 100);
  assert.deepEqual(await collect(stream), []);
  assert.ok(Date.now() - started < 2000);
  assert.equal(limited.sent.length, 1);
});

test("the time limit covers the head of the stream and not its silence, and a transport with no body to read is refused", async () => {
  const slow = withEvents(async () => {
    const all = bytes(hello(EPOCH, 0, 0) + recorded());
    return new Response(
      new ReadableStream({
        start(controller) {
          // The first chunk comes after the request's time limit: a stream may be silent.
          setTimeout(() => {
            controller.enqueue(all);
            controller.close();
          }, 400);
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport: slow.transport, timeoutMs: 150 });
  assert.deepEqual(eventIds(await collect(indexer.events())), numbers(1, 10));
  // A head that never comes is the time limit's error.
  const never = withEvents(() => new Promise(() => undefined));
  const stuck = await id.IdIndexer.connect(pinned(), BASE, { transport: never.transport, timeoutMs: 150 });
  await assert.rejects(collect(stuck.events()), (error) => error.code === "Timeout");
  // A response that gives its body only whole cannot be read as it arrives.
  const whole = withEvents(async () => ({
    status: 200,
    type: "basic",
    headers: new Headers({ "content-type": "text/event-stream" }),
    body: null,
    arrayBuffer: async () => bytes(hello(EPOCH, 0, 0)).buffer,
  }));
  const bodiless = await id.IdIndexer.connect(pinned(), BASE, { transport: whole.transport });
  await assert.rejects(collect(bodiless.events()), (error) => error.code === "BadResponse");
});

test("closing the stream while a chunk of events is delivered stops the rest of it, and a chunk that is not bytes is refused", async () => {
  const all = hello(EPOCH, 0, 0) + recorded();
  const { transport } = indexerTransport({ ...BASIC, "/events": { stream: cut(all, 0) } });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  const stream = indexer.events();
  const seen = [];
  for await (const output of stream) {
    seen.push(output);
    if (seen.length === 2) stream.close();
  }
  assert.equal(seen.length, 2, "the other events of the chunk were not delivered");
  assert.equal(stream.partialDropped, false);
  // The cursor names the last output that was handed over (the hello and event 1), not the whole chunk.
  assert.deepEqual(stream.cursor, { lastId: "1", epoch: EPOCH });
  assert.deepEqual(stream.cursor, seen[1].cursor);
  assert.deepEqual(stream.reconnect().cursor, { lastId: "1", epoch: EPOCH });
  assert.equal(stream.reconnect().request.target, `/events?after=1&epoch=${EPOCH}`);
  // A transport whose body gives text is no stream: the chunk is refused, not read as bytes.
  const text = withEvents(async () => new Response(body([all]), { status: 200, headers: { "content-type": "text/event-stream" } }));
  const odd = await id.IdIndexer.connect(pinned(), BASE, { transport: text.transport });
  const failing = odd.events();
  await assert.rejects(collect(failing), (error) => error.code === "BadResponse");
});

/** Hello and events 1 to 10 in one chunk, read until `stop` says to stop; returns what was handled and the stream. */
async function stopped(how) {
  const all = hello(EPOCH, 0, 0) + recorded();
  const caller = new AbortController();
  const { transport, sent } = indexerTransport({
    ...BASIC,
    "/events": [{ stream: cut(all, 0) }, { stream: cut(hello(EPOCH, 1, 10) + fromEvent(4), 0) }],
  });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  const stream = indexer.events(undefined, { signal: caller.signal });
  const handled = [];
  for await (const output of stream) {
    handled.push(output);
    if (output.kind === "event" && output.id === "3") {
      if (how === "break") break;
      if (how === "close") stream.close();
      if (how === "abort") caller.abort();
    }
  }
  return { handled, stream, indexer, sent };
}

test("a stream stopped partway through a chunk resumes at the first event it did not hand over, with no gap and no duplicate", async () => {
  for (const how of ["break", "close", "abort"]) {
    const { handled, stream, indexer, sent } = await stopped(how);
    assert.deepEqual(eventIds(handled), numbers(1, 3), how);
    assert.deepEqual(stream.cursor, { lastId: "3", epoch: EPOCH }, how);
    const advice = stream.reconnect();
    assert.deepEqual(advice.cursor, { lastId: "3", epoch: EPOCH }, how);
    assert.equal(advice.request.target, `/events?after=3&epoch=${EPOCH}`, how);
    assert.equal(advice.delayMs, 5000, how);
    // The second connection from that cursor delivers events 4 to 10 exactly once.
    const rest = indexer.events(advice.cursor);
    assert.deepEqual(rest.request, advice.request, how);
    const more = await collect(rest);
    assert.deepEqual(eventIds([...handled, ...more]), numbers(1, 10), how);
    assert.equal(sent.at(-1).search, `?after=3&epoch=${EPOCH}`, how);
    assert.equal(headerOf(sent.at(-1), "last-event-id"), "3", how);
    assert.deepEqual(rest.cursor, { lastId: "10", epoch: EPOCH }, how);
  }
});

test("every output carries the cursor right after it, in any cutting of the bytes", async () => {
  const all = hello(EPOCH, 0, 0) + recorded();
  let reference;
  for (const size of [0, 1, 7, 64]) {
    const { transport } = indexerTransport({ ...BASIC, "/events": { stream: cut(all, size) } });
    const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
    const outputs = await collect(indexer.events());
    const cursors = outputs.map((output) => output.cursor);
    reference ??= cursors;
    assert.deepEqual(cursors, reference, `${size}`);
    assert.deepEqual(cursors.at(-1), { lastId: "10", epoch: EPOCH }, `${size}`);
    for (const output of outputs) {
      if (output.kind === "event" && output.id !== null && output.name !== "hello") assert.equal(output.cursor.lastId, output.id);
    }
  }
});

// ---- the vote snapshot of the indexer, read by the vote library ------------------------------

test("the snapshot of the indexer's pages is the text the vote library deserializes, validates and selects from", async () => {
  const both = json("indexer-validator-snapshot.two.answer.json");
  // The two pages are the recorded answer cut at the validator boundary (a plain list edit).
  const first = { ...both, validators: both.validators.slice(0, 1), next_offset: 1 };
  const second = { ...both, validators: both.validators.slice(1) };
  const { transport, sent } = indexerTransport({ ...BASIC, "/validator/snapshot": [{ text: JSON.stringify(first) }, { text: JSON.stringify(second) }] });
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  const pages = [];
  for await (const page of indexer.pages("validatorSnapshot", { page: { offset: 0, limit: 1 } })) pages.push(page);
  assert.equal(pages.length, 2);
  assert.deepEqual(JSON.parse(sent.at(-1).body).block_identifier, first.block_identifier);
  const text = id.voteSnapshotFromIndexer(pages);
  const snapshot = vote.VoteSnapshot.deserialize(text);
  vote.VoteSnapshot.validate(snapshot);
  assert.equal(snapshot.source, "indexer");
  assert.equal(snapshot.records.length, 2);
  assert.equal(snapshot.height, BigInt(both.block_identifier.index));
  assert.equal(vote.voterOf(snapshot, both.validators[0].address), "validator");
  // The records are the pages' validators, field for field.
  for (const [index, validator] of both.validators.entries()) {
    const record = snapshot.records[index];
    assert.equal(record.name, validator.name);
    assert.equal(record.address, validator.address);
    assert.equal(record.voteWeight, BigInt(validator.vote_weight));
    assert.equal(record.seated, validator.seated);
  }
  assert.equal(vote.evaluate(snapshot, "reliability").length, 2);
});

// Build a valid /validator/list entry matching a snapshot validator record.
function relayValidatorEntry(validator, baseValidator, round, voteOffline) {
  const entry = structuredClone(baseValidator);
  entry.name = validator.name;
  entry.address = validator.address;
  entry.status = validator.status;
  entry.registration_height = validator.registration_height;
  entry.ranking = {
    round,
    ...(validator.rank === undefined ? {} : { rank: validator.rank }),
    seated: validator.seated,
    vote_weight: validator.vote_weight,
    voters: validator.voters,
  };
  delete entry.vote_offline;
  if (voteOffline !== undefined) entry.vote_offline = voteOffline;
  return entry;
}

// A one-seat round with a waiting leader. The older snapshot reports the vote cutoff.
// Read the relay's roster, validator list and both snapshot pages through the public, checked clients.
async function rosterClients(api, profile, edit = () => {}) {
  const tip = json("network-status.answer.json");
  const roster = json("round-validators.answer.json");
  const both = json("indexer-validator-snapshot.two.answer.json");
  const baseValidator = json("validator.answer.json").validator;
  const [leader, incumbent] = both.validators;
  Object.assign(incumbent, { status: "active", rank: 2 });
  Object.assign(roster.validators[0], { address: incumbent.address, name: incumbent.name });
  roster.block_identifier = { ...both.block_identifier };
  roster.timestamp = both.timestamp;
  tip.current_block_identifier = { ...both.block_identifier };
  tip.current_block_timestamp = both.timestamp;
  tip.sync_status.current_index = tip.sync_status.target_index = both.block_identifier.index;
  const first = { ...both, validators: [leader], next_offset: 1 };
  const second = { ...both, validators: [incumbent] };
  const listPages = [
    {
      block_identifier: { ...both.block_identifier },
      timestamp: both.timestamp,
      validators: [
        relayValidatorEntry(leader, baseValidator, tip.metadata.round, undefined),
        relayValidatorEntry(incumbent, baseValidator, tip.metadata.round, undefined),
      ],
      total_count: 2,
    },
  ];
  edit({ tip, roster, first, second, leader, incumbent, listPages });
  // Keep default relay validator entries aligned with edits to leader/incumbent unless replaced.
  const reply = (answer) => ({ text: JSON.stringify(answer) });
  const { transport, sent } = indexerTransport({
    ...BASIC,
    "/network/status": reply(tip),
    "/round/validators": reply(roster),
    "/validator/list": listPages.length === 1 ? reply(listPages[0]) : listPages.map(reply),
    "/validator/snapshot": [reply(first), reply(second)],
  });
  const indexer = await api.IdIndexer.connect(profile, BASE, { transport });
  const relay = await api.IdRelay.connect(profile, BASE, { transport });
  return { indexer, relay, sent, tip, transport };
}

for (const [build, core, api, votes] of [["Node", sdk, id, vote], ["web", webSdk, webId, webVote]]) {
  async function initProfile() {
    if (build === "web") {
      await core.init(readFileSync(join(dist, "web", "iceroot_sdk_bg.wasm")));
      await api.initId(readFileSync(join(dist, "web", "iceroot_sdk_id_bg.wasm")));
    }
    return core.profiles.idDevnet({ relays: [BASE], chainId: "27668", genesisHash: GENESIS });
  }

  test(`${build} Maximum Rewards follows the checked roster while vote rank remains independent`, async () => {
    const profile = await initProfile();
    for (const rank of [2, undefined]) {
      const { indexer, relay, sent, tip } = await rosterClients(api, profile, ({ incumbent, listPages }) => {
        incumbent.rank = rank;
        if (rank === undefined) {
          delete listPages[0].validators[1].ranking.rank;
          listPages[0].validators[1].ranking.seated = false;
        }
      });
      const snapshot = votes.VoteSnapshot.deserialize(await indexer.voteSnapshot(relay));
      const candidates = votes.evaluate(snapshot, "maximum-rewards");
      assert.equal(candidates.length, 2);
      for (const [at, seated, expectedRank] of [[0, false, 1], [1, true, rank ?? null]]) {
        const candidate = candidates[at];
        const status = candidate.reasons.find((reason) => reason.kind === "status");
        assert.equal(status.rank, expectedRank);
        assert.equal(status.seated, seated);
        assert.equal(candidate.shortfalls.some((item) => item.kind === "not-seated"), !seated);
      }
      // Older relay that does not send vote_offline leaves voteOffline out of every record.
      for (const record of snapshot.records) assert.equal("voteOffline" in record, false);
      const reads = sent.filter(({ path }) => path === "/validator/snapshot");
      assert.equal(reads.length, 2);
      for (const read of reads) assert.deepEqual(JSON.parse(read.body).block_identifier, tip.current_block_identifier);
    }
  });

  test(`${build} voteSnapshot fills voteOffline from paged /validator/list at the same block and flags offline validators`, async () => {
    const profile = await initProfile();
    const { indexer, relay, sent } = await rosterClients(api, profile, ({ listPages }) => {
      const [firstVal, secondVal] = listPages[0].validators;
      firstVal.vote_offline = false;
      secondVal.vote_offline = true;
      listPages.splice(
        0,
        1,
        { ...listPages[0], validators: [firstVal], total_count: 2, next_offset: 1 },
        { ...listPages[0], validators: [secondVal], total_count: 2 },
      );
    });
    const text = await indexer.voteSnapshot(relay);
    const snapshot = votes.VoteSnapshot.deserialize(text);
    const listReads = sent.filter(({ path }) => path === "/validator/list");
    assert.equal(listReads.length, 2);
    assert.deepEqual(listReads.map((r) => JSON.parse(r.body).offset), [0, 1]);
    assert.equal(snapshot.records[0].voteOffline, false);
    assert.equal(snapshot.records[1].voteOffline, true);

    const evaluated = votes.evaluate(snapshot, "maximum-rewards");
    assert.equal(evaluated[1].eligible, false);
    assert.ok(evaluated[1].shortfalls.some((s) => s.kind === "offline"));
    assert.ok(!evaluated[0].shortfalls.some((s) => s.kind === "offline"));

    const findings = votes.check(
      { mode: "diversity", entries: [{ validator: snapshot.records[1].name, source: "holder", step: 1 }] },
      snapshot,
    );
    assert.equal(findings[0].stillMeets, false);
    assert.deepEqual(findings[0].shortfalls.map((s) => s.kind), ["offline"]);
  });

  test(`${build} voteSnapshot leaves voteOffline out when relay omits it and rejects a moved tip on /validator/list`, async () => {
    const profile = await initProfile();
    const { indexer, relay } = await rosterClients(api, profile);
    const parsed = JSON.parse(await indexer.voteSnapshot(relay));
    assert.ok(parsed.records.every((record) => !("voteOffline" in record)));

    for (const edit of [
      ({ listPages }) => { listPages[0].block_identifier.hash = "f".repeat(64); },
      ({ listPages }) => { listPages[0].block_identifier.index += 1; },
      ({ listPages }) => { listPages[0].timestamp += 1000; },
      ({ listPages }) => {
        const [a, b] = listPages[0].validators;
        listPages.splice(
          0,
          1,
          { ...listPages[0], validators: [a], total_count: 2, next_offset: 1 },
          { ...listPages[0], block_identifier: { ...listPages[0].block_identifier, hash: "f".repeat(64) }, validators: [b], total_count: 2 },
        );
      },
      ({ listPages }) => {
        listPages[0].validators = [listPages[0].validators[0]];
        listPages[0].total_count = 1;
      },
    ]) {
      const { indexer: idx, relay: rel } = await rosterClients(api, profile, edit);
      await assert.rejects(idx.voteSnapshot(rel), (error) => error instanceof api.SnapshotPages, String(edit));
    }
  });

  test(`${build} voteSnapshot reads at most 100 pages of the validator list and of the snapshot`, async () => {
    const profile = await initProfile();
    const base = json("validator.answer.json").validator;
    // Both servers list the same `many` validators: one a page on the routes in `single`, else all on one page or two.
    const read = async (many, single) => {
      const lists = {};
      const { transport } = await rosterClients(api, profile, ({ tip, leader, incumbent, first, listPages }) => {
        const all = [leader, incumbent];
        for (let at = 0; all.length < many; at++) {
          all.push({
            ...leader,
            name: `v${[...String(at).padStart(3, "0")].map((digit) => "abcdefghij"[digit]).join("")}`,
            address: api.IdAddress.text("tice", new Uint8Array(32).fill(at + 1)),
            status: "resigned_permanent",
            rank: undefined,
            seated: false,
          });
        }
        lists["/validator/snapshot"] = { ...first, validators: all.toSorted((a, b) => (a.name < b.name ? -1 : 1)) };
        lists["/validator/list"] = {
          ...listPages[0],
          validators: all.map((one) => relayValidatorEntry(one, base, tip.metadata.round, undefined)),
        };
      });
      const reads = { "/validator/list": 0, "/validator/snapshot": 0 };
      const paged = async (url, init) => {
        const path = new URL(url).pathname.slice("/api".length);
        if (!(path in lists)) return transport(url, init);
        reads[path]++;
        const { offset = 0, limit = 100 } = JSON.parse(init.body);
        const end = Math.min(many, offset + (single.includes(path) ? 1 : limit));
        return new Response(JSON.stringify({
          ...lists[path],
          validators: lists[path].validators.slice(offset, end),
          total_count: many,
          next_offset: end < many ? end : undefined,
        }));
      };
      const relay = await api.IdRelay.connect(profile, BASE, { transport: paged, rateLimit: false });
      const indexer = await api.IdIndexer.connect(profile, BASE, { transport: paged, rateLimit: false });
      return { reads, answer: indexer.voteSnapshot(relay) };
    };

    const whole = await read(100, ["/validator/list", "/validator/snapshot"]);
    assert.equal(votes.VoteSnapshot.deserialize(await whole.answer).records.length, 100);
    assert.deepEqual(whole.reads, { "/validator/list": 100, "/validator/snapshot": 100 });

    // One page more is refused without asking for it.
    for (const [path, reads] of [
      ["/validator/list", { "/validator/list": 100, "/validator/snapshot": 0 }],
      ["/validator/snapshot", { "/validator/list": 2, "/validator/snapshot": 100 }],
    ]) {
      const long = await read(101, [path]);
      await assert.rejects(long.answer, (error) => {
        assert.ok(error instanceof api.SnapshotPages, String(error));
        assert.deepEqual({ ...error.details }, { problem: "incomplete", held: 100, total: 101 });
        return true;
      });
      assert.deepEqual(long.reads, reads);
    }
  });

  test(`${build} accepts the next round's roster at a tip that ends its round`, async () => {
    const profile = await initProfile();
    const { indexer, relay, sent, tip } = await rosterClients(api, profile, ({ tip: status, roster }) => {
      roster.round = status.metadata.round + 1;
      roster.first_height = status.current_block_identifier.index + 1;
      roster.validators[0].blocks_produced = 0;
    });
    const snapshot = votes.VoteSnapshot.deserialize(await indexer.voteSnapshot(relay));
    const roundRequest = sent.find(({ path }) => path === "/round/validators");
    assert.ok(roundRequest);
    assert.equal("round" in JSON.parse(roundRequest.body), false);
    assert.equal(snapshot.height, BigInt(tip.current_block_identifier.index));
    const seated = snapshot.records.filter((record) => record.seated);
    assert.equal(seated.length, 1);
    assert.equal(seated[0].name, snapshot.records[1].name);
  });

  test(`${build} refuses a roster from a different ceremony before reading seats`, async () => {
    const profile = await initProfile();
    const { indexer, sent } = await rosterClients(api, profile);
    const configuration = json("network-configuration.answer.json");
    configuration.ceremony_id = "e".repeat(64);
    const { transport } = indexerTransport({ ...BASIC, "/network/configuration": { text: JSON.stringify(configuration) } });
    const other = await api.IdRelay.connect(profile, BASE, { transport });
    await assert.rejects(indexer.voteSnapshot(other), (error) => error instanceof api.WrongChain && error.details.problem === "ceremony-id");
    assert.ok(!sent.some(({ path }) => path === "/validator/snapshot"));
  });

  test(`${build} withholds a vote snapshot on incomplete, conflicting or mixed evidence`, async () => {
    const profile = await initProfile();
    for (const edit of [
      ({ roster }) => { roster.validators = []; },
      ({ roster }) => { roster.block_identifier.hash = "f".repeat(64); },
      ({ roster }) => { roster.round++; },
      ({ tip, roster }) => { roster.round = tip.metadata.round + 1; roster.first_height = tip.current_block_identifier.index + 2; roster.validators[0].blocks_produced = 0; },
      ({ tip, roster }) => { roster.round = tip.metadata.round + 1; roster.first_height = tip.current_block_identifier.index + 1; roster.validators[0].blocks_produced = 1; },
      ({ tip, roster }) => { roster.round = tip.metadata.round; roster.first_height = tip.current_block_identifier.index + 1; roster.validators[0].blocks_produced = 0; },
      ({ tip, roster }) => { roster.round = tip.metadata.round + 2; roster.first_height = tip.current_block_identifier.index + 1; roster.validators[0].blocks_produced = 0; },
      ({ roster }) => { roster.validators[0].name = "absent"; },
      ({ leader, incumbent }) => { incumbent.address = leader.address; },
      ({ first }) => { first.total_count = 1; delete first.next_offset; },
      ({ second }) => { second.validators = []; },
      ({ second }) => { second.timestamp -= 1000; },
      ({ second }) => { second.block_identifier = { ...second.block_identifier, hash: "f".repeat(64) }; },
    ]) {
      const { indexer, relay } = await rosterClients(api, profile, edit);
      await assert.rejects(indexer.voteSnapshot(relay), (error) => ["SnapshotPages", "BadResponse"].includes(error.code), String(edit));
    }
  });
}

// ---- errors ----------------------------------------------------------------------------------

test("the codes of the indexer map to their classes, and a code this wrapper does not know keeps its name", () => {
  const classes = [id.IndexerUnusable, id.InvalidDeclaration, id.SnapshotPages, id.EventStreamError];
  assert.deepEqual(classes.map((Class) => new Class("x", {}).code), ["Indexer", "InvalidDeclaration", "SnapshotPages", "EventStream"]);
  for (const Class of classes) {
    assert.ok(new Class("x") instanceof sdk.IceRootError);
  }
  // The original eighteen classes, the two errors for signed history input, and the two shared with the Tauri entry.
  const own = Object.keys(id).filter((name) => typeof id[name] === "function" && id[name].prototype instanceof sdk.IceRootError);
  assert.deepEqual(own.filter((name) => name === "InvalidHistoryBytes" || name === "SealedTransaction").sort(),
    ["InvalidHistoryBytes", "SealedTransaction"]);
  assert.deepEqual(own.filter((name) => name === "PreviewMismatch" || name === "WrongToken").sort(),
    ["PreviewMismatch", "WrongToken"]);
  assert.equal(own.length, 22, own.join(", "));
});

test("a search sends the original bytes until this indexer advertises history v1", async () => {
  const plain = await historyServer(id, fixtureText, "indexer", false);
  const indexer = await historyServer(id, fixtureText, "indexer");
  const relay = await historyServer(id, fixtureText, "relay");
  await relay.client.request("networkOptions");
  assert.equal((await plain.client.request("networkOptions")).history_versions, undefined);
  const search = await plain.client.request("searchTransactions", { historyVersion: 1 });
  assert.deepEqual(search, json("indexer-search-transactions.answer.json"));
  const common = '{"network_identifier":{"blockchain":"iceroot","network":"iceroot-devnet"}';
  assert.equal(plain.sent.at(-1).body, common + ',"offset":0,"limit":100}');
  const args = { minBlock: 2, historyVersion: 1 };
  const call = indexer.client.session.prepare("searchTransactions", args);
  args.minBlock = 9;
  const mixed = await indexer.client.send(call);
  assert.deepEqual(mixed, json("sealed-v1/search.mixed.json"));
  assert.deepEqual(indexer.sent.map((r) => r.path), ["/search/transactions", "/network/options", "/search/transactions"]);
  const prefix = common + ',"min_block":2,"offset":0,"limit":100';
  assert.deepEqual(indexer.sent.map((r) => r.body), [prefix + "}", common + "}", prefix + ',"history_version":1}']);
  assert.equal(indexer.client.status.sealing.lag, 0);
  assert.deepEqual(indexer.client.session.acceptStatus({ status: 200, body: fixture("sealed-v1/indexer-status.lag.json") }).sealing,
    { primary_cursor: 2, index_cursor: 1, lag: 1 });
  const pageArgs = { minBlock: 2 };
  indexer.sealed = false;
  const pages = [];
  for await (const page of indexer.client.pages("searchTransactions", pageArgs)) pages.push(page);
  assert.deepEqual(pages, [json("sealed-v1/search.full-negotiated.json")]);
  for (const [sealed, name] of [[false, "mixed-full"], [true, "mixed"]]) {
    indexer.sealed = sealed;
    const result = await indexer.client.request("block", { block: { index: 2 }, includeRaw: true });
    assert.deepEqual(result, json(`sealed-v1/block.${name}.json`));
  }
  const hit = mixed.transactions.find((row) => row.transaction.metadata.position === 1);
  assert.deepEqual(await indexer.client.request("blockTransaction", {
    block: hit.block_identifier, transaction: hit.transaction.transaction_identifier.hash, includeRaw: true,
  }), json("sealed-v1/block-transaction.sealed-unknown-size.json"));
  assert.ok(indexer.sent.slice(2).every((r) => r.version === 1));
  await assert.rejects(plain.client.send(call), { code: "InvalidArgument" });
  await assert.rejects(plain.client.send(indexer.client.session.prepare("networkOptions")), { code: "InvalidArgument" });
  assert.equal(plain.sent.length, 2);
});

test("an indexer downgrade clears its version with no retry and leaves the relay alone", async () => {
  const indexer = await historyServer(id, fixtureText, "indexer");
  const relay = await historyServer(id, fixtureText, "relay");
  await indexer.client.request("networkOptions");
  await relay.client.request("networkOptions");
  const saved = indexer.client.session.prepare("searchTransactions");
  indexer.configured = false;
  await assert.rejects(indexer.client.request("searchTransactions"), (error) =>
    error instanceof id.NodeError && error.historyRefusal === "unknown_field" && error.details.field === "history_version");
  assert.deepEqual(indexer.sent.map((r) => r.version), [undefined, 1]);
  assert.equal(JSON.parse(indexer.client.session.prepare("searchTransactions").request.body).history_version, undefined);
  assert.equal(JSON.parse(saved.request.body).history_version, 1);
  // Sending a previously prepared read must consult the current session again.
  await indexer.client.send(saved).catch((error) => {
    // The unconfigured indexer recording includes a different genesis.
    assert.ok(error instanceof id.WrongChain);
  });
  assert.equal(indexer.sent.at(-1).version, undefined);
  assert.equal(JSON.parse(relay.client.session.prepare("block").request.body).history_version, 1);
});

test("a refresh and retry are reserved for the exact history refusal on a history route", async () => {
  const refused = { status: 400, file: "sealed-v1/error-search-history-version-required.json" };
  const options = { file: "sealed-v1/options.history.indexer.json" };
  const busy = { status: 429, file: "error-rate-limited-no-wait.answer.json", headers: { "Retry-After": "0" } };
  const wrongField = json(refused.file);
  wrongField.details.field = "limit";
  for (const [route, operation, answers, refresh, expected, code] of [
    ["/search/transactions", "searchTransactions", [refused, refused], options, ["read", "options", "read"], "Node"],
    ["/search/transactions", "searchTransactions", [refused], { file: "sealed-v1/options.unconfigured.indexer.json" }, ["read", "options"], "Node"],
    ["/search/transactions", "searchTransactions", [refused, busy], options, ["read", "options", "read"], "RateLimited"],
    ["/search/transactions", "searchTransactions", [busy, refused], options, ["read", "read"], "Node"],
    ["/search/transactions", "searchTransactions", [{ status: 400, text: JSON.stringify(wrongField) }], options, ["read"], "Node"],
    ["/search/blocks", "searchBlocks", [refused], options, ["read"], "Node"],
  ]) {
    const fake = indexerTransport({ ...BASIC, [route]: answers, "/network/options": refresh });
    const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport: fake.transport, rateLimit: false });
    await assert.rejects(indexer.request(operation), (error) => {
      if (code === "Node") {
        assert.equal(error.details.refusal, "history_version_required");
        assert.equal(error.historyRefusal, error.details.field === "limit" ? undefined : "history_version_required");
      }
      return error.code === code;
    });
    assert.deepEqual(fake.sent.slice(3).map((r) => r.path === route ? "read" : "options"), expected);
  }
});

test("indexer answers keep new and future received kinds, extended status/rounds/snapshot fields, and optional page defaults", async () => {
  const ALICE = "tice1wehryftvx7hd6wgmx846x6u562f4gq6lzeupy0uxvnasz0rnkujqg27fry";
  const BOB = "tice17x0z0jclrp5znws7xhsf032pxxqg00r8dgqamx6jnex38kgd4p3q4tq3v5";
  const { transport } = indexerTransport(BASIC);
  const indexer = await id.IdIndexer.connect(pinned(), BASE, { transport });
  const session = indexer.session;

  // All five new received kinds are accepted in requests, and future kinds pass through on decode.
  const allNewKinds = ["asset_create", "time_lock_claim", "htlc_claim", "htlc_refund", "swap"];
  const receivedCall = session.prepare("accountReceived", { address: ALICE, kinds: allNewKinds, page: { limit: 5 } });
  const receivedReq = JSON.parse(receivedCall.request.body);
  assert.deepEqual(receivedReq.kinds, allNewKinds);
  assert.equal(receivedReq.offset, 0);
  assert.equal(receivedReq.limit, 5);
  const baseReceived = json("indexer-account-received.answer.json");
  const templateRow = {
    ...baseReceived.rows[0],
    block_identifier: baseReceived.block_identifier,
    timestamp: baseReceived.timestamp,
  };
  const knownAnswer = {
    ...baseReceived,
    rows: [
      { ...templateRow, index: 1, kind: "swap", sender: BOB },
      { ...templateRow, index: 0, kind: "asset_create", sender: BOB },
    ],
    total_count: 2,
  };
  assert.deepEqual(receivedCall.decode({ status: 200, body: JSON.stringify(knownAnswer) }).rows.map((r) => r.kind), ["swap", "asset_create"]);

  const unfilteredCall = session.prepare("accountReceived", { address: ALICE });
  const futureAnswer = {
    ...baseReceived,
    rows: [{ ...templateRow, kind: "future_credit" }],
    total_count: 1,
  };
  assert.equal(unfilteredCall.decode({ status: 200, body: JSON.stringify(futureAnswer) }).rows[0].kind, "future_credit");

  // Indexer status release stamp.
  const statusWithRelease = { ...json("indexer-status.answer.json"), release: "v0.1.0-rc1" };
  const acceptedStatus = session.acceptStatus({ status: 200, body: JSON.stringify(statusWithRelease) });
  assert.equal(acceptedStatus.release, "v0.1.0-rc1");

  // validatorRounds extended fields: within_cutoff, ranking_rank, consensus_key_id.
  const roundsAnswer = json("indexer-validator-rounds.answer.json");
  roundsAnswer.rounds[0].within_cutoff = true;
  roundsAnswer.rounds[0].ranking_rank = 1;
  roundsAnswer.rounds[0].consensus_key_id = "54ac0ee49966bc85a11d9ee2db27af5188b641448317a3ed0b851bae8b8e01d2";
  const decodedRounds = session.prepare("validatorRounds", { validator: { name: "exampleval" } }).decode({ status: 200, body: JSON.stringify(roundsAnswer) });
  assert.equal(decodedRounds.rounds[0].within_cutoff, true);
  assert.equal(decodedRounds.rounds[0].ranking_rank, 1);
  assert.equal(decodedRounds.rounds[0].consensus_key_id, roundsAnswer.rounds[0].consensus_key_id);

  // validatorSnapshot resignation details.
  const snapAnswer = json("indexer-validator-snapshot.answer.json");
  snapAnswer.validators[0].status = "resigned_temporary";
  snapAnswer.validators[0].seated = false;
  delete snapAnswer.validators[0].rank;
  snapAnswer.validators[0].resignation = {
    reason: "inactivity",
    height: 10,
    last_inactive_round: 2,
    earliest_revoke_height: null,
  };
  const decodedSnap = session.prepare("validatorSnapshot", {}).decode({ status: 200, body: JSON.stringify(snapAnswer) });
  assert.deepEqual(decodedSnap.validators[0].resignation, snapAnswer.validators[0].resignation);

  // Optional page defaults in indexer prepare and nextPage.
  const p1 = JSON.parse(session.prepare("searchBlocks", { page: { offset: 10 } }).request.body);
  assert.deepEqual([p1.offset, p1.limit], [10, 100]);
  const p2 = JSON.parse(session.prepare("searchBlocks", { page: { limit: 7 } }).request.body);
  assert.deepEqual([p2.offset, p2.limit], [0, 7]);
  const p3 = JSON.parse(session.prepare("searchBlocks", { page: {} }).request.body);
  assert.deepEqual([p3.offset, p3.limit], [0, 100]);
  assert.throws(() => session.prepare("searchBlocks", { page: { limit: 0 } }), (error) => error.code === "InvalidRequest");

  assert.deepEqual(id.nextPage({ total_count: 50, next_offset: 20 }, { offset: 10 }), { offset: 20, limit: 100 });
  assert.deepEqual(id.nextPage({ total_count: 50, next_offset: 7 }, { limit: 7 }), { offset: 7, limit: 7 });
  assert.deepEqual(id.nextPage({ total_count: 50, next_offset: 100 }, {}), { offset: 100, limit: 100 });
  assert.throws(() => id.nextPage({ total_count: 50, next_offset: 10 }, { limit: 0 }), (error) => error.code === "InvalidRequest");
});
