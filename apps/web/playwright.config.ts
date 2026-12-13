import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 40_000,
  workers: 1,
  retries: 0,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    launchOptions: process.env.E2E_CHROMIUM ? {
      executablePath: process.env.E2E_CHROMIUM,
      args: ["--no-sandbox"],
    } : {},
    trace: "retain-on-failure",
  },
});
