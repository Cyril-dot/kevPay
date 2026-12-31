# kevPay API

Accept mobile money payments in Ghana through one integration — direct MoMo prompt, GHS only.

Base URL: `$KEVPAY_API_URL/v1` — set `KEVPAY_API_URL` to your API host
(e.g. `https://api.yourdomain.example`; your exact host is shown in
Dashboard → Developers). Examples below use `$KEVPAY_API_URL`.

Checkout: `https://your-domain.example/checkout/{id}?cs={clientSecret}`
(your web domain — the real `checkout_url` is returned in every response).

---

## Your credentials

You have three. They do different jobs and only one of them is dangerous.

| Credential | Looks like | Where it goes |
|---|---|---|
| Merchant ID | `mch_7QWv2Kx9Lp` | Identifies you. Safe in logs, URLs, support tickets. |
| Publishable key | `pk_live_...` | Browser and mobile app. Can read a payment intent, cannot create a charge. |
| Secret key | `sk_live_...` | **Your server only.** Full account access. |

The secret key is displayed once, when you create it. We store a hash, so we cannot show it to you again and cannot email it to you — if you lose it, rotate it from the dashboard.

Anyone holding your secret key can charge customers and read every transaction you have ever taken. Put it in your secrets manager, not in your repo, not in a `.env` you commit, not in a screenshot in a support thread.

### Test mode first

You can create test keys the moment you finish signing up, before your business verification
clears — Dashboard → Developers → New test key. Everything behaves identically except no money
moves and no prompts reach real handsets.

```
sk_test_...  →  test mode — no real prompt, no real money
sk_live_...  →  real customers, real GHS
```

A test key cannot read or write live data. This is enforced at the database level, not by convention, so there is no configuration mistake that can cross the boundary.

---

## Authentication

```bash
curl $KEVPAY_API_URL/v1/payment_intents \
  -H "Authorization: Bearer sk_live_..." \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json"
```

Every mutating request needs an `Idempotency-Key`. Send the same key with the same body and you get the stored response back rather than a second charge. Same key with a *different* body returns `409` — that combination almost always means a bug in your retry logic, and we would rather tell you than guess which body you meant.

---

## Collecting a payment

### 1. Create an intent

```http
POST /v1/payment_intents
```

```json
{
  "amount": 5000,
  "currency": "GHS",
  "reference": "order-4471",
  "customer": { "phone": "0244123456", "email": "ama@example.com" },
  "method": "mobile_money",
  "network": "MTN",
  "return_url": "https://yourshop.com/orders/4471",
  "metadata": { "order_id": "4471" }
}
```

**Amounts are integers in pesewas.** GHS 50.00 is `5000`. We do not accept decimals anywhere in the API, because floating-point money is how ledgers drift. If you send `50.00` you will get a `400`.

`reference` must be unique within your account. It is your handle on the payment — put your own order ID in it.

**Response**

```json
{
  "id": "pi_01HXYZ",
  "status": "created",
  "amount": 5100,
  "merchant_amount": 5000,
  "fee_charged_to_customer": 100,
  "next_action": null,
  "client_secret": "cs_...",
  "checkout_url": "https://your-domain.example/checkout/pi_01HXYZ?cs=cs_..."
}
```

The payment is only *created* — the gateway has not been called yet, so there is no
`next_action`. `amount` is the total the customer will pay (your `5000` plus the admin-set
customer fee (see Fees / `GET /v1/pricing`)); `merchant_amount` is what settles to you. Send the customer to
`checkout_url` — the `?cs=` client secret is part of the URL.

### 2. Get the customer to act

Direct MoMo push, by default. The checkout page auto-verifies the number the intent was
created with as soon as it loads and lands straight on the consent screen — the registered
account name, the amount and the total, with your business name on it. One Confirm tap
sends the prompt to the customer's handset; they approve it with their MoMo PIN and the
intent is `processing` while the prompt is out. Nothing is prompted before the customer
confirms, and there is no hosted redirect anywhere on this rail — MTN, Telecel and
AirtelTigo all pay by direct prompt. An intent created without a customer phone falls back
to the manual form on the checkout page instead. Do not create another payment while one
is processing: if a prompt is already on the phone, a second submit answers `409` —
poll instead, never a second charge. If the checkout has expired the answer is `410` and
the customer needs a fresh payment link. Poll the intent every 2 seconds in the first minute after the prompt, then every 5 seconds;
only a verified `succeeded` status authorizes fulfilment. After a recorded failure the
checkout returns the customer to `return_url` after 3 seconds and offers a Return now
link; after a recorded success it stays on the receipt with a Start new payment button —
pending or processing payments never redirect, and the return itself is not proof of
payment. Refreshing or remounting resumes the SAME payment: confirming keeps polling the same charge and a confirmed payment stays on its receipt — a new payment starts only from the explicit Start new payment button, and a retry only from the explicit Try again button after a recorded failure.

