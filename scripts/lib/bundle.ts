import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

export type BundleSizes = {
  files: number;
  jsFiles: number;
  jsRawBytes: number;
  jsGzipBytes: number;
  totalRawBytes: number;
};

const COMPRESSIBLE = new Set([".js", ".hbc"]);

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

export function bundleSizes(dir: string): BundleSizes {
  const files = listFiles(dir);
  const sizes: BundleSizes = {
    files: files.length,
    jsFiles: 0,
    jsRawBytes: 0,
    jsGzipBytes: 0,
    totalRawBytes: 0,
  };
  for (const file of files) {
    const bytes = readFileSync(file);
    sizes.totalRawBytes += bytes.length;
    if (COMPRESSIBLE.has(path.extname(file))) {
      sizes.jsFiles++;
      sizes.jsRawBytes += bytes.length;
      sizes.jsGzipBytes += gzipSync(bytes, { level: 9 }).length;
    }
  }
  return sizes;
}
