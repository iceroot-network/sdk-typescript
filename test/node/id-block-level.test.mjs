// The indexer's history of an account lists the block's own entry (the producer's payout and the donations, `metadata.kind`
// `block`) next to the account's transactions. `isBlockLevel` tells it apart and `readActivity` reads every other entry of
// the page. The page is the shared devnet's real answer for a validator (public data only: addresses, hashes, heights,
// amounts), so the shapes are the indexer's own, not hand written.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import * as id from "../../dist/node/id.js";
import { root } from "./helpers.mjs";

const page = JSON.parse(readFileSync(join(root, "test", "fixtures", "block-level", "devnet-validator-history.json"), "utf8"));
const VALIDATOR = "tice1zrldj8fv3s6sfxzysp5v25rnnryv2u5hcug49zs727x2wknhth4sffgwhu";

test("a validator's history page holds the block's own entries and transactions, and each is told apart", () => {
  assert.equal(page.transactions.length, 25);
  const blockLevel = page.transactions.filter((row) => id.isBlockLevel(row.transaction));
  const others = page.transactions.filter((row) => !id.isBlockLevel(row.transaction));
  assert.ok(blockLevel.length >= 10 && others.length > 0);
  for (const row of blockLevel) {
    assert.deepEqual(Object.keys(row.transaction.metadata).sort(), ["kind", "position"]);
    // The identifier of a block's own entry is the block's, and it pays the validator once.
    assert.equal(row.transaction.transaction_identifier.hash, row.block_identifier.hash);
    assert.equal(row.transaction.operations.filter((op) => op.type === "REWARD" && op.account.address === VALIDATOR).length, 1);
    // It is not an account's transaction: reading it as one is refused, by name.
    assert.throws(() => id.readActivity(row.transaction), { name: "BadResponse", message: /block-level/ });
  }
  for (const row of others) {
    const activity = id.readActivity(row.transaction);
    assert.equal(activity.id, row.transaction.transaction_identifier.hash);
    assert.notEqual(activity.sender, "");
    assert.ok(activity.fee > 0n);
  }
});

test("a loop that skips the block's own entries, as the documentation shows, reads the whole page", () => {
  const read = [];
  for (const row of page.transactions) {
    if (id.isBlockLevel(row.transaction)) continue;
    read.push(id.readActivity(row.transaction));
  }
  assert.equal(read.length, page.transactions.filter((row) => !id.isBlockLevel(row.transaction)).length);
  assert.ok(read.some((activity) => activity.kind === "transfer" || activity.typeName === "TRANSFER"));
});

test("an amount whose currency does not name its asset is refused, not read as ROOT", () => {
  const { views } = JSON.parse(readFileSync(join(root, "test", "fixtures", "alltx", "views.json"), "utf8"));
  const ROOT = "0".repeat(64);
  const seen = new Set();
  for (const row of Object.values(views)) {
    const view = row.transaction ?? row;
    if (id.isBlockLevel(view)) continue;
    id.readActivity(view);
    view.operations.forEach((operation, index) => {
      if (!operation.amount) return;
      seen.add(operation.amount.currency.metadata.asset_id === ROOT ? "ROOT" : "another asset");
      for (const change of [
        (currency) => delete currency.metadata,
        (currency) => (currency.metadata = null),
        (currency) => delete currency.metadata.asset_id,
        (currency) => (currency.metadata.asset_id = 7),
      ]) {
        const broken = structuredClone(view);
        change(broken.operations[index].amount.currency);
        assert.throws(() => id.readActivity(broken), { code: "BadResponse" });
      }
    });
  }
  assert.deepEqual([...seen].sort(), ["ROOT", "another asset"]);
});

const history = (name) => JSON.parse(readFileSync(join(root, "test", "fixtures", "v2", "sealed-v1", name + ".json"), "utf8"));

function compareActivities(view, original) {
  assert.equal(view.transaction_identifier.hash, original.transaction_identifier.hash);
  if (id.isBlockLevel(original)) {
    assert.deepEqual(view, original);
    assert.throws(() => id.readActivity(view), /block-level/);
    return;
  }
  const { of, size, witnessStatus, ...activity } = id.readActivity(view);
  const { of: before, size: oldSize, witnessStatus: oldStatus, ...expected } = id.readActivity(original);
  assert.deepEqual(activity, expected);
  for (const address of [activity.sender, ...activity.counterparties]) assert.deepEqual(of(address), before(address));
  assert.equal(oldStatus, "full");
  assert.equal(witnessStatus, view.metadata.witness_status);
  assert.equal(activity.witnessDigest, original.metadata.witness_digest);
  assert.equal(activity.carriedKey, original.metadata.carried_key);
  assert.equal(view.metadata.unsigned, original.metadata.unsigned);
  if (witnessStatus === "sealed") {
    assert.equal(view.metadata.witness, undefined);
    assert.equal(view.metadata.raw, undefined);
    assert.equal(size, view.metadata.size === undefined ? null : oldSize);
    assert.throws(() => id.IdTransaction.decode(view), id.SealedTransaction);
  } else {
    assert.deepEqual(view, original);
    assert.equal(size, oldSize);
  }
}

test("history retains the block credit and every account effect, including the full second-key registration", () => {
  for (const [name, before] of [["block.sealed", "block.full-negotiated"], ["block.mixed", "block.mixed-full"]]) {
    const rows = history(name).block.transactions;
    const full = history(before).block.transactions;
    assert.equal(rows.length, full.length);
    rows.forEach((view, i) => compareActivities(view, full[i]));
  }
  const rows = history("search.mixed").transactions;
  const full = history("search.full-negotiated").transactions;
  assert.equal(rows.length, full.length);
  rows.forEach(({ transaction }, i) => compareActivities(transaction, full[i].transaction));
  const activities = rows.map(({ transaction }) => id.readActivity(transaction));
  assert.deepEqual(activities.map((a) => a.witnessStatus), ["sealed", "full", "sealed", "sealed"]);
  assert.equal(activities[1].typeName, "SECOND_KEY_REGISTER");
  assert.deepEqual(activities.map((a) => a.size), [null, full[1].transaction.metadata.size, null, full[3].transaction.metadata.size]);
  assert.ok(activities[3].carriedKey);
  const invalid = full[1].transaction;
  delete invalid.metadata.size;
  assert.throws(() => id.readActivity(invalid), { code: "BadResponse" });
});

test("a double-sign record is in the history of the validator it accuses, though it changes no balance", () => {
  const view = JSON.parse(readFileSync(join(root, "test", "fixtures", "v2", "block-transaction.evidence.answer.json"), "utf8")).transaction;
  const accused = view.metadata.body.object.accused;
  const activity = id.readActivity(view);
  assert.equal(activity.typeName, "EVIDENCE");
  assert.deepEqual(activity.changes, []);
  assert.deepEqual(activity.counterparties, [accused]);
  assert.deepEqual(activity.of(accused), { role: "counterparty", net: [] });
  assert.equal(activity.of(VALIDATOR), undefined);
});
