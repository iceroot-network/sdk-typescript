// Helpers the ID entry's files share: the ID module's profile handles, the wire forms of
// arguments, and the default transport.

import { InvalidArgument } from "../errors.js";
import type { Transport } from "../client.js";
import { profileOf, type NetworkProfile, type ProfileSource } from "../profiles.js";
import { idCall, type IdProfileHandle } from "./id-bindings.js";

// ---- profiles in the ID module's memory ----------------------------------------------------

// The ID module's profile of each frozen profile object, as profiles.ts keeps the first module's: a
// handle never crosses between the two modules, so the profile object is the thing they share.
const profileHandles = new WeakMap<NetworkProfile, IdProfileHandle>();

export function idProfileHandle(source: ProfileSource): IdProfileHandle {
  const profile = profileOf(source);
  const cached = profileHandles.get(profile);
  if (cached !== undefined) {
    return cached;
  }
  const handle = idCall((module) => module.ProfileHandle.fromJson(JSON.stringify(profile)));
  if (
    Object.isFrozen(profile) &&
    Object.isFrozen(profile.chain) &&
    Object.isFrozen(profile.api) &&
    Object.isFrozen(profile.api.relays)
  ) {
    profileHandles.set(profile, handle);
  }
  return handle;
}

// ---- wire forms -----------------------------------------------------------------------------

/** JSON text of `value` with `bigint`s as decimal strings, as the module reads it. */
export function wire(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() : item));
}

/** A whole number as the decimal string of the wire, refusing a negative or fractional one. */
export function decimal(value: bigint | number | string, what: string): string {
  if (typeof value === "bigint" && value >= 0n) {
    return value.toString();
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)) {
    return value;
  }
  throw new InvalidArgument(`${what} is a whole number, as a bigint or a decimal string`);
}

/** A whole number from 0 to `max`, for an argument the module reads as a fixed-size integer. */
export function uint(value: number, max: number, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new InvalidArgument(`${what} is a whole number from 0 to ${max}`, { value: String(value) });
  }
  return value;
}

export const U8 = 0xff;
export const U16 = 0xffff;
export const U32 = 0xffff_ffff;

/** `globalThis.fetch` as a transport, or `InvalidArgument` where there is none. */
export function defaultTransport(connect: string): Transport {
  const fetch = globalThis.fetch as Transport | undefined;
  if (typeof fetch !== "function") {
    throw new InvalidArgument(`this environment has no fetch: pass a transport to ${connect}`);
  }
  return (input, init) => fetch(input, init);
}

/** How an asset argument names ROOT: the ROOT burn has its own path in the Rust SDK, which the asset functions of the wrapper use for it. */
export const ROOT_ASSET = "ROOT";
