// Entry of the classic-script build: the package's root, with the vote library, the keystore, the
// ownership proofs and the IceRoot chain's own formats as the namespaces `vote`, `keystore`,
// `ownership` and `id` of the one global,
// `IceRootSdk`, for pages and workers without a bundler, such as a Manifest V3 extension's pages
// and service worker.

export * from "./index.js";
export * as vote from "./vote.js";
export * as keystore from "./keystore.js";
export * as ownership from "./ownership.js";
export * as id from "./id.js";
