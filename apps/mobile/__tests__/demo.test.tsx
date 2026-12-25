import { render, screen } from "@testing-library/react-native";
import { createHttpTransport } from "@field/shared";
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

  it("reads the flag from a 503, so a cold database does not hide demo mode", async () => {
    expect(await fetchPublicDemo("http://x", reply(false, { db: "down", publicDemo: true }))).toBe(
      true,
    );
  });

  it("is off when /health lacks the flag and unknown when it gives no answer", async () => {
    expect(await fetchPublicDemo("http://x", reply(true, { ok: true, db: "ok" }))).toBe(false);
    expect(await fetchPublicDemo("http://x", reply(true, null))).toBe(false);
    expect(
      await fetchPublicDemo("http://x", async () => {
        throw new Error("down");
      }),
    ).toBeNull();
  });

  it("demo transport never pushes and still pulls", async () => {
    const pull = jest.fn(async () => ({ records: [], cursor: 0 }));
    const push = jest.fn();
    const t = demoTransport({ push, pull }, { isDemo: () => true, enable: jest.fn() });
    await expect(t.push([])).rejects.toThrow(DEMO_PUSH_REFUSED);
    await t.pull(3, "node-1");
    expect(push).not.toHaveBeenCalled();
    expect(pull).toHaveBeenCalledWith(3, "node-1");
  });

  it("a demo_read_only refusal turns demo mode on, any other failure does not", async () => {
    const refuse = (body: unknown, status: number) => {
      const enable = jest.fn();
      const remote = createHttpTransport(
        "http://x",
        async () => ({ ok: false, status, json: async () => body }) as Response,
      );
      return { enable, push: demoTransport(remote, { isDemo: () => false, enable }).push([]) };
    };
    const demo = refuse({ error: "demo_read_only" }, 403);
    await expect(demo.push).rejects.toThrow(DEMO_PUSH_REFUSED);
    expect(demo.enable).toHaveBeenCalledTimes(1);
    const other = refuse({ error: "forbidden" }, 403);
    await expect(other.push).rejects.toThrow("sync request failed: 403 forbidden");
    expect(other.enable).not.toHaveBeenCalled();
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
    expect(await fetchPublicDemo("http://x", () => new Promise(() => {}), 20)).toBeNull();
  });

  it("demo store hides queued edits from the engine only while demo mode is on", () => {
    const queued = [{ mutationId: "m1" }];
    const store = { readOutbox: jest.fn(() => queued), getCursor: () => 7, nodeId: () => "node-1" };
    let on = false;
    const wrapped = demoStore(store as never, { isDemo: () => on });
    expect(wrapped.readOutbox(10)).toEqual(queued);
    expect(wrapped.nodeId()).toBe("node-1");
    on = true;
    expect(wrapped.nodeId()).toBeUndefined();
    expect(wrapped.readOutbox(10)).toEqual([]);
    expect(wrapped.getCursor()).toBe(7);
  });
});
