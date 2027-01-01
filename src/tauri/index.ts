/**
 * The IceRoot SDK through its Tauri plugin: `@iceroot-network/sdk/tauri`.
 *
 * The same interface as `@iceroot-network/sdk`, run natively by the plugin
 * (`tauri-plugin-iceroot`) instead of by WebAssembly in the webview: recovery phrases, the
 * keystore and the vote library. `IdWallet` drafts and signs with keys held by the plugin.
 * The webview's content security policy needs no
 * `'wasm-unsafe-eval'` for these. An app switches by its imports, and awaits the calls that
 * compute: with the plugin they return promises, since every call crosses Tauri's IPC. Values
 * that need no call (profiles) stay synchronous.
 *
 * Register the plugin in the application (`tauri_plugin_iceroot::init()`), grant its
 * permissions in a capability, and call `await init()` once to check it.
 *
 * @module
 */

export { init, isInitialized } from "./init.js";

export {
  capabilitiesOf,
  presets,
  profileOf,
  profiles,
  type ApiEndpoints,
  type Capabilities,
  type ChainIdentity,
  type IdDevnetOptions,
  type NetworkPreset,
  type NetworkProfile,
  type PresetEndpoint,
  type ProfileSource,
  type TauriProfileSource,
} from "./profiles.js";

export { Mnemonic, type AccountOptions, type PhraseCheck, type PhraseProblem } from "./keys.js";
export {
  IdWallet,
  type IdWalletDraft,
  type IdWalletKey,
  type IdWalletLink,
  type IdWalletSigned,
  type IdWalletSigner,
} from "./id.js";
export type { MessageSignature, SignedMessage } from "../messages.js";
export type { SignInExpectations, SignInFields, SignInRequest, SignInSigning } from "../signin.js";

export * from "../errors.js";
export * from "./errors.js";
export type * from "../types.js";
export type * from "../client.js";

export { VERSION } from "../internal/version.js";
export { bindingsVersion } from "./init.js";
