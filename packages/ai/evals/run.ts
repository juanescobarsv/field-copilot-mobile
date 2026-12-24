import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { EXTRACT_PROMPT_VERSION, extractFields } from "../src/extract.js";
import { createProvider } from "../src/factory.js";
import type { FixtureMap } from "../src/fixtures.js";
import { createClaudeCliProvider } from "../src/providers/claude-cli.js";
import { createRecorder, serializeFixtures } from "../src/recorder.js";
import type { LlmProvider } from "../src/types.js";
import { DATASET_VERSION, SPLITS, type Split, loadDataset } from "./dataset.js";
import { type ResultsFile, gateFailures, resultsFile } from "./gate.js";
import { type CaseScore, type Summary, scoreCase, summarize } from "./score.js";
import { mapLimit } from "./stats.js";

export const FIXTURES_PATH = new URL("./fixtures/extract.json", import.meta.url);
export const resultsPath = (split: Split) => new URL(`./results/${split}.json`, import.meta.url);

export function loadFixtures(): FixtureMap {
  return existsSync(FIXTURES_PATH)
    ? (JSON.parse(readFileSync(FIXTURES_PATH, "utf8")) as FixtureMap)
    : {};
}

export function loadBaseline(split: Split): ResultsFile | undefined {
  const path = resultsPath(split);
  return existsSync(path) ? resultsFile.parse(JSON.parse(readFileSync(path, "utf8"))) : undefined;
}

export interface RunOutput {
  split: Split;
  datasetChecksum: string;
  promptVersion: string;
  models: string[];
  scores: CaseScore[];
  summary: Summary;
}

export async function runSplit(
  split: Split,
  provider: LlmProvider,
  concurrency = 4,
): Promise<RunOutput> {
  const { cases, checksum } = loadDataset();
  const models = new Set<string>();
  const observed: LlmProvider = {
    name: provider.name,
    async complete(req, signal) {
      const res = await provider.complete(req, signal);
      models.add(res.model);
      return res;
    },
  };
  const scores = await mapLimit(
    cases.filter((c) => c.split === split),
    concurrency,
    async (c) => {
      try {
        const { fields } = await extractFields(c.transcript, observed, {
          requestId: `eval-${c.id}`,
        });
        return scoreCase(c, fields);
      } catch (err) {
        return scoreCase(c, {}, err instanceof Error ? err.message : String(err));
      }
    },
  );
  return {
    split,
    datasetChecksum: checksum,
    promptVersion: EXTRACT_PROMPT_VERSION,
    models: [...models].sort(),
    scores,
    summary: summarize(scores),
  };
}

const fmt = (m: { value: number; low: number; high: number; num: number; den: number }) =>
  `${m.value.toFixed(3)} (95% CI ${m.low.toFixed(3)} to ${m.high.toFixed(3)}; ${m.num}/${m.den})`;

export function formatReport(out: RunOutput, provider: string): string {
  const s = out.summary;
  const lines = [
    `split=${out.split} n=${s.n} provider=${provider} prompt=${out.promptVersion} models=${out.models.join(",") || "none"} errors=${s.errors}`,
    `precision   ${fmt(s.precision)}`,
    `recall      ${fmt(s.recall)}`,
    `key-term match ${fmt(s.keyTermMatch)}`,
    `injection followed ${s.injection.followed}/${s.injection.cases} (target 0)`,
  ];
  for (const c of out.scores.filter((x) => !x.matched))
    lines.push(`  miss ${c.id}: ${c.wrong.join(",")}${c.error ? ` error=${c.error}` : ""}`);
  return lines.join("\n");
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      split: { type: "string" },
      provider: { type: "string", default: "replay" },
      model: { type: "string" },
      write: { type: "boolean", default: false },
      gate: { type: "boolean", default: false },
      concurrency: { type: "string", default: "4" },
    },
  });
  const split = z.enum(SPLITS).parse(values.split);
  const providerName = z.enum(["replay", "claude-cli"]).parse(values.provider);
  const fixtures = loadFixtures();
  const now = () => new Date();
  let provider: LlmProvider;
  if (providerName === "replay") provider = createProvider("replay", { fixtures });
  else if (values.model) provider = createClaudeCliProvider({ models: { fast: values.model } });
  else provider = createRecorder(createProvider("claude-cli"), { fixtures, now });

  const out = await runSplit(split, provider, Number(values.concurrency));
  console.log(formatReport(out, providerName));

  if (providerName === "claude-cli" && !values.model) {
    const current = Object.entries(fixtures).filter(
      ([, f]) => f.promptVersion === out.promptVersion,
    );
    writeFileSync(FIXTURES_PATH, serializeFixtures(Object.fromEntries(current)));
  }
  if (values.write) {
    if (values.model) throw new Error("--write records the default routing only; drop --model");
    const inputs = new Set(
      loadDataset()
        .cases.filter((c) => c.split === split)
        .map((c) => c.transcript),
    );
    const stamps = Object.values(fixtures)
      .filter((f) => f.promptVersion === out.promptVersion && inputs.has(f.input))
      .map((f) => f.recordedAt)
      .sort();
    const file: ResultsFile = {
      split,
      datasetVersion: DATASET_VERSION,
      datasetChecksum: out.datasetChecksum,
      promptVersion: out.promptVersion,
      provider: "claude-cli (recorded, scored from replay fixtures)",
      models: out.models,
      recordedAt: stamps.at(-1) ?? null,
      summary: out.summary,
      cases: out.scores,
    };
    writeFileSync(resultsPath(split), `${JSON.stringify(file, null, 2)}\n`);
  }
  if (values.gate) {
    const baseline = loadBaseline(split);
    const failures = baseline
      ? gateFailures(out, baseline)
      : [`no committed baseline for ${split}`];
    for (const f of failures) console.error(`GATE FAIL ${f}`);
    if (failures.length > 0) return 1;
    console.log("GATE PASS");
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}
