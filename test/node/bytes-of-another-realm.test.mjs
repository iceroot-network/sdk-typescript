// A `Uint8Array` made in another realm (a frame, another window; here a context of node:vm) is no
// instance of this realm's class. The package takes it as any other, and overwrites a secret in it.

import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";

import * as id from "../../dist/node/id.js";
import * as sdk from "../../dist/node/index.js";
import * as keystore from "../../dist/node/keystore.js";

const { profiles } = sdk;
const PHRASE = "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal will";
const profile = profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });
const realm = vm.createContext({});
/** The bytes of `from` in an array of the other realm. */
const foreign = (from) => {
  const array = vm.runInContext(`new Uint8Array(${from.length})`, realm);
  array.set(from);
  return array;
};
const text = (value) => foreign(new TextEncoder().encode(value));
const wiped = (array) => array.every((byte) => byte === 0);

test("a seed and a phrase of another realm make the same key and are wiped", () => {
  const seed = foreign(new Uint8Array(32).fill(7));
  assert.equal(seed instanceof Uint8Array, false);
  assert.equal(id.IdKey.fromSeed(seed).publicKey, id.IdKey.fromSeed(new Uint8Array(32).fill(7)).publicKey);
  assert.ok(wiped(seed));

  const phrase = text(PHRASE);
  assert.equal(id.IdKey.fromPhrase(phrase, profile).publicKey, id.IdKey.fromPhrase(PHRASE, profile).publicKey);
  assert.ok(wiped(phrase));
});

test("a secret of another realm is wiped also when the call is refused", () => {
  const short = foreign(new Uint8Array(31).fill(7));
  assert.throws(() => id.IdKey.fromSeed(short), { code: "InvalidSeed" });
  assert.ok(wiped(short));
  const words = text("legal winner thank year");
  assert.throws(() => id.IdKey.fromPhrase(words, profile));
  assert.ok(wiped(words));
  const phrase = text(PHRASE);
  assert.throws(() => id.IdKey.fromPhrase(phrase, profile, { account: -1 }));
  assert.ok(wiped(phrase));
  const [secret, password] = [text("not a phrase"), text("a password")];
  assert.throws(() => keystore.encrypt(secret, password, "web"));
  assert.ok(wiped(secret) && wiped(password));
});

test("bytes of another realm are read as a transaction", () => {
  for (const bytes of [new Uint8Array([1, 2, 3]), foreign(new Uint8Array([1, 2, 3]))]) {
    assert.throws(() => id.IdTransaction.decode(bytes), { code: "DecodeRefused" });
  }
});

test("an object that only says that it is a Uint8Array is refused as any other", () => {
  const lookalike = { [Symbol.toStringTag]: "Uint8Array", length: 32 };
  for (const value of [lookalike, new Uint16Array(32), new DataView(new ArrayBuffer(32)), new ArrayBuffer(32), Array(32).fill(7), 7, null, undefined]) {
    assert.throws(() => id.IdKey.fromSeed(value), { code: "InvalidArgument" });
    assert.throws(() => id.IdKey.fromPhrase(value, profile), { code: "InvalidArgument" });
  }
});
