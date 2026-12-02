import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type FixtureMap,
  type LlmProvider,
  type LlmRequest,
  LlmError,
  PROVIDER_NAMES,
  MAX_JSON_SCAN_CHARS,
  completeStructured,
  extractFirstJsonObject,
  createProvider,
  createRecorder,
  parseAiEnv,
  replayKey,
  serializeFixtures,
} from "./index.js";
import { createAnthropicApiProvider, toLlmResponse } from "./providers/anthropic-api.js";
import {
  type SpawnLike,
  buildChildEnv,
  createClaudeCliProvider,
  parseClaudeCliOutput,
} from "./providers/claude-cli.js";
import { createReplayProvider } from "./providers/replay.js";
import { createFakeProvider } from "./testing.js";

const REQUEST: LlmRequest = {
  feature: "extract",
  tier: "fast",
  promptVersion: "p-test",
  system: "SYSTEM",
  messages: [{ role: "user", content: "replace the filter" }],
  maxOutputTokens: 100,
  replay: { input: "replace the filter", step: 0 },
  requestId: "req-1",
};
const ANSWER = '{"status":"done"}';
const TEST_TIMEOUT = 5_000;

async function fixturesFor(text: string): Promise<FixtureMap> {
  const key = await replayKey({
    feature: REQUEST.feature,
    promptVersion: REQUEST.promptVersion,
    input: REQUEST.replay.input,
    step: REQUEST.replay.step,
  });
  return {
    [key]: {
      feature: REQUEST.feature,
      input: REQUEST.replay.input,
      step: REQUEST.replay.step,
      text,
      usage: { inputTokens: 4, outputTokens: 6 },
      model: "recorded-model",
      provider: "claude-cli",
      promptVersion: REQUEST.promptVersion,
      recordedAt: new Date(0).toISOString(),
    },
  };
}

function spawnReturning(stdout: string, code = 0): SpawnLike {
  return () => {
    const child = new EventEmitter() as ChildProcess;
    const out = new PassThrough();
    const err = new PassThrough();
    Object.assign(child, { stdin: new PassThrough(), stdout: out, stderr: err, kill: () => true });
    setImmediate(() => {
      out.write(stdout);
      out.end();
      err.end();
      setImmediate(() => child.emit("close", code));
    });
    return child;
  };
}

const cliWire = JSON.stringify({
  is_error: false,
  result: ANSWER,
  usage: { input_tokens: 4, output_tokens: 6 },
  modelUsage: { "wire-model": {} },
});

const apiWire = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "wire-model",
  content: [{ type: "text", text: ANSWER, citations: null }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 4, output_tokens: 6 },
} as unknown as Parameters<typeof toLlmResponse>[0];

describe("provider contract", () => {
  const impls: { name: string; make: () => Promise<LlmProvider> }[] = [
    {
      name: "replay",
      make: async () => createProvider("replay", { fixtures: await fixturesFor(ANSWER) }),
    },
    {
      name: "fake",
      make: async () =>
        createFakeProvider(
          Array.from({ length: 2 }, () => ({
            text: ANSWER,
            usage: { inputTokens: 4, outputTokens: 6 },
          })),
        ),
    },
    {
      name: "claude-cli",
      make: async () =>
        createClaudeCliProvider({ ci: false, spawn: spawnReturning(cliWire), binary: "claude" }),
    },
    {
      name: "api",
      make: async () =>
        createAnthropicApiProvider({
          ci: false,
          client: { messages: { create: async () => apiWire } },
        }),
    },
  ];

  for (const impl of impls) {
    it(
      `${impl.name} returns the answer with usage and the request untouched`,
      async () => {
        const provider = await impl.make();
        const before = structuredClone(REQUEST);
        const res = await provider.complete(REQUEST);
        expect(res.text).toBe(ANSWER);
        expect(res.usage.inputTokens).toBe(4);
        expect(res.usage.outputTokens).toBe(6);
        expect(res.provider).toBe(provider.name);
        expect(REQUEST).toEqual(before);
        expect((await provider.complete(REQUEST)).text).toBe(ANSWER);
      },
      TEST_TIMEOUT,
    );
  }

  it("claude-cli maps a non-zero exit and an error result to typed errors", async () => {
    const exit = createClaudeCliProvider({ ci: false, spawn: spawnReturning("", 2) });
    await expect(exit.complete(REQUEST)).rejects.toMatchObject({ code: "cli_exit" });
    expect(() => parseClaudeCliOutput('{"is_error":true,"result":"x"}', "m", 0)).toThrow(
      expect.objectContaining({ code: "cli_exit" }),
    );
    expect(() => parseClaudeCliOutput("not json", "m", 0)).toThrow(
      expect.objectContaining({ code: "invalid_output" }),
    );
  });

  it("api maps a transport failure to api_error and a missing key to api_error", async () => {
    const boom = createAnthropicApiProvider({
      ci: false,
      client: {
        messages: {
          create: async () => {
            throw Object.assign(new Error("boom"), { status: 529 });
          },
        },
      },
    });
    await expect(boom.complete(REQUEST)).rejects.toMatchObject({ code: "api_error" });
    await expect(createAnthropicApiProvider({ ci: false }).complete(REQUEST)).rejects.toMatchObject(
      { code: "api_error" },
    );
  });
});

