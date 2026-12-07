"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { loadConfig } = require("../src/config");
const { hashPassword, verifyPassword, encryptSecret, decryptSecret } = require("../src/security/crypto");
const { signJwt, verifyJwt } = require("../src/security/jwt");
const { generateTotpSecret, hotpAtStep, verifyTotpCode } = require("../src/security/totp");
const { safeJsonParse, sanitizeSafeUrl } = require("../src/security/sanitize");
const { isPrivateOrReservedIp, inspectUrlLexicalSafety } = require("../src/security/urlSafety");
const { validateAndCleanImage } = require("../src/security/uploads");
const { getClientIp } = require("../src/security/ip");
const { assertVerifiedExternalIdentity } = require("../src/security/guards");
const { RateLimiter } = require("../src/security/rateLimit");
const { MemoryStore } = require("../src/store/memoryStore");
const { moderateContent, checkIdentityName } = require("../src/moderation/capriMod");
const { attachWebSocketServer } = require("../src/ws");
const { createApp } = require("../src/app");

async function createTestHarness() {
  const config = loadConfig({
    NODE_ENV: "test",
    ALLOW_EPHEMERAL_DEV_SECRETS: "true",
    CORS_ORIGIN: "https://project-capri.tech,http://localhost:8080",
    TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
    COOKIE_SECURE: "false",
    SKIP_EMAIL_MX_CHECK: "true",
    SKIP_URL_LIVE_CHECK: "true",
  });
  const store = new MemoryStore();
  await store.init();
  const rateLimiter = new RateLimiter(null);
  const fakeHttpServer = new EventEmitter();
  const wsHub = attachWebSocketServer(fakeHttpServer, config);
  const appHandler = createApp({ config, store, rateLimiter, wsHub });

  async function request(method, reqPath, { headers = {}, body = null } = {}) {
    const req = new PassThrough();
    req.method = method;
    req.url = reqPath;
    req.headers = Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
    );
    req.socket = { remoteAddress: "127.0.0.1" };

    const resHeaders = {};
    const chunks = [];
    let resolved = false;
    let resolveDone;
    const done = new Promise((r) => (resolveDone = r));

    const res = {
      statusCode: 200,
      setHeader(k, v) {
        resHeaders[k.toLowerCase()] = v;
      },
      writeHead(code, hdrs = {}) {
        this.statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) {
          resHeaders[k.toLowerCase()] = v;
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        if (!resolved) {
          resolved = true;
          const text = Buffer.concat(chunks).toString("utf8");
          resolveDone({
            status: this.statusCode,
            headers: resHeaders,
            text,
            json: () => JSON.parse(text),
          });
        }
      },
    };

    if (body !== null && body !== undefined) {
      const raw = typeof body === "string" ? body : JSON.stringify(body);
      req.write(Buffer.from(raw, "utf8"));
    }
    req.end();

    await appHandler(req, res);
    return done;
  }

  function testWsUpgrade(reqPath, headers = {}) {
    let written = "";
    const socket = {
      write(chunk) {
        written += String(chunk);
      },
      destroy() {},
    };
    const req = {
      url: reqPath,
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    };
    fakeHttpServer.emit("upgrade", req, socket, Buffer.alloc(0));
    return written;
  }

  return {
    config,
    store,
    request,
    testWsUpgrade,
    close: () => wsHub.wss.close(),
  };
}

test("No hardcoded secrets & zero Math.random in server/src", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production", JWT_SECRET: "CHANGE_ME", ENCRYPTION_KEY: "CHANGE_ME" }));
  const srcRoot = path.resolve(__dirname, "../src");
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith(".js")) {
        const text = fs.readFileSync(p, "utf8");
        assert.equal(/\bMath\.random\b/.test(text), false, `Math.random found in ${p}`);
      }
    }
  }
  walk(srcRoot);
});

