// Capri Site -- Single 3D ASCII Rose -> Tap Petal Explosion (ready for AI Portfolio transition)
// p5.js + ASCII mixed website

const TAU = Math.PI * 2;
const RAMP_DENSE = " .'`^\",:;!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

const PALETTE = {
  crimson: {
    shadow: [40, 6, 14],
    mid: [172, 24, 46],
    high: [242, 104, 124],
    rim: [255, 158, 174],
  },
  leaf: {
    shadow: [18, 46, 38],
    mid: [58, 134, 98],
    high: [126, 204, 164],
    rim: [158, 224, 188],
  },
  stem: {
    shadow: [16, 38, 30],
    mid: [48, 98, 72],
    high: [92, 154, 118],
    rim: [116, 176, 138],
  },
  starPink: [248, 168, 198],
  starBlue: [166, 206, 252],
  starGold: [248, 214, 146],
  starGlint: [252, 248, 255],
  arasakaRed: [230, 0, 24],
  arasakaCrimson: [168, 10, 26],
  arasakaEmber: [255, 68, 82],
  arasakaAsh: [216, 198, 200],
};

const TIMELINE = {
  stemStart: 0.15,
  stemEnd: 1.45,
  budPop: 1.25,
  openStart: 1.75,
  openDur: 3.1,
  fallStart: 4.8,
};

const TAP_HINT_TIME = 2.0;
// Tap-to-explode unlocks once the "tap the rose" prompt appears
const ROSE_READY_TIME = TAP_HINT_TIME;

