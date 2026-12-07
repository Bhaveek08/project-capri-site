"use strict";

const dns = require("dns").promises;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_CATEGORIES = new Set(["GENERAL", "TECH", "SHOWCASE", "SUPPORT"]);

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "tempmail.com",
  "temp-mail.org",
  "10minutemail.com",
  "guerrillamail.com",
  "yopmail.com",
  "sharklasers.com",
  "trashmail.com",
  "throwawaymail.com",
  "getnada.com",
  "dispostable.com",
  "fakeinbox.com",
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "localhost",
  "invalid",
]);

const WEAK_PASSWORD_TERMS = [
  "password",
  "123456",
  "qwerty",
  "letmein",
  "welcome",
  "admin123",
  "arasaka",
  "capricorn",
  "iloveyou",
  "abc123",
];

// Recursively strips prototype pollution keys into clean null-prototype objects
function sanitizeJsonValue(val, depth = 0) {
  if (depth > 8) {
    throw new Error("JSON nesting depth exceeded");
  }
  if (val === null || typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return val;
  }
  if (Array.isArray(val)) {
    if (val.length > 100) throw new Error("Array too large");
    return val.map((item) => sanitizeJsonValue(item, depth + 1));
  }
  if (typeof val === "object") {
    const clean = Object.create(null);
    const keys = Object.keys(val);
    if (keys.length > 64) throw new Error("Too many object keys");
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = sanitizeJsonValue(val[k], depth + 1);
    }
    return clean;
  }
  return null;
}

function safeJsonParse(raw) {
  if (typeof raw !== "string") throw new Error("Invalid JSON");
  const parsed = JSON.parse(raw);
  return sanitizeJsonValue(parsed, 0);
}

// Strict 3-16 character username validator (linear time, zero ReDoS)
function isValidUsername(u) {
  if (typeof u !== "string" || u.length < 3 || u.length > 16) return false;
  return /^[a-zA-Z0-9_-]+$/.test(u);
}

function isValidEmail(email) {
  if (typeof email !== "string" || email.length < 5 || email.length > 160) return false;
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@")) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (local.length > 64 || domain.length < 3 || domain.length > 95) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!/^[a-zA-Z0-9._+-]+$/.test(local)) return false;
  if (!/^[a-z0-9.-]+\.[a-z]{2,24}$/.test(domain)) return false;
  if (domain.includes("..") || domain.startsWith("-") || domain.endsWith("-")) return false;
  if (DISPOSABLE_DOMAINS.has(domain)) return false;
  return true;
}

// Verifies domain is real and capable of receiving mail via DNS MX lookup
async function verifyRealEmail(email, skipMxCheck = false) {
  if (!isValidEmail(email)) {
    return { valid: false, reason: "Enter a valid, non-disposable email address." };
  }
  if (skipMxCheck) {
    return { valid: true, reason: "" };
  }
  const domain = email.slice(email.indexOf("@") + 1).toLowerCase();
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("DNS_TIMEOUT")), 3000));
  try {
    const mx = await Promise.race([dns.resolveMx(domain), timeout]);
    if (Array.isArray(mx) && mx.length > 0 && mx.some((r) => r.exchange && r.exchange !== ".")) {
      return { valid: true, reason: "" };
    }
    return { valid: false, reason: "Email domain has no valid mail server (MX record)." };
  } catch (err) {
    if (err && err.code === "ENODATA") {
      try {
        const aRecs = await Promise.race([dns.resolve4(domain), timeout]);
        if (Array.isArray(aRecs) && aRecs.length > 0) return { valid: true, reason: "" };
      } catch {
        // fall through
      }
    }
    return { valid: false, reason: "Email domain does not appear to be real or reachable." };
  }
}

// Strong password: 12-128 chars, all 4 classes, no weak terms, no username/email overlap
function isStrongPassword(pw, username = "", email = "") {
  if (typeof pw !== "string" || pw.length < 12 || pw.length > 128) return false;
  if (!/[a-z]/.test(pw)) return false;
  if (!/[A-Z]/.test(pw)) return false;
  if (!/[0-9]/.test(pw)) return false;
  if (!/[^a-zA-Z0-9]/.test(pw)) return false;

  const lower = pw.toLowerCase();
  for (let i = 0; i < WEAK_PASSWORD_TERMS.length; i++) {
    if (lower.includes(WEAK_PASSWORD_TERMS[i])) return false;
  }
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) {
    return false;
  }
  if (email && email.includes("@")) {
    const local = email.slice(0, email.indexOf("@")).toLowerCase();
    if (local.length >= 3 && lower.includes(local)) return false;
  }
  return true;
}

function cleanText(val, maxLen) {
  if (typeof val !== "string") return "";
  let out = "";
  for (let i = 0; i < val.length && out.length < maxLen; i++) {
    const code = val.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      out += val[i];
    }
  }
  return out.trim();
}

function sanitizeSafeUrl(raw, allowRelativeUploads = false) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > 300) return null;
  if (allowRelativeUploads && /^\/uploads\/[a-f0-9-]+\.(?:png|jpg|webp|gif)$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function normalizeCategory(cat) {
  const up = typeof cat === "string" ? cat.trim().toUpperCase() : "GENERAL";
  return ALLOWED_CATEGORIES.has(up) ? up : "GENERAL";
}

module.exports = {
  sanitizeJsonValue,
  safeJsonParse,
  isValidUsername,
  isValidEmail,
  verifyRealEmail,
  isStrongPassword,
  cleanText,
  sanitizeSafeUrl,
  normalizeCategory,
  ALLOWED_CATEGORIES,
};
