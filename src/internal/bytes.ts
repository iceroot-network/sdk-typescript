// The byte arrays a caller gives. An array made in another realm (a frame, another window, a test
// runner's context) is a `Uint8Array` as good as any, but no instance of this realm's class: a check
// with `instanceof` alone refuses it, and a secret in it is then not overwritten either.

/** The getter that names the type of a typed array of any realm from the array itself. */
const typeName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag)?.get;

/** Whether `value` is a `Uint8Array`, of this realm or another. An object that only says so is none. */
export function isBytes(value: unknown): value is Uint8Array {
  return typeName?.call(value) === "Uint8Array";
}

/** Overwrites `bytes` with zeros. */
export function wipe(bytes: Uint8Array): void {
  Uint8Array.prototype.fill.call(bytes, 0);
}
