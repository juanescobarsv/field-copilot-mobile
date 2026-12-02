import Fastify from "fastify";
import websocket from "@fastify/websocket";

export async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(websocket);
  app.get("/health", async () => ({ ok: true }));
  return app;
}
