// Compiled against the published declarations (dist/web/...d.ts) through the package's exports, as
// a Tauri app sees them. Nothing here runs; the compiler checks the public types.

import * as legacy from "@iceroot-network/sdk-legacy/tauri";

export async function proofs(passphrase: string, typedAccount: string, now: Date): Promise<string> {
  const key: legacy.SolarKey = await legacy.SolarKey.fromPassphrase(passphrase);
  const account: legacy.ParsedAccount = await legacy.IceRootAccount.parse(typedAccount);
  const message: string = await legacy.OwnershipProof.build({
    address: key.address,
    account: account.account,
    nonce: await legacy.OwnershipProof.randomNonce(),
    issuedAt: now,
  });
  const proof: legacy.OwnershipProof = await legacy.OwnershipProof.sign(key, message, now.getTime());
  await key.release();
  try {
    await legacy.OwnershipProof.verify(proof, now);
  } catch (error) {
    if (error instanceof legacy.InvalidProof) {
      const reason: legacy.ProofProblem = error.reason;
      return reason;
    }
  }
  return `${await legacy.OwnershipProof.toJson(proof)} ${legacy.SOLAR_NETWORK_BYTE}`;
}
