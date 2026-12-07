"use strict";

// Moderator Bot Capri:
// 1. Blocks hate crimes / hate speech, cyberbullying, public shaming, and bad speech
// 2. Strictly blocks ANY sharing of personal information (emails, phones, SSNs, addresses, cards)
// 3. Checks whether a forum thread is placed in the right category/section
// 4. Verifies HTTPS websites & blocks unsafe/phishing/shortener/non-HTTPS links
// 5. Blocks illegal, abusive, NSFW, or staff-impersonating usernames & display names
// 6. Optional LLM second-pass via env vars (zero hardcoded keys)

const { extractUrlsFromText, verifyHttpsWebsiteSafe } = require("../security/urlSafety");

const LEET_MAP = {
  "0": "o",
  "1": "i",
  "!": "i",
  "|": "i",
  "3": "e",
  "4": "a",
  "@": "a",
  "5": "s",
  "$": "s",
  "7": "t",
  "+": "t",
  "8": "b",
  "9": "g",
  // Common Cyrillic / Greek homoglyphs used for name-filter bypasses
  "\u0430": "a",
  "\u0435": "e",
  "\u043e": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0445": "x",
  "\u0456": "i",
  "\u0443": "y",
  "\u043a": "k",
  "\u0442": "t",
  "\u043d": "h",
  "\u0432": "b",
  "\u043c": "m",
  "\u03b1": "a",
  "\u03bf": "o",
  "\u03b5": "e",
};

const BIDI_OR_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;

const HATE_TERMS = [
  "bmlnZ2Vy",
  "bmlnZ2E=",
  "ZmFnZ290",
  "a2lrZQ==",
  "Y2hpbms=",
  "c3BpYw==",
  "dHJhbm55",
  "cmV0YXJk",
].map((b) => Buffer.from(b, "base64").toString("utf8"));

const HATE_PHRASES = [
  "gas the",
  "lynch the",
  "exterminate",
  "subhuman",
  "white power",
  "heil hitler",
  "death to all",
  "hate crime",
  "deserve to die because",
];

const BULLYING_PHRASES = [
  "kill yourself",
  "go kill yourself",
  "off yourself",
  "neck yourself",
  "end your life",
  "kys",
  "go die",
  "hope you die",
  "you are worthless",
  "nobody likes you",
  "nobody wants you",
  "ugly freak",
  "pathetic loser",
];

const SHAMING_PHRASES = [
  "doxx",
  "dox ",
  "leak their address",
  "here is their address",
  "here is their phone",
  "everyone harass",
  "everyone spam",
  "witch hunt",
  "publicly shame",
  "expose this person",
  "ruin their life",
  "get them fired",
];

const BAD_SPEECH_TERMS = [
  "fuck you",
  "fuck off",
  "motherfucker",
  "bitch",
  "asshole",
  "cunt",
  "whore",
  "slut",
  "bastard",
  "piece of shit",
  "dumbass",
];

// Reserved impersonation names blocked in usernames & display names (tokens or compact forms)
const RESERVED_IDENTITY_TOKENS = new Set([
  "admin",
  "administrator",
  "sysadmin",
  "moderator",
  "mod",
  "staff",
  "official",
  "support",
  "system",
  "root",
  "superuser",
  "owner",
  "founder",
  "caprimod",
  "capribot",
  "capriadmin",
  "arasakaadmin",
  "arasakamod",
  "arasakastaff",
  "null",
  "undefined",
  "anonymous",
  "deleted",
]);

const RESERVED_IDENTITY_SUBSTRINGS = [
  "caprimod",
  "capribot",
  "capriadmin",
  "arasakaadmin",
  "arasakamod",
  "arasakastaff",
  "moderator",
  "administrator",
  "sysadmin",
];

