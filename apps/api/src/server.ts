import { buildApp } from "./app.js";
import { parseEnv } from "./env.js";

const env = parseEnv(process.env);
const app = await buildApp({ env });
await app.listen({ port: env.API_PORT, host: "0.0.0.0" });