If you drive your own UI instead of the checkout page, the three calls are
`POST /v1/checkout/{id}/prepare` (account check), `POST /v1/checkout/{id}/momo`
(send the prompt), and `GET /v1/checkout/{id}` (status) — see [Direct checkout](#direct-checkout)
below. Both POSTs accept an empty body and fall back to the number the intent was
created with.

### How fast it settles

A payment approved on the handset credits the merchant in about 5–7 seconds with the
checkout page open, and within 15–20 seconds with it closed. `GET /v1/checkout/{id}`
re-queries the gateway itself when the charge is still open (throttled to once per 3
seconds per charge), and the worker sweeps open charges every 15 seconds with a
5-minute reconciliation backstop — so the status you poll is provider truth, not a
stale read. A charge is never flipped to paid without the gateway confirming it, and
never credited twice.

If you drive your own UI instead of the checkout page, branch on `next_action.type`:

| `type` | What to do |
|---|---|
| `await_prompt` | Show "check your phone and approve". |
| `submit_otp` | Collect the OTP and `POST /v1/payment_intents/{id}/validate` with `{ otp }`. A wrong code answers `402 otp_invalid`. |
| `none` | Nothing to do; wait for the webhook. |

Or skip all of that and redirect to `checkout_url`, which handles every branch for you.

## Direct checkout

The checkout page's own calls, for merchants driving their own UI. All three are
authenticated by the intent's client secret (`?cs=`), not by an API key, so they are
safe to call from a browser. The client secret is part of `checkout_url`.

### Get the checkout intent

```http
GET /v1/checkout/{id}?cs={client_secret}
```

Everything the page needs: `amount_minor`, `merchant_name`, `method`, `network`, the
masked `customer_hint`, `next_action`, `expires_at`, and the receipt in GH₵ amounts
only — `merchant_amount` (the requested figure), `fee_charged_to_customer`, and the
grossed total. When the charge is still open this read also re-queries the gateway
(see [How fast it settles](#how-fast-it-settles)).

### Check the account name

```http
POST /v1/checkout/{id}/prepare?cs={client_secret}
```

```json
{ "phone": "0244123456", "network": "MTN" }
```

Looks the number up and returns the registered account name (`201`), binding the
phone, network and name to the intent server-side. The lookup never refuses: a
lookup that finds no account, answers without a name, or cannot run (gateway down,
no adapter) returns `201` with `account_name: null` — the prompt itself is the
final check. A repeat call returns the stored binding (`200`), never a second
lookup. The body may be empty (`{}` or no body at all): the call then falls back to
the phone and network the intent was created with, and refuses `400 phone_required`
only when the intent has no stored phone. `503 gateway_unavailable` when the gateway is
not configured; `410 checkout_expired` when the checkout has expired.

### Send the MoMo prompt

```http
POST /v1/checkout/{id}/momo?cs={client_secret}
```

```json
{ "phone": "0244123456", "network": "MTN" }
```

Sends the prompt to the customer's handset. `201` means `processing` / `await_prompt`
— the prompt is out. Like `/prepare`, the body may be empty and the call then uses the
number bound by the account check. `409 already_submitted` when a prompt is already
waiting — poll instead, never a second prompt. `410 checkout_expired` when the
checkout has expired. Nothing is charged and no prompt is sent by the account check
above — only this call sends the prompt, and only after the customer confirmed on
the consent screen.
After `POST /momo`, branch on `next_action`: `await_prompt` means
approve the prompt on the phone; `submit_otp` means collect the code
and `POST /v1/checkout/{id}/validate?cs={client_secret}` with
`{ otp }` — only then does the prompt go out. OTP is only ever asked
for when the gateway returns `submit_otp`.

### Validate an OTP at checkout

```http
POST /v1/checkout/{id}/validate?cs={client_secret}
```

```json
{ "otp": "123456" }
```

Only when the gateway returns `submit_otp`. A wrong code answers `402 otp_invalid`. The
merchant-API equivalent is `POST /v1/payment_intents/{id}/validate` with your
secret key.

### 3. Wait for the webhook

**The browser coming back to your `return_url` is not proof of payment.** It means the customer's browser finished a redirect. It does not mean money moved, and anyone who reads your JavaScript can hit that URL directly. Ship goods on the webhook, never on the redirect.

---

## Payment links

Public, slug is the capability — no API key:

```http
GET  /v1/payment_links/{slug}        → merchant_name, title, amount_minor (null = open amount), currency
POST /v1/payment_links/{slug}/pay    { phone, network, amount_minor? } + Idempotency-Key
                                     → { id, client_secret } for the checkout calls above
```

The pay page is single-page: enter phone → prompt → confirming on the
same page → success. Reloading resumes the same charge; it never
auto-starts a new payment.

## Account, verify-number, banks

```http
GET  /v1/account                     → { merchant_id, mode }            (API key)
POST /v1/verify-number               { phone, network?, amount_minor? } (secret key)
                                     → verified / no_account / unavailable; advisory, never sends a prompt
GET  /v1/banks?country=GH            → { data: [...] }                  (API key)
POST /v1/webhook_endpoints           { url } → { id, secret: "whsec_..." } shown once (secret key)
```

OTP is collected **only** when `next_action.type` is `submit_otp` —
never assume a code step; `await_prompt` means approve on the handset.

## Version

```http
GET /version
```

Public, no key. Answers the build the live API is running, so a deploy can be
verified without an API key:

```json
{ "status": "ok", "commit": "1ca77d8..." }
```

## Webhooks

Register an HTTPS endpoint in the dashboard. You get a signing secret (`whsec_...`), shown once.

```http
POST https://yourshop.com/hooks/kevpay
X-KevPay-Signature: t=1754049600,v1=5f3c9a...
X-KevPay-Event-Type: payment_intent.succeeded
X-KevPay-Delivery-Id: dlv_01HXYZ
```

```json
{
  "id": "evt_01HXYZ",
  "type": "payment_intent.succeeded",
  "sequence": 3,
  "data": {
    "intent_id": "pi_01HXYZ",
    "amount": 5000,
    "currency": "GHS",
    "reference": "order-4471",
    "status": "succeeded"
  }
}
```

`data.amount` is the amount you asked for — the figure to settle against. When the customer
was charged more than that (the admin-set customer fee), the event also carries `amount_charged` and
`customer_fee` with the grossed total and the fee. Only two events are emitted:
`payment_intent.succeeded` and `payment_intent.failed`.

### Verify before you trust

```js
import crypto from 'node:crypto';

function verify(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=')));
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(parts.t));
  if (age > 300) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${parts.t}.${rawBody}`)
    .digest('hex');

  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}
```

Three things that are easy to get wrong here:

**Use the raw body.** Compute the HMAC on the bytes you received, before your JSON middleware parses and re-serialises them. Re-serialising changes key order and whitespace, and the signature will never match.

**Reject old timestamps.** The five-minute window is what stops someone replaying a captured `succeeded` event.

**Compare in constant time.** `===` on a signature leaks it a byte at a time.

### Be idempotent

Delivery is at-least-once. You *will* receive the same event twice — on our retry, on a network blip, on your own 500. Key on `event.id` and no-op if you have seen it.

Ordering is not guaranteed either. Each event carries a `sequence` that increases per intent; if you receive a lower sequence than you have already processed, discard it.

### Retries

Any non-2xx, or anything slower than 10 seconds, counts as a failure. We retry at 10s, 1m, 5m, 30m, 2h, 6h, 12h, 24h, then dead-letter it.

Return `200` fast and do your processing afterwards. A webhook handler that writes to three tables and calls two APIs before responding will time out under load and put you in the retry queue for work you already did.

---

## Statuses

```
created → requires_action → processing → succeeded
                                       ↘ failed
                                       ↘ unknown → succeeded / failed
```

Create returns `created` and the intent only moves to
`requires_action` once the customer verifies their number on the
checkout page; the prompt is sent only after they confirm.

`unknown` is the one to handle properly. It means we asked a gateway to move money and did not get a clear answer — usually a timeout. The money may or may not have left the customer's wallet.

We never guess and we never re-charge. The intent stays `unknown` while we poll the gateway on a backoff schedule until it resolves, which is normally seconds and occasionally hours.

**Do not treat `unknown` as failure.** Do not ask the customer to pay again. Show them "we're confirming your payment" and wait for the webhook. If you re-charge on `unknown` you will double-debit real people.

---

## Gateways

kevPay runs one gateway: **One Wallet** — direct mobile money prompt
on MTN, Telecel and AirtelTigo, plus account-name lookup. The active
gateway is fixed; there is no gateway selector and no failover. There
is no hosted checkout and no card.

You do not choose a gateway per charge: if the gateway is down or not
configured, the charge fails honestly (`provider_unavailable` /
`gateway_unavailable`) rather than silently moving to another rail.
You cannot pin a gateway or connect your own gateway account —
gateway credentials are set by the platform admin, not by merchants.

The gateway never appears in anything the customer sees: the checkout
page and the prompt show your business name, never the gateway's.

---

## Fees

Commission is **admin-variable**: the platform admin sets the paying
(customer fee + settlement) and payout (withdrawal + platform fee)
percentages, and every surface follows the admin value. Read the
current rates any time — no auth, no cache:

```http
GET /v1/pricing
```

```json
{ "customer_fee_percent": 3, "settlement_fee_percent": 1,
  "withdrawal_commission_percent": 5, "payout_platform_fee_percent": 2,
  "source": "admin" }
```

(Percent fields shown; each also carries a `_bps` twin.) Defaults are
3 / 1 / 5 / 2 until the admin changes them. A charge pins the paying
rates at creation, so an admin change never reprices a payment already
started; payout rates apply at the move. Worked example at defaults,
GH₵100 requested: customer pays GH₵103 (3% on top) → GH₵99 credited
at settlement (1% deducted). Payout: GH₵100 moved out pays withdrawal
commission + platform fee once, at the move (5% + 2% = GH₵7 at
defaults, GH₵93 lands in the payout account; automatic withdrawals
price the same split). The send itself carries no further fee. There
is no reserve withholding. The admin overview breaks commission down
by source (paying vs payouts), today vs all time, with base amounts
and effective %; historical payout rows keep the total booked at the
rates then in force.

---

## Withdrawals

Move money from your balance into your payout account, then request
a send from there:

1. `POST /v1/me/payout-account/move` — moves an amount into the payout account.
   Withdrawal commission + platform fee are taken here, once
   (`commission_minor` + `platform_fee_minor` = `total_fee_minor`;
   `net_minor` is what lands).
2. `POST /v1/me/payout-account/disburse` — creates a payout from the payout account
   with `amount_minor`, `account`, `account_name` and `network`. `account_name` is
   optional — the destination is checked first and a verified name
   replaces a typed one when it comes back. The check is advisory-only:
   a lookup that finds no account, answers without a name, or cannot
   run never refuses the payout.

The payout parks as `pending` with the amount reserved from your
payout account. An admin pays the merchant, then confirms paid; a
rejected payout refunds the reserved amount in full. Check status
with `GET /v1/me/payouts` — it flips to paid once confirmed, never
before. One withdrawal is at most **GH₵10,000**
(`400 amount_too_large`). No commission is taken at the send; it was
taken at the move.

`POST /v1/me/payouts` is retired and answers `410 withdrawals_replaced` — use the
payout-account endpoints above.

### Admin direct withdrawal

Admin-only — no API key. An admin withdraws straight from the gateway
float (the gateway available balance) to a MoMo number, on demand, with an admin session
(`kevpay_admin` cookie). No merchant is involved.

```http
POST /v1/admin/withdraw
Idempotency-Key: 9f2c1a77-...
Content-Type: application/json

{
  "amount_minor": 500000,
  "account": "0248774213",
  "network": "MTN",
  "account_name": "Danny",
  "narration": "owner draw"
}
```

`account_name` and `narration` are optional. The account name is
looked up first — ADVISORY-ONLY (owner order, 2026-11-27): a lookup
that finds no account, answers without a name, or cannot run never
refuses the withdrawal; the verified name replaces the typed one
when it comes back, and the disbursement itself is the final check.

**Charges — none on this path.** No commission is taken on an
admin withdrawal (owner order, 2026-11-28): the 5% is the
MERCHANT withdrawal commission, and an admin withdrawing from
the gateway float is the platform owner taking their own money,
so commission is always 0 — whatever any per-merchant override
says, this path never reads one. No 2% platform fee rides here
either — that is legacy auto-withdrawal pricing only. Any provider send fee is reported at settlement and stamped on the
row, never pre-deducted. The **actual amount withdrawn** is
net = gross − commission − send fee, which here is just the
gross: GH₵5,000 → GH₵0 commission → **GH₵5,000.00 sent**.

A successful withdraw returns `201` with `{ id, status, currency,
amount_minor, commission_minor: 0, commission_percent: 0,
provider_fee_minor, net_minor, destination:
{ account, name, network }, provider_ref, message }` — `net_minor`
is what lands with the recipient. The payout goes through the same
dispatcher as every merchant payout (atomic claim,
re-query-before-resend, amount guard, two-strike rule). One
withdrawal is at most **GH₵10,000** (`400 amount_too_large`); if
the gateway float cannot cover the net, the request is refused
with `400 insufficient_float` and nothing is sent. Send
`Idempotency-Key`: a retry with the same key returns the original
payout (same `id`, live status) and never pays twice. Finance and
owner roles can withdraw; support and reviewer cannot (`403
forbidden`). Needs database migration 041 — before it runs, the
endpoint answers `409 migration_required`.

#### Gateway float balance

Admin-only — no API key. A live read of the gateway available
balance — the same float, read the same way, as the withdrawal
float check. No caching: every call reads the gateway fresh, so the
number the admin sees is the number a withdrawal is judged
against. The Withdraw tab shows it beside the form.

```http
GET /v1/admin/balance
```

`200` returns `{ currency: "GHS",
available_minor: 1495635 }`. If the gateway cannot be reached the
endpoint answers `503 balance_unavailable` — never a stale or
made-up number. Finance and owner roles can read it; support
and reviewer cannot (`403 forbidden`).

## Refunds

Public — no API key. A refund is matched to a succeeded charge by its provider
reference and the number it was paid with, so it is capability-authenticated: only
someone who knows both can ask for one.

```http
POST /v1/refunds/request
```

```json
{
  "provider_ref": "MVN-261126-CF3D0D56",
  "phone": "0244123456",
  "reason": "Customer requested a refund"
}
```

`201` returns `{ data: { id: "rfd_...", status: "pending" } }`; a second request for
the same payment returns `200` with `already_requested: true`; no matching succeeded
charge returns `404 refund_not_matched`; a bad body returns `400 invalid_input`.
The refund amount is the charge amount minus the PIN fee. An admin approves it
before any money moves.

```http
GET /v1/refunds/status/{id}
```

`200` returns `{ data: { id, status, amount_minor, created_at } }`; unknown id
returns `404`.

---

## Errors

```json
{
  "error": {
    "code": "insufficient_funds",
    "message": "The customer's mobile money wallet does not have enough balance.",
    "retryable_by_customer": true
  }
}
```

| Code | Meaning | What to tell the customer |
|---|---|---|
| `insufficient_funds` | Wallet empty | Top up and try again |
| `customer_declined` | They rejected the prompt | Retry if it was a mistake |
| `customer_timeout` | No response to the prompt | Resend |
| `invalid_number` | Not a valid or registered MSISDN | Check the number |
| `wrong_network` | Number isn't on that MNO | Pick the right network |
| `limit_exceeded` | MNO wallet or transaction cap | Try a smaller amount |
| `provider_unavailable` | Gateway or MNO down | Try again shortly |
| `validation_rejected` | The gateway rejected the request as invalid | Check the number and amount, then retry |
| `payment_failed` | The gateway failed without a more specific reason | Try again shortly |
| `otp_invalid` | Wrong OTP code | Re-enter the code |

A `500 internal_error` carries a `request_id` — quote it to support and it matches
the same id on the server log line. Retry a `500` with backoff; do not retry a `4xx`
other than the two `429`s below.

---

## Rate limits

There is no per-key rate limit. A `429` from this API is always the phone guard, not a
request-count limit: `number_blocked` (a number blockaded after 5 failed payment
initiations in a row — 1 hour the first time, 24 hours after that) or
`payment_in_progress` (a payment for that number is already in flight). Wait it out
rather than retrying.

---

## Going live

- [ ] Business verification approved
- [ ] Settlement account added
- [ ] Webhook endpoint registered and signature verification tested against a real delivery
- [ ] Handler is idempotent on `event.id`
- [ ] `unknown` handled as pending, never as failure
- [ ] Fulfilment triggers on the webhook, not the browser redirect
- [ ] Secret key in a secrets manager, not in the repo
- [ ] Swapped `sk_test_` for `sk_live_` in production config only
