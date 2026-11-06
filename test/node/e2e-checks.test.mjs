// The strict checks of the end-to-end harness, tested without a chain: the bounded wait for the indexer and
// (below it) the check of the Chromium page's console.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { serveE2e } from "../e2e/server.mjs";

import { ConsoleCheck, EXPECTED_CONSOLE_ERRORS, STEP_MARKER } from "../e2e/console-check.mjs";
import { INDEXER_WAIT_BLOCKS, describe, indexerWaitMs, settingsFrom } from "../e2e/environment.mjs";
import "../e2e/cases.js";
import { root } from "./helpers.mjs";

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
function fixture({ reaches, after, boundMs, intervalMs = 1000, takes = () => 0, where = { number: 7, name: "the declaration is read back" } }) {
  const clock = { time: 0, sleeps: [], asks: 0 };
  const indexer = {
    async ensureIndexed(height) {
      clock.asks += 1;
      clock.time += takes(clock.asks);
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

test("an answer that arrives after the bound is a failure, even when the indexer has the height", async () => {
  // The first ask is slow (the client waited out a rate limit, say) and succeeds after the bound.
  const slowFirst = fixture({ reaches: 22, after: 0, boundMs: 16_000, takes: () => 16_001 });
  await assert.rejects(slowFirst.wait(22), (error) => {
    assert.match(error.message, /^case 7, step "the declaration is read back": the indexer reached height 22 only after 16001 ms, beyond the bound of 16000 ms/);
    return true;
  });
  assert.equal(slowFirst.clock.asks, 1, "it is not asked again after that");
  // One answer "behind", then a second ask that takes 60 s and succeeds.
  const slowSecond = fixture({ reaches: 22, after: 500, boundMs: 16_000, takes: (ask) => (ask === 1 ? 0 : 60_000) });
  await assert.rejects(slowSecond.wait(22), /case 7, step "the declaration is read back": the indexer reached height 22 only after 61000 ms, beyond the bound of 16000 ms/);
  assert.equal(slowSecond.clock.asks, 2);
  // An answer that ends exactly at the end of the bound is still in time.
  const exact = fixture({ reaches: 22, after: 0, boundMs: 16_000, takes: () => 16_000 });
  await exact.wait(22);
  assert.equal(exact.clock.asks, 1);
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

// ---- the console of the Chromium page ----------------------------------------------------------

const ORIGIN = "http://127.0.0.1:41000";
const SUBMIT = `${ORIGIN}/relay/transaction/submit`;
const REFUSED_422 = "Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)";

/** A console message as Playwright gives it: only what the check reads. */
const message = (type, text, url = "", worker) => ({ type: () => type, text: () => text, location: () => ({ url }), worker: () => worker });
const started = (number, name) => message("log", STEP_MARKER + JSON.stringify([number, name]));
const refused = (url = SUBMIT, text = REFUSED_422) => message("error", text, url);

/** Feeds the messages to a check and returns its step. */
function verdict(messages, options) {
  const check = new ConsoleCheck(options);
  messages.forEach((entry) => check.message(entry));
  return { check, step: check.step() };
}

const [FEE, WITNESS, VOTE] = EXPECTED_CONSOLE_ERRORS;

test("the table of expected console errors is the refused submissions of the cases, each tied to its case and step", () => {
  assert.equal(EXPECTED_CONSOLE_ERRORS.length, 3);
  assert.deepEqual(EXPECTED_CONSOLE_ERRORS.map((entry) => entry.case), [4, 10, 11]);
  for (const entry of EXPECTED_CONSOLE_ERRORS) {
    assert.equal(entry.status, 422);
    assert.equal(entry.text, REFUSED_422, "the whole text, with the status in it");
    assert.equal(entry.resource, "/relay/transaction/submit");
    assert.equal(entry.count, 1);
    assert.ok(entry.reason.length > 20, "a reason");
    assert.ok(Object.isFrozen(entry));
  }
  assert.ok(Object.isFrozen(EXPECTED_CONSOLE_ERRORS));
  // The steps are the ones of cases.js that submit a transaction to be refused: the table names exactly them,
  // so a refusal added to a case without an entry here (or an entry whose step was renamed) is found at once.
  const source = readFileSync(join(root, "test", "e2e", "cases.js"), "utf8");
  const refusals = [];
  let at = { number: undefined, name: undefined };
  for (const line of source.split("\n")) {
    const opened = /await step\((\d+), ("(?:[^"\\]|\\.)*")/.exec(line);
    if (opened) {
      at = { number: Number(opened[1]), name: JSON.parse(opened[2]) };
    }
    if (line.includes("allowRefusal: true")) {
      refusals.push(`${at.number} ${at.name}`);
    }
  }
  assert.deepEqual(
    refusals.sort(),
    EXPECTED_CONSOLE_ERRORS.map((entry) => `${entry.case} ${entry.step}`).sort(),
  );
});

test("the refusals the cases expect pass the check, in their own case and step", () => {
  const { step, check } = verdict([
    started(4, FEE.step),
    refused(),
    started(10, WITNESS.step),
    refused(),
    started(11, VOTE.step),
    refused(),
    started(12, "a step after them"),
    message("log", "an ordinary line"),
  ]);
  assert.equal(step.status, "PASS");
  assert.match(step.detail, /^3 expected refusal\(s\) on the console: 422 in case 4, 422 in case 10, 422 in case 11$/);
  assert.equal(check.unexpected.length, 0);
  assert.equal(verdict([]).step.status, "PASS", "a page with no error passes, and says nothing");
  assert.equal(verdict([]).step.detail, "");
});

test("a console error that is not listed fails the check, naming the case and step it came in", () => {
  for (const text of [
    "Failed to load resource: the server responded with a status of 404 (Not Found)",
    "Failed to load resource: the server responded with a status of 400 (Bad Request)",
    "Failed to load resource: the server responded with a status of 500 (Internal Server Error)",
    "Uncaught TypeError: a made-up error",
  ]) {
    const { step } = verdict([started(7, "a step of case 7"), refused(SUBMIT, text)]);
    assert.equal(step.status, "FAIL", text);
    assert.match(step.detail, new RegExp(`^1 error\\(s\\) not expected by their case: case 7, step "a step of case 7": console: ${text.replace(/[()]/g, "\\$&")}`));
  }
  // In the right case and step of each entry, at the right address, another status or another text is not
  // the listed one: the entry is the whole text, not a prefix of it.
  for (const entry of EXPECTED_CONSOLE_ERRORS) {
    for (const text of [
      "Failed to load resource: the server responded with a status of 400 (Bad Request)",
      "Failed to load resource: the server responded with a status of 404 (Not Found)",
      "Failed to load resource: the server responded with a status of 500 (Internal Server Error)",
      `${REFUSED_422} and more`,
    ]) {
      assert.equal(verdict([started(entry.case, entry.step), refused(SUBMIT, text)]).step.status, "FAIL", `case ${entry.case}: ${text}`);
    }
  }
  // The same 422, from another address, is not the listed one either.
  assert.equal(verdict([started(4, FEE.step), refused(`${ORIGIN}/indexer/search/transactions`)]).step.status, "FAIL");
  assert.equal(verdict([started(4, FEE.step), refused(`${ORIGIN}/relay1/transaction/submit`)]).step.status, "FAIL");
  assert.equal(verdict([started(4, FEE.step), refused("")]).step.status, "FAIL");
  // A page error is never expected.
  const check = new ConsoleCheck();
  check.message(started(4, FEE.step));
  check.pageError(new Error("a made-up page error"));
  assert.match(check.step().detail, /case 4, step "a transaction one unit below the floor is refused with fee_too_low": Error: a made-up page error/);
  assert.equal(check.step().status, "FAIL");
});

test("a listed console error in another case or another step fails: the entry is tied to its case and its step", () => {
  const wrongCase = verdict([started(5, FEE.step), refused()]);
  assert.equal(wrongCase.step.status, "FAIL");
  assert.match(wrongCase.step.detail, new RegExp(`case 5, step "${FEE.step}": console: ${REFUSED_422.replace(/[()]/g, "\\$&")}`));
  // The right case, another step of it.
  assert.equal(verdict([started(4, "a transfer to one recipient with a memo"), refused()]).step.status, "FAIL");
  // The step of one entry with the case of another.
  assert.equal(verdict([started(10, FEE.step), refused()]).step.status, "FAIL");
  assert.equal(verdict([started(4, WITNESS.step), refused()]).step.status, "FAIL");
  // Before any step has started.
  const early = verdict([refused()]);
  assert.equal(early.step.status, "FAIL");
  assert.match(early.step.detail, /before any step/);
  // After the step ended and the next one started.
  assert.equal(verdict([started(4, FEE.step), started(4, "a later step"), refused()]).step.status, "FAIL");
});

test("a listed refusal more often than the step may produce it fails, and the one in its place still counts as expected", () => {
  const { step, check } = verdict([started(11, VOTE.step), refused(), refused()]);
  assert.equal(step.status, "FAIL");
  assert.equal(check.expected.length, 1);
  assert.equal(check.unexpected.length, 1);
  assert.match(step.detail, /occurrence 2; the step may produce 1/);
});

test("one unexpected error among expected ones fails the run, and the report names them all", () => {
  const messages = [started(4, FEE.step), refused(), started(5, "registers a name")];
  for (let index = 0; index < 12; index += 1) {
    messages.push(message("error", `a made-up console error ${index}`, ""));
  }
  const { step } = verdict(messages);
  assert.equal(step.status, "FAIL");
  assert.match(step.detail, /^12 error\(s\) not expected by their case: /);
  assert.match(step.detail, /a made-up console error 9/);
  assert.doesNotMatch(step.detail, /a made-up console error 10/);
  assert.match(step.detail, /; and 2 more$/);
});

test("the signing worker's probe is counted apart, and an ordinary message of a worker is not that", () => {
  const worker = { url: () => `${ORIGIN}/sandboxed/test/e2e/signer-worker.js` };
  const probe = (entry) => entry.worker()?.url().endsWith("/sandboxed/test/e2e/signer-worker.js") && /Content Security Policy/.test(entry.text());
  const refusedProbe = message("error", "Refused to connect because it violates the Content Security Policy", `${ORIGIN}/relay/network/list`, worker);
  const counted = verdict([started(13, "a step"), refusedProbe], { probe });
  assert.equal(counted.step.status, "PASS");
  assert.equal(counted.check.probes.length, 1);
  const other = verdict([started(13, "a step"), message("error", "another error of the worker", "", worker)], { probe });
  assert.equal(other.step.status, "FAIL");
  assert.equal(other.check.probes.length, 0);
});

test("a marker is read only as a marker: a log that looks like one but is not changes nothing", () => {
  assert.deepEqual(ConsoleCheck.marker(STEP_MARKER + JSON.stringify([4, "a step"])), { case: 4, step: "a step" });
  for (const text of ["an ordinary line", STEP_MARKER + "not json", STEP_MARKER + JSON.stringify(["4", "a step"]), STEP_MARKER + JSON.stringify([4])]) {
    assert.equal(ConsoleCheck.marker(text), undefined, text);
  }
  const { step } = verdict([started(4, FEE.step), message("log", STEP_MARKER + "not json"), refused()]);
  assert.equal(step.status, "PASS", "the step stays the one of the last real marker");
});

test("the page can load the marker's name: the run's server serves the check's file as a script", async () => {
  const web = await serveE2e(root);
  try {
    const answer = await fetch(`${web.url}/test/e2e/console-check.mjs`);
    assert.equal(answer.status, 200);
    assert.match(answer.headers.get("content-type") ?? "", /^text\/javascript/);
    assert.match(answer.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    assert.ok((await answer.text()).includes(`export const STEP_MARKER = ${JSON.stringify(STEP_MARKER)};`));
    const page = await (await fetch(`${web.url}/test/e2e/page.js`)).text();
    assert.ok(page.includes('import { STEP_MARKER } from "/test/e2e/console-check.mjs";'), "the page imports the marker from the check's file");
  } finally {
    await web.close();
  }
});
