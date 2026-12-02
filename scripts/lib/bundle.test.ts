import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleSizes } from "./bundle.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "t17-bundle-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("bundleSizes", () => {
  it("counts js raw and gzip bytes separately from other assets", () => {
    mkdirSync(path.join(dir, "_expo"));
    writeFileSync(path.join(dir, "_expo", "app.js"), "const a = 1;\n".repeat(500));
    writeFileSync(path.join(dir, "index.html"), "<html></html>");
    const sizes = bundleSizes(dir);
    expect(sizes.files).toBe(2);
    expect(sizes.jsFiles).toBe(1);
    expect(sizes.jsRawBytes).toBe(6500);
    expect(sizes.jsGzipBytes).toBeGreaterThan(0);
    expect(sizes.jsGzipBytes).toBeLessThan(sizes.jsRawBytes);
    expect(sizes.totalRawBytes).toBe(6500 + 13);
  });

  it("reports zero js for a directory without scripts", () => {
    writeFileSync(path.join(dir, "index.html"), "<html></html>");
    expect(bundleSizes(dir).jsFiles).toBe(0);
  });
});
