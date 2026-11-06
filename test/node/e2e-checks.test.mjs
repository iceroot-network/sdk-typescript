// The strict checks of the end-to-end harness, tested without a chain: the bounded wait for the indexer and
// (below it) the check of the Chromium page's console.

import assert from "node:assert/strict";
import { test } from "node:test";

import { INDEXER_WAIT_BLOCKS, describe, indexerWaitMs, settingsFrom } from "../e2e/environment.mjs";
import "../e2e/cases.js";

const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const DRY = { ICEROOT_E2E_MODE: "dry", ICEROOT_E2E_PHRASE_FILE: "test/vectors/id/devnet-fixtures/devnet-phrase.txt" };
const LIVE = {
  ...DRY,
  ICEROOT_E2E_MODE: "live",
  ICEROOT_E2E_RELAY: "http://127.0.0.1:27669/api",
  ICEROOT_E2E_INDEXER: "http://127.0.0.1:27670/api",
  ICEROOT_E2E_CHAIN_ID: "27668",
  ICEROOT_E2E_GENESIS_HASH: GENESIS,
};

// ---- the wait for the indexer ------------------------------------------------------------------

/** The client's answer when the indexer is behind (the shape ensureIndexed throws). */
function behind(indexed, needed) {
  return Object.assign(new Error(`the indexer cannot be used: the indexer has indexed to height ${indexed}, the client needs ${needed}`), {
    code: "Indexer",
    details: { problem: "behind", indexed, needed },
  });
}

/** An indexer that reaches `reaches` after `after` ms of the fake clock, and a waiter on that clock. */
function fixture({ reaches, after, boundMs, intervalMs = 1000, where = { number: 7, name: "the declaration is read back" } }) {
  const clock = { time: 0, sleeps: [], asks: 0 };
  const indexer = {
    async ensureIndexed(height) {
      clock.asks += 1;
      if (height > reaches || clock.time < after) {
        throw behind(Math.min(height - 1, reaches), height);
      }
    },
  };
  const wait = globalThis.IceRootE2e.createIndexedWaiter({
    indexer,
    boundMs,
    intervalMs,
    where: () => where,
    now: () => clock.time,
    sleep: async (ms) => {
      clock.sleeps.push(ms);
      clock.time += ms;
    },
  });
  return { clock, wait };
}

test("the wait for the indexer is two block times of the run, stated once, and the run says so", () => {
  assert.equal(INDEXER_WAIT_BLOCKS, 2);
  assert.equal(indexerWaitMs(8), 16_000);
  assert.equal(indexerWaitMs(3), 6_000);
  assert.equal(settingsFrom(DRY).indexerWaitMs, 16_000, "the default block time is 8 s");
  const settings = settingsFrom({ ...LIVE, ICEROOT_E2E_SLOT_SECONDS: "5" });
  assert.equal(settings.indexerWaitMs, 10_000);
  assert.match(describe(settings).join("\n"), /a step waits at most 10 s \(2 block times\) for the indexer to reach a block/);
});

test("an indexer that reaches the height within the bound passes, however late in it", async () => {
  const early = fixture({ reaches: 22, after: 0, boundMs: 16_000 });
  await early.wait(22);
  assert.equal(early.clock.asks, 1, "an indexer that is there is asked once");
  const later = fixture({ reaches: 22, after: 3_000, boundMs: 16_000 });
  await later.wait(22);
  assert.equal(later.clock.asks, 4, "asked again every second until it was there");
  const last = fixture({ reaches: 22, after: 16_000, boundMs: 16_000 });
  await last.wait(22);
  assert.equal(last.clock.time, 16_000, "the last ask is at the end of the bound");
});

test("an indexer that does not reach the height within the bound fails, naming the case and the step", async () => {
  const never = fixture({ reaches: 21, after: 0, boundMs: 16_000 });
  await assert.rejects(never.wait(22), (error) => {
    assert.match(error.message, /^case 7, step "the declaration is read back": the indexer did not reach height 22 within 16000 ms/);
    assert.match(error.message, /the indexer has indexed to height 21, the client needs 22/);
    return true;
  });
  assert.equal(never.clock.time, 16_000, "it waited the whole bound and no longer");
  assert.ok(never.clock.asks > 1, "it asked again in between");
  const justLate = fixture({ reaches: 22, after: 16_001, boundMs: 16_000 });
  await assert.rejects(justLate.wait(22), /case 7, step "the declaration is read back": the indexer did not reach height 22/);
  const other = fixture({ reaches: 1, after: 0, boundMs: 2_000, where: { number: 12, name: "the transactions are in the search" } });
  await assert.rejects(other.wait(5), (error) => /^case 12, step "the transactions are in the search": /.test(error.message));
});

test("the wait never ends in a pass without the indexer: no bound is a failure, and another error is thrown at once", async () => {
  for (const boundMs of [undefined, 0, -1, Number.NaN]) {
    const unbounded = fixture({ reaches: 22, after: 0, boundMs });
    await assert.rejects(unbounded.wait(22), /case 7, step "the declaration is read back": the wait for the indexer has no bound/);
    assert.equal(unbounded.clock.asks, 0);
  }
  const clock = { asks: 0 };
  const wrongChain = Object.assign(new Error("the indexer serves another chain"), { code: "WrongChain" });
  const wait = globalThis.IceRootE2e.createIndexedWaiter({
    indexer: {
      async ensureIndexed() {
        clock.asks += 1;
        throw wrongChain;
      },
    },
    boundMs: 16_000,
    intervalMs: 1000,
    where: () => ({ number: 7, name: "a step" }),
    sleep: async () => assert.fail("a different error is not waited out"),
  });
  await assert.rejects(wait(22), (error) => error === wrongChain);
  assert.equal(clock.asks, 1);
});
