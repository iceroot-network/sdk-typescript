// src/Send.tsx
import { useEffect, useRef, useState } from "react";
import {
  FeeSchedule,
  IdBuilder,
  IdTransaction,
  Root,
  type IdDraft,
  type IdDraftPreview,
  type IdKey,
  type IdSubmitAnswer,
  type IdTransactionSummary,
} from "@iceroot-network/sdk/id";
import type { Session } from "./chain";

const UNKNOWN = "No clear answer: the node may have received the transfer. Press again to send the same one. It is applied only once.";
const REFUSED_LATER = "The node refuses the transfer now, but it may have received it before. Look at the account's activity before you send again.";
const OPEN_PREFIX = "iceroot.devnet.openTransfer.";

type Summary = Pick<IdDraftPreview, "sender" | "memo" | "fee" | "detail">;

interface HeldTransfer {
  readonly id: string;
  readonly hex: string;
  readonly summary: IdTransactionSummary;
}

type SettledSubmit =
  | { readonly kind: "sent"; readonly id: string }
  | { readonly kind: "refused"; readonly again: boolean }
  | { readonly kind: "not-taken"; readonly message: string }
  | { readonly kind: "unknown" };

interface ActiveSubmit {
  readonly attempt: number;
  readonly tx: HeldTransfer;
  readonly done: Promise<SettledSubmit>;
}

// Public signed transactions whose outcome is still unknown, keyed by chain and sender so Lock and
// reloads keep them without storing any key, recovery word or password. Kept in memory too so Lock
// still remembers an open transfer when the browser blocks site storage.
const openInMemory = new Map<string, string>();
const slotAttempt = new Map<string, number>();
const inFlight = new Map<string, ActiveSubmit>();

function slotOf(session: Session, address: string): string {
  const { chainId, genesisHash } = session.chain.summary;
  return `${OPEN_PREFIX}${chainId}.${genesisHash ?? ""}.${address}`;
}

/** Saves `<hex>.<sender>`: the signed bytes, and which attempt, of this tab or another, sent them last. */
function saveOpen(slot: string, hex: string, sender: string): void {
  try {
    localStorage.setItem(slot, `${hex}.${sender}`);
    openInMemory.delete(slot);
  } catch {
    // Blocked site storage still keeps the open transfer in memory until the page reloads.
    openInMemory.set(slot, hex);
  }
}

function clearOpen(slot: string, hex: string): void {
  if (openInMemory.get(slot) === hex) openInMemory.delete(slot);
  try {
    // Another tab may have stored a different open transfer for this account: remove only this one.
    if (localStorage.getItem(slot)?.split(".")[0] === hex) localStorage.removeItem(slot);
  } catch {
    // Nothing to remove when site storage is blocked.
  }
}

/** Whether another tab sent the same transfer after `sender` did: a refusal of `sender` then settles nothing. */
function sentElsewhere(slot: string, hex: string, sender: string): boolean {
  try {
    const [saved, last] = (localStorage.getItem(slot) ?? "").split(".");
    return saved === hex && last !== sender;
  } catch {
    return false;
  }
}

/** Runs `work` exclusively for `slot` across tabs when Web Locks is available, or directly when not. */
async function withSlotLock<T>(slot: string, work: () => T | Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks === undefined) return work();
  let entered = false;
  try {
    return await locks.request(slot, () => {
      entered = true;
      return work();
    });
  } catch (error) {
    if (entered) throw error;
    // Blocked storage or an insecure context can refuse Web Locks; fall back to an unlocked check.
    return work();
  }
}

function loadOpen(slot: string, session: Session, address: string): HeldTransfer | null {
  let hex: string | null = null;
  try {
    hex = localStorage.getItem(slot)?.split(".")[0] ?? null;
  } catch {
    // Fall back to memory when site storage is blocked.
  }
  hex ??= openInMemory.get(slot) ?? null;
  if (hex === null) return null;
  try {
    const tx = IdTransaction.decode(hex);
    const summary = tx.summary(session.chain.hrp);
    if (summary.sender !== address || summary.detail?.kind !== "transfer") {
      clearOpen(slot, hex);
      return null;
    }
    return { id: tx.id, hex, summary };
  } catch {
    clearOpen(slot, hex);
    return null;
  }
}

