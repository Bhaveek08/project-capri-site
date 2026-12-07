"use strict";

const crypto = require("crypto");

function parseList(val) {
  if (!val) return [];
  return String(val)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const nodeEnv = env.NODE_ENV || "development";
  const allowEphemeral =
    env.ALLOW_EPHEMERAL_DEV_SECRETS === "true" && nodeEnv !== "production";

  let jwtSecret = env.JWT_SECRET || "";
  if (!jwtSecret || jwtSecret.startsWith("CHANGE_ME")) {
    if (!allowEphemeral) {
      throw new Error("JWT_SECRET environment variable must be set (min 32 chars).");
    }
    jwtSecret = crypto.randomBytes(48).toString("hex");
  }
  if (Buffer.byteLength(jwtSecret, "utf8") < 32) {
    throw new Error("JWT_SECRET must be at least 32 bytes.");
  }

  let encKeyRaw = env.ENCRYPTION_KEY || "";
  if (!encKeyRaw || encKeyRaw.startsWith("CHANGE_ME")) {
    if (!allowEphemeral) {
      throw new Error("ENCRYPTION_KEY environment variable must be set (64 hex chars).");
    }
    encKeyRaw = crypto.randomBytes(32).toString("hex");
  }

  let encryptionKey;
  if (/^[0-9a-fA-F]{64}$/.test(encKeyRaw)) {
    encryptionKey = Buffer.from(encKeyRaw, "hex");
  } else {
    encryptionKey = crypto.createHash("sha256").update(encKeyRaw, "utf8").digest();
  }

  const corsOrigins = parseList(env.CORS_ORIGIN);
  if (nodeEnv === "production" && corsOrigins.length === 0) {
    throw new Error("CORS_ORIGIN environment variable must be set in production.");
  }

  return Object.freeze({
    nodeEnv,
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL || "",
    redisUrl: env.REDIS_URL || "",
    jwtSecret,
    encryptionKey,
    jwtIssuer: env.JWT_ISSUER || "project-capri.tech",
    jwtAudience: env.JWT_AUDIENCE || "arasaka-forums",
    corsOrigins,
    trustedProxyCidrs: parseList(
      env.TRUSTED_PROXY_CIDRS || "127.0.0.1/32,::1/128,172.16.0.0/12,10.0.0.0/8"
    ),
    cookieSecure: env.COOKIE_SECURE === "true",
    uploadDir: env.UPLOAD_DIR || "",
    dataFile: env.DATA_FILE || "",
    adminEmail: (env.ADMIN_EMAIL || "tarushagrawal5@gmail.com").trim().toLowerCase(),
    adminUsername: (env.ADMIN_USERNAME || "zipi").trim().toLowerCase(),
    skipEmailMxCheck: env.SKIP_EMAIL_MX_CHECK === "true",
    serveStatic: env.SERVE_STATIC === "true",
    skipUrlLiveCheck: env.SKIP_URL_LIVE_CHECK === "true",
    safeBrowsingKey: env.SAFE_BROWSING_KEY || "",
    capriLlmUrl: env.CAPRI_LLM_URL || "",
    capriLlmKey: env.CAPRI_LLM_KEY || "",
    capriLlmModel: env.CAPRI_LLM_MODEL || "",
  });
}

module.exports = { loadConfig };
