"use strict";

const dns = require("dns").promises;
const net = require("net");

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "broadcasthost",
  "metadata.google.internal",
  "metadata.goog",
]);

const BLOCKED_TLDS = [
  ".local",
  ".internal",
  ".localhost",
  ".lan",
  ".home",
  ".corp",
  ".arpa",
  ".onion",
  ".bit",
  ".invalid",
  ".example",
  ".test",
];

// URL shorteners & IP-logger / blind redirect domains
const SHORTENER_AND_LOGGER_HOSTS = new Set([
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "is.gd",
  "ow.ly",
  "rb.gy",
  "cutt.ly",
  "shorturl.at",
  "rebrand.ly",
  "tiny.cc",
  "adf.ly",
  "bc.vc",
  "ouo.io",
  "grabify.link",
  "iplogger.org",
  "iplogger.com",
  "iplogger.ru",
  "2no.co",
  "yip.su",
  "blasze.tk",
  "ps3cfw.com",
  "bmwforum.co",
  "leancoding.co",
  "spottyfly.com",
  "stopify.co",
  "yoütu.be",
]);

const EXECUTABLE_EXTENSIONS = [
  ".exe",
  ".msi",
  ".bat",
  ".cmd",
  ".ps1",
  ".vbs",
  ".vbe",
  ".hta",
  ".scr",
  ".pif",
  ".cpl",
  ".msc",
  ".apk",
  ".dmg",
  ".iso",
  ".sh",
  ".jar",
];

const UNSAFE_URL_TERMS = [
  "phish",
  "malware",
  "ransomware",
  "keylogger",
  "infostealer",
  "stealer",
  "trojan",
  "warez",
  "doxbin",
  "csam",
  "darkweb",
  "carding",
  "cvv-shop",
  "free-nitro",
  "steam-gift",
  "seed-phrase",
  "verify-wallet",
  "wallet-connect-claim",
];

function ipv4ToInt(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidr4(ipInt, baseStr, maskBits) {
  const base = ipv4ToInt(baseStr);
  if (base === null || ipInt === null) return false;
  const mask = maskBits === 0 ? 0 : (0xffffffff << (32 - maskBits)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

/** Returns true if IPv4/IPv6 belongs to loopback, private, link-local, or reserved space. */
function isPrivateOrReservedIp(ipRaw) {
  const ip = String(ipRaw || "").trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    return (
      inCidr4(n, "0.0.0.0", 8) ||
      inCidr4(n, "10.0.0.0", 8) ||
      inCidr4(n, "100.64.0.0", 10) ||
      inCidr4(n, "127.0.0.0", 8) ||
      inCidr4(n, "169.254.0.0", 16) ||
      inCidr4(n, "172.16.0.0", 12) ||
      inCidr4(n, "192.0.0.0", 24) ||
      inCidr4(n, "192.0.2.0", 24) ||
      inCidr4(n, "192.168.0.0", 16) ||
      inCidr4(n, "198.18.0.0", 15) ||
      inCidr4(n, "198.51.100.0", 24) ||
      inCidr4(n, "203.0.113.0", 24) ||
      inCidr4(n, "224.0.0.0", 4) ||
      inCidr4(n, "240.0.0.0", 4)
    );
  }
  if (ver === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(ip.slice(7));
    }
    if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("ff")) {
      return true;
    }
    return false;
  }
  return true;
}

function isNumericHostTrick(host) {
  const bare = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) return true;
  if (/^\d+$/.test(bare) || /^0x[0-9a-f]+$/i.test(bare)) return true;
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)(?:\.(?:0x[0-9a-f]+|0[0-7]+|\d+)){1,3}$/i.test(bare)) return true;
  return false;
}

/** Validates HTTPS URL structure, homographs, shorteners, private hosts, and risky paths. */
function inspectUrlLexicalSafety(rawUrl) {
  const input = String(rawUrl || "").trim();
  if (!input) return { safe: false, reason: "Empty URL." };
  if (input.length > 300) return { safe: false, reason: "URL exceeds maximum allowed length (300 chars)." };
  if (/[\s\u0000-\u001F\u007F]/.test(input)) {
    return { safe: false, reason: "URL contains whitespace or control characters." };
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { safe: false, reason: "Malformed URL." };
  }

  if (parsed.protocol !== "https:") {
    return { safe: false, reason: `Insecure scheme (${parsed.protocol}) blocked; only https:// links are allowed.` };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: "Credentialed URLs (user:pass@host) are blocked as phishing risk." };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) {
    return { safe: false, reason: "Invalid or single-label hostname." };
  }
  if (BLOCKED_HOSTNAMES.has(host) || isNumericHostTrick(host)) {
    return { safe: false, reason: "Direct IP addresses and local/internal hosts are blocked." };
  }
  for (let i = 0; i < BLOCKED_TLDS.length; i++) {
    if (host.endsWith(BLOCKED_TLDS[i])) {
      return { safe: false, reason: "Local, reserved, or darknet domain suffix is not allowed." };
    }
  }

  const labels = host.split(".");
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i] || labels[i].startsWith("xn--")) {
      return { safe: false, reason: "Punycode/IDN homograph domain names are blocked." };
    }
  }

  for (const blocked of SHORTENER_AND_LOGGER_HOSTS) {
    if (host === blocked || host.endsWith("." + blocked)) {
      return { safe: false, reason: "URL shorteners and IP-logger domains are blocked for safety." };
    }
  }

  const fullLower = (host + parsed.pathname + parsed.search).toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();
  for (let i = 0; i < EXECUTABLE_EXTENSIONS.length; i++) {
    if (pathLower.endsWith(EXECUTABLE_EXTENSIONS[i])) {
      return { safe: false, reason: `Direct executable/installer downloads (${EXECUTABLE_EXTENSIONS[i]}) are blocked.` };
    }
  }
  for (let i = 0; i < UNSAFE_URL_TERMS.length; i++) {
    if (fullLower.includes(UNSAFE_URL_TERMS[i])) {
      return { safe: false, reason: "URL matches known phishing, malware, or unsafe content pattern." };
    }
  }

  return { safe: true, url: parsed.toString(), hostname: host };
}

