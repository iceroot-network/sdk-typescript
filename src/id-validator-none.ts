/**
 * The browser's builds of `@iceroot-network/sdk/id` (the web entry and the classic scripts) have no
 * validator function: this file stands where `id-validator.ts` stands in the Node build, and
 * installs nothing. Their WebAssembly module is built without the validator's builders as well.
 *
 * @module
 */

/**
 * Installs nothing.
 *
 * @internal
 */
export function installValidatorBuilders(_prototype: object): void {
  // A browser or a phone wallet does not register, update or resign a validator.
}
