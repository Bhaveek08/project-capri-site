"use strict";

const crypto = require("crypto");
const { safeEqual, randomId } = require("./crypto");

function b64urlEncode(buf) {
  return Buffer.from(buf).toString("base64url");
}

function b64urlDecodeJson(seg) {
  if (typeof seg !== "string" || seg.length === 0 || seg.length > 4096) {
    throw new Error("Invalid JWT segment");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(seg)) {
    throw new Error("Invalid JWT encoding");
  }
  const jsonStr = Buffer.from(seg, "base64url").toString("utf8");
  return JSON.parse(jsonStr);
}

// Strictly pinned HS256 JWT (rejects alg=none, RS/ES/EdDSA confusion, missing claims)
function signJwt(payload, secret, opts = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlSec = typeof opts.ttlSec === "number" ? opts.ttlSec : 3600;
  const header = { alg: "HS256", typ: "JWT" };

  const claims = {
    ...payload,
    iss: opts.issuer || "project-capri.tech",
    aud: opts.audience || "capri-forums",
    iat: nowSec,
    nbf: nowSec,
    exp: nowSec + ttlSec,
    jti: randomId(),
  };

  const headB64 = b64urlEncode(JSON.stringify(header));
  const bodyB64 = b64urlEncode(JSON.stringify(claims));
  const signingInput = headB64 + "." + bodyB64;
  const sig = crypto.createHmac("sha256", secret).update(signingInput).digest("base64url");
  return signingInput + "." + sig;
}

function verifyJwt(token, secret, opts = {}) {
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) {
    throw new Error("Invalid token");
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid token structure");
  }

  const [headB64, bodyB64, sigB64] = parts;
  const header = b64urlDecodeJson(headB64);

  // Pin exact algorithm; reject 'none', 'RS256', etc.
  if (!header || typeof header !== "object" || header.alg !== "HS256" || header.typ !== "JWT") {
    throw new Error("Unsupported or mismatched JWT algorithm");
  }
  if (Object.prototype.hasOwnProperty.call(header, "crit")) {
    throw new Error("Unsupported critical header");
  }

  const signingInput = headB64 + "." + bodyB64;
  const expectedSig = crypto.createHmac("sha256", secret).update(signingInput).digest();
  if (!/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    throw new Error("Invalid token signature");
  }
  const actualSig = Buffer.from(sigB64, "base64url");
  if (!safeEqual(actualSig, expectedSig)) {
    throw new Error("Invalid token signature");
  }

  const claims = b64urlDecodeJson(bodyB64);
  if (!claims || typeof claims !== "object") {
    throw new Error("Invalid token claims");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = opts.issuer || "project-capri.tech";
  const expectedAud = opts.audience || "capri-forums";

  if (claims.iss !== expectedIss || claims.aud !== expectedAud) {
    throw new Error("Invalid token issuer or audience");
  }
  if (typeof claims.exp !== "number" || nowSec >= claims.exp) {
    throw new Error("Token expired");
  }
  if (typeof claims.nbf === "number" && nowSec < claims.nbf - 5) {
    throw new Error("Token not active yet");
  }
  if (typeof claims.sub !== "string" || !claims.sub) {
    throw new Error("Missing subject");
  }

  return claims;
}

module.exports = { signJwt, verifyJwt };
