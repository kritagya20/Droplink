// Types for the settings Vite reads at build time. Anything named VITE_* is
// copied into the public bundle, so it must never hold a key.
interface ImportMetaEnv {
  readonly VITE_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
