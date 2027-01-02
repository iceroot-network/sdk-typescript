/** Wallet keys, transaction drafts and signing through the native Tauri plugin. */

import type {
  Hrp,
  IdAssetMetadata,
  IdHtlcLockTerms,
  IdNewAsset,
  IdOfferTerms,
  IdRecipient,
  IdResignKind,
  IdTimeLockEntry,
  IdVoteEntry,
  NameAuthorizationFields,
} from "../id.js";
import { decimal, ROOT_ASSET, U32, U8, uint, wire } from "../internal/id-wire.js";
import { checkText, keyOptions, pathNumber } from "../internal/key-args.js";
import type { KeystoreData } from "../keystore.js";
import { invoke, withSecrets } from "./invoke.js";
import { keystoreHex } from "./keys.js";
import { profileJson, type TauriProfileSource } from "./profiles.js";

/** A key held by the plugin and its public identity. */
export interface IdWalletKey {
  readonly key: number;
  readonly address: string;
  readonly publicKey: string;
}

/** A checked relay link held by the plugin. */
export interface IdWalletLink {
  readonly link: number;
  readonly network: string;
  readonly chainId: string;
  readonly genesisHash: string;
  readonly hrp: Hrp;
  readonly token: { readonly symbol: string; readonly decimals: number };
  readonly pinned: boolean;
}

/** A held draft and its JSON preview for confirmation. Amounts are decimal base-unit strings. */
export interface IdWalletDraft {
  readonly draft: number;
  readonly preview: string;
  /** For an asset creation, the id the new asset will have (64 hex digits). */
  readonly createdAsset?: string;
  /** For a time-locked transfer and a hash lock, the ids of the locks it opens, which a claim or a refund names. */
  readonly escrowIds?: readonly string[];
}

/** The signer of an account: what stands in place of a key's number in its drafts, offers and authorizations. */
export interface IdWalletSigner {
  /** The number to use in place of a key's number. */
  readonly key: number;
  /** The account's own address: the sender, whichever key signs. */
  readonly address: string;
  /** The members that sign, in increasing order. */
  readonly members: readonly number[];
  /** The account's state: `none`, `key`, `key_and_second` or `multisig`. */
  readonly state: string;
}

/** A held signed transaction and the JSON summary read from its bytes. */
export interface IdWalletSigned {
  readonly signed: number;
  readonly id: string;
  readonly summary: string;
}

interface KeyPath {
  readonly account?: number;
  readonly index?: number;
}

function keyPath<T extends KeyPath>(path: T, known: readonly (keyof T & string)[]) {
  keyOptions(path, known);
  return { account: pathNumber(path.account, "account"), index: pathNumber(path.index, "index") };
}

function timeLockEntries(entries: readonly IdTimeLockEntry[]): string {
  return wire(entries.map((entry) => ({ ...entry, unlockSlot: uint(entry.unlockSlot, U32, "an unlock slot") })));
}

/** Submissions currently waiting on the plugin, by signed handle, so a second press sends nothing more. */
const submitting = new Map<number, Promise<{ readonly id: string; readonly broadcast: boolean }>>();

