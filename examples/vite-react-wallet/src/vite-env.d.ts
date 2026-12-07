/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The devnet relay, API base path included, such as https://api-devnet.iceroot.com/api. */
  readonly VITE_ICEROOT_RELAY?: string;
}
