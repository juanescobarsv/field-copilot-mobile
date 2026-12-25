import { expect, test, waitForHydration } from "../harness/fixtures.js";

interface LayoutShift extends PerformanceEntry {
  value: number;
  hadRecentInput: boolean;
}

for (const viewport of [
  { width: 412, height: 823 },
  { width: 1440, height: 900 },
]) {
  test(`the first sync does not move the page at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      const shifts: number[] = [];
      Object.assign(window, { shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as LayoutShift[]) shifts.push(entry.value);
      }).observe({ type: "layout-shift", buffered: true });
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/sync?*", async (route) => {
      await gate;
      await route.continue();
    });

    await page.goto("/");
    await waitForHydration(page);
    await expect(page.getByText("Live transcript")).toBeInViewport();
    release();
    await expect(page.getByText("Selected", { exact: true })).toBeVisible();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    const total = await page.evaluate(() =>
      (window as unknown as { shifts: number[] }).shifts.reduce((a, b) => a + b, 0),
    );
    expect(total).toBeLessThan(0.01);
  });
}

test("asks for the demo mode while the database is still loading", async ({ page }) => {
  let asked!: () => void;
  const health = new Promise<void>((resolve) => (asked = resolve));
  await page.route("**/health", async (route) => {
    asked();
    await route.continue();
  });
  let wasmRequests = 0;
  await page.route("**/*.wasm", async (route) => {
    wasmRequests += 1;
    await health;
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByText("Selected", { exact: true })).toBeVisible();
  expect(wasmRequests).toBeGreaterThan(0);
});
