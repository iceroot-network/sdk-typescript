/**
 * What a transaction of the IceRoot chain says, in plain values: the arguments of the builders of
 * the asset group, the readable form of every operation ({@link IdOperationDetail}) and the
 * reader of the history ({@link readActivity}), which turns the node's view of a transaction
 * (`blockTransaction`, `mempoolTransaction`, the transactions of the indexer's search) into its
 * kind, amounts, assets and counterparties.
 *
 * This file holds no state and calls no module: it reads text the node or the builders wrote.
 * Amounts are `bigint` base units of the asset they belong to, an asset is its id (64 lowercase hex
 * digits; ROOT is 64 zeros, {@link ROOT_ASSET_ID}) and every address is Bech32m text with the
 * prefix the answer was written with.
 *
 * @module
 */

import { BadResponse } from "./errors.js";
import { boundedDetails } from "./internal/error-text.js";
import type { Hex } from "./types.js";

/** The id of ROOT: 64 zeros. */
export const ROOT_ASSET_ID = "0".repeat(64);

// ---- the arguments of the builders -------------------------------------------------------------

/** How a validator leaves: for a time, for good, or by cancelling a temporary resignation. */
export type IdResignKind = "temporary" | "permanent" | "revoke";

/** The pointer an asset holds to its hosted document: where it is, and its SHA-256. */
export interface IdAssetMetadata {
  /** Where the document is hosted. */
  readonly uri: string;
  /** The SHA-256 of the document, 64 hex digits. */
  readonly contentHash: Hex;
}

/** One address and one amount, in the base units of the asset they belong to. */
export interface IdAmountTo {
  readonly address: string;
  readonly amount: bigint;
}

/** A new native asset. */
export interface IdNewAsset {
  /** The asset's name. */
  readonly name: string;
  /** The symbol: 1 to 12 characters of `A-Z` and `0-9`. */
  readonly symbol: string;
  /** The decimals, 0 to 18. */
  readonly decimals: number;
  /** The whole supply in base units, credited at the creation: the units not distributed stay with the creator. */
  readonly supply: bigint;
  /** The pointer to the asset's document, if it has one. */
  readonly metadata?: IdAssetMetadata | null;
  /** Units credited to other accounts at the creation, 0 to 256 entries. */
  readonly distribution?: readonly IdAmountTo[];
}

/** One entry of a time-locked transfer: held in escrow for `address` until the slot. */
export interface IdTimeLockEntry {
  readonly address: string;
  readonly amount: bigint;
  /** The slot after which the entry can be claimed: the seconds after the network's epoch divided by the block time. */
  readonly unlockSlot: number;
}

/** The terms of a hash time-locked transfer. */
export interface IdHtlcLockTerms {
  /** Who can claim the units with the secret. */
  readonly recipient: string;
  readonly amount: bigint;
  /** The SHA-256 of the secret, 64 hex digits ({@link IdHtlc.hashLock}). */
  readonly hashLock: Hex;
  /** The height from which the sender may take the units back. */
  readonly expiryHeight: number;
}

/** One side of a swap: an asset and an amount of it in base units. */
export interface IdOfferSide {
  /** The asset's id (64 hex digits; ROOT is 64 zeros). */
  readonly asset: string;
  readonly amount: bigint;
}

/** What a swap's maker offers and wants. */
export interface IdOfferTerms {
  /** The maker's address. */
  readonly maker: string;
  /** What the maker gives to the taker. */
  readonly give: IdOfferSide;
  /** What the maker gets from the taker. */
  readonly want: IdOfferSide;
  /** The offer holds below this height. */
  readonly expiryHeight: number;
  /**
   * The maker's **confirmed** nonce `N` (the `nonce` of the node's `accountDetails`, not the next
   * transaction's nonce `N + 1`): the offer executes only while the maker's nonce is still `N`, so
   * any transaction of the maker that confirms first cancels the offer.
   */
  readonly makerNonce: bigint | string;
}

