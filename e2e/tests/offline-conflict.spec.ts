import type { Page } from "@playwright/test";
import { blockingViolations, expect, test, waitForHydration } from "../harness/fixtures.js";

interface Hlc {
  wall: number;
  counter: number;
  node: string;
}

interface Pushed {
  mutationId: string;
  hlc: Hlc;
  value: string;
}

interface Seeded {
  id: string;
  title: string;
  status: string;
}

function compareHlc(a: Hlc, b: Hlc): number {
  if (a.wall !== b.wall) return a.wall < b.wall ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  return a.node === b.node ? 0 : a.node < b.node ? -1 : 1;
}

function trackStatusPushes(page: Page): Pushed[] {
  const pushes: Pushed[] = [];
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.url().endsWith("/api/sync")) return;
    const body = JSON.parse(req.postData() ?? "{}") as {
      mutations: (Pushed & { field: string })[];
    };
    for (const m of body.mutations) if (m.field === "status") pushes.push(m);
  });
  return pushes;
}

async function seeded(apiUrl: string, index: number): Promise<Seeded> {
  const res = await fetch(`${apiUrl}/api/sync?cursor=0`);
  const body = (await res.json()) as { records: { workOrder: Seeded }[] };
  const first = body.records[index];
  if (!first) throw new Error("seed has no records");
  return first.workOrder;
}

async function openRecord(page: Page, title: string): Promise<void> {
  await page.getByRole("tab", { name: "Records" }).click();
  await page.getByLabel("Search records").fill(title);
  await page
    .getByRole("button", { name: `${title} `, exact: false })
    .filter({ hasText: "·" })
    .click();
  await expect(page.getByRole("button", { name: "Back to records" })).toBeVisible();
}

const label = (status: string) =>
  `${status.charAt(0).toUpperCase()}${status.slice(1)}`.replaceAll("_", " ");

async function setStatus(page: Page, status: string): Promise<void> {
  await page.getByRole("button", { name: label(status), exact: true }).click();
  await expect(page.getByRole("button", { name: `✓ ${label(status)}` })).toBeVisible();
}

const offlineSwitch = (page: Page) =>
  page.locator('xpath=//*[@role="switch"][@aria-label="Offline mode"][not(ancestor::*[@inert])]');

const STATUSES = ["open", "in_progress", "blocked", "done"];

function distinctStatuses(current: string): [string, string] {
  const [a, b] = STATUSES.filter((s) => s !== current);
  if (!a || !b) throw new Error("need two statuses other than the current one");
  return [a, b];
}

