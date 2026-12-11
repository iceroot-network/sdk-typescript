// src/chain.ts
import { IdChain, IdRelay, initId, profiles } from "@iceroot-network/sdk/id";
import { init } from "@iceroot-network/sdk";

/** The connection the pages share: a relay held to the pinned chain, and the chain's description. */
export interface Session {
  readonly relay: IdRelay;
  readonly chain: IdChain;
  /** Whether the browser kept the chain's identity for the next visit. False when it blocks site storage. */
  readonly pinSaved: boolean;
}

const PIN_KEY = "iceroot.devnet.pin";   // the public identity of the chain, not a secret

function savedPin(): { chainId?: string; genesisHash?: string } {
  try {
    return JSON.parse(localStorage.getItem(PIN_KEY) ?? "{}") as { chainId?: string; genesisHash?: string };
  } catch {
    return {};
  }
}

function savePin(pin: { chainId: string; genesisHash: string }): boolean {
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(pin));
    return true;
  } catch {
    return false;
  }
}

/** Loads the two WebAssembly modules, connects to the relay and holds it to the chain pinned last time. */
export async function openSession(): Promise<Session> {
  await init();     // the root module: recovery phrases
  await initId();   // the module of the chain's own formats
  const configured = import.meta.env.VITE_ICEROOT_RELAY ?? "https://api-devnet.iceroot.com/api";
  // In development the page asks its own origin, which Vite forwards to the relay (vite.config.ts).
  const url = import.meta.env.DEV ? `${location.origin}/relay${new URL(configured).pathname}` : configured;
  const profile = profiles.idDevnet({ relays: [url], ...savedPin() });
  const relay = await IdRelay.connect(profile, url);
  const live = relay.configuration;
  const chain = IdChain.load(profile, {
    name: live.network,
    chainId: Number(live.chain_id),
    hrp: live.hrp,
    genesisHash: live.genesis_hash,
    epoch: live.epoch,
    token: live.token,
    slip44: 1,
  });
  // A browser that blocks site storage still gets a session held to the chain it met first; only
  // the next visit starts again from what the relay says. The page tells the holder (App.tsx).
  const pinSaved = savePin({ chainId: String(live.chain_id), genesisHash: live.genesis_hash });
  return { relay, chain, pinSaved };
}

/** The ROOT balance of an address, in base units. */
export async function balanceOf(session: Session, address: string): Promise<bigint> {
  const answer = await session.relay.request("accountBalance", { address });
  return BigInt(answer.balances[0]?.value ?? "0");
}