describe("replay", () => {
  it("throws replay_miss naming the key", async () => {
    const key = await replayKey({
      feature: REQUEST.feature,
      promptVersion: REQUEST.promptVersion,
      input: REQUEST.replay.input,
      step: REQUEST.replay.step,
    });
    const err = await createReplayProvider({})
      .complete(REQUEST)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("replay_miss");
    expect((err as LlmError).message).toContain(key);
  });

  it("hits despite case and whitespace differences in the input", async () => {
    const provider = createReplayProvider(await fixturesFor(ANSWER));
    const res = await provider.complete({
      ...REQUEST,
      replay: { input: "  Replace   THE filter ", step: 0 },
    });
    expect(res.text).toBe(ANSWER);
  });

  it("recorder records a miss once, then serves it from the store", async () => {
    const fixtures: FixtureMap = {};
    const inner = createFakeProvider([ANSWER]);
    const recorder = createRecorder(inner, { fixtures, now: () => new Date(0) });
    expect((await recorder.complete(REQUEST)).provider).toBe("fake");
    expect((await recorder.complete(REQUEST)).provider).toBe("replay");
    expect(inner.requests).toHaveLength(1);
    expect(Object.keys(fixtures)).toHaveLength(1);
    expect(serializeFixtures(fixtures).endsWith("\n")).toBe(true);
    expect((await createReplayProvider(fixtures).complete(REQUEST)).text).toBe(ANSWER);
  });
});

describe("structured output", () => {
  const schema = z.object({ status: z.string() });

  it("repairs invalid then valid JSON with repairs: 1", async () => {
    const provider = createFakeProvider(["not json at all", ANSWER]);
    const out = await completeStructured(provider, REQUEST, schema);
    expect(out.data).toEqual({ status: "done" });
    expect(out.repairs).toBe(1);
    expect(provider.requests[1]?.replay.step).toBe(100);
    expect(provider.requests[1]?.messages).toHaveLength(3);
  });

  it("returns repairs: 0 on a valid first reply", async () => {
    const out = await completeStructured(createFakeProvider([ANSWER]), REQUEST, schema);
    expect(out.repairs).toBe(0);
  });

  it("throws schema_invalid after two invalid replies", async () => {
    const provider = createFakeProvider(['{"status":1}', "{}"]);
    await expect(completeStructured(provider, REQUEST, schema)).rejects.toMatchObject({
      code: "schema_invalid",
    });
    expect(provider.requests).toHaveLength(2);
  });
});

describe("factory and env", () => {
  it("refuses claude-cli and api with CI=true", () => {
    expect(() => createProvider("claude-cli", { ci: true })).toThrow(
      expect.objectContaining({ code: "live_disabled_in_ci" }),
    );
    expect(() => createProvider("api", { ci: true })).toThrow(
      expect.objectContaining({ code: "live_disabled_in_ci" }),
    );
  });

  it("constructs claude-cli and api when CI is off", () => {
    expect(createProvider("claude-cli", { ci: false }).name).toBe("claude-cli");
    expect(createProvider("api", { ci: false }).name).toBe("api");
    expect(createProvider("replay").name).toBe("replay");
  });

  it("validates AI_PROVIDER and defaults to replay", () => {
    expect(parseAiEnv({})).toBe("replay");
    for (const name of PROVIDER_NAMES) expect(parseAiEnv({ AI_PROVIDER: name })).toBe(name);
    expect(() => parseAiEnv({ AI_PROVIDER: "fake" })).toThrow();
  });

  it("strips credentials from the child environment and keeps allowed keys", () => {
    const keyName = ["ANTHROPIC", "API", "KEY"].join("_");
    const env = buildChildEnv({ PATH: "/bin", [keyName]: "x", DATABASE_URL: "y", HOME: "/h" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/h" });
  });
});

describe("ci environment guard", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses live providers when the CI environment variable is set", () => {
    vi.stubEnv("CI", "true");
    expect(() => createProvider("claude-cli")).toThrow(
      expect.objectContaining({ code: "live_disabled_in_ci" }),
    );
    expect(() => createProvider("api")).toThrow(
      expect.objectContaining({ code: "live_disabled_in_ci" }),
    );
    vi.stubEnv("CI", "");
    expect(createProvider("claude-cli").name).toBe("claude-cli");
  });
});

describe("extractFirstJsonObject", () => {
  it("finds an object within the cap and refuses input above it", () => {
    expect(extractFirstJsonObject('x {"a":1} y')).toBe('{"a":1}');
    const padded = `${" ".repeat(MAX_JSON_SCAN_CHARS)}{"a":1}`;
    expect(extractFirstJsonObject(padded)).toBeNull();
  });
});

describe("claude-cli default environment", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("passes the process environment through the allowlist", async () => {
    vi.stubEnv("PATH", "/stub/bin");
    vi.stubEnv("DATABASE_URL", "postgres://stub");
    let seen: Record<string, string | undefined> = {};
    const spawn: SpawnLike = (cmd, args, options) => {
      seen = options.env;
      return spawnReturning(cliWire)(cmd, args, options);
    };
    await createClaudeCliProvider({ ci: false, spawn }).complete(REQUEST);
    expect(seen["PATH"]).toBe("/stub/bin");
    expect(seen).not.toHaveProperty("DATABASE_URL");
  });
});