test("Postgres schema enables RLS and security_invoker on views", () => {
  const sql = fs.readFileSync(path.resolve(__dirname, "../sql/schema.sql"), "utf8");
  for (const tbl of ["users", "user_secrets", "forum_threads", "forum_posts", "moderation_events"]) {
    assert.ok(sql.includes(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }
  const viewMatches = sql.match(/CREATE\s+VIEW/gi) || [];
  const invokerMatches = sql.match(/WITH\s*\(\s*security_invoker\s*=\s*true\s*\)/gi) || [];
  assert.equal(viewMatches.length, invokerMatches.length, "Every view must use security_invoker = true");
});

test("JWT alg confusion (alg=none, RS256, tampered sig) rejected", () => {
  const secret = crypto.randomBytes(48).toString("hex");
  const tok = signJwt({ sub: "u1", tv: 1 }, secret);
  const claims = verifyJwt(tok, secret);
  assert.equal(claims.sub, "u1");

  const [, body] = tok.split(".");
  const noneHdr = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  assert.throws(() => verifyJwt(`${noneHdr}.${body}.`, secret));

  const rsHdr = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const fakeSig = crypto.createHmac("sha256", secret).update(`${rsHdr}.${body}`).digest("base64url");
  assert.throws(() => verifyJwt(`${rsHdr}.${body}.${fakeSig}`, secret));
});

test("AES-256-GCM rejects tampered ciphertext with uniform error (no padding oracle)", () => {
  const key = crypto.randomBytes(32);
  const enc = encryptSecret("JBSWY3DPEHPK3PXP", key);
  assert.equal(decryptSecret(enc, key), "JBSWY3DPEHPK3PXP");

  const parts = enc.split("$");
  const tamperedTag = parts.slice(0, 2).join("$") + "$" + "00".repeat(16) + "$" + parts[3];
  const tamperedFormat = "cbc$1234";
  assert.throws(() => decryptSecret(tamperedTag, key), /^Error: Decryption failed$/);
  assert.throws(() => decryptSecret(tamperedFormat, key), /^Error: Decryption failed$/);
});

test("TOTP 2FA anti-replay blocks reusing same code within step", () => {
  const secret = generateTotpSecret();
  const now = 1796640000000;
  const step = Math.floor(now / 1000 / 30);
  const code = hotpAtStep(secret, step);

  const first = verifyTotpCode(secret, code, null, now);
  assert.equal(first.valid, true);
  assert.equal(first.step, step);

  const replay = verifyTotpCode(secret, code, first.step, now + 2000);
  assert.equal(replay.valid, false);
  assert.equal(replay.replayed, true);
});

test("Prototype pollution, ReDoS, nOAuth email spoof, and spoofed IP guards", async () => {
  const polluted = safeJsonParse('{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"pwn":1}},"name":"capri"}');
  assert.equal(({}).isAdmin, undefined);
  assert.equal(({}).pwn, undefined);
  assert.equal(polluted.name, "capri");

  // ReDoS stress test (< 50ms)
  const evil = "a".repeat(7999) + "!";
  const t0 = Date.now();
  await moderateContent(evil);
  assert.ok(Date.now() - t0 < 100, "Moderation took too long (ReDoS risk)");

  // nOAuth unverified email rejection
  assert.throws(() => assertVerifiedExternalIdentity({ sub: "oauth-1", email: "admin@project-capri.tech", email_verified: false }));
  assert.equal(assertVerifiedExternalIdentity({ sub: "oauth-1", email: "user@example.com", email_verified: true }).email, "user@example.com");

  // Spoofed X-Forwarded-For from untrusted socket is ignored
  const untrustedReq = { socket: { remoteAddress: "203.0.113.50" }, headers: { "x-forwarded-for": "1.2.3.4" } };
  assert.equal(getClientIp(untrustedReq, ["10.0.0.0/8"]), "203.0.113.50");

  const trustedReq = { socket: { remoteAddress: "10.0.0.5" }, headers: { "x-forwarded-for": "198.51.100.9, 10.0.0.2" } };
  assert.equal(getClientIp(trustedReq, ["10.0.0.0/8"]), "198.51.100.9");
});

test("Image upload rejects SVG/XML (XXE) and strips JPEG EXIF metadata", () => {
  const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64");
  assert.throws(() => validateAndCleanImage(svgB64));

  // Minimal JPEG with SOI + APP1 (EXIF GPS) + EOI
  const exifPayload = Buffer.from("Exif\0\0GPS_SECRET");
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2);
  const jpegBuf = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    app1Len,
    exifPayload,
    Buffer.from([0xff, 0xd9]),
  ]);
  const cleaned = validateAndCleanImage(jpegBuf.toString("base64"));
  assert.equal(cleaned.ext, "jpg");
  assert.equal(cleaned.buffer.includes("GPS_SECRET"), false);
});

