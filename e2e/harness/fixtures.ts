import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

const BLOCKING = new Set(["serious", "critical"]);

export interface Violation {
  id: string;
  impact: string | null | undefined;
  targets: string[];
}

export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const tabs = document.querySelector('[role="tablist"], [role="heading"]');
    return !!tabs && Object.keys(tabs).some((key) => key.startsWith("__reactFiber"));
  });
}

export const BACKGROUND = { light: "rgb(251, 251, 252)", dark: "rgb(11, 11, 12)" } as const;

export async function waitForTheme(page: Page, scheme: keyof typeof BACKGROUND): Promise<void> {
  await waitForHydration(page);
  await page.waitForFunction(
    (expected) =>
      Array.from(document.querySelectorAll("div, main")).some(
        (el) => getComputedStyle(el).backgroundColor === expected,
      ),
    BACKGROUND[scheme],
  );
}

export async function blockingViolations(
  page: Page,
  scheme: keyof typeof BACKGROUND,
): Promise<Violation[]> {
  await waitForTheme(page, scheme);
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((v) => v.impact && BLOCKING.has(v.impact))
    .map((v) => ({ id: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) }));
}

export const test = base.extend<{ apiUrl: string }>({
  baseURL: async ({}, use) => {
    const url = process.env.E2E_WEB_URL;
    if (!url) throw new Error("E2E_WEB_URL is not set; global setup did not run");
    await use(url);
  },
  apiUrl: async ({}, use) => {
    const url = process.env.E2E_API_URL;
    if (!url) throw new Error("E2E_API_URL is not set; global setup did not run");
    await use(url);
  },
});

export { expect };
