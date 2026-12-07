/**
 * The shapes of a sign-in challenge.
 *
 * A website asks a wallet to sign a challenge message; the wallet checks it before it asks the
 * holder and signs it where the key is held, and the website's server builds it and checks it
 * again before it verifies the signature. The functions are `IdSignIn` in
 * `@iceroot-network/sdk/id`. A plain message signature refuses sign-in text with
 * `InvalidArgument`, including a lapsed challenge: any text the sign-in parser accepts, of
 * version 1 or version 2, for some network, origin, account and time.
 *
 * @module
 */

import type { Hex } from "./types.js";

/** What a server puts in a new sign-in message. */
export interface SignInRequest {
  /** The website's origin, such as `https://validators.example`. */
  readonly origin: string;
  /** The signer's public key, as hex. */
  readonly publicKey: Hex;
  /** 64 lowercase hex digits from 32 random bytes, used once. */
  readonly nonce: Hex;
  /** When the challenge is issued (whole seconds are used). */
  readonly issuedAt: Date;
  /** When it lapses: at most five minutes after `issuedAt`. */
  readonly expiresAt: Date;
}

/** The fields of a checked sign-in challenge. */
export interface SignInFields {
  /** The website's origin. */
  readonly origin: string;
  /** The origin's `/login`. */
  readonly uri: string;
  /** The network name, such as `heartwood-devnet-v90`. */
  readonly network: string;
  /** The signer's public key, as lowercase hex. */
  readonly publicKey: Hex;
  /** The signer's address. */
  readonly address: string;
  /** The nonce. */
  readonly nonce: Hex;
  /** When the challenge was issued. */
  readonly issuedAt: Date;
  /** When the challenge lapses. */
  readonly expiresAt: Date;
}

/**
 * What `SignIn.parse` checks the challenge against. Every field is required: without the origin
 * and the identity, a challenge made for another website or another account would pass. A context
 * that knows only the public key derives the address with `Address.fromPublicKey`.
 */
export interface SignInExpectations {
  /** The origin of the page that asks, as the browser reports it; never one the page claims. */
  readonly origin: string;
  /** The selected account's address. */
  readonly address: string;
  /** The selected account's public key, as hex. */
  readonly publicKey: Hex;
  /** The current time. */
  readonly now: Date;
}

/** Where and when `SignIn.sign` signs a sign-in challenge. */
export interface SignInSigning {
  /** The origin of the page that asks, as the browser reports it; never one the page claims. */
  readonly origin: string;
  /** The current time. */
  readonly now: Date;
}
