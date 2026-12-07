//! Network profiles: the wrapper's plain profile objects, read into the core's profiles.

use iceroot_sdk::Profile;
use iceroot_sdk_bindings::profile;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::error::Result;

/// A network profile of the core. The wrapper keeps one per profile object it is given.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct ProfileHandle {
    profile: Profile,
}

#[wasm_bindgen]
impl ProfileHandle {
    /// The profile described by `json`, the wrapper's profile object:
    /// `{ id, backend, api: { relays, indexer? }, chain: { chainId?, genesisHash? }, keyScheme }`.
    ///
    /// The one profile there is is the IceRoot chain's own formats: the `iceroot` backend with
    /// ML-DSA-65 keys. Any other backend or key scheme is refused.
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<ProfileHandle> {
        profile::from_json(json).map(|profile| ProfileHandle { profile })
    }

    /// The profile as the wrapper's profile object, in JSON.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self) -> String {
        profile::to_json(&self.profile)
    }

    /// The profile id.
    pub fn id(&self) -> String {
        self.profile.id().to_owned()
    }

    /// The capabilities of the profile, by name.
    pub fn capabilities(&self) -> Vec<String> {
        profile::capabilities(&self.profile)
    }

    /// Whether the profile has the capability `name`.
    pub fn has(&self, name: &str) -> bool {
        profile::has(&self.profile, name)
    }
}

impl ProfileHandle {
    /// A handle of the core's profile `profile`.
    #[cfg(feature = "id")]
    pub(crate) fn of(profile: Profile) -> ProfileHandle {
        ProfileHandle { profile }
    }

    /// The core's profile.
    #[cfg(feature = "id")]
    pub(crate) fn profile(&self) -> &Profile {
        &self.profile
    }
}
