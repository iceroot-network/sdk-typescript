// Entry of the classic-script build of the legacy proof package: the namespace of
// `@iceroot-network/sdk-legacy` as the one global `IceRootSdkLegacy`, with its own WebAssembly
// module (loaded by `IceRootSdkLegacy.initLegacy()` or `initLegacySync`) and no part of
// the modules of `@iceroot-network/sdk`.

export * from "./index.js";
