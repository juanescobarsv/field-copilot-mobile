const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const dist = path.resolve(__dirname, "../dist");
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost").pathname;
  let file = path.join(dist, url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(dist, url.replace(/\/$/, "") + ".html");
  }
  if (!fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[path.extname(file)] ?? "application/octet-stream",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "credentialless",
  });
  fs.createReadStream(file).pipe(res);
});

async function readResult(page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="spike-result"]');
      return el && !el.textContent.includes("pending");
    },
    null,
    { timeout: 20000 },
  );
  return page.textContent('[data-testid="spike-result"]');
}

server.listen(0, async () => {
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${base}/spike-db`);
  const isolated = await page.evaluate(() => crossOriginIsolated);
  const first = await readResult(page);
  await page.reload();
  const second = await readResult(page);
  console.log(JSON.stringify({ crossOriginIsolated: isolated, first, second }));
  await browser.close();
  server.close();
  process.exit(first === "rows-before:0" && second === "rows-before:1" ? 0 : 1);
});
