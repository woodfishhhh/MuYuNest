import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { blogSharedSource } from "./vite/shared-source";

export default defineConfig({
  define: { __BLOG_WEB_OUTLET__: JSON.stringify("RouterView") },
  plugins: [blogSharedSource(), vue()],
  resolve: {
    alias: {
      "@blog": fileURLToPath(new URL("../blog/src", import.meta.url)),
      "vite-plus/test": "vitest",
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
  },
});
