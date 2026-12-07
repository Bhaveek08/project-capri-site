// Capri Site -- Shared API, Auth, CSRF & WebSocket Ticket Client
// Strictly CSP-safe (DOM APIs only, zero hardcoded endpoints)

(function () {
  "use strict";

  const API_STORAGE_KEY = "capri_api_base";
  const TOKEN_STORAGE_KEY = "capri_jwt";
  const CSRF_STORAGE_KEY = "capri_csrf";

  function getApiBase() {
    try {
      const saved = window.localStorage.getItem(API_STORAGE_KEY);
      if (saved) return saved.replace(/\/+$/, "");
    } catch {
      // ignore
    }
    const meta = document.querySelector('meta[name="capri-api-base"]');
    if (meta && meta.content) {
      return meta.content.trim().replace(/\/+$/, "");
    }
    // Same-origin fallback when served through Nginx/Docker gateway or localhost
    if (
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1"
    ) {
      return "";
    }
    return "";
  }

  function setApiBase(url) {
    const clean = String(url || "").trim().replace(/\/+$/, "");
    if (clean) {
      try {
        const parsed = new URL(clean);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error("API URL must use https:// or http://");
        }
      } catch {
        throw new Error("Enter a valid API URL (for example https://api.project-capri.tech)");
      }
    }
    try {
      if (clean) window.localStorage.setItem(API_STORAGE_KEY, clean);
      else window.localStorage.removeItem(API_STORAGE_KEY);
    } catch {
      // ignore
    }
    return clean;
  }

  function getToken() {
    try {
      return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function getCsrf() {
    try {
      return window.sessionStorage.getItem(CSRF_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function setSession(token, csrf) {
    try {
      if (token) window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      else window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      if (csrf) window.sessionStorage.setItem(CSRF_STORAGE_KEY, csrf);
      else window.sessionStorage.removeItem(CSRF_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  function resolveUrl(path) {
    if (/^https?:\/\//i.test(path)) return path;
    const base = getApiBase();
    if (!base) return path;
    return base + (path.startsWith("/") ? path : "/" + path);
  }

  async function request(path, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const headers = new Headers(opts.headers || {});
    const token = getToken();
    const csrf = getCsrf();

    if (token && !headers.has("Authorization")) {
      headers.set("Authorization", "Bearer " + token);
    }
    if (csrf && method !== "GET" && method !== "HEAD") {
      headers.set("X-Capri-CSRF", csrf);
    }
    if (opts.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    if (path.startsWith("/api/") && !hasConfiguredBackend()) {
      const err = new Error(
        "project-capri.tech runs on static GitHub Pages hosting (no live Node.js server). Open http://localhost:3000/forums locally to use the live database & Capri Bot, or link a deployed API server via capri-api-base."
      );
      err.status = 503;
      throw err;
    }

    const resp = await fetch(resolveUrl(path), {
      method,
      headers,
      credentials: "include",
      cache: "no-store",
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

    const text = await resp.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: "Backend endpoint returned non-JSON response (" + resp.status + ")." };
    }

    if (!resp.ok) {
      const err = new Error((data && data.error) || "Request failed (" + resp.status + ")");
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function connectWs(onEvent) {
    const { ticket } = await request("/api/ws-ticket", { method: "POST" });
    const base = getApiBase();
    const httpUrl = base || window.location.origin;
    const wsUrl = httpUrl.replace(/^http/i, "ws") + "/ws?ticket=" + encodeURIComponent(ticket);
    const ws = new WebSocket(wsUrl);
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (onEvent) onEvent(msg);
      } catch {
        // ignore malformed frame
      }
    });
    return ws;
  }

  function safeImageSrc(url) {
    if (!url || typeof url !== "string") return "";
    if (/^\/uploads\/[a-f0-9-]+\.(?:png|jpg|webp|gif)$/.test(url)) {
      return resolveUrl(url);
    }
    if (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url)) {
      return url;
    }
    try {
      const u = new URL(url);
      if (u.protocol === "https:") return u.toString();
    } catch {
      // ignore
    }
    return "";
  }

  function hasConfiguredBackend() {
    if (getApiBase()) return true;
    return (
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1"
    );
  }

  window.CapriApi = {
    getApiBase,
    setApiBase,
    hasConfiguredBackend,
    getToken,
    setSession,
    resolveUrl,
    request,
    connectWs,
    safeImageSrc,
  };
})();
