// Capri Site -- Cookie Notice, Preferences & Session UI State
// Strictly CSP-safe (DOM APIs only)

(function () {
  "use strict";

  const CONSENT_COOKIE = "capri_consent";
  const BUILT_COOKIE = "capri_built";
  const CONSENT_MAX_AGE = 15552000; // 180 days

  function getCookie(name) {
    const prefix = name + "=";
    const parts = document.cookie ? document.cookie.split(";") : [];
    for (let i = 0; i < parts.length; i++) {
      const item = parts[i].trim();
      if (item.indexOf(prefix) === 0) {
        return decodeURIComponent(item.slice(prefix.length));
      }
    }
    return "";
  }

  function setCookie(name, value, maxAgeSeconds) {
    let cookie = name + "=" + encodeURIComponent(value) + "; path=/; SameSite=Lax";
    if (typeof maxAgeSeconds === "number") {
      cookie += "; max-age=" + maxAgeSeconds;
    }
    if (window.location.protocol === "https:") {
      cookie += "; Secure";
    }
    document.cookie = cookie;
  }

  function deleteCookie(name) {
    let cookie = name + "=; path=/; max-age=0; SameSite=Lax";
    if (window.location.protocol === "https:") {
      cookie += "; Secure";
    }
    document.cookie = cookie;
  }

  function markBuilt() {
    setCookie(BUILT_COOKIE, "1");
    try {
      window.sessionStorage.setItem(BUILT_COOKIE, "1");
    } catch {
      // ignore restricted storage
    }
  }

  function clearBuilt() {
    deleteCookie(BUILT_COOKIE);
    try {
      window.sessionStorage.removeItem(BUILT_COOKIE);
    } catch {
      // ignore restricted storage
    }
  }

  function hasBuilt() {
    if (getCookie(BUILT_COOKIE) === "1") return true;
    try {
      return window.sessionStorage.getItem(BUILT_COOKIE) === "1";
    } catch {
      return false;
    }
  }

  function getConsent() {
    const c = getCookie(CONSENT_COOKIE);
    if (c === "accepted" || c === "essential") return c;
    try {
      const ls = window.localStorage.getItem(CONSENT_COOKIE);
      if (ls === "accepted" || ls === "essential") return ls;
    } catch {
      // ignore
    }
    return "";
  }

  function setConsent(choice) {
    setCookie(CONSENT_COOKIE, choice, CONSENT_MAX_AGE);
    try {
      window.localStorage.setItem(CONSENT_COOKIE, choice);
    } catch {
      // ignore
    }
  }

  function clearAllPreferences() {
    deleteCookie(CONSENT_COOKIE);
    clearBuilt();
    try {
      window.localStorage.removeItem(CONSENT_COOKIE);
    } catch {
      // ignore
    }
  }

  let bannerEl = null;

  function hideBanner() {
    if (!bannerEl) return;
    bannerEl.classList.remove("active");
    bannerEl.setAttribute("aria-hidden", "true");
  }

  function ensureBanner() {
    if (bannerEl) return bannerEl;

    const el = document.createElement("aside");
    el.id = "cookie-banner";
    el.className = "cookie-banner";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Cookie and storage notice");
    el.setAttribute("aria-hidden", "true");

    const head = document.createElement("div");
    head.className = "cookie-head";

    const title = document.createElement("span");
    title.className = "cookie-title";
    title.textContent = "COOKIES & STORAGE";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cookie-close";
    closeBtn.setAttribute("aria-label", "Close cookie notice");
    closeBtn.textContent = "x";
    closeBtn.addEventListener("click", () => {
      if (!getConsent()) {
        setConsent("essential");
      }
      hideBanner();
    });

    head.appendChild(title);
    head.appendChild(closeBtn);

    const copy = document.createElement("p");
    copy.className = "cookie-copy";
    copy.textContent =
      "This site uses essential first-party cookies and session storage for navigation state, login sessions, and preferences. No ad trackers are used.";

    const actions = document.createElement("div");
    actions.className = "cookie-actions";

    const acceptBtn = document.createElement("button");
    acceptBtn.type = "button";
    acceptBtn.className = "cookie-btn cookie-btn-primary";
    acceptBtn.textContent = "Accept";
    acceptBtn.addEventListener("click", () => {
      setConsent("accepted");
      hideBanner();
    });

    const essentialBtn = document.createElement("button");
    essentialBtn.type = "button";
    essentialBtn.className = "cookie-btn";
    essentialBtn.textContent = "Essential only";
    essentialBtn.addEventListener("click", () => {
      setConsent("essential");
      hideBanner();
    });

    const policyLink = document.createElement("a");
    policyLink.className = "cookie-link";
    policyLink.href = "privacy#cookies";
    policyLink.textContent = "Privacy";

    actions.appendChild(acceptBtn);
    actions.appendChild(essentialBtn);
    actions.appendChild(policyLink);

    el.appendChild(head);
    el.appendChild(copy);
    el.appendChild(actions);

    document.body.appendChild(el);
    bannerEl = el;
    return el;
  }

  function showBanner(force) {
    if (!force && getConsent()) return;
    if (
      document.getElementById("canvas-root") &&
      (!document.documentElement.classList.contains("portfolio-active") ||
        document.documentElement.classList.contains("portfolio-building"))
    ) {
      return;
    }
    const el = ensureBanner();
    el.classList.add("active");
    el.setAttribute("aria-hidden", "false");
  }

  function init() {
    if (getConsent()) return;

    // On standalone pages (forums, profile, privacy, terms), show immediately
    if (!document.getElementById("canvas-root")) {
      showBanner(false);
      return;
    }

    // On index.html, show as soon as portfolio is active and not mid-build
    if (
      document.documentElement.classList.contains("portfolio-active") &&
      !document.documentElement.classList.contains("portfolio-building")
    ) {
      showBanner(false);
    }
  }

  window.addEventListener("capri:portfolio-ready", () => {
    if (!getConsent()) {
      showBanner(false);
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.CapriCookies = {
    getConsent,
    setConsent,
    markBuilt,
    clearBuilt,
    hasBuilt,
    clearAllPreferences,
    showBanner,
    hideBanner,
  };
})();
