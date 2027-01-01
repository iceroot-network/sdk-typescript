// The Tauri plugin's entry, compiled against the published declarations (dist/web/tauri/*.d.ts)
// through the package's exports, as an app sees them. The same calls as consumer.ts, awaited: code
// written this way runs on either entry. Nothing here runs; the compiler checks the public types.

import {
  AlreadyShown,
  ChainNotPinned,
  IdWallet,
  IceRootError,
  KeyReleased,
  Mnemonic,
  NonceExhausted,
  NotSent,
  PreviewMismatch,
  WrongToken,
  bindingsVersion,
  capabilitiesOf,
  init,
  isInitialized,
  profiles,
  type Capabilities,
  type ErrorCode,
  type IdWalletKey,
  type IdWalletLink,
  type IdWalletSigned,
  type NetworkProfile,
  type PhraseCheck,
  type TauriProfileSource,
} from "@iceroot-network/sdk/tauri";
import {
  BreaksRules,
  VoteRules,
  check,
  select,
  split,
  validateVote,
  type Mode,
  type Reason,
  type VoteSnapshot,
  Selection,
} from "@iceroot-network/sdk/tauri/vote";
import * as keystore from "@iceroot-network/sdk/tauri/keystore";

export async function example(): Promise<string> {
  await init();
  const devnet: NetworkProfile = profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });
  const saved: TauriProfileSource = "devnet";
  const wrapped: TauriProfileSource = { profile: devnet };
  const capabilities: Capabilities = await capabilitiesOf(devnet);
  const savedCapabilities: Capabilities = await capabilitiesOf(saved);
  const link: IdWalletLink = await IdWallet.linkOpen(saved);
  const keyFromId: IdWalletKey = await IdWallet.keyFromPhrase("devnet", "phrase");
  const keyFromWrapped: IdWalletKey = await IdWallet.keyUnlock(wrapped, new Uint8Array(), "password");
  const phrase: string = await Mnemonic.generate();
  const feedback: PhraseCheck = await Mnemonic.check(phrase);
  try {
    await Mnemonic.check("one two");
  } catch (error) {
    if (error instanceof IceRootError) {
      const code: ErrorCode = error.code;
      return code;
    }
  }
  return `${capabilities.has("transfer")} ${savedCapabilities.has("vote")} ${link.network} ${keyFromId.address} ${keyFromWrapped.address} ${feedback.ok} ${await bindingsVersion()} ${isInitialized()} ${devnet.id}`;
}

export async function voting(snapshot: VoteSnapshot, address: string, saved: string): Promise<string> {
  const mode: Mode = "diversity";
  const rules: VoteRules = VoteRules.ICEROOT;
  let selection: Selection;
  try {
    selection = await select(snapshot, { mode, account: address, rules, count: 20, draw: 0 });
  } catch (error) {
    if (error instanceof BreaksRules) {
      return error.problems.map((problem) => problem.reason).join(", ");
    }
    throw error;
  }
  const lines: string[] = selection.entries.flatMap((pick) => pick.reasons.map((reason: Reason) => reason.text));
  const findings = await check(Selection.deserialize(saved), snapshot);
  const problems = await validateVote(await split(["genesis_1", "genesis_2"]), rules, "ordinary");
  return `${lines.length} ${findings.length} ${problems.length} ${Selection.serialize(selection).length}`;
}

export async function keys(phrase: string, password: Uint8Array, stored: Uint8Array | string): Promise<string> {
  const bytes: Uint8Array = await keystore.encrypt(phrase, password, "desktop");
  const header: keystore.KeystoreHeader = await keystore.inspect(bytes);
  const opened: keystore.DecryptedPhrase = await keystore.decrypt(stored, password, { maxMemoryKib: 131_072 });
  opened.phrase.fill(0);
  const upgrade: boolean = await keystore.isWeakerThan(header, keystore.PRESETS.mobile);
  const text: string = await keystore.armor(await keystore.reencrypt(bytes, password, "mobile", { maxMemoryKib: 131_072 }));
  const changed: Uint8Array = await keystore.changePassword(bytes, password, "new password", "mobile", { maxMemoryKib: 131_072 });
  try {
    await keystore.decrypt(text, "wrong");
  } catch (error) {
    if (error instanceof keystore.WrongPasswordOrCorrupt || error instanceof keystore.Malformed) {
      return error.code;
    }
  }
  return `${opened.words} ${upgrade} ${text.length} ${changed.length}`;
}

export async function submitTransfer(signed: IdWalletSigned): Promise<string> {
  try {
    const result: { readonly id: string; readonly broadcast: boolean } = await IdWallet.submit(signed.signed);
    return `${result.id}:${result.broadcast}`;
  } catch (error) {
    if (error instanceof KeyReleased && error.details["maybeSent"] === true) {
      return "unknown-locked";
    }
    if (error instanceof NotSent || error instanceof WrongToken) {
      const base: IceRootError = error;
      return `${base.code}:${String(error.details["reason"] ?? error.details["maybeSent"] ?? "")}`;
    }
    if (
      error instanceof ChainNotPinned ||
      error instanceof PreviewMismatch ||
      error instanceof NonceExhausted ||
      error instanceof AlreadyShown
    ) {
      const code: ErrorCode = error.code;
      return code;
    }
    if (
      error instanceof IceRootError &&
      (error.code === "NotSent" ||
        error.code === "WrongToken" ||
        error.code === "WrongChain" ||
        error.code === "RateLimited" ||
        error.code === "Node")
    ) {
      return error.code;
    }
    return "unknown";
  }
}
