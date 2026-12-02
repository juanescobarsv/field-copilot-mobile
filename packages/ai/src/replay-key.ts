import type { Feature } from "./types.js";

export function normalizeInput(input: string): string {
  return input.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export async function replayKey(parts: {
  feature: Feature;
  promptVersion: string;
  input: string;
  step: number;
}): Promise<string> {
  const material = JSON.stringify([
    parts.feature,
    parts.promptVersion,
    normalizeInput(parts.input),
    parts.step,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
