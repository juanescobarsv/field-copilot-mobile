const http = require("node:http");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

config.resolver.assetExts.push("wasm");

// Zod re-exports every error language (277 KB of source). The app uses the English default, which zod
// imports on its own, so the index of all languages is left out.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const fromZod = /[\\/]zod[\\/]v4[\\/]/.test(context.originModulePath);
  if (fromZod && /^\.\.\/locales\/index\.c?js$/.test(moduleName)) return { type: "empty" };
  return context.resolveRequest(context, moduleName, platform);
};

const apiPort = Number(process.env.API_PORT ?? 8787);

// The web app calls its own origin, as on Vercel, so the dev server forwards API paths.
function proxyToApi(req, res) {
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: apiPort,
      path: req.originalUrl ?? req.url,
      method: req.method,
      headers: req.headers,
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
}

config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (req.url.startsWith("/api/") || req.url === "/health") return proxyToApi(req, res);
  middleware(req, res, next);
};

module.exports = config;
