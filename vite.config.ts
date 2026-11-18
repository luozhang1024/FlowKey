import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Keep junction-backed sources resolving dependencies from the launch directory.
  resolve: { preserveSymlinks: true },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: [
        "**/src-tauri/target/**",
        "**/build/**",
        "**/dist/**",
        "**/cc-switch-reference/**",
      ],
    },
  },
  build: {
    outDir: "dist/web",
    target: "es2022",
    rollupOptions: {
      input: {
        desktop: "index.html",
      },
    },
  },
});
