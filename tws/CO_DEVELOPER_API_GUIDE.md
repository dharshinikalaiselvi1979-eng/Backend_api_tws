# Trader WorkStation (TWS) — Co-Developer Read-Only Partner API Guide

This guide explains how to connect to the read-only TWS Partner API to retrieve authorized customer order, product, payment status, Customer ID verification, and timestamp records from the authoritative `store.json` backend.

---

## 1. Base URL & Environments

* **Production API (reads `data/store.json`):** `http://localhost:3000` *(local testing only; **HTTPS is required** for external production requests)*
* **Isolated Demo API (reads `data-test/store.json`):** `http://localhost:3001`

Production and demo environments are strictly separated:
* Production API keys start with `tws_live_` and work **only** on production (`3000`).
* Demo API keys start with `tws_demo_` and work **only** on demo (`3001`).

---

## 2. Authentication Header Format

Send your Partner API key in the **`Authorization: Bearer <API_KEY>`** header (HTTP `GET` / `HEAD` only; write methods return `405 Method Not Allowed`, and external production requests over plain HTTP return `403`):

```text
Authorization: Bearer <YOUR_PARTNER_API_KEY>
```

**Rate limit:** Default `120` requests per hour per API key (`PARTNER_RATE_LIMIT_PER_HOUR`). Exceeding the quota returns `429 Too Many Requests`.

---

## 3. Available Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/partner/customers` | List/filter customer order records (`limit`, `offset`, `paymentStatus`, `verificationStatus`, `customerId`, `productId`, `email`). |
| `GET` | `/api/partner/customers/:orderId` | Look up one order record by numeric `orderId`. |
| `GET` | `/api/partner/products` | List available TWS products (names, IDs, categories, formats, prices, `tradestationRequired`). |

---

## 4. Example Node.js (`fetch`) Request

```javascript
const BASE_URL = 'http://localhost:3000'; // use http://localhost:3001 for isolated demo
const PARTNER_API_KEY = process.env.TWS_PARTNER_API_KEY;

async function fetchCustomers() {
  const res = await fetch(`${BASE_URL}/api/partner/customers?limit=25`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${PARTNER_API_KEY}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(`HTTP ${res.status}: ${errBody.error || res.statusText}`);
  }

  return res.json();
}

async function fetchSingleOrder(orderId) {
  const res = await fetch(`${BASE_URL}/api/partner/customers/${orderId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${PARTNER_API_KEY}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(`HTTP ${res.status}: ${errBody.error || res.statusText}`);
  }

  return res.json();
}
```

---

## 5. Example API Responses

### `GET /api/partner/customers`

```json
{
  "environment": "production",
  "total": 1,
  "count": 1,
  "limit": 50,
  "offset": 0,
  "records": [
    {
      "orderId": 42,
      "customerName": "Alex Trader",
      "customerEmail": "buyer@example.com",
      "deliveryEmail": null,
      "products": [
        {
          "id": "order-flow-mastery",
          "name": "Institutional Order Flow Mastery",
          "quantity": 1,
          "tradestationRequired": true,
          "category": "Strategy",
          "format": "PDF"
        }
      ],
      "payment": {
        "status": "paid",
        "amountCents": 4900,
        "currency": "usd",
        "createdAt": "2026-12-10T10:00:00.000Z",
        "paidAt": "2026-12-10T10:01:00.000Z"
      },
      "customerIdVerification": {
        "customerId": "11122233",
        "status": "active",
        "submittedAt": "2026-12-10T10:02:00.000Z",
        "verifiedAt": "2026-12-10T10:05:00.000Z",
        "decidedAt": "2026-12-10T10:05:00.000Z",
        "packSentAt": "2026-12-10T10:05:10.000Z",
        "downloadedAt": "2026-12-10T10:06:00.000Z"
      },
      "subscription": {
        "subscriptionFromDate": null,
        "subscriptionToDate": null,
        "timestamps": {
          "paidAt": "2026-12-10T10:01:00.000Z",
          "customerIdSubmittedAt": "2026-12-10T10:02:00.000Z",
          "verifiedAt": "2026-12-10T10:05:00.000Z",
          "decidedAt": "2026-12-10T10:05:00.000Z",
          "packSentAt": "2026-12-10T10:05:10.000Z",
          "downloadedAt": "2026-12-10T10:06:00.000Z"
        }
      }
    }
  ]
}
```

### `GET /api/partner/customers/:orderId`

Returns `{ "environment": "production", "record": { ... } }` with the same sanitized record structure above.

---

## 6. Available Fields

* **Top-level:** `orderId`, `customerName`, `customerEmail`, `deliveryEmail`, `products`, `payment`, `customerIdVerification`, `subscription`.
* **`products[]`:** `id`, `name`, `quantity`, `tradestationRequired`, `category`, `format`.
* **`payment`:** `status` (`pending` | `paid` | `expired` | `refund_requested` | `refunded`), `amountCents`, `currency`, `createdAt`, `paidAt`.
* **`customerIdVerification`:** `customerId`, `status` (`not_required` | `awaiting_id` | `pending` | `active` | `rejected` | `revoked`), `submittedAt`, `verifiedAt`, `decidedAt`, `packSentAt`, `downloadedAt`.
* **`subscription`:** `subscriptionFromDate` (`null` until duration rules are configured), `subscriptionToDate` (`null` until duration rules are configured), and `timestamps` (`paidAt`, `customerIdSubmittedAt`, `verifiedAt`, `decidedAt`, `packSentAt`, `downloadedAt`).

*Sensitive fields (admin/Nathan tokens, Stripe keys, download tokens, session IDs, licence keys, passwords, login sessions, and internal notes) are never exposed.*

---

## 7. Error Responses

| HTTP Status | Meaning | Example JSON |
| --- | --- | --- |
| `400` | Invalid order ID filter/parameter | `{"error":"Invalid order ID."}` |
| `401` | Missing or unrecognized API key | `{"error":"Invalid partner API key."}` |
| `403` | Revoked, deactivated, or wrong-environment API key | `{"error":"This partner API key has been revoked."}` |
| `404` | Order ID does not exist | `{"error":"Customer order not found."}` |
| `405` | Write attempt (`POST`/`PUT`/`PATCH`/`DELETE`) on read-only route | `{"error":"Partner API keys are strictly read-only."}` |
| `429` | Per-key rate limit exceeded | `{"error":"Rate limit exceeded. Try again later."}` |

---

## 8. Owner Guide: Managing & Revoking Partner API Keys

You can manage keys directly in the **Admin Dashboard → Partner API** tab (`http://localhost:3000/admin.html#partner`) or via `ADMIN_TOKEN` routes:

* **In Admin Dashboard:** Open **Partner API**, enter a name (e.g., `Co-developer API`), and click **Generate API Key**. The plaintext key is shown once only with a **Copy key** button. Use **Deactivate**, **Reactivate**, or **Revoke** on any issued key row.
* **List keys & recent audit logs:** `GET /api/admin/partner-keys`
* **Create new key:** `POST /api/admin/partner-keys` with JSON `{ "label": "Co-Developer Name" }` *(plaintext key is shown once)*
* **Temporarily pause (deactivate) a key:** `POST /api/admin/partner-keys/<KEY_ID>/deactivate`
* **Re-activate a paused key:** `POST /api/admin/partner-keys/<KEY_ID>/activate`
* **Permanently revoke a key:** `POST /api/admin/partner-keys/<KEY_ID>/revoke` *(cannot be re-activated)*
