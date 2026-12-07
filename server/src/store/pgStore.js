"use strict";

const { Pool } = require("pg");

// PostgreSQL store using 100% parameterized queries ($1..$n) and RLS session context.
class PgStore {
  constructor(databaseUrl) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 20, idleTimeoutMillis: 30000 });
  }

  async init() {
    await this.pool.query("SELECT 1");
  }

  async withUserContext(userId, fn) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (userId) {
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [String(userId)]);
      }
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  mapPublicUser(r) {
    if (!r) return null;
    return {
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      bio: r.bio,
      statusText: r.status_text,
      websiteUrl: r.website_url,
      accentTag: r.accent_tag,
      avatarUrl: r.avatar_url,
      bannerUrl: r.banner_url,
      role: r.role,
      strikes: r.strikes,
      mutedUntil: r.muted_until,
      createdAt: r.created_at,
    };
  }

  async createUser({ username, email, passwordHash, displayName, role = "member" }) {
    const safeRole = role === "admin" ? "admin" : "member";
    const accentTag = safeRole === "admin" ? "[ ADMIN ]" : "[ MEMBER ]";
    return this.withUserContext(null, async (c) => {
      try {
        const res = await c.query(
          `INSERT INTO users (username, username_lower, email, email_lower, email_verified, display_name, status_text, accent_tag, role)
           VALUES ($1, $2, $3, $4, TRUE, $5, 'ONLINE', $6, $7)
           RETURNING *`,
          [username, username.toLowerCase(), email, email.toLowerCase(), displayName || username, accentTag, safeRole]
        );
        const user = res.rows[0];
        await c.query("SELECT set_config('app.current_user_id', $1, true)", [user.id]);
        await c.query(
          "INSERT INTO user_secrets (user_id, password_hash) VALUES ($1, $2)",
          [user.id, passwordHash]
        );
        return this.mapPublicUser(user);
      } catch (err) {
        if (err && err.code === "23505") {
          const msg = String(err.detail || err.message || "");
          if (msg.includes("email")) throw new Error("EMAIL_TAKEN");
          throw new Error("USERNAME_TAKEN");
        }
        throw err;
      }
    });
  }

  async findAuthByIdentifier(identifier) {
    const low = String(identifier || "").trim().toLowerCase();
    const res = await this.pool.query(
      "SELECT * FROM users WHERE username_lower = $1 OR email_lower = $1 LIMIT 1",
      [low]
    );
    if (!res.rows.length) return null;
    const u = res.rows[0];
    return this.withUserContext(u.id, async (c) => {
      const sRes = await c.query("SELECT * FROM user_secrets WHERE user_id = $1 LIMIT 1", [u.id]);
      if (!sRes.rows.length) return null;
      const s = sRes.rows[0];
      return {
        user: {
          ...this.mapPublicUser(u),
          email: u.email,
          suspended: u.suspended,
        },
        secret: {
          userId: s.user_id,
          passwordHash: s.password_hash,
          totpEnabled: s.totp_enabled,
          totpSecretEnc: s.totp_secret_enc,
          totpLastStep: s.totp_last_step !== null ? Number(s.totp_last_step) : null,
          failedLogins: s.failed_logins,
          lockedUntil: s.locked_until,
          tokenVersion: s.token_version,
        },
      };
    });
  }

  async getUserById(id) {
    const res = await this.pool.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
    if (!res.rows.length) return null;
    const u = res.rows[0];
    return { ...this.mapPublicUser(u), email: u.email, suspended: u.suspended };
  }

  async getPublicProfileByUsername(username) {
    const res = await this.pool.query(
      "SELECT * FROM public_profiles_view WHERE LOWER(username) = LOWER($1) LIMIT 1",
      [String(username || "")]
    );
    if (!res.rows.length) return null;
    const pub = this.mapPublicUser(res.rows[0]);
    const tRes = await this.pool.query(
      `SELECT id, title, category, reply_count, created_at
       FROM forum_threads WHERE author_id = $1 AND hidden = FALSE
       ORDER BY created_at DESC LIMIT 10`,
      [pub.id]
    );
    return {
      ...pub,
      recentThreads: tRes.rows.map((r) => ({
        id: r.id,
        title: r.title,
        category: r.category,
        replyCount: r.reply_count,
        createdAt: r.created_at,
      })),
    };
  }

  async getSecretByUserId(userId) {
    return this.withUserContext(userId, async (c) => {
      const res = await c.query("SELECT * FROM user_secrets WHERE user_id = $1 LIMIT 1", [userId]);
      if (!res.rows.length) return null;
      const s = res.rows[0];
      return {
        userId: s.user_id,
        passwordHash: s.password_hash,
        totpEnabled: s.totp_enabled,
        totpSecretEnc: s.totp_secret_enc,
        totpLastStep: s.totp_last_step !== null ? Number(s.totp_last_step) : null,
        failedLogins: s.failed_logins,
        lockedUntil: s.locked_until,
        tokenVersion: s.token_version,
      };
    });
  }

  async recordLoginFailure(userId, maxAttempts = 5, lockMs = 10 * 60 * 1000) {
    await this.withUserContext(userId, async (c) => {
      await c.query(
        `UPDATE user_secrets
         SET failed_logins = failed_logins + 1,
             locked_until = CASE WHEN failed_logins + 1 >= $2 THEN NOW() + ($3 * INTERVAL '1 millisecond') ELSE locked_until END,
             updated_at = NOW()
         WHERE user_id = $1`,
        [userId, maxAttempts, lockMs]
      );
    });
  }

  async recordLoginSuccess(userId, totpStep = null) {
    await this.withUserContext(userId, async (c) => {
      await c.query(
        `UPDATE user_secrets
         SET failed_logins = 0,
             locked_until = NULL,
             totp_last_step = COALESCE($2, totp_last_step),
             updated_at = NOW()
         WHERE user_id = $1`,
        [userId, totpStep]
      );
    });
  }

  async setTotpPending(userId, totpSecretEnc) {
    await this.withUserContext(userId, async (c) => {
      await c.query(
        "UPDATE user_secrets SET totp_secret_enc = $2, updated_at = NOW() WHERE user_id = $1",
        [userId, totpSecretEnc]
      );
    });
  }

  async enableTotp(userId, step) {
    await this.withUserContext(userId, async (c) => {
      await c.query(
        "UPDATE user_secrets SET totp_enabled = TRUE, totp_last_step = $2, updated_at = NOW() WHERE user_id = $1",
        [userId, step]
      );
    });
  }

  async disableTotp(userId) {
    await this.withUserContext(userId, async (c) => {
      await c.query(
        `UPDATE user_secrets
         SET totp_enabled = FALSE, totp_secret_enc = NULL, totp_last_step = NULL,
             token_version = token_version + 1, updated_at = NOW()
         WHERE user_id = $1`,
        [userId]
      );
    });
  }

  async incrementTokenVersion(userId) {
    await this.withUserContext(userId, async (c) => {
      await c.query(
        "UPDATE user_secrets SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1",
        [userId]
      );
    });
  }

  async updateProfile(userId, patch) {
    return this.withUserContext(userId, async (c) => {
      try {
        const res = await c.query(
          `UPDATE users SET
             username = COALESCE($2, username),
             username_lower = COALESCE(LOWER($2), username_lower),
             display_name = COALESCE($3, display_name),
             bio = COALESCE($4, bio),
             status_text = COALESCE($5, status_text),
             website_url = COALESCE($6, website_url),
             accent_tag = COALESCE($7, accent_tag),
             avatar_url = COALESCE($8, avatar_url),
             banner_url = COALESCE($9, banner_url),
             updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            userId,
            patch.username ?? null,
            patch.displayName ?? null,
            patch.bio ?? null,
            patch.statusText ?? null,
            patch.websiteUrl ?? null,
            patch.accentTag ?? null,
            patch.avatarUrl ?? null,
            patch.bannerUrl ?? null,
          ]
        );
        if (!res.rows.length) throw new Error("NOT_FOUND");
        return this.mapPublicUser(res.rows[0]);
      } catch (err) {
        if (err && err.code === "23505") throw new Error("USERNAME_TAKEN");
        throw err;
      }
    });
  }

  async applyModerationStrike(userId, delta) {
    const res = await this.pool.query(
      `UPDATE users
       SET strikes = strikes + $2,
           muted_until = CASE WHEN strikes + $2 >= 3 THEN NOW() + INTERVAL '15 minutes' ELSE muted_until END,
           suspended = CASE WHEN strikes + $2 >= 5 THEN TRUE ELSE suspended END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, strikes, muted_until, suspended`,
      [userId, delta]
    );
    return res.rows[0] || null;
  }

  async addModerationEvent(evt) {
    const res = await this.pool.query(
      `INSERT INTO moderation_events (user_id, username, target_type, target_id, decision, severity, categories, reason, strike_delta)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
       RETURNING *`,
      [
        evt.userId || null,
        evt.username || "system",
        evt.targetType,
        evt.targetId || null,
        evt.decision,
        evt.severity,
        JSON.stringify(evt.categories || []),
        evt.reason,
        evt.strikeDelta || 0,
      ]
    );
    return res.rows[0];
  }

  async listModerationEvents(limit = 30) {
    const res = await this.pool.query(
      `SELECT id, username, target_type, decision, severity, categories, reason, strike_delta, created_at
       FROM moderation_events ORDER BY created_at DESC LIMIT $1`,
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      username: r.username,
      targetType: r.target_type,
      decision: r.decision,
      severity: r.severity,
      categories: r.categories,
      reason: r.reason,
      strikeDelta: r.strike_delta,
      createdAt: r.created_at,
    }));
  }

  async createThread({ authorId, category, title, body }) {
    const res = await this.pool.query(
      `INSERT INTO forum_threads (author_id, category, title, body)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [authorId, category, title, body]
    );
    const full = await this.getThreadWithPosts(res.rows[0].id);
    return full.thread;
  }

  async listThreads({ category = "", query = "", limit = 50 } = {}) {
    const cat = String(category || "").trim().toUpperCase();
    const q = String(query || "").trim();
    const res = await this.pool.query(
      `SELECT * FROM forum_feed_view
       WHERE ($1 = '' OR $1 = 'ALL' OR category = $1)
         AND ($2 = '' OR title ILIKE '%' || $2 || '%' OR body ILIKE '%' || $2 || '%')
       ORDER BY created_at DESC
       LIMIT $3`,
      [cat, q, limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      body: r.body,
      pinned: r.pinned,
      locked: r.locked,
      replyCount: r.reply_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      author: {
        username: r.author_username,
        displayName: r.author_display_name,
        avatarUrl: r.author_avatar_url,
        role: r.author_role,
      },
    }));
  }

  async getThreadWithPosts(threadId) {
    const tRes = await this.pool.query(
      "SELECT * FROM forum_feed_view WHERE id = $1 LIMIT 1",
      [threadId]
    );
    if (!tRes.rows.length) return null;
    const tr = tRes.rows[0];
    const pRes = await this.pool.query(
      `SELECT p.id, p.thread_id, p.body, p.created_at,
              u.username, u.display_name, u.avatar_url, u.role
       FROM forum_posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.thread_id = $1 AND p.hidden = FALSE AND u.suspended = FALSE
       ORDER BY p.created_at ASC`,
      [threadId]
    );
    return {
      thread: {
        id: tr.id,
        category: tr.category,
        title: tr.title,
        body: tr.body,
        pinned: tr.pinned,
        locked: tr.locked,
        replyCount: tr.reply_count,
        createdAt: tr.created_at,
        updatedAt: tr.updated_at,
        author: {
          username: tr.author_username,
          displayName: tr.author_display_name,
          avatarUrl: tr.author_avatar_url,
          role: tr.author_role,
        },
      },
      posts: pRes.rows.map((p) => ({
        id: p.id,
        threadId: p.thread_id,
        body: p.body,
        createdAt: p.created_at,
        author: {
          username: p.username,
          displayName: p.display_name,
          avatarUrl: p.avatar_url,
          role: p.role,
        },
      })),
    };
  }

  async setThreadFlag(threadId, field, value) {
    const allowed = { pinned: "pinned", locked: "locked", hidden: "hidden" };
    const col = allowed[field];
    if (!col) return null;
    await this.pool.query(
      `UPDATE forum_threads SET ${col} = $2, updated_at = NOW() WHERE id = $1`,
      [threadId, Boolean(value)]
    );
    return (await this.getThreadWithPosts(threadId))?.thread || { id: threadId, hidden: Boolean(value) };
  }

  async hidePost(postId) {
    const res = await this.pool.query(
      "UPDATE forum_posts SET hidden = TRUE, updated_at = NOW() WHERE id = $1 RETURNING thread_id",
      [postId]
    );
    if (!res.rows.length) return false;
    await this.pool.query(
      "UPDATE forum_threads SET reply_count = GREATEST(0, reply_count - 1) WHERE id = $1",
      [res.rows[0].thread_id]
    );
    return true;
  }

  async clearUserStrikes(username) {
    const res = await this.pool.query(
      `UPDATE users SET strikes = 0, muted_until = NULL, suspended = FALSE, updated_at = NOW()
       WHERE username_lower = LOWER($1) RETURNING *`,
      [String(username || "")]
    );
    return res.rows.length ? this.mapPublicUser(res.rows[0]) : null;
  }

  async createPost({ threadId, authorId, body }) {
    return this.withUserContext(authorId, async (c) => {
      const tRes = await c.query(
        "SELECT id, hidden, locked FROM forum_threads WHERE id = $1 LIMIT 1",
        [threadId]
      );
      if (!tRes.rows.length || tRes.rows[0].hidden || tRes.rows[0].locked) {
        throw new Error("THREAD_UNAVAILABLE");
      }
      const pRes = await c.query(
        "INSERT INTO forum_posts (thread_id, author_id, body) VALUES ($1, $2, $3) RETURNING id, thread_id, body, created_at",
        [threadId, authorId, body]
      );
      await c.query("UPDATE forum_threads SET reply_count = reply_count + 1, updated_at = NOW() WHERE id = $1", [threadId]);
      const uRes = await c.query("SELECT username, display_name, avatar_url, role FROM users WHERE id = $1", [authorId]);
      const p = pRes.rows[0];
      const u = uRes.rows[0];
      return {
        id: p.id,
        threadId: p.thread_id,
        body: p.body,
        createdAt: p.created_at,
        author: {
          username: u.username,
          displayName: u.display_name,
          avatarUrl: u.avatar_url,
          role: u.role,
        },
      };
    });
  }
}

module.exports = { PgStore };
