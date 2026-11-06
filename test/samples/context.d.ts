// The names the documentation's fragments take from the text around them: what an earlier sample
// or the surrounding prose defines. scripts/check-samples.mjs compiles every fragment with these,
// so a fragment that uses an SDK call wrongly fails, while the reader's own variables resolve.

// The values a page already holds.
declare const profile: import("@iceroot-network/sdk").NetworkProfile;
declare const phrase: string;

// Values from the user or from storage.
declare const address: string;
declare const text: string;
declare const message: string;
declare const userInput: string;
declare const relay: string;
declare const wasmUrl: URL;
declare const bytes: Uint8Array;

// The app's own functions.
declare function showRefusal(reason: string): void;
declare function showRetry(message: string): void;

// The vote library's values an earlier sample made, and the indexer's snapshots as text.
declare const snapshot: import("@iceroot-network/sdk/vote").VoteSnapshot;
declare const selection: import("@iceroot-network/sdk/vote").Selection;
declare const snapshotText: string;
declare const newerSnapshotText: string;

// A Solar wallet's passphrase and an IceRoot account the holder typed, a Ledger's answer and a
// proof pasted into a checker, for the ownership proofs.
declare const solarPassphrase: string;
declare const typedAccount: string;
declare const ledgerPublicKey: string;
declare const ledgerSignature: string;
declare const pastedProof: string;
declare function showForReview(message: string): void;
declare function copyToClipboard(text: string): void;

// A keystore the app stored, and passwords the holder typed.
declare const stored: Uint8Array;
declare const password: Uint8Array;
declare const newPassword: Uint8Array;
