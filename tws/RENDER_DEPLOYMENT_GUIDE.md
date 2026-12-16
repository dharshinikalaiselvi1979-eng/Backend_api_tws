# Trader WorkStation (TWS) — Render Deployment Guide

This guide covers deploying the existing TWS Node.js backend (`tws/server.js`) and Partner API to **Render** with persistent disk storage, real HTTPS, and zero secrets stored in Git.

---

## 1. Render Service Settings

Connect your GitHub repository (`trader-workstation-store-v3`) in Render as a **Web Service** (or use **New → Blueprint** with [render.yaml](file:///c:/Users/Dharshini%20K%20M/Downloads/trader-workstation-store-v3/render.yaml) at the repository root):

| Setting | Exact Value |
| --- | --- |
| **Runtime / Environment** | `Node` (`>= 18` per `tws/package.json`) |
| **Root Directory** | `tws` |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` *(runs `node server.js`)* |
| **Health Check Path** | `/healthz` |
| **Server Bind Address** | `0.0.0.0` on Render's assigned `PORT` (`HOST=0.0.0.0`) |
| **Plan Requirement** | **Starter (paid)** or above *(required because Render Free plan does not support Persistent Disks)* |

---

## 2. Persistent Disk Configuration

To preserve `store.json`, `partner-keys.json`, `partner-audit.json`, email logs, OAuth state, and product downloads across deploys and restarts:

* **Add a Render Disk:**
  * **Name:** `tws-persistent-data`
  * **Mount Path:** `/var/data`
  * **Size:** `1 GB` (or larger depending on real product ZIP/PDF sizes)
* **Set Directory Environment Variables:**
  * `DATA_DIR=/var/data/data` *(stores `store.json`, `partner-keys.json`, `partner-audit.json`, `email-sent-log.json`, `catalog.json`, `live-stream.json`, `youtube-oauth.json`, `nathan-token.txt`, `refund-proofs/`)*
  * `DL_DIR=/var/data/downloads` *(stores real product `.zip` / `.pdf` / `.xlsx` packages or per-order `order-<id>.zip`)*

---

## 3. Environment Variables to Enter in Render

**Never commit `.env` or secret values to Git.** Enter these in Render's **Environment → Environment Variables** panel (replacing `<your-service>` with your Render domain, e.g. `https://trader-workstation-store.onrender.com`):

### Core & URLs
* `NODE_ENV=production`
* `HOST=0.0.0.0`
* `DATA_DIR=/var/data/data`
* `DL_DIR=/var/data/downloads`
* `BASE_URL=https://<your-service>.onrender.com`
* `SITE_URL=https://<your-service>.onrender.com`
* `PUBLIC_SITE_URL=https://<your-service>.onrender.com`
* `REFUND_DAYS=10`
* `PARTNER_RATE_LIMIT_PER_HOUR=120`

### Auth & Tokens *(copy from your secure local `.env` — never paste into Git)*
* `ADMIN_TOKEN=<your_production_admin_token>`
* `NATHAN_TOKEN=<your_production_nathan_token>` *(set explicitly in Render so it does not regenerate on a fresh disk)*
* `GOOGLE_CLIENT_ID=<your_google_signin_client_id>`

### Stripe *(copy live keys from `.env`)*
* `STRIPE_PUBLISHABLE_KEY=<your_pk_live_key>`
* `STRIPE_SECRET_KEY=<your_sk_live_key>`
* `STRIPE_WEBHOOK_SECRET=<your_render_webhook_signing_secret>` *(create a new webhook endpoint in Stripe Dashboard pointing to `https://<your-service>.onrender.com/api/webhook`)*

### Email (SMTP)
* `DRY_RUN=false`
* `SMTP_HOST=smtp.gmail.com`
* `SMTP_PORT=587`
* `SMTP_SECURE=false`
* `SMTP_USER=<your_smtp_email>`
* `SMTP_PASS=<your_16_char_gmail_app_password>`
* `MAIL_FROM=<your_sender_header>`
* `ADMIN_EMAIL=<your_admin_alert_email>`
* `NATHAN_EMAIL=<optional_nathan_alert_email>`

### YouTube OAuth
* `YOUTUBE_CLIENT_ID=<your_youtube_oauth_client_id>`
* `YOUTUBE_CLIENT_SECRET=<your_youtube_oauth_client_secret>`
* `YOUTUBE_REDIRECT_URI=https://<your-service>.onrender.com/api/youtube/callback` *(add this exact URI to Google Cloud Console → Authorized redirect URIs)*

### Demo Flags to Review Before Live Customer Traffic
* **`OVERRIDE_PRICE_USD=1` (currently in local `.env`):** **Do NOT add this in Render** if you want real product prices (`$29–$52`). Only set it temporarily if intentionally running a `$1.00` live demo.
* **`DEFAULT_PACK_FILE=./downloads-test/order-flow-mastery.zip` (currently in local `.env`):** **Do NOT add this for real production customers** once you upload your real product files into `/var/data/downloads`. *(If temporarily running a demo with one shared ZIP on Render, upload that ZIP into `/var/data/downloads/default-pack.zip` instead of relying on `downloads-test/`.)*
* **`MONGO_URI` (in local `.env`):** **Not needed** — TWS does not use MongoDB.

---

## 4. Copying Preserved Data & Product Files to Render Persistent Disk

Before deploying real traffic, upload your backed-up JSON data and product packages into `/var/data` using the **Render Shell** (only once when initializing the new disk):

1. Open your Render Service → **Shell** tab.
2. Create directories on the mounted disk:
   ```bash
   mkdir -p /var/data/data /var/data/downloads
   ```
3. Copy your preserved files from your local backup folder (`backups/prod-data-backup-...`) into `/var/data/data`:
   * `store.json` (preserves your `29` existing orders, `7` users, and all records)
   * `partner-keys.json` (preserves your co-developer's already-issued hashed key `pk_a8912d966de5`, or generate a new one in **Admin → Partner API** after deploy)
   * `partner-audit.json`
   * `youtube-oauth.json`, `live-stream.json`, `catalog.json`
4. Upload real product files (`order-flow-mastery.zip`, `technical-analysis-blueprint.pdf`, etc.) into `/var/data/downloads/`.

---

## 5. Post-Deploy Verification Checklist

1. **Health Check:** `GET https://<your-service>.onrender.com/healthz` returns `{"ok":true}` (`200`).
2. **Partner API HTTPS Check:**
   * `GET https://<your-service>.onrender.com/api/partner/customers` with `Authorization: Bearer <API_KEY>` returns `200` and `"environment": "production"`.
   * `POST https://<your-service>.onrender.com/api/partner/customers` returns `405`.
   * Unauthenticated request returns `401`.
3. **Admin Dashboard:** Open `https://<your-service>.onrender.com/admin.html#partner`, sign in with `ADMIN_TOKEN`, and confirm your issued Partner API key shows as `Active`.
4. **Co-Developer Base URL:** Give your co-developer `https://<your-service>.onrender.com` as the base URL alongside [CO_DEVELOPER_API_GUIDE.md](file:///c:/Users/Dharshini%20K%20M/Downloads/trader-workstation-store-v3/tws/CO_DEVELOPER_API_GUIDE.md).
