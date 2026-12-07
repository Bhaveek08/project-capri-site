"use strict";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_CATEGORIES = new Set(["GENERAL", "TECH", "SHOWCASE", "SUPPORT"]);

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

// Flat, linear-time validators (length-checked first -> zero ReDoS backtracking)
function isValidUsername(u) {
  if (typeof u !== "string" || u.length < 3 || u.length > 24) return false;
  return /^[a-zA-Z0-9_-]+$/.test(u);
}

function isValidEmail(email) {
  if (typeof email !== "string" || email.length < 5 || email.length > 160) return false;
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@")) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || domain.length < 3 || domain.length > 95) return false;
  if (!/^[a-zA-Z0-9._+-]+$/.test(local)) return false;
  if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}$/.test(domain)) return false;
  return !domain.includes("..");
}

function isStrongPassword(pw) {
  if (typeof pw !== "string" || pw.length < 10 || pw.length > 128) return false;
  let classes = 0;
  if (/[a-z]/.test(pw)) classes++;
  if (/[A-Z]/.test(pw)) classes++;
  if (/[0-9]/.test(pw)) classes++;
  if (/[^a-zA-Z0-9]/.test(pw)) classes++;
  return classes >= 3;
}

function cleanText(val, maxLen) {
  if (typeof val !== "string") return "";
  // Strip C0 control chars except newline/tab; never interpret as HTML or templates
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
  isStrongPassword,
  cleanText,
  sanitizeSafeUrl,
  normalizeCategory,
  ALLOWED_CATEGORIES,
};
