import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import figlets from "@figlets/lib1/vite";

// WebContainers need cross-origin isolation (SharedArrayBuffer), so the app is
// served with COOP/COEP. The exception is /webcontainer/connect/*, the relay page
// used when a preview is opened in a new tab: it needs `window.opener`, which
// COOP: same-origin would cut. Any host serving the built app must do the same.
const isolation: Connect.NextHandleFunction = (req, res, next) => {
  const url = (req as { url?: string }).url ?? "";
  if (!url.startsWith("/webcontainer/connect/")) {
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  }
  next();
};

const crossOriginIsolation: Plugin = {
  name: "cross-origin-isolation",
  configureServer: (server) => void server.middlewares.use(isolation),
  configurePreviewServer: (server) => void server.middlewares.use(isolation),
};

export default defineConfig({
  // figlets: the agent's nwb_tree / nwb_read tools read NWB files here with its RemoteH5 (h5wasm workers).
  plugins: [react(), figlets(), crossOriginIsolation],
  // templates/ are embedded as raw text (src/lib/template.ts), not served or watched as part of this app.
  server: { port: 5337, strictPort: true, watch: { ignored: ["**/templates/*/node_modules/**", "**/templates/*/dist/**"] } },
  preview: { port: 5338 },
});
