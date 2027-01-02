// The arguments of key derivation, checked the same way by the WebAssembly entry and the Tauri
// plugin's entry.

import { InvalidArgument } from "../errors.js";

/** Text used for a new secret or signature must survive UTF-8 encoding unchanged. */
export function checkText(value: string | Uint8Array, field: "phrase" | "passphrase" | "password" | "message"): void {
  if (typeof value === "string" && /\p{Surrogate}/u.test(value)) {
    const recovery = field === "passphrase" ? " To reach an account made with this passphrase before, use U+FFFD in that place." : "";
    throw new InvalidArgument(`the ${field} contains an unpaired surrogate.${recovery}`);
  }
}

/**
 * The options that choose a key. A value that is no object, or a member that the call does not
 * know, such as a misspelt `index`, is refused: left out, it would give the key of another account.
 * A member that is `undefined` counts as absent.
 */
export function keyOptions<T extends object>(options: T, known: readonly (keyof T & string)[]): void {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new InvalidArgument("the options of a key are an object");
  }
  const unknown = Object.entries(options).find(([name, value]) => value !== undefined && !(known as readonly string[]).includes(name));
  if (unknown !== undefined) {
    throw new InvalidArgument(`the options of a key have no member ${unknown[0]}`);
  }
}

/** An account number or address index: 0 when absent, else an integer from 0 to 2^31 - 1. */
export function pathNumber(value: number | undefined, name: string): number {
  if (value === undefined) {
    return 0;
  }
  if (!Number.isInteger(value) || value < 0 || value > 0x7fffffff) {
    throw new InvalidArgument(`the ${name} is an integer from 0 to 2147483647`, { [name]: value });
  }
  return value;
}
