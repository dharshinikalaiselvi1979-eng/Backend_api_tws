# Trader WorkStation (TWS) — Render Free + Neon PostgreSQL Deployment Guide

This guide covers deploying the TWS Node.js backend (`tws/server.js`) to **Render Free** using **Neon PostgreSQL Free** for persistent storage, **Resend HTTPS** for email delivery, and your private GitHub repository (`Backend_api_tws`) with zero secrets committed to Git.

---

## 1. Render Service Settings

Connect `dharshinikalaiselvi1979-eng/Backend_api_tws` (Private) in Render as a **Web Service** (or **New → Blueprint** using [render.yaml](file:///c:/Users/Dharshini%20K%20M/Downloads/trader-workstation-store-v3/render.yaml)):

| Setting | Exact Value |
| --- | --- |
| **Runtime / Environment** | `Node` (`>= 18` per `tws/package.json`) |
| **Plan** | `Free` *(persistent data lives in Neon PostgreSQL; no Render disk required)* |
| **Root Directory** | `tws` |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` *(runs `node server.js`)* |
| **Health Check Path** | `/healthz` *(runs `SELECT 1` in `STORAGE_MODE=postgres` and returns `{"ok":true,"mode":"postgres"}`)* |
| **Server Bind Address** | `0.0.0.0` on Render's assigned `PORT` (`HOST=0.0.0.0`) |

---

## 2. Database & Persistent Storage (Neon PostgreSQL Free)

Because **Render Free** uses an ephemeral filesystem (wiped on redeploy or ~15-minute idle spin-down), **do NOT configure `DATA_DIR=/var/data/...` or a Render Disk**. Instead:

1. Set **`STORAGE_MODE=postgres`**.
2. Set **`DATABASE_URL`** to your **Neon Pooled** URI (hostname includes `-pooler.`, ends with `?sslmode=require`). Runtime `pg.Pool` is tuned for Render Free (`max: 5`, `idleTimeoutMillis: 20000`, `connectionTimeoutMillis: 15000`, verified TLS).
3. Set **`DIRECT_URL`** to your **Neon Direct** URI (no `-pooler.`, ends with `?sslmode=require`).
4. Confirm your Neon migration (`node scripts/migrate-json-to-pg.js --env=.env --verify-only`) already passed with exact parity (`7` users, `29` orders, `1` Partner key, YouTube OAuth, email logs, etc.).

### Ephemeral Disk & Binary Product Files (`downloads/`, `refund-proofs/`, `uploads/`)
* **Refund Proof PDFs (`<= 5 MB`) & Strategy Uploads (`<= 25 MB`, `PG_MAX_FILE_MB=25`):** Stored automatically in PostgreSQL `stored_files` (`BYTEA`) — survives restarts and redeploys.
* **Product Downloads (`downloads/`):**
  * Small product `.zip`/`.pdf`/`.xlsx` files (`<= 25 MB` each, total well within Neon's `1 GB` free cap) should be loaded into Neon `stored_files` (`dl:<product-id>.zip` or `dl:default-pack.zip`).
  * Large product packages or video courses (`> 25 MB` or large total size) should be hosted in **Cloudflare R2 Free** (`10 GB` storage, zero egress fees) rather than Neon `BYTEA`.
  * *(If temporarily running a demo with the `79 KB` dummy ZIP before real packs are uploaded, you may set `DEFAULT_PACK_FILE=./fixtures/dummy-pack.zip` or store it in `stored_files` under `dl:default-pack.zip`.)*

---

## 3. Environment Variables to Enter in Render

**Never commit `.env` or secret values to Git.** Enter these in Render → **Environment → Environment Variables** (`<your-service>` = your Render service subdomain):

### Core, URLs & PostgreSQL
* `NODE_ENV=production`
* `HOST=0.0.0.0`
* `STORAGE_MODE=postgres`
* `DATABASE_URL=<neon_pooled_connection_string_with_-pooler>`
* `DIRECT_URL=<neon_direct_connection_string>`
* `PG_MAX_FILE_MB=25`
* `BASE_URL=https://<your-service>.onrender.com`
* `SITE_URL=https://<your-service>.onrender.com`
* `PUBLIC_SITE_URL=https://<your-service>.onrender.com`
* `REFUND_DAYS=10`
* `PARTNER_RATE_LIMIT_PER_HOUR=120`

### Auth & Tokens *(MUST be set explicitly on Render Free so restarts never regenerate tokens)*
* `ADMIN_TOKEN=<your_production_admin_token>`
* `NATHAN_TOKEN=<your_production_nathan_token>`
* `GOOGLE_CLIENT_ID=<your_google_signin_client_id>` *(add `https://<your-service>.onrender.com` to Google OAuth Authorized JavaScript origins)*

### Stripe
* `STRIPE_PUBLISHABLE_KEY=<your_pk_live_or_pk_test_key>`
* `STRIPE_SECRET_KEY=<your_sk_live_or_sk_test_key>`
* `STRIPE_WEBHOOK_SECRET=<your_render_webhook_signing_secret>` *(Stripe Dashboard → Developers → Webhooks → `https://<your-service>.onrender.com/api/webhook`)*

### HTTPS Email Delivery (Render Free Compatible)
* `DRY_RUN=false`
* `RESEND_API_KEY=<your_resend_api_key>` *(uses HTTPS port `443` and sends ZIP attachments via base64)*
* `MAIL_FROM=<your_verified_sender_header>` *(requires a verified domain in Resend to deliver to arbitrary customers)*
* `MAIL_REPLY_TO=<your_reply_to_email>`
* `ADMIN_EMAIL=<your_admin_alert_email>`
* `NATHAN_EMAIL=<optional_nathan_alert_email>`
* **IMPORTANT:** Do **NOT** set `SMTP_HOST`, `SMTP_USER`, or `SMTP_PASS` on Render Free — if `SMTP_HOST` is present, TWS prefers SMTP over Resend HTTPS, and Render Free restricts outbound SMTP ports.

### YouTube OAuth
* `YOUTUBE_CLIENT_ID=<your_youtube_oauth_client_id>`
* `YOUTUBE_CLIENT_SECRET=<your_youtube_oauth_client_secret>`
* `YOUTUBE_REDIRECT_URI=https://<your-service>.onrender.com/api/youtube/callback` *(add this exact URI to Google Cloud Console → Authorized redirect URIs)*

### Demo Flags to Review Before Live Customer Traffic
* **`OVERRIDE_PRICE_USD=1` (in local `.env`):** **Omit** in Render for real product pricing (`$29–$52`). Only set temporarily if running an intentional `$1.00` test.
* **`DEFAULT_PACK_FILE`:** Omit once genuine product packs are stored in `stored_files` / R2.
* **`MONGO_URI`, `ADMIN_PASSWORD`, `MAIL_USER`, `MAIL_PASS`:** Unused by TWS — do **not** add to Render.

---

## 4. Render Free Operational Notes
* **15-Minute Idle Spin-Down:** Render Free suspends after 15 minutes with no HTTP traffic (~30–60s cold wake on the next request). Co-developer Partner API clients should use a `60s` request timeout.
* **Background Timers While Asleep:** YouTube 25-second broadcast polling and live-session reminder ticks pause while the container is asleep and resume immediately upon incoming requests.

---

## 5. Post-Deploy Verification Checklist

1. **Health Check:** `GET https://<your-service>.onrender.com/healthz` returns `200` with `{"ok":true,"mode":"postgres"}`.
2. **Data Integrity:** Open `https://<your-service>.onrender.com/admin.html` (`ADMIN_TOKEN`) and confirm all `29` orders, `7` users, and YouTube connected channel appear from Neon.
3. **Partner API HTTPS Check:**
   * `GET https://<your-service>.onrender.com/api/partner/customers` with `Authorization: Bearer <API_KEY>` returns `200` (`"environment":"production"`, `"total":29`).
   * `POST https://<your-service>.onrender.com/api/partner/customers` returns `405`.
   * Unauthenticated request returns `401`.
4. **Google Sign-In & Live Sessions:** Confirm Sign-In works on the Render domain and YouTube status shows connected channel.
5. **Email & Stripe Webhook:** Trigger one small verified test event and confirm Stripe webhook returns `200` and Resend delivers email cleanly.
