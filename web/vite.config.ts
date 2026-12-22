import { defineConfig, type Plugin } from "vite";
import { securityHeaders } from "./securityHeaders.ts";

/** Writes the security headers from VITE_SERVER_URL, so policy and code cannot disagree. */
function headersFile(): Plugin {
  let serverUrl: string | undefined;
  return {
    name: "droplink:headers",
    apply: "build",
    configResolved(config) {
      const value: unknown = config.env["VITE_SERVER_URL"];
      serverUrl = typeof value === "string" ? value : undefined;
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "_headers", source: securityHeaders(serverUrl) });
    },
  };
}

export default defineConfig({
  plugins: [headersFile()],
  build: {
    // Keep source maps out of the public build.
    sourcemap: false,
    // The policy allows no inline data: files.
    assetsInlineLimit: 0,
  },
});
