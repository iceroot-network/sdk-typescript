/**
 * Network profiles. A profile is the same plain, frozen object as with the WebAssembly entry:
 * `profiles.idDevnet` builds one without a call, and the plugin reads it on every call that needs
 * it. When the plugin was registered with `init_with_source`, calls into it also take the id of a
 * profile the application saved.
 *
 * @module
 */

import { InvalidArgument } from "../errors.js";
import type { Capabilities, NetworkProfile, ProfileSource } from "../profiles.js";
import { profileOf } from "../profiles.js";
import type { Capability } from "../types.js";
import { invoke } from "./invoke.js";

export { presets, profileOf, profiles } from "../profiles.js";
export type {
  ApiEndpoints,
  Capabilities,
  ChainIdentity,
  IdDevnetOptions,
  NetworkPreset,
  NetworkProfile,
  PresetEndpoint,
  ProfileSource,
} from "../profiles.js";

/**
 * A profile for the Tauri plugin: a profile object (or an object that carries one), or the id of
 * a profile the application saved when the plugin was registered with `init_with_source`.
 */
export type TauriProfileSource = ProfileSource | string;

/**
 * The profile of `source` as the plugin reads it: a saved profile id string as given, or the JSON
 * of a profile object.
 *
 * @internal
 */
export function profileJson(source: TauriProfileSource): string {
  if (typeof source === "string") {
    return source;
  }
  if (typeof source !== "object" || source === null || Array.isArray(source)) {
    throw new InvalidArgument("a profile is a profile object or the id of a saved profile");
  }
  return JSON.stringify(profileOf(source));
}

/**
 * The capabilities of a list of names.
 *
 * @internal
 */
export function capabilitiesFrom(names: readonly string[]): Capabilities {
  const list = Object.freeze([...names] as Capability[]);
  const set: ReadonlySet<string> = new Set(list);
  return Object.freeze({
    has: (capability: Capability) => set.has(capability),
    list: () => list,
  });
}

/**
 * The capabilities of the network of `source`: a profile object, or the id of a profile the
 * application saved when the plugin was registered with `init_with_source`.
 */
export async function capabilitiesOf(source: TauriProfileSource): Promise<Capabilities> {
  return capabilitiesFrom(await invoke<string[]>("profile_capabilities", { profile: profileJson(source) }));
}

/** A profile object from the plugin's JSON, frozen as `profiles.idDevnet` freezes one. */
export function profileFromJson(text: string): NetworkProfile {
  const profile = JSON.parse(text) as NetworkProfile;
  return Object.freeze({
    ...profile,
    api: Object.freeze({ ...profile.api, relays: Object.freeze([...profile.api.relays]) }),
    chain: Object.freeze({ ...profile.chain }),
  });
}
