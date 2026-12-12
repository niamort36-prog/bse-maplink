/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_BASE?: string;
  /** App Android (D66) : version du code web (commit) et adresse de native/version.json. */
  readonly VITE_APP_VERSION?: string;
  readonly VITE_UPDATE_URL?: string;
}
