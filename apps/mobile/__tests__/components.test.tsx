import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { Button, Row, Screen, StatusPill, TextField } from "../src/components";
import { STATUS_PRESENTATION } from "../src/components/StatusPill";
import { ThemeProvider, useTheme, type ThemeStorage } from "../src/theme";
import { colors, size, type Status } from "../src/tokens";

const memory = (initial: string | null = null): ThemeStorage => {
  let value = initial;
  return {
    get: () => value,
    set: (v) => {
      value = v;
    },
  };
};

const wrap = (ui: ReactElement, storage = memory()) =>
  render(<ThemeProvider storage={storage}>{ui}</ThemeProvider>);

const flat = (node: { props: { style?: unknown } }): ViewStyle =>
  StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>) ?? {};

describe("pressable primitives", () => {
  it("Button has a button role and 44 minimum height", async () => {
    await wrap(<Button label="Save" onPress={() => {}} />);
    expect(flat(screen.getByRole("button", { name: "Save" })).minHeight).toBeGreaterThanOrEqual(
      size.touch,
    );
  });

  it("pressable Row has a button role and 44 minimum height", async () => {
    await wrap(<Row label="Open" onPress={() => {}} />);
    expect(flat(screen.getByRole("button", { name: "Open" })).minHeight).toBeGreaterThanOrEqual(
      size.touch,
    );
  });

  it("TextField input is at least 44 high", async () => {
    await wrap(<TextField label="Notes" value="" onChangeText={() => {}} />);
    expect(flat(screen.getByLabelText("Notes")).minHeight).toBeGreaterThanOrEqual(size.touch);
  });
});

describe("StatusPill", () => {
  const all = Object.keys(STATUS_PRESENTATION) as Status[];
  it("covers four statuses", () => expect(all).toHaveLength(4));
  it.each(all)("renders icon and label for %s", async (s) => {
    await wrap(<StatusPill status={s} />);
    expect(screen.getByTestId("status-icon").props.children).toBe(STATUS_PRESENTATION[s].icon);
    expect(screen.getByTestId("status-label").props.children).toBe(STATUS_PRESENTATION[s].label);
  });
});

describe("theme", () => {
  function Harness() {
    const { name, setMode } = useTheme();
    return (
      <Screen testID="screen">
        <Button label="Toggle" onPress={() => setMode(name === "dark" ? "light" : "dark")} />
      </Screen>
    );
  }
  const bg = () => flat(screen.getByTestId("screen")).backgroundColor;

  it("toggle switches the Screen background and persists", async () => {
    const storage = memory("dark");
    await wrap(<Harness />, storage);
    expect(bg()).toBe(colors.dark.bg);
    await fireEvent.press(screen.getByRole("button", { name: "Toggle" }));
    expect(bg()).toBe(colors.light.bg);
    expect(storage.get()).toBe("light");
  });

  it("restores a stored override and ignores invalid values", async () => {
    await wrap(<Harness />, memory("light"));
    expect(bg()).toBe(colors.light.bg);
    await screen.unmount();
    await wrap(<Harness />, memory(null));
    const systemBg = bg();
    await screen.unmount();
    await wrap(<Harness />, memory("neon"));
    expect(bg()).toBe(systemBg);
  });
});
