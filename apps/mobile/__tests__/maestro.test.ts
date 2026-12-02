import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FIELD_NAMES, TRANSCRIPT_FIXTURES } from "@field/shared";

const root = join(__dirname, "..");
const flowDir = join(root, "maestro");
const flows = readdirSync(flowDir)
  .filter((f) => f.endsWith(".yaml"))
  .sort();

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const source = sourceFiles(join(root, "src"))
  .map((p) => readFileSync(p, "utf8"))
  .join("\n");

function parse(text: string) {
  const [header = "", body = ""] = text.split(/^---\s*$/m);
  const appId = /^appId:\s*(\S+)\s*$/m.exec(header)?.[1];
  const steps = body.split("\n").filter((l) => /^- \S/.test(l));
  const ids = [...body.matchAll(/^[ \t]+id:[ \t]*(\S+)[ \t]*$/gm)].map((m) => m[1] as string);
  return { appId, steps, ids };
}

const templatedIds = new Set<string>([
  ...TRANSCRIPT_FIXTURES.map((f) => `play-${f.id}`),
  ...FIELD_NAMES.map((n) => `field-${n}`),
]);

function idIsDefined(id: string): boolean {
  return (
    source.includes(`testID="${id}"`) ||
    source.includes(`tabBarButtonTestID: "${id}"`) ||
    templatedIds.has(id)
  );
}

describe("maestro flows", () => {
  it("ships the three flows", () => {
    expect(flows).toEqual([
      "dictate-fixture.yaml",
      "offline-edit-sync.yaml",
      "records-search.yaml",
    ]);
  });

  it.each(flows)("%s has an appId matching app.json and steps", (flow) => {
    const { appId, steps } = parse(readFileSync(join(flowDir, flow), "utf8"));
    const app = JSON.parse(readFileSync(join(root, "app.json"), "utf8")) as {
      expo: { ios: { bundleIdentifier: string } };
    };
    expect(appId).toBe(app.expo.ios.bundleIdentifier);
    expect(steps.length).toBeGreaterThan(2);
  });

  it.each(flows)("%s selects only ids that exist as testIDs in source", (flow) => {
    const { ids } = parse(readFileSync(join(flowDir, flow), "utf8"));
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect({ id, defined: idIsDefined(id) }).toEqual({ id, defined: true });
  });

  it("the id check rejects an unknown id", () => {
    expect(idIsDefined("no-such-test-id")).toBe(false);
    expect(idIsDefined("play-nonexistent")).toBe(false);
    expect(idIsDefined("play-condenser-fan")).toBe(true);
  });
});
