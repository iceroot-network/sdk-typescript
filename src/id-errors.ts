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

/**
 * A relay or an indexer of another chain id, genesis hash, network or ceremony. `details.problem`
 * names which (`chain-id`, `genesis-hash`, `network`, `address-prefix`, `ceremony-id`), with `expected`
 * and (except for the prefix) `actual`; `other` stands for a mismatch a later release adds.
 */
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

/**
 * An indexer that cannot be used (code `Indexer`). `details.problem` is `relay-of-other-chain` (the
 * relay behind the indexer serves another chain), `halted` (the indexer stopped following), or
 * `behind` (it has not indexed the height asked for, with `details.needed` and `details.indexed` as
 * decimal strings; read its status again and ask later), or `other` for a problem a later release
 * adds that this one cannot name.
 */
export class IndexerUnusable extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("Indexer", message, details);
  }
}

/**
 * A memo that breaks the grammar of a validator's declaration, or a declaration that cannot be
 * written. `details.problem` names the rule, with `details.field` and `details.reason` for a value.
 */
export class InvalidDeclaration extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("InvalidDeclaration", message, details);
  }
}

/**
 * Pages of the indexer's snapshot route that do not make one read. `details.problem` is `no-pages`,
 * `mixed-pages` (pages of different reads), `out-of-order` or `incomplete` (with `details.held` and
 * `details.total`), or `other` for a problem a later release adds that this one cannot name.
 */
export class SnapshotPages extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("SnapshotPages", message, details);
  }
}

/**
 * The event stream cannot be used any further (code `EventStream`). It is handed over as a value by
 * the stream (`push` and `error`), not thrown by them: the host closes the connection and starts
 * another from the stream's cursor. `details.problem` is `framing`, `bad-id`, `missing-id`,
 * `unexpected-id`, `bad-event`, `other-network`, `chain`, `gap`, `duplicate`, `hello-missing`,
 * `hello-late`, `reset-missing`, `reset-unexpected`, `bad-range` or `not-opened`, with the numbers
 * of the problem. {@link IdEventStream} throws it after the events that came before it.
 */
export class EventStreamError extends IceRootError {
  constructor(message: string, details: ErrorDetails = {}) {
    super("EventStream", message, details);
  }
}
