import { defineConfig } from "vite";

// Vite turns JSX into JavaScript on its own, so no React plugin is needed.
export default defineConfig({
  build: {
    // No source maps in the public build: they are not needed to run the app.
    sourcemap: false,
  },
});
