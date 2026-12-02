import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";
import { startStack } from "../e2e/harness/stack.js";
import { bundleSizes } from "./lib/bundle.js";
import { percentile } from "./lib/stats.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mobileDir = path.join(root, "apps/mobile");
const COLD_START_RUNS = 10;
const ROUTES = ["/", "/records", "/sync-log"];

const web = bundleSizes(path.join(mobileDir, "dist"));

const iosDir = mkdtempSync(path.join(os.tmpdir(), "t17-ios-"));
let ios: ReturnType<typeof bundleSizes> | { error: string };
try {
  const exported = spawnSync(
    "pnpm",
    ["exec", "expo", "export", "--platform", "ios", "--output-dir", iosDir],
    { cwd: mobileDir, encoding: "utf8" },
  );
  ios =
    exported.status === 0
      ? bundleSizes(iosDir)
      : { error: `expo export exited ${exported.status}: ${exported.stderr.slice(-300)}` };
} finally {
  rmSync(iosDir, { recursive: true, force: true });
}

const stack = await startStack();
const browser = await chromium.launch();
try {
  const coldStart = { domContentLoadedMs: [] as number[], firstTabVisibleMs: [] as number[] };
  for (let i = 0; i < COLD_START_RUNS; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(stack.webUrl, { waitUntil: "load" });
    await page.getByRole("tab").first().waitFor();
    const timing = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      return { dcl: nav.domContentLoadedEventEnd, visible: performance.now() };
    });
    coldStart.domContentLoadedMs.push(timing.dcl);
    coldStart.firstTabVisibleMs.push(timing.visible);
    await context.close();
  }

  const axe: Record<string, string[]> = {};
  for (const scheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ colorScheme: scheme });
    const page = await context.newPage();
    for (const route of ROUTES) {
      await page.goto(`${stack.webUrl}${route}`, { waitUntil: "load" });
      await page.getByRole("tab").first().waitFor();
      await page.waitForTimeout(500);
      const { violations } = await new AxeBuilder({ page }).analyze();
      axe[`${scheme} ${route}`] = violations.map((v) => `${v.impact ?? "unknown"}: ${v.id}`);
    }
    await context.close();
  }

  const summarize = (values: number[]) => ({
    n: values.length,
    min: Math.min(...values),
    p50: percentile(values, 50),
    max: Math.max(...values),
  });
  console.log(
    JSON.stringify(
      {
        date: new Date().toISOString(),
        machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores, ${os.platform()} ${os.release()}, node ${process.version}, chromium ${browser.version()}`,
        webBundle: web,
        iosBundle: ios,
        coldStart: {
          domContentLoadedMs: summarize(coldStart.domContentLoadedMs),
          firstTabVisibleMs: summarize(coldStart.firstTabVisibleMs),
        },
        axe,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  await stack.stop();
}