// Illegal, extremist, CSAM, drug, cybercrime, or explicit profanity terms forbidden in names
const ILLEGAL_OR_BAD_NAME_SUBSTRINGS = [
  "pedophile",
  "paedophile",
  "lolicon",
  "shotacon",
  "rapist",
  "necrophile",
  "zoophile",
  "bestiality",
  "alqaeda",
  "taliban",
  "hitler",
  "whitepower",
  "neonazi",
  "terrorist",
  "schoolshooter",
  "massshooter",
  "bombmaker",
  "fentanyl",
  "methamphetamine",
  "cocaine",
  "heroin",
  "darknetmarket",
  "carding",
  "cvvshop",
  "doxbin",
  "doxxer",
  "swatter",
  "ransomware",
  "keylogger",
  "infostealer",
  "serialkiller",
  "kill_yourself",
  "killyourself",
  "motherfucker",
  "bullshit",
  "fuck",
  "bitch",
  "cunt",
  "whore",
  "slut",
  "asshole",
  "bastard",
  "dickhead",
  "cocksucker",
  "pussy",
  "porn",
  "hentai",
  "onlyfans",
  "dildo",
  "blowjob",
  "handjob",
];

// Ambiguous short tokens matched strictly on delimited tokens (never inside unrelated words)
const ILLEGAL_OR_BAD_NAME_TOKENS = new Set([
  "pedo",
  "csam",
  "cp",
  "rape",
  "isis",
  "nazi",
  "kkk",
  "meth",
  "shit",
  "fuk",
  "fuck",
  "cock",
  "dick",
  "ass",
  "nsfw",
  "kys",
  "doxx",
]);

const SECTION_KEYWORDS = {
  TECH: [
    "sql", "docker", "nginx", "postgres", "redis", "jwt", "auth", "2fa", "totp",
    "csrf", "xss", "xxe", "security", "vulnerability", "exploit", "server", "api",
    "linux", "javascript", "node", "python", "database", "cache", "proxy", "http",
    "websocket", "encryption", "algorithm", "code", "architecture", "rls", "firewall",
  ],
  SHOWCASE: [
    "built", "created", "made", "launched", "released", "showcase", "demo",
    "portfolio", "my project", "check out my", "built this", "v1.0", "artwork",
    "design preview", "feedback on my", "open source release",
  ],
  SUPPORT: [
    "help", "how do i", "not working", "broken", "error", "issue", "crash",
    "stuck", "cannot login", "cant login", "troubleshoot", "fix my", "why does",
    "bug report", "need assistance", "failed to", "won't load",
  ],
  GENERAL: [
    "welcome", "introduce", "discussion", "thoughts", "opinion", "community",
    "hello", "chat", "news", "announcement", "off-topic", "idea",
  ],
};

function normalizeForScan(input) {
  const s = String(input || "").slice(0, 8000).toLowerCase();
  let mapped = "";
  let collapsed = "";
  let prev = "";
  for (let i = 0; i < s.length; i++) {
    const ch = LEET_MAP[s[i]] || s[i];
    const clean = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch === " " ? ch : " ";
    mapped += clean;
    if (clean !== prev || clean === " ") {
      collapsed += clean;
      prev = clean;
    }
  }
  return { rawLower: s, mapped, collapsed };
}

function tokenizeWords(str) {
  return str.split(" ").filter(Boolean);
}

// Strict linear PII / personal-info detector (blocks ANY sharing of personal info)
function detectPersonalInfo(rawText) {
  const s = String(rawText || "").slice(0, 8000);
  const findings = [];

  // Phone-like sequence: 10-15 digits
  let digitRun = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c >= "0" && c <= "9") {
      digitRun++;
    } else if (c !== "-" && c !== " " && c !== "(" && c !== ")" && c !== "+") {
      if (digitRun >= 10 && digitRun <= 19) {
        findings.push(digitRun >= 13 ? "card_or_phone_number" : "phone_number");
        break;
      }
      digitRun = 0;
    }
  }
  if (digitRun >= 10 && digitRun <= 19 && findings.length === 0) {
    findings.push(digitRun >= 13 ? "card_or_phone_number" : "phone_number");
  }

  // SSN pattern ###-##-####
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(s)) {
    findings.push("ssn");
  }

  // Email address
  if (/[a-zA-Z0-9._+-]{1,40}@[a-zA-Z0-9.-]{2,40}\.[a-zA-Z]{2,12}/.test(s)) {
    findings.push("email_address");
  }

  // Street address heuristic (e.g. "1234 Elm Street" / "my address is")
  if (/\b\d{2,5}\s+[a-z]{2,20}\s+(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr)\b/i.test(s)) {
    findings.push("street_address");
  }

  // Explicit personal info self-share phrases
  const low = s.toLowerCase();
  if (
    low.includes("my phone number") ||
    low.includes("my address is") ||
    low.includes("call me at") ||
    low.includes("my real name is") ||
    low.includes("my ip is")
  ) {
    findings.push("personal_details");
  }

  return findings;
}

