/**
 * The errors of the Tauri plugin's wallet commands, exported by `@iceroot-network/sdk/tauri`. Each
 * is an `IceRootError` with the plugin's stable code and details (`WrongToken` and
 * `PreviewMismatch` are also exported by `@iceroot-network/sdk/id`, whose relay session and draft
 * preview raise them).
 *
 * @module
 */

import { IceRootError, type ErrorDetails } from "../errors.js";

/**
 * The relay refused the signed transaction on a first send, so nothing was sent; the plugin keeps
 * the signed handle. `details.reason` is the node's refusal or excess code, with optional
 * `details.refusal` when the transaction was refused as invalid. A refusal after an earlier send
 * without a verdict is `BadResponse` with `details.maybeSent` set to `true`, never `NotSent`.
 */
export class NotSent extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("NotSent", message, details);
  }
}

/**
 * The relay's configuration reports a token other than ROOT with 18 decimals, so nothing was read
 * from or sent to it. `details` is empty, except on a pre-submit recheck after an earlier send of
 * the same signed transaction got no verdict, where `details.maybeSent` is `true`.
 */
export class WrongToken extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("WrongToken", message, details);
  }
}

/**
 * The link's profile does not pin both a chain id and a genesis hash; `IdWallet` refuses to build
 * drafts or create an account signer until the chain is pinned. `details` is empty.
 */
export class ChainNotPinned extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("ChainNotPinned", message, details);
  }
}

/**
 * A draft, offer or name authorization could not be read back from its bytes, or no longer matches
 * the preview shown to the holder; nothing was signed or sent. `details` is empty.
 */
export class PreviewMismatch extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("PreviewMismatch", message, details);
  }
}

/**
 * The account's highest nonce (including pending transactions in the pool) has reached the maximum
 * value, so no next nonce can be assigned. `details` is empty.
 */
export class NonceExhausted extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("NonceExhausted", message, details);
  }
}

/**
 * The words of a recovery phrase held by the plugin were already shown once and will not be shown
 * again; the phrase stays held to be sealed. `details` is empty.
 */
export class AlreadyShown extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("AlreadyShown", message, details);
  }
}