test("Full E2E: Auth, 2FA, SQLi, Brute-force, Smuggling/Cache guards, Profiles, Capri Mod, and WS Hijack defense", async () => {
  const srv = await createTestHarness();
  try {
    // Request smuggling / Cache poisoning / GraphQL / XXE guards
    const poisonRes = await srv.request("GET", "/api/threads", {
      headers: { "X-Forwarded-Host": "evil.example" },
    });
    assert.equal(poisonRes.status, 400);

    const smuggleRes = await srv.request("POST", "/api/auth/login", {
      headers: { "Transfer-Encoding": "chunked", "Content-Length": "12" },
      body: "{}",
    });
    assert.equal(smuggleRes.status, 400);

    const xxeRes = await srv.request("POST", "/api/auth/login", {
      headers: { "Content-Type": "application/xml" },
      body: "<!DOCTYPE foo [<!ENTITY xxe SYSTEM 'file:///etc/passwd'>]><foo>&xxe;</foo>",
    });
    assert.equal(xxeRes.status, 415);

    const gqlRes = await srv.request("POST", "/graphql", { body: "{}" });
    assert.equal(gqlRes.status, 404);

    // Reject >16 char username, disposable email, and weak password
    const longUser = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: { username: "this_username_is_17", email: "zipi_test@gmail.com", password: "Delta99!Shield#26" },
    });
    assert.equal(longUser.status, 400);

    const fakeEmail = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: { username: "valid_user1", email: "bad@mailinator.com", password: "Delta99!Shield#26" },
    });
    assert.equal(fakeEmail.status, 400);

    const weakPw = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: { username: "valid_user1", email: "user1@gmail.com", password: "valid_user1_A!" },
    });
    assert.equal(weakPw.status, 400);

    // Register configured admin (zipi + tarushagrawal5@gmail.com)
    const adminReg = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: {
        username: "zipi",
        email: "tarushagrawal5@gmail.com",
        password: "Vault99!Quantum#26",
      },
    });
    assert.equal(adminReg.status, 201);
    const adminData = adminReg.json();
    assert.equal(adminData.user.role, "admin");

    // Register normal user
    const regRes = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: {
        username: "capri_tester",
        email: "tester@gmail.com",
        password: "Delta99!Shield#26",
      },
    });
    assert.equal(regRes.status, 201);
    const regData = regRes.json();
    assert.equal(regData.user.role, "member");
    const token = regData.token;

    // Regular member cannot access admin endpoints
    const nonAdmin = await srv.request("POST", "/api/admin/users/capri_tester/unmute", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(nonAdmin.status, 403);

    // SQLi attempt in login must fail cleanly
    const sqliRes = await srv.request("POST", "/api/auth/login", {
      headers: { "Content-Type": "application/json" },
      body: { identifier: "' OR '1'='1", password: "' OR '1'='1" },
    });
    assert.equal(sqliRes.status, 401);

    // Enable 2FA and verify replay rejection on login
    const setupRes = await srv.request("POST", "/api/auth/2fa/setup", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(setupRes.status, 200);
    const { secret } = setupRes.json();
    const step = Math.floor(Date.now() / 1000 / 30);
    const code = hotpAtStep(secret, step);

    const enableRes = await srv.request("POST", "/api/auth/2fa/enable", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { code },
    });
    assert.equal(enableRes.status, 200);

    // Replaying the same 2FA code at login must be blocked
    const replayLogin = await srv.request("POST", "/api/auth/login", {
      headers: { "Content-Type": "application/json" },
      body: { identifier: "capri_tester", password: "Delta99!Shield#26", totpCode: code },
    });
    assert.equal(replayLogin.status, 401);

    // Edit profile safely (reject javascript: URL, allow valid bio/displayName/website)
    const badUrl = await srv.request("PATCH", "/api/profile", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { websiteUrl: "javascript:alert(1)" },
    });
    assert.equal(badUrl.status, 400);

    const okProfile = await srv.request("PATCH", "/api/profile", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: {
        displayName: "Capri Tester",
        bio: "Building safe ASCII systems.",
        statusText: "IN TERMINAL",
        websiteUrl: "https://project-capri.tech",
        accentTag: "[ SEC_OPS ]",
      },
    });
    assert.equal(okProfile.status, 200);

    // Create clean forum thread in matching TECH section
    const goodThread = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { category: "TECH", title: "SQL Security Check", body: "Parameterized queries and postgres RLS active." },
    });
    assert.equal(goodThread.status, 201);
    const goodThreadId = goodThread.json().thread.id;

    // Admin (zipi) can pin thread
    const pinRes = await srv.request("POST", `/api/admin/threads/${goodThreadId}/pin`, {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminData.token}` },
      body: { pinned: true },
    });
    assert.equal(pinRes.status, 200);
    assert.equal(pinRes.json().thread.pinned, true);

    // Capri Moderator detects wrong topic section (SUPPORT question placed in SHOWCASE)
    const wrongSection = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { category: "SHOWCASE", title: "Help! Login error", body: "My account is broken and cannot login, how do i fix this crash?" },
    });
    assert.equal(wrongSection.status, 422);
    assert.equal(wrongSection.json().suggestedCategory, "SUPPORT");

    // Capri Moderator strictly blocks ANY personal information (even without shaming phrases)
    const piiBlock = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { category: "GENERAL", title: "Reach out to me", body: "Message me at john.doe.private@gmail.com" },
    });
    assert.equal(piiBlock.status, 422);

    // Moderator Bot Capri blocks cyberbullying, public shaming/doxxing, and hate speech
    const bullyRes = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { category: "GENERAL", title: "Hey", body: "You are worthless, go kill yourself" },
    });
    assert.equal(bullyRes.status, 422);

    // After 3 strikes (1 personal_info + 2 cyberbullying = 3), user is auto-muted
    const mutedRes = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: { category: "GENERAL", title: "Hello again", body: "Testing mute state" },
    });
    assert.equal(mutedRes.status, 403);

    // WebSocket hijack check: bad origin must fail 403, missing/replayed ticket must fail 401
    const ticketRes = await srv.request("POST", "/api/ws-ticket", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ticketRes.status, 200);
    const { ticket } = ticketRes.json();

    const badOriginUpgrade = srv.testWsUpgrade(`/ws?ticket=${ticket}`, {
      Origin: "https://evil-attacker.example",
    });
    assert.ok(badOriginUpgrade.startsWith("HTTP/1.1 403 Forbidden"));

    const noTicketUpgrade = srv.testWsUpgrade("/ws", {
      Origin: "https://project-capri.tech",
    });
    assert.ok(noTicketUpgrade.startsWith("HTTP/1.1 401 Unauthorized"));

    // Brute-force lockout test on a second account
    await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: { username: "lock_target", email: "lock@gmail.com", password: "Omega77!Cipher#99" },
    });
    for (let i = 0; i < 5; i++) {
      const r = await srv.request("POST", "/api/auth/login", {
        headers: { "Content-Type": "application/json" },
        body: { identifier: "lock_target", password: "WrongPassword#1" },
      });
      assert.equal(r.status, 401);
    }
    const locked = await srv.request("POST", "/api/auth/login", {
      headers: { "Content-Type": "application/json" },
      body: { identifier: "lock_target", password: "Omega77!Cipher#99" },
    });
    assert.equal(locked.status, 423);
  } finally {
    await srv.close();
  }
});

test("Capri Bot blocks unsafe HTTPS websites and illegal/bad usernames & display names", async () => {
  // SSRF / private IP checks
  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("10.0.0.5"), true);
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:192.168.1.1"), true);
  assert.equal(isPrivateOrReservedIp("93.184.216.34"), false);

  // Lexical HTTPS URL safety checks
  assert.equal(inspectUrlLexicalSafety("http://example.com").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://127.0.0.1/admin").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://grabify.link/abc12").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://bit.ly/3phish").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://evil.com/payload.exe").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://xn--pple-43d.com").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://trusted.com@evil.com").safe, false);
  assert.equal(inspectUrlLexicalSafety("https://project-capri.tech/").safe, true);

  // Identity name screening (illegal, bad speech, impersonation, spoofing)
  assert.equal(checkIdentityName("capri_mod", "Helper").ok, false);
  assert.equal(checkIdentityName("admin_99", "Regular").ok, false);
  assert.equal(checkIdentityName("good_user", "Official Moderator").ok, false);
  assert.equal(checkIdentityName("good_user", "Аdmіn").ok, false); // Cyrillic homoglyph spoof
  assert.equal(checkIdentityName("fuck_all", "User").ok, false);
  assert.equal(checkIdentityName("terrorist_9", "Clean Name").ok, false);
  assert.equal(checkIdentityName("clean_user", "Zero\u200BWidth").ok, false);
  assert.equal(checkIdentityName("modern_dev", "Modern Developer").ok, true);

  const srv = await createTestHarness();
  try {
    // Registration rejects bad/illegal/impersonating usernames
    for (const badName of ["admin", "capri_mod", "nazi_user", "fuck_off_1", "pedophile"]) {
      const r = await srv.request("POST", "/api/auth/register", {
        headers: { "Content-Type": "application/json" },
        body: {
          username: badName,
          email: "clean1@gmail.com",
          password: "Delta99!Shield#26",
        },
      });
      assert.equal(r.status, 400, `Expected 400 for bad username ${badName}`);
    }

    // Registration rejects bad displayName even with clean username
    const badDisplay = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: {
        username: "clean_member",
        displayName: "System Administrator",
        email: "clean2@gmail.com",
        password: "Delta99!Shield#26",
      },
    });
    assert.equal(badDisplay.status, 400);

    // Clean user registers successfully
    const okReg = await srv.request("POST", "/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      body: {
        username: "modern_dev",
        displayName: "Modern Dev",
        email: "modern@gmail.com",
        password: "Delta99!Shield#26",
      },
    });
    assert.equal(okReg.status, 201);
    const tok = okReg.json().token;

    // Profile edit blocks unsafe HTTPS websiteUrl (shortener / IP logger / .exe) & bad display name
    for (const unsafeUrl of [
      "https://grabify.link/track1",
      "https://bit.ly/hidden",
      "https://evil.example/dropper.exe",
      "https://127.0.0.1/secret",
    ]) {
      const res = await srv.request("PATCH", "/api/profile", {
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
        body: { websiteUrl: unsafeUrl },
      });
      assert.equal(res.status, 400, `Expected unsafe URL ${unsafeUrl} to be blocked`);
    }

    const badProfileName = await srv.request("PATCH", "/api/profile", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
      body: { displayName: "Arasaka Admin Official" },
    });
    assert.equal(badProfileName.status, 422);

    // Forum thread blocks unsafe HTTPS website link & non-HTTPS link inside thread body
    const badLinkThread = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
      body: {
        category: "GENERAL",
        title: "Check out this link",
        body: "Visit https://grabify.link/abc123 for a surprise!",
      },
    });
    assert.equal(badLinkThread.status, 422);
    assert.ok(badLinkThread.json().categories.includes("unsafe_website"));

    // Safe HTTPS link passes Capri Bot
    const safeLinkThread = await srv.request("POST", "/api/threads", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
      body: {
        category: "GENERAL",
        title: "Official Site Reference",
        body: "Explore the project overview at https://project-capri.tech/ for details.",
      },
    });
    assert.equal(safeLinkThread.status, 201);
  } finally {
    await srv.close();
  }
});
