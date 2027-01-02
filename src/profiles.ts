/**
 * Network profiles: which chain the SDK talks to and how.
 *
 * A profile binds the SDK to one chain. Addresses are always parsed against a profile, keys are
 * derived with the profile's scheme, and a node that reports another chain identity is refused.
 * A profile is a plain, frozen object, so it can be stored, compared and passed to another context
 * with `postMessage`.
 *
 * @module
 */

import { InvalidProfile } from "./errors.js";
import { call, type ProfileHandle } from "./internal/bindings.js";
import type { Backend, Capability, KeyScheme } from "./types.js";

/** The relays and, from the ID stage, the indexer of a network. */
export interface ApiEndpoints {
  /** Relay URLs including the API base path, for example `http://127.0.0.1:4003/api`. */
  readonly relays: readonly string[];
  /** The indexer URL, from the ID stage on. */
  readonly indexer?: string;
}

/** The identity of a chain. Which fields apply depends on the format stage. */
export interface ChainIdentity {
  /** ID: the Bech32m prefix of addresses. */
  readonly hrp?: "ice" | "tice";
  /** ID: the chain id, compiled in for the public networks. */
  readonly chainId?: string;
  /** ID: the genesis hash, compiled in for the public networks. */
  readonly genesisHash?: string;
}

/** A network profile. Built-in profiles come from {@link profiles}. */
export interface NetworkProfile {
  /** `"devnet"`, `"testnet"`, `"mainnet"` or a custom id. */
  readonly id: string;
  /** The backend that speaks to this network. */
  readonly backend: Backend;
  /** Where to reach the network. */
  readonly api: ApiEndpoints;
  /** The chain's identity. */
  readonly chain: ChainIdentity;
  /** How keys are derived from recovery phrases. */
  readonly keyScheme: KeyScheme;
  /** The SLIP-44 coin type of the derivation path: 1 on devnets and the public testnet. */
  readonly coinType?: number;
}

/** A profile, or an object that carries one (such as a loaded chain or a connected network). */
export type ProfileSource = NetworkProfile | { readonly profile: NetworkProfile };

/** Options of {@link profiles.idDevnet}. */
export interface IdDevnetOptions {
  /** Relay URLs including the API base path, for example `http://127.0.0.1:4003/api`. */
  readonly relays: readonly string[];
  /** The chain id to pin now, a decimal string; otherwise the first relay checked pins it. */
  readonly chainId?: string;
  /** The genesis hash to pin now, 64 lowercase hex digits; otherwise the first relay checked pins it. */
  readonly genesisHash?: string;
  /** The indexer URL including the API base path. */
  readonly indexer?: string;
}

/**
 * Where the relay's or the indexer's API sits on a preset's base URL: a port (the API is then
 * `base:port/api`), a path on the base URL (an HTTPS edge on 443), or a placeholder while the
 * address is not defined yet.
 */
export type PresetEndpoint =
  | { readonly port: number }
  | { readonly path: string }
  | { readonly placeholder: string };

/** A preset network: where it is reached and the chain it must answer for. */
export interface NetworkPreset {
  /** `"devnet"`, `"testnet"` or `"mainnet"`. */
  readonly id: "devnet" | "testnet" | "mainnet";
  /** The base URL: scheme and DNS name, never an IP address (the records follow the servers when they move). */
  readonly base: string;
  /** Where the relay's API sits on the base URL. */
  readonly relay: PresetEndpoint;
  /** Where the indexer's API sits on the base URL. */
  readonly indexer: PresetEndpoint;
  /** The chain id the network must report, as a decimal string. */
  readonly chainId: string;
  /** The address prefix of the network. */
  readonly hrp: "ice" | "tice";
  /** `false` until the network runs: its profile cannot be made yet. */
  readonly live: boolean;
}

/** The capabilities of a profile. */
export interface Capabilities {
  /** Whether the network offers `capability`. */
  has(capability: Capability): boolean;
  /** Every capability the network offers. */
  list(): readonly Capability[];
}

