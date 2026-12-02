// Builds docs/demo.gif from the committed screenshots in docs/screenshots.
// Pure JavaScript (gifenc + pngjs, pinned devDependencies): no browser, ffmpeg or system installs.
// The GIF is a slideshow of four still screenshots (not a screen recording). Usage: pnpm demo:gif
import { Buffer } from "node:buffer";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import gifenc from "gifenc";
import { PNG } from "pngjs";

const { GIFEncoder, applyPalette, quantize } = gifenc;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Hold times in milliseconds. They add up to 8 s.
const frames = [
  ["capture-light", 2000],
  ["capture-dark", 2000],
  ["records-light", 2000],
  ["records-dark", 2000],
];

const gif = GIFEncoder();
let size = "";
for (const [file, delay] of frames) {
  const src = PNG.sync.read(readFileSync(join(root, "docs/screenshots", `${file}.png`)));
  const key = `${src.width}x${src.height}`;
  if (size === "") size = key;
  if (key !== size) throw new Error(`${file}.png is ${key}, expected ${size}`);
  const data = new Uint8Array(src.data);
  const palette = quantize(data, 256);
  gif.writeFrame(applyPalette(data, palette), src.width, src.height, { palette, delay });
}
gif.finish();
const bytes = Buffer.from(gif.bytes());
const seconds = frames.reduce((s, f) => s + f[1], 0) / 1000;
writeFileSync(join(root, "docs/demo.gif"), bytes);
process.stdout.write(
  `docs/demo.gif: ${(bytes.length / 1024).toFixed(0)} KB, ${seconds.toFixed(1)} s, ${frames.length} frames, ${size}\n`,
);
if (bytes.length > 3 * 1024 * 1024 || seconds > 10)
  throw new Error("demo.gif exceeds 3 MB or 10 s");