/** What an offer says: the terms, its id and who signed. */
export interface IdOfferSummary {
  readonly id: Hex;
  readonly maker: string;
  readonly give: IdOfferSide;
  readonly want: IdOfferSide;
  readonly expiryHeight: number;
  readonly makerNonce: bigint;
  /** The members of the maker's account that signed. */
  readonly signers: readonly number[];
  /** Whether the offer carries the maker's public key (a maker with no key on chain yet). */
  readonly carriedKey: boolean;
}

/** What signing an offer commits the maker to. */
export interface IdOfferPreview {
  readonly kind: "offer";
  readonly id: Hex;
  readonly maker: string;
  readonly give: IdOfferSide;
  readonly want: IdOfferSide;
  readonly expiryHeight: number;
  readonly makerNonce: bigint;
}

// ---- the readable form of every operation --------------------------------------------------------

/**
 * One operation of a transaction in plain values. `kind` is the transaction's kind
 * ({@link IdOperationKind}); the other members are the fields a person reads before signing or
 * in a history. The same shapes come out of a draft's preview, a signed transaction's summary and
 * the node's view of a transaction in a block.
 */
export type IdOperationDetail =
  | { readonly kind: "transfer"; readonly asset: string; readonly outputs: readonly IdAmountTo[] }
  | { readonly kind: "burn"; readonly asset: string; readonly amount: bigint }
  | { readonly kind: "vote"; readonly entries: readonly { readonly validator: string; readonly basisPoints: number }[] }
  | { readonly kind: "name-register"; readonly name: string }
  | {
      readonly kind: "name-claim";
      readonly name: string;
      readonly holder: string;
      readonly holderNonce: bigint;
      readonly expiry: number;
    }
  | {
      readonly kind: "share-declare";
      readonly shareBasisPoints: number;
      readonly intervalDays: number;
      readonly payout: string;
    }
  | { readonly kind: "second-key-register"; readonly keyId: Hex }
  | { readonly kind: "key-rotate"; readonly target: "account" | "second"; readonly keyId: Hex }
  | { readonly kind: "multisig-register"; readonly threshold: number; readonly members: readonly Hex[] }
  | {
      readonly kind: "validator-register";
      /** The name registered with it, or `""` when the account already holds one. */
      readonly name: string;
      readonly consensusKeyId: Hex;
      readonly nodeKeyId: Hex;
    }
  | { readonly kind: "validator-update"; readonly slot: "consensus" | "node"; readonly keyId: Hex }
  | { readonly kind: "validator-resign"; readonly resign: IdResignKind }
  | {
      readonly kind: "asset-create";
      readonly name: string;
      readonly symbol: string;
      readonly decimals: number;
      readonly supply: bigint;
      readonly metadata: IdAssetMetadata | null;
      readonly distribution: readonly IdAmountTo[];
      /** The units the creator keeps: the supply less the distribution. */
      readonly creatorRemainder: bigint;
    }
  | { readonly kind: "asset-metadata-update"; readonly asset: string; readonly metadata: IdAssetMetadata | null }
  | { readonly kind: "authority-propose"; readonly asset: string; readonly holder: string }
  | { readonly kind: "authority-accept"; readonly asset: string }
  | { readonly kind: "authority-cancel"; readonly asset: string }
  | { readonly kind: "authority-renounce"; readonly asset: string }
  | { readonly kind: "asset-exit"; readonly asset: string; readonly amount: bigint }
  | {
      readonly kind: "time-lock-transfer";
      readonly asset: string;
      readonly entries: readonly IdTimeLockEntry[];
    }
  | { readonly kind: "time-lock-claim"; readonly asset: string; readonly lockIds: readonly Hex[] }
  | {
      readonly kind: "htlc-lock";
      readonly asset: string;
      readonly recipient: string;
      readonly amount: bigint;
      readonly hashLock: Hex;
      readonly expiryHeight: number;
    }
  | { readonly kind: "htlc-claim"; readonly asset: string; readonly lockId: Hex; readonly secret: Hex }
  | { readonly kind: "htlc-refund"; readonly asset: string; readonly lockId: Hex }
  | {
      readonly kind: "swap";
      /** The maker's offer the taker (the transaction's sender) accepts. */
      readonly offer: IdOfferSummaryOfSwap;
      /** The members of the maker's account whose signatures the offer carries. */
      readonly offerSigners: readonly number[];
      /** Whether the offer carries the maker's key. */
      readonly carriedMakerKey: boolean;
    };

