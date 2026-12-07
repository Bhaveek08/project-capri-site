"use strict";

const crypto = require("crypto");

const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEYLEN = 64;

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString("hex");
}

function randomId() {
  return crypto.randomUUID();
}

function safeEqual(a, b) {
  const bufA = Buffer.isBuffer(a) ? a : Buffer.from(String(a), "utf8");
  const bufB = Buffer.isBuffer(b) ? b : Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEYLEN, SCRYPT_OPTS, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(String(password), salt);
  return "scrypt$" + salt.toString("hex") + "$" + derived.toString("hex");
}

async function verifyPassword(password, stored) {
  if (typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length < 16 || expected.length !== KEYLEN) return false;
  const actual = await scryptAsync(String(password), salt);
  return crypto.timingSafeEqual(actual, expected);
}

// Process-ephemeral dummy hash so non-existent user lookups take constant work
const DUMMY_SALT = crypto.randomBytes(16);
const DUMMY_DERIVED = crypto.scryptSync(crypto.randomBytes(32), DUMMY_SALT, KEYLEN, SCRYPT_OPTS);

async function dummyPasswordWork(password) {
  const actual = await scryptAsync(String(password), DUMMY_SALT);
  // Perform timingSafeEqual to match code path
  crypto.timingSafeEqual(actual, DUMMY_DERIVED);
  return false;
}

// AES-256-GCM authenticated encryption (prevents CBC padding oracle attacks)
function encryptSecret(plaintext, key32) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key32, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return "gcm$" + iv.toString("hex") + "$" + tag.toString("hex") + "$" + enc.toString("hex");
}

function decryptSecret(payload, key32) {
  if (typeof payload !== "string") {
    throw new Error("Decryption failed");
  }
  const parts = payload.split("$");
  if (parts.length !== 4 || parts[0] !== "gcm") {
    throw new Error("Decryption failed");
  }
  const iv = Buffer.from(parts[1], "hex");
  const tag = Buffer.from(parts[2], "hex");
  const ciphertext = Buffer.from(parts[3], "hex");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Decryption failed");
  }
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key32, iv);
    decipher.setAuthTag(tag);
    const out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return out.toString("utf8");
  } catch {
    // Constant generic error: never leak tag vs format failure
    throw new Error("Decryption failed");
  }
}

module.exports = {
  randomToken,
  randomHex,
  randomId,
  safeEqual,
  hashPassword,
  verifyPassword,
  dummyPasswordWork,
  encryptSecret,
  decryptSecret,
};
