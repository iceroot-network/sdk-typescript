// A swap view without a non-empty offer_id must fail with BadResponse rather than coercing to "".

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import * as id from "../../dist/node/id.js";
import * as sdk from "../../dist/node/index.js";
import { root } from "./helpers.mjs";

const { views } = JSON.parse(readFileSync(join(root, "test", "fixtures", "alltx", "views.json"), "utf8"));

test("readActivity rejects missing, empty, or non-string swap offer_id with BadResponse", () => {
  const validSwap = views.swap.transaction ?? views.swap;
  const activity = id.readActivity(validSwap);
  assert.equal(activity.detail?.kind, "swap");
  assert.equal(activity.detail.offer.id, validSwap.metadata.body.offer_id);

  for (const mutation of [
    (body) => {
      delete body.offer_id;
    },
    (body) => {
      body.offer_id = undefined;
    },
    (body) => {
      body.offer_id = null;
    },
    (body) => {
      body.offer_id = "";
    },
    (body) => {
      body.offer_id = "not-64-hex";
    },
    (body) => {
      body.offer_id = 123;
    },
    (body) => {
      body.offer_id = { hash: validSwap.metadata.body.offer_id };
    },
  ]) {
    const broken = structuredClone(validSwap);
    mutation(broken.metadata.body);
    assert.throws(
      () => id.readActivity(broken),
      (error) => error instanceof sdk.BadResponse && error.code === "BadResponse",
    );
  }
});
