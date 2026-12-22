# Trader WorkStation (TWS) – Real-World Testing Checklist & Readiness Report

- **Production URL:** `https://backend-api-tws-twva.onrender.com`
- **GitHub Repository:** `dharshinikalaiselvi1979-eng/Backend_api_tws` (`main`)
- **Render Service:** `trader-workstation-store` (`STORAGE_MODE=postgres`, Neon PostgreSQL)
- **Protected Plans Hash (`/subscriptions.html`):** SHA-256 `A7CA8E2EE259766CA80D83810824BD99F37E660EEDBA251AFF96964E2441C06C`

> **Safety Notice:** Automated tests below use isolated temporary directories (`os.tmpdir()`), mocked Stripe HTTP servers, local loopback SMTP servers (`smtp-server`), and synthetic `@example.com` test accounts. **No real customer charges, real customer emails, or public livestreams are executed by automated tests.** Real-service manual tests marked `NOT TESTED` require your explicit sign-off before execution.

---

## Status Summary (Automated vs Manual Real-Service)

| Area | Automated Verification | Live / Manual Real-Service Status | Notes |
| --- | --- | --- | --- |
| Contact / Get in Touch page (`/contact.html`) | **PASS** | **PASS** | Clickable `mailto:nvallinger@traderworkstation.com`, placeholder address removed, readable Day & Night |
| Customer Dashboard (`/dashboard.html`) | **PASS** | **PASS** | Black + Purple + Electric Blue gradients, KPI numbers, pill tabs, Day/Night parity, zero overflow |
| Protected Plans Page (`/subscriptions.html`) | **PASS** | **PASS** | SHA-256 verified unchanged before & after edits |
| Order placement, tracking, logout/login, subscriptions | **PASS** | **NOT TESTED** (live payment) | Verified end-to-end across HTTP + mocked `pg-store`; awaiting approved live $1/real test order |
| Stripe checkout, webhooks & refunds | **PASS** (mock Stripe) | **NOT TESTED** (live charge/refund) | Signature checks, idempotency, `checkout.session.expired`, refund deactivation verified offline |
| OBS + YouTube Live (`/live.html`) | **PASS** (mock YouTube API) | **NOT TESTED** (live OBS stream) | Neon shows `youtube_oauth` connected to channel `Trader Workstation`; last test stream ended 2026-12-15 |
| Email delivery (`DRY_RUN`, receipts, ZIP pack, failures) | **PASS** (mock SMTP & Resend test) | **NOT TESTED** (real inbox on Render) | `render.yaml` uses `RESEND_API_KEY` (SMTP blocked on Render Free); awaiting manual test send |
| Product downloads & pack mapping | **PASS** (local fallback ZIP) | **FAIL / GAP ON RENDER** (`stored_files: []`) | See Section 5: Render ephemeral disk + empty `stored_files` triggers `*-readme.txt` fallback until packs are uploaded |

---

## Exact Verified Commands (`cd tws`)

### 1. Run All Automated Test Suites
```powershell
# All 15 suites (14 original suites + preprod_readiness_test.js):
npm run test:all
```

Original 14 suites individually:
```powershell
node test/e2e.js
node test/pack-zip-check.js
node patch/cookie_notice_test.js
node patch/customer_api_test.js
node patch/customer_id_dashboards_test.js
node patch/customer_id_email_audit_test.js
node patch/db_foundation_test.js
node patch/invitations_test.js
node patch/migrate_script_test.js
node patch/partner_api_test.js
node patch/pg_store_adapter_test.js
node patch/shared_default_zip_test.js
node patch/subscription_dates_test.js
node patch/youtube_oauth_test.js
```

### 2. Targeted Readiness Suites & Scripts
- **Pre-production readiness suite (Stripe webhooks, orders, logout/login, email failures, packs, live states):**
  ```powershell
  npm run test:preprod
  ```
- **Stripe configuration & readiness (non-charging):**
  ```powershell
  npm run check:stripe
  npm run check:test
  ```
  *(Note: `stripe-check.js` creates one $1.00 Checkout Session and immediately calls `sessions.expire()` — zero card charge, zero customer data touched. Do not run `check:stripe` until ready to check the `.env` Stripe key against `api.stripe.com`.)*
- **Order & subscription regression tests:**
  ```powershell
  npm run test:orders
  npm test
  ```
