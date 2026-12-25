import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  // Loopback by default: outside public demo mode the API has no authentication.
  API_HOST: z.string().min(1).default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  DEMO_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  PUBLIC_DEMO: z
    .enum(["1", "0"])
    .default("0")
    .transform((v) => v === "1"),
  WS_ALLOWED_ORIGINS: z
    .string()
    .default("")
    .transform((v) => v.split(",").flatMap((o) => o.trim() || [])),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type Env = z.infer<typeof Env>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = Env.safeParse(source);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  throw new Error(`Invalid environment: ${issues}`);
}
