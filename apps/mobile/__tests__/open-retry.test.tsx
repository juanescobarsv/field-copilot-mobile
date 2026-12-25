import { Text } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { AppProvider } from "../src/components/AppProvider";
import { bootApp } from "../src/boot";
import {
  OPEN_RETRY_DELAYS_MS,
  openWithRetry,
  STORAGE_BUSY_MESSAGE,
  StorageBusyError,
} from "../src/db/open-retry";
import { ThemeProvider } from "../src/theme";

jest.mock("../src/boot", () => ({ bootApp: jest.fn() }));

const LOCKED =
  "Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.";

describe("openWithRetry", () => {
  it("opens once the page being left frees the files", async () => {
    const open = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new Error(LOCKED))
      .mockRejectedValueOnce(new Error(LOCKED))
      .mockResolvedValue("db");
    const sleeps: number[] = [];
    await expect(openWithRetry(open, async (ms) => void sleeps.push(ms))).resolves.toBe("db");
    expect(open).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual(OPEN_RETRY_DELAYS_MS.slice(0, 2));
  });

  it("reports a lock that never clears as another tab", async () => {
    const open = jest.fn(() => Promise.reject(new Error(LOCKED)));
    await expect(openWithRetry(open, async () => {})).rejects.toBeInstanceOf(StorageBusyError);
    expect(open).toHaveBeenCalledTimes(OPEN_RETRY_DELAYS_MS.length + 1);
  });

  it("keeps the original error when the cause is not a lock", async () => {
    const failure = new Error("navigator.storage not available");
    await expect(
      openWithRetry(
        () => Promise.reject(failure),
        async () => {},
      ),
    ).rejects.toBe(failure);
  });
});

describe("AppProvider boot failure", () => {
  const renderApp = () =>
    render(
      <ThemeProvider storage={{ get: () => null, set: () => {} }}>
        <AppProvider>
          <Text>App content</Text>
        </AppProvider>
      </ThemeProvider>,
    );

  it("explains the second tab and boots again on Retry", async () => {
    const boot = jest.mocked(bootApp);
    boot.mockReset();
    boot.mockRejectedValueOnce(new StorageBusyError(new Error(LOCKED)));
    boot.mockReturnValueOnce(new Promise(() => {}));
    await renderApp();
    expect(await screen.findByText("Already open in another tab")).toBeTruthy();
    expect(screen.getByText(STORAGE_BUSY_MESSAGE)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("skeleton")).toBeTruthy();
    expect(boot).toHaveBeenCalledTimes(2);
  });

  it("does not blame another tab for any other failure", async () => {
    jest.mocked(bootApp).mockReset().mockRejectedValueOnce(new Error("disk full"));
    await renderApp();
    expect(await screen.findByText("Local storage unavailable")).toBeTruthy();
    expect(screen.getByText("disk full")).toBeTruthy();
    expect(screen.queryByText("Already open in another tab")).toBeNull();
  });
});
