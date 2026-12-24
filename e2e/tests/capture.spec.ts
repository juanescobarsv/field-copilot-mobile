import { blockingViolations, expect, test, waitForHydration } from "../harness/fixtures.js";

interface Frame {
  type: string;
  name?: string;
}

function streamFrames(body: string): Frame[] {
  return body
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Frame);
}

const FIELDS = ["notes", "status", "title"];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 1440, height: 900 } });

    test("flow 1: play a fixture, edit, accept, record goes Pending then Synced", async ({
      page,
      apiUrl,
    }) => {
      const edited = `E2E edited title ${scheme}`;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/api/sync", async (route) => {
        if (route.request().method() === "POST") await gate;
        await route.continue();
      });

      await page.goto("/");
      await waitForHydration(page);
      await expect(page.getByText("Selected", { exact: true })).toBeVisible();
      await expect(page.getByText("Transcript fixture").first()).toBeVisible();

      const streamed = page.waitForResponse("**/api/extract/stream");
      await page.getByRole("button", { name: /Play Condenser fan motor/ }).click();
      const frames = streamFrames(await (await streamed).text());
      const doneAt = frames.findIndex((f) => f.type === "done");
      const filled = frames.slice(0, doneAt).flatMap((f) => (f.type === "field" ? [f.name] : []));
      expect(doneAt).toBeGreaterThan(0);
      expect([...filled].sort()).toEqual(FIELDS);

      await expect(page.getByText(/^Done in/)).toBeInViewport();
      await expect(page.getByLabel("Title")).toBeInViewport();
      await expect(page.getByText(/^Confidence \d+%$/)).toHaveCount(FIELDS.length);
      await page.getByLabel("Title").fill(edited);
      await expect(page.getByText("Edited by you")).toBeVisible();
      await page
        .getByText(/^Confidence \d+%$/)
        .last()
        .scrollIntoViewIfNeeded();
      await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
      expect(await blockingViolations(page, scheme)).toEqual([]);

      await page.getByRole("button", { name: "Accept" }).click();
      await expect(page.getByText(/^Saved \d+ changes? to/)).toBeVisible();

      await page.getByRole("tab", { name: "Records" }).click();
      await expect(page.getByLabel("Search records")).toBeVisible();
      await page.getByLabel("Search records").fill(edited);
      await expect(page.getByText(/^Pending \d+$/)).toHaveCount(1);
      release();
      await expect
        .poll(async () => page.getByText(/^Pending \d+$/).count(), { timeout: 15_000 })
        .toBe(0);
      await expect(page.getByText("Synced", { exact: true })).toHaveCount(1);

      const res = await fetch(`${apiUrl}/api/sync?cursor=0`);
      const body = (await res.json()) as { records: { workOrder: { title: string } }[] };
      expect(body.records.map((r) => r.workOrder.title)).toContain(edited);
    });
  });
}
