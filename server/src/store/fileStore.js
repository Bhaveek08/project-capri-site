"use strict";

const fs = require("fs");
const path = require("path");
const { MemoryStore } = require("./memoryStore");

// Local file-backed persistence wrapping MemoryStore for single-node local runs
class FileStore extends MemoryStore {
  constructor(filePath) {
    super();
    this.filePath = path.resolve(filePath);
  }

  async init() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (Array.isArray(raw.users)) {
        for (const u of raw.users) {
          this.users.set(u.id, u);
          this.byUsername.set(u.usernameLower, u.id);
          this.byEmail.set(u.emailLower, u.id);
        }
      }
      if (Array.isArray(raw.secrets)) {
        for (const s of raw.secrets) this.secrets.set(s.userId, s);
      }
      if (Array.isArray(raw.threads)) {
        for (const t of raw.threads) this.threads.set(t.id, t);
      }
      if (Array.isArray(raw.posts)) {
        for (const p of raw.posts) this.posts.set(p.id, p);
      }
      if (Array.isArray(raw.modEvents)) {
        this.modEvents = raw.modEvents;
      }
    } catch (err) {
      console.error("[file-store] failed loading state:", err.message);
    }
  }

  persist() {
    const snapshot = {
      users: Array.from(this.users.values()),
      secrets: Array.from(this.secrets.values()),
      threads: Array.from(this.threads.values()),
      posts: Array.from(this.posts.values()),
      modEvents: this.modEvents,
    };
    const tmp = this.filePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  async createUser(args) { const r = await super.createUser(args); this.persist(); return r; }
  async recordLoginFailure(id, m, l) { await super.recordLoginFailure(id, m, l); this.persist(); }
  async recordLoginSuccess(id, step) { await super.recordLoginSuccess(id, step); this.persist(); }
  async setTotpPending(id, enc) { await super.setTotpPending(id, enc); this.persist(); }
  async enableTotp(id, step) { await super.enableTotp(id, step); this.persist(); }
  async disableTotp(id) { await super.disableTotp(id); this.persist(); }
  async incrementTokenVersion(id) { await super.incrementTokenVersion(id); this.persist(); }
  async updateProfile(id, patch) { const r = await super.updateProfile(id, patch); this.persist(); return r; }
  async applyModerationStrike(id, d) { const r = await super.applyModerationStrike(id, d); this.persist(); return r; }
  async addModerationEvent(e) { const r = await super.addModerationEvent(e); this.persist(); return r; }
  async createThread(args) { const r = await super.createThread(args); this.persist(); return r; }
  async createPost(args) { const r = await super.createPost(args); this.persist(); return r; }
  async setThreadFlag(id, f, v) { const r = await super.setThreadFlag(id, f, v); this.persist(); return r; }
  async hidePost(id) { const r = await super.hidePost(id); this.persist(); return r; }
  async clearUserStrikes(u) { const r = await super.clearUserStrikes(u); this.persist(); return r; }
}

module.exports = { FileStore };
