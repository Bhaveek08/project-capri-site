"use strict";

const { randomId } = require("../security/crypto");

// In-memory store with the exact same contract & isolation semantics as PgStore (used in unit/security tests)
class MemoryStore {
  constructor() {
    this.users = new Map();
    this.byUsername = new Map();
    this.byEmail = new Map();
    this.secrets = new Map();
    this.threads = new Map();
    this.posts = new Map();
    this.modEvents = [];
  }

  async init() {}

  toPublicUser(u) {
    if (!u || u.suspended) return null;
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      bio: u.bio,
      statusText: u.statusText,
      websiteUrl: u.websiteUrl,
      accentTag: u.accentTag,
      avatarUrl: u.avatarUrl,
      bannerUrl: u.bannerUrl,
      role: u.role,
      strikes: u.strikes,
      mutedUntil: u.mutedUntil,
      createdAt: u.createdAt,
    };
  }

  async createUser({ username, email, passwordHash, displayName, role = "member" }) {
    const uLow = username.toLowerCase();
    const eLow = email.toLowerCase();
    if (this.byUsername.has(uLow)) throw new Error("USERNAME_TAKEN");
    if (this.byEmail.has(eLow)) throw new Error("EMAIL_TAKEN");

    const now = new Date().toISOString();
    const id = randomId();
    const safeRole = role === "admin" ? "admin" : "member";
    const user = {
      id,
      username,
      usernameLower: uLow,
      email,
      emailLower: eLow,
      emailVerified: true,
      displayName: displayName || username,
      bio: "",
      statusText: "ONLINE",
      websiteUrl: "",
      accentTag: safeRole === "admin" ? "[ ADMIN ]" : "[ MEMBER ]",
      avatarUrl: "",
      bannerUrl: "",
      role: safeRole,
      strikes: 0,
      mutedUntil: null,
      suspended: false,
      createdAt: now,
      updatedAt: now,
    };
    const secret = {
      userId: id,
      passwordHash,
      totpEnabled: false,
      totpSecretEnc: null,
      totpLastStep: null,
      failedLogins: 0,
      lockedUntil: null,
      tokenVersion: 1,
    };
    this.users.set(id, user);
    this.byUsername.set(uLow, id);
    this.byEmail.set(eLow, id);
    this.secrets.set(id, secret);
    return this.toPublicUser(user);
  }

  async findAuthByIdentifier(identifier) {
    const low = String(identifier || "").trim().toLowerCase();
    const id = this.byUsername.get(low) || this.byEmail.get(low);
    if (!id) return null;
    const user = this.users.get(id);
    const secret = this.secrets.get(id);
    if (!user || !secret) return null;
    return { user: { ...user }, secret: { ...secret } };
  }

  async getUserById(id) {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async getPublicProfileByUsername(username) {
    const id = this.byUsername.get(String(username || "").toLowerCase());
    if (!id) return null;
    const u = this.users.get(id);
    const pub = this.toPublicUser(u);
    if (!pub) return null;
    const recentThreads = Array.from(this.threads.values())
      .filter((t) => t.authorId === id && !t.hidden)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 10)
      .map((t) => ({ id: t.id, title: t.title, category: t.category, replyCount: t.replyCount, createdAt: t.createdAt }));
    return { ...pub, recentThreads };
  }

  async getSecretByUserId(userId) {
    const s = this.secrets.get(userId);
    return s ? { ...s } : null;
  }

  async recordLoginFailure(userId, maxAttempts = 5, lockMs = 10 * 60 * 1000) {
    const s = this.secrets.get(userId);
    if (!s) return;
    s.failedLogins += 1;
    if (s.failedLogins >= maxAttempts) {
      s.lockedUntil = new Date(Date.now() + lockMs).toISOString();
    }
  }

  async recordLoginSuccess(userId, totpStep = null) {
    const s = this.secrets.get(userId);
    if (!s) return;
    s.failedLogins = 0;
    s.lockedUntil = null;
    if (typeof totpStep === "number") {
      s.totpLastStep = totpStep;
    }
  }

  async setTotpPending(userId, totpSecretEnc) {
    const s = this.secrets.get(userId);
    if (!s) throw new Error("NOT_FOUND");
    s.totpSecretEnc = totpSecretEnc;
  }

  async enableTotp(userId, step) {
    const s = this.secrets.get(userId);
    if (!s) throw new Error("NOT_FOUND");
    s.totpEnabled = true;
    s.totpLastStep = step;
  }

  async disableTotp(userId) {
    const s = this.secrets.get(userId);
    if (!s) throw new Error("NOT_FOUND");
    s.totpEnabled = false;
    s.totpSecretEnc = null;
    s.totpLastStep = null;
    s.tokenVersion += 1;
  }

  async incrementTokenVersion(userId) {
    const s = this.secrets.get(userId);
    if (s) s.tokenVersion += 1;
  }

  async updateProfile(userId, patch) {
    const u = this.users.get(userId);
    if (!u) throw new Error("NOT_FOUND");
    if (patch.username && patch.username.toLowerCase() !== u.usernameLower) {
      const nextLow = patch.username.toLowerCase();
      if (this.byUsername.has(nextLow)) throw new Error("USERNAME_TAKEN");
      this.byUsername.delete(u.usernameLower);
      u.username = patch.username;
      u.usernameLower = nextLow;
      this.byUsername.set(nextLow, u.id);
    }
    if (patch.displayName !== undefined) u.displayName = patch.displayName;
    if (patch.bio !== undefined) u.bio = patch.bio;
    if (patch.statusText !== undefined) u.statusText = patch.statusText;
    if (patch.websiteUrl !== undefined) u.websiteUrl = patch.websiteUrl;
    if (patch.accentTag !== undefined) u.accentTag = patch.accentTag;
    if (patch.avatarUrl !== undefined) u.avatarUrl = patch.avatarUrl;
    if (patch.bannerUrl !== undefined) u.bannerUrl = patch.bannerUrl;
    u.updatedAt = new Date().toISOString();
    return this.toPublicUser(u);
  }

  async applyModerationStrike(userId, delta) {
    const u = this.users.get(userId);
    if (!u || !delta) return null;
    u.strikes += delta;
    if (u.strikes >= 5) {
      u.suspended = true;
    } else if (u.strikes >= 3) {
      u.mutedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    }
    return this.toPublicUser(u) || { id: u.id, strikes: u.strikes, suspended: u.suspended };
  }

  async addModerationEvent(evt) {
    const row = {
      id: randomId(),
      userId: evt.userId || null,
      username: evt.username || "system",
      targetType: evt.targetType,
      targetId: evt.targetId || null,
      decision: evt.decision,
      severity: evt.severity,
      categories: evt.categories || [],
      reason: evt.reason,
      strikeDelta: evt.strikeDelta || 0,
      createdAt: new Date().toISOString(),
    };
    this.modEvents.unshift(row);
    if (this.modEvents.length > 200) this.modEvents.length = 200;
    return row;
  }

  async listModerationEvents(limit = 30) {
    return this.modEvents.slice(0, limit).map((e) => ({
      id: e.id,
      username: e.username,
      targetType: e.targetType,
      decision: e.decision,
      severity: e.severity,
      categories: e.categories,
      reason: e.reason,
      strikeDelta: e.strikeDelta,
      createdAt: e.createdAt,
    }));
  }

  async createThread({ authorId, category, title, body }) {
    const now = new Date().toISOString();
    const id = randomId();
    const thread = {
      id,
      authorId,
      category,
      title,
      body,
      pinned: false,
      locked: false,
      hidden: false,
      replyCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.threads.set(id, thread);
    return this.hydrateThread(thread);
  }

  hydrateThread(t) {
    if (!t || t.hidden) return null;
    const author = this.users.get(t.authorId);
    if (!author || author.suspended) return null;
    return {
      id: t.id,
      category: t.category,
      title: t.title,
      body: t.body,
      pinned: t.pinned,
      locked: t.locked,
      replyCount: t.replyCount,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      author: {
        username: author.username,
        displayName: author.displayName,
        avatarUrl: author.avatarUrl,
        role: author.role,
      },
    };
  }

  async listThreads({ category = "", query = "", limit = 50 } = {}) {
    const q = String(query || "").trim().toLowerCase();
    const cat = String(category || "").trim().toUpperCase();
    const rows = [];
    for (const t of this.threads.values()) {
      const h = this.hydrateThread(t);
      if (!h) continue;
      if (cat && cat !== "ALL" && h.category !== cat) continue;
      if (q && !h.title.toLowerCase().includes(q) && !h.body.toLowerCase().includes(q)) continue;
      rows.push(h);
    }
    rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return rows.slice(0, limit);
  }

  async getThreadWithPosts(threadId) {
    const t = this.threads.get(threadId);
    const ht = this.hydrateThread(t);
    if (!ht) return null;
    const posts = [];
    for (const p of this.posts.values()) {
      if (p.threadId !== threadId || p.hidden) continue;
      const author = this.users.get(p.authorId);
      if (!author || author.suspended) continue;
      posts.push({
        id: p.id,
        threadId: p.threadId,
        body: p.body,
        createdAt: p.createdAt,
        author: {
          username: author.username,
          displayName: author.displayName,
          avatarUrl: author.avatarUrl,
          role: author.role,
        },
      });
    }
    posts.sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1));
    return { thread: ht, posts };
  }

  async setThreadFlag(threadId, field, value) {
    const t = this.threads.get(threadId);
    if (!t) return null;
    if (field === "pinned") t.pinned = Boolean(value);
    else if (field === "locked") t.locked = Boolean(value);
    else if (field === "hidden") t.hidden = Boolean(value);
    t.updatedAt = new Date().toISOString();
    return this.hydrateThread(t) || { id: t.id, hidden: t.hidden };
  }

  async hidePost(postId) {
    const p = this.posts.get(postId);
    if (!p) return false;
    p.hidden = true;
    const t = this.threads.get(p.threadId);
    if (t && t.replyCount > 0) t.replyCount -= 1;
    return true;
  }

  async clearUserStrikes(username) {
    const id = this.byUsername.get(String(username || "").toLowerCase());
    if (!id) return null;
    const u = this.users.get(id);
    if (!u) return null;
    u.strikes = 0;
    u.mutedUntil = null;
    u.suspended = false;
    return this.toPublicUser(u);
  }

  async createPost({ threadId, authorId, body }) {
    const t = this.threads.get(threadId);
    if (!t || t.hidden || t.locked) throw new Error("THREAD_UNAVAILABLE");
    const now = new Date().toISOString();
    const id = randomId();
    const post = { id, threadId, authorId, body, hidden: false, createdAt: now, updatedAt: now };
    this.posts.set(id, post);
    t.replyCount += 1;
    t.updatedAt = now;
    const author = this.users.get(authorId);
    return {
      id: post.id,
      threadId: post.threadId,
      body: post.body,
      createdAt: post.createdAt,
      author: {
        username: author.username,
        displayName: author.displayName,
        avatarUrl: author.avatarUrl,
        role: author.role,
      },
    };
  }
}

module.exports = { MemoryStore };