let nextRecord = 4;
for (const scheme of ["light", "dark"] as const) {
  for (const order of ["A edits first", "B edits first"] as const) {
    const recordIndex = nextRecord++;
    test.describe(`${scheme} theme, ${order}`, () => {
      test("flow 2: offline capture and edit, concurrent edit on B, both converge to the HLC winner", async ({
        browser,
        apiUrl,
      }) => {
        test.setTimeout(90_000);
        const record = await seeded(apiUrl, recordIndex);
        const [aStatus, bStatus] = distinctStatuses(record.status);
        const ctxA = await browser.newContext({ colorScheme: scheme });
        const ctxB = await browser.newContext({ colorScheme: scheme });
        const a = await ctxA.newPage();
        const b = await ctxB.newPage();
        const aPushes = trackStatusPushes(a);
        const bPushes = trackStatusPushes(b);
        let aOffline = false;
        const syncWhileOffline: string[] = [];
        let syncAfterReconnect = 0;
        a.on("request", (req) => {
          if (!req.url().includes("/api/sync")) return;
          if (aOffline) syncWhileOffline.push(`${req.method()} ${req.url()}`);
          else syncAfterReconnect += 1;
        });

        await a.goto("/");
        await waitForHydration(a);
        await expect(a.getByText("Selected", { exact: true })).toBeVisible();
        await b.goto("/");
        await waitForHydration(b);
        await expect(b.getByText("Selected", { exact: true })).toBeVisible();
        await openRecord(b, record.title);

        aOffline = true;
        await offlineSwitch(a).click();
        await expect(offlineSwitch(a)).toBeChecked();
        syncAfterReconnect = 0;

        await a.getByRole("tab", { name: "Capture" }).click();
        await a.getByRole("button", { name: /Play Condenser fan motor/ }).click();
        await expect(a.getByText("Queued for extraction").first()).toBeVisible();
        expect(await blockingViolations(a, scheme)).toEqual([]);

        const editA = async () => {
          await openRecord(a, record.title);
          await setStatus(a, aStatus);
        };
        const editB = async () => {
          await setStatus(b, bStatus);
          await expect
            .poll(async () => (await fetch(`${apiUrl}/api/sync?cursor=0`)).text(), {
              timeout: 15_000,
            })
            .toContain(bPushes[0]?.mutationId ?? "never");
        };
        if (order === "A edits first") {
          await editA();
          await editB();
        } else {
          await editB();
          await editA();
        }
        expect(aPushes).toHaveLength(0);
        expect(syncWhileOffline).toEqual([]);

        await a.getByRole("button", { name: "Back to records" }).click();
        await expect(a.getByRole("button", { name: "Back to records" })).toHaveCount(0);
        await a.getByRole("tab", { name: "Capture" }).click();
        await expect(a.getByRole("tab", { name: "Capture" })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        aOffline = false;
        await offlineSwitch(a).click();
        await expect(offlineSwitch(a)).not.toBeChecked();
        await expect.poll(() => aPushes.length, { timeout: 15_000 }).toBe(1);
        expect(syncAfterReconnect).toBeGreaterThan(0);

        const [mine] = aPushes;
        const [theirs] = bPushes;
        if (!mine || !theirs) throw new Error("missing push");
        const aWins = compareHlc(mine.hlc, theirs.hlc) > 0;
        const winner = aWins ? mine : theirs;
        const loser = aWins ? theirs : mine;
        expect(aWins).toBe(order === "B edits first");

        await a.getByRole("tab", { name: "Sync log" }).click();
        const winnerLine = a.getByText(/^winner /);
        const loserLine = a.getByText(/^loser /);
        await expect(winnerLine).toHaveCount(1, { timeout: 15_000 });
        await expect(loserLine).toHaveCount(1);
        await expect(winnerLine).toContainText(`"${winner.value}" ${winner.mutationId}`);
        await expect(loserLine).toContainText(`"${loser.value}" ${loser.mutationId}`);
        expect(await blockingViolations(a, scheme)).toEqual([]);

        await a.getByRole("tab", { name: "Records" }).click();
        await expect(a.getByText(/^Pending \d+$/)).toHaveCount(0);
        expect(await a.getByText(/^(Synced|Conflict)$/).count()).toBeGreaterThan(0);
        await a.getByRole("tab", { name: "Capture" }).click();
        await expect(a.getByRole("button", { name: "Accept" })).toBeVisible({ timeout: 15_000 });

        await openRecord(a, record.title);
        await expect(a.getByRole("button", { name: `✓ ${label(winner.value)}` })).toBeVisible();
        await expect(a.getByText(/^Pending \d+$/)).toHaveCount(0);

        await b.goto("/");
        await waitForHydration(b);
        await openRecord(b, record.title);
        await expect(b.getByRole("button", { name: `✓ ${label(winner.value)}` })).toBeVisible({
          timeout: 15_000,
        });

        const server = (await (await fetch(`${apiUrl}/api/sync?cursor=0`)).json()) as {
          records: { workOrder: Seeded }[];
        };
        expect(server.records.find((r) => r.workOrder.id === record.id)?.workOrder.status).toBe(
          winner.value,
        );
        await ctxA.close();
        await ctxB.close();
      });
    });
  }
}