function fieldsOf(held: HeldTransfer | null): { readonly to: string; readonly amount: string; readonly memo: string } {
  const output = held?.summary.detail?.kind === "transfer" ? held.summary.detail.outputs[0] : undefined;
  if (held === null || output === undefined) return { to: "", amount: "", memo: "" };
  return { to: output.address, amount: Root.format(output.amount), memo: held.summary.memo };
}

/** Whether the node clearly said it did not take the submission: a rate limit, or an error below HTTP 500. */
function notTaken(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, details } = error as { code?: unknown; details?: { status?: unknown } };
  const status = details?.status;
  return code === "RateLimited" || (code === "Node" && typeof status === "number" && status >= 400 && status < 500);
}

/** Classifies a single-transaction submit answer for `id`; anything that does not name it stays unknown. */
function submitOutcome(answer: IdSubmitAnswer, id: string): "sent" | "refused" | "unknown" {
  if (answer.accepted.some((entry) => entry.hash === id)) return "sent";
  if (answer.excess.some((entry) => entry.transaction_identifier.hash === id)) return "refused";
  const invalid = answer.invalid.find((entry) => entry.index === 0);
  if (invalid === undefined) return "unknown";
  const refusal = invalid.error.details?.["refusal"];
  const hash = invalid.transaction_identifier?.hash;
  if (refusal === "already_in_pool" || refusal === "already_confirmed") {
    return hash === id ? "sent" : "unknown";
  }
  return hash === undefined || hash === id ? "refused" : "unknown";
}

/** Sends `tx` once per slot at a time, saving its public signed bytes before the request leaves. */
function startSubmit(session: Session, slot: string, tx: HeldTransfer, again: boolean): ActiveSubmit {
  const existing = inFlight.get(slot);
  if (existing !== undefined && existing.tx.hex === tx.hex) return existing;
  const attempt = (slotAttempt.get(slot) ?? 0) + 1;
  slotAttempt.set(slot, attempt);
  const sender = Math.random().toString(36).slice(2);
  saveOpen(slot, tx.hex, sender);
  const done: Promise<SettledSubmit> = session.relay
    .request("submit", { transactions: [tx.hex] })
    .then(
      async (answer): Promise<SettledSubmit> => {
        const outcome = submitOutcome(answer, tx.id);
        if (outcome === "unknown") return { kind: "unknown" };
        let elsewhere = false;
        if (slotAttempt.get(slot) === attempt) {
          await withSlotLock(slot, () => {
            elsewhere = outcome === "refused" && sentElsewhere(slot, tx.hex, sender);
            if (!elsewhere && slotAttempt.get(slot) === attempt) clearOpen(slot, tx.hex);
          });
        }
        if (elsewhere) return { kind: "unknown" };
        return outcome === "sent" ? { kind: "sent", id: tx.id } : { kind: "refused", again };
      },
      async (error: unknown): Promise<SettledSubmit> => {
        let unknown = again || !notTaken(error);
        if (!unknown && slotAttempt.get(slot) === attempt) {
          await withSlotLock(slot, () => {
            unknown = sentElsewhere(slot, tx.hex, sender);
            if (!unknown && slotAttempt.get(slot) === attempt) clearOpen(slot, tx.hex);
          });
        }
        return unknown
          ? { kind: "unknown" }
          : { kind: "not-taken", message: error instanceof Error ? error.message : "The transfer could not be sent." };
      },
    )
    .finally(() => {
      if (inFlight.get(slot)?.attempt === attempt) inFlight.delete(slot);
    });
  const active: ActiveSubmit = { attempt, tx, done };
  inFlight.set(slot, active);
  return active;
}

