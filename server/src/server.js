"use strict";

const http = require("http");
const { loadConfig } = require("./config");
const { MemoryStore } = require("./store/memoryStore");
const { FileStore } = require("./store/fileStore");
const { PgStore } = require("./store/pgStore");
const { RateLimiter } = require("./security/rateLimit");
const { attachWebSocketServer } = require("./ws");
const { createApp } = require("./app");

async function main() {
  const config = loadConfig();

  let store;
  if (config.databaseUrl) {
    store = new PgStore(config.databaseUrl);
    await store.init();
  } else if (config.dataFile) {
    if (config.nodeEnv === "production") {
      throw new Error("DATABASE_URL is required in production.");
    }
    store = new FileStore(config.dataFile);
    await store.init();
  } else {
    if (config.nodeEnv === "production") {
      throw new Error("DATABASE_URL is required in production.");
    }
    store = new MemoryStore();
    await store.init();
  }

  let redisClient = null;
  if (config.redisUrl) {
    const { createClient } = require("redis");
    redisClient = createClient({ url: config.redisUrl });
    redisClient.on("error", (e) => console.error("[redis]", e.message));
    await redisClient.connect();
  }

  const rateLimiter = new RateLimiter(redisClient);
  let wsHub = null;

  const server = http.createServer((req, res) => {
    appHandler(req, res);
  });

  // Strict timeouts (HTTP/2 / slowloris / smuggling resilience)
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 30000;

  wsHub = attachWebSocketServer(server, config);
  const appHandler = createApp({ config, store, rateLimiter, wsHub });

  server.listen(config.port, () => {
    console.log(`[capri-api] listening on :${config.port} (${config.nodeEnv})`);
  });
}

main().catch((err) => {
  console.error("[capri-api] fatal startup error:", err.message);
  process.exit(1);
});
