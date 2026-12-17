import { defineConfig } from "vitest/config";

const path = (relative: string) => new URL(relative, import.meta.url).pathname;

/** Tests of something outside this repository, where one failure may be a blip. */
const live = { testTimeout: 30_000, retry: { count: 2, delay: 5_000 } };

export default defineConfig({
  resolve: {
    alias: {
      "@": path("."),
      // Next provides this one at build time; it only guards the client bundle.
      "server-only": path("node_modules/server-only/empty.js"),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "local", include: ["tests/{unit,routes,cli}/**/*.test.{ts,tsx}"] },
      },
      {
        extends: true,
        test: { name: "contract", include: ["tests/contract/**/*.test.ts"], ...live },
      },
      {
        extends: true,
        test: { name: "smoke", include: ["tests/smoke/**/*.test.ts"], ...live },
      },
    ],
  },
});
