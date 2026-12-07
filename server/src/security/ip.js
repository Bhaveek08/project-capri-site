"use strict";

const net = require("net");

function ipv4ToInt(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function normalizeIp(ip) {
  if (!ip) return "0.0.0.0";
  const trimmed = String(ip).trim();
  if (trimmed.startsWith("::ffff:")) return trimmed.slice(7);
  return trimmed;
}

function isIpInCidr(ip, cidr) {
  const normIp = normalizeIp(ip);
  const [range, bitsStr] = cidr.split("/");
  const normRange = normalizeIp(range);

  if (net.isIPv4(normIp) && net.isIPv4(normRange)) {
    const bits = bitsStr === undefined ? 32 : Number(bitsStr);
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    const ipInt = ipv4ToInt(normIp);
    const rangeInt = ipv4ToInt(normRange);
    return ipInt !== null && rangeInt !== null && (ipInt & mask) === (rangeInt & mask);
  }
  if (normIp === "::1" && (normRange === "::1" || normRange === "127.0.0.1")) {
    return true;
  }
  return normIp === normRange;
}

function isTrustedProxy(ip, trustedCidrs) {
  if (!trustedCidrs || trustedCidrs.length === 0) return false;
  return trustedCidrs.some((cidr) => isIpInCidr(ip, cidr));
}

// Extracts real client IP without trusting spoofed X-Forwarded-For from untrusted clients
function getClientIp(req, trustedCidrs = []) {
  const remote = normalizeIp(req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "0.0.0.0");
  if (!isTrustedProxy(remote, trustedCidrs)) {
    return remote;
  }
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    const chain = xff
      .split(",")
      .map((s) => normalizeIp(s))
      .filter((s) => net.isIP(s) !== 0);
    // Walk right-to-left skipping trusted proxies
    for (let i = chain.length - 1; i >= 0; i--) {
      if (!isTrustedProxy(chain[i], trustedCidrs)) {
        return chain[i];
      }
    }
    if (chain.length > 0) return chain[0];
  }
  return remote;
}

module.exports = { getClientIp, isTrustedProxy, normalizeIp };
