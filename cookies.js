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
  let statusBadgeEl = null;

  function hideBanner() {
    if (!bannerEl) return;
    bannerEl.classList.remove("active");
    bannerEl.setAttribute("aria-hidden", "true");
  }

  function updateStatusBadge() {
    if (!statusBadgeEl) return;
    const current = getConsent();
    statusBadgeEl.textContent = current ? "STATUS: " + current.toUpperCase() : "STATUS: UNSET";
  }

  function ensureBanner() {
    if (bannerEl) return bannerEl;

    const el = document.createElement("aside");
    el.id = "cookie-banner";
    el.className = "cookie-banner";
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", "Cookie and storage preferences");
    el.setAttribute("aria-hidden", "true");

    const head = document.createElement("div");
    head.className = "cookie-head";

    const title = document.createElement("span");
    title.className = "cookie-title";
    title.textContent = "[ COOKIES & STORAGE ]";

    statusBadgeEl = document.createElement("span");
    statusBadgeEl.className = "cookie-status";

    head.appendChild(title);
    head.appendChild(statusBadgeEl);

    const copy = document.createElement("p");
    copy.className = "cookie-copy";
    copy.textContent =
      "This site uses strictly necessary cookies and browser storage to remember UI navigation state and your preferences. No ad trackers or third-party analytics are used.";

    const actions = document.createElement("div");
    actions.className = "cookie-actions";

    const acceptBtn = document.createElement("button");
    acceptBtn.type = "button";
    acceptBtn.className = "cookie-btn cookie-btn-primary";
    acceptBtn.textContent = "[ accept ]";
    acceptBtn.addEventListener("click", () => {
      setConsent("accepted");
      updateStatusBadge();
      hideBanner();
    });

    const essentialBtn = document.createElement("button");
    essentialBtn.type = "button";
    essentialBtn.className = "cookie-btn";
    essentialBtn.textContent = "[ essential only ]";
    essentialBtn.addEventListener("click", () => {
      setConsent("essential");
      updateStatusBadge();
      hideBanner();
    });

    const policyLink = document.createElement("a");
    policyLink.className = "cookie-link";
    policyLink.href = "privacy#cookies";
    policyLink.textContent = "[ privacy ]";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cookie-close";
    closeBtn.setAttribute("aria-label", "Close cookie notice");
    closeBtn.textContent = "[x]";
    closeBtn.addEventListener("click", () => {
      if (!getConsent()) {
        setConsent("essential");
      }
      updateStatusBadge();
      hideBanner();
    });

    head.appendChild(closeBtn);
    actions.appendChild(acceptBtn);
    actions.appendChild(essentialBtn);
    actions.appendChild(policyLink);

    el.appendChild(head);
    el.appendChild(copy);
    el.appendChild(actions);

    document.body.appendChild(el);
    bannerEl = el;
    updateStatusBadge();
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
    updateStatusBadge();
    el.classList.add("active");
    el.setAttribute("aria-hidden", "false");
  }

  function isLegalPage() {
    return /(?:\/privacy|\/terms)(?:\.html)?$/i.test(window.location.pathname);
  }

  function init() {
    if (isLegalPage()) {
      markBuilt();
      if (!getConsent()) {
        showBanner(false);
      }
    }

    const prefBtns = document.querySelectorAll("[data-cookie-prefs]");
    for (let i = 0; i < prefBtns.length; i++) {
      prefBtns[i].addEventListener("click", () => {
        showBanner(true);
      });
    }

    const replayBtn = document.getElementById("btn-replay-rose");
    const footerReplay = document.getElementById("btn-footer-replay");
    if (replayBtn) replayBtn.addEventListener("click", hideBanner);
    if (footerReplay) footerReplay.addEventListener("click", hideBanner);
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
