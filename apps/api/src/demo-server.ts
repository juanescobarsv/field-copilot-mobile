import { createServer } from "node:http";
import { createHandler } from "./handler.js";

const port = Number(process.env.API_PORT ?? 8787);
createServer(createHandler(process.env)).listen(port, process.env.API_HOST ?? "127.0.0.1");