/** The offer inside a swap, as a swap shows it. */
export interface IdOfferSummaryOfSwap {
  readonly id: Hex;
  readonly maker: string;
  readonly give: IdOfferSide;
  readonly want: IdOfferSide;
  readonly expiryHeight: number;
  readonly makerNonce: bigint;
}

type Fields = Readonly<Record<string, unknown>>;

function fail(what: string): never {
  const detail = `${what} does not have the shape of its type`;
  throw new BadResponse("the transaction does not have the expected shape", boundedDetails({ detail }));
}

function record(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(what);
  }
  return value as Fields;
}

function list(value: unknown, what: string): readonly unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : fail(what);
}

function text(value: unknown, what: string): string {
  return typeof value === "string" ? value : fail(what);
}

function whole(value: unknown, what: string): number {
  return typeof value === "number" && Number.isInteger(value) ? value : fail(what);
}

/** The largest amount: the node writes amounts as unsigned 128-bit decimal strings. */
const MAX_UNITS = 2n ** 128n - 1n;

/** An amount of a view. Its length is bounded before it becomes a number: the text is a node's. */
function units(value: unknown, what: string): bigint {
  const amount = typeof value === "string" && /^(0|[1-9][0-9]{0,38})$/.test(value) ? BigInt(value) : value;
  return typeof amount === "bigint" && amount >= 0n && amount <= MAX_UNITS ? amount : fail(what);
}

function pointer(value: unknown, what: string): IdAssetMetadata | null {
  if (value === null || value === undefined) {
    return null;
  }
  const fields = record(value, what);
  return {
    uri: text(fields["uri"], what),
    contentHash: text(fields["contentHash"] ?? fields["content_hash"], what),
  };
}

function side(value: unknown, assetKey: string, what: string): IdOfferSide {
  const fields = record(value, what);
  return { asset: text(fields[assetKey], what), amount: units(fields["amount"], what) };
}

function amountsTo(value: unknown, addressKey: string, what: string): IdAmountTo[] {
  return list(value, what).map((entry) => {
    const fields = record(entry, what);
    return { address: text(fields[addressKey], what), amount: units(fields["amount"], what) };
  });
}

/**
 * The readable form of the `operation` a draft's preview or a signed transaction's summary wrote
 * for a transaction of `kind` (the module's own JSON), or `null` where it wrote none.
 * @internal
 */
