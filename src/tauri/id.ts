/** Wallet keys, transaction drafts and signing through the native Tauri plugin. */

import type { Hrp, IdRecipient, IdVoteEntry, NameAuthorizationFields } from "../id.js";
import { decimal, U32, uint, wire } from "../internal/id-wire.js";
import { pathNumber } from "../internal/key-args.js";
import { profileOf, type ProfileSource } from "../profiles.js";
import type { KeystoreData } from "../keystore.js";
import { invoke, withSecrets } from "./invoke.js";
import { keystoreHex } from "./keys.js";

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

function keyPath(path: KeyPath) {
  return { account: pathNumber(path.account, "account"), index: pathNumber(path.index, "index") };
}

/** Builds, previews and signs through the plugin's held handles. */
export const IdWallet = {
  /** Derives a held key from a recovery phrase. */
  keyFromPhrase(profile: ProfileSource, phrase: string | Uint8Array, path: KeyPath = {}): Promise<IdWalletKey> {
    return withSecrets([phrase], "a recovery phrase", ([bytes]) =>
      invoke("id_key_from_phrase", { profile: wire(profileOf(profile)), phrase: bytes, ...keyPath(path) }),
    );
  },

  /** Opens a keystore and derives a held key. */
  async keyUnlock(
    profile: ProfileSource,
    keystore: KeystoreData,
    password: string | Uint8Array,
    path: KeyPath & { readonly maxMemoryKib?: number } = {},
  ): Promise<IdWalletKey> {
    return withSecrets([password], "a keystore password", async ([bytes]) =>
      invoke("id_key_unlock", {
        profile: wire(profileOf(profile)),
        keystore: await keystoreHex(keystore),
        password: bytes,
        maxMemoryKib: path.maxMemoryKib,
        ...keyPath(path),
      }),
    );
  },

  keyRelease(key: number): Promise<void> {
    return invoke("id_key_release", { key });
  },

  lock(): Promise<number> {
    return invoke("wallet_lock");
  },

  linkOpen(profile: ProfileSource): Promise<IdWalletLink> {
    return invoke("id_link_open", { profile: wire(profileOf(profile)) });
  },

  linkClose(link: number): Promise<void> {
    return invoke("id_link_close", { link });
  },

  async pendingNonce(link: number, address: string): Promise<bigint> {
    return BigInt(await invoke<string>("id_pending_nonce", { link, address }));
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

  /** Signs a transaction after confirmation of the preview. */
  sign(draft: number): Promise<IdWalletSigned> {
    return invoke("id_draft_sign", { draft });
  },

  draftRelease(draft: number): Promise<void> {
    return invoke("id_draft_release", { draft });
  },

  submit(signed: number): Promise<{ readonly id: string; readonly broadcast: boolean }> {
    return invoke("id_signed_submit", { signed });
  },

  signedRelease(signed: number): Promise<void> {
    return invoke("id_signed_release", { signed });
  },
} as const;
