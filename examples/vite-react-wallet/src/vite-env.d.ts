/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The devnet relay, API base path included, such as http://127.0.0.1:27669/api. */
  readonly VITE_ICEROOT_RELAY?: string;
}
