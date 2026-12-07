"use strict";

const crypto = require("crypto");
const { safeEqual } = require("./crypto");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/=+$/, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) throw new Error("Invalid base32 secret");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function buildOtpAuthUri(secret, accountName, issuer = "Project Capri") {
  const label = encodeURIComponent(issuer + ":" + accountName);
  return (
    "otpauth://totp/" +
    label +
    "?secret=" +
    encodeURIComponent(secret) +
    "&issuer=" +
    encodeURIComponent(issuer) +
    "&algorithm=SHA1&digits=6&period=30"
  );
}

function hotpAtStep(secretBase32, step) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, "0");
}

// Verifies 6-digit TOTP with strict anti-replay (rejects step <= lastUsedStep)
function verifyTotpCode(secretBase32, code, lastUsedStep = null, nowMs = Date.now()) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return { valid: false, step: null };
  }
  const currentStep = Math.floor(nowMs / 1000 / 30);
  const window = [-1, 0, 1];
  let matchedStep = null;

  for (let i = 0; i < window.length; i++) {
    const step = currentStep + window[i];
    if (step < 0) continue;
    const expected = hotpAtStep(secretBase32, step);
    if (safeEqual(expected, code)) {
      matchedStep = step;
    }
  }

  if (matchedStep === null) {
    return { valid: false, step: null };
  }
  if (typeof lastUsedStep === "number" && matchedStep <= lastUsedStep) {
    // Reject TOTP replay within/before the already-consumed time step
    return { valid: false, step: matchedStep, replayed: true };
  }
  return { valid: true, step: matchedStep, replayed: false };
}

module.exports = {
  generateTotpSecret,
  buildOtpAuthUri,
  hotpAtStep,
  verifyTotpCode,
};
