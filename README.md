# Manifest Manager (Cloudflare Workers + D1 Edition)

A complete, production-ready multi-user image & quote JSON manifest manager built with:
- **Frontend:** HTML5, CSS3, Modular JavaScript (deployable to GitHub Pages)
- **Backend:** Cloudflare Workers
- **Database:** Cloudflare D1 (SQLite)
- **Authentication:** Custom Argon2id password hashing + HttpOnly session cookies + session revocation + password reset workflow
- **Image Hosting:** Cloudinary Upload Widget
- **Manifest Storage & Hosting:** GitHub REST API + GitHub Pages

## Quick Deployment Guide

### 1. Create & Migrate Cloudflare D1
```bash
cd worker
npm install
npx wrangler d1 create manifest-manager-db
# Paste the returned database_id into worker/wrangler.toml
npx wrangler d1 execute manifest-manager-db --remote --file=./migrations/0001_init.sql
```

### 2. Set Worker Secrets
```bash
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put GITHUB_OWNER
npx wrangler secret put GITHUB_REPO
npx wrangler secret put GITHUB_BRANCH
npx wrangler secret put ALLOWED_ORIGIN
```
Set `ALLOWED_ORIGIN` to your exact GitHub Pages origin (e.g., `https://yourusername.github.io`).

### 3. Deploy the Worker
```bash
npx wrangler deploy
```

### 4. Configure & Deploy Frontend
1. Edit `frontend/js/config.js` with your deployed Worker URL, Cloudinary cloud name & unsigned upload preset, and GitHub Pages base URL.
2. Push the repository to GitHub and enable **GitHub Pages** for your `frontend/` directory (or copy `frontend/*` to your Pages branch).