export function detailOfSummary(kind: string, operation: unknown): IdOperationDetail | null {
  if (operation === null || operation === undefined) {
    return null;
  }
  const what = `the ${kind} summary`;
  const f = record(operation, what);
  switch (kind) {
    case "transfer": {
      const outputs = amountsTo(f["outputs"], "address", what);
      return { kind, asset: typeof f["asset"] === "string" ? f["asset"] : ROOT_ASSET_ID, outputs };
    }
    case "burn":
      return {
        kind,
        asset: typeof f["asset"] === "string" ? f["asset"] : ROOT_ASSET_ID,
        amount: units(f["amount"], what),
      };
    case "vote":
      return {
        kind,
        entries: list(f["entries"], what).map((entry) => {
          const e = record(entry, what);
          return { validator: text(e["validator"], what), basisPoints: whole(e["basisPoints"], what) };
        }),
      };
    case "name-register":
      return { kind, name: text(f["name"], what) };
    case "name-claim":
      return {
        kind,
        name: text(f["name"], what),
        holder: text(f["holder"], what),
        holderNonce: units(f["holderNonce"], what),
        expiry: whole(f["expiry"], what),
      };
    case "share-declare":
      return {
        kind,
        shareBasisPoints: whole(f["shareBasisPoints"], what),
        intervalDays: whole(f["intervalDays"], what),
        payout: text(f["payout"], what),
      };
    case "second-key-register":
      return { kind, keyId: text(f["keyId"], what) };
    case "key-rotate":
      return { kind, target: f["target"] === "second" ? "second" : "account", keyId: text(f["newKeyId"], what) };
    case "multisig-register":
      return {
        kind,
        threshold: whole(f["threshold"], what),
        members: list(f["members"], what).map((member) => text(member, what)),
      };
    case "validator-register":
      return {
        kind,
        // `null` when the account already holds a name: the same empty name as in the node's view.
        name: f["name"] === null ? "" : text(f["name"], what),
        consensusKeyId: text(f["consensusKeyId"], what),
        nodeKeyId: text(f["nodeKeyId"], what),
      };
    case "validator-update":
      return { kind, slot: f["slot"] === "node" ? "node" : "consensus", keyId: text(f["keyId"], what) };
    case "validator-resign":
      return { kind, resign: resignKind(f["kind"], what) };
    case "asset-create": {
      return {
        kind,
        name: text(f["name"], what),
        symbol: text(f["symbol"], what),
        decimals: whole(f["decimals"], what),
        supply: units(f["supply"], what),
        metadata: pointer(f["metadata"], what),
        distribution: amountsTo(f["distribution"], "address", what),
        creatorRemainder: units(f["creatorRemainder"], what),
      };
    }
    case "asset-metadata-update":
      return { kind, asset: text(f["asset"], what), metadata: pointer(f["metadata"], what) };
    case "authority-propose":
      return { kind, asset: text(f["asset"], what), holder: text(f["holder"], what) };
    case "authority-accept":
    case "authority-cancel":
    case "authority-renounce":
      return { kind, asset: text(f["asset"], what) };
    case "asset-exit":
      return { kind, asset: text(f["asset"], what), amount: units(f["amount"], what) };
    case "time-lock-transfer":
      return {
        kind,
        asset: text(f["asset"], what),
        entries: list(f["entries"], what).map((entry) => {
          const e = record(entry, what);
          return {
            address: text(e["address"], what),
            amount: units(e["amount"], what),
            unlockSlot: whole(e["unlockSlot"], what),
          };
        }),
      };
    case "time-lock-claim":
      return {
        kind,
        asset: text(f["asset"], what),
        lockIds: list(f["ids"], what).map((id) => text(id, what)),
      };
    case "htlc-lock":
      return {
        kind,
        asset: text(f["asset"], what),
        recipient: text(f["recipient"], what),
        amount: units(f["amount"], what),
        hashLock: text(f["hashLock"], what),
        expiryHeight: whole(f["expiryHeight"], what),
      };
    case "htlc-claim":
      return { kind, asset: text(f["asset"], what), lockId: text(f["lockId"], what), secret: text(f["secret"], what) };
    case "htlc-refund":
      return { kind, asset: text(f["asset"], what), lockId: text(f["lockId"], what) };
    case "swap": {
      const offer = record(f["offer"], what);
      return {
        kind,
        offer: {
          id: text(offer["id"], what),
          maker: text(offer["maker"], what),
          give: side(offer["give"], "asset", what),
          want: side(offer["want"], "asset", what),
          expiryHeight: whole(offer["expiryHeight"], what),
          makerNonce: units(offer["makerNonce"], what),
        },
        offerSigners: list(f["offerSigners"], what).map((member) => whole(member, what)),
        carriedMakerKey: f["carriedMakerKey"] === true,
      };
    }
    default:
      return null;
  }
}