/** Builds, previews and signs through the plugin's held handles. */
export const IdWallet = {
  /** Derives a held key from a recovery phrase for `profile` (a profile object, or a saved profile id). */
  keyFromPhrase(profile: TauriProfileSource, phrase: string | Uint8Array, path: KeyPath = {}): Promise<IdWalletKey> {
    return withSecrets([phrase], "a recovery phrase", ([bytes]) => {
      checkText(phrase, "phrase");
      return invoke("id_key_from_phrase", { profile: profileJson(profile), phrase: bytes, ...keyPath(path, ["account", "index"]) });
    });
  },

  /** Opens a keystore and derives a held key for `profile` (a profile object, or a saved profile id). */
  async keyUnlock(
    profile: TauriProfileSource,
    keystore: KeystoreData,
    password: string | Uint8Array,
    path: KeyPath & { readonly maxMemoryKib?: number } = {},
  ): Promise<IdWalletKey> {
    return withSecrets([password], "a keystore password", async ([bytes]) =>
      invoke("id_key_unlock", {
        profile: profileJson(profile),
        keystore: await keystoreHex(keystore),
        password: bytes,
        maxMemoryKib: path.maxMemoryKib,
        ...keyPath(path, ["account", "index", "maxMemoryKib"]),
      }),
    );
  },

  keyRelease(key: number): Promise<void> {
    return invoke("id_key_release", { key });
  },

  lock(): Promise<number> {
    return invoke("wallet_lock");
  },

  /** Opens a checked relay link for `profile` (a profile object, or a saved profile id). */
  async linkOpen(profile: TauriProfileSource): Promise<IdWalletLink> {
    return invoke("id_link_open", { profile: profileJson(profile) });
  },

  linkClose(link: number): Promise<void> {
    return invoke("id_link_close", { link });
  },

  async pendingNonce(link: number, address: string): Promise<bigint> {
    return BigInt(await invoke<string>("id_pending_nonce", { link, address }));
  },

  /**
   * Makes the signer of an account from its record (`details`, the decoded `accountDetails`
   * answer) and the held keys that may sign. Its `key` takes the place of a key's number in every
   * draft, offer and authorization of the account: the sender is then the account's own address
   * (not the address of the key that signs after a rotation) and every key the account needs signs
   * (both keys of an account with a second key, a threshold of a multisig account's members).
   * `BuildRefused` (problem `missing-signers`) when the keys held are not those the record names.
   * Read the record again once a key operation is confirmed and make a new signer.
   */
  accountSigner(link: number, details: object | string, keys: readonly number[]): Promise<IdWalletSigner> {
    return invoke("id_account_signer", { link, details: typeof details === "string" ? details : wire(details), keys });
  },

  draftTransfer(link: number, key: number, outputs: readonly IdRecipient[], memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_transfer", { link, key, outputs: wire(outputs), memo });
  },

  draftAssetTransfer(link: number, key: number, asset: string, outputs: readonly IdRecipient[], memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_asset_transfer", { link, key, asset, outputs: wire(outputs), memo });
  },

  draftBurn(link: number, key: number, amount: bigint, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_burn", { link, key, amount: decimal(amount, "an amount"), memo });
  },

  draftVote(link: number, key: number, entries: readonly IdVoteEntry[], memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_vote", { link, key, entries: wire(entries), memo });
  },

  draftNameRegister(link: number, key: number, name: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_name_register", { link, key, name, memo });
  },

  draftNameClaim(link: number, key: number, fields: NameAuthorizationFields | string, memo?: string): Promise<IdWalletDraft> {
    const authorization = typeof fields === "string" ? fields : wire(fields);
    return invoke("id_draft_name_claim", { link, key, authorization, memo });
  },

  draftNameAuthorization(link: number, key: number, name: string, claimant: string, expiry: number): Promise<IdWalletDraft> {
    return invoke("id_draft_name_authorization", { link, key, name, claimant, expiry: uint(expiry, U32, "an expiry height") });
  },

  /** Signs the permission after confirmation of the preview. The claimant can import the resulting JSON. */
  async signNameAuthorization(draft: number): Promise<string> {
    return (await invoke<{ authorization: string }>("id_name_authorization_sign", { draft })).authorization;
  },

  /** `BURN` of a native asset (`"ROOT"` is the ROOT burn, the same as {@link IdWallet.draftBurn}). */
  draftBurnAsset(link: number, key: number, asset: string, amount: bigint, memo?: string): Promise<IdWalletDraft> {
    if (asset === ROOT_ASSET) {
      return IdWallet.draftBurn(link, key, amount, memo);
    }
    return invoke("id_draft_burn_asset", { link, key, asset, amount: decimal(amount, "an amount"), memo });
  },

  /** `ASSET_CREATE`: the answer's `createdAsset` is the new asset's id. */
  draftAssetCreate(link: number, key: number, spec: IdNewAsset, memo?: string): Promise<IdWalletDraft> {
    const decimals = uint(spec.decimals, U8, "the decimals");
    return invoke("id_draft_asset_create", { link, key, spec: wire({ ...spec, decimals }), memo });
  },

  /** `ASSET_METADATA_UPDATE`; `null` removes the pointer. */
  draftAssetMetadataUpdate(
    link: number,
    key: number,
    asset: string,
    metadata: IdAssetMetadata | null,
    memo?: string,
  ): Promise<IdWalletDraft> {
    return invoke("id_draft_asset_metadata_update", { link, key, asset, metadata: wire(metadata), memo });
  },

  draftAuthorityPropose(link: number, key: number, asset: string, holder: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_authority_propose", { link, key, asset, holder, memo });
  },

  draftAuthorityAccept(link: number, key: number, asset: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_authority_accept", { link, key, asset, memo });
  },

  draftAuthorityCancel(link: number, key: number, asset: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_authority_cancel", { link, key, asset, memo });
  },

  draftAuthorityRenounce(link: number, key: number, asset: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_authority_renounce", { link, key, asset, memo });
  },

  /**
   * `ASSET_EXIT`: the `memo` names the destination on the other chain and is required (the plugin
   * refuses a missing, blank or invisible memo with `BuildRefused`, problem `exit-needs-memo`).
   */
  draftAssetExit(link: number, key: number, asset: string, amount: bigint, memo: string): Promise<IdWalletDraft> {
    return invoke("id_draft_asset_exit", { link, key, asset, amount: decimal(amount, "an amount"), memo });
  },

  draftTimeLockTransfer(
    link: number,
    key: number,
    asset: string,
    entries: readonly IdTimeLockEntry[],
    memo?: string,
  ): Promise<IdWalletDraft> {
    return invoke("id_draft_time_lock_transfer", { link, key, asset, entries: timeLockEntries(entries), memo });
  },

  draftTimeLockClaim(link: number, key: number, asset: string, lockIds: readonly string[], memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_time_lock_claim", { link, key, asset, ids: wire(lockIds), memo });
  },

  draftHtlcLock(link: number, key: number, asset: string, terms: IdHtlcLockTerms, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_htlc_lock", {
      link,
      key,
      asset,
      recipient: terms.recipient,
      amount: decimal(terms.amount, "an amount"),
      hashLock: terms.hashLock,
      expiryHeight: uint(terms.expiryHeight, U32, "an expiry height"),
      memo,
    });
  },

  draftHtlcClaim(link: number, key: number, asset: string, lockId: string, secret: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_htlc_claim", { link, key, asset, lockId, secret, memo });
  },

  draftHtlcRefund(link: number, key: number, asset: string, lockId: string, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_htlc_refund", { link, key, asset, lockId, memo });
  },

  /** `SWAP`: the taker takes the maker's offer file ({@link IdWallet.offerSign}'s answer, or {@link IdSignedOffer.toFile}). */
  draftSwap(link: number, key: number, offerFile: string | object, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_swap", { link, key, offerFile: typeof offerFile === "string" ? offerFile : wire(offerFile), memo });
  },

  /**
   * Prepares the held key's account's swap offer as the maker and previews it from the offer
   * itself; the maker is the key's account. See {@link IdOfferTerms.makerNonce} for the nonce.
   */
  draftOffer(link: number, key: number, terms: Omit<IdOfferTerms, "maker">): Promise<IdWalletDraft> {
    const text = wire({
      give: terms.give,
      want: terms.want,
      expiryHeight: uint(terms.expiryHeight, U32, "an expiry height"),
      makerNonce: decimal(terms.makerNonce, "the maker's nonce"),
    });
    return invoke("id_draft_offer", { link, key, terms: text });
  },

  /** Signs an offer after its preview was confirmed: the offer file the taker's wallet takes. `carryKey` is for a maker whose account has never sent a transaction. */
  async offerSign(draft: number, carryKey = false): Promise<string> {
    return (await invoke<{ offer: string }>("id_offer_sign", { draft, carryKey })).offer;
  },

  /** What an offer file says, read for the link's chain: the JSON of {@link IdSignedOffer.summary}. */
  offerRead(link: number, offerFile: string | object): Promise<string> {
    return invoke("id_offer_read", { link, offerFile: typeof offerFile === "string" ? offerFile : wire(offerFile) });
  },

  /** Whether every entry of a time-locked transfer is at least the network's minimum for an asset of `decimals` decimals; `BuildRefused` when not. */
  checkTimeLockMinimum(link: number, key: number, decimals: number, entries: readonly IdTimeLockEntry[]): Promise<void> {
    return invoke("id_check_time_lock_minimum", {
      link,
      key,
      decimals: uint(decimals, U8, "the decimals"),
      entries: timeLockEntries(entries),
    });
  },

  /** Whether a hash lock may expire at `expiryHeight`, judged against the next block's height the relay states; `BuildRefused` when it is too soon. */
  checkHtlcExpiry(link: number, key: number, expiryHeight: number): Promise<void> {
    return invoke("id_check_htlc_expiry", { link, key, expiryHeight: uint(expiryHeight, U32, "an expiry height") });
  },

  /** Whether a swap's offer is still open at the next block's height the relay states; `BuildRefused` when it has expired. */
  checkOfferExpiry(link: number, key: number, expiryHeight: number): Promise<void> {
    return invoke("id_check_offer_expiry", { link, key, expiryHeight: uint(expiryHeight, U32, "an expiry height") });
  },

  /** A new random secret for a hash lock: 64 hex digits. */
  htlcSecretNew(): Promise<string> {
    return invoke("id_htlc_secret_new");
  },

  /** The hash lock of `secret`: 64 hex digits. */
  htlcHashLock(secret: string): Promise<string> {
    return invoke("id_htlc_hash_lock", { secret });
  },

  /** Registers the held key `secondKey` as the account's second key; its proof of possession is made in the plugin. */
  draftSecondKeyRegister(link: number, key: number, secondKey: number, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_second_key_register", { link, key, secondKey, memo });
  },

  /** Replaces the `account` or the `second` key by the held key `newKey`. */
  draftKeyRotate(link: number, key: number, target: "account" | "second", newKey: number, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_key_rotate", { link, key, target, newKey, memo });
  },

  /** Converts the account to `threshold` of `members` (2 to 5 public keys, hex). */
  draftMultisigRegister(
    link: number,
    key: number,
    threshold: number,
    members: readonly string[],
    memo?: string,
  ): Promise<IdWalletDraft> {
    return invoke("id_draft_multisig_register", { link, key, threshold: uint(threshold, U8, "the threshold"), members: wire(members), memo });
  },

  // ---- the validator's own operations: the desktop only ----------------------------------------
  //
  // A phone build of the plugin has no such command (and no permission for one), so a call there
  // is refused by Tauri; a wallet for phones or browsers does not offer these.

  /** `VALIDATOR_RESIGN`: `temporary`, `permanent` or `revoke`. Desktop only. */
  draftValidatorResign(link: number, key: number, kind: IdResignKind, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_validator_resign", { link, key, kind, memo });
  },

  /** `SHARE_DECLARE`: a validator's reward-sharing terms. Desktop only. */
  draftShareDeclare(
    link: number,
    key: number,
    shareBasisPoints: number,
    intervalDays: 1 | 7,
    payout: string,
    memo?: string,
  ): Promise<IdWalletDraft> {
    return invoke("id_draft_share_declare", {
      link,
      key,
      shareBasisPoints: uint(shareBasisPoints, 0xffff, "the share"),
      intervalDays: uint(intervalDays, U8, "the interval"),
      payout,
      memo,
    });
  },

  /** `VALIDATOR_REGISTER` with the held keys `consensusKey` and `nodeKey`; `name` is `undefined` for an account that holds one. Desktop only. */
  draftValidatorRegister(
    link: number,
    key: number,
    name: string | undefined,
    consensusKey: number,
    nodeKey: number,
    memo?: string,
  ): Promise<IdWalletDraft> {
    return invoke("id_draft_validator_register", { link, key, name, consensusKey, nodeKey, memo });
  },

  /** `VALIDATOR_UPDATE`: the `consensus` or `node` key becomes the held key `newKey`. Desktop only. */
  draftValidatorUpdate(link: number, key: number, slot: "consensus" | "node", newKey: number, memo?: string): Promise<IdWalletDraft> {
    return invoke("id_draft_validator_update", { link, key, slot, newKey, memo });
  },

  /** Signs a transaction after confirmation of the preview. */
  sign(draft: number): Promise<IdWalletSigned> {
    return invoke("id_draft_sign", { draft });
  },

  draftRelease(draft: number): Promise<void> {
    return invoke("id_draft_release", { draft });
  },

  /**
   * Sends the held signed transaction to its link's relay.
   *
   * Resolves with `{ id, broadcast }` when the node admitted it or already has it (`already_in_pool`
   * or `already_confirmed` naming this transaction, where `broadcast` is `false`), and spends the
   * signed handle: never read `broadcast: false` as "not sent". A second call for the same handle
   * while the relay is still answering returns the in-flight send instead of sending again.
   *
   * On any rejection the plugin keeps the signed handle unless a lock or release dropped it, and
   * marks every outcome where the relay may have received the transaction with
   * `details.maybeSent === true`:
   * - Without `details.maybeSent === true`: `NotSent` (`details.reason` and optional
   *   `details.refusal`), `RateLimited`, `WrongChain`, `WrongToken`, `Node` (HTTP status below
   *   500, `node_syncing` `4000`, or `not_supported` `5003`), or a pre-submit recheck failure on
   *   a first send mean the relay did not take the transaction.
   * - With `details.maybeSent === true`: `Timeout` or `NodeUnavailable` (transport failure on
   *   submit, a node error with HTTP 500 or above other than `node_syncing` or `not_supported`,
   *   or a retry error after an earlier send without a verdict), `BadResponse` (an unreadable
   *   answer, an answer without a verdict for this transaction, or a refusal with
   *   `details.reason` and optional `details.refusal` after an earlier send without a verdict,
   *   never `NotSent`), or `WrongChain` / `WrongToken` (recheck failure after an earlier send
   *   without a verdict) leave the outcome unknown: call `submit(signed)` again with the same
   *   handle, never draft a new one (and after a later refusal, check the account's activity
   *   before sending again).
   * - `KeyReleased` with `details.maybeSent === true` means a lock or release dropped the handle
   *   while the relay answered: the transaction may have reached the node, so check the account's
   *   activity before sending again.
   */
  submit(signed: number): Promise<{ readonly id: string; readonly broadcast: boolean }> {
    const key = typeof signed === "number" && Number.isSafeInteger(signed) ? signed : undefined;
    const active = key === undefined ? undefined : submitting.get(key);
    if (active !== undefined) {
      return active;
    }
    let pending: Promise<{ readonly id: string; readonly broadcast: boolean }> | undefined;
    pending = (async () => {
      try {
        return await invoke<{ readonly id: string; readonly broadcast: boolean }>("id_signed_submit", { signed });
      } finally {
        if (key !== undefined && submitting.get(key) === pending) {
          submitting.delete(key);
        }
      }
    })();
    if (key !== undefined) {
      submitting.set(key, pending);
    }
    return pending;
  },

  signedRelease(signed: number): Promise<void> {
    return invoke("id_signed_release", { signed });
  },
} as const;
