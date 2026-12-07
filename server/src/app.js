"use strict";

const fs = require("fs");
const path = require("path");
const {
  randomToken,
  safeEqual,
  hashPassword,
  verifyPassword,
  dummyPasswordWork,
  encryptSecret,
  decryptSecret,
} = require("./security/crypto");
const { signJwt, verifyJwt } = require("./security/jwt");
const { generateTotpSecret, buildOtpAuthUri, verifyTotpCode } = require("./security/totp");
const {
  safeJsonParse,
  isValidUsername,
  verifyRealEmail,
  isStrongPassword,
  cleanText,
  sanitizeSafeUrl,
  normalizeCategory,
} = require("./security/sanitize");
const { validateAndCleanImage, saveUpload } = require("./security/uploads");
const { getClientIp } = require("./security/ip");
const { checkHttpSecurityGuards } = require("./security/guards");
const { verifyHttpsWebsiteSafe } = require("./security/urlSafety");
const { moderateContent, checkTopicSection, checkIdentityName } = require("./moderation/capriMod");

function parseCookies(header) {
  const out = Object.create(null);
  if (!header) return out;
  const parts = String(header).split(";");
  for (let i = 0; i < parts.length; i++) {
    const idx = parts[i].indexOf("=");
    if (idx === -1) continue;
    const k = parts[i].slice(0, idx).trim();
    const v = parts[i].slice(idx + 1).trim();
    if (k && k !== "__proto__" && k !== "constructor" && k !== "prototype") {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function createApp({ config, store, rateLimiter, wsHub = null }) {
  function applySecurityHeaders(req, res, cacheControl = "no-store") {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", cacheControl);

    const origin = req.headers.origin;
    if (origin && (config.corsOrigins.length === 0 || config.corsOrigins.includes(origin))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Capri-CSRF");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      res.setHeader("Vary", "Origin");
    }
  }

  function sendJson(req, res, status, payload, cacheControl = "no-store") {
    applySecurityHeaders(req, res, cacheControl);
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(payload));
  }

  async function readBody(req, maxBytes = 65536) {
    return new Promise((resolve, reject) => {
      let total = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          reject(new Error("BODY_TOO_LARGE"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  async function readJsonBody(req, maxBytes = 65536) {
    const raw = await readBody(req, maxBytes);
    if (!raw) return Object.create(null);
    return safeJsonParse(raw);
  }

  function setAuthCookies(res, token, csrfToken) {
    const sec = config.cookieSecure ? "; Secure" : "";
    res.setHeader("Set-Cookie", [
      `capri_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=3600; SameSite=Lax${sec}`,
      `capri_csrf=${encodeURIComponent(csrfToken)}; Path=/; Max-Age=3600; SameSite=Lax${sec}`,
    ]);
  }

  function clearAuthCookies(res) {
    const sec = config.cookieSecure ? "; Secure" : "";
    res.setHeader("Set-Cookie", [
      `capri_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${sec}`,
      `capri_csrf=; Path=/; Max-Age=0; SameSite=Lax${sec}`,
    ]);
  }

  async function authenticate(req, requireCsrfOnMutation = true) {
    const cookies = parseCookies(req.headers.cookie);
    const authHeader = req.headers.authorization || "";
    let token = "";
    let usedCookie = false;

    if (authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    } else if (cookies.capri_session) {
      token = cookies.capri_session;
      usedCookie = true;
    }

    if (!token) return null;

    let claims;
    try {
      claims = verifyJwt(token, config.jwtSecret, {
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
      });
    } catch {
      return null;
    }

    if (
      requireCsrfOnMutation &&
      usedCookie &&
      req.method !== "GET" &&
      req.method !== "HEAD" &&
      req.method !== "OPTIONS"
    ) {
      const csrfHeader = String(req.headers["x-capri-csrf"] || "");
      const csrfCookie = String(cookies.capri_csrf || "");
      if (!csrfHeader || !csrfCookie || !safeEqual(csrfHeader, csrfCookie)) {
        const err = new Error("CSRF_MISMATCH");
        err.status = 403;
        throw err;
      }
    }

    const user = await store.getUserById(claims.sub);
    const secret = await store.getSecretByUserId(claims.sub);
    if (!user || !secret || user.suspended) return null;
    if (claims.tv !== secret.tokenVersion) return null;

    return { user, secret, claims };
  }

  function isUserMuted(user) {
    if (!user.mutedUntil) return false;
    return new Date(user.mutedUntil).getTime() > Date.now();
  }

  async function handleCapriModeration({ user, text, targetType, targetId = null }) {
    const verdict = await moderateContent(text, config);
    if (verdict.decision !== "allow") {
      await store.addModerationEvent({
        userId: user.id,
        username: user.username,
        targetType,
        targetId,
        decision: verdict.decision,
        severity: verdict.severity,
        categories: verdict.categories,
        reason: verdict.reasons.join("; ") || "Policy violation",
        strikeDelta: verdict.strikeDelta,
      });
      if (verdict.strikeDelta > 0) {
        await store.applyModerationStrike(user.id, verdict.strikeDelta);
      }
      if (wsHub) {
        wsHub.broadcast({
          type: "moderation_event",
          decision: verdict.decision,
          categories: verdict.categories,
          username: user.username,
        });
      }
    }
    return verdict;
  }

  async function handler(req, res) {
    if (!checkHttpSecurityGuards(req, res)) return;

    const reqUrl = new URL(req.url || "/", "http://localhost");
    const pathname = reqUrl.pathname;
    const method = req.method || "GET";
    const clientIp = getClientIp(req, config.trustedProxyCidrs);

    // Enforce CORS origin on mutating browser requests if Origin header is present
    const origin = req.headers.origin;
    if (
      origin &&
      config.corsOrigins.length > 0 &&
      !config.corsOrigins.includes(origin) &&
      method !== "GET" &&
      method !== "HEAD"
    ) {
      return sendJson(req, res, 403, { error: "Origin not allowed" });
    }

    if (method === "OPTIONS") {
      applySecurityHeaders(req, res);
      res.statusCode = 204;
      res.end();
      return;
    }

    // Serve safe uploaded raster images
    if (method === "GET" && pathname.startsWith("/uploads/")) {
      const name = pathname.slice("/uploads/".length);
      if (!/^[a-f0-9-]+\.(?:png|jpg|webp|gif)$/.test(name) || !config.uploadDir) {
        // Static fallback when SERVE_STATIC=true (for single-node local run)
      if (config.serveStatic && (method === "GET" || method === "HEAD") && !pathname.startsWith("/api/")) {
        const siteRoot = path.resolve(__dirname, "../..");
        let rel = pathname;
        if (rel === "/") rel = "/index.html";
        else if (rel === "/forums") rel = "/forums.html";
        else if (rel === "/profile") rel = "/profile.html";
        else if (rel === "/privacy") rel = "/privacy.html";
        else if (rel === "/terms") rel = "/terms.html";
        const filePath = path.join(siteRoot, rel);
        const blocked =
          rel.startsWith("/server") ||
          rel.startsWith("/infra") ||
          rel.startsWith("/.git") ||
          rel.includes(".env");
        if (!blocked && filePath.startsWith(siteRoot + path.sep) && fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()) {
          const ext = path.extname(filePath);
          const mimeMap = {
            ".html": "text/html; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".svg": "image/svg+xml",
            ".ico": "image/x-icon",
            ".xml": "application/xml; charset=utf-8",
            ".txt": "text/plain; charset=utf-8",
          };
          res.statusCode = 200;
          res.setHeader("Content-Type", mimeMap[ext] || "application/octet-stream");
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      return sendJson(req, res, 404, { error: "Not found" });
      }
      const target = path.resolve(config.uploadDir, name);
      if (!target.startsWith(path.resolve(config.uploadDir) + path.sep) || !fs.existsSync(target)) {
        // Static fallback when SERVE_STATIC=true (for single-node local run)
      if (config.serveStatic && (method === "GET" || method === "HEAD") && !pathname.startsWith("/api/")) {
        const siteRoot = path.resolve(__dirname, "../..");
        let rel = pathname;
        if (rel === "/") rel = "/index.html";
        else if (rel === "/forums") rel = "/forums.html";
        else if (rel === "/profile") rel = "/profile.html";
        else if (rel === "/privacy") rel = "/privacy.html";
        else if (rel === "/terms") rel = "/terms.html";
        const filePath = path.join(siteRoot, rel);
        const blocked =
          rel.startsWith("/server") ||
          rel.startsWith("/infra") ||
          rel.startsWith("/.git") ||
          rel.includes(".env");
        if (!blocked && filePath.startsWith(siteRoot + path.sep) && fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()) {
          const ext = path.extname(filePath);
          const mimeMap = {
            ".html": "text/html; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".svg": "image/svg+xml",
            ".ico": "image/x-icon",
            ".xml": "application/xml; charset=utf-8",
            ".txt": "text/plain; charset=utf-8",
          };
          res.statusCode = 200;
          res.setHeader("Content-Type", mimeMap[ext] || "application/octet-stream");
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      return sendJson(req, res, 404, { error: "Not found" });
      }
      const ext = path.extname(name).slice(1);
      const mimeMap = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
      applySecurityHeaders(req, res, "public, max-age=86400");
      res.statusCode = 200;
      res.setHeader("Content-Type", mimeMap[ext] || "application/octet-stream");
      fs.createReadStream(target).pipe(res);
      return;
    }

    try {
      // Health
      if (method === "GET" && pathname === "/api/health") {
        return sendJson(req, res, 200, { ok: true, service: "capri-api" });
      }

      // Register
      if (method === "POST" && pathname === "/api/auth/register") {
        const rl = await rateLimiter.hit("reg:" + clientIp, 10, 15 * 60 * 1000);
        if (!rl.allowed) {
          return sendJson(req, res, 429, { error: "Too many registrations; try again later." });
        }

        const body = await readJsonBody(req);
        const username = typeof body.username === "string" ? body.username.trim() : "";
        const email = typeof body.email === "string" ? body.email.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        const displayName = cleanText(body.displayName || username, 40) || username;

        if (!isValidUsername(username)) {
          return sendJson(req, res, 400, { error: "Username must be 3-16 chars (letters, numbers, _ or -)." });
        }
        const emailCheck = await verifyRealEmail(email, config.skipEmailMxCheck);
        if (!emailCheck.valid) {
          return sendJson(req, res, 400, { error: emailCheck.reason });
        }
        if (!isStrongPassword(password, username, email)) {
          return sendJson(req, res, 400, {
            error: "Password must be 12+ chars with uppercase, lowercase, number, and symbol (no common words or username/email).",
          });
        }

        const nameCheck = checkIdentityName(username, displayName, { adminUsername: config.adminUsername });
        if (!nameCheck.ok) {
          await store.addModerationEvent({
            userId: null,
            username: cleanText(username, 16) || "blocked_reg",
            targetType: "registration_name",
            decision: "block",
            severity: "high",
            categories: nameCheck.categories,
            reason: nameCheck.reason,
            strikeDelta: 0,
          });
          return sendJson(req, res, 400, {
            error: "[CAPRI_MOD] " + nameCheck.reason,
            categories: nameCheck.categories,
          });
        }

        const modCheck = await moderateContent(username + " " + displayName, config);
        if (modCheck.decision === "block") {
          return sendJson(req, res, 400, {
            error: "[CAPRI_MOD] Username or display name violates community safety policy.",
            categories: modCheck.categories,
          });
        }

        // Grant admin role exclusively to configured admin username + email (never hardcoded password)
        const isConfiguredAdmin =
          Boolean(config.adminEmail && config.adminUsername) &&
          email.toLowerCase() === config.adminEmail &&
          username.toLowerCase() === config.adminUsername;

        const passwordHash = await hashPassword(password);
        let user;
        try {
          user = await store.createUser({
            username,
            email,
            passwordHash,
            displayName,
            role: isConfiguredAdmin ? "admin" : "member",
          });
        } catch (err) {
          if (err.message === "USERNAME_TAKEN" || err.message === "EMAIL_TAKEN") {
            return sendJson(req, res, 409, { error: "Username or email is already registered." });
          }
          throw err;
        }

        const csrfToken = randomToken(24);
        const jwt = signJwt(
          { sub: user.id, username: user.username, role: user.role, tv: 1 },
          config.jwtSecret,
          { issuer: config.jwtIssuer, audience: config.jwtAudience, ttlSec: 3600 }
        );
        setAuthCookies(res, jwt, csrfToken);
        return sendJson(req, res, 201, { user, csrfToken, token: jwt });
      }

      // Login (username or email + password + optional TOTP)
      if (method === "POST" && pathname === "/api/auth/login") {
        const ipRl = await rateLimiter.hit("login_ip:" + clientIp, 20, 5 * 60 * 1000);
        if (!ipRl.allowed) {
          return sendJson(req, res, 429, { error: "Too many login attempts from this network." });
        }

        const body = await readJsonBody(req);
        const identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        const totpCode = typeof body.totpCode === "string" ? body.totpCode.trim() : "";

        if (!identifier || !password || identifier.length > 160 || password.length > 128) {
          return sendJson(req, res, 400, { error: "Username/email and password are required." });
        }

        const idRl = await rateLimiter.hit("login_id:" + identifier.toLowerCase(), 10, 5 * 60 * 1000);
        if (!idRl.allowed) {
          return sendJson(req, res, 429, { error: "Account temporarily rate-limited due to repeated attempts." });
        }

        const found = await store.findAuthByIdentifier(identifier);
        if (!found) {
          // Constant work against timing enumeration
          await dummyPasswordWork(password);
          return sendJson(req, res, 401, { error: "Invalid credentials." });
        }

        const { user, secret } = found;
        if (user.suspended) {
          await dummyPasswordWork(password);
          return sendJson(req, res, 403, { error: "Account suspended by Capri Moderator." });
        }

        if (secret.lockedUntil && new Date(secret.lockedUntil).getTime() > Date.now()) {
          return sendJson(req, res, 423, { error: "Account temporarily locked due to failed logins." });
        }

        const pwOk = await verifyPassword(password, secret.passwordHash);
        if (!pwOk) {
          await store.recordLoginFailure(user.id);
          return sendJson(req, res, 401, { error: "Invalid credentials." });
        }

        let totpStep = null;
        if (secret.totpEnabled) {
          if (!totpCode) {
            return sendJson(req, res, 401, { error: "Two-factor authentication code required.", requires2fa: true });
          }
          const totpSecret = decryptSecret(secret.totpSecretEnc, config.encryptionKey);
          const totpRes = verifyTotpCode(totpSecret, totpCode, secret.totpLastStep);
          if (!totpRes.valid) {
            await store.recordLoginFailure(user.id);
            return sendJson(req, res, 401, {
              error: totpRes.replayed ? "2FA code already used. Wait for next code." : "Invalid 2FA code.",
              requires2fa: true,
            });
          }
          totpStep = totpRes.step;
        }

        await store.recordLoginSuccess(user.id, totpStep);

        const csrfToken = randomToken(24);
        const jwt = signJwt(
          { sub: user.id, username: user.username, role: user.role, tv: secret.tokenVersion },
          config.jwtSecret,
          { issuer: config.jwtIssuer, audience: config.jwtAudience, ttlSec: 3600 }
        );
        setAuthCookies(res, jwt, csrfToken);
        return sendJson(req, res, 200, {
          user: {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            bio: user.bio,
            statusText: user.statusText,
            websiteUrl: user.websiteUrl,
            accentTag: user.accentTag,
            avatarUrl: user.avatarUrl,
            bannerUrl: user.bannerUrl,
            role: user.role,
            strikes: user.strikes,
            mutedUntil: user.mutedUntil,
            totpEnabled: secret.totpEnabled,
          },
          csrfToken,
          token: jwt,
        });
      }

      // Logout (revokes active token version)
      if (method === "POST" && pathname === "/api/auth/logout") {
        const auth = await authenticate(req, false);
        if (auth) {
          await store.incrementTokenVersion(auth.user.id);
        }
        clearAuthCookies(res);
        return sendJson(req, res, 200, { ok: true });
      }

      // Session check (returns 200 user:null when unauthenticated to avoid noisy browser 401 logs)
      if (method === "GET" && pathname === "/api/auth/session") {
        const auth = await authenticate(req, false);
        if (!auth) return sendJson(req, res, 200, { authenticated: false, user: null });
        const { user, secret } = auth;
        return sendJson(req, res, 200, {
          authenticated: true,
          user: {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            bio: user.bio,
            statusText: user.statusText,
            websiteUrl: user.websiteUrl,
            accentTag: user.accentTag,
            avatarUrl: user.avatarUrl,
            bannerUrl: user.bannerUrl,
            role: user.role,
            strikes: user.strikes,
            mutedUntil: user.mutedUntil,
            totpEnabled: secret.totpEnabled,
          },
        });
      }

      // Me
      if (method === "GET" && pathname === "/api/auth/me") {
        const auth = await authenticate(req, false);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        const { user, secret } = auth;
        return sendJson(req, res, 200, {
          user: {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            bio: user.bio,
            statusText: user.statusText,
            websiteUrl: user.websiteUrl,
            accentTag: user.accentTag,
            avatarUrl: user.avatarUrl,
            bannerUrl: user.bannerUrl,
            role: user.role,
            strikes: user.strikes,
            mutedUntil: user.mutedUntil,
            totpEnabled: secret.totpEnabled,
          },
        });
      }

      // 2FA Setup
      if (method === "POST" && pathname === "/api/auth/2fa/setup") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        const secretBase32 = generateTotpSecret();
        const enc = encryptSecret(secretBase32, config.encryptionKey);
        await store.setTotpPending(auth.user.id, enc);
        return sendJson(req, res, 200, {
          secret: secretBase32,
          otpauthUri: buildOtpAuthUri(secretBase32, auth.user.username),
        });
      }

      // 2FA Enable
      if (method === "POST" && pathname === "/api/auth/2fa/enable") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        const body = await readJsonBody(req);
        const code = typeof body.code === "string" ? body.code.trim() : "";
        if (!auth.secret.totpSecretEnc) {
          return sendJson(req, res, 400, { error: "Run 2FA setup first." });
        }
        const rawSecret = decryptSecret(auth.secret.totpSecretEnc, config.encryptionKey);
        const check = verifyTotpCode(rawSecret, code, auth.secret.totpLastStep);
        if (!check.valid) {
          return sendJson(req, res, 400, { error: "Invalid verification code." });
        }
        await store.enableTotp(auth.user.id, check.step);
        return sendJson(req, res, 200, { totpEnabled: true });
      }

      // 2FA Disable
      if (method === "POST" && pathname === "/api/auth/2fa/disable") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        const body = await readJsonBody(req);
        const password = typeof body.password === "string" ? body.password : "";
        const pwOk = await verifyPassword(password, auth.secret.passwordHash);
        if (!pwOk) return sendJson(req, res, 401, { error: "Invalid password." });
        await store.disableTotp(auth.user.id);
        return sendJson(req, res, 200, { totpEnabled: false });
      }

      // WebSocket ticket
      if (method === "POST" && pathname === "/api/ws-ticket") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        if (!wsHub) return sendJson(req, res, 503, { error: "WebSocket disabled" });
        return sendJson(req, res, 200, { ticket: wsHub.issueTicket(auth.user) });
      }

      // Public Profile
      if (method === "GET" && pathname.startsWith("/api/profiles/")) {
        const username = decodeURIComponent(pathname.slice("/api/profiles/".length));
        if (!isValidUsername(username)) {
          return sendJson(req, res, 400, { error: "Invalid username" });
        }
        const profile = await store.getPublicProfileByUsername(username);
        if (!profile) return sendJson(req, res, 404, { error: "Profile not found" });
        return sendJson(req, res, 200, { profile });
      }

      // Edit Own Profile (bio, displayName, username, banner, avatar, status, website, accentTag)
      if (method === "PATCH" && pathname === "/api/profile") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        if (isUserMuted(auth.user)) {
          return sendJson(req, res, 403, { error: "Account is temporarily muted by Capri Moderator." });
        }

        const body = await readJsonBody(req);
        const patch = Object.create(null);

        if (body.username !== undefined) {
          const u = String(body.username).trim();
          if (!isValidUsername(u)) {
            return sendJson(req, res, 400, { error: "Username must be 3-16 chars (letters, numbers, _ or -)." });
          }
          patch.username = u;
        }
        if (body.displayName !== undefined) {
          const d = cleanText(body.displayName, 40);
          if (!d) return sendJson(req, res, 400, { error: "Display name cannot be empty." });
          patch.displayName = d;
        }
        if (body.bio !== undefined) patch.bio = cleanText(body.bio, 400);
        if (body.statusText !== undefined) patch.statusText = cleanText(body.statusText, 60);
        if (body.accentTag !== undefined) patch.accentTag = cleanText(body.accentTag, 24);
        if (body.websiteUrl !== undefined) {
          const safe = sanitizeSafeUrl(body.websiteUrl, false);
          if (safe === null) {
            return sendJson(req, res, 400, { error: "Website URL must be a valid, safe https:// URL (no shorteners, IPs, or unsafe links)." });
          }
          if (safe) {
            const siteCheck = await verifyHttpsWebsiteSafe(safe, {
              skipLiveCheck: config.skipUrlLiveCheck,
              config,
            });
            if (!siteCheck.safe) {
              await store.addModerationEvent({
                userId: auth.user.id,
                username: auth.user.username,
                targetType: "profile_website",
                targetId: auth.user.id,
                decision: "block",
                severity: "high",
                categories: ["unsafe_website"],
                reason: siteCheck.reason,
                strikeDelta: 1,
              });
              return sendJson(req, res, 422, {
                error: "[CAPRI_MOD] Unsafe website blocked: " + siteCheck.reason,
                categories: ["unsafe_website"],
              });
            }
          }
          patch.websiteUrl = safe;
        }
        if (body.avatarUrl !== undefined) {
          const safe = sanitizeSafeUrl(body.avatarUrl, true);
          if (safe === null) {
            return sendJson(req, res, 400, { error: "Invalid avatar URL." });
          }
          if (safe && safe.startsWith("https://")) {
            const siteCheck = await verifyHttpsWebsiteSafe(safe, {
              skipLiveCheck: config.skipUrlLiveCheck,
              config,
            });
            if (!siteCheck.safe) {
              return sendJson(req, res, 422, {
                error: "[CAPRI_MOD] Unsafe avatar URL blocked: " + siteCheck.reason,
                categories: ["unsafe_website"],
              });
            }
          }
          patch.avatarUrl = safe;
        }
        if (body.bannerUrl !== undefined) {
          const safe = sanitizeSafeUrl(body.bannerUrl, true);
          if (safe === null) {
            return sendJson(req, res, 400, { error: "Invalid banner URL." });
          }
          if (safe && safe.startsWith("https://")) {
            const siteCheck = await verifyHttpsWebsiteSafe(safe, {
              skipLiveCheck: config.skipUrlLiveCheck,
              config,
            });
            if (!siteCheck.safe) {
              return sendJson(req, res, 422, {
                error: "[CAPRI_MOD] Unsafe banner URL blocked: " + siteCheck.reason,
                categories: ["unsafe_website"],
              });
            }
          }
          patch.bannerUrl = safe;
        }

        if (patch.username !== undefined || patch.displayName !== undefined) {
          const nameCheck = checkIdentityName(patch.username || "", patch.displayName || "", {
            adminUsername: auth.user.role === "admin" ? config.adminUsername : "",
          });
          if (!nameCheck.ok) {
            await store.addModerationEvent({
              userId: auth.user.id,
              username: auth.user.username,
              targetType: "profile_name",
              targetId: auth.user.id,
              decision: "block",
              severity: "high",
              categories: nameCheck.categories,
              reason: nameCheck.reason,
              strikeDelta: 1,
            });
            return sendJson(req, res, 422, {
              error: "[CAPRI_MOD] Profile update blocked: " + nameCheck.reason,
              categories: nameCheck.categories,
            });
          }
        }

        const modText = [patch.username, patch.displayName, patch.bio, patch.statusText, patch.accentTag]
          .filter(Boolean)
          .join(" ");
        if (modText) {
          const verdict = await handleCapriModeration({
            user: auth.user,
            text: modText,
            targetType: "profile",
            targetId: auth.user.id,
          });
          if (verdict.decision === "block") {
            return sendJson(req, res, 422, {
              error: "[CAPRI_MOD] Profile update blocked: " + verdict.reasons.join("; "),
              categories: verdict.categories,
            });
          }
        }

        try {
          const updated = await store.updateProfile(auth.user.id, patch);
          return sendJson(req, res, 200, { profile: updated });
        } catch (err) {
          if (err.message === "USERNAME_TAKEN") {
            return sendJson(req, res, 409, { error: "Username is already taken." });
          }
          throw err;
        }
      }

      // Raster Image Upload (Avatar / Banner) with magic-byte verification & EXIF strip
      if (method === "POST" && pathname === "/api/uploads") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Not authenticated" });
        const rl = await rateLimiter.hit("upload:" + auth.user.id, 10, 10 * 60 * 1000);
        if (!rl.allowed) return sendJson(req, res, 429, { error: "Upload rate limit exceeded." });

        const body = await readJsonBody(req, 3 * 1024 * 1024);
        const cleaned = validateAndCleanImage(body.data);
        const savedUrl = saveUpload(config.uploadDir, cleaned);
        if (!savedUrl) {
          // Fallback data URI of the EXIF-stripped raster bytes when no disk dir is configured (tests)
          const dataUrl = `data:${cleaned.mime};base64,${cleaned.buffer.toString("base64")}`;
          return sendJson(req, res, 201, { url: dataUrl, mime: cleaned.mime, bytes: cleaned.buffer.length });
        }
        return sendJson(req, res, 201, { url: savedUrl, mime: cleaned.mime, bytes: cleaned.buffer.length });
      }

      // List Threads (CDN s-maxage=5 micro-cache, browser always fresh)
      if (method === "GET" && pathname === "/api/threads") {
        const category = reqUrl.searchParams.get("category") || "";
        const query = reqUrl.searchParams.get("q") || "";
        const threads = await store.listThreads({ category, query, limit: 50 });
        return sendJson(req, res, 200, { threads }, "public, max-age=0, s-maxage=5, must-revalidate");
      }

      // Get Thread + Posts
      if (method === "GET" && pathname.startsWith("/api/threads/")) {
        const threadId = pathname.slice("/api/threads/".length);
        if (!threadId || threadId.includes("/")) {
          return sendJson(req, res, 404, { error: "Thread not found" });
        }
        const data = await store.getThreadWithPosts(threadId);
        if (!data) return sendJson(req, res, 404, { error: "Thread not found" });
        return sendJson(req, res, 200, data);
      }

      // Create Thread (Capri Moderated)
      if (method === "POST" && pathname === "/api/threads") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Login required to start a thread." });
        if (isUserMuted(auth.user)) {
          return sendJson(req, res, 403, { error: "You are temporarily muted by Capri Moderator." });
        }

        const rl = await rateLimiter.hit("post:" + auth.user.id, 12, 5 * 60 * 1000);
        if (!rl.allowed) return sendJson(req, res, 429, { error: "Posting too quickly. Slow down." });

        const body = await readJsonBody(req);
        const category = normalizeCategory(body.category);
        const title = cleanText(body.title, 120);
        const text = cleanText(body.body, 4000);
        if (title.length < 3 || text.length < 2) {
          return sendJson(req, res, 400, { error: "Title (3-120 chars) and message body required." });
        }

        const verdict = await handleCapriModeration({
          user: auth.user,
          text: title + "\n" + text,
          targetType: "thread",
        });
        if (verdict.decision === "block") {
          return sendJson(req, res, 422, {
            error: "[CAPRI_MOD] Thread blocked: " + verdict.reasons.join("; "),
            categories: verdict.categories,
          });
        }

        const sectionCheck = checkTopicSection(category, title, text);
        if (!sectionCheck.ok) {
          await store.addModerationEvent({
            userId: auth.user.id,
            username: auth.user.username,
            targetType: "thread_section",
            decision: "block",
            severity: "low",
            categories: ["wrong_section"],
            reason: sectionCheck.reason,
            strikeDelta: 0,
          });
          return sendJson(req, res, 422, {
            error: "[CAPRI_MOD] " + sectionCheck.reason,
            categories: ["wrong_section"],
            suggestedCategory: sectionCheck.suggestedCategory,
          });
        }

        const thread = await store.createThread({
          authorId: auth.user.id,
          category,
          title,
          body: text,
        });
        if (wsHub) wsHub.broadcast({ type: "new_thread", thread });
        return sendJson(req, res, 201, { thread, moderation: verdict.decision });
      }

      // Create Reply (Capri Moderated)
      if (method === "POST" && pathname.startsWith("/api/threads/") && pathname.endsWith("/posts")) {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Login required to reply." });
        if (isUserMuted(auth.user)) {
          return sendJson(req, res, 403, { error: "You are temporarily muted by Capri Moderator." });
        }

        const rl = await rateLimiter.hit("post:" + auth.user.id, 20, 5 * 60 * 1000);
        if (!rl.allowed) return sendJson(req, res, 429, { error: "Posting too quickly. Slow down." });

        const threadId = pathname.slice("/api/threads/".length, -"/posts".length);
        const body = await readJsonBody(req);
        const text = cleanText(body.body, 3000);
        if (text.length < 1) {
          return sendJson(req, res, 400, { error: "Reply cannot be empty." });
        }

        const verdict = await handleCapriModeration({
          user: auth.user,
          text,
          targetType: "post",
          targetId: threadId,
        });
        if (verdict.decision === "block") {
          return sendJson(req, res, 422, {
            error: "[CAPRI_MOD] Reply blocked: " + verdict.reasons.join("; "),
            categories: verdict.categories,
          });
        }

        try {
          const post = await store.createPost({ threadId, authorId: auth.user.id, body: text });
          if (wsHub) wsHub.broadcast({ type: "new_post", threadId, post });
          return sendJson(req, res, 201, { post, moderation: verdict.decision });
        } catch (err) {
          if (err.message === "THREAD_UNAVAILABLE") {
            return sendJson(req, res, 404, { error: "Thread not found or locked." });
          }
          throw err;
        }
      }

      // User report -> Capri moderation log
      if (method === "POST" && pathname === "/api/reports") {
        const auth = await authenticate(req);
        if (!auth) return sendJson(req, res, 401, { error: "Login required." });
        const body = await readJsonBody(req);
        const targetId = cleanText(body.targetId, 64);
        const reason = cleanText(body.reason, 240);
        if (!targetId || !reason) {
          return sendJson(req, res, 400, { error: "Target ID and reason required." });
        }
        const evt = await store.addModerationEvent({
          userId: auth.user.id,
          username: auth.user.username,
          targetType: "user_report",
          targetId,
          decision: "flag",
          severity: "medium",
          categories: ["user_report"],
          reason,
          strikeDelta: 0,
        });
        return sendJson(req, res, 201, { reportId: evt.id });
      }

      // Moderation Feed
      if (method === "GET" && pathname === "/api/moderation/log") {
        const events = await store.listModerationEvents(30);
        return sendJson(req, res, 200, { events });
      }

      // Admin Moderation Endpoints (role === "admin" only)
      if (pathname.startsWith("/api/admin/")) {
        const auth = await authenticate(req);
        if (!auth || auth.user.role !== "admin") {
          return sendJson(req, res, 403, { error: "Admin permissions required." });
        }
        if (method === "POST" && pathname.startsWith("/api/admin/threads/") && pathname.endsWith("/pin")) {
          const id = pathname.slice("/api/admin/threads/".length, -"/pin".length);
          const body = await readJsonBody(req);
          const updated = await store.setThreadFlag(id, "pinned", body.pinned !== false);
          if (!updated) return sendJson(req, res, 404, { error: "Thread not found" });
          return sendJson(req, res, 200, { thread: updated });
        }
        if (method === "POST" && pathname.startsWith("/api/admin/threads/") && pathname.endsWith("/lock")) {
          const id = pathname.slice("/api/admin/threads/".length, -"/lock".length);
          const body = await readJsonBody(req);
          const updated = await store.setThreadFlag(id, "locked", body.locked !== false);
          if (!updated) return sendJson(req, res, 404, { error: "Thread not found" });
          return sendJson(req, res, 200, { thread: updated });
        }
        if (method === "DELETE" && pathname.startsWith("/api/admin/threads/")) {
          const id = pathname.slice("/api/admin/threads/".length);
          const updated = await store.setThreadFlag(id, "hidden", true);
          if (!updated) return sendJson(req, res, 404, { error: "Thread not found" });
          return sendJson(req, res, 200, { ok: true });
        }
        if (method === "DELETE" && pathname.startsWith("/api/admin/posts/")) {
          const id = pathname.slice("/api/admin/posts/".length);
          const ok = await store.hidePost(id);
          if (!ok) return sendJson(req, res, 404, { error: "Post not found" });
          return sendJson(req, res, 200, { ok: true });
        }
        if (method === "POST" && pathname.startsWith("/api/admin/users/") && pathname.endsWith("/unmute")) {
          const uname = decodeURIComponent(pathname.slice("/api/admin/users/".length, -"/unmute".length));
          const updated = await store.clearUserStrikes(uname);
          if (!updated) return sendJson(req, res, 404, { error: "User not found" });
          return sendJson(req, res, 200, { user: updated });
        }
        return sendJson(req, res, 404, { error: "Admin route not found" });
      }

      // Static fallback when SERVE_STATIC=true (for single-node local run)
      if (config.serveStatic && (method === "GET" || method === "HEAD") && !pathname.startsWith("/api/")) {
        const siteRoot = path.resolve(__dirname, "../..");
        let rel = pathname;
        if (rel === "/") rel = "/index.html";
        else if (rel === "/forums") rel = "/forums.html";
        else if (rel === "/profile") rel = "/profile.html";
        else if (rel === "/privacy") rel = "/privacy.html";
        else if (rel === "/terms") rel = "/terms.html";
        const filePath = path.join(siteRoot, rel);
        const blocked =
          rel.startsWith("/server") ||
          rel.startsWith("/infra") ||
          rel.startsWith("/.git") ||
          rel.includes(".env");
        if (!blocked && filePath.startsWith(siteRoot + path.sep) && fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()) {
          const ext = path.extname(filePath);
          const mimeMap = {
            ".html": "text/html; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".svg": "image/svg+xml",
            ".ico": "image/x-icon",
            ".xml": "application/xml; charset=utf-8",
            ".txt": "text/plain; charset=utf-8",
          };
          res.statusCode = 200;
          res.setHeader("Content-Type", mimeMap[ext] || "application/octet-stream");
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      return sendJson(req, res, 404, { error: "Not found" });
    } catch (err) {
      if (err && err.status === 403) {
        return sendJson(req, res, 403, { error: "CSRF validation failed." });
      }
      if (err && err.message === "BODY_TOO_LARGE") {
        return sendJson(req, res, 413, { error: "Payload too large." });
      }
      if (err && (err.message.includes("JSON") || err.message.includes("Unsupported") || err.message.includes("Invalid image") || err.message.includes("Rejected"))) {
        return sendJson(req, res, 400, { error: err.message });
      }
      console.error("[capri-api] internal error:", err);
      return sendJson(req, res, 500, { error: "Internal server error." });
    }
  }

  return handler;
}

module.exports = { createApp };
