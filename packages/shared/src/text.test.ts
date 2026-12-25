import { describe, expect, it } from "vitest";
import { isStorable, toStorableText } from "./text.js";

describe("storable text", () => {
  it("finds unpaired surrogates and NUL at any depth, in values and keys", () => {
    for (const bad of [
      "a\ud83d",
      "\ude00a",
      "a\0",
      ["a", ["\0"]],
      { a: { b: "\ud83d" } },
      { "\0": 1 },
    ])
      expect(isStorable(bad), JSON.stringify(bad)).toBe(false);
    for (const good of ["", "caf\u00e9 \u{1f600}", 1, null, undefined, [], { a: ["b", 2, false] }])
      expect(isStorable(good), JSON.stringify(good)).toBe(true);
  });

  it("does not overflow the stack on deep nesting", () => {
    let deep: unknown = "\0";
    for (let i = 0; i < 50_000; i++) deep = [deep];
    expect(isStorable(deep)).toBe(false);
  });

  it("replaces only what cannot be stored", () => {
    expect(toStorableText("a\ud83d b\0 \u{1f600}")).toBe("a\ufffd b\ufffd \u{1f600}");
  });
});
