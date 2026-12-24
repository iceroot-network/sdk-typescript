// The SDK error of each code the Tauri plugin reports: the codes of its wallet commands first, then the
// table all entries share. The wallet's classes stay out of that table, so the other entries do not
// carry them, and `invoke.ts` stays the file the legacy package has a copy of.

import type { ErrorDetails, IceRootError } from "../errors.js";
import { errorFromCode as commonError } from "../internal/error-codes.js";
import { MAX_TEXT, bounded, boundedDetails } from "../internal/error-text.js";
import { AlreadyShown, ChainNotPinned, NonceExhausted, NotSent, PreviewMismatch, WrongToken } from "./errors.js";

type PluginErrorClass = new (message: string, details: ErrorDetails) => IceRootError;

const PLUGIN_ERRORS: ReadonlyMap<string, PluginErrorClass> = new Map<string, PluginErrorClass>([
  ["NotSent", NotSent],
  ["WrongToken", WrongToken],
  ["ChainNotPinned", ChainNotPinned],
  ["PreviewMismatch", PreviewMismatch],
  ["NonceExhausted", NonceExhausted],
  ["AlreadyShown", AlreadyShown],
]);

/** The error of the plugin's `code`, its message and details cut to length as in every entry. */
export function errorFromCode(code: string, message: string, details: ErrorDetails): IceRootError {
  const Class = PLUGIN_ERRORS.get(code);
  return Class === undefined ? commonError(code, message, details) : new Class(bounded(message, MAX_TEXT), boundedDetails(details));
}