function checkEndpointUrl(raw: string, kind: "relay" | "indexer"): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InvalidProfile(`a ${kind} URL is not a URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new InvalidProfile(`a ${kind} URL must use http or https`);
  }
  if (url.username || url.password || url.search || url.hash || raw.includes("?") || raw.includes("#")) {
    throw new InvalidProfile(`a ${kind} URL cannot have credentials, a query or a fragment`);
  }
  // Route paths are appended to the endpoint URL, which includes the API base path.
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return raw.slice(0, end);
}

function checkRelays(relays: readonly string[]): string[] {
  if (relays.length === 0) {
    throw new InvalidProfile("a profile needs at least one relay URL");
  }
  return relays.map((relay) => checkEndpointUrl(relay, "relay"));
}

function checkNethash(nethash: string): string {
  if (!/^[0-9a-f]{64}$/.test(nethash)) {
    throw new InvalidProfile("a network hash is 64 lowercase hex digits", { nethash });
  }
  return nethash;
}

/** A deeply frozen copy of `profile`. */
function freeze(profile: NetworkProfile): NetworkProfile {
  return Object.freeze({
    ...profile,
    api: Object.freeze({ ...profile.api, relays: Object.freeze([...profile.api.relays]) }),
    chain: Object.freeze({ ...profile.chain }),
  });
}

/**
 * The preset networks, reached by DNS name only, over HTTPS on port 443. Each network has the same
 * layout: the relay's API at `/api` and the indexer's at `/indexer/api` on the base URL. The
 * development network and the public testnet (chain 17668, prefix `tice`) are live. Mainnet has its
 * endpoints defined, but cannot be made into a profile until it is live.
 */
export const presets: Readonly<Record<NetworkPreset["id"], NetworkPreset>> = Object.freeze({
  devnet: Object.freeze({
    id: "devnet",
    base: "https://api-devnet.iceroot.com",
    relay: Object.freeze({ path: "/api" }),
    indexer: Object.freeze({ path: "/indexer/api" }),
    chainId: "27668",
    hrp: "tice",
    live: true,
  }),
  testnet: Object.freeze({
    id: "testnet",
    base: "https://api-testnet.iceroot.com",
    relay: Object.freeze({ path: "/api" }),
    indexer: Object.freeze({ path: "/indexer/api" }),
    chainId: "17668",
    hrp: "tice",
    live: true,
  }),
  mainnet: Object.freeze({
    id: "mainnet",
    base: "https://api-mainnet.iceroot.com",
    relay: Object.freeze({ path: "/api" }),
    indexer: Object.freeze({ path: "/indexer/api" }),
    chainId: "7668",
    hrp: "ice",
    live: false,
  }),
});

/** The API URL of an endpoint of a preset, or `undefined` for a placeholder. */
function presetUrl(base: string, endpoint: PresetEndpoint): string | undefined {
  if ("placeholder" in endpoint) {
    return undefined;
  }
  return "port" in endpoint ? `${base}:${endpoint.port}/api` : `${base}${endpoint.path}`;
}

/** The profile of a preset network; refused with `InvalidProfile` while the preset is not live. */
function presetProfile(preset: NetworkPreset): NetworkProfile {
  const relay = presetUrl(preset.base, preset.relay);
  const indexer = presetUrl(preset.base, preset.indexer);
  if (!preset.live || relay === undefined || indexer === undefined) {
    throw new InvalidProfile(`the ${preset.id} is not live yet`, { network: preset.id });
  }
  return freeze({
    id: preset.id,
    backend: "iceroot",
    api: { relays: [relay], indexer },
    chain: { chainId: preset.chainId, hrp: preset.hrp },
    keyScheme: "slip10-mldsa65",
    coinType: 1,
  });
}

/** The built-in profiles. */
export const profiles = {
  /**
   * The public testnet (chain 17668, prefix `tice`) at `api-testnet.iceroot.com`. To use a relay of
   * your own on that chain, give it to {@link profiles.idDevnet} with `chainId: "17668"`.
   */
  idTestnet(): NetworkProfile {
    return presetProfile(presets.testnet);
  },

  /** Mainnet at `api-mainnet.iceroot.com`. Refused with `InvalidProfile` until it is live. */
  idMainnet(): NetworkProfile {
    return presetProfile(presets.mainnet);
  },

  /**
   * Without options, the development network at `api-devnet.iceroot.com` (chain 27668).
   * With options, a custom devnet whose chain id and genesis hash are pinned on first contact
   * unless given here. Both use ML-DSA-65 keys and Bech32m addresses with the `tice` prefix.
   */
  idDevnet(options?: IdDevnetOptions): NetworkProfile {
    if (options === undefined) {
      return presetProfile(presets.devnet);
    }
    const chain: ChainIdentity = {
      ...(options.chainId === undefined ? {} : { chainId: checkChainId(options.chainId) }),
      ...(options.genesisHash === undefined ? {} : { genesisHash: checkNethash(options.genesisHash) }),
    };
    return freeze({
      id: "id-devnet",
      backend: "iceroot",
      api: {
        relays: checkRelays(options.relays),
        ...(options.indexer === undefined ? {} : { indexer: checkEndpointUrl(options.indexer, "indexer") }),
      },
      chain,
      keyScheme: "slip10-mldsa65",
      coinType: 1,
    });
  },
} as const;

function checkChainId(chainId: string): string {
  if (!/^(0|[1-9][0-9]{0,19})$/.test(chainId) || BigInt(chainId) > 0xffff_ffff_ffff_ffffn) {
    throw new InvalidProfile("a chain id is a decimal string without a sign or a leading zero, at most 2^64 - 1", { chainId });
  }
  return chainId;
}

/** The profile of `source`. */
export function profileOf(source: ProfileSource): NetworkProfile {
  return "profile" in source ? source.profile : source;
}

// The Rust profile of each frozen profile object. A frozen object cannot change, so its profile is
// read once; any other object is read again on every call.
const handles = new WeakMap<NetworkProfile, ProfileHandle>();

/**
 * The Rust core's profile for `source`.
 *
 * @internal
 */
export function profileHandleOf(source: ProfileSource): ProfileHandle {
  const profile = profileOf(source);
  const cached = handles.get(profile);
  if (cached !== undefined) {
    return cached;
  }
  const handle = call((module) => module.ProfileHandle.fromJson(JSON.stringify(profile)));
  if (Object.isFrozen(profile) && Object.isFrozen(profile.chain) && Object.isFrozen(profile.api)) {
    handles.set(profile, handle);
  }
  return handle;
}

/**
 * The frozen profile object of a Rust profile, such as a chain's pinned profile.
 *
 * @internal
 */
export function profileFromHandle(handle: ProfileHandle): NetworkProfile {
  const profile = freeze(JSON.parse(handle.toJson()) as NetworkProfile);
  handles.set(profile, handle);
  return profile;
}

/**
 * The frozen profile object of a profile's JSON text, such as a chain's pinned profile as the
 * ID module writes it.
 *
 * @internal
 */
export function profileFromText(text: string): NetworkProfile {
  return freeze(JSON.parse(text) as NetworkProfile);
}

/** The capabilities of the network of `source`. */
export function capabilitiesOf(source: ProfileSource): Capabilities {
  const list = Object.freeze(call(() => profileHandleOf(source).capabilities()) as Capability[]);
  const set: ReadonlySet<string> = new Set(list);
  return Object.freeze({
    has: (capability: Capability) => set.has(capability),
    list: () => list,
  });
}
