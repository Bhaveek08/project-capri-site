// Capri Site -- Collaborative Multi-Cursor Portfolio Assembly
// Vanilla DOM + requestAnimationFrame overlay (CSP-safe, DOM APIs only)

(function () {
  "use strict";

  const CURSORS = [
    { name: "capri-01", color: "#ff2a3c", text: "#070405" },
    { name: "dom", color: "#2bff88", text: "#070405" },
    { name: "css", color: "#eaf0ff", text: "#070405" },
    { name: "sec", color: "#ff7a87", text: "#070405" },
    { name: "layout", color: "#ff2d78", text: "#070405" },
    { name: "type", color: "#ffd166", text: "#070405" },
    { name: "core", color: "#70d6ff", text: "#070405" },
    { name: "net", color: "#ff2a3c", text: "#070405" },
    { name: "ast", color: "#2bff88", text: "#070405" },
    { name: "ui", color: "#eaf0ff", text: "#070405" },
    { name: "sys", color: "#ff7a87", text: "#070405" },
    { name: "ops", color: "#ffd166", text: "#070405" },
  ];

  const SCRAMBLE_GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+/<>[]{}";

  let rafId = null;
  let safetyTimer = null;
  let isPlaying = false;
  let originalTextState = null;

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function easeOutCubic(t) {
    const u = clamp(t, 0, 1);
    return 1 - Math.pow(1 - u, 3);
  }

  function easeInOutCubic(t) {
    const u = clamp(t, 0, 1);
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function createSvgCursor(color) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 18 22");
    svg.setAttribute("class", "mc-arrow");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M1.5 1.5 L16 11.2 L9.4 12.6 L12.5 19.6 L9.8 20.8 L6.7 13.8 L1.5 17.4 Z");
    path.setAttribute("fill", color);
    path.setAttribute("stroke", "#070405");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linejoin", "miter");
    svg.appendChild(path);
    return svg;
  }

  function captureOriginalContent() {
    if (originalTextState) return originalTextState;

    const titleEl = document.querySelector("[data-build='title']");
    const subEl = document.querySelector("[data-build='sub']");
    const descEl = document.querySelector("[data-build='desc']");
    const coreCodeEl = document.querySelector("[data-build='core-code']");

    originalTextState = {
      titleText: titleEl ? titleEl.textContent : "Capri",
      subText: subEl ? subEl.textContent : "// Chaos in Code.",
      descNodes: descEl ? Array.from(descEl.childNodes).map((n) => n.cloneNode(true)) : [],
      descText: descEl ? descEl.textContent.replace(/\s+/g, " ").trim() : "",
      coreNodes: coreCodeEl ? Array.from(coreCodeEl.childNodes).map((n) => n.cloneNode(true)) : [],
    };
    return originalTextState;
  }

  function restoreOriginalContent() {
    if (!originalTextState) return;
    const titleEl = document.querySelector("[data-build='title']");
    const subEl = document.querySelector("[data-build='sub']");
    const descEl = document.querySelector("[data-build='desc']");
    const coreCodeEl = document.querySelector("[data-build='core-code']");

    if (titleEl) titleEl.textContent = originalTextState.titleText;
    if (subEl) subEl.textContent = originalTextState.subText;
    if (descEl && originalTextState.descNodes.length > 0) {
      descEl.replaceChildren(...originalTextState.descNodes.map((n) => n.cloneNode(true)));
    }
    if (coreCodeEl && originalTextState.coreNodes.length > 0) {
      coreCodeEl.replaceChildren(...originalTextState.coreNodes.map((n) => n.cloneNode(true)));
    }
  }

  function setScrambleText(el, target, progress, seed) {
    if (!el) return;
    const p = clamp(progress, 0, 1);
    if (p >= 1) {
      if (el.textContent !== target) el.textContent = target;
      return;
    }
    const lockedCount = Math.floor(p * target.length);
    let out = "";
    for (let i = 0; i < target.length; i++) {
      const ch = target[i];
      if (ch === " ") {
        out += " ";
      } else if (i < lockedCount) {
        out += ch;
      } else {
        const idx = Math.floor(
          Math.abs(Math.sin(seed * 17.3 + i * 7.1 + p * 43.0)) * SCRAMBLE_GLYPHS.length
        ) % SCRAMBLE_GLYPHS.length;
        out += SCRAMBLE_GLYPHS[idx];
      }
    }
    el.textContent = out;
  }

  function setTypedText(el, target, progress, withCursor) {
    if (!el) return;
    const p = clamp(progress, 0, 1);
    if (p >= 1) {
      if (el.textContent !== target) el.textContent = target;
      return;
    }
    const count = Math.floor(p * target.length);
    el.textContent = target.slice(0, count) + (withCursor && count < target.length ? "_" : "");
  }

  function getBoxRect(selector) {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    return { el, left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  }

  function createFrameElement(label, accentColor) {
    const frame = document.createElement("div");
    frame.className = "mc-frame";
    frame.style.borderColor = accentColor;

    const tag = document.createElement("span");
    tag.className = "mc-frame-tag";
    tag.style.backgroundColor = accentColor;
    tag.textContent = label;
    frame.appendChild(tag);

    const corners = ["tl", "tr", "bl", "br"];
    for (let i = 0; i < corners.length; i++) {
      const h = document.createElement("span");
      h.className = "mc-handle mc-handle-" + corners[i];
      h.style.borderColor = accentColor;
      frame.appendChild(h);
    }
    return { frame, tag };
  }

  function spawnClickRipple(stageEl, x, y, color) {
    const rip = document.createElement("div");
    rip.className = "mc-click";
    rip.style.left = x + "px";
    rip.style.top = y + "px";
    rip.style.borderColor = color;
    stageEl.appendChild(rip);
    setTimeout(() => {
      if (rip.parentNode) rip.parentNode.removeChild(rip);
    }, 450);
  }

  function stop() {
    isPlaying = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }

    document.documentElement.classList.remove("portfolio-building");
    document.body.classList.remove("portfolio-building");

    const buildTargets = document.querySelectorAll("[data-build]");
    for (let i = 0; i < buildTargets.length; i++) {
      buildTargets[i].classList.remove("mc-built", "mc-pending", "mc-wip");
      buildTargets[i].style.clipPath = "";
      buildTargets[i].style.opacity = "";
    }

    restoreOriginalContent();

    const stageEl = document.getElementById("build-stage");
    if (stageEl) {
      stageEl.classList.remove("active");
      stageEl.replaceChildren();
    }

    window.dispatchEvent(new CustomEvent("capri:portfolio-ready"));
  }

  function play() {
    stop();

    if (window.CapriCookies) {
      window.CapriCookies.markBuilt();
    }

    const portfolioEl = document.getElementById("portfolio");
    const stageEl = document.getElementById("build-stage");
    if (!portfolioEl || !stageEl) return;

    if (prefersReducedMotion()) {
      window.dispatchEvent(new CustomEvent("capri:portfolio-ready"));
      return;
    }

    const content = captureOriginalContent();
    const vw = Math.max(320, window.innerWidth || document.documentElement.clientWidth);
    const vh = Math.max(320, window.innerHeight || document.documentElement.clientHeight);
    const cx = vw * 0.5;
    const cy = vh * 0.46;

    // Ensure layout is measurable at final translateY(0) before measuring rects
    document.documentElement.classList.add("portfolio-building");
    document.body.classList.add("portfolio-building");
    void portfolioEl.offsetHeight;

    const rects = {
      topbar: getBoxRect("[data-build='topbar']"),
      brand: getBoxRect("[data-build='brand']"),
      nav: getBoxRect("[data-build='nav']"),
      replay: getBoxRect("[data-build='replay']"),
      title: getBoxRect("[data-build='title']"),
      sub: getBoxRect("[data-build='sub']"),
      desc: getBoxRect("[data-build='desc']"),
      pills: getBoxRect("[data-build='pills']"),
      core: getBoxRect("[data-build='core']"),
      coreBar: getBoxRect("[data-build='core-bar']"),
      coreCode: getBoxRect("[data-build='core-code']"),
      footer: getBoxRect("[data-build='footer']"),
    };

    const allTargets = document.querySelectorAll("[data-build]");
    for (let i = 0; i < allTargets.length; i++) {
      allTargets[i].classList.add("mc-pending");
    }

    stageEl.classList.add("active");
    stageEl.replaceChildren();

    // Central spawn reticle
    const seedEl = document.createElement("div");
    seedEl.className = "mc-seed";
    seedEl.textContent = "[ CAPRI // LIVE BUILD ]";
    seedEl.style.left = cx + "px";
    seedEl.style.top = cy + "px";
    stageEl.appendChild(seedEl);

    // Build wireframe frames
    const frameSpecs = [
      { key: "topbar", label: "header.topbar", color: "#ff2a3c", start: 0.44, build: 0.58, end: 2.35 },
      { key: "title", label: "h1.hero-title", color: "#eaf0ff", start: 0.64, build: 0.78, end: 2.38 },
      { key: "sub", label: "p.hero-sub", color: "#ff7a87", start: 0.88, build: 1.02, end: 2.38 },
      { key: "desc", label: "blockquote.psyche", color: "#2bff88", start: 1.12, build: 1.28, end: 2.42 },
      { key: "pills", label: "span.pill", color: "#ffd166", start: 1.50, build: 1.66, end: 2.44 },
      { key: "core", label: "aside.core-card", color: "#70d6ff", start: 0.96, build: 1.15, end: 2.46 },
      { key: "footer", label: "footer.legal", color: "#ff2d78", start: 1.72, build: 1.88, end: 2.48 },
    ];

    const frames = [];
    for (let i = 0; i < frameSpecs.length; i++) {
      const spec = frameSpecs[i];
      const box = rects[spec.key];
      if (!box) continue;
      const built = createFrameElement(
        spec.label + " · " + Math.round(box.width) + "x" + Math.round(box.height),
        spec.color
      );
      built.frame.style.left = box.left + "px";
      built.frame.style.top = box.top + "px";
      built.frame.style.width = box.width + "px";
      built.frame.style.height = box.height + "px";
      stageEl.appendChild(built.frame);
      frames.push({ spec, box, frame: built.frame, tag: built.tag, clicked: false });
    }

    // Helper for target points with safe viewport clamping (leaves room for tag pill)
    function ptOf(box, fx, fy, fallbackX, fallbackY) {
      if (!box) return { x: clamp(fallbackX, 16, vw - 76), y: clamp(fallbackY, 16, vh - 34) };
      return {
        x: clamp(box.left + box.width * fx, 14, vw - 76),
        y: clamp(box.top + box.height * fy, 14, vh - 34),
      };
    }

    const exitX = clamp(vw - 82, 16, vw - 82);
    const exitY = clamp(vh * 0.72, 120, vh - 44);

    // Waypoint tracks for each of the 12 cursors
    const cursorTracks = [
      // 0: Topbar & brand
      [
        { t: 0.42, p: ptOf(rects.topbar, 0.04, 0.5, vw * 0.1, 30) },
        { t: 0.62, p: ptOf(rects.brand, 0.7, 0.6, vw * 0.15, 30), click: true },
        { t: 1.15, p: ptOf(rects.title, 0.08, 0.2, vw * 0.2, vh * 0.35) },
        { t: 1.65, p: ptOf(rects.pills, 0.5, 0.5, vw * 0.25, vh * 0.68), click: true },
        { t: 2.38, p: { x: exitX, y: exitY - 60 } },
      ],
      // 1: Nav & links
      [
        { t: 0.44, p: ptOf(rects.nav || rects.topbar, 0.2, 0.5, vw * 0.45, 30) },
        { t: 0.68, p: ptOf(rects.nav || rects.topbar, 0.88, 0.5, vw * 0.55, 30), click: true },
        { t: 1.28, p: ptOf(rects.desc, 0.92, 0.15, vw * 0.48, vh * 0.52) },
        { t: 1.88, p: ptOf(rects.footer, 0.48, 0.5, vw * 0.5, vh - 50), click: true },
        { t: 2.40, p: { x: exitX, y: exitY - 40 } },
      ],
      // 2: Replay button & Core card corner
      [
        { t: 0.48, p: ptOf(rects.replay || rects.topbar, 0.5, 0.5, vw * 0.85, 30), click: true },
        { t: 0.98, p: ptOf(rects.core, 0.02, 0.05, vw * 0.6, vh * 0.36) },
        { t: 1.24, p: ptOf(rects.core, 0.98, 0.95, vw * 0.88, vh * 0.55), click: true },
        { t: 1.94, p: ptOf(rects.footer, 0.88, 0.5, vw * 0.82, vh - 50), click: true },
        { t: 2.42, p: { x: exitX, y: exitY - 20 } },
      ],
      // 3: Title drag-resize & scramble
      [
        { t: 0.58, p: ptOf(rects.title, 0.02, 0.15, vw * 0.15, vh * 0.32) },
        { t: 0.82, p: ptOf(rects.title, 0.98, 0.85, vw * 0.35, vh * 0.42), click: true },
        { t: 1.35, p: ptOf(rects.coreCode || rects.core, 0.2, 0.55, vw * 0.65, vh * 0.48) },
        { t: 1.78, p: ptOf(rects.coreCode || rects.core, 0.86, 0.55, vw * 0.82, vh * 0.48), click: true },
        { t: 2.44, p: { x: exitX, y: exitY } },
      ],
      // 4: Subtitle sweeper
      [
        { t: 0.66, p: ptOf(rects.sub, 0.04, 0.5, vw * 0.16, vh * 0.46) },
        { t: 1.08, p: ptOf(rects.sub, 0.95, 0.5, vw * 0.36, vh * 0.46), click: true },
        { t: 1.56, p: ptOf(rects.desc, 0.45, 0.88, vw * 0.32, vh * 0.60) },
        { t: 2.15, p: ptOf(rects.core, 0.5, 0.5, vw * 0.72, vh * 0.46) },
        { t: 2.45, p: { x: exitX, y: exitY + 18 } },
      ],
      // 5: Blockquote top-left border & lines
      [
        { t: 0.75, p: ptOf(rects.desc, 0.0, 0.04, vw * 0.14, vh * 0.50) },
        { t: 1.18, p: ptOf(rects.desc, 0.02, 0.96, vw * 0.14, vh * 0.62), click: true },
        { t: 1.62, p: ptOf(rects.desc, 0.78, 0.65, vw * 0.42, vh * 0.58) },
        { t: 2.02, p: ptOf(rects.footer, 0.15, 0.5, vw * 0.18, vh - 50), click: true },
        { t: 2.46, p: { x: exitX, y: exitY + 34 } },
      ],
      // 6: Core bar & badge
      [
        { t: 0.72, p: ptOf(rects.coreBar || rects.core, 0.12, 0.5, vw * 0.62, vh * 0.38) },
        { t: 1.14, p: ptOf(rects.coreBar || rects.core, 0.9, 0.5, vw * 0.86, vh * 0.38), click: true },
        { t: 1.70, p: ptOf(rects.title, 0.52, 0.5, vw * 0.25, vh * 0.38) },
        { t: 2.20, p: ptOf(rects.core, 0.88, 0.88, vw * 0.85, vh * 0.52) },
        { t: 2.47, p: { x: exitX, y: exitY + 48 } },
      ],
      // 7: Pill builder & accent checker
      [
        { t: 0.85, p: ptOf(rects.title, 0.7, 0.2, vw * 0.3, vh * 0.35) },
        { t: 1.48, p: ptOf(rects.pills, 0.15, 0.5, vw * 0.16, vh * 0.68) },
        { t: 1.72, p: ptOf(rects.pills, 0.88, 0.5, vw * 0.26, vh * 0.68), click: true },
        { t: 2.10, p: ptOf(rects.footer, 0.65, 0.4, vw * 0.6, vh - 50) },
        { t: 2.48, p: { x: exitX, y: exitY - 32 } },
      ],
      // 8..11: Roaming collaborative swarm cursors
      [
        { t: 0.55, p: { x: vw * 0.78, y: vh * 0.22 } },
        { t: 1.10, p: ptOf(rects.core, 0.35, 0.25, vw * 0.68, vh * 0.40), click: true },
        { t: 1.65, p: ptOf(rects.sub, 0.4, 0.5, vw * 0.25, vh * 0.46) },
        { t: 2.18, p: ptOf(rects.topbar, 0.5, 0.8, vw * 0.5, 45) },
        { t: 2.50, p: { x: exitX, y: exitY + 10 } },
      ],
      [
        { t: 0.52, p: { x: vw * 0.24, y: vh * 0.78 } },
        { t: 1.05, p: ptOf(rects.desc, 0.32, 0.4, vw * 0.28, vh * 0.54) },
        { t: 1.58, p: ptOf(rects.coreCode || rects.core, 0.55, 0.65, vw * 0.75, vh * 0.50), click: true },
        { t: 2.12, p: ptOf(rects.footer, 0.3, 0.5, vw * 0.3, vh - 50) },
        { t: 2.50, p: { x: exitX, y: exitY + 26 } },
      ],
      [
        { t: 0.50, p: { x: vw * 0.84, y: vh * 0.74 } },
        { t: 1.02, p: ptOf(rects.core, 0.82, 0.18, vw * 0.84, vh * 0.38) },
        { t: 1.54, p: ptOf(rects.pills, 0.5, 0.2, vw * 0.22, vh * 0.66) },
        { t: 2.08, p: ptOf(rects.nav || rects.topbar, 0.5, 0.5, vw * 0.5, 30), click: true },
        { t: 2.52, p: { x: exitX, y: exitY - 12 } },
      ],
      [
        { t: 0.48, p: { x: vw * 0.16, y: vh * 0.20 } },
        { t: 0.98, p: ptOf(rects.title, 0.42, 0.68, vw * 0.22, vh * 0.40), click: true },
        { t: 1.46, p: ptOf(rects.desc, 0.68, 0.25, vw * 0.38, vh * 0.52) },
        { t: 1.98, p: ptOf(rects.footer, 0.76, 0.5, vw * 0.75, vh - 50) },
        { t: 2.54, p: { x: exitX, y: exitY + 42 } },
      ],
    ];

    const cursorEls = [];
    for (let i = 0; i < CURSORS.length; i++) {
      const cfg = CURSORS[i];
      const node = document.createElement("div");
      node.className = "mc-cursor";
      node.appendChild(createSvgCursor(cfg.color));

      const pill = document.createElement("span");
      pill.className = "mc-tag";
      pill.style.backgroundColor = cfg.color;
      pill.style.color = cfg.text;
      pill.textContent = cfg.name;
      node.appendChild(pill);

      stageEl.appendChild(node);
      cursorEls.push({
        node,
        color: cfg.color,
        ringAng: (i / CURSORS.length) * Math.PI * 2,
        track: cursorTracks[i],
        firedClicks: new Set(),
        lastX: cx,
      });
    }

    const titleEl = document.querySelector("[data-build='title']");
    const subEl = document.querySelector("[data-build='sub']");
    const descEl = document.querySelector("[data-build='desc']");
    const coreCodeEl = document.querySelector("[data-build='core-code']");

    let descRestored = false;
    let coreRestored = false;
    let titleDone = false;
    let subDone = false;

    const totalDur = 2.90;
    const startMs = performance.now();
    isPlaying = true;

    function markBuilt(key) {
      const box = rects[key];
      if (!box) return;
      box.el.classList.remove("mc-pending", "mc-wip");
      box.el.classList.add("mc-built");
      box.el.style.clipPath = "";
    }

    function markWip(key, clipStr) {
      const box = rects[key];
      if (!box) return;
      box.el.classList.remove("mc-pending");
      box.el.classList.add("mc-wip");
      if (clipStr !== undefined) {
        box.el.style.clipPath = clipStr;
      }
    }

    function step(now) {
      if (!isPlaying) return;
      const t = (now - startMs) / 1000;

      // Seed reticle visibility (0 -> 0.45s)
      if (t < 0.48) {
        const sProg = t / 0.48;
        seedEl.style.opacity = String(sProg < 0.7 ? 1 : 1 - (sProg - 0.7) / 0.3);
        seedEl.style.transform = "translate(-50%, -50%) scale(" + lerp(0.92, 1.06, sProg) + ")";
      } else {
        seedEl.style.opacity = "0";
      }

      // Wireframe boxes
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        if (t < f.spec.start) {
          f.frame.style.opacity = "0";
        } else if (t < f.spec.build) {
          const p = easeOutCubic((t - f.spec.start) / (f.spec.build - f.spec.start));
          f.frame.style.opacity = String(p * 0.92);
          f.frame.style.transform = "scale(" + lerp(0.86, 1, p) + ")";
        } else if (t < f.spec.end) {
          f.frame.style.opacity = "0.85";
          f.frame.style.transform = "scale(1)";
        } else {
          const fade = 1 - clamp((t - f.spec.end) / 0.25, 0, 1);
          f.frame.style.opacity = String(0.85 * fade);
        }
      }

      // Reveal schedule for elements
      if (t >= 0.56) {
        markBuilt("topbar");
        markBuilt("brand");
        markBuilt("nav");
        markBuilt("replay");
      }

      if (t >= 0.72) {
        if (!titleDone) {
          const p = (t - 0.72) / 0.36;
          markWip("title", "none");
          setScrambleText(titleEl, content.titleText, p, 3.1);
          if (p >= 1) {
            markBuilt("title");
            titleDone = true;
          }
        }
      }

      if (t >= 0.94) {
        if (!subDone) {
          const p = (t - 0.94) / 0.34;
          markWip("sub", "none");
          setTypedText(subEl, content.subText, p, true);
          if (p >= 1) {
            markBuilt("sub");
            subDone = true;
          }
        }
      }

      if (t >= 1.12) {
        if (!coreRestored) {
          const p = easeOutCubic((t - 1.12) / 0.42);
          const insetRight = Math.round((1 - p) * 100);
          const insetBottom = Math.round((1 - Math.min(1, p * 1.25)) * 100);
          markWip("core", "inset(0 " + insetRight + "% " + insetBottom + "% 0)");
          if (p >= 0.35) markBuilt("coreBar");
          if (coreCodeEl) {
            markWip("coreCode", "none");
            const codeP = (t - 1.25) / 0.42;
            if (codeP < 1) {
              setTypedText(coreCodeEl, "core.chaos = true", Math.max(0, codeP), true);
            } else {
              coreCodeEl.replaceChildren(...content.coreNodes.map((n) => n.cloneNode(true)));
              markBuilt("core");
              markBuilt("coreCode");
              coreRestored = true;
            }
          } else if (p >= 1) {
            markBuilt("core");
            coreRestored = true;
          }
        }
      }

      if (t >= 1.24) {
        if (!descRestored) {
          const p = (t - 1.24) / 0.55;
          markWip("desc", "none");
          if (p < 1) {
            setTypedText(descEl, content.descText, p, true);
          } else {
            descEl.replaceChildren(...content.descNodes.map((n) => n.cloneNode(true)));
            markBuilt("desc");
            descRestored = true;
          }
        }
      }

      if (t >= 1.66) {
        markBuilt("pills");
      }

      if (t >= 1.88) {
        markBuilt("footer");
      }

      // Move all 12 multiplayer cursors
      for (let i = 0; i < cursorEls.length; i++) {
        const c = cursorEls[i];
        let x, y;
        let alpha = 1;

        if (t < 0.40) {
          // Orbit tightly around center seed
          const spin = c.ringAng + t * 5.2;
          const rad = 42 + Math.sin(t * 8 + i) * 6;
          x = cx + Math.cos(spin) * rad;
          y = cy + Math.sin(spin) * rad;
          alpha = clamp(t / 0.14, 0, 1);
        } else {
          // Follow waypoint track
          const tr = c.track;
          if (t <= tr[0].t) {
            const p = easeOutCubic((t - 0.40) / Math.max(0.08, tr[0].t - 0.40));
            const spin = c.ringAng + 0.40 * 5.2;
            const sx = cx + Math.cos(spin) * 42;
            const sy = cy + Math.sin(spin) * 42;
            x = lerp(sx, tr[0].p.x, p);
            y = lerp(sy, tr[0].p.y, p);
          } else {
            let segIdx = tr.length - 1;
            for (let k = 0; k < tr.length - 1; k++) {
              if (t >= tr[k].t && t <= tr[k + 1].t) {
                segIdx = k;
                break;
              }
            }
            if (segIdx >= tr.length - 1) {
              x = tr[tr.length - 1].p.x;
              y = tr[tr.length - 1].p.y;
            } else {
              const a = tr[segIdx];
              const b = tr[segIdx + 1];
              const segP = easeInOutCubic((t - a.t) / Math.max(0.05, b.t - a.t));
              // Slight curved arc offset so motion looks organic
              const arc = Math.sin(segP * Math.PI) * ((i % 2 === 0 ? 1 : -1) * 14);
              x = lerp(a.p.x, b.p.x, segP);
              y = lerp(a.p.y, b.p.y, segP) + arc;
              if (b.click && segP >= 0.92 && !c.firedClicks.has(segIdx + 1)) {
                c.firedClicks.add(segIdx + 1);
                spawnClickRipple(stageEl, b.p.x, b.p.y, c.color);
              }
            }
          }

          if (t > 2.45) {
            alpha = 1 - clamp((t - 2.45) / 0.40, 0, 1);
          }
        }

        const vx = x - c.lastX;
        c.lastX = x;
        const tilt = clamp(vx * 0.65, -14, 14);

        c.node.style.opacity = String(alpha);
        c.node.style.transform =
          "translate3d(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px, 0) rotate(" + tilt.toFixed(1) + "deg)";
      }

      if (t >= totalDur) {
        stop();
        return;
      }

      rafId = requestAnimationFrame(step);
    }

    safetyTimer = setTimeout(() => {
      if (isPlaying) stop();
    }, 4500);

    rafId = requestAnimationFrame(step);
  }

  window.CapriBuilder = {
    play,
    stop,
  };

  window.addEventListener("load", () => {
    if (typeof window.p5 === "undefined") {
      document.documentElement.classList.add("portfolio-active");
      document.body.classList.add("portfolio-active");
      const port = document.getElementById("portfolio");
      if (port) port.setAttribute("aria-hidden", "false");
      if (window.CapriCookies && window.CapriCookies.hasBuilt()) {
        window.dispatchEvent(new CustomEvent("capri:portfolio-ready"));
      } else {
        play();
      }
    }
  });
})();
