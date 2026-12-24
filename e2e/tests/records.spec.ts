import { blockingViolations, expect, test, waitForHydration } from "../harness/fixtures.js";

interface Seeded {
  id: string;
  title: string;
}

async function seededOrders(apiUrl: string): Promise<Seeded[]> {
  const res = await fetch(`${apiUrl}/api/sync?cursor=0`);
  const body = (await res.json()) as { records: { workOrder: Seeded }[] };
  return body.records.map((r) => r.workOrder);
}

test("seeded list shows the Sample badge, search narrows to one, deep link opens it", async ({
  page,
  apiUrl,
}) => {
  const orders = await seededOrders(apiUrl);
  expect(orders.length).toBeGreaterThan(1);
  const target = first(orders);

  await page.goto("/records");
  await waitForHydration(page);
  await expect(page.getByText("Sample", { exact: true })).toHaveCount(orders.length);
  await expect(page.getByText("Synced", { exact: true })).toHaveCount(orders.length);

  await page.getByLabel("Search records").fill(target.title);
  await expect(page.getByText("Synced", { exact: true })).toHaveCount(1);
  await expect(page.getByText(target.title, { exact: true })).toHaveCount(1);

  const detail = await page.goto(`/records/${target.id}`);
  expect(detail?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: target.title })).toBeVisible();
  await expect(page.getByText("Synced", { exact: true })).toHaveCount(1);
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test("records list and detail have no serious or critical axe violations", async ({
      page,
      apiUrl,
    }) => {
      const orders = await seededOrders(apiUrl);
      await page.goto("/records");
      await expect(page.getByText("Synced", { exact: true })).toHaveCount(orders.length);
      expect(await blockingViolations(page, scheme)).toEqual([]);
      await page.goto(`/records/${first(orders).id}`);
      await expect(page.getByText("Synced", { exact: true })).toHaveCount(1);
      expect(await blockingViolations(page, scheme)).toEqual([]);
    });
  });
}

function first(orders: Seeded[]): Seeded {
  const [head] = orders;
  if (!head) throw new Error("no seeded orders");
  return head;
}
