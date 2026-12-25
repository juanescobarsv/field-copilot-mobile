import { expect, test, waitForHydration } from "../harness/fixtures.js";

test("public demo: banner, recorded read flow, replay, blocked write", async ({ page, apiUrl }) => {
  const pushes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/api/sync")) pushes.push(req.url());
  });

  const health = await (await fetch(`${apiUrl}/health`)).json();
  expect(health).toEqual({ ok: true, db: "ok", publicDemo: true });

  await page.goto("/records");
  await waitForHydration(page);
  await expect(page.getByTestId("demo-banner")).toHaveText("Public demo: read-only, recorded data");
  await expect(page.getByText("Sample", { exact: true }).first()).toBeVisible();

  await page.getByRole("tab", { name: "Capture" }).click();
  await expect(page.getByText("Turn a dictated field update into a work-order edit")).toBeVisible();
  await expect(page.getByRole("link", { name: "Source", exact: true })).toHaveAttribute(
    "href",
    "https://github.com/juanescobarsv/field-copilot-mobile",
  );
  const streamed = page.waitForResponse("**/api/extract/stream");
  await page.getByRole("button", { name: /Play Condenser fan motor/ }).click();
  const body = await (await streamed).text();
  expect(body).toContain('"type":"done"');
  await expect(page.getByText(/^Done in/)).toBeVisible();
  await expect(page.getByTestId("demo-banner")).toBeVisible();

  await page.getByRole("button", { name: "Accept" }).scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForTimeout(1_500);
  expect(pushes).toEqual([]);
});

test("public demo: the API refuses a write and an unknown replay input", async ({ apiUrl }) => {
  const write = await fetch(`${apiUrl}/api/sync`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mutations: [] }),
  });
  expect(write.status).toBe(403);
  expect(await write.json()).toEqual({ error: "demo_read_only" });

  const unknown = await fetch(`${apiUrl}/api/extract/stream`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fixture: "not-a-recorded-example" }),
  });
  expect(unknown.status).toBe(404);
  const err = (await unknown.json()) as { error: { code: string; message: string } };
  expect(err.error.code).toBe("demo_replay_only");
  expect(err.error.message).toContain("replays recorded examples");
});

test("public demo: a failed /health at load does not leave demo mode off", async ({ page }) => {
  await page.route("**/health", (route) => route.abort());
  let pushes = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/api/sync")) pushes += 1;
  });
  await page.goto("/");
  await waitForHydration(page);
  await expect(page.getByText("Selected", { exact: true })).toBeVisible();
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);

  await page.getByRole("button", { name: /Play Condenser fan motor/ }).click();
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await page.getByRole("tab", { name: "Sync log" }).click();
  await expect(page.getByTestId("sync-event").first()).toContainText("Synced", { timeout: 10_000 });
  await expect(page.getByText("Sync is blocked")).toHaveCount(0);
  expect(pushes).toBe(1);
});
