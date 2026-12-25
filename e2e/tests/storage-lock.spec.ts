import { expect, test } from "../harness/fixtures.js";

// Playwright turns the back/forward cache off by default. With it on, as in a real browser, the page
// being left can still hold the SQLite files when the next page opens them. The headless shell does
// not show the problem, so this file uses the full Chromium build.
test.use({
  channel: "chromium",
  launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
});

test("full navigations keep opening the offline database", async ({ page }) => {
  for (const path of ["/", "/records", "/", "/records", "/sync-log", "/records"]) {
    await page.goto(path);
    await expect(page.getByRole("tablist")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.waitForTimeout(500);
  }
});

test("a second tab says why it cannot start, then starts on Retry", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByRole("tablist")).toBeVisible();

  const second = await context.newPage();
  await second.goto("/records");
  await expect(second.getByText("Already open in another tab")).toBeVisible();
  await expect(page.getByRole("tablist")).toBeVisible();

  await page.close();
  await second.getByRole("button", { name: "Retry" }).click();
  await expect(second.getByRole("tablist")).toBeVisible();
  await expect(second.getByText("Already open in another tab")).toHaveCount(0);
});