function resignKind(value: unknown, what: string): IdResignKind {
  return value === "temporary" || value === "permanent" || value === "revoke" ? value : fail(what);
}

/** The transaction kinds (lowercase, hyphenated) of the specification's type names. */
function kindOfTypeName(typeName: string): string {
  return typeName.toLowerCase().replaceAll("_", "-");
}

/**
 * The readable form of the `body` of a transaction as the node shows it (`metadata.body` of a
 * transaction in an answer of the node API, in the view form of the specification's section 6.2),
 * or `null` for a type this reader has no form for (`GENESIS_ISSUE`, `EVIDENCE`, a type a later
 * release adds). A body that does not have the shape of its type is a `BadResponse`.
 * @internal
 */
export function detailOfView(typeName: string, bodyValue: unknown): IdOperationDetail | null {
  const kind = kindOfTypeName(typeName);
  const what = `the body of a ${typeName}`;
  if (bodyValue === null || bodyValue === undefined) {
    return null;
  }
  const b = record(bodyValue, what);
  switch (kind) {
    case "transfer":
      return { kind, asset: text(b["asset_id"], what), outputs: amountsTo(b["outputs"], "recipient", what) };
    case "burn":
      return { kind, asset: text(b["asset_id"], what), amount: units(b["amount"], what) };
    case "vote":
      return {
        kind,
        entries: list(b["votes"], what).map((entry) => {
          const e = record(entry, what);
          return { validator: text(e["validator"], what), basisPoints: whole(e["basis_points"], what) };
        }),
      };
    case "name-register":
      return { kind, name: text(b["name"], what) };
    case "name-claim":
      return {
        kind,
        name: text(b["name"], what),
        holder: text(b["holder"], what),
        holderNonce: units(b["holder_nonce"], what),
        expiry: whole(b["expiry"], what),
      };
    case "share-declare":
      return {
        kind,
        shareBasisPoints: whole(b["share_basis_points"], what),
        intervalDays: whole(b["interval_days"], what),
        payout: text(b["payout"], what),
      };
    case "second-key-register":
      return { kind, keyId: text(b["key_id"], what) };
    case "key-rotate":
      return { kind, target: b["target"] === "second" ? "second" : "account", keyId: text(b["key_id"], what) };
    case "multisig-register":
      return {
        kind,
        threshold: whole(b["threshold"], what),
        members: list(b["members"], what).map((member) => text(record(member, what)["key_id"], what)),
      };
    case "validator-register": {
      const keys = list(b["keys"], what).map((key) => record(key, what));
      const keyOf = (role: number): Hex => {
        const found = keys.find((key) => key["role"] === role);
        return found === undefined ? fail(what) : text(found["key_id"], what);
      };
      return { kind, name: text(b["name"], what), consensusKeyId: keyOf(2), nodeKeyId: keyOf(3) };
    }
    case "validator-update":
      return { kind, slot: b["role"] === 3 ? "node" : "consensus", keyId: text(b["key_id"], what) };
    case "validator-resign":
      return { kind, resign: resignKind(b["kind"], what) };
    case "asset-create": {
      const supply = units(b["supply"], what);
      const distribution = amountsTo(b["distribution"], "recipient", what);
      const given = distribution.reduce((sum, entry) => sum + entry.amount, 0n);
      if (given > supply) {
        fail(what);
      }
      return {
        kind,
        name: text(b["name"], what),
        symbol: text(b["symbol"], what),
        decimals: whole(b["decimals"], what),
        supply,
        metadata: pointer(b["metadata"], what),
        distribution,
        creatorRemainder: supply - given,
      };
    }
    case "asset-metadata-update":
      return { kind, asset: text(b["asset_id"], what), metadata: pointer(b["metadata"], what) };
    case "authority-propose":
      return { kind, asset: text(b["asset_id"], what), holder: text(b["holder"], what) };
    case "authority-accept":
    case "authority-cancel":
    case "authority-renounce":
      return { kind, asset: text(b["asset_id"], what) };
    case "asset-exit":
      return { kind, asset: text(b["asset_id"], what), amount: units(b["amount"], what) };
    case "time-lock-transfer":
      return {
        kind,
        asset: text(b["asset_id"], what),
        entries: list(b["entries"], what).map((entry) => {
          const e = record(entry, what);
          return {
            address: text(e["recipient"], what),
            amount: units(e["amount"], what),
            unlockSlot: whole(e["unlock_slot"], what),
          };
        }),
      };
    case "time-lock-claim":
      return {
        kind,
        asset: text(b["asset_id"], what),
        lockIds: list(b["lock_ids"], what).map((id) => text(id, what)),
      };
    case "htlc-lock":
      return {
        kind,
        asset: text(b["asset_id"], what),
        recipient: text(b["recipient"], what),
        amount: units(b["amount"], what),
        hashLock: text(b["hash_lock"], what),
        expiryHeight: whole(b["expiry_height"], what),
      };
    case "htlc-claim":
      return {
        kind,
        asset: text(b["asset_id"], what),
        lockId: text(b["lock_id"], what),
        secret: text(b["secret"], what),
      };
    case "htlc-refund":
      return { kind, asset: text(b["asset_id"], what), lockId: text(b["lock_id"], what) };
    case "swap": {
      const witness = list(b["offer_witness"], what).map((entry) => record(entry, what));
      const offerId = text(b["offer_id"], what);
      if (!/^[0-9a-f]{64}$/.test(offerId)) {
        fail(what);
      }
      return {
        kind,
        offer: {
          id: offerId,
          maker: text(b["maker"], what),
          give: { asset: text(b["give_asset"], what), amount: units(b["give_amount"], what) },
          want: { asset: text(b["want_asset"], what), amount: units(b["want_amount"], what) },
          expiryHeight: whole(b["expiry_height"], what),
          makerNonce: units(b["maker_nonce"], what),
        },
        offerSigners: witness.map((entry) => whole(entry["member"], what)),
        carriedMakerKey: witness.some((entry) => typeof entry["key_id"] === "string"),
      };
    }
    default:
      return null;
  }
}

