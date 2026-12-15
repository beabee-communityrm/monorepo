import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { visitorAuthFile } from "./src/setup/auth-states";

// The test stack's URLs and ports, from the .env that stack up writes
const envFile = resolve(__dirname, "../../.env");
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  testDir: "src",
  fullyParallel: false, // tests in a single test file are always run in order. this parallelizes only multiple test files
  reporter: "html",
  retries: 3,

  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || process.env.BEABEE_AUDIENCE,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "setup",
      testDir: "src/setup",
      testMatch: /.*\.setup\.ts/,
      use: devices["Desktop Firefox"],
    },
    {
      name: "firefox",
      testDir: "src/tests",
      use: { ...devices["Desktop Firefox"], storageState: visitorAuthFile },
      dependencies: ["setup"],
    },
    {
      name: "firefox-old",
      testDir: "src/tests-old",
      use: { ...devices["Desktop Firefox"], storageState: visitorAuthFile },
      dependencies: ["setup"],
    },
  ],
});
