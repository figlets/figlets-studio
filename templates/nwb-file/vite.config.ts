import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import figlets from "@figlets/lib1/vite";

export default defineConfig({
  plugins: [react(), figlets()],
});
