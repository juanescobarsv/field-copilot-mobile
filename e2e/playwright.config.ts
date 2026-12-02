import { defineConfig } from "@playwright/test";

const PUBLIC_DEMO = process.env.E2E_PUBLIC_DEMO === "1";
const PUBLIC_DEMO_SPEC = "public-demo.spec.ts";
const DEMO_SPECS = ["capture.spec.ts", "offline-conflict.spec.ts"];

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./harness/global-setup.ts",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: PUBLIC_DEMO
    ? [{ name: "public-demo", testMatch: PUBLIC_DEMO_SPEC, use: { browserName: "chromium" } }]
    : [
        {
          name: "chromium",
          testIgnore: [...DEMO_SPECS, PUBLIC_DEMO_SPEC],
          use: { browserName: "chromium" },
        },
        {
          name: "demo",
          testMatch: DEMO_SPECS,
          use: { browserName: "chromium" },
        },
      ],
});
