// A live check of every user transaction type of the asset release against a devnet that turns the
// release on (docs/devnet.md, "The asset release"). It builds, signs and submits each type with the
// built package, waits for each to be taken, reads the history back with `readActivity`, and checks
// the refusals that need a chain. It needs the fixture accounts 0, 1 and 2 of the development
// genesis (the fixture phrase), and about twenty minutes on a fresh devnet: the refund of a hash
// lock waits for finality, and a time lock for the round to end.
//
//   ICEROOT_LIVE_RELAY=http://127.0.0.1:4003/api ICEROOT_LIVE_GENESIS_HASH=<hash> \
//     node test/live/asset-release.mjs
//
// ICEROOT_LIVE_BUILD=web runs the same steps with the browser's build of the package (dist/web, its
// modules loaded from their bytes): every type of the release and no validator function. The default,
// `node`, is the Node build, which also builds the validator's operations.
//
// It uses keys of the fixture phrase from index 100 on for the second key, the rotation and the
// multisig members (a fixture key below that may already be a validator's). Run it once per
// devnet: it creates an asset with the symbol TSTX. It prints one line per step and exits 1 if a
// step fails. Nothing secret is printed.

import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Classifies a single-transaction `/transaction/submit` answer for `txId`. */
export function submitVerdict(answer, txId) {
  if (answer.accepted.some((entry) => entry.hash === txId)) return { kind: "sent" };
  const excess = answer.excess.find((entry) => entry.transaction_identifier.hash === txId);
  if (excess) return { kind: "refused", detail: JSON.stringify(excess) };
  const invalid = answer.invalid.find((entry) => entry.index === 0);
  if (!invalid) return { kind: "unknown", detail: `no verdict for ${txId}` };
  const refusal = invalid.error.details?.refusal;
  const hash = invalid.transaction_identifier?.hash;
  if (refusal === "already_in_pool" || refusal === "already_confirmed") {
    return hash === txId ? { kind: "sent" } : { kind: "unknown", detail: `${refusal} without matching transaction id` };
  }
  if (hash === undefined || hash === txId) {
    return { kind: "refused", detail: JSON.stringify(invalid.error.details ?? invalid.error) };
  }
  return { kind: "unknown", detail: `verdict named another transaction (${hash})` };
}

function isMain() {
  if (process.argv[1] === undefined) return false;
  try {
    return pathToFileURL(realpathSync(resolve(process.argv[1]))).href === import.meta.url;
  } catch {
    return pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
  }
}

