/**
 * The errors of the IceRoot chain's own formats, exported by `@iceroot-network/sdk/id`. Each is an
 * `IceRootError` with the Rust SDK's stable code and details. The codes the other modules share
 * (`InvalidAddress`, `InvalidAmount`, `InvalidName`, `InvalidFee`, `FeeUnavailable`, `InvalidPath`,
 * `SigningFailed`, `RateLimited`, `BadResponse`, `InvalidRequest`, `KeyReleased` ...) keep their
 * classes from the package root.
 *
 * @module
 */

import { IceRootError, type ErrorDetails } from "./errors.js";

/** A seed is not 32 bytes. `details.actual` is the length it had. */
export class InvalidSeed extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("InvalidSeed", message, details);
  }
}

/** A key could not be derived from the phrase at the path. */
export class DerivationFailed extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("DerivationFailed", message, details);
  }
}

/** An asset id was refused. `details.reason` says why. */
export class InvalidAsset extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("InvalidAsset", message, details);
  }
}

/** A network description was refused. `details.reason` names the problem and `details.detail` says more. */
export class InvalidNetwork extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("InvalidNetwork", message, details);
  }
}

/**
 * A network, a relay or an answer is not the profile's chain. `details.problem` names the
 * mismatch (`prefix`, `coin-type`, `chain-id`, `genesis-hash`, ...), with `expected` and `actual`
 * where there are both.
 */
export class ChainMismatch extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("ChainMismatch", message, details);
  }
}

/** A fee below the floor of its transaction. `details.floor` and `details.fee` are decimal strings of base units. */
export class FeeBelowFloor extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("FeeBelowFloor", message, details);
  }
}

/**
 * A transaction cannot be put together. `details.problem` names the rule (`nonce-zero`,
 * `signers`, `witness-members`, `not-in-genesis`, `stale-authorization`, `authorization-expired`,
 * `builder` with `details.reason`, ...).
 */
export class BuildRefused extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("BuildRefused", message, details);
  }
}

/** The release has no list for the name list version asked for. */
export class NameListUnavailable extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("NameListUnavailable", message, details);
  }
}

/** Transaction bytes were refused by Heartwood's decoder. `details.reason` is the decoder's reason. */
export class DecodeRefused extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("DecodeRefused", message, details);
  }
}

/** A public key is not 1,952 bytes of an ML-DSA-65 key. */
export class InvalidPublicKey extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("InvalidPublicKey", message, details);
  }
}

/** A signature is not 3,309 bytes of an ML-DSA-65 signature. */
export class InvalidSignature extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("InvalidSignature", message, details);
  }
}

/**
 * An error of the node's own table. `details`: `status`, `code`, `retriable` (the table's flag: a
 * client reads it, the node's message is advice), and `message`, `refusal`, `field`,
 * `currentRound` and `servedBy` where the node gave them.
 */
export class NodeError extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("Node", message, details);
  }
}

/** A relay of another chain id, genesis hash or network. `details.problem` names which, with `expected` and `actual`. */
export class WrongChain extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("WrongChain", message, details);
  }
}

/** A call other than the configuration was prepared on a relay whose configuration was not accepted yet. */
export class RelayNotChecked extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("RelayNotChecked", message, details);
  }
}
