// The second WebAssembly instance of case 13: it holds the recovery phrase, receives a description
// of a transfer as plain data, builds the draft again with no transport, checks that it is the draft
// the first instance reviewed (the same id and the same signing payload) and signs it. It never
// reaches the network. Used by the Node runner (the browser build loaded from its bytes, a second
// instance beside the Node build) and by the worker of the Chromium run.

/** The signing function of an id entry (`@iceroot-network/sdk/id` of one instance). */
export function makeSigner(id) {
  const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return async function sign(request) {
    const profile = id.profiles.idDevnet({
      relays: ["http://127.0.0.1:1/api"],
      chainId: String(request.network.chainId),
      genesisHash: request.network.genesisHash,
    });
    const chain = id.IdChain.load(profile, request.network);
    const hrp = chain.hrp;
    const key = id.IdKey.fromPhrase(request.phrase, chain.profile, { account: 0, index: request.index });
    try {
      if (key.address(hrp) !== request.sender) {
        throw new Error("the phrase's account is not the sender of the draft");
      }
      const schedule = id.FeeSchedule.fromValues(request.fees);
      const builder = id.IdBuilder.create(chain, schedule, request.sender, BigInt(request.nonce), { memo: request.memo });
      const draft = builder.transfer(request.outputs.map((output) => ({ address: output.address, amount: BigInt(output.amount) })));
      const payload = toHex(draft.signingPayload);
      if (draft.id !== request.expectedId || payload !== request.expectedPayload) {
        throw new Error("the second instance built another draft than the one reviewed");
      }
      const transaction = draft.sign(key);
      return { id: draft.id, payload, hex: transaction.hex };
    } finally {
      key.release();
    }
  };
}