async function main() {
const BUILD = process.env["ICEROOT_LIVE_BUILD"] ?? "node";
if (BUILD !== "node" && BUILD !== "web") {
  console.error("asset-release: ICEROOT_LIVE_BUILD is node or web");
  process.exit(2);
}
const sdk = await import(`../../dist/${BUILD}/index.js`);
const id = await import(`../../dist/${BUILD}/id.js`);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const URL_ = process.env["ICEROOT_LIVE_RELAY"] ?? "http://127.0.0.1:4003/api";
const GENESIS = process.env["ICEROOT_LIVE_GENESIS_HASH"];
if (GENESIS === undefined) {
  console.error("asset-release: set ICEROOT_LIVE_GENESIS_HASH to the devnet's genesis hash");
  process.exit(2);
}
const PHRASE = readFileSync(process.env["ICEROOT_LIVE_PHRASE_FILE"] ?? join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-phrase.txt"), "utf8").trim();
const HRP = "tice";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const note = (ok, label, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail === "" ? "" : ` ${detail}`}`);
  if (!ok) failures.push(label);
};

if (BUILD === "web") {
  await sdk.init(readFileSync(join(root, "dist", "web", "iceroot_sdk_bg.wasm")));
  await id.initId(readFileSync(join(root, "dist", "web", "iceroot_sdk_id_bg.wasm")));
}
console.log(`asset-release: the ${BUILD} build`);

const profile = sdk.profiles.idDevnet({ relays: [URL_], chainId: "27668", genesisHash: GENESIS });
const relay = await id.IdRelay.connect(profile, URL_);
const cfg = relay.configuration;
const chain = id.IdChain.load(profile, { name: cfg.network, chainId: cfg.chain_id, hrp: cfg.hrp, genesisHash: cfg.genesis_hash, epoch: cfg.epoch, token: cfg.token, slip44: 1 });
const capabilities = await relay.capabilities();
note(["assets", "time-locks", "htlc", "swaps"].every((name) => capabilities.has(name)), "the relay's milestone turns the release on");

const keyAt = (index) => id.IdKey.fromPhrase(PHRASE, profile, { index });
const [alice, bob, carol] = [keyAt(0), keyAt(1), keyAt(2)];
const [A, B, C] = [alice, bob, carol].map((key) => key.address(HRP));
const tip = async () => BigInt((await relay.request("networkStatus")).current_block_identifier.index);
const finalized = async () => Number((await relay.finalityStatus()).finalized_height);
const slotNow = () => Math.floor((Date.now() / 1000 - cfg.epoch_unix) / 8);

async function builderFor(address, options = {}) {
  const details = await relay.request("accountDetails", { address });
  const fees = id.FeeSchedule.fromNextBlockFees(await relay.request("networkFees", {}));
  // After the last transaction of the account that this node holds, also one that still waits for a block.
  return id.IdBuilder.create(chain, fees, address, BigInt(details.mempool_nonce) + 1n, options).withRelayMilestone(relay.session);
}

/** Signs, submits and waits until the account's confirmed nonce has taken the transaction. */
async function send(label, draft, signers, address) {
  const before = BigInt((await relay.request("accountDetails", { address })).nonce);
  const preview = draft.preview(HRP, Array.isArray(signers) ? signers[0][1] : signers);
  const transaction = draft.sign(signers);
  let answer;
  let unclear; // set while nobody has said whether the node holds the transaction
  try {
    answer = await relay.request("submit", { transactions: [transaction.hex] });
  } catch (error) {
    const clear =
      error?.code === "RateLimited" ||
      (error?.code === "Node" && typeof error.details?.status === "number" && error.details.status >= 400 && error.details.status < 500);
    if (clear) {
      note(false, label, `${error.code}: ${error.message}`);
      return undefined;
    }
    unclear = `${error?.message ?? error}`;
  }
  if (answer !== undefined) {
    const verdict = submitVerdict(answer, transaction.id);
    if (verdict.kind === "refused") {
      note(false, label, verdict.detail);
      return undefined;
    }
    if (verdict.kind === "unknown") unclear = verdict.detail;
  }
  // An unclear answer is waited for too, and a read that fails now says nothing about the transaction.
  let unread;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    let nonce;
    try {
      nonce = BigInt((await relay.request("accountDetails", { address })).nonce);
      unread = undefined;
    } catch (error) {
      unread = `${error?.message ?? error}`;
      continue;
    }
    if (nonce > before) {
      note(true, label, `${preview.detail?.kind ?? preview.kind} ${transaction.id.slice(0, 12)}`);
      return transaction;
    }
  }
  const why = unclear ?? unread;
  note(false, label, why === undefined ? `${transaction.id} not taken in 120 seconds` : `outcome unknown (the node may have taken ${transaction.id}): ${why}`);
  return undefined;
}

async function refused(label, fn, problem) {
  try {
    await fn();
    note(false, label, "was not refused");
  } catch (error) {
    note(error.code === "BuildRefused" && error.details.problem === problem, label, `${error.code}/${error.details?.problem}`);
  }
}

// ---- assets ------------------------------------------------------------------------------------
let b = await builderFor(A);
const create = b.assetCreate({ name: "Test Coin", symbol: "TSTX", decimals: 6, supply: 1_000_000_000n, distribution: [{ address: B, amount: 50_000_000n }] });
const asset = create.createdAsset;
await send("ASSET_CREATE", create, alice, A);
const listed = await relay.request("assetList", { creator: A });
note(listed.assets.some((entry) => entry.currency.metadata.asset_id === asset), "the created asset is listed under the id the draft named");

// A hash lock that expires early enough to be final when the run ends (lock 1 is claimed, lock 2 refunded).
const secret1 = id.IdHtlc.newSecret();
const secret2 = id.IdHtlc.newSecret();
const base = Number(await tip());
await refused("a hash lock that expires too soon is refused before it is built", async () => (await builderFor(A)).checkHtlcExpiry((await tip()) + 1n, base + 2), "htlc-expiry-too-soon");
b = await builderFor(A);
const lock1 = b.htlcLock(asset, { recipient: B, amount: 1_000_000n, hashLock: id.IdHtlc.hashLock(secret1), expiryHeight: base + 40 });
await send("HTLC_LOCK (to be claimed)", lock1, alice, A);
b = await builderFor(A);
const lock2 = b.htlcLock(asset, { recipient: C, amount: 500_000n, hashLock: id.IdHtlc.hashLock(secret2), expiryHeight: base + 40 });
await send("HTLC_LOCK (to be refunded)", lock2, alice, A);
note(lock1.escrowIds[0] === lock1.id, "a hash lock's id is its transaction id");
const outgoing = (await relay.request("accountLocks", { address: A, role: "sender" })).locks;
note(outgoing.filter((lock) => lock.kind === "htlc").length === 2, "the outgoing hash locks are listed");

b = await builderFor(B);
await send("HTLC_CLAIM", b.htlcClaim(asset, lock1.escrowIds[0], secret1), bob, B);

b = await builderFor(A);
await send("TRANSFER (asset)", b.transferAsset(asset, [{ address: B, amount: 1_000_000n }, { address: C, amount: 2_000_000n }]), alice, A);
b = await builderFor(A);
await send("ASSET_METADATA_UPDATE", b.assetMetadataUpdate(asset, { uri: "https://example.com/tstx.json", contentHash: "ab".repeat(32) }), alice, A);

// The time lock: the unlock slot must lie after the round of the node's clock.
const seats = Number((await relay.request("networkStatus")).metadata.seats);
const unlock = slotNow() + seats + 3;
b = await builderFor(A);
const timeLock = b.timeLockTransfer(asset, [{ address: C, amount: 3_000_000n, unlockSlot: unlock }, { address: B, amount: 1_000_000n, unlockSlot: unlock + 2 }]);
await refused("a time-locked entry below the minimum is refused", async () => (await builderFor(A)).checkTimeLockMinimum(6, [{ address: B, amount: 1n, unlockSlot: unlock }]), "time-lock-entry-below-minimum");
await send("TIME_LOCK_TRANSFER", timeLock, alice, A);
const incoming = (await relay.request("accountLocks", { address: C, role: "recipient" })).locks;
note(incoming.some((lock) => lock.lock_id === timeLock.escrowIds[0] && lock.kind === "time-lock" && !lock.claimable_now), "the incoming time lock is listed, not yet claimable");

// ---- authority, burn, exit -----------------------------------------------------------------------
b = await builderFor(A);
await send("AUTHORITY_PROPOSE", b.authorityPropose(asset, B), alice, A);
b = await builderFor(A);
await send("AUTHORITY_CANCEL", b.authorityCancel(asset), alice, A);
b = await builderFor(A);
await send("AUTHORITY_PROPOSE (again)", b.authorityPropose(asset, B), alice, A);
b = await builderFor(B);
await send("AUTHORITY_ACCEPT", b.authorityAccept(asset), bob, B);
b = await builderFor(B);
await send("AUTHORITY_RENOUNCE", b.authorityRenounce(asset), bob, B);
b = await builderFor(A);
await send("BURN (asset)", b.burnAsset(asset, 500_000n), alice, A);
b = await builderFor(A);
await send("BURN (ROOT)", b.burn(10n ** 17n), alice, A);
// The documented name of ROOT is the ROOT burn, and a burn under the network's minimum is refused before it is signed.
b = await builderFor(A);
await send("BURN (ROOT by its name)", b.burnAsset("ROOT", 10n ** 17n), alice, A);
await refused("a burn of ROOT under the network's minimum is refused", async () => (await builderFor(A)).burnAsset("ROOT", 1n), "burn-below-minimum");
await refused("an exit without a memo is refused", async () => (await builderFor(A)).assetExit(asset, 100_000n), "exit-needs-memo");
await refused("an exit with a memo of blanks is refused", async () => (await builderFor(A, { memo: "   " })).assetExit(asset, 100_000n), "exit-needs-memo");
b = await builderFor(A, { memo: "eth:0x00000000000000000000000000000000000000aa" });
await send("ASSET_EXIT", b.assetExit(asset, 100_000n), alice, A);

// ---- a swap ---------------------------------------------------------------------------------------
const makerDetails = await relay.request("accountDetails", { address: A });
const makerFacts = id.signingFacts(makerDetails, [], id.FeeSchedule.fromNextBlockFees(await relay.request("networkFees", {})), "swap", 6000, 1);
note(makerFacts.confirmedNonce === BigInt(makerDetails.nonce) && makerFacts.nonce === makerFacts.confirmedNonce + 1n, "the signing facts name the confirmed nonce, which an offer names", `${makerFacts.confirmedNonce}`);
const offer = id.IdOffer.create(chain, { maker: A, give: { asset, amount: 2_000_000n }, want: { asset: id.ROOT_ASSET_ID, amount: 10n ** 18n }, expiryHeight: Number(await tip()) + 500, makerNonce: makerFacts.confirmedNonce });
const file = offer.sign(alice).toFile();
const taken = id.IdSignedOffer.fromFile(chain, file);
b = await builderFor(B);
await send("SWAP", b.swap(taken), bob, B);

// ---- keys: a second key, a rotation, a multisig account ----------------------------------------------
const second = keyAt(100);
b = await builderFor(B);
await send("SECOND_KEY_REGISTER", b.secondKeyRegister(b.prove("second", second)), bob, B);
let plan = id.planSigners(await relay.request("accountDetails", { address: B }), HRP, [bob, second]);
note(plan.state === "key_and_second" && plan.signers.length === 2, "planSigners: an account with a second key signs with both");
const rotated = keyAt(101);
b = await builderFor(B, plan.options);
await send("KEY_ROTATE", b.keyRotate("account", b.prove("account", rotated)), plan.signers, B);
plan = id.planSigners(await relay.request("accountDetails", { address: B }), HRP, [rotated, second]);
note(plan.address === B, "planSigners: the sender stays the account's address after a rotation");
b = await builderFor(B, plan.options);
await send("TRANSFER (rotated account, both keys)", b.transfer([{ address: A, amount: 10n ** 15n }]), plan.signers, B);

const members = [keyAt(102), keyAt(103), keyAt(104)];
b = await builderFor(A);
await send("MULTISIG_REGISTER", b.multisigRegister(2, members.map((key) => key.publicKey)), alice, A);
const multisig = id.planSigners(await relay.request("accountDetails", { address: A }), HRP, members);
b = await builderFor(A, multisig.options);
await send("TRANSFER (2 of 3 multisig)", b.transfer([{ address: C, amount: 10n ** 15n }]), multisig.signers, A);
await refused("a multisig account with one key held is refused", async () => id.planSigners(await relay.request("accountDetails", { address: A }), HRP, [members[0]]), "missing-signers");

// ---- the validator's operations are the Node build's, and no browser build has them ------------------
{
  const names = ["shareDeclare", "validatorRegister", "validatorUpdate", "validatorResign"];
  const probe = await builderFor(A);
  if (BUILD === "web") {
    note(names.every((name) => probe[name] === undefined), "the browser's build has no validator builder");
  } else {
    note(names.every((name) => typeof probe[name] === "function"), "the Node build has the validator's builders");
    note(probe.validatorResign("temporary").summary.kind === "validator-resign", "VALIDATOR_RESIGN is built (not sent: the devnet's validators stay)");
  }
}

// ---- what waits: the time lock's slot and the finality of the hash locks' expiry -------------------------
while (slotNow() < unlock + 4) await sleep(5000);
b = await builderFor(C);
await send("TIME_LOCK_CLAIM", b.timeLockClaim(asset, [timeLock.escrowIds[0]]), carol, C);
const expiry = base + 40;
for (let i = 0; i < 100 && (await finalized()) < expiry; i++) await sleep(10_000);
note((await finalized()) >= expiry, "the hash lock's expiry is final", `finalized ${await finalized()}`);
b = await builderFor(A, multisig.options);
await send("HTLC_REFUND", b.htlcRefund(asset, lock2.escrowIds[0]), multisig.signers, A);

// ---- history ------------------------------------------------------------------------------------------
const kinds = new Set();
const last = Number(await tip());
for (let height = 2; height <= last; height++) {
  for (const view of (await relay.request("block", { block: { index: height } })).block.transactions) {
    if (id.isBlockLevel(view)) continue;
    const activity = id.readActivity(view);
    kinds.add(activity.detail?.kind ?? activity.kind);
  }
}
const wanted = ["asset-create", "transfer", "burn", "asset-metadata-update", "authority-propose", "authority-accept", "authority-cancel", "authority-renounce", "asset-exit", "time-lock-transfer", "time-lock-claim", "htlc-lock", "htlc-claim", "htlc-refund", "swap", "second-key-register", "key-rotate", "multisig-register"];
note(wanted.every((kind) => kinds.has(kind)), "the history reader names every type", wanted.filter((kind) => !kinds.has(kind)).join(" "));

for (const key of [alice, bob, carol, second, rotated, ...members]) key.release();
console.log(failures.length === 0 ? "asset-release: every step passed" : `asset-release: ${failures.length} steps failed`);
process.exit(failures.length === 0 ? 0 : 1);
}

if (isMain()) await main();
