// The SDK error of each code the legacy module and the Tauri plugin's legacy commands report.
// The Rust crate has five: the other codes of the SDK are not raised here.

import { MAX_TEXT, bounded, boundedDetails } from "../../../src/internal/error-text.js";
import {
  IceRootError,
  InvalidArgument,
  InvalidProof,
  KeyReleased,
  RandomnessUnavailable,
  SigningFailed,
  type ErrorCode,
  type ErrorDetails,
} from "../errors.js";

/**
 * The SDK error of a code the module or the plugin reported, with its message and structured
 * details. A code this package does not know keeps its name on the base class.
 */
export function errorFromCode(code: string, rawMessage: string, rawDetails: ErrorDetails): IceRootError {
  const details = boundedDetails(rawDetails);
  const message = bounded(rawMessage, MAX_TEXT);
  switch (code) {
    case "InvalidProof":
      return new InvalidProof(message, details);
    case "InvalidArgument":
      return new InvalidArgument(message, details);
    case "RandomnessUnavailable":
      return new RandomnessUnavailable(message);
    case "SigningFailed":
      return new SigningFailed(message, details);
    case "KeyReleased":
      return new KeyReleased(message);
    default:
      return new IceRootError(code as ErrorCode, message, details);
  }
}