/** Extracts candidate URLs/schemes from freeform text in linear time. */
function extractUrlsFromText(text) {
  const s = String(text || "").slice(0, 8000);
  const found = [];
  const regex = /\b(?:https?|ftp|file):\/\/[^\s<>"'`]+|\b(?:javascript|data|vbscript):[^\s<>"'`]+/gi;
  let m;
  while ((m = regex.exec(s)) !== null && found.length < 25) {
    const cleaned = m[0].replace(/[.,;!?)\]]+$/, "");
    found.push(cleaned);
  }
  return found;
}

async function optionalSafeBrowsingCheck(urlStr, config) {
  if (!config || !config.safeBrowsingKey) return { safe: true };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const endpoint =
      "https://safebrowsing.googleapis.com/v4/threatMatches:find?key=" +
      encodeURIComponent(config.safeBrowsingKey);
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        client: { clientId: "capri-mod", clientVersion: "1.0" },
        threatInfo: {
          threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
          platformTypes: ["ANY_PLATFORM"],
          threatEntryTypes: ["URL"],
          threatEntries: [{ url: urlStr }],
        },
      }),
    });
    if (!resp.ok) return { safe: true };
    const data = await resp.json();
    if (data && Array.isArray(data.matches) && data.matches.length > 0) {
      return { safe: false, reason: "Flagged by Google Safe Browsing threat feed." };
    }
    return { safe: true };
  } catch {
    return { safe: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Full website safety verification:
 * 1. Lexical HTTPS & anti-phishing checks
 * 2. DNS lookup ensuring zero private/SSRF IP addresses
 * 3. Optional live TLS HEAD probe + redirect target validation
 * 4. Optional Safe Browsing check when SAFE_BROWSING_KEY is set
 */
async function verifyHttpsWebsiteSafe(rawUrl, options = {}) {
  const lex = inspectUrlLexicalSafety(rawUrl);
  if (!lex.safe) {
    return lex;
  }

  if (options.skipLiveCheck) {
    return { safe: true, url: lex.url };
  }

  const timeoutMs = Number(options.timeoutMs || 2500);
  const dnsTimer = new Promise((_, rej) => setTimeout(() => rej(new Error("DNS_TIMEOUT")), timeoutMs));
  let records;
  try {
    records = await Promise.race([dns.lookup(lex.hostname, { all: true }), dnsTimer]);
  } catch {
    return { safe: false, reason: `Domain '${lex.hostname}' could not be resolved safely.` };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return { safe: false, reason: `Domain '${lex.hostname}' has no valid DNS records.` };
  }
  for (let i = 0; i < records.length; i++) {
    if (isPrivateOrReservedIp(records[i].address)) {
      return { safe: false, reason: "Website resolves to a private or reserved IP address." };
    }
  }

  const sb = await optionalSafeBrowsingCheck(lex.url, options.config);
  if (!sb.safe) return sb;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(lex.url, {
      method: "HEAD",
      redirect: "manual",
      signal: ctrl.signal,
    });
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (loc) {
        const resolvedRedirect = new URL(loc, lex.url).toString();
        const redirCheck = inspectUrlLexicalSafety(resolvedRedirect);
        if (!redirCheck.safe) {
          return { safe: false, reason: "Website redirects to an unsafe destination: " + redirCheck.reason };
        }
      }
    }
    return { safe: true, url: lex.url };
  } catch (err) {
    const code = (err && err.cause && err.cause.code) || (err && err.code) || "";
    const msg = String((err && err.message) || "");
    if (
      code.includes("CERT") ||
      code.includes("SSL") ||
      code.includes("TLS") ||
      msg.toLowerCase().includes("certificate")
    ) {
      return { safe: false, reason: "Website failed HTTPS TLS certificate verification." };
    }
    return { safe: false, reason: "HTTPS website failed reachability/safety verification." };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  isPrivateOrReservedIp,
  inspectUrlLexicalSafety,
  extractUrlsFromText,
  verifyHttpsWebsiteSafe,
};
