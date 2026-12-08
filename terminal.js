// Capri Interactive Construct Console (DOM APIs only)

(function () {
  "use strict";

  const RESPONSES = {
    help: [
      "commands: whoami | status | scan | rose | forums | clear",
    ],
    whoami: [
      "CAPRI // 4B PERSONALITY CONSTRUCT",
      "ORIGIN: DIGITIZED HUMAN PSYCHES // NETWORK: ACN002077",
    ],
    status: [
      "CORE: AWAKE | GUARD: CAPRI_MOD ACTIVE | TLS: STRICT",
    ],
    scan: [
      "SCANNING NODE... 0 TRACKERS | 0 SQLI | CSP ENFORCED [OK]",
    ],
  };

  function init() {
    const outEl = document.getElementById("core-term-log");
    const formEl = document.getElementById("core-term-form");
    const inputEl = document.getElementById("core-term-input");
    const chipBtns = document.querySelectorAll("[data-cmd]");

    if (!outEl || !formEl || !inputEl) return;

    function appendLine(text, cls) {
      const line = document.createElement("div");
      line.className = "core-log-line" + (cls ? " " + cls : "");
      line.textContent = text;
      outEl.appendChild(line);
      while (outEl.children.length > 6) {
        outEl.removeChild(outEl.firstChild);
      }
    }

    function runCommand(raw) {
      const cmd = String(raw || "").trim().toLowerCase();
      if (!cmd) return;
      appendLine("> " + cmd, "cmd");

      if (cmd === "clear") {
        outEl.replaceChildren();
        return;
      }
      if (cmd === "forums") {
        appendLine("routing -> /forums ...", "ok");
        window.location.href = "forums";
        return;
      }
      if (cmd === "rose") {
        if (typeof window.resetToRose === "function") {
          window.resetToRose();
          return;
        }
      }
      // LIVE, NOT A FIXED STRING. status.js knows whether she is actually awake; this printed
      // "CORE: AWAKE" whatever the truth was. Falls back to the fixed line if status.js is absent.
      if (cmd === "status" && window.CapriStatus && typeof window.CapriStatus.line === "function") {
        appendLine(window.CapriStatus.line(), "ok");
        return;
      }
      const reply = RESPONSES[cmd];
      if (reply) {
        for (let i = 0; i < reply.length; i++) {
          appendLine(reply[i], "ok");
        }
      } else {
        appendLine("unknown command '" + cmd.slice(0, 20) + "' (try 'help')", "err");
      }
    }

    formEl.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = inputEl.value;
      inputEl.value = "";
      runCommand(val);
    });

    for (let i = 0; i < chipBtns.length; i++) {
      chipBtns[i].addEventListener("click", () => {
        runCommand(chipBtns[i].getAttribute("data-cmd"));
      });
    }

    const corePill = document.querySelector(".hero-pills .pill");
    if (corePill) {
      corePill.addEventListener("click", () => runCommand("status"));
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