const HACK_CHARS = "01#$@%&/\\|{}[]*+~<>?!^0123456789ABCDEF";
const HACK_COMMANDS = [
  "> ssh -f capri@acn002077.arasaka",
  "[!] BYPASSING ICE_FIREWALL :: PORT_OPEN",
  "sudo override --target=ARASAKA_OS",
  "inject ./core.capri --uid=4B_CORE",
  "0x7F: KILL_WATCHDOG // OK",
  "DECRYPTING // PSYCHE_CONSTRUCT",
  "chmod 777 /root/neural_link",
  "rm -rf /sys/arasaka/lock/*",
  "> core.chaos = true;",
  "CAPRI // CHAOS IN CODE",
  "HIJACK_COMPLETE [200 OK]",
  ">>> OVERRIDE: CAPRI AWAKE <<<",
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function cross3(ax, ay, az, bx, by, bz) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function makeBasisY(dx, dy, dz) {
  const [ux, uy, uz] = normalize3(dx, dy, dz);
  const ref = Math.abs(uz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const [rx, ry, rz] = normalize3(...cross3(ux, uy, uz, ref[0], ref[1], ref[2]));
  const [fx, fy, fz] = cross3(rx, ry, rz, ux, uy, uz);
  return { r: [rx, ry, rz], u: [ux, uy, uz], f: [fx, fy, fz] };
}

// High-detail cached parametric spiral rose mesh
const ROSE_SPIRAL = 280;
const ROSE_ALONG = 11;
const ROSE_CACHE_STEPS = 48;
const roseMeshCache = new Map();

function getRoseMesh(bloomVal) {
  const qKey = Math.round(clamp(bloomVal, 0, 1) * ROSE_CACHE_STEPS);
  const cached = roseMeshCache.get(qKey);
  if (cached) return cached;

  const openVal = qKey / ROSE_CACHE_STEPS;
  const spread = 1.32 + 4.5 * openVal;
  const wrap = smoothstep(0.0, 0.72, openVal);
  const radPinch = 0.66 + 0.34 * wrap;
  const yPinch = 0.64 + 0.36 * wrap;

  const aMin = 2.1 * Math.PI;
  const aMax = 18.8 * Math.PI;
  const total = ROSE_SPIRAL * ROSE_ALONG;

  const px = new Float32Array(total);
  const py = new Float32Array(total);
  const pz = new Float32Array(total);
  const nx = new Float32Array(total);
  const ny = new Float32Array(total);
  const nz = new Float32Array(total);
  const ao = new Float32Array(total);
  const isRim = new Uint8Array(total);
  const isDew = new Uint8Array(total);

  for (let ia = 0; ia < ROSE_SPIRAL; ia++) {
    const uNorm = ia / (ROSE_SPIRAL - 1);
    const angle = aMin + (aMax - aMin) * uNorm;
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);

    const lean = (Math.PI * 0.5) * Math.exp(-angle / (spread * Math.PI));
    const sinL = Math.sin(lean);
    const cosL = Math.cos(lean);

    const modA = (3.6 * angle) % TAU;
    const tMod = 1 - modA / Math.PI;
    const wTerm = 1.25 * tMod * tMod - 0.25;
    const width = 1 - 0.5 * wTerm * wTerm;

    for (let iv = 0; iv < ROSE_ALONG; iv++) {
      const idx = ia * ROSE_ALONG + iv;
      const v = iv / (ROSE_ALONG - 1);
      const cup = 1.92 * v * v * Math.pow(1.28 * v - 1, 2) * sinL;
      const r = width * (v * sinL + cup * cosL) * 0.78 * radPinch;
      const y = width * (v * cosL - cup * sinL) * 0.78 * yPinch;

      px[idx] = r * sinA;
      py[idx] = y;
      pz[idx] = r * cosA;

      const heartShade = 0.25 + 0.75 * Math.pow(1 - uNorm, 0.75);
      const baseShade = 0.32 + 0.68 * Math.pow(v, 0.68);
      ao[idx] = clamp(heartShade * baseShade * 1.15, 0.16, 1.0);
      isRim[idx] = v >= 0.88 ? 1 : 0;
      isDew[idx] = v >= 0.85 && (ia * 19 + iv * 29) % 79 === 0 ? 1 : 0;
    }
  }

  for (let ia = 0; ia < ROSE_SPIRAL; ia++) {
    const ia0 = Math.max(0, ia - 1);
    const ia1 = Math.min(ROSE_SPIRAL - 1, ia + 1);
    const uNorm = ia / (ROSE_SPIRAL - 1);
    const angle = aMin + (aMax - aMin) * uNorm;
    const outX = Math.sin(angle);
    const outY = 0.32;
    const outZ = Math.cos(angle);

    for (let iv = 0; iv < ROSE_ALONG; iv++) {
      const iv0 = Math.max(0, iv - 1);
      const iv1 = Math.min(ROSE_ALONG - 1, iv + 1);
      const idx = ia * ROSE_ALONG + iv;

      const iA0 = ia0 * ROSE_ALONG + iv;
      const iA1 = ia1 * ROSE_ALONG + iv;
      const iV0 = ia * ROSE_ALONG + iv0;
      const iV1 = ia * ROSE_ALONG + iv1;

      const dax = px[iA1] - px[iA0];
      const day = py[iA1] - py[iA0];
      const daz = pz[iA1] - pz[iA0];

      const dvx = px[iV1] - px[iV0];
      const dvy = py[iV1] - py[iV0];
      const dvz = pz[iV1] - pz[iV0];

      let cx = day * dvz - daz * dvy;
      let cy = daz * dvx - dax * dvz;
      let cz = dax * dvy - day * dvx;

      if (cx * outX + cy * outY + cz * outZ < 0) {
        cx = -cx; cy = -cy; cz = -cz;
      }
      const len = Math.hypot(cx, cy, cz) || 1;
      nx[idx] = cx / len;
      ny[idx] = cy / len;
      nz[idx] = cz / len;
    }
  }

  const mesh = { px, py, pz, nx, ny, nz, ao, isRim, isDew, total };
  roseMeshCache.set(qKey, mesh);
  return mesh;
}

// Single Hero Rose Configuration
const HERO_ROSE = {
  cx: 0.02,
  cy: 0.22,
  cz: 0.04,
  dir: [0.14, 0.92, 0.36],
  scale: 0.62,
  basis: makeBasisY(0.14, 0.92, 0.36),
};

// Build curved stem, thorns, 5 sepals, and 3 sculpted rose leaves
function buildSingleRoseParts() {
  const staticPts = [];

  // 1. Gracefully curved stem from y = -1.08 up to HERO_ROSE base
  const p0 = [-0.04, -1.08, -0.02];
  const p1 = [-0.09, -0.45, 0.01];
  const p2 = [HERO_ROSE.cx - HERO_ROSE.dir[0] * 0.04, HERO_ROSE.cy - HERO_ROSE.dir[1] * 0.04, HERO_ROSE.cz - HERO_ROSE.dir[2] * 0.04];

  function stemPoint(u) {
    const iu = 1 - u;
    return [
      iu * iu * p0[0] + 2 * iu * u * p1[0] + u * u * p2[0],
      iu * iu * p0[1] + 2 * iu * u * p1[1] + u * u * p2[1],
      iu * iu * p0[2] + 2 * iu * u * p1[2] + u * u * p2[2],
    ];
  }

  for (let si = 0; si <= 68; si++) {
    const u = si / 68;
    const [cx, cy, cz] = stemPoint(u);
    const radius = 0.026 * (1 - 0.15 * u) + 0.015 * Math.pow(Math.max(0, u - 0.88) / 0.12, 1.5);
    const appear = TIMELINE.stemStart + (TIMELINE.stemEnd - TIMELINE.stemStart) * u;

    for (let ai = 0; ai < 10; ai++) {
      const ang = (ai / 10) * TAU;
      const nx = Math.cos(ang);
      const nz = Math.sin(ang);
      staticPts.push({
        x: cx + nx * radius,
        y: cy,
        z: cz + nz * radius,
        nx, ny: 0.12, nz,
        kind: "stem",
        ao: 0.82,
        ch: null,
        appear,
      });
    }
  }

  // Thorns along the stem
  const thornSpecs = [
    { u: 0.28, ang: 0.3 },
    { u: 0.44, ang: 2.5 },
    { u: 0.62, ang: -0.9 },
    { u: 0.78, ang: 1.8 },
  ];
  for (const th of thornSpecs) {
    const [bx, by, bz] = stemPoint(th.u);
    const dirX = Math.cos(th.ang);
    const dirZ = Math.sin(th.ang);
    const appear = TIMELINE.stemStart + (TIMELINE.stemEnd - TIMELINE.stemStart) * th.u + 0.12;
    for (let k = 0; k <= 5; k++) {
      const f = k / 5;
      staticPts.push({
        x: bx + dirX * (0.024 + f * 0.055),
        y: by + f * 0.025,
        z: bz + dirZ * (0.024 + f * 0.055),
        nx: dirX, ny: 0.4, nz: dirZ,
        kind: "stem",
        ao: 0.9,
        ch: null,
        appear,
      });
    }
  }

  // 2. Three sculpted rose leaves branching along the stem
  const leafConfigs = [
    { u: 0.68, dir: [0.85, 0.22, 0.35], len: 0.44, wid: 0.16, roll: 0.22 },
    { u: 0.50, dir: [-0.88, 0.16, 0.32], len: 0.48, wid: 0.17, roll: -0.25 },
    { u: 0.32, dir: [0.68, -0.05, 0.58], len: 0.40, wid: 0.145, roll: 0.15 },
  ];

  for (const lc of leafConfigs) {
    const [bx, by, bz] = stemPoint(lc.u);
    const basis = makeBasisY(lc.dir[0], lc.dir[1], lc.dir[2]);
    const cr = Math.cos(lc.roll);
    const sr = Math.sin(lc.roll);
    const stemArrive = TIMELINE.stemStart + (TIMELINE.stemEnd - TIMELINE.stemStart) * lc.u;

    // Petiole connecting stem to leaf blade
    for (let k = 0; k <= 6; k++) {
      const f = k / 6;
      staticPts.push({
        x: bx + basis.u[0] * (f * 0.09),
        y: by + basis.u[1] * (f * 0.09),
        z: bz + basis.u[2] * (f * 0.09),
        nx: basis.f[0], ny: basis.f[1], nz: basis.f[2],
        kind: "stem", ao: 0.85, ch: null, appear: stemArrive + f * 0.15,
      });
    }

    for (let si = 0; si <= 18; si++) {
      const s = si / 18;
      const half = lc.wid * Math.sqrt(s) * Math.pow(1 - s, 0.72) * 2.15 * (1 + 0.06 * Math.sin(s * 34));
      const curl = -0.08 * s * s;
      for (let wi = -5; wi <= 5; wi++) {
        const w = wi / 5;
        const crease = 0.028 * w * w;
        const rw = w * half * cr - (curl + crease) * sr;
        const rh = w * half * sr + (curl + crease) * cr;
        const px = bx + basis.u[0] * (0.08 + s * lc.len) + basis.r[0] * rw + basis.f[0] * rh;
        const py = by + basis.u[1] * (0.08 + s * lc.len) + basis.r[1] * rw + basis.f[1] * rh;
        const pz = bz + basis.u[2] * (0.08 + s * lc.len) + basis.r[2] * rw + basis.f[2] * rh;

        const [nnx, nny, nnz] = normalize3(
          basis.f[0] * cr + basis.r[0] * (w * 0.45),
          basis.f[1] * cr + basis.r[1] * (w * 0.45),
          basis.f[2] * cr + basis.r[2] * (w * 0.45)
        );
        staticPts.push({
          x: px, y: py, z: pz,
          nx: nnx, ny: nny, nz: nnz,
          kind: "leaf",
          ao: 0.48 + 0.52 * s,
          ch: null,
          appear: stemArrive + 0.15 + s * 0.45,
        });
      }
    }
  }

  return staticPts;
}

function buildStars(rng, count) {
  const stars = [];
  for (let i = 0; i < count; i++) {
    stars.push({ g0: rng(), g1: rng(), g2: rng(), g3: rng(), g4: rng(), g5: rng() });
  }
  return stars;
}

function buildFallingPetals(rng, count) {
  const petals = [];
  for (let i = 0; i < count; i++) {
    petals.push({
      xNorm: rng() * 2 - 1,
      yOffset: rng(),
      z0: (rng() - 0.5) * 0.85 + 0.15,
      speed: 0.055 + rng() * 0.045,
      swayAmp: 0.08 + rng() * 0.12,
      swayFreq: 0.6 + rng() * 0.8,
      spinSpeed: (rng() - 0.5) * 2.2,
      phase: rng() * TAU,
    });
  }
  return petals;
}

// Runtime grid & state
let gridCols = 128;
let gridRows = 68;
let cellW = 7.6;
let cellH = 13.0;
let fontSize = 12;

let zBuf = new Float32Array(0);
let charBuf = new Array(0);
let rBuf = new Uint8Array(0);
let gBuf = new Uint8Array(0);
let bBuf = new Uint8Array(0);

let staticPoints = [];
let stars = [];
let fallingPetals = [];

let stage = "rose"; // "rose" -> "burst" -> "login" -> "hack" -> "portfolio"
let simTime = 0;
let burstTime = 0;
let burstParticles = [];
let loginTriggeredFromBurst = false;
let loginTimers = [];

let hackTime = 0;
let hackSwapped = false;
let hackColDelays = [];
let hackColSpeeds = [];
let hackColSeeds = [];
let hackCmdDrops = [];
let hackCanvas = null;
let hackCtx = null;

let isPaused = false;
let userYaw = 0;
let userPitch = 0;
let targetYaw = 0;
let targetPitch = 0;
let isDragging = false;
let activePointerId = null;
let downX = 0;
let downY = 0;
let lastPointerX = 0;
let lastPointerY = 0;

function isFinePointer() {
  return Boolean(window.matchMedia && window.matchMedia("(pointer: fine)").matches);
}

function getViewportSize() {
  const vv = window.visualViewport;
  const w = Math.max(1, Math.round(vv ? vv.width : window.innerWidth || windowWidth));
  const h = Math.max(1, Math.round(vv ? vv.height : window.innerHeight || windowHeight));
  return { w, h };
}

function getSceneMetrics() {
  const camDist = 3.15;
  const aspectX = cellH / cellW;
  const W = gridCols * cellW;
  const H = gridRows * cellH;
  // Rose spans ~1.82 vertically and ~1.10 horizontally.
  // Scale to fill ~85% of screen height on landscape or ~95% of screen width on portrait mobile.
  const pxPerUnitY = (H * 0.85) / 1.84;
  const pxPerUnitX = (W * 0.95) / 1.12;
  const pxPerUnit = Math.min(pxPerUnitY, pxPerUnitX);
  const fov = (pxPerUnit * camDist) / cellH;
  const centerX = gridCols * 0.5;
  const centerY = gridRows * 0.49;
  const worldYOffset = 0.21;
  const halfWorldW = (gridCols * 0.54) / ((fov / camDist) * aspectX);
  const halfWorldH = (gridRows * 0.54) / (fov / camDist);
  return { camDist, fov, aspectX, centerX, centerY, worldYOffset, halfWorldW, halfWorldH };
}

function allocateBuffers() {
  const total = gridCols * gridRows;
  zBuf = new Float32Array(total);
  charBuf = new Array(total);
  rBuf = new Uint8Array(total);
  gBuf = new Uint8Array(total);
  bBuf = new Uint8Array(total);
}

function syncHackCanvasSize(w, h) {
  if (!hackCanvas) hackCanvas = document.getElementById("hack-canvas");
  if (!hackCanvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  hackCanvas.width = Math.max(1, Math.round(w * dpr));
  hackCanvas.height = Math.max(1, Math.round(h * dpr));
  hackCtx = hackCanvas.getContext("2d");
  if (hackCtx) {
    hackCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function computeGridDimensions(w, h) {
  const targetCellH = w < 640 ? 10.5 : 13.0;
  cellH = targetCellH;
  cellW = targetCellH * 0.56;
  fontSize = Math.round(targetCellH * 0.96);
  gridCols = Math.max(44, Math.floor(w / cellW));
  gridRows = Math.max(28, Math.floor(h / cellH));
  allocateBuffers();
  syncHackCanvasSize(w, h);
}

function handleViewportResize() {
  const { w, h } = getViewportSize();
  if (w !== width || h !== height) {
    resizeCanvas(w, h);
  }
  computeGridDimensions(w, h);
  if (stage === "hack") {
    initHackColumns();
  }
}

function setup() {
  const root = document.getElementById("canvas-root");
  const { w, h } = getViewportSize();
  const cnv = createCanvas(w, h);
  cnv.parent(root);
  pixelDensity(Math.min(window.devicePixelRatio || 1, 2));
  frameRate(60);

  computeGridDimensions(w, h);

  const rng = mulberry32(20261205);
  staticPoints = buildSingleRoseParts();
  stars = buildStars(rng, 180);
  fallingPetals = buildFallingPetals(rng, 28);

  for (let i = 0; i <= 12; i++) getRoseMesh(i / 12);

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", handleViewportResize);
  }
  window.addEventListener("orientationchange", () => {
    setTimeout(handleViewportResize, 80);
  });

  root.addEventListener("pointerdown", (e) => {
    if (stage !== "rose") return;
    if (activePointerId !== null && activePointerId !== e.pointerId) return;
    activePointerId = e.pointerId;
    isDragging = true;
    downX = e.clientX;
    downY = e.clientY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    root.classList.add("orbiting");
  });

  window.addEventListener("pointermove", (e) => {
    if (!isDragging || stage !== "rose" || e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    targetYaw += dx * 0.0065;
    targetPitch = clamp(targetPitch + dy * 0.005, -0.55, 0.55);
  });

  window.addEventListener("pointerup", (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    root.classList.remove("orbiting");
    if (stage === "rose" && simTime >= ROSE_READY_TIME) {
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (moved < 18) {
        triggerPetalBurst();
      }
    }
  });

  window.addEventListener("pointercancel", (e) => {
    if (e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    root.classList.remove("orbiting");
  });

  initPortfolioUI();

  if (window.location.hash === "#home" || window.location.hash === "#overview" || window.location.hash === "#top") {
    stage = "portfolio";
    showPortfolioLayer(true, false, true);
  }
}

function initPortfolioUI() {
  const replayBtn = document.getElementById("btn-replay-rose");
  const footerReplay = document.getElementById("btn-footer-replay");
  const footerRebuild = document.getElementById("btn-footer-rebuild");
  if (replayBtn) replayBtn.addEventListener("click", resetToRose);
  if (footerReplay) footerReplay.addEventListener("click", resetToRose);
  if (footerRebuild) {
    footerRebuild.addEventListener("click", () => {
      if (stage === "portfolio" && window.CapriBuilder) {
        window.scrollTo(0, 0);
        window.CapriBuilder.play();
      }
    });
  }

  window.addEventListener("hashchange", () => {
    if (window.location.hash === "#home" || window.location.hash === "#overview" || window.location.hash === "#top") {
      clearLoginTimers();
      stopCapriHack();
      hideLoginPortal();
      stage = "portfolio";
      showPortfolioLayer(true, false, true);
    }
  });
}

function clearLoginTimers() {
  for (let i = 0; i < loginTimers.length; i++) {
    clearTimeout(loginTimers[i]);
  }
  loginTimers = [];
}

function hideLoginPortal() {
  const loginEl = document.getElementById("arasaka-login");
  if (!loginEl) return;
  loginEl.classList.remove("active", "granted", "exiting", "hacked");
  loginEl.setAttribute("aria-hidden", "true");
}

function startArasakaLogin() {
  stage = "login";
  clearLoginTimers();

  const loginEl = document.getElementById("arasaka-login");
  const uidValueEl = document.getElementById("arasaka-uid-value");
  const statusEl = document.getElementById("arasaka-login-status");

  if (!loginEl || !uidValueEl || !statusEl) {
    startCapriHackTransition();
    return;
  }

  uidValueEl.textContent = "";
  statusEl.textContent = "AWAITING CREDENTIALS...";
  loginEl.classList.remove("granted", "exiting", "hacked");
  loginEl.classList.add("active");
  loginEl.setAttribute("aria-hidden", "false");

  const targetUid = "************";
  const typeStartMs = 520;
  const charDelayMs = 62;

  for (let i = 1; i <= targetUid.length; i++) {
    loginTimers.push(
      setTimeout(() => {
        if (stage !== "login") return;
        uidValueEl.textContent = targetUid.slice(0, i);
        if (i === 1) {
          statusEl.textContent = "VERIFYING BIOMETRIC HASH...";
        }
      }, typeStartMs + i * charDelayMs)
    );
  }

  const typedDoneMs = typeStartMs + targetUid.length * charDelayMs;

  loginTimers.push(
    setTimeout(() => {
      if (stage !== "login") return;
      statusEl.textContent = "DECRYPTING PERSONALITY CONSTRUCT...";
    }, typedDoneMs + 220)
  );

  loginTimers.push(
    setTimeout(() => {
      if (stage !== "login") return;
      loginEl.classList.add("granted");
      statusEl.textContent = "ACCESS GRANTED // NEURAL LINK ACTIVE";
    }, typedDoneMs + 720)
  );

  loginTimers.push(
    setTimeout(() => {
      if (stage !== "login") return;
      loginEl.classList.add("hacked");
      statusEl.textContent = "ERR // INTRUSION: CAPRI_OVERRIDE";
    }, typedDoneMs + 1260)
  );

  loginTimers.push(
    setTimeout(() => {
      if (stage !== "login") return;
      startCapriHackTransition();
    }, typedDoneMs + 1540)
  );
}

function initHackColumns() {
  const rng = mulberry32(9902077 + gridCols * 17);
  hackColDelays = new Float32Array(gridCols);
  hackColSpeeds = new Float32Array(gridCols);
  hackColSeeds = new Float32Array(gridCols);
  for (let c = 0; c < gridCols; c++) {
    hackColDelays[c] = rng() * 0.24;
    hackColSpeeds[c] = 1.05 + rng() * 0.42;
    hackColSeeds[c] = rng() * 1000;
  }
}

function startCapriHackTransition() {
  stage = "hack";
  hackTime = 0;
  hackSwapped = false;
  initHackColumns();

  const rng = mulberry32(4042077);
  hackCmdDrops = [];
  for (let i = 0; i < 22; i++) {
    const cmd = HACK_COMMANDS[i % HACK_COMMANDS.length];
    const maxCol = Math.max(0, gridCols - cmd.length - 1);
    const col = maxCol > 0 ? Math.floor(rng() * (maxCol + 1)) : 0;
    hackCmdDrops.push({
      text: cmd,
      col,
      startRow: -1 - rng() * 24 - i * 1.4,
      speed: 34 + rng() * 26,
      tint: i % 4,
      glitchFreq: 12 + rng() * 18,
    });
  }

  const { w, h } = getViewportSize();
  syncHackCanvasSize(w, h);
  if (hackCanvas) {
    hackCanvas.classList.add("active");
  }
}

function stopCapriHack() {
  if (hackCtx && hackCanvas) {
    hackCtx.clearRect(0, 0, hackCanvas.width, hackCanvas.height);
  }
  if (hackCanvas) {
    hackCanvas.classList.remove("active");
  }
  hackCmdDrops = [];
}

function drawHackTransition(dt) {
  if (!hackCtx || !hackCanvas) {
    hideLoginPortal();
    stage = "portfolio";
    showPortfolioLayer();
    return;
  }

  hackTime += dt;
  const { w, h } = getViewportSize();
  hackCtx.clearRect(0, 0, w, h);

  const offsetX = (w - gridCols * cellW) * 0.5 + cellW * 0.5;
  const offsetY = (h - gridRows * cellH) * 0.5 + cellH * 0.5;

  const sweepInEnd = 1.12;
  const revealStart = 1.18;
  const hackDone = 2.42;

  if (!hackSwapped && hackTime >= sweepInEnd) {
    hackSwapped = true;
    hideLoginPortal();
    showPortfolioLayer(false, true, true);
  }

  hackCtx.font = `${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
  hackCtx.textAlign = "center";
  hackCtx.textBaseline = "middle";

  // 1. Falling curtain background (wipes Arasaka out top->bottom, then clears top->bottom to reveal Capri)
  for (let col = 0; col < gridCols; col++) {
    const delay = hackColDelays[col] || 0;
    const speed = hackColSpeeds[col] || 1.2;
    const fallFront = clamp((hackTime - delay) * speed * gridRows, -2, gridRows + 3);
    const clearFront = hackTime < revealStart
      ? -1
      : clamp((hackTime - revealStart - delay * 0.75) * speed * 1.15 * gridRows, -2, gridRows + 3);

    const rStart = Math.max(0, Math.floor(clearFront));
    const rEnd = Math.min(gridRows - 1, Math.floor(fallFront));
    if (rEnd < rStart) continue;

    const xLeft = offsetX + col * cellW - cellW * 0.52;
    const yTop = offsetY + rStart * cellH - cellH * 0.52;
    const bandH = (rEnd - rStart + 1) * cellH + 1;
    hackCtx.fillStyle = "rgba(7, 4, 5, 0.94)";
    hackCtx.fillRect(xLeft, yTop, cellW + 0.8, bandH);
  }

  // Horizontal glitch bar flashes
  const frameSeed = Math.floor(hackTime * 28);
  for (let g = 0; g < 4; g++) {
    const hHash = Math.sin(frameSeed * 19.7 + g * 47.3) * 43758.5453;
    const frac = hHash - Math.floor(hHash);
    if (frac > 0.65) {
      const bandRow = Math.floor(((frac - 0.65) / 0.35) * gridRows);
      const maxRowProg = clamp((hackTime / sweepInEnd) * gridRows, 0, gridRows);
      if (bandRow <= maxRowProg) {
        hackCtx.fillStyle = g % 2 === 0 ? "rgba(255, 45, 120, 0.14)" : "rgba(43, 255, 136, 0.12)";
        hackCtx.fillRect(0, offsetY + bandRow * cellH - cellH * 0.5, w, cellH * (1 + (g % 2)));
      }
    }
  }

  // 2. Vertical falling glitchy ASCII columns
  for (let col = 0; col < gridCols; col++) {
    const delay = hackColDelays[col] || 0;
    const speed = hackColSpeeds[col] || 1.2;
    const seed = hackColSeeds[col] || col;
    const fallFront = (hackTime - delay) * speed * gridRows;
    const clearFront = hackTime < revealStart
      ? -1
      : (hackTime - revealStart - delay * 0.75) * speed * 1.15 * gridRows;

    const rMin = Math.max(0, Math.floor(clearFront) - 2);
    const rMax = Math.min(gridRows - 1, Math.floor(fallFront));
    if (rMax < rMin) continue;

    // Sparse dense hacker rain per column
    const streamStep = (col % 3 === 0) ? 1 : 2;
    for (let row = rMin; row <= rMax; row += streamStep) {
      const distFromEdge = fallFront - row;
      const cellHash = Math.sin((col * 31.7 + row * 17.3 + Math.floor(hackTime * 22)) * 1.13) * 43758.5453;
      const f = cellHash - Math.floor(cellHash);

      if (distFromEdge > 2.2 && f < 0.76) continue;

      const chIdx = Math.floor(Math.abs(Math.sin(seed + row * 3.1 + Math.floor(hackTime * 26) * 0.7)) * HACK_CHARS.length) % HACK_CHARS.length;
      const ch = HACK_CHARS[chIdx];
      const jitterX = f > 0.94 ? (f > 0.97 ? cellW : -cellW) : 0;

      if (distFromEdge <= 1.6) {
        hackCtx.fillStyle = f > 0.5 ? "#eaf0ff" : "#2bff88";
      } else if (f > 0.92) {
        hackCtx.fillStyle = "#ff2d78";
      } else if (f > 0.84) {
        hackCtx.fillStyle = "#2bff88";
      } else {
        hackCtx.fillStyle = "rgba(230, 0, 24, 0.78)";
      }
      hackCtx.fillText(ch, offsetX + col * cellW + jitterX, offsetY + row * cellH);
    }
  }

  // 3. Falling glitchy ASCII command lines from the top
  for (let i = 0; i < hackCmdDrops.length; i++) {
    const drop = hackCmdDrops[i];
    const rowFloat = drop.startRow + hackTime * drop.speed;
    const row = Math.round(rowFloat);
    if (row < 0 || row >= gridRows) continue;

    const glitchTick = Math.floor(hackTime * drop.glitchFreq + i);
    const rowShift = ((glitchTick * 7 + i * 3) % 11 === 0) ? ((i % 2 === 0 ? 1 : -1) * 2) : 0;
    const txt = drop.text;
    const py = offsetY + row * cellH;

    for (let k = 0; k < txt.length; k++) {
      const col = drop.col + k + rowShift;
      if (col < 0 || col >= gridCols) continue;

      let ch = txt[k];
      const mutHash = Math.sin((k * 13.7 + glitchTick * 5.9 + i) * 2.1) * 43758.5453;
      const mf = mutHash - Math.floor(mutHash);
      if (mf > 0.89 && ch !== " ") {
        ch = HACK_CHARS[Math.floor(mf * 97) % HACK_CHARS.length];
      }

      if (drop.tint === 0) {
        hackCtx.fillStyle = mf > 0.82 ? "#eaf0ff" : "#2bff88";
      } else if (drop.tint === 1) {
        hackCtx.fillStyle = mf > 0.82 ? "#ff2d78" : "#ff5c70";
      } else if (drop.tint === 2) {
        hackCtx.fillStyle = mf > 0.85 ? "#2bff88" : "#eaf0ff";
      } else {
        hackCtx.fillStyle = mf > 0.8 ? "#ff2d78" : "#ff2a3c";
      }
      hackCtx.fillText(ch, offsetX + col * cellW, py);
    }
  }

  if (hackTime >= hackDone) {
    stopCapriHack();
    stage = "portfolio";
  }
}

function showPortfolioLayer(skipHistory, fromBreach, runBuilder) {
  document.documentElement.classList.add("portfolio-active");
  document.body.classList.add("portfolio-active");
  const port = document.getElementById("portfolio");
  if (port) {
    port.setAttribute("aria-hidden", "false");
    if (fromBreach) {
      port.classList.add("breach-reveal");
      setTimeout(() => port.classList.remove("breach-reveal"), 900);
    }
  }
  if (runBuilder && window.CapriBuilder) {
    window.CapriBuilder.play();
  }
  if (!skipHistory && window.location.hash !== "#home") {
    history.replaceState(null, "", "#home");
  }
}

function resetToRose() {
  if (window.CapriBuilder) {
    window.CapriBuilder.stop();
  }
  clearLoginTimers();
  stopCapriHack();
  hideLoginPortal();
  stage = "rose";
  simTime = 0;
  burstTime = 0;
  burstParticles = [];
  loginTriggeredFromBurst = false;
  isPaused = false;
  userYaw = 0;
  userPitch = 0;
  targetYaw = 0;
  targetPitch = 0;
  isDragging = false;
  activePointerId = null;
  document.documentElement.classList.remove("portfolio-active");
  document.body.classList.remove("portfolio-active");
  const port = document.getElementById("portfolio");
  if (port) {
    port.classList.remove("breach-reveal");
    port.setAttribute("aria-hidden", "true");
  }
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  window.scrollTo(0, 0);
}

function windowResized() {
  handleViewportResize();
}

function keyPressed() {
  if (keyIsDown(CONTROL) || keyIsDown(ALT)) return;
  if (key === "r" || key === "R") {
    resetToRose();
  } else if ((key === "b" || key === "B") && stage === "portfolio" && window.CapriBuilder) {
    window.scrollTo(0, 0);
    window.CapriBuilder.play();
  } else if (key === " " && stage === "rose") {
    isPaused = !isPaused;
    return false;
  }
}

function triggerPetalBurst() {
  stage = "burst";
  burstTime = 0;
  burstParticles = [];
  loginTriggeredFromBurst = false;

  const t = simTime;
  const rng = mulberry32(Math.floor(t * 1000) + 421);
  const { worldYOffset, halfWorldW, halfWorldH } = getSceneMetrics();
  const turnAmp = smoothstep(1.5, 4.5, t);
  const totalYaw = Math.sin(t * 0.25) * 0.34 * turnAmp + userYaw;
  const totalPitch = 0.05 + Math.sin(t * 0.18) * 0.05 * turnAmp + userPitch;
  const cy = Math.cos(totalYaw);
  const sy = Math.sin(totalYaw);
  const cp = Math.cos(totalPitch);
  const sp = Math.sin(totalPitch);

  function spawnParticle(wx, wy, wz, palKey, boost) {
    const x1 = wx * cy + wz * sy;
    const z1 = -wx * sy + wz * cy;
    const y2 = wy * cp - z1 * sp + worldYOffset;
    const z2 = wy * sp + z1 * cp;

    const dx = x1 - HERO_ROSE.cx;
    const dy = y2 - (HERO_ROSE.cy + worldYOffset);
    const dz = z2 - HERO_ROSE.cz;
    const len = Math.hypot(dx, dy, dz) || 0.15;
    const speed = (0.75 + rng() * 1.35) * boost;
    const jit = (rng() - 0.5) * 1.2;
    const ca = Math.cos(jit);
    const sa = Math.sin(jit);
    const vx = ((dx / len) * ca - (dy / len) * sa) * speed * 0.65 + (rng() - 0.5) * 0.45;
    const vy = ((dx / len) * sa + (dy / len) * ca) * speed * 0.35 - 0.18 - rng() * 0.35;

    burstParticles.push({
      x: x1,
      y: y2,
      z: z2,
      vx,
      vy,
      vz: (dz / len) * speed * 0.45 + (rng() - 0.5) * 0.5,
      spin: rng() * TAU,
      spinVel: (rng() - 0.5) * 6.8,
      swirlPhase: rng() * TAU,
      palKey,
      size: rng() < 0.45 ? 2 : 1,
      isCascade: false,
    });
  }

  const bloom = smoothstep(TIMELINE.openStart, TIMELINE.openStart + TIMELINE.openDur, Math.max(t, 2.8));
  const mesh = getRoseMesh(bloom);
  const rVec = HERO_ROSE.basis.r;
  const uVec = HERO_ROSE.basis.u;
  const fVec = HERO_ROSE.basis.f;
  const sc = HERO_ROSE.scale;

  for (let vi = 0; vi < mesh.total; vi += 6) {
    const lx = mesh.px[vi];
    const ly = mesh.py[vi];
    const lz = mesh.pz[vi];
    const wx = HERO_ROSE.cx + (rVec[0] * lx + uVec[0] * ly + fVec[0] * lz) * sc;
    const wy = HERO_ROSE.cy + (rVec[1] * lx + uVec[1] * ly + fVec[1] * lz) * sc;
    const wz = HERO_ROSE.cz + (rVec[2] * lx + uVec[2] * ly + fVec[2] * lz) * sc;
    spawnParticle(wx, wy, wz, "crimson", 1.0);
  }

  for (let i = 0; i < staticPoints.length; i += 4) {
    const pt = staticPoints[i];
    spawnParticle(pt.x, pt.y, pt.z, pt.kind, 0.8);
  }

  // Full-screen curtain of rose petals falling from the very top edge
  const cascadeCount = 200;
  for (let i = 0; i < cascadeCount; i++) {
    const startY = halfWorldH * 1.02 + rng() * (halfWorldH * 2.1 + 0.8);
    burstParticles.push({
      x: (rng() * 2 - 1) * halfWorldW * 1.12,
      y: startY,
      z: (rng() - 0.5) * 0.8 + 0.15,
      vx: (rng() - 0.5) * 0.35,
      vy: -(1.25 + rng() * 1.35),
      vz: (rng() - 0.5) * 0.25,
      spin: rng() * TAU,
      spinVel: (rng() - 0.5) * 5.8,
      swirlPhase: rng() * TAU,
      palKey: "crimson",
      size: rng() < 0.58 ? 2 : 1,
      isCascade: true,
    });
  }
}

function plotCell(col, row, z, ch, r, g, b) {
  if (col < 0 || col >= gridCols || row < 0 || row >= gridRows) return;
  const idx = row * gridCols + col;
  if (z > zBuf[idx]) {
    zBuf[idx] = z;
    charBuf[idx] = ch;
    rBuf[idx] = r;
    gBuf[idx] = g;
    bBuf[idx] = b;
  }
}

function shadeColor(pal, lum, flashAmt, rimBoost) {
  let rCol, gCol, bCol;
  if (rimBoost > 0.5 && lum > 0.55) {
    const k = (lum - 0.55) / 0.45;
    rCol = pal.high[0] + (pal.rim[0] - pal.high[0]) * k;
    gCol = pal.high[1] + (pal.rim[1] - pal.high[1]) * k;
    bCol = pal.high[2] + (pal.rim[2] - pal.high[2]) * k;
  } else if (lum < 0.48) {
    const k = lum / 0.48;
    rCol = pal.shadow[0] + (pal.mid[0] - pal.shadow[0]) * k;
    gCol = pal.shadow[1] + (pal.mid[1] - pal.shadow[1]) * k;
    bCol = pal.shadow[2] + (pal.mid[2] - pal.shadow[2]) * k;
  } else {
    const k = (lum - 0.48) / 0.52;
    rCol = pal.mid[0] + (pal.high[0] - pal.mid[0]) * k;
    gCol = pal.mid[1] + (pal.high[1] - pal.mid[1]) * k;
    bCol = pal.mid[2] + (pal.high[2] - pal.mid[2]) * k;
  }
  if (flashAmt > 0) {
    rCol += (255 - rCol) * flashAmt;
    gCol += (250 - gCol) * flashAmt;
    bCol += (246 - bCol) * flashAmt;
  }
  return [rCol, gCol, bCol];
}

function drawStarsLayer(t, camDist, fov, aspectX, centerX, centerY, halfWorldW, halfWorldH, arasakaMode = false) {
  const spanW = halfWorldW * 1.45;
  const spanH = halfWorldH * 1.45;

  for (let i = 0; i < stars.length; i++) {
    const st = stars[i];
    const sx = (st.g0 * 2 - 1) * spanW + 0.04 * Math.sin(t * 0.5 + st.g5 * TAU);
    const syPos = (((st.g1 + t * 0.006 * (0.5 + st.g3)) % 1.0) * 2 - 1) * spanH;
    const sz = -1.3 + 2.2 * st.g2;
    const beat = 2.5 + 4.5 * st.g3;
    const frac = (t / beat + st.g4) % 1.0;
    const peak = clamp(1 - (Math.abs(frac - 0.5) * beat) / 0.24, 0, 1);
    const glow = clamp(0.30 + 0.35 * st.g5 + Math.pow(peak, 1.5), 0, 1.35);

    const mod = st.g2 % 0.25;
    let colArr = arasakaMode ? PALETTE.arasakaAsh : PALETTE.starGlint;
    let isGlint = true;
    if (mod < 0.045) {
      colArr = arasakaMode ? PALETTE.arasakaRed : PALETTE.starPink;
      isGlint = false;
    } else if (mod < 0.08) {
      colArr = arasakaMode ? PALETTE.arasakaCrimson : PALETTE.starBlue;
      isGlint = false;
    } else if (mod < 0.125) {
      colArr = arasakaMode ? PALETTE.arasakaEmber : PALETTE.starGold;
      isGlint = false;
    }

    const depth = camDist - sz;
    if (depth <= 0.4) continue;
    const sc = fov / depth;
    const col = Math.round(centerX + sx * sc * aspectX);
    const row = Math.round(centerY - syPos * sc);

    const bright = clamp(glow * 0.78, 0.16, 1.0);
    const sr = Math.round(colArr[0] * bright);
    const sg = Math.round(colArr[1] * bright);
    const sb = Math.round(colArr[2] * bright);

    const centerCh = peak > 0.65 ? "*" : isGlint ? "+" : glow > 0.55 ? "*" : ".";
    plotCell(col, row, sz, centerCh, sr, sg, sb);

    if (isGlint && peak > 0.32) {
      const arm = peak > 0.74 ? 2 : 1;
      for (let d = 1; d <= arm; d++) {
        const fade = d === 1 ? 0.6 : 0.3;
        const rr = Math.round(sr * fade);
        const gg = Math.round(sg * fade);
        const bb = Math.round(sb * fade);
        plotCell(col - d, row, sz, "-", rr, gg, bb);
        plotCell(col + d, row, sz, "-", rr, gg, bb);
        plotCell(col, row - d, sz, "|", rr, gg, bb);
        plotCell(col, row + d, sz, "|", rr, gg, bb);
        if (d === 1 && peak > 0.6) {
          plotCell(col - 1, row - 1, sz, "\\", rr, gg, bb);
          plotCell(col + 1, row + 1, sz, "\\", rr, gg, bb);
          plotCell(col + 1, row - 1, sz, "/", rr, gg, bb);
          plotCell(col - 1, row + 1, sz, "/", rr, gg, bb);
        }
      }
    }
  }
}

function drawTapRoseAsciiPrompt(t, fadeOut) {
  if (t < TAP_HINT_TIME || fadeOut <= 0.01) return;
  const appear = smoothstep(TAP_HINT_TIME, TAP_HINT_TIME + 0.7, t);
  const pulse = 0.74 + 0.26 * Math.sin((t - TAP_HINT_TIME) * 2.8);
  const intensity = appear * pulse * fadeOut;

  const text = "tap the rose";
  const startCol = Math.floor((gridCols - text.length) * 0.5);
  const safeBottomRows = Math.ceil(16 / cellH);
  const row = clamp(gridRows - 2 - safeBottomRows, 1, gridRows - 2);

  const r = Math.round(252 * intensity);
  const g = Math.round((156 + 44 * pulse) * intensity);
  const b = Math.round((176 + 38 * pulse) * intensity);

  for (let i = -1; i <= text.length; i++) {
    const ch = i >= 0 && i < text.length ? text[i] : " ";
    plotCell(startCol + i, row, 12, ch, r, g, b);
  }
}

function drawSingleRoseScene(t, fadeOut) {
  const allowHover = isFinePointer() && (mouseX > 0 || mouseY > 0);
  const mx = allowHover ? (mouseX / Math.max(1, width) - 0.5) * 0.16 : 0;
  const my = allowHover ? (mouseY / Math.max(1, height) - 0.5) * 0.09 : 0;

  userYaw += (targetYaw - userYaw) * 0.12;
  userPitch += (targetPitch - userPitch) * 0.12;

  const turnAmp = smoothstep(1.5, 4.5, t);
  const totalYaw = Math.sin(t * 0.25) * 0.34 * turnAmp + userYaw + mx;
  const totalPitch = 0.05 + Math.sin(t * 0.18) * 0.05 * turnAmp + userPitch + my;

  const cy = Math.cos(totalYaw);
  const sy = Math.sin(totalYaw);
  const cp = Math.cos(totalPitch);
  const sp = Math.sin(totalPitch);

  const keyL = normalize3(-0.55, 0.75, 0.6);
  const sheenL = normalize3(0.9 * Math.sin(t * 0.5), 0.35, 0.6);

  const { camDist, fov, aspectX, centerX, centerY, worldYOffset, halfWorldW, halfWorldH } = getSceneMetrics();

  drawStarsLayer(t, camDist, fov, aspectX, centerX, centerY, halfWorldW, halfWorldH);
  if (fadeOut <= 0.01) return;

  function shadeAndPlot(wx, wy, wz, nx, ny, nz, pal, ao, fixedCh, rotateWithRose, flashAmt, rimBoost) {
    let rx = wx, ry = wy, rz = wz;
    let rnx = nx, rny = ny, rnz = nz;

    if (rotateWithRose) {
      const x1 = wx * cy + wz * sy;
      const z1 = -wx * sy + wz * cy;
      const y2 = wy * cp - z1 * sp;
      const z2 = wy * sp + z1 * cp;
      rx = x1; ry = y2 + worldYOffset; rz = z2;

      const nx1 = nx * cy + nz * sy;
      const nz1 = -nx * sy + nz * cy;
      const ny2 = ny * cp - nz1 * sp;
      const nz2 = ny * sp + nz1 * cp;
      rnx = nx1; rny = ny2; rnz = nz2;
    }

    const depth = camDist - rz;
    if (depth <= 0.35) return;
    const sc = fov / depth;
    const col = Math.round(centerX + rx * sc * aspectX);
    const row = Math.round(centerY - ry * sc);
    if (col < 0 || col >= gridCols || row < 0 || row >= gridRows) return;

    const idx = row * gridCols + col;
    if (rz <= zBuf[idx]) return;

    const diff = Math.max(0, rnx * keyL[0] + rny * keyL[1] + rnz * keyL[2]);
    const sheenDot = Math.max(0, rnx * sheenL[0] + rny * sheenL[1] + rnz * sheenL[2]);
    const sheen = sheenDot * sheenDot * sheenDot * 0.44;
    const rimEdge = 1 - Math.abs(rnz);
    const rimLight = rimEdge * rimEdge * 0.14;
    const lum = clamp((0.12 + diff * 0.76 + sheen + rimLight) * ao + rimBoost * 0.16, 0, 1);

    const rgb = shadeColor(pal, lum, flashAmt, rimBoost);
    const outCh = fixedCh || RAMP_DENSE[Math.min(RAMP_DENSE.length - 1, Math.floor(clamp(lum + flashAmt * 0.4, 0, 1) * (RAMP_DENSE.length - 1)))];

    zBuf[idx] = rz;
    charBuf[idx] = outCh;
    rBuf[idx] = rgb[0] * fadeOut;
    gBuf[idx] = rgb[1] * fadeOut;
    bBuf[idx] = rgb[2] * fadeOut;
  }

  // 1. Hero single rose + 5 sepals cupping its base
  if (t >= TIMELINE.budPop) {
    const popProgress = smoothstep(TIMELINE.budPop, TIMELINE.budPop + 0.45, t);
    const bloom = smoothstep(TIMELINE.openStart, TIMELINE.openStart + TIMELINE.openDur, t);
    const easedBloom = bloom * (1.28 - 0.28 * bloom);
    const flash = Math.max(
      Math.max(0, 1 - (t - TIMELINE.budPop) / 0.45) * 0.7,
      t >= TIMELINE.openStart ? Math.max(0, 1 - (t - TIMELINE.openStart) / 0.5) * 0.35 : 0
    );

    const mesh = getRoseMesh(easedBloom);
    const sc = HERO_ROSE.scale * (0.32 + 0.68 * popProgress);
    const rVec = HERO_ROSE.basis.r;
    const uVec = HERO_ROSE.basis.u;
    const fVec = HERO_ROSE.basis.f;
    const r0 = rVec[0] * sc, r1 = rVec[1] * sc, r2 = rVec[2] * sc;
    const u0 = uVec[0] * sc, u1 = uVec[1] * sc, u2 = uVec[2] * sc;
    const f0 = fVec[0] * sc, f1 = fVec[1] * sc, f2 = fVec[2] * sc;

    for (let vi = 0; vi < mesh.total; vi++) {
      const lx = mesh.px[vi];
      const ly = mesh.py[vi];
      const lz = mesh.pz[vi];
      const wx = HERO_ROSE.cx + r0 * lx + u0 * ly + f0 * lz;
      const wy = HERO_ROSE.cy + r1 * lx + u1 * ly + f1 * lz;
      const wz = HERO_ROSE.cz + r2 * lx + u2 * ly + f2 * lz;

      const lnx = mesh.nx[vi];
      const lny = mesh.ny[vi];
      const lnz = mesh.nz[vi];
      const wnx = rVec[0] * lnx + uVec[0] * lny + fVec[0] * lnz;
      const wny = rVec[1] * lnx + uVec[1] * lny + fVec[1] * lnz;
      const wnz = rVec[2] * lnx + uVec[2] * lny + fVec[2] * lnz;

      let dewFlash = 0;
      let fixedCh = null;
      if (bloom > 0.7 && mesh.isDew[vi]) {
        const tw = Math.sin(t * 2.8 + vi * 0.37);
        if (tw > 0.93) {
          dewFlash = (tw - 0.93) / 0.07;
          fixedCh = "*";
        }
      }

      shadeAndPlot(wx, wy, wz, wnx, wny, wnz, PALETTE.crimson, mesh.ao[vi], fixedCh, true, Math.max(flash, dewFlash * 0.9), mesh.isRim[vi]);
    }

    // Five green sepals cupping the underside of the hero rose
    const reach = 0.24 + 0.08 * easedBloom;
    const droop = 0.08 + 0.14 * easedBloom;
    for (let si = 0; si < 5; si++) {
      const a = (TAU * si) / 5 + 0.45;
      const outX = Math.sin(a);
      const outZ = Math.cos(a);
      const sideX = Math.cos(a);
      const sideZ = -Math.sin(a);

      for (let li = 0; li <= 9; li++) {
        const u = li / 9;
        const iu = 1 - u;
        const b0x = outX * 0.03, b0y = 0.02, b0z = outZ * 0.03;
        const b1x = outX * 0.17, b1y = 0.09 - 0.09 * easedBloom, b1z = outZ * 0.17;
        const b2x = outX * reach, b2y = -droop, b2z = outZ * reach;

        const mx = iu * iu * b0x + 2 * iu * u * b1x + u * u * b2x;
        const my = iu * iu * b0y + 2 * iu * u * b1y + u * u * b2y;
        const mz = iu * iu * b0z + 2 * iu * u * b1z + u * u * b2z;
        const half = 0.055 * Math.sin((Math.PI * Math.min(u * 1.5, 1)) / 2) * Math.pow(1 - u, 0.7);

        for (let wi = -2; wi <= 2; wi++) {
          const w = (wi / 2) * half;
          const lx = (mx + sideX * w) * HERO_ROSE.scale;
          const ly = my * HERO_ROSE.scale;
          const lz = (mz + sideZ * w) * HERO_ROSE.scale;
          const wx = HERO_ROSE.cx + rVec[0] * lx + uVec[0] * ly + fVec[0] * lz;
          const wy = HERO_ROSE.cy + rVec[1] * lx + uVec[1] * ly + fVec[1] * lz;
          const wz = HERO_ROSE.cz + rVec[2] * lx + uVec[2] * ly + fVec[2] * lz;
          shadeAndPlot(wx, wy, wz, uVec[0], uVec[1], uVec[2], PALETTE.leaf, 0.78, null, true, flash * 0.6, 0);
        }
      }
    }
  }

  // 2. Curved stem, thorns, and sculpted leaves
  for (let i = 0; i < staticPoints.length; i++) {
    const pt = staticPoints[i];
    if (t < pt.appear) continue;
    const age = t - pt.appear;
    const flash = age < 0.42 ? (1 - age / 0.42) * 0.6 : 0;
    shadeAndPlot(pt.x, pt.y, pt.z, pt.nx, pt.ny, pt.nz, PALETTE[pt.kind], pt.ao, pt.ch, true, flash, 0);
  }

  // 3. Full-screen detached crimson petals drifting down from the top
  if (t >= TIMELINE.fallStart) {
    const fallElapsed = t - TIMELINE.fallStart;
    const fallTop = halfWorldH * 1.15;
    const fallSpan = halfWorldH * 2.35;
    for (let i = 0; i < fallingPetals.length; i++) {
      const fp = fallingPetals[i];
      const progress = (fp.yOffset + fallElapsed * fp.speed) % 1.0;
      const py = fallTop - progress * fallSpan;
      const px = fp.xNorm * halfWorldW * 0.96 + Math.sin(t * fp.swayFreq + fp.phase) * fp.swayAmp;
      const pz = fp.z0 + Math.cos(t * fp.swayFreq * 0.8 + fp.phase) * 0.08;

      const spin = t * fp.spinSpeed + fp.phase;
      const cs = Math.cos(spin);
      const sn = Math.sin(spin);
      const nLen = Math.hypot(sn, 0.35, cs) || 1;
      const pnx = sn / nLen, pny = 0.35 / nLen, pnz = cs / nLen;

      for (let vi = -2; vi <= 2; vi++) {
        for (let ui = -2; ui <= 2; ui++) {
          if (Math.abs(ui) + Math.abs(vi) > 3) continue;
          const lu = ui * 0.018;
          const lv = vi * 0.018;
          const wx = px + lu * cs - lv * sn * 0.45;
          const wy = py + lv * 0.85;
          const wz = pz + lu * sn + lv * cs * 0.38;
          shadeAndPlot(wx, wy, wz, pnx, pny, pnz, PALETTE.crimson, 0.94, null, false, 0, 1);
        }
      }
    }
  }

  drawTapRoseAsciiPrompt(t, fadeOut);
}

function drawBurstParticles(dt, bt) {
  const { camDist, fov, aspectX, centerX, centerY } = getSceneMetrics();

  const keyL = normalize3(-0.55, 0.75, 0.6);
  const fade = 1 - smoothstep(2.6, 4.1, bt);

  for (let i = 0; i < burstParticles.length; i++) {
    const p = burstParticles[i];
    if (p.isCascade) {
      p.x += (p.vx + Math.sin(bt * 2.4 + p.swirlPhase) * 0.38) * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 0.45 * dt;
    } else {
      p.x += (p.vx + Math.sin(bt * 2.8 + p.swirlPhase) * 0.32) * dt;
      p.y += (p.vy + Math.cos(bt * 2.2 + p.swirlPhase) * 0.12) * dt;
      p.z += p.vz * dt;
      p.vx *= Math.pow(0.55, dt);
      p.vy = p.vy * Math.pow(0.75, dt) - 1.45 * dt;
      p.vz *= Math.pow(0.55, dt);
    }
    p.spin += p.spinVel * dt;

    const depth = camDist - p.z;
    if (depth <= 0.35) continue;
    const sc = fov / depth;
    const col0 = Math.round(centerX + p.x * sc * aspectX);
    const row0 = Math.round(centerY - p.y * sc);

    const cs = Math.cos(p.spin);
    const sn = Math.sin(p.spin);
    const nLen = Math.hypot(sn, 0.35, cs) || 1;
    const diff = Math.max(0, (sn / nLen) * keyL[0] + (0.35 / nLen) * keyL[1] + (cs / nLen) * keyL[2]);
    const lum = clamp(0.28 + diff * 0.72, 0, 1);
    const pal = PALETTE[p.palKey] || PALETTE.crimson;
    const rgb = shadeColor(pal, lum, bt < 0.25 ? (1 - bt / 0.25) * 0.65 : 0, 1);

    const ch = RAMP_DENSE[Math.min(RAMP_DENSE.length - 1, Math.floor(lum * (RAMP_DENSE.length - 1)))];
    const span = p.size === 2 ? 1 : 0;
    for (let dy = -span; dy <= span; dy++) {
      for (let dx = -span; dx <= span; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 1) continue;
        plotCell(col0 + dx, row0 + dy, p.z + 1.5, ch, rgb[0] * fade, rgb[1] * fade, rgb[2] * fade);
      }
    }
  }
}

function draw() {
  const dt = isPaused ? 0 : Math.min(deltaTime, 60) / 1000;
  const root = document.getElementById("canvas-root");

  zBuf.fill(-9999);
  charBuf.fill(" ");

  let bgColor = "#050508";

  if (stage === "rose") {
    simTime += dt;
    if (root) root.classList.toggle("ready", simTime >= ROSE_READY_TIME);
    drawSingleRoseScene(simTime, 1.0);
  } else if (stage === "burst") {
    if (root) root.classList.remove("ready");
    simTime += dt;
    burstTime += dt;
    const roseFade = 1 - smoothstep(0.0, 0.28, burstTime);
    drawSingleRoseScene(simTime, roseFade);
    drawBurstParticles(dt, burstTime);
    if (!loginTriggeredFromBurst && burstTime >= 0.42) {
      loginTriggeredFromBurst = true;
      startArasakaLogin();
    }
  } else if (stage === "login" || stage === "hack" || stage === "portfolio") {
    if (root) root.classList.remove("ready");
    simTime += dt;
    bgColor = "#070405";
    const { camDist, fov, aspectX, centerX, centerY, halfWorldW, halfWorldH } = getSceneMetrics();
    const allowHover = isFinePointer() && mouseX > 0;
    const mx = allowHover ? (mouseX / Math.max(1, width) - 0.5) * 3.5 : 0;
    const my = allowHover && mouseY > 0 ? (mouseY / Math.max(1, height) - 0.5) * 2.0 : 0;
    drawStarsLayer(simTime * 0.85, camDist, fov, aspectX, centerX - mx, centerY - my, halfWorldW, halfWorldH, true);
    if (stage === "login" && burstParticles.length > 0) {
      burstTime += dt;
      if (burstTime < 4.15) {
        drawBurstParticles(dt, burstTime);
      } else {
        burstParticles = [];
      }
    }
    if (stage === "hack") {
      drawHackTransition(dt);
    }
  }

  const ctx = drawingContext;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  ctx.font = `${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const offsetX = (width - gridCols * cellW) * 0.5 + cellW * 0.5;
  const offsetY = (height - gridRows * cellH) * 0.5 + cellH * 0.5;
  let lastColor = "";

  for (let row = 0; row < gridRows; row++) {
    const py = offsetY + row * cellH;
    const rowBase = row * gridCols;
    for (let col = 0; col < gridCols; col++) {
      const idx = rowBase + col;
      const ch = charBuf[idx];
      if (ch === " ") continue;

      const rr = rBuf[idx] & 0xfc;
      const gg = gBuf[idx] & 0xfc;
      const bb = bBuf[idx] & 0xfc;
      const colorStr = `rgb(${rr},${gg},${bb})`;
      if (colorStr !== lastColor) {
        ctx.fillStyle = colorStr;
        lastColor = colorStr;
      }
      ctx.fillText(ch, offsetX + col * cellW, py);
    }
  }
}
