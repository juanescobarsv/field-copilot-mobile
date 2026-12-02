import { render, screen } from "@testing-library/react-native";
import { DemoBanner, DemoFrame } from "../src/components/DemoBanner";
import {
  DEMO_BANNER_TEXT,
  DEMO_PUSH_REFUSED,
  demoStore,
  demoTransport,
  fetchPublicDemo,
} from "../src/demo";
import { ThemeProvider } from "../src/theme";

const reply = (ok: boolean, body: unknown) => async () => ({ ok, json: async () => body });

describe("public demo client", () => {
  it("detects demo mode from /health", async () => {
    expect(await fetchPublicDemo("http://x", reply(true, { ok: true, publicDemo: true }))).toBe(
      true,
    );
  });

  it("is off when /health lacks the flag, fails, or is unreachable", async () => {
    expect(await fetchPublicDemo("http://x", reply(true, { ok: true, db: "ok" }))).toBe(false);
    expect(await fetchPublicDemo("http://x", reply(false, { publicDemo: true }))).toBe(false);
    expect(await fetchPublicDemo("http://x", reply(true, null))).toBe(false);
    expect(
      await fetchPublicDemo("http://x", async () => {
        throw new Error("down");
      }),
    ).toBe(false);
  });

  it("demo transport never pushes and still pulls", async () => {
    const pull = jest.fn(async () => ({ records: [], cursor: 0 }));
    const push = jest.fn();
    const t = demoTransport({ push, pull });
    await expect(t.push([])).rejects.toThrow(DEMO_PUSH_REFUSED);
    await t.pull(3);
    expect(push).not.toHaveBeenCalled();
    expect(pull).toHaveBeenCalledWith(3);
  });

  it("renders the banner with the exact text", async () => {
    await render(
      <ThemeProvider storage={{ get: () => null, set: () => {} }}>
        <DemoBanner />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("demo-banner")).toBeTruthy();
    expect(screen.getByText(DEMO_BANNER_TEXT)).toBeTruthy();
  });

  it("shows the banner only in demo mode", async () => {
    const theme = { get: () => null, set: () => {} };
    const { rerender } = await render(
      <ThemeProvider storage={theme}>
        <DemoFrame demo={false}>{null}</DemoFrame>
      </ThemeProvider>,
    );
    expect(screen.queryByTestId("demo-banner")).toBeNull();
    await rerender(
      <ThemeProvider storage={theme}>
        <DemoFrame demo>{null}</DemoFrame>
      </ThemeProvider>,
    );
    expect(screen.getByTestId("demo-banner")).toBeTruthy();
  });

  it("gives up on a hung /health instead of blocking boot", async () => {
    expect(await fetchPublicDemo("http://x", () => new Promise(() => {}), 20)).toBe(false);
  });

  it("demo store hides queued edits from the engine but keeps them in the outbox", () => {
    const queued = [{ mutationId: "m1" }];
    const store = { readOutbox: jest.fn(() => queued), getCursor: () => 7 };
    const wrapped = demoStore(store as never);
    expect(wrapped.readOutbox(10)).toEqual([]);
    expect(wrapped.getCursor()).toBe(7);
    expect(store.readOutbox).not.toHaveBeenCalled();
  });
});
