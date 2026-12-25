import type { Page } from "@playwright/test";
import { BACKGROUND, expect, test, waitForTheme } from "../harness/fixtures.js";

/** The color a visitor sees in the middle of the page: the topmost opaque background. */
function visibleBackground(page: Page): Promise<string> {
  return page.evaluate(() => {
    for (const el of document.elementsFromPoint(innerWidth / 2, innerHeight / 2)) {
      const color = getComputedStyle(el).backgroundColor;
      if (color !== "rgba(0, 0, 0, 0)") return color;
    }
    return "none";
  });
}

/** Waits until the old screen is no longer on top. A tab left behind stays in the document. */
async function waitForEmptyScreen(page: Page): Promise<void> {
  await page.waitForFunction(
    () => !document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('[role="main"]'),
  );
}

const SCREENS = [
  {
    name: "a record",
    chunk: /\/web\/(\[|%5B)id(\]|%5D)-[^/]+\.js$/,
    open: (page: Page) =>
      page
        .getByTestId(/^record-/)
        .first()
        .click(),
    loaded: (page: Page) => page.getByText("Change status"),
  },
  {
    name: "the Capture tab",
    chunk: /\/web\/index-[^/]+\.js$/,
    open: (page: Page) => page.getByRole("tab", { name: "Capture" }).click(),
    loaded: (page: Page) => page.getByText("Live transcript"),
  },
];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    for (const screen of SCREENS) {
      test(`keeps the theme background while ${screen.name} loads for the first time`, async ({
        page,
      }) => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        await page.route(screen.chunk, async (route) => {
          await gate;
          await route.continue();
        });
        await page.goto("/records");
        await waitForTheme(page, scheme);
        await expect(page.getByTestId(/^record-/).first()).toBeVisible();

        const requested = page.waitForRequest(screen.chunk);
        await screen.open(page);
        await requested;
        await waitForEmptyScreen(page);
        expect(await visibleBackground(page)).toBe(BACKGROUND[scheme]);

        release();
        await expect(screen.loaded(page)).toBeVisible();
      });
    }
  });
}
