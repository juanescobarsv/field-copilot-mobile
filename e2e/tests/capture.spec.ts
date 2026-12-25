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

test("a queued capture survives an API outage and a reload, and keeps the old notes", async ({
  page,
  apiUrl,
}) => {
  const records = async () => {
    const res = await fetch(`${apiUrl}/api/sync?cursor=0`);
    type Order = { id: string; notes: string; transcript: string };
    return ((await res.json()) as { records: { workOrder: Order }[] }).records.map(
      (r) => r.workOrder,
    );
  };
  await page.goto("/");
  await waitForHydration(page);
  await expect(page.getByText("Selected", { exact: true })).toBeVisible();
  const before = await records();

  await page.getByRole("switch", { name: "Offline mode" }).click();
  await page.getByRole("button", { name: /Play Backflow preventer/ }).click();
  await expect(page.getByText("Queued for extraction").first()).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const queuedText = page.getByText(/^Started on the leaking backflow preventer/);
  await expect(queuedText).toBeVisible();
  expect((await queuedText.boundingBox())?.width).toBeGreaterThan(300);

  await page.route("**/api/extract/stream", (route) => route.fulfill({ status: 503 }));
  await page.getByRole("switch", { name: "Offline mode" }).click();
  await expect(page.getByText("Failed: extraction stream failed: 503")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(1);
  expect(await blockingViolations(page, "light")).toEqual([]);

  await page.unroute("**/api/extract/stream");
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText(/^Saved \d+ changes? to/)).toBeVisible();
  await expect(page.getByText("Queued for extraction")).toHaveCount(0);

  await expect
    .poll(async () => (await records()).filter((r) => r.transcript.includes("backflow")).length, {
      timeout: 15_000,
    })
    .toBe(1);
  const after = (await records()).find((r) => r.transcript.includes("backflow"));
  const old = before.find((r) => r.id === after?.id)?.notes ?? "";
  expect(old).not.toBe("");
  expect(after?.notes.startsWith(`${old}\n`)).toBe(true);
});
