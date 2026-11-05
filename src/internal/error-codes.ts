// The SDK error of each code the Rust core reports.

import {
  BadResponse,
  FeeUnavailable,
  IceRootError,
  InvalidAddress,
  InvalidAmount,
  InvalidArgument,
  InvalidDraft,
  InvalidFee,
  InvalidKey,
  InvalidName,
  InvalidPath,
  InvalidPhrase,
  InvalidProfile,
  InvalidRequest,
  InvalidSignIn,
  InvalidTransaction,
  InvalidVote,
  KeyReleased,
  MemoTooLong,
  NetworkMismatch,
  NoRecipients,
  NodeUnavailable,
  NotFound,
  PhraseTooShort,
  RandomnessUnavailable,
  RateLimited,
  Refused,
  SdkNotInitialized,
  SigningFailed,
  StaleDraft,
  Timeout,
  TooManyRecipients,
  TxRejected,
  UnsupportedOnNetwork,
  WrongKey,
  type AddressProblem,
  type ErrorCode,
  type ErrorDetails,
  type RejectionReason,
} from "../errors.js";
import {
  InvalidPassword,
  InvalidPayload,
  Malformed,
  OutOfMemory,
  ParamsOutOfRange,
  UnsupportedKdf,
  UnsupportedPayload,
  UnsupportedVersion,
  WrongPasswordOrCorrupt,
} from "../keystore-errors.js";
import {
  BuildRefused,
  ChainMismatch,
  DecodeRefused,
  DerivationFailed,
  EventStreamError,
  FeeBelowFloor,
  IndexerUnusable,
  InvalidAsset,
  InvalidDeclaration,
  InvalidNetwork,
  InvalidPublicKey,
  InvalidSeed,
  InvalidSignature,
  NameListUnavailable,
  NodeError,
  RelayNotChecked,
  SnapshotPages,
  WrongChain,
} from "../id-errors.js";
import { InvalidProof } from "../ownership-errors.js";
import {
  BreaksRules,
  DoesNotFit,
  InvalidPickCount,
  InvalidSnapshot,
  NotEnoughValidators,
  ValidatorCannotVote,
} from "../vote-errors.js";

const ADDRESS_PROBLEMS: ReadonlySet<string> = new Set(["checksum", "length", "wrong-network", "format"]);
/** The problem each reason of the IceRoot chain's Bech32m addresses falls under. */
const ID_ADDRESS_PROBLEMS: ReadonlyMap<string, AddressProblem> = new Map<string, AddressProblem>([
  ["mixed_case", "format"],
  ["bad_format", "format"],
  ["bad_checksum", "checksum"],
  ["wrong_network", "wrong-network"],
  ["bad_length", "length"],
  ["bad_padding", "format"],
]);
const REJECTION_REASONS: ReadonlySet<string> = new Set([
  "low-fee",
  "nonce",
  "balance",
  "duplicate",
  "invalid",
  "pool-full",
  "wrong-network",
  "too-large",
  "other",
]);

type Plain = new (message: string, details: ErrorDetails) => IceRootError;

const PLAIN: Readonly<Record<string, Plain>> = {
  InvalidPhrase,
  PhraseTooShort,
  InvalidPath,
  InvalidKey,
  InvalidAmount,
  MemoTooLong,
  NoRecipients,
  TooManyRecipients,
  InvalidVote,
  InvalidName,
  InvalidFee,
  InvalidDraft,
  InvalidTransaction,
  InvalidSignIn,
  InvalidRequest,
  InvalidProfile,
  InvalidArgument,
  NodeUnavailable,
  RateLimited,
  Timeout,
  BadResponse,
  NotFound,
  Refused,
  NetworkMismatch,
  StaleDraft,
  FeeUnavailable,
  SigningFailed,
  WrongKey,
  // The vote library.
  InvalidPickCount,
  ValidatorCannotVote,
  InvalidSnapshot,
  NotEnoughValidators,
  DoesNotFit,
  BreaksRules,
  // The keystore.
  WrongPasswordOrCorrupt,
  Malformed,
  UnsupportedVersion,
  UnsupportedKdf,
  UnsupportedPayload,
  ParamsOutOfRange,
  InvalidPayload,
  InvalidPassword,
  OutOfMemory,
  // Ownership proofs.
  InvalidProof,
  // The IceRoot chain's own formats.
  InvalidSeed,
  DerivationFailed,
  InvalidAsset,
  InvalidNetwork,
  ChainMismatch,
  FeeBelowFloor,
  BuildRefused,
  NameListUnavailable,
  DecodeRefused,
  InvalidPublicKey,
  InvalidSignature,
  Node: NodeError,
  WrongChain,
  RelayNotChecked,
  // The indexer.
  Indexer: IndexerUnusable,
  InvalidDeclaration,
  SnapshotPages,
  EventStream: EventStreamError,
};