- **Customer Bearer API tests (`POST /api/auth/login`, `/api/user-information`, `/api/indicators`, `/api/indicator`):**
  ```powershell
  npm run test:customer-api
  ```
- **Email template / DRY_RUN / mock SMTP tests:**
  ```powershell
  npm run test:email
  node test-send.js --preview
  ```
- **Live stream & YouTube OAuth tests:**
  ```powershell
  npm run test:live
  ```
- **Product ZIP & fallback tests:**
  ```powershell
  npm run test:packs
  ```

### 3. Live Production Smoke Checks (Read-Only, Non-Charging)
```powershell
# 1. Health check (expect HTTP 200 {"ok":true,"mode":"postgres"})
curl https://backend-api-tws-twva.onrender.com/healthz

# 2. Public products catalog (expect 9 Stripe-synced products at real USD prices)
curl https://backend-api-tws-twva.onrender.com/api/products

# 3. Stripe readiness & webhook configuration without charging (requires ADMIN_TOKEN)
curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://backend-api-tws-twva.onrender.com/api/admin/stripe

# 4. Application email readiness / outbox history without sending real email
curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://backend-api-tws-twva.onrender.com/api/admin/outbox
curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://backend-api-tws-twva.onrender.com/api/admin/invitations

# 5. Live page & YouTube OAuth connection status
curl https://backend-api-tws-twva.onrender.com/api/live/status
curl https://backend-api-tws-twva.onrender.com/api/live/stream
curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://backend-api-tws-twva.onrender.com/api/youtube/status
```

---

## Required Environment Variables (NAMES ONLY – Never Expose Values)

