/**
 * The shapes of a signed message.
 *
 * The IceRoot chain's message signatures are made and checked by `IdKey` and `IdMessages` of
 * `@iceroot-network/sdk/id`: ML-DSA-65 over the off-chain message tag, the chain id and the
 * genesis hash.
 *
 * @module
 */

import type { Hex, MessageAlgorithm } from "./types.js";

/** A signed message, in the shape that wallets and sign-in services exchange. */
export interface MessageSignature {
  /** The signer's public key, as lowercase hex. */
  readonly publicKey: Hex;
  /** The signature, as lowercase hex. */
  readonly signature: Hex;
  /** The signature algorithm. */
  readonly algorithm: MessageAlgorithm;
  /** The network the signature was made for, such as `iceroot-devnet`. */
  readonly network: string;
}

/** A signed message to verify. */
export interface SignedMessage {
  /** The message, as text (signed as its UTF-8 bytes) or as bytes. */
  readonly message: string | Uint8Array;
  /** The signer's public key, as hex. */
  readonly publicKey: Hex;
  /** The signature, as hex. */
  readonly signature: Hex;
  /** The signature algorithm. */
  readonly algorithm: string;
  /** The network the signature was made for. */
  readonly network: string;
}