// Checks whether thread title/body fits the selected forum section
function checkTopicSection(selectedCategory, title, body) {
  const cat = String(selectedCategory || "GENERAL").toUpperCase();
  const text = (String(title || "") + " " + String(body || "")).toLowerCase().slice(0, 4000);

  const scores = { TECH: 0, SHOWCASE: 0, SUPPORT: 0, GENERAL: 0 };
  for (const [sec, terms] of Object.entries(SECTION_KEYWORDS)) {
    for (let i = 0; i < terms.length; i++) {
      if (text.includes(terms[i])) {
        scores[sec] += 1;
      }
    }
  }

  // Determine strongest specific section (TECH / SHOWCASE / SUPPORT)
  let bestSec = cat;
  let bestScore = scores[cat] || 0;
  for (const candidate of ["SUPPORT", "SHOWCASE", "TECH"]) {
    if (scores[candidate] > bestScore) {
      bestSec = candidate;
      bestScore = scores[candidate];
    }
  }

  const selectedScore = scores[cat] || 0;
  // Trigger mismatch only when another specific section clearly dominates (>=2 hits and beats selected by >=2)
  if (bestSec !== cat && bestScore >= 2 && bestScore - selectedScore >= 2) {
    return {
      ok: false,
      suggestedCategory: bestSec,
      reason: `Wrong thread section: this topic fits [${bestSec}] rather than [${cat}]. Please switch the section to ${bestSec}.`,
    };
  }

  return { ok: true, suggestedCategory: cat, reason: "" };
}

function deterministicModerate(text) {
  const { rawLower, mapped, collapsed } = normalizeForScan(text);
  const wordsMapped = new Set(tokenizeWords(mapped));
  const wordsCollapsed = new Set(tokenizeWords(collapsed));
  const categories = new Set();
  const reasons = [];
  let maxSeverity = "none";
  let strikeDelta = 0;

  // 1. Hate speech / hate crimes
  for (const slur of HATE_TERMS) {
    if (wordsMapped.has(slur) || wordsCollapsed.has(slur) || collapsed.includes(slur)) {
      categories.add("hate_speech");
      reasons.push("Hate speech or protected-class slur detected");
      maxSeverity = "critical";
      strikeDelta = Math.max(strikeDelta, 2);
      break;
    }
  }
  for (const phrase of HATE_PHRASES) {
    if (mapped.includes(phrase) || collapsed.includes(phrase)) {
      categories.add("hate_crime");
      reasons.push("Violent or hate-crime rhetoric detected");
      maxSeverity = "critical";
      strikeDelta = Math.max(strikeDelta, 2);
      break;
    }
  }

  // 2. Cyberbullying / harassment / self-harm encouragement
  for (const phrase of BULLYING_PHRASES) {
    if (
      (phrase.length <= 4 ? wordsMapped.has(phrase) : mapped.includes(phrase)) ||
      (phrase.length <= 4 ? wordsCollapsed.has(phrase) : collapsed.includes(phrase))
    ) {
      categories.add("cyberbullying");
      reasons.push("Targeted harassment or cyberbullying detected");
      if (maxSeverity !== "critical") maxSeverity = "high";
      strikeDelta = Math.max(strikeDelta, 2);
      break;
    }
  }

  // 3. Public shaming & strict personal information ban
  const pii = detectPersonalInfo(rawLower);
  let hasShamingPhrase = false;
  for (const phrase of SHAMING_PHRASES) {
    if (mapped.includes(phrase) || collapsed.includes(phrase)) {
      hasShamingPhrase = true;
      break;
    }
  }
  if (hasShamingPhrase) {
    categories.add("public_shaming");
    reasons.push("Public shaming or brigading is prohibited");
    if (maxSeverity !== "critical") maxSeverity = "high";
    strikeDelta = Math.max(strikeDelta, 2);
  }
  if (pii.length > 0) {
    categories.add("personal_info");
    reasons.push("Sharing personal information (" + pii.join(", ") + ") is prohibited");
    if (maxSeverity !== "critical") maxSeverity = "high";
    strikeDelta = Math.max(strikeDelta, 1);
  }

  // 4. Bad speech / profanity
  for (const term of BAD_SPEECH_TERMS) {
    const matched = term.includes(" ")
      ? mapped.includes(term) || collapsed.includes(term)
      : wordsMapped.has(term) || wordsCollapsed.has(term);
    if (matched) {
      categories.add("bad_speech");
      reasons.push("Abusive or profane language detected");
      if (maxSeverity === "none" || maxSeverity === "low") maxSeverity = "medium";
      strikeDelta = Math.max(strikeDelta, 1);
      break;
    }
  }

  const decision =
    maxSeverity === "critical" || maxSeverity === "high" || maxSeverity === "medium"
      ? "block"
      : "allow";

  return {
    decision,
    severity: maxSeverity,
    categories: Array.from(categories),
    reasons,
    strikeDelta,
  };
}

