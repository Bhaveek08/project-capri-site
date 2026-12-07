# project-capri-site

Interactive 3D ASCII website, community forums, and hardened backend for Project Capri (<https://project-capri.tech/>).

## Frontend Files (GitHub Pages)

- `index.html` -- 3D ASCII rose entry animation, Arasaka login override, multi-cursor build, and Capri overview
- `forums.html` / `forums.js` -- community discussion board moderated by Moderator Bot Capri
- `profile.html` / `profile.js` -- public profile viewer, bio/avatar/banner editor, and TOTP 2FA settings
- `api.js` -- configurable API/CSRF/WebSocket ticket client (zero hardcoded endpoints)
- `sketch.js` -- p5.js 3D ASCII rose, petal burst, starfield, and Arasaka override flow
- `builder.js` -- collaborative multi-cursor live portfolio assembly animation and p5 CDN fallback
- `cookies.js` -- cookie notice, preference persistence, and session navigation state
- `style.css` -- black-and-crimson ASCII terminal theme
- `privacy.html` / `terms.html` / `404.html` -- legal pages and fallback

## Backend & Infrastructure (`server/`, `infra/`, `docker-compose.yml`)

- `infra/nginx.conf` -- Nginx reverse proxy, `least_conn` load balancer, API gateway rate limiting, HTTP/2 rapid-reset & smuggling mitigations, strict cache-poisoning prevention, trusted-proxy IP extraction
- `server/sql/schema.sql` -- PostgreSQL schema with Row-Level Security (`ENABLE ROW LEVEL SECURITY`) and `WITH (security_invoker = true)` views
- `server/src/` -- Node.js API with scrypt password hashing + timing-safe checks, AES-256-GCM TOTP 2FA anti-replay, HS256-pinned JWT, prototype-pollution/XXE/ReDoS/SSTI guards, EXIF-stripping raster upload validator, WebSocket origin + one-time ticket auth, and Moderator Bot Capri (`server/src/moderation/capriMod.js`)

## Local Backend Quickstart

1. Copy `.env.example` to `.env` and populate strong CSPRNG secrets (`JWT_SECRET`, `ENCRYPTION_KEY`, DB/Redis passwords).
2. Run `docker compose up --build` (Nginx gateway listens on `:8080`, load-balancing across `api-1` and `api-2`).
3. Run security & moderation tests with `npm --prefix server test`.
