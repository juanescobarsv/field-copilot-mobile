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