export function Send({ session, keyOf }: { session: Session; keyOf: IdKey }) {
  const { relay, chain } = session;
  const address = keyOf.address(chain.hrp);
  const slot = slotOf(session, address);

  const [initial] = useState(() => ({
    held: loadOpen(slot, session, address),
    active: inFlight.get(slot) ?? null,
  }));
  const initialFields = fieldsOf(initial.held);

  const [to, setTo] = useState(initialFields.to);
  const [amount, setAmount] = useState(initialFields.amount);
  const [memo, setMemo] = useState(initialFields.memo);
  const [draft, setDraft] = useState<IdDraft | null>(null);
  const [held, setHeld] = useState<HeldTransfer | null>(initial.held);
  const [state, setState] = useState(initial.held === null || initial.active !== null ? "" : UNKNOWN);
  // From the first press until a clear answer: the node may have the transfer, so only the same one can be sent.
  const [open, setOpen] = useState(initial.held !== null);
  const [sending, setSending] = useState(initial.active !== null);
  const sendingRef = useRef(initial.active !== null);
  const signedRef = useRef<HeldTransfer | null>(initial.held);
  const latest = useRef(0);
  const mountedRef = useRef(true);
  const slotRef = useRef(slot);
  const handledActiveRef = useRef<ActiveSubmit | null>(null);

  function applyOutcome(settled: SettledSubmit, tx: HeldTransfer) {
    if (settled.kind === "unknown") {
      setHeld(tx);
      signedRef.current = tx;
      setOpen(true);
      setState(UNKNOWN);
      return;
    }
    if (settled.kind === "not-taken") {
      setHeld(null);
      setOpen(false);
      setState(settled.message);
      return;
    }
    setState(settled.kind === "sent" ? `Sent: ${settled.id}` : settled.again ? REFUSED_LATER : "The node refused the transfer.");
    setOpen(false);
    setDraft(null);
    setHeld(null);
    signedRef.current = null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    let active: ActiveSubmit | null;
    if (slotRef.current !== slot) {
      slotRef.current = slot;
      latest.current += 1;
      const saved = loadOpen(slot, session, address);
      const fields = fieldsOf(saved);
      active = inFlight.get(slot) ?? null;
      setTo(fields.to);
      setAmount(fields.amount);
      setMemo(fields.memo);
      setDraft(null);
      setHeld(saved);
      signedRef.current = saved;
      setOpen(saved !== null);
      setState(saved === null || active !== null ? "" : UNKNOWN);
    } else {
      active = inFlight.get(slot) ?? initial.active;
    }
    if (active === null || active === handledActiveRef.current) {
      sendingRef.current = false;
      setSending(false);
      return () => {
        live = false;
      };
    }
    const waiting = active;
    sendingRef.current = true;
    setSending(true);
    void waiting.done.then((settled) => {
      if (!live || slotRef.current !== slot) return;
      handledActiveRef.current = waiting;
      sendingRef.current = false;
      setSending(false);
      applyOutcome(settled, waiting.tx);
    });
    return () => {
      live = false;
      sendingRef.current = false;
    };
  }, [slot, session, address, initial.active]);

  // Any edit after Review discards the held draft: what is on screen is then what was typed, and
  // the confirmation below is always of a draft built from exactly these fields.
  function edit(change: () => void) {
    if (sendingRef.current || open) return;
    latest.current += 1;
    change();
    setDraft(null);
    setHeld(null);
    signedRef.current = null;
    setState("");
  }

  /** Displays an open transfer stored for this account and drops any local draft. */
  function showOpenTransfer(saved: HeldTransfer) {
    latest.current += 1;
    const fields = fieldsOf(saved);
    setTo(fields.to);
    setAmount(fields.amount);
    setMemo(fields.memo);
    setDraft(null);
    setHeld(saved);
    signedRef.current = saved;
    setOpen(true);
    setState(UNKNOWN);
  }

  /** Shows an open transfer left by another tab since this page opened, if one exists. */
  function showOpen(): boolean {
    const saved = loadOpen(slot, session, address);
    if (saved === null) return false;
    showOpenTransfer(saved);
    return true;
  }

  // Build: the nonce and the fee floor come from the node, and nothing is signed yet.
  async function review() {
    if (sendingRef.current || open || showOpen()) return;
    const mine = ++latest.current;
    setDraft(null);
    setHeld(null);
    signedRef.current = null;
    try {
      const details = await relay.request("accountDetails", { address });
      const fees = FeeSchedule.fromNextBlockFees(await relay.request("networkFees", {}));
      if (!mountedRef.current || mine !== latest.current || sendingRef.current || open) return;
      if (showOpen()) return;
      const nonce = BigInt(details.mempool_nonce) + 1n;
      const builder = IdBuilder.create(chain, fees, address, nonce, { memo });
      setDraft(builder.transfer([{ address: to.trim(), amount: Root.parse(amount) }]));
      setState("");
    } catch (error) {
      if (mountedRef.current && mine === latest.current) {
        if (showOpen()) return;
        setState(error instanceof Error ? error.message : "The transfer could not be prepared.");
      }
    }
  }

  // Sign once, save the public signed bytes before sending, and submit. A per-account Web Lock
  // coordinates tabs that press at the same moment; a second press while the node answers does
  // nothing, and an unclear outcome keeps the signed bytes across Lock, reload and open tabs.
  async function confirm() {
    const current = held ?? signedRef.current;
    if (sendingRef.current || (current === null && draft === null)) return;
    sendingRef.current = true;
    setSending(true);
    latest.current += 1;
    const again = open;
    let started:
      | { readonly kind: "other"; readonly tx: HeldTransfer }
      | { readonly kind: "cancelled" }
      | { readonly kind: "sent"; readonly active: ActiveSubmit };
    try {
      started = await withSlotLock(slot, () => {
        if (!mountedRef.current || slotRef.current !== slot) return { kind: "cancelled" as const };
        const saved = loadOpen(slot, session, address);
        if (saved !== null && (!again || current === null || saved.hex !== current.hex)) {
          return { kind: "other" as const, tx: saved };
        }
        let tx: HeldTransfer;
        if (current !== null) {
          tx = current;
        } else if (draft !== null) {
          const signed = draft.sign(keyOf);
          tx = { id: signed.id, hex: signed.hex, summary: signed.summary(chain.hrp) };
        } else {
          return { kind: "cancelled" as const };
        }
        return { kind: "sent" as const, active: startSubmit(session, slot, tx, again) };
      });
    } catch (error) {
      if (!mountedRef.current || slotRef.current !== slot) return;
      sendingRef.current = false;
      setSending(false);
      setState(error instanceof Error ? error.message : "The transfer could not be sent.");
      return;
    }
    if (!mountedRef.current || slotRef.current !== slot) return;
    if (started.kind === "cancelled") {
      sendingRef.current = false;
      setSending(false);
      return;
    }
    if (started.kind === "other") {
      sendingRef.current = false;
      setSending(false);
      showOpenTransfer(started.tx);
      return;
    }
    const { active } = started;
    signedRef.current = active.tx;
    setHeld(active.tx);
    setOpen(true);
    const settled = await active.done;
    if (!mountedRef.current || slotRef.current !== slot) return;
    handledActiveRef.current = active;
    sendingRef.current = false;
    setSending(false);
    applyOutcome(settled, active.tx);
  }

  const preview: Summary | null = held !== null ? held.summary : draft !== null ? draft.preview(chain.hrp) : null;

  return (
    <section>
      <h2>Send</h2>
      <label>
        To
        <input type="text" value={to} disabled={open} onChange={(event) => edit(() => setTo(event.target.value))} placeholder={`${chain.hrp}1...`} />
      </label>
      <label>
        Amount (ROOT)
        <input type="text" value={amount} disabled={open} onChange={(event) => edit(() => setAmount(event.target.value))} inputMode="decimal" />
      </label>
      <label>
        Memo
        <input type="text" value={memo} disabled={open} onChange={(event) => edit(() => setMemo(event.target.value))} />
      </label>
      <button onClick={() => void review()} disabled={open || to.trim() === "" || amount === ""}>Review</button>
      {preview !== null && <Confirmation preview={preview} disabled={sending} onConfirm={() => void confirm()} />}
      {state !== "" && <p role="status">{state}</p>}
    </section>
  );
}

/**
 * The confirmation shows what the draft or signed transaction holds, read back from its bytes: the
 * recipients, the amounts, the memo and the fee that signing commits to. It never shows the form's fields.
 */
function Confirmation({ preview, disabled, onConfirm }: { preview: Summary; disabled: boolean; onConfirm: () => void }) {
  const outputs = preview.detail?.kind === "transfer" ? preview.detail.outputs : [];
  return (
    <div className="notice">
      <p>
        From <span className="mono">{preview.sender}</span>
      </p>
      <ul>
        {outputs.map((output, position) => (
          <li key={position}>
            Send {Root.format(output.amount)} ROOT to <span className="mono">{output.address}</span>
          </li>
        ))}
      </ul>
      <p>
        Memo: <span className="mono">{preview.memo === "" ? "(none)" : preview.memo}</span>. Fee {Root.format(preview.fee)} ROOT.
      </p>
      <button onClick={onConfirm} disabled={disabled}>Sign and send</button>
    </div>
  );
}
