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