// ---- the history ----------------------------------------------------------------------------------

/** One change of one account's balance that a transaction made, as the node derives it. */
export interface IdBalanceChange {
  /** The operation's type: `TRANSFER`, `FEE`, `SWAP`, `HTLC_CLAIM`, ... */
  readonly type: string;
  readonly address: string;
  /** The asset's id (64 hex digits; ROOT is 64 zeros). */
  readonly asset: string;
  readonly symbol: string;
  readonly decimals: number;
  /** The signed change in base units of the asset. */
  readonly amount: bigint;
  /** The lock the operation opened or closed, for the lock operations. */
  readonly lockId?: Hex;
}

/** What one account got and gave in a transaction, from {@link IdActivity.of}. */
export interface IdAccountEffect {
  /** Why the account is in the transaction: it sent it, or it is named in it or credited by it. */
  readonly role: "sender" | "counterparty";
  /** The sum of the account's balance changes by asset (the fee is in ROOT's), in base units; zeros are left out. */
  readonly net: readonly { readonly asset: string; readonly symbol: string; readonly decimals: number; readonly amount: bigint }[];
}

/** A transaction in a history: its kind, who and what it concerns, and what it did to balances. */
export interface IdActivity {
  /** The transaction id. */
  readonly id: Hex;
  /** The kind in the form of {@link IdOperationDetail.kind} (`transfer`, `time-lock-claim`, ...), or the lower-cased type name of a type this reader does not know. */
  readonly kind: string;
  /** The specification's type name, `TIME_LOCK_CLAIM`. */
  readonly typeName: string;
  /** The index in its block; absent in the pool. */
  readonly position?: number;
  readonly sender: string;
  readonly nonce: bigint;
  /** The fee in base units of ROOT. */
  readonly fee: bigint;
  /** The memo, which an application shows escaped and never interprets. */
  readonly memo: string;
  /** Original byte length, or `null` when sealing leaves it unknown. */
  readonly size: number | null;
  /** Present only when the server supplied history v1. */
  readonly witnessStatus?: "sealed" | "full";
  readonly witnessDigest?: Hex;
  /** The public key carried by a first send, when available. */
  readonly carriedKey?: Hex;
  /** The blocks on top of the transaction's, itself included; absent in the pool. */
  readonly confirmations?: number;
  /** Whether the block is final, on a network that enforces finality; absent otherwise. */
  readonly finalized?: boolean;
  /** The operation in plain values; `null` for a type without a reader (`GENESIS_ISSUE`, `EVIDENCE`). */
  readonly detail: IdOperationDetail | null;
  /** The balance changes the node derives from the transaction, in the node's order. */
  readonly changes: readonly IdBalanceChange[];
  /** The addresses other than the sender that the transaction names or credits, in order of first appearance. */
  readonly counterparties: readonly string[];
  /** What `address` got and gave, or `undefined` if the address has nothing to do with the transaction. */
  of(address: string): IdAccountEffect | undefined;
}

