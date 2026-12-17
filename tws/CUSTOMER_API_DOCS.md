# Trader WorkStation (TWS) — Customer API Documentation

## 1. Base URL & Authentication Overview

- **Production Base URL:** `https://backend-api-tws-twva.onrender.com`
- **Authentication Scheme:** Short-lived customer HMAC-signed Bearer access tokens (`tws_ca_...`) paired with rotating opaque refresh tokens (`tws_cr_...`).
- **Content-Type:** `application/json`
- **Password Setup Prerequisite (Google Sign-In Customers):** Customers who sign in via Google on `/dashboard.html` can set or update their API login password in the **Set an account password** panel (which calls `POST /api/auth/set-password` authenticated with their browser `tws_session` cookie). Passwords must be 8–128 characters.

> **Important:** Customer Bearer tokens (`tws_ca_...`) are strictly separate from Partner API keys (`tws_live_...`) and Admin/Nathan dashboard tokens. Partner keys will be rejected (`401`) on customer routes, and customer tokens cannot access `/api/partner/*` or `/api/admin/*`.

---

## 2. Endpoints

### 2.1 Login — `POST /api/auth/login`

Authenticate a TWS customer with email and password and issue a Bearer access token + refresh token.

- **Method & Path:** `POST /api/auth/login`
- **Headers:** `Content-Type: application/json`

**Request Body:**
```json
{
  "login": "trader@example.com",
  "password": "ExampleStrongPassword123!"
}
```
*(The server also accepts `"email"` as a fallback alias for `"login"`.)*

**Success Response (`200 OK`):**
```json
{
  "accessToken": "tws_ca_<encoded_payload>.<hmac_signature>",
  "refreshToken": "tws_cr_<session_id>.<random_secret>",
  "tokenType": "Bearer",
  "expiresIn": 900
}
```

**Error Responses:**
- `400 Bad Request` — Missing `login` or `password`:
  ```json
  { "error": "Login email and password are required." }
  ```
- `401 Unauthorized` — Invalid email/password or customer has not set a password yet:
  ```json
  { "error": "Invalid login or password." }
  ```
- `403 Forbidden` — Concurrent session limit reached (`activeSessions >= allowedActiveSessions`):
  ```json
  {
    "error": "Active session limit reached. Log out from an active session before signing in again.",
    "code": "SESSION_LIMIT_EXCEEDED",
    "activeSessions": 1,
    "allowedActiveSessions": 1
  }
  ```
- `429 Too Many Requests` — Rate limit exceeded (`Too many login attempts...`).

---

### 2.2 Refresh Token Rotation — `POST /api/auth/refresh`

Exchange an active refresh token for a new `accessToken` and a rotated `refreshToken`. Reusing a previously rotated or revoked refresh token immediately revokes the entire session.

- **Method & Path:** `POST /api/auth/refresh`
- **Headers:** `Content-Type: application/json`

**Request Body:**
```json
{
  "refreshToken": "tws_cr_<session_id>.<random_secret>"
}
```

**Success Response (`200 OK`):**
```json
{
  "accessToken": "tws_ca_<new_encoded_payload>.<new_signature>",
  "refreshToken": "tws_cr_<session_id>.<new_random_secret>",
  "tokenType": "Bearer",
  "expiresIn": 900
}
```

**Error Responses:**
- `401 Unauthorized` — Missing, malformed, expired, revoked, or replayed refresh token:
  ```json
  { "error": "Refresh token has already been used or revoked." }
  ```
- `429 Too Many Requests` — Too many refresh attempts.

---

### 2.3 Logout / Session Revocation — `POST /api/auth/token-logout`

Revoke the current customer session so `accessToken` and `refreshToken` stop working and a concurrent session slot is freed.

- **Method & Path:** `POST /api/auth/token-logout`
- **Authentication:** `Authorization: Bearer <accessToken>` **or** JSON `{ "refreshToken": "tws_cr_..." }`

**Success Response (`200 OK`):**
```json
{ "ok": true }
```

**Error Response:**
- `401 Unauthorized` — Missing or invalid token.

---

### 2.4 Get Authenticated Customer Information — `GET /api/user-information`

Return only the authenticated customer's own profile details. Password hashes and other customers' records are never exposed.

- **Method & Path:** `GET /api/user-information`
- **Headers:**
  - `Authorization: Bearer <accessToken>`

**Success Response (`200 OK`):**
```json
{
  "id": 101,
  "name": "Jordan Trader",
  "email": "trader@example.com",
  "picture": "https://example.com/avatar.png",
  "hasPassword": true,
  "createdAt": "2026-11-10T14:22:00.000Z",
  "lastLogin": "2026-12-17T09:15:00.000Z"
}
```

**Error Response:**
- `401 Unauthorized` — Missing, expired, revoked, or invalid Bearer access token:
  ```json
  { "error": "Unauthorized. Valid customer Bearer access token required." }
  ```

---

### 2.5 List Purchased Indicators — `GET /api/indicators`

Return all indicators/products purchased by the authenticated customer.

- **Method & Path:** `GET /api/indicators`
- **Headers:**
  - `Authorization: Bearer <accessToken>`

**Success Response (`200 OK`):**
```json
[
  {
    "indicator": "order-flow-mastery",
    "productId": "order-flow-mastery",
    "alias": "vwap-pro",
    "name": "Institutional Order Flow Mastery",
    "ActiveTill": 1800177300,
    "isActive": true,
    "activeSessions": 1,
    "allowedActiveSessions": 1,
    "subscription_from_date": "2026-12-17T09:15:00.000Z",
    "subscription_to_date": "2027-01-17T09:15:00.000Z"
  },
  {
    "indicator": "risk-management-playbook",
    "productId": "risk-management-playbook",
    "alias": "vt-market-profile",
    "name": "Risk Management Playbook",
    "ActiveTill": 1738368000,
    "isActive": false,
    "activeSessions": 1,
    "allowedActiveSessions": 1,
    "subscription_from_date": "2025-01-01T00:00:00.000Z",
    "subscription_to_date": "2025-02-01T00:00:00.000Z"
  }
]
```

