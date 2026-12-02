import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { assertLiveAllowed } from "../ci-guard.js";
import { LlmError } from "../errors.js";
import type { LlmProvider, LlmRequest, LlmResponse, ModelTier } from "../types.js";

export const DEFAULT_CLI_TIMEOUT_MS = 60_000;
export const MAX_CLI_OUTPUT_BYTES = 2 * 1024 * 1024;

export function buildClaudeArgs(input: { model: string; systemPromptFile: string }): string[] {
  return [
    "-p",
    "--model",
    input.model,
    "--output-format",
    "json",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disallowedTools",
    "mcp__*",
    "--system-prompt-file",
    input.systemPromptFile,
    "--max-turns",
    "1",
    "--no-session-persistence",
    "--disable-slash-commands",
  ];
}

export const CHILD_ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "TERM",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "CLAUDE_CONFIG_DIR",
] as const;

const DENIED_ENV = /^(DATABASE_URL|ANTHROPIC_|AWS_|CLAUDE_CODE_)/;

export function buildChildEnv(source: Record<string, string | undefined>): Record<string, string> {
  const allowed: readonly string[] = CHILD_ENV_ALLOWLIST;
  return Object.fromEntries(
    Object.entries(source).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && allowed.includes(entry[0]) && !DENIED_ENV.test(entry[0]),
    ),
  );
}

const cliResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string(),
  usage: z
    .object({
      input_tokens: z.number().default(0),
      output_tokens: z.number().default(0),
      cache_read_input_tokens: z.number().nullish(),
      cache_creation_input_tokens: z.number().nullish(),
    })
    .default({ input_tokens: 0, output_tokens: 0 }),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

export type SpawnLike = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string | undefined>; shell: false; detached: true },
) => ChildProcess;

export interface ClaudeCliConfig {
  binary?: string;
  timeoutMs?: number;
  models?: Partial<Record<ModelTier, string>>;
  env?: Record<string, string | undefined>;
  spawn?: SpawnLike;
  ci?: boolean;
  maxOutputBytes?: number;
}

const DEFAULT_MODELS: Record<ModelTier, string> = { fast: "haiku", smart: "sonnet" };

function renderPrompt(req: LlmRequest): string {
  const only = req.messages[0];
  if (req.messages.length === 1 && only?.role === "user") return only.content;
  const nonce = globalThis.crypto.randomUUID();
  const blocks = req.messages.map(
    (m) => `<turn-${nonce} role="${m.role}">\n${m.content}\n</turn-${nonce}>`,
  );
  return `The conversation follows as turn blocks delimited by turn-${nonce}. Reply as the assistant to the last user turn.\n\n${blocks.join("\n")}`;
}

function toSpawnError(err: unknown, binary: string): LlmError {
  if ((err as { code?: string } | null)?.code === "ENOENT") {
    return new LlmError("cli_missing", `claude CLI not found (looked for "${binary}").`, {
      cause: err,
    });
  }
  return new LlmError("cli_exit", "claude CLI could not be started.", { cause: err });
}

interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

function run(
  spawnFn: SpawnLike,
  binary: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string | undefined> },
  stdin: string,
  timeoutMs: number,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(binary, args, { ...opts, shell: false, detached: true });
    } catch (err) {
      reject(toSpawnError(err, binary));
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const killTree = () => {
      try {
        if (child.pid === undefined) throw new Error("no pid");
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const onAbort = () => {
      killTree();
      finish(() => reject(new LlmError("cli_exit", "claude CLI call was aborted.")));
    };
    function finish(fn: () => void) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    }
    const timer = setTimeout(() => {
      killTree();
      finish(() =>
        reject(new LlmError("cli_timeout", `claude CLI did not finish within ${timeoutMs} ms.`)),
      );
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    const overflow = () => {
      killTree();
      finish(() =>
        reject(new LlmError("invalid_output", `claude CLI output exceeded ${maxBytes} bytes.`)),
      );
    };
    child.stdout?.on("data", (d: string) => {
      stdout += d;
      if (stdout.length > maxBytes) overflow();
    });
    child.stderr?.on("data", (d: string) => {
      stderr += d;
      if (stderr.length > maxBytes) overflow();
    });
    child.on("error", (err) => finish(() => reject(toSpawnError(err, binary))));
    child.on("close", (code) => finish(() => resolve({ stdout, stderr, code })));
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(stdin);
  });
}

export function parseClaudeCliOutput(stdout: string, model: string, started: number): LlmResponse {
  let parsed: z.infer<typeof cliResultSchema>;
  try {
    parsed = cliResultSchema.parse(JSON.parse(stdout));
  } catch (err) {
    throw new LlmError("invalid_output", "claude CLI output was not the expected JSON.", {
      cause: err,
    });
  }
  if (parsed.is_error) throw new LlmError("cli_exit", "claude CLI reported an error result.");
  const usage = parsed.usage;
  return {
    text: parsed.result,
    usage: {
      inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    },
    model: Object.keys(parsed.modelUsage ?? {})[0] ?? model,
    provider: "claude-cli",
    latencyMs: Date.now() - started,
  };
}

export function createClaudeCliProvider(config: ClaudeCliConfig = {}): LlmProvider {
  assertLiveAllowed("claude-cli", config.ci);
  const binary = config.binary ?? "claude";
  const timeoutMs = config.timeoutMs ?? DEFAULT_CLI_TIMEOUT_MS;
  const spawnFn: SpawnLike = config.spawn ?? (nodeSpawn as unknown as SpawnLike);
  const models = { ...DEFAULT_MODELS, ...config.models };

  return {
    name: "claude-cli",
    async complete(req, signal) {
      const started = Date.now();
      const model = models[req.tier];
      const cwd = await mkdtemp(join(tmpdir(), "field-claude-"));
      try {
        const systemPromptFile = join(cwd, "system.txt");
        await writeFile(systemPromptFile, req.system, "utf8");
        const { stdout, stderr, code } = await run(
          spawnFn,
          binary,
          buildClaudeArgs({ model, systemPromptFile }),
          { cwd, env: buildChildEnv(config.env ?? {}) },
          renderPrompt(req),
          timeoutMs,
          config.maxOutputBytes ?? MAX_CLI_OUTPUT_BYTES,
          signal,
        );
        if (code !== 0) {
          const firstLine = stderr.trim().split("\n")[0]?.slice(0, 200) ?? "";
          throw new LlmError(
            "cli_exit",
            `claude CLI exited with code ${code}. ${firstLine}`.trim(),
          );
        }
        return parseClaudeCliOutput(stdout, model, started);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  };
}