function addressesOf(detail: IdOperationDetail | null): string[] {
  if (detail === null) {
    return [];
  }
  switch (detail.kind) {
    case "transfer":
      return detail.outputs.map((output) => output.address);
    case "name-claim":
      return [detail.holder];
    case "share-declare":
      return [detail.payout];
    case "asset-create":
      return detail.distribution.map((entry) => entry.address);
    case "authority-propose":
      return [detail.holder];
    case "time-lock-transfer":
      return detail.entries.map((entry) => entry.address);
    case "htlc-lock":
      return [detail.recipient];
    case "swap":
      return [detail.offer.maker];
    default:
      return [];
  }
}

function changesOf(operations: unknown): IdBalanceChange[] {
  const changes: IdBalanceChange[] = [];
  for (const operation of list(operations, "the operations of a transaction")) {
    const o = record(operation, "an operation");
    const amount = o["amount"];
    if (amount === undefined || amount === null) {
      continue;
    }
    const a = record(amount, "an amount");
    const currency = record(a["currency"], "a currency");
    // Every currency names its asset, ROOT as well: one without an id is not taken for ROOT.
    const metadata = record(currency["metadata"], "a currency");
    const extra = o["metadata"] === undefined || o["metadata"] === null ? undefined : record(o["metadata"], "an operation");
    const value = text(a["value"], "an amount");
    const debit = value.startsWith("-");
    const size = units(debit ? value.slice(1) : value, "an amount");
    const change: IdBalanceChange = {
      type: text(o["type"], "an operation"),
      address: text(record(o["account"], "an account")["address"], "an account"),
      asset: text(metadata["asset_id"], "a currency"),
      symbol: text(currency["symbol"], "a currency"),
      decimals: whole(currency["decimals"], "a currency"),
      amount: debit ? -size : size,
      ...(extra !== undefined && typeof extra["lock_id"] === "string" ? { lockId: extra["lock_id"] } : {}),
    };
    changes.push(change);
  }
  return changes;
}

/** The accounts the node's operations are on, also of an operation without an amount (`EVIDENCE`: the accused validator). */
function accountsOf(operations: unknown): string[] {
  return list(operations, "the operations of a transaction").map((operation) =>
    text(record(record(operation, "an operation")["account"], "an account")["address"], "an account"),
  );
}

