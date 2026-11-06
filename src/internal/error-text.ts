// How the SDK keeps text that came from outside: a message or a detail of an error.
// Shared by the error tables of both packages.

import type { ErrorDetails } from "../errors.js";

/** The longest message, and the longest text of any detail, an error keeps. */
export const MAX_TEXT = 500;

/** Control, separator and format characters, and every space but the ASCII space. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Bidi_Control}]|(?! )\p{Zs}/u;

/**
 * `text` with every character of {@link HIDDEN} written as an escape (`\u{202e}`), cut to `max`
 * characters, the escapes included, and then ending with `…`: the form in which the Rust SDK keeps
 * a node's text, so text it already escaped stays as it is.
 */
export function bounded(text: string, max: number): string {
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

/** `details` with every text bounded to {@link MAX_TEXT} characters. */
export function boundedDetails(details: ErrorDetails): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).map(([key, value]) => [key, typeof value === "string" ? bounded(value, MAX_TEXT) : value]),
  );
}
