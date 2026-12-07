"use strict";

// HTTP Request Smuggling, Cache Poisoning, XXE, GraphQL Alias, SAML/nOAuth guards

function checkHttpSecurityGuards(req, res) {
  const headers = req.headers || {};

  // 1. Request smuggling defense: reject conflicting Transfer-Encoding + Content-Length
  if (headers["transfer-encoding"] && headers["content-length"]) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Malformed framing headers" }));
    return false;
  }

  // 2. Cache poisoning defense: reject unkeyed rewrite/host override headers
  if (headers["x-original-url"] || headers["x-rewrite-url"] || headers["x-forwarded-host"]) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Unrecognized routing override header" }));
    return false;
  }

  // 3. XXE defense: reject XML/SVG payloads at gateway/API boundary
  const ctype = String(headers["content-type"] || "").toLowerCase();
  if (ctype.includes("xml") || ctype.includes("svg")) {
    res.writeHead(415, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "XML/SVG payloads are disabled" }));
    return false;
  }

  // 4. GraphQL alias/batching defense: no GraphQL endpoint exposed
  const urlPath = (req.url || "/").split("?")[0].toLowerCase();
  if (urlPath === "/graphql" || urlPath.startsWith("/graphql/")) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
    return false;
  }

  return true;
}

// nOAuth / SAML Bypass defense: never link or sign in via unverified email claims
function assertVerifiedExternalIdentity(claims) {
  if (!claims || typeof claims !== "object") {
    throw new Error("Invalid identity assertion");
  }
  if (claims.email_verified !== true) {
    throw new Error("External identity email must be cryptographically verified");
  }
  if (typeof claims.sub !== "string" || !claims.sub) {
    throw new Error("Immutable provider subject required");
  }
  return { sub: claims.sub, email: String(claims.email || "").toLowerCase() };
}

module.exports = { checkHttpSecurityGuards, assertVerifiedExternalIdentity };