/**
 * Reads a transaction as the node shows it: an element of a block's `transactions`, the
 * `transaction` of a `blockTransaction` or `mempoolTransaction` answer, or the `transaction` of a
 * row of the indexer's `searchTransactions`. The balance changes, the sender, the fee, the memo
 * and the typed fields of the operation come out in plain values.
 *
 * The block-level transaction (rewards and protocol-level funding, `metadata.kind` `block`) has no sender and
 * no type: reading it is a `BadResponse`; skip it with {@link isBlockLevel}.
 */
export function readActivity(view: unknown): IdActivity {
  const v = record(view, "a transaction");
  const identifier = record(v["transaction_identifier"], "a transaction");
  const metadata = record(v["metadata"], "a transaction's metadata");
  if (metadata["kind"] !== "transaction") {
    throw new BadResponse("a block-level transaction is not an account's transaction");
  }
  const witnessStatus = metadata["witness_status"];
  if (witnessStatus !== undefined && witnessStatus !== "sealed" && witnessStatus !== "full") {
    fail("a transaction's witness status");
  }
  if (witnessStatus === "sealed" && (metadata["witness"] !== undefined || metadata["raw"] !== undefined)) {
    fail("a sealed transaction");
  }
  const typeName = text(metadata["type_name"], "a transaction");
  const sender = text(metadata["sender"], "a transaction");
  const detail = detailOfView(typeName, metadata["body"]);
  const changes = changesOf(v["operations"]);
  const named: string[] = [];
  for (const address of [...addressesOf(detail), ...accountsOf(v["operations"])]) {
    if (address !== sender && !named.includes(address)) {
      named.push(address);
    }
  }
  const activity: IdActivity = {
    id: text(identifier["hash"], "a transaction"),
    kind: kindOfTypeName(typeName),
    typeName,
    ...(typeof metadata["position"] === "number" ? { position: metadata["position"] } : {}),
    sender,
    nonce: units(metadata["nonce"], "a transaction"),
    fee: units(metadata["fee"], "a transaction"),
    memo: text(metadata["memo"], "a transaction"),
    size: witnessStatus === "sealed" && metadata["size"] === undefined ? null : whole(metadata["size"], "a transaction"),
    ...(witnessStatus === undefined ? {} : {
      witnessStatus,
      witnessDigest: text(metadata["witness_digest"], "a witness digest"),
      ...(metadata["carried_key"] === undefined ? {} : { carriedKey: text(metadata["carried_key"], "a carried key") }),
    }),
    ...(typeof metadata["confirmations"] === "number" ? { confirmations: metadata["confirmations"] } : {}),
    ...(typeof metadata["finalized"] === "boolean" ? { finalized: metadata["finalized"] } : {}),
    detail,
    changes: Object.freeze(changes),
    counterparties: Object.freeze(named),
    of(address: string): IdAccountEffect | undefined {
      // An address in upper case, as in a QR code, is the same account.
      const wanted = address.toLowerCase();
      const same = (other: string): boolean => other.toLowerCase() === wanted;
      const mine = changes.filter((change) => same(change.address));
      if (!same(sender) && !named.some(same)) {
        return undefined;
      }
      const net = new Map<string, { asset: string; symbol: string; decimals: number; amount: bigint }>();
      for (const change of mine) {
        const entry = net.get(change.asset) ?? {
          asset: change.asset,
          symbol: change.symbol,
          decimals: change.decimals,
          amount: 0n,
        };
        entry.amount += change.amount;
        net.set(change.asset, entry);
      }
      return {
        role: same(sender) ? "sender" : "counterparty",
        net: [...net.values()].filter((entry) => entry.amount !== 0n),
      };
    },
  };
  return Object.freeze(activity);
}

/** Whether `view` is the block-level transaction of a block (its rewards and protocol-level funding), which {@link readActivity} does not read. */
export function isBlockLevel(view: unknown): boolean {
  if (typeof view !== "object" || view === null) {
    return false;
  }
  const metadata = (view as { metadata?: { kind?: unknown } }).metadata;
  return metadata?.kind === "block";
}
