import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "node:path";

// One single-file HTML per widget: scripts/build-web.mjs sets WIDGET=<name>.
const widget = process.env.WIDGET;
if (!widget) throw new Error("WIDGET environment variable is not set");
const dev = process.env.NODE_ENV === "development";

export default defineConfig({
  root: path.resolve(import.meta.dirname, "web"),
  plugins: [react(), tailwindcss(), viteSingleFile({ removeViteModuleLoader: true })],
  resolve: {
    alias: [
      { find: "@shared", replacement: path.resolve(import.meta.dirname, "web/src/shared") },
      { find: "@common", replacement: path.resolve(import.meta.dirname, "shared") },
      { find: "@data", replacement: path.resolve(import.meta.dirname, "data") },
    ],
  },
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/web"),
    emptyOutDir: false,
    sourcemap: dev ? "inline" : false,
    minify: !dev,
    cssMinify: !dev,
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      input: path.resolve(import.meta.dirname, `web/${widget}.html`),
    },
  },
});
