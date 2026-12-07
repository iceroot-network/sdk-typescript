// src/Send.tsx
import { useState } from "react";
import { FeeSchedule, IdBuilder, Root, type IdDraft, type IdKey } from "@iceroot-network/sdk/id";
import type { Session } from "./chain";

export function Send({ session, keyOf }: { session: Session; keyOf: IdKey }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [draft, setDraft] = useState<IdDraft | null>(null);
  const [state, setState] = useState("");

  const { relay, chain } = session;
  const address = keyOf.address(chain.hrp);

  // Build: the nonce and the fee floor come from the node, and nothing is signed yet.
  async function review() {
    try {
      const details = await relay.request("accountDetails", { address });
      const fees = FeeSchedule.fromNextBlockFees(await relay.request("networkFees", {}));
      const nonce = BigInt(details.mempool_nonce) + 1n;
      const builder = IdBuilder.create(chain, fees, address, nonce, { memo });
      setDraft(builder.transfer([{ address: to.trim(), amount: Root.parse(amount) }]));
      setState("");
    } catch (error) {
      setDraft(null);
      setState(error instanceof Error ? error.message : "The transfer could not be prepared.");
    }
  }

  // Sign what was reviewed, then submit it.
  async function confirm() {
    if (draft === null) return;
    try {
      const answer = await relay.request("submit", { transactions: [draft.sign(keyOf).hex] });
      setState(answer.accepted.some((entry) => entry.hash === draft.id) ? `Sent: ${draft.id}` : "The node refused the transfer.");
      setDraft(null);
    } catch (error) {
      setState(error instanceof Error ? error.message : "The transfer could not be sent.");
    }
  }

  return (
    <section>
      <h2>Send</h2>
      <label>
        To
        <input type="text" value={to} onChange={(event) => setTo(event.target.value)} placeholder={`${chain.hrp}1...`} />
      </label>
      <label>
        Amount (ROOT)
        <input type="text" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" />
      </label>
      <label>
        Memo
        <input type="text" value={memo} onChange={(event) => setMemo(event.target.value)} />
      </label>
      <button onClick={() => void review()} disabled={to.trim() === "" || amount === ""}>Review</button>
      {draft !== null && (
        <div className="notice">
          <p>
            Send {amount} ROOT to <span className="mono">{to.trim()}</span>, fee {Root.format(draft.summary.fee)} ROOT.
          </p>
          <button onClick={() => void confirm()}>Sign and send</button>
        </div>
      )}
      {state !== "" && <p role="status">{state}</p>}
    </section>
  );
}
