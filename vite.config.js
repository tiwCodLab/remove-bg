import { defineConfig, loadEnv } from "vite";
import seoPages from "./vite-seo-pages.js";
import { pages } from "./pages.config.js";

const api = { "/api": "http://localhost:8787" };   // server/index.js

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");   // SITE_URL is build-time only, never sent to the browser
  return {
    // onnxruntime-web (used by @imgly/background-removal) ships its own wasm
    // loaders; pre-bundling it breaks them.
    optimizeDeps: {
      exclude: ["@imgly/background-removal", "onnxruntime-web"],
    },
    plugins: [seoPages({ pages, siteUrl: env.SITE_URL })],
    server: { port: 5173, proxy: api },
    preview: { proxy: api },
  };
});
