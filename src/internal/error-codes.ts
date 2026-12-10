// The SDK error of each code the Rust core reports.

import { MAX_TEXT, bounded, boundedDetails } from "./error-text.js";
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

/**
 * The refusals of the builders of the asset group that the shared bindings report with the problem
 * `other` and no fields (their `build_details` names only the older problems), told apart by the
 * text of their message so that an application can branch on `details.problem`. A refusal that
 * names its problem already is returned as it is, so this becomes a no-op once the bindings name
 * these themselves.
 */
const UNNAMED_BUILD_PROBLEMS: readonly (readonly [RegExp, string, readonly string[]])[] = [
  [/^an exit needs a memo that names the destination/, "exit-needs-memo", []],
  [/^ROOT never exits$/, "root-cannot-exit", []],
  [/^the hash lock expires at height (\d+); the earliest the network accepts is (\d+)$/, "htlc-expiry-too-soon", ["expiry", "earliest"]],
  [/^the offer expires at height (\d+); the next block is (\d+)$/, "offer-expired", ["expiry", "height"]],
  [/^a time-locked entry of (\d+) is below the minimum of (\d+) base units$/, "time-lock-entry-below-minimum", ["amount", "minimum"]],
  [/^(.+) is not taken by this network yet \(reserved_type\)$/, "not-in-force", ["operation"]],
  [/^the transaction's witness does not hold: /, "witness-verify", []],
  [/^the offer's signatures do not hold: /, "offer-signature", []],
  [/^the offer was made for another maker than the account that signs it$/, "offer-maker", []],
  [/^the taker of a swap cannot be the offer's maker$/, "swap-self-trade", []],
  [/^the swap does not fit a transaction: /, "swap-too-large", []],
  [/^the offer file is refused: (.+)$/, "offer-file", ["reason"]],
];

function namedBuildProblem(message: string, details: ErrorDetails): ErrorDetails {
  if (details["problem"] !== "other") {
    return details;
  }
  // The bindings put the name of the failing step in front of the text ("transaction: ...").
  const text = message.replace(/^(?:transaction|offer|swap): /, "");
  for (const [pattern, problem, names] of UNNAMED_BUILD_PROBLEMS) {
    const found = pattern.exec(text);
    if (found !== null) {
      const fields: Record<string, string> = {};
      names.forEach((name, index) => {
        fields[name] = found[index + 1] ?? "";
      });
      return { ...details, ...fields, problem };
    }
  }
  return details;
}

/** The longest text of a node's own that an error's details keep. */
const MAX_NODE_TEXT = 200;

/**
 * Text a node chose, as the SDK keeps it wherever it is kept (an error's `details.message`, a
 * rejected submission's `message` and `nodeCode`): escaped as {@link bounded} escapes it and cut
 * to 200 characters. Text the Rust SDK already bounded stays as it is.
 */
export function nodeTextOf(text: string): string {
  return bounded(text, MAX_NODE_TEXT);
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
  const details = boundedDetails(code === "BuildRefused" ? namedBuildProblem(rawMessage, rawDetails) : rawDetails);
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
