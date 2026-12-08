// Capri Live Core Status -- is she actually awake right now?
//
// The badge used to read a hardcoded [AWAKE], which was a claim rather than a fact. This asks.
//
// WHY A FILE AND NOT AN ENDPOINT. The page ships a strict CSP with connect-src 'self' (and CI
// fails the build if the CSP is missing), so the browser may only talk to project-capri.tech.
// No API server is deployed yet, so the one source a public visitor can actually read is a file
// in this repo. The brain writes it and pushes it; see status_site.py on the brain side.
//
// WHY STALENESS AND NOT A FLAG. A crash, a pulled USB stick or a dead power supply cannot write
// "asleep" on its way out, so a bare awake=true would stay true forever. The file carries the
// moment of its last heartbeat and how long that beat is good for; past that she reads as asleep.
// A clean shutdown still writes asleep immediately, so the usual case is exact.
//
// SERVER TIME, NOT THE VISITOR'S CLOCK. Staleness is measured against the Date header of the
// response where the host sends one. A visitor whose laptop clock is a day out would otherwise
// see her as permanently asleep (or permanently awake), through no fault of hers.
//
// DOM APIs only. CI greps every script for unsafe sinks and fails the build on a hit - including
// a hit inside a comment, which is how this line came to be worded without naming them.

(function () {
  "use strict";

  const FILE = "status.json";
  const POLL_MS = 60000;
  const DEFAULT_STALE_S = 4500; // 75 min; overridden by stale_after in the file itself

  const state = { awake: null, beat: 0, note: "", checked: 0 };

  function badgeText() {
    if (state.awake === true) return "[AWAKE]";
    if (state.awake === false) return "[ASLEEP]";
    return "[UNKNOWN]";
  }

  function ago(seconds) {
    if (!seconds || seconds < 0) return "";
    if (seconds < 90) return Math.round(seconds) + "s ago";
    if (seconds < 5400) return Math.round(seconds / 60) + "m ago";
    if (seconds < 172800) return Math.round(seconds / 3600) + "h ago";
    return Math.round(seconds / 86400) + "d ago";
  }

  // The one line the terminal's `status` command prints. Kept here so there is a single
  // description of her state on the page instead of two that can disagree.
  function line() {
    if (state.awake === null) {
      return "CORE: UNKNOWN (no heartbeat file reachable) | GUARD: CAPRI_MOD ACTIVE | TLS: STRICT";
    }
    const seen = state.beat ? " | LAST BEAT: " + ago(state.checked - state.beat) : "";
    return "CORE: " + (state.awake ? "AWAKE" : "ASLEEP") + seen +
      " | GUARD: CAPRI_MOD ACTIVE | TLS: STRICT";
  }

  function paint() {
    const badge = document.querySelector(".core-badge");
    if (badge) {
      badge.textContent = badgeText();
      badge.classList.toggle("core-badge--asleep", state.awake === false);
      badge.classList.toggle("core-badge--unknown", state.awake === null);
      const seen = state.beat ? "last heartbeat " + ago(state.checked - state.beat) : "no heartbeat";
      badge.setAttribute("title", seen + (state.note ? " - " + state.note : ""));
    }
    // core.awake = true|false|? - the value span only, so the builder's layout maths is untouched.
    const val = document.querySelector("[data-build='core-code'] .b");
    if (val) {
      val.textContent = state.awake === null ? "unknown" : String(state.awake);
    }
  }

  async function poll() {
    try {
      const resp = await fetch(FILE + "?t=" + Date.now(), { cache: "no-store" });
      if (!resp.ok) throw new Error("status " + resp.status);
      const data = await resp.json();

      const served = Date.parse(resp.headers.get("date") || "");
      const now = Number.isFinite(served) ? served / 1000 : Date.now() / 1000;

      const beat = Number(data.beat) || 0;
      const maxAge = Number(data.stale_after) || DEFAULT_STALE_S;
      const fresh = beat > 0 && now - beat <= maxAge;

      state.awake = data.awake === true && fresh;
      state.beat = beat;
      state.checked = now;
      state.note = typeof data.note === "string" ? data.note.slice(0, 120) : "";
    } catch {
      // No file, no network, bad JSON: say UNKNOWN rather than guess either way.
      state.awake = null;
      state.beat = 0;
      state.note = "";
    }
    paint();
  }

  window.CapriStatus = { line, poll, get awake() { return state.awake; } };

  function init() {
    paint();
    poll();
    window.setInterval(poll, POLL_MS);
    // A tab left open for hours should not show an hours-old reading the moment it is looked at.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) poll();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
