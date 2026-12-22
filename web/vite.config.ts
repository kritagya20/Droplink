import { defineConfig } from "vite";

export default defineConfig({
  build: {
    // Keep source maps out of the public build.
    sourcemap: false,
  },
});
