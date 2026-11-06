/**
 * The IceRoot SDK.
 *
 * Call `await init()` once before anything else (the Node build needs no call). The root entry
 * holds what every part of the SDK shares: the network profile, recovery phrases and the errors.
 * The IceRoot chain's own formats (ML-DSA-65 keys, Bech32m addresses, the builders of the chain's
 * transactions and the client of its node API) are `@iceroot-network/sdk/id`, with a WebAssembly
 * module of its own; the vote library and the keystore are `@iceroot-network/sdk/vote` and
 * `@iceroot-network/sdk/keystore`; the ownership proofs of Solar addresses are the legacy proof
 * package, `@iceroot-network/sdk/legacy`. Every error is an `IceRootError` with a stable code.
 *
 * @module
 */

export { init, initSync, isInitialized } from "./init.js";
export type { WasmModuleBytes, WasmSource } from "./init.js";

export {
  capabilitiesOf,
  profileOf,
  profiles,
  type ApiEndpoints,
  type Capabilities,
  type ChainIdentity,
  type IdDevnetOptions,
  type NetworkProfile,
  type ProfileSource,
} from "./profiles.js";

export { Mnemonic, type AccountOptions, type PhraseCheck, type PhraseProblem } from "./keys.js";
export type { MessageSignature, SignedMessage } from "./messages.js";
export type { SignInExpectations, SignInFields, SignInRequest, SignInSigning } from "./signin.js";

export * from "./errors.js";
export type * from "./types.js";
export type * from "./client.js";

export { VERSION, bindingsVersion } from "./internal/version.js";