**Error Response:**
- `401 Unauthorized` — Missing, expired, revoked, or invalid Bearer access token.

---

### 2.6 Get Individual Purchased Indicator — `GET /api/indicator?indicator=<identifier>`

Validate ownership of a single indicator/product for the authenticated customer and return detailed subscription status. Matches against `product.indicator` (when configured), `product.id`, or `product.alias`.

- **Method & Path:** `GET /api/indicator?indicator=order-flow-mastery`
- **Headers:**
  - `Authorization: Bearer <accessToken>`

**Success Response (`200 OK`):**
```json
{
  "indicator": "order-flow-mastery",
  "productId": "order-flow-mastery",
  "alias": "vwap-pro",
  "name": "Institutional Order Flow Mastery",
  "subscription_from_date": "2026-12-17T09:15:00.000Z",
  "subscription_to_date": "2027-01-17T09:15:00.000Z",
  "ActiveTill": 1800177300,
  "isActive": true,
  "activeSessions": 1,
  "allowedActiveSessions": 1,
  "paymentStatus": "paid",
  "accessStatus": "active",
  "quantity": 1,
  "orderId": 501
}
```

**Error Responses:**
- `400 Bad Request` — Missing `indicator` query parameter:
  ```json
  { "error": "Missing indicator parameter." }
  ```
- `401 Unauthorized` — Missing, expired, revoked, or invalid Bearer access token.
- `403 Forbidden` — Authenticated customer does not own the requested indicator (or requested an unmapped/another customer's indicator):
  ```json
  { "error": "You do not own an active or purchased subscription for this indicator." }
  ```

---

## 3. Token Lifecycle, Subscription Dates & Session Tracking

### 3.1 Token Expiry & Refresh Behaviour
- `accessToken` lifetime (`expiresIn`): **`900` seconds (15 minutes)** in production.
- `refreshToken` lifetime: **30 days** (`revoked_at IS NULL AND refresh_expires_at > NOW()`).
- When `accessToken` expires, `GET /api/user-information`, `GET /api/indicators`, and `GET /api/indicator` reject requests with `401`. Call `POST /api/auth/refresh` with the latest `refreshToken` to rotate tokens.
- Rotating a refresh token invalidates the previous `accessToken` (`access_jti` changes) and previous `refreshToken`. Replaying an older `refreshToken` returns `401` and revokes the session.

### 3.2 Subscription Duration & Timestamp Format
- **Rule:** `subscription duration (calendar months in UTC) = purchased product quantity` (Qty `1` = 1 month, Qty `2` = 2 months, Qty `3` = 3 months; month-end days clamp cleanly, e.g. Jan 31 + 1 month -> Feb 28/29).
- **Start Date (`subscription_from_date`):** ISO-8601 UTC timestamp of verified Stripe payment confirmation (`paid_at`). Retried webhooks do not reset existing subscription dates.
- **End Date (`subscription_to_date` & `ActiveTill`):**
  - `subscription_to_date`: ISO-8601 UTC string.
  - `ActiveTill`: **Unix timestamp in integer seconds** (`Math.floor(Date.parse(subscription_to_date) / 1000)`), or `null` on historical orders without payment dates.
- **Inactive States (`isActive: false`):**
  - Expired subscriptions (`now >= subscription_to_date`, `accessStatus: "expired"`).
  - Refunded orders (`paymentStatus: "refunded"`, `accessStatus: "refunded"`).
  - Failed or unpaid orders never activate subscriptions and are excluded.

### 3.3 Session Counting (`activeSessions` & `allowedActiveSessions`)
- **`activeSessions`:** Tracked **globally per customer (`user_id`)** across active rows in `customer_sessions` (`revoked_at IS NULL AND refresh_expires_at > NOW()`), **not** tracked per individual indicator.
- **`allowedActiveSessions`:** Resolved from product configuration (`product.allowedActiveSessions >= 1`, defaulting to `1`; **never derived from purchased quantity**). During `POST /api/auth/login`, the enforced cap is the highest `allowedActiveSessions` among the customer's active indicators (minimum `1`).

---

## 4. Supported Indicator Identifiers

The authoritative product catalog (`tws/products.json` + Stripe catalog sync) defines these 8 product IDs and aliases accepted by `GET /api/indicator?indicator=...`:

| Product `id` (primary `indicator`) | Configured `alias` | Product Name |
| --- | --- | --- |
| `order-flow-mastery` | `vwap-pro` | Institutional Order Flow Mastery |
| `technical-analysis-blueprint` | `momentum-heatmap` | Technical Analysis Blueprint |
| `trader-psychology-discipline` | `pivot-levels` | Trader Psychology & Discipline |
| `risk-management-playbook` | `vt-market-profile` | Risk Management Playbook |
| `crypto-market-structure` | `vt-zero-lag-ma` | Crypto Market Structure Guide |
| `forex-fundamentals-macro` | `vwap-anchored-strategy` | Forex Fundamentals & Macro Trading |
| `scalping-day-trading` | `trend-flow` | Scalping & Day Trading Tactics |
| `swing-trading-masterclass` | `range-scalper` | Swing Trading Masterclass |

> **Note on `"3Box"`:** `"3Box"` is **not** present in `tws/products.json` or synced Stripe metadata, so no mapping was invented. Once the exact `product.id` (or Stripe Product metadata `indicator: "3Box"`) is supplied by the store owner, `GET /api/indicator?indicator=3Box` will resolve it automatically.
