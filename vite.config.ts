import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/core/**", "**/data/**", "**/models/**"] } },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
});
