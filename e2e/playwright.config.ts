import { defineConfig } from "@playwright/test";

const DEMO_SPECS = ["capture.spec.ts", "offline-conflict.spec.ts"];

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./harness/global-setup.ts",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      testIgnore: DEMO_SPECS,
      use: { browserName: "chromium" },
    },
    {
      name: "demo",
      testMatch: DEMO_SPECS,
      use: { browserName: "chromium" },
    },
  ],
});
