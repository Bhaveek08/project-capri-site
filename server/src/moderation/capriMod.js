"use strict";

// Moderator Bot Capri: deterministic multi-layer safety engine + optional LLM hook (via env)
// Covers: hate crimes / hate speech, cyberbullying, public shaming / doxxing, and bad speech.
// All scanning uses linear O(n) normalization and flat patterns (zero ReDoS backtracking).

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
};

// Base64-encoded severe slurs/terms avoided in clear plaintext while still matching accurately in memory
const HATE_TERMS = [
  "bmlnZ2Vy", // racial slur
  "bmlnZ2E=",
  "ZmFnZ290", // homophobic slur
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

// Linear PII / doxxing detector (no backtracking regexes)
function detectDoxxingPii(rawText) {
  const s = String(rawText || "").slice(0, 8000);
  const findings = [];

  // Phone-like sequence: 10-13 digits with separators
  let digitRun = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c >= "0" && c <= "9") {
      digitRun++;
    } else if (c !== "-" && c !== " " && c !== "(" && c !== ")" && c !== "+") {
      if (digitRun >= 10 && digitRun <= 15) {
        findings.push("phone_number");
        break;
      }
      digitRun = 0;
    }
  }
  if (digitRun >= 10 && digitRun <= 15 && !findings.includes("phone_number")) {
    findings.push("phone_number");
  }

  // SSN pattern ###-##-####
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(s)) {
    findings.push("ssn_pattern");
  }

  // Email leak combined with callout words
  if (/[a-zA-Z0-9._+-]{1,40}@[a-zA-Z0-9.-]{2,40}\.[a-zA-Z]{2,12}/.test(s)) {
    findings.push("email_address");
  }

  return findings;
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

  // 3. Public shaming & doxxing / PII
  const pii = detectDoxxingPii(rawLower);
  let hasShamingPhrase = false;
  for (const phrase of SHAMING_PHRASES) {
    if (mapped.includes(phrase) || collapsed.includes(phrase)) {
      hasShamingPhrase = true;
      break;
    }
  }
  if (hasShamingPhrase || pii.includes("ssn_pattern") || (pii.length > 0 && (mapped.includes("address") || mapped.includes("phone") || mapped.includes("real name") || mapped.includes("shame")))) {
    categories.add("public_shaming");
    reasons.push("Public shaming, brigading, or personal data (doxxing) detected");
    if (maxSeverity !== "critical") maxSeverity = "high";
    strikeDelta = Math.max(strikeDelta, 2);
  } else if (pii.length > 0) {
    categories.add("pii_exposure");
    reasons.push("Possible personal contact data detected; review recommended");
    if (maxSeverity === "none") maxSeverity = "low";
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

  let decision = "allow";
  if (maxSeverity === "critical" || maxSeverity === "high" || maxSeverity === "medium") {
    decision = "block";
  } else if (maxSeverity === "low") {
    decision = "flag";
  }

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
              'Classify text for hate_crime, cyberbullying, public_shaming, or bad_speech. Reply JSON only: {"block":boolean,"category":string,"reason":string}',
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

async function moderateContent(text, config = {}) {
  const base = deterministicModerate(text);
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

module.exports = { moderateContent, deterministicModerate };
