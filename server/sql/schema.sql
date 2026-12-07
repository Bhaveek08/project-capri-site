-- Project Capri PostgreSQL Schema (RLS + security_invoker views + parameterized queries)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Users public & profile attributes
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  username_lower TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  email_lower TEXT NOT NULL UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  status_text TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  accent_tag TEXT NOT NULL DEFAULT '[ 4B CORE ]',
  avatar_url TEXT NOT NULL DEFAULT '',
  banner_url TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',
  strikes INTEGER NOT NULL DEFAULT 0,
  muted_until TIMESTAMPTZ NULL,
  suspended BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Isolated credentials & 2FA secrets (never exposed via public views)
CREATE TABLE IF NOT EXISTS user_secrets (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT NULL,
  totp_last_step BIGINT NULL,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Forum threads
CREATE TABLE IF NOT EXISTS forum_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'GENERAL',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  reply_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Forum replies
CREATE TABLE IF NOT EXISTS forum_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID NOT NULL REFERENCES forum_threads(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Capri Moderator Bot audit & strike log
CREATE TABLE IF NOT EXISTS moderation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT 'system',
  target_type TEXT NOT NULL,
  target_id TEXT NULL,
  decision TEXT NOT NULL,
  severity TEXT NOT NULL,
  categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason TEXT NOT NULL,
  strike_delta INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_threads_created ON forum_threads(created_at DESC) WHERE hidden = FALSE;
CREATE INDEX IF NOT EXISTS idx_posts_thread ON forum_posts(thread_id, created_at ASC) WHERE hidden = FALSE;
CREATE INDEX IF NOT EXISTS idx_mod_events_created ON moderation_events(created_at DESC);

-- Enable Row-Level Security (RLS) on all tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE forum_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE forum_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE moderation_events ENABLE ROW LEVEL SECURITY;

-- Policies (enforce least-privilege per request context)
DROP POLICY IF EXISTS users_public_read ON users;
CREATE POLICY users_public_read ON users
  FOR SELECT USING (suspended = FALSE OR id::text = current_setting('app.current_user_id', true));

DROP POLICY IF EXISTS users_self_update ON users;
CREATE POLICY users_self_update ON users
  FOR UPDATE USING (id::text = current_setting('app.current_user_id', true));

DROP POLICY IF EXISTS secrets_owner_only ON user_secrets;
CREATE POLICY secrets_owner_only ON user_secrets
  FOR ALL USING (user_id::text = current_setting('app.current_user_id', true));

DROP POLICY IF EXISTS threads_visible_read ON forum_threads;
CREATE POLICY threads_visible_read ON forum_threads
  FOR SELECT USING (hidden = FALSE OR author_id::text = current_setting('app.current_user_id', true));

DROP POLICY IF EXISTS posts_visible_read ON forum_posts;
CREATE POLICY posts_visible_read ON forum_posts
  FOR SELECT USING (hidden = FALSE OR author_id::text = current_setting('app.current_user_id', true));

-- Views explicitly use security_invoker = true so views NEVER bypass RLS!
DROP VIEW IF EXISTS public_profiles_view;
CREATE VIEW public_profiles_view
  WITH (security_invoker = true) AS
  SELECT id, username, display_name, bio, status_text, website_url, accent_tag,
         avatar_url, banner_url, role, strikes, muted_until, created_at
  FROM users
  WHERE suspended = FALSE;

DROP VIEW IF EXISTS forum_feed_view;
CREATE VIEW forum_feed_view
  WITH (security_invoker = true) AS
  SELECT t.id, t.category, t.title, t.body, t.pinned, t.locked, t.reply_count,
         t.created_at, t.updated_at,
         u.username AS author_username, u.display_name AS author_display_name,
         u.avatar_url AS author_avatar_url, u.role AS author_role
  FROM forum_threads t
  JOIN users u ON u.id = t.author_id
  WHERE t.hidden = FALSE AND u.suspended = FALSE;