- **Core / Storage:** `NODE_ENV`, `HOST`, `PORT`, `STORAGE_MODE`, `DATABASE_URL`, `DIRECT_URL`, `BASE_URL`, `SITE_URL`, `PUBLIC_SITE_URL`, `PG_MAX_FILE_MB`
- **Auth & Security:** `ADMIN_TOKEN`, `NATHAN_TOKEN`, `CUSTOMER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`
- **Stripe:** `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_INDIA_EXPORT` (if Indian Stripe export rules apply), `STRIPE_CATALOG`, `OVERRIDE_PRICE_USD` (keep unset or `0` in real pricing; set temporarily to `1` only for approved $1 live test)
- **Email:** `RESEND_API_KEY` (required on Render Free; do **not** set `SMTP_HOST` on Render Free), `MAIL_FROM`, `MAIL_REPLY_TO`, `DRY_RUN` (`false` for live emails, `true` to block sending), `ADMIN_EMAIL`, `NATHAN_EMAIL`; *(local dev only: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`)*
- **YouTube / Live:** `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI`, `YOUTUBE_AUTO_POLL`, *(optional Mux: `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_KEY_PRIVATE`, `LIVE_TOKEN_HOURS`)*
- **Packs & Extras:** `DEFAULT_PACK_FILE` (local fallback path; on Render upload packs into Neon `stored_files`), `REFUND_DAYS`, `PARTNER_RATE_LIMIT_PER_HOUR`, `ASSISTANT_API_KEY`, `FINNHUB_API_KEY`

---

## Safe Test Accounts & Test Data

- **Stripe Test Mode (`sk_test_...`):** Card `4242 4242 4242 4242`, any future expiry (`12/30`), CVC `424`, any ZIP. Zero real money.
- **Stripe Live Low-Value Test (Requires Explicit Owner Approval):** Your own personal card + explicit temporary `OVERRIDE_PRICE_USD=1` or single lowest-priced item (`$29.00`), immediately followed by Admin refund approval.
- **Synthetic Email Addresses (Automated Tests):** `trader@example.com`, `buyer@example.com`, `drycheck@example.com` (never send real external mail).
- **Manual Recipient (Approval Required):** Your own explicit Gmail/inbox when running `Admin > Invitations > Send` or `node test-send.js <your-test-email>`.

---

## Manual Real-World Test Procedures & Expected Results

### 1. Stripe Live Payment & Refund Testing (Approval Required)
**Pre-flight check (no charge):**
1. Open `/admin.html` -> sign in with `ADMIN_TOKEN` -> **Stripe** tab.
2. Confirm: Mode (`LIVE`), Account `charges_enabled: true`, `payouts_enabled: true`, Webhook `enabled: true` pointing to `https://backend-api-tws-twva.onrender.com/api/webhook`, and zero mismatch warnings.
3. Temporarily verify whether `OVERRIDE_PRICE_USD=1` is desired for a `$1.00` live smoke purchase (remember to remove `OVERRIDE_PRICE_USD` immediately afterward so real catalog prices resume!).

**Live Purchase Test:**
1. Sign in as a test Google account on `https://backend-api-tws-twva.onrender.com/`.
2. Open `/subscriptions.html` -> select `Technical Analysis Blueprint` (or `$1.00` if override active) -> choose `1 Month` -> **Proceed to Checkout**.
3. Complete checkout on Stripe using your approved test card.
4. **Expected Results:**
   - Redirects to `/success.html?session_id=cs_live_...`.
   - Webhook `checkout.session.completed` hits `/api/webhook` and logs HTTP `200`.
   - Order appears immediately as `paid` with a `TWSS`/`XXXX-XXXX-XXXX-XXXX` licence key and `subscriptionFromDate` = `paid_at`, `subscriptionToDate` = `+1 calendar month`.
   - Zero `TradeStation Customer ID` prompts appear.
   - Order confirmation email arrives cleanly in the test inbox.

### 2. Order Placement, Dashboards & Logout/Login Tracking
1. Open `/dashboard.html` while signed in -> **Expected:** Orders count increments, KPI cards show active subscription, **Orders** and **Subscriptions** tabs both show `Subscription From`, `Subscription To`, and remaining days.
2. Click **Open order** -> **Expected:** Order details match `/dashboard.html`.
3. Open `/admin.html` -> **Orders** and `/nathan.html` -> **Orders** -> **Expected:** Both show identical `Order ID`, customer email, product duration, and `Subscription From` / `Subscription To` dates.
4. Sign out (`/api/auth/logout`) and refresh `/dashboard.html` -> **Expected:** User orders from Google account disappear (guest view only).
5. Sign back in with the same Google account -> **Expected:** Both existing and newly placed orders reappear immediately from Neon PostgreSQL.
6. Set an account password on `/dashboard.html`, then test `POST /api/auth/login`, `GET /api/user-information`, `GET /api/indicators` (via Postman or curl) -> **Expected:** `200 OK` with accurate `ActiveTill` and `isActive: true`.

### 3. OBS and YouTube Live Testing (Private/Unlisted Only)
*Current verified Neon state: `youtube_oauth` connected to `Trader Workstation` (`UCzMOu5VtuN6Pw3rSz4BdPTg`). Never paste your OBS stream key into TWS.*
1. **Start OBS:** Open OBS Studio -> `Settings > Stream` -> Service `YouTube - RTMPS` -> verify your YouTube Studio stream key in OBS only.
2. **Connect to YouTube Live:** In **YouTube Studio > Go Live**, schedule/open a broadcast with **Visibility = Unlisted** (or **Private** while testing Studio preview before switching Unlisted for player verification). Copy nothing private publicly.
3. **Verify TWS OAuth & Detection:** Open `/admin.html` -> **Live sessions** (or `/nathan.html`) -> verify YouTube OAuth shows `Connected (Trader Workstation)` and `Auto-detect` is enabled. Start streaming in OBS so YouTube moves broadcast `lifeCycleStatus` to `live`.
4. **Verify Playback on YouTube:** Confirm video + audio play cleanly inside YouTube Studio preview.
5. **Verify Playback on TWS Live Page:** Within ~25 seconds (or click **Sync now** in Admin Live sessions), open `https://backend-api-tws-twva.onrender.com/live.html` on desktop and mobile.
   - **Expected:** Red **LIVE NOW** dot/badge displays; embedded `youtube-nocookie.com` player plays inline (`playsinline=1`); Full screen works; mobile layout has zero horizontal overflow; if YouTube pauses/OBS drops briefly, refresh recovers cleanly.
6. **Stop the Stream:** Stop streaming in OBS **and** click **End Stream** in YouTube Studio so `lifeCycleStatus` becomes `complete`.
7. **Verify Offline State:** Wait up to ~25 seconds (or refresh `/live.html`).
   - **Expected:** Badge turns **ENDED**, player is replaced by `"This session has ended"`, and no stream key or private OAuth token is exposed anywhere.

### 4. Email Sending & Delivery Testing (Render Free / Resend)
1. Confirm Render environment has `RESEND_API_KEY`, `MAIL_FROM`, and `DRY_RUN=false`, and does **not** set `SMTP_HOST` (Render Free blocks outbound SMTP).
2. In `/admin.html` -> **Invitations & Reminders**: preview templates (`welcome`, `orderPlaced`, `packSent`) and confirm zero `localhost` links.
3. Send a single test email (`welcome`) to **one explicitly approved test email address**.
4. **Expected Results:**
   - `/admin.html` -> **Emails / History** logs `status: sent`.
   - Test email arrives in inbox with clean branding, clickable links to `https://backend-api-tws-twva.onrender.com`, and `Subscription From` / `Subscription To` dates when testing order confirmation (`orderPlaced` / `packSent`).
   - Retrying without **Resend** returns `skipped` (duplicate prevention). Checking **Resend anyway** delivers cleanly.
   - Note: With local CLI (`DRY_RUN=false`), `node test-send.js you@example.com` delivers all templates over `.env` SMTP settings to that explicit test recipient.

### 5. Product Downloads & Actual Pack Mapping Audit
**Actual Inventory Observed (`2026-12-21`):**

| Product Slug | Price | `tradestation` Flag | Local `tws/downloads/` | Local Fallback (`tws/.env`) | Neon `stored_files` (Render Live) | Live Render `/download/:token/:id` Behavior |
| --- | --- | --- | --- | --- | --- | --- |
| `order-flow-mastery` | $49 | `true` | Missing (`0` files) | `downloads-test/order-flow-mastery.zip` (dummy shared ZIP) | Empty (`[]`) | Returns `order-flow-mastery-readme.txt` fallback + admin pack alert |
| `technical-analysis-blueprint` | $35 | `false` | Missing (`0` files) | `downloads-test/order-flow-mastery.zip` (via direct download only) | Empty (`[]`) | Returns `technical-analysis-blueprint-readme.txt` fallback |
| `trader-psychology-discipline` | $29 | `false` | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `trader-psychology-discipline-readme.txt` fallback |
| `risk-management-playbook` | $39 | `false` | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `risk-management-playbook-readme.txt` fallback |
| `crypto-market-structure` | $44 | `false` | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `crypto-market-structure-readme.txt` fallback |
| `forex-fundamentals-macro` | $42 | `false` | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `forex-fundamentals-macro-readme.txt` fallback |
| `scalping-day-trading` | $37 | `false` | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `scalping-day-trading-readme.txt` fallback |
| `swing-trading-masterclass` | $52 | `false` | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `swing-trading-masterclass-readme.txt` fallback |
| `institutional-order-flow-mastery` | $49 | `false` (Stripe-only item) | Missing (`0` files) | Same shared dummy ZIP locally | Empty (`[]`) | Returns `institutional-order-flow-mastery-readme.txt` fallback |

- **Key Observations:**
  1. The real per-product ZIPs do **not** exist in `tws/downloads/` or Neon `stored_files` yet (`tws/downloads-test/order-flow-mastery.zip` is the temporary dummy ZIP: 79,363 bytes containing `dummy_document.pdf`, `dummy_video.mp4`, `dummy_script.py`).
  2. Only `order-flow-mastery` has `tradestation: true`, which triggers automatic `sendPack()` ZIP attachment email on purchase; all other 8 products rely on the `/download/:token/:id` link.
  3. On Render Free (ephemeral disk + empty Neon `stored_files`), once real product ZIPs (or temporary `dl:default-pack.zip`) are uploaded into Neon `stored_files` (<= `25 MB` each per `PG_MAX_FILE_MB`), downloads immediately serve real binary files and revoke/expire cleanly with HTTP `403`.

### 6. Subscription Renewal & Refund Testing
1. **Renewal Extension:** With an active 1-month subscription in `/dashboard.html` -> **Subscriptions** tab, click **Extend** -> choose `2 Months` on `/subscriptions.html` and complete test checkout.
   - **Expected:** Existing Order 1 remains untouched; Renewal Order 2 sets `subscriptionFromDate` = Order 1's `subscriptionToDate`, and `subscriptionToDate` = `+2 calendar months` beyond that date.
2. **Customer Refund & Admin Approval:** On `/dashboard.html` -> **Refunds** tab (within `10` days `REFUND_DAYS`), submit a refund request -> in `/admin.html` -> **Orders** / **Refunds**, click **Approve & refund**.
   - **Expected:** Stripe issues refund (`re_...`), order status changes to `refunded`, `subscriptionActive` becomes `false`, `/download/:token/:id` returns HTTP `403`, `/api/indicator` returns `isActive: false`, and `Refund Processed Successfully` email arrives.