/** The longest text of a node's own that an error's details keep. */
const MAX_NODE_TEXT = 200;

/** The longest message, and the longest text of any detail, an error keeps. */
const MAX_TEXT = 500;

/** Control, separator and format characters, and every space but the ASCII space. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Bidi_Control}]|(?! )\p{Zs}/u;

/**
 * `text` with every character of {@link HIDDEN} written as an escape (`\u{202e}`), cut to `max`
 * characters, the escapes included, and then ending with `…`: the form in which the Rust SDK keeps
 * a node's text, so text it already escaped stays as it is.
 */
function bounded(text: string, max: number): string {
  let out = "";
  let count = 0;
  for (const char of text) {
    const shown = HIDDEN.test(char) ? `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}` : char;
    const width = [...shown].length;
    if (count + width > max) {
      return `${out}…`;
    }
    count += width;
    out += shown;
  }
  return out;
}

/**
 * Text a node chose, as the SDK keeps it wherever it is kept (an error's `details.message`, a
 * rejected submission's `message` and `nodeCode`): escaped as {@link bounded} escapes it and cut
 * to 200 characters. Text the Rust SDK already bounded stays as it is.
 */
export function nodeTextOf(text: string): string {
  return bounded(text, MAX_NODE_TEXT);
}

/** `details` with every text bounded to {@link MAX_TEXT} characters. */
function boundedDetails(details: ErrorDetails): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).map(([key, value]) => [key, typeof value === "string" ? bounded(value, MAX_TEXT) : value]),
  );
}

/** `details` with the text a node sent with a refusal, `details.message`, bounded to 200 characters. */
function nodeText(details: Record<string, unknown>): Record<string, unknown> {
  const text = details["message"];
  return typeof text === "string" ? { ...details, message: nodeTextOf(text) } : details;
}

/**
 * The SDK error of a code, message and details, as the Rust core reports them.
 *
 * Text a node chose never becomes the message, which apps show as it is: a refusal's message
 * names its HTTP status and the node's own text is in `details.message`, bounded to 200
 * characters; an answer that could not be read says so, with what was wrong in `details.reason`.
 * Every message and every text of the details is at most 500 characters, with control,
 * separator and invisible characters escaped.
 */
export function errorFromCode(code: string, rawMessage: string, rawDetails: ErrorDetails): IceRootError {
  const details = boundedDetails(rawDetails);
  const message = bounded(rawMessage, MAX_TEXT);
  switch (code) {
    case "Refused": {
      const status = details["status"];
      const statusText = typeof status === "number" ? ` with HTTP ${status}` : "";
      return new Refused(`the node refused the request${statusText}`, nodeText(details));
    }
    case "NotFound":
      return new NotFound("the node has no such record", nodeText(details));
    case "BadResponse":
      return new BadResponse("the answer does not have the expected shape; details.reason says why", details);
    case "InvalidAddress": {
      const reason = details["reason"];
      const position = details["position"];
      return new InvalidAddress(
        typeof reason === "string" && ADDRESS_PROBLEMS.has(reason)
          ? (reason as AddressProblem)
          : (ID_ADDRESS_PROBLEMS.get(String(reason)) ?? "format"),
        message,
        typeof position === "number" ? position : undefined,
        details,
      );
    }
    case "TxRejected": {
      const reason = details["reason"];
      const nodeCode = details["nodeCode"];
      return new TxRejected(
        typeof reason === "string" && REJECTION_REASONS.has(reason) ? (reason as RejectionReason) : "other",
        message,
        typeof nodeCode === "string" ? nodeCode : undefined,
        details,
      );
    }
    case "UnsupportedOnNetwork": {
      const capability = details["capability"];
      return new UnsupportedOnNetwork(typeof capability === "string" ? capability : "unknown", message, details);
    }
    case "SdkNotInitialized":
      return new SdkNotInitialized();
    case "RandomnessUnavailable":
      return new RandomnessUnavailable(message);
    case "KeyReleased":
      return new KeyReleased(message);
    default: {
      const Class = PLAIN[code];
      // A code this wrapper does not know yet keeps its name on the base class.
      return Class === undefined ? new IceRootError(code as ErrorCode, message, details) : new Class(message, details);
    }
  }
}
