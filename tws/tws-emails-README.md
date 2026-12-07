# TWS emails

Sends the customer emails (each with its card inside the email) and the live session reminders (plain text, no card).

## Set up (about 5 minutes)

1. Put this folder inside your project, next to your server code.
2. In this folder run: `npm install`
3. Copy `.env.example` to `.env` and fill in your email (SMTP) details. For Gmail, create an "App password" and use that as `SMTP_PASS`.
4. See the emails without sending anything: `node test-send.js --preview`, then open the files in the new `previews` folder in your browser.
5. Send yourself a test: set `DRY_RUN=false` in `.env`, then run `node test-send.js your@email.com`.

## Which email goes out when

Call the matching function from your website code at the moment it happens:

```js
const emails = require('./tws-emails');

// user  = { name, email }
// order = { id, product, amount: '$99.00', cardBrand: 'Visa', cardLast4: '4242', date, customerId, receiptUrl, refundDate }

emails.sendWelcome(user);                     // first time they sign in with their email
emails.sendSignedIn(user, { time, device, location }); // signed in from a new device
emails.sendOrderPlaced(user, order);          // order placed
emails.sendPaymentReceived(user, order);      // Stripe payment confirmed (e.g. in your Stripe webhook)
emails.sendCustomerIdEntered(user, order);    // customer submitted their Customer ID
emails.sendCustomerIdVerified(user, order);   // you clicked Verify
emails.sendPackSent(user, order);             // pack sent to their email
emails.sendOrderCompleted(user, order);       // they downloaded: "Your first order with TWS is completed successfully"
emails.sendRefundVerified(user, order);       // refund verified, 2 to 3 working days
emails.sendRefundIssued(user, order);         // refund done
```

Each order email is sent only once per order, so a repeated Stripe webhook will not email the customer twice.
For a customer's later orders, set `order.isFirstOrder = false` so the last email does not say "first order".

Stripe example (inside your webhook handler):

```js
if (event.type === 'checkout.session.completed') {
  const s = event.data.object;
  await emails.sendPaymentReceived(
    { name: s.customer_details.name, email: s.customer_details.email },
    { id: s.metadata.orderId, product: 'Indicator Pack', amount: (s.amount_total / 100).toFixed(2) /* add your currency symbol */ }
  );
}
```

## Live session reminders (no card)

- On the morning of the session (from `DAY_OF_REMINDER_HOUR`, default 8): "Today you have a live session at 7:30 PM IST".
- 30 minutes before it starts: "Your live session starts in 30 minutes".

1. Open `sessions.js` and make `getUpcomingSessions()` read your live sessions and their members from your database (the same list the "Live session members" panel uses). Until then it reads `data/live-sessions.json` (copy `data/live-sessions.example.json` to start).
2. Set `SESSION_TIMEZONE` in `.env`. A member or session can override it with a `timezone` field.
3. Start the reminders: add `require('./tws-emails').startReminders();` to your server start-up, or run `node index.js` in this folder as a separate process.

## Things to change

- Page addresses used by the buttons: the `links()` function at the top of `templates.js` (or `LINK_*` in `.env`).
- Wording: the `TEMPLATES` section in `templates.js`.
- Keep `DRY_RUN=true` until you are happy; then set it to `false`.

## Cards 11 to 14 (added)

| # | Function | When to call it |
|---|---|---|
| 11 | `sendRefundRequested(user, order)` | Customer submits a refund request (automatic) |
| 12 | `sendCustomerIdUnsuccessful(user, order)` | You click **Send back** on a Customer ID (automatic, uses the note as the reason) |
| 13 | `sendPaymentFailed(user, order)` | Stripe `checkout.session.async_payment_failed` webhook (automatic). Add this event in the Stripe webhook settings. |
| 14 | `sendInstallationHelp(user, order)` | 24 hours after the pack is sent, if the customer has not downloaded it yet (automatic) |

Refund steps now go in this order: request (card 11) → **Verify refund** in admin (card 9, "2 to 3 working days") → **Refund in full via Stripe** in admin (card 10, "refunded").
