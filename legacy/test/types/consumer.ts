// Compiled against the published declarations (dist/web/...d.ts) through the package's exports, as
// an app sees them. Nothing here runs; the compiler checks the public types.

import * as legacy from "@iceroot-network/sdk-legacy";

export async function proofs(passphrase: string, typedAccount: string, pasted: string, now: Date): Promise<string> {
  await legacy.initLegacy();
  const key: legacy.SolarKey = legacy.SolarKey.fromPassphrase(passphrase);
  const account: legacy.ParsedAccount = legacy.IceRootAccount.parse(typedAccount);
  const network: legacy.AccountNetwork = account.network;
  const message: string = legacy.OwnershipProof.build({
    address: key.address,
    account: account.account,
    nonce: legacy.OwnershipProof.randomNonce(),
    issuedAt: now,
  });
  const fields: legacy.ProofFields = legacy.OwnershipProof.parse(message, { address: key.address }, now);
  const proof: legacy.OwnershipProof = legacy.OwnershipProof.sign(key, message, now.getTime());
  key.release();
  const json: string = legacy.OwnershipProof.toJson(proof);
  const again = legacy.OwnershipProof.fromSignature(message, proof.publicKey, proof.signature, now);
  const source: string = legacy.sourceAddress(again.publicKey);
  try {
    legacy.OwnershipProof.verify(legacy.OwnershipProof.fromJson(pasted), now);
  } catch (error) {
    if (error instanceof legacy.InvalidProof) {
      const reason: legacy.ProofProblem = error.reason;
      return reason;
    }
    if (error instanceof legacy.IceRootError || error instanceof legacy.KeyReleased) {
      const code: legacy.ErrorCode = error.code;
      return code;
    }
  }
  return `${network} ${fields.issuedAtMs} ${json.length} ${source} ${legacy.SOLAR_NETWORK_BYTE}`;
}
