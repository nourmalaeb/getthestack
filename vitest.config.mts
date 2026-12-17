import { defineConfig } from "vitest/config";

const path = (relative: string) => new URL(relative, import.meta.url).pathname;

export default defineConfig({
  resolve: {
    alias: {
      "@": path("."),
      // Next provides this one at build time; it only guards the client bundle.
      "server-only": path("node_modules/server-only/empty.js"),
    },
  },
  test: {
    include: ["tests/{unit,routes,cli}/**/*.test.{ts,tsx}"],
  },
});
