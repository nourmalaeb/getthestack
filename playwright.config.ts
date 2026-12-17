import { defineConfig, devices } from "@playwright/test";

const GITHUB_PORT = 3458;
const SITE_PORT = 3459;
const CI = !!process.env.CI;

/** The built site, reading GitHub from the fixtures. `pnpm test:browser` builds it first. */
export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${SITE_PORT}`,
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node tests/browser/github.mjs",
      env: { PORT: String(GITHUB_PORT) },
      port: GITHUB_PORT,
    },
    {
      // An earlier run's answers may be from older fixtures.
      command: `rm -rf .next/cache/fetch-cache && next start --port ${SITE_PORT}`,
      env: {
        GITHUB_API_URL: `http://localhost:${GITHUB_PORT}`,
        // So a developer's own credentials aren't used, or sent.
        GITHUB_TOKEN: "",
        GITHUB_APP_ID: "",
        GITHUB_APP_INSTALLATION_ID: "",
        GITHUB_APP_PRIVATE_KEY: "",
      },
      port: SITE_PORT,
    },
  ],
});
