import { blockingViolations, expect, test, waitForTheme } from "../harness/fixtures.js";

const TABS = [
  { label: "Capture", path: "/" },
  { label: "Records", path: "/records" },
  { label: "Sync log", path: "/sync-log" },
];

test("API is up and seeded stack serves the shell with isolation headers", async ({
  page,
  apiUrl,
}) => {
  const health = await fetch(`${apiUrl}/health`);
  expect(health.ok).toBe(true);
  const response = await page.goto("/");
  expect(response?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
  expect(response?.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
  for (const tab of TABS) {
    await expect(page.getByRole("tab", { name: tab.label })).toBeVisible();
  }
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme, unknown route`, () => {
    test.use({ colorScheme: scheme });

    test("shows the not-found page with a way home and no blocking axe violations", async ({
      page,
    }) => {
      const response = await page.goto("/no-such-route");
      expect(response?.status()).toBe(404);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      expect(await blockingViolations(page, scheme)).toEqual([]);
      await page.getByRole("link", { name: "Go to Capture" }).click();
      await expect(page.getByRole("tab", { name: "Capture", selected: true })).toBeVisible();
    });
  });
}

test("web export ships Open Graph and Twitter meta tags with a served image", async ({ page }) => {
  await page.goto("/");
  const og = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(og).toBeTruthy();
  for (const name of ['meta[property="og:title"]', 'meta[name="twitter:card"]']) {
    expect(await page.locator(name).count()).toBe(1);
  }
  const image = await page.request.get(new URL(og as string, page.url()).toString());
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toContain("image/png");
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test("system scheme selects the matching theme", async ({ page }) => {
      await page.goto("/");
      await waitForTheme(page, scheme);
      await expect(page.getByText(`Theme: ${scheme}. Switch`)).toBeVisible();
    });

    for (const tab of TABS) {
      test(`${tab.label} has no serious or critical axe violations`, async ({ page }) => {
        await page.goto(tab.path);
        await expect(page.getByRole("tab", { name: tab.label, selected: true })).toBeVisible();
        expect(await blockingViolations(page, scheme)).toEqual([]);
      });
    }
  });
}
