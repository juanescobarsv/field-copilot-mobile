import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const distDir = path.join(root, "apps/mobile/dist");
const apiDir = path.join(root, "apps/api");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
};

export function resolveAsset(dir: string, urlPath: string): string | null {
  let clean: string;
  try {
    clean = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  } catch {
    return null;
  }
  for (const candidate of [clean, `${clean}.html`, path.join(clean, "index.html")]) {
    const file = path.join(dir, candidate);
    const rel = path.relative(dir, file);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

async function proxyToApi(req: IncomingMessage, res: ServerResponse, apiUrl: string) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const upstream = await fetch(`${apiUrl}${req.url}`, {
    method: req.method,
    headers: { "content-type": req.headers["content-type"] ?? "application/json" },
    ...(body.length > 0 ? { body } : {}),
  });
  res.writeHead(upstream.status, {
    "Content-Type": upstream.headers.get("content-type") ?? "application/json",
  });
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

export function serveDist(dir: string, apiUrl?: string): Promise<Server> {
  const server = createServer((req, res) => {
    if (apiUrl && (req.url?.startsWith("/api/") || req.url === "/health")) {
      proxyToApi(req, res, apiUrl).catch(() => res.writeHead(502).end());
      return;
    }
    const file = resolveAsset(dir, req.url ?? "/") ?? path.join(dir, "index.html");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    res.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
    createReadStream(file)
      .on("error", () => res.writeHead(404).end())
      .pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function adminUrl(): string {
  return process.env.DATABASE_URL ?? "postgres://field:field@localhost:5435/postgres";
}

function run(args: string[], env: NodeJS.ProcessEnv): void {
  const result = spawnSync("pnpm", args, { cwd: root, env, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`pnpm ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  }
}

async function waitForHealth(url: string, child: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`api exited with code ${child.exitCode}`);
    try {
      if ((await fetch(`${url}/health`)).ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`api did not become healthy at ${url}`);
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

export interface Stack {
  webUrl: string;
  apiUrl: string;
  stop(): Promise<void>;
}

export async function startStack(): Promise<Stack> {
  if (!existsSync(path.join(distDir, "index.html"))) {
    throw new Error(`missing web export at ${distDir}; run pnpm build first`);
  }
  const dbName = `field_e2e_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: adminUrl(), max: 1 });
  await admin.query(`CREATE DATABASE ${dbName}`);
  const target = new URL(adminUrl());
  target.pathname = `/${dbName}`;
  const databaseUrl = target.toString();

  let api: ChildProcess | undefined;
  let web: Server | undefined;
  const stop = async () => {
    api?.kill("SIGTERM");
    web?.closeAllConnections();
    await new Promise<void>((resolve) => (web ? web.close(() => resolve()) : resolve()));
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  };

  try {
    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      LOG_LEVEL: "silent",
      DEMO_MODE: "true",
      AI_PROVIDER: "replay",
      ...(process.env.E2E_PUBLIC_DEMO === "1" ? { PUBLIC_DEMO: "1" } : {}),
    };
    run(["--filter", "@field/api", "db:migrate"], env);
    run(["--filter", "@field/api", "db:seed"], env);
    const apiPort = await freePort();
    api = spawn(process.execPath, ["--import", "tsx", "src/demo-server.ts"], {
      cwd: apiDir,
      env: { ...env, API_PORT: String(apiPort) },
      stdio: "inherit",
    });
    const apiUrl = `http://127.0.0.1:${apiPort}`;
    await waitForHealth(apiUrl, api);
    web = await serveDist(distDir, apiUrl);
    const webUrl = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
    return { webUrl, apiUrl, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