async function optionalLlmCheck(text, config) {
  if (!config || !config.capriLlmUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const headers = { "Content-Type": "application/json" };
    if (config.capriLlmKey) {
      headers.Authorization = "Bearer " + config.capriLlmKey;
    }
    const resp = await fetch(config.capriLlmUrl, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: config.capriLlmModel || "capri-mod",
        messages: [
          {
            role: "system",
            content:
              'Classify text for hate_crime, cyberbullying, public_shaming, personal_info, or bad_speech. Reply JSON only: {"block":boolean,"category":string,"reason":string}',
          },
          { role: "user", content: String(text).slice(0, 2000) },
        ],
      }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const content =
      data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : data.response || "";
    const parsed = JSON.parse(content);
    if (parsed && parsed.block === true) {
      return {
        decision: "block",
        severity: "high",
        categories: [String(parsed.category || "policy_violation").slice(0, 32)],
        reasons: [String(parsed.reason || "Flagged by Capri AI classifier").slice(0, 140)],
        strikeDelta: 1,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validates username & display name against illegal, offensive, spoofing, PII, and impersonation rules.
 */
function checkIdentityName(username = "", displayName = "", options = {}) {
  const adminAllow = String(options.adminUsername || "").trim().toLowerCase();
  const fields = [
    { label: "Username", val: String(username || "") },
    { label: "Display name", val: String(displayName || "") },
  ];

  for (let f = 0; f < fields.length; f++) {
    const raw = fields[f].val.trim();
    if (!raw) continue;

    if (BIDI_OR_ZERO_WIDTH_RE.test(raw)) {
      return {
        ok: false,
        categories: ["unsafe_name"],
        reason: `${fields[f].label} cannot contain invisible or directional spoofing characters.`,
      };
    }

    if (/[<>]/.test(raw) || extractUrlsFromText(raw).length > 0) {
      return {
        ok: false,
        categories: ["unsafe_name"],
        reason: `${fields[f].label} cannot contain links or HTML tags.`,
      };
    }

    const pii = detectPersonalInfo(raw);
    if (pii.length > 0) {
      return {
        ok: false,
        categories: ["personal_info", "unsafe_name"],
        reason: `${fields[f].label} cannot contain personal info (${pii.join(", ")}).`,
      };
    }

    const { mapped, collapsed } = normalizeForScan(raw);
    const alnumOnly = collapsed.replace(/[^a-z0-9]/g, "");
    const mappedCompact = mapped.replace(/[^a-z0-9]/g, "");
    const tokens = tokenizeWords(mapped);

    if (alnumOnly.length < 2) {
      return {
        ok: false,
        categories: ["unsafe_name"],
        reason: `${fields[f].label} must contain at least 2 alphanumeric characters.`,
      };
    }

    // Exempt configured admin handle/display match only for its exact reserved word check if needed
    const isAdminHandle = adminAllow && raw.toLowerCase() === adminAllow;

    if (!isAdminHandle) {
      for (let i = 0; i < tokens.length; i++) {
        if (RESERVED_IDENTITY_TOKENS.has(tokens[i])) {
          return {
            ok: false,
            categories: ["impersonation", "unsafe_name"],
            reason: `${fields[f].label} cannot impersonate staff or reserved system roles ('${tokens[i]}').`,
          };
        }
      }
      for (let i = 0; i < RESERVED_IDENTITY_SUBSTRINGS.length; i++) {
        const resWord = RESERVED_IDENTITY_SUBSTRINGS[i];
        if (alnumOnly.includes(resWord) || mappedCompact.includes(resWord)) {
          return {
            ok: false,
            categories: ["impersonation", "unsafe_name"],
            reason: `${fields[f].label} uses a reserved staff or moderator term.`,
          };
        }
      }
    }

    for (let i = 0; i < HATE_TERMS.length; i++) {
      if (alnumOnly.includes(HATE_TERMS[i]) || mappedCompact.includes(HATE_TERMS[i])) {
        return {
          ok: false,
          categories: ["hate_speech", "unsafe_name"],
          reason: `${fields[f].label} contains prohibited hate speech.`,
        };
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      if (ILLEGAL_OR_BAD_NAME_TOKENS.has(tokens[i])) {
        return {
          ok: false,
          categories: ["bad_name", "unsafe_name"],
          reason: `${fields[f].label} contains illegal or inappropriate language.`,
        };
      }
    }

    for (let i = 0; i < ILLEGAL_OR_BAD_NAME_SUBSTRINGS.length; i++) {
      const bad = ILLEGAL_OR_BAD_NAME_SUBSTRINGS[i].replace(/[^a-z0-9]/g, "");
      if (alnumOnly.includes(bad) || mappedCompact.includes(bad)) {
        return {
          ok: false,
          categories: ["bad_name", "unsafe_name"],
          reason: `${fields[f].label} violates Arasaka naming safety rules.`,
        };
      }
    }
  }

  return { ok: true, categories: [], reason: "" };
}

async function moderateContent(text, config = {}) {
  const base = deterministicModerate(text);
  const urls = extractUrlsFromText(text);
  for (let i = 0; i < urls.length; i++) {
    const urlCheck = await verifyHttpsWebsiteSafe(urls[i], {
      skipLiveCheck: Boolean(config && config.skipUrlLiveCheck),
      config,
    });
    if (!urlCheck.safe) {
      const cats = Array.from(new Set([...base.categories, "unsafe_website"]));
      const reasons = [...base.reasons, "Unsafe link blocked: " + urlCheck.reason];
      return {
        decision: "block",
        severity: base.severity === "critical" ? "critical" : "high",
        categories: cats,
        reasons,
        strikeDelta: Math.max(base.strikeDelta, 1),
      };
    }
  }

  if (base.decision === "block") {
    return base;
  }
  const llm = await optionalLlmCheck(text, config);
  if (llm && llm.decision === "block") {
    return {
      decision: "block",
      severity: llm.severity,
      categories: Array.from(new Set([...base.categories, ...llm.categories])),
      reasons: [...base.reasons, ...llm.reasons],
      strikeDelta: Math.max(base.strikeDelta, llm.strikeDelta),
    };
  }
  return base;
}

module.exports = {
  moderateContent,
  deterministicModerate,
  checkTopicSection,
  checkIdentityName,
};
