# kevPay — setup and gateway guide

Everything needed to run this locally, connect a real payment gateway, and test
it end to end.

---

## 1. What this is

A payment gateway for Ghana. Merchants integrate once; collections run
through One Wallet only — direct MoMo prompt, active gateway fixed, no
selector and no failover — over a double-entry ledger, and merchants
get signed webhooks.

```
kevpay/
├── packages/          backend: ledger, payments, gateways, workers
│   ├── providers/     the One Wallet adapter, behind a common interface
│   ├── ledger/        double-entry rules, append-only
│   ├── db/            Neon client, repositories, migrations
│   ├── identity/      API keys, idempotency, merchant auth
│   ├── queue/         Upstash Redis, reliable queue
│   ├── ingress/       receives gateway callbacks (mounted by service)
│   ├── worker/        drains the queue, polls, sends webhooks (in-process)
│   ├── api/           merchant API, dashboard API, admin API
│   └── service/       ONE backend service: api + ingress + worker, one port
├── apps/web/          Next.js: marketing, dashboard, admin, docs
└── tests/             49 test files, no database needed
```

---

## 2. Running it

```bash
npm install
cp .env.example .env        # then fill in the few lines below
npm run dev
```

Backend env (the one backend service; demo values in
`.env.example`):
```
DATABASE_URL=postgresql://user:password@your-db-host/kevpay?sslmode=require
DIRECT_DATABASE_URL=postgresql://user:password@your-db-host/kevpay?sslmode=require
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=change-me-demo
CREDENTIAL_VAULT_KEY=change-me-demo-32-byte-base64
ADMIN_EMAIL=admin@kevpay.com
ADMIN_PASSWORD=change-me-demo
CORS_ORIGIN=https://your-kevpay.vercel.app
PORT=3000
```

Frontend env (Vercel; one var only — browser calls go
same-origin via `/api` rewrites to it):
```
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
```

Gateway + identity keys are admin-set in the console
(Admin Settings), never env.

The backend is **ONE service** (`packages/service`, like
PrimeMarket/FastPay): API + webhook ingress + worker in one
process on one port, env set once, migrations auto-run on boot.
`npm run dev` compiles once, then starts two processes: the
combined backend and the web app. Production deploys that one
backend service only (`Dockerfile` / `railway.json` /
`render.yaml`) plus external Neon Postgres and Upstash Redis —
**one instance only**, worker sweeps assume a single scheduler.
Standalone `npm run api` / `ingress` / `worker` are local-dev
fallbacks, never deployables.

The single build matters. An earlier version had each process run `tsc -b`
itself, four at a time, all writing to the same `dist` directories and the same
`.tsbuildinfo` files. One would record "up to date" while another was still
emitting, and a package would end up with a partial `dist` — the symptom being
`ERR_MODULE_NOT_FOUND` for a file that obviously should exist. If you ever see
that, `npm run dev:clean` forces a full rebuild.

| | Port | What |
|---|---|---|
| service | 3000 (`PORT`) | **API + gateway callbacks + worker, one process** |
| web | 3002 | Everything you look at |

Open **http://localhost:3002**.

> **Open it on `localhost`, not your LAN IP.** The face-scan step needs a
> camera, and browsers only allow `getUserMedia` on `https://` or
> `http://localhost`. On `http://192.168.x.x` the camera API simply does not
> exist, and the failure looks nothing like a permissions problem.

### First run

Set `ADMIN_EMAIL` + `ADMIN_PASSWORD` in the backend env (above)
before first boot — the admin account is seeded from them.
Sign in at `/admin/login`.

Then register a merchant at `/register` — registration and the application are one flow —
and approve it from `/admin/applications`.

---

## 3. The two-stage account model

Signing up creates a **user**, not a merchant. A user can create test keys immediately
(Dashboard → Developers) and can read the docs and use test mode. Taking real money
requires a separate **application**, which a human reviews.

```
register  ->  user + application draft   instant
submit    ->  under review               we aim to respond within 7 days
approve   ->  merchant + live keys       admin action
```

This is why a fresh account shows "Become a merchant" rather than an empty
dashboard: there genuinely is no merchant yet.

**The 7-day window is stored on the row at submission**, not computed on read.
If the policy changes later, nobody who already applied silently receives a
different promise than the one they were shown.

---

## 4. Connecting a payment gateway

### 4.1 The general shape

One Wallet is the only gateway. Connecting it needs four things:

1. **An account** — business registration, TIN, directors' IDs. Days to weeks.
2. **The secret key** — pasted in Admin → Settings → One Wallet (the only
   gateway card), never in `.env` for normal use. Enable the toggle there.
3. **A callback URL** — registered in the One Wallet dashboard, pointing at
   your ingress.
4. **A reachable host** — they cannot call `localhost`.

For (4) locally:

```bash
ngrok http 3000
```

No env to set for this: register the callback URL on that public
host in the One Wallet dashboard. The callback path is
`/provider/onewallet/callback` (Ed25519-signed, no token, no
webhook secret) on the same host as the API — register the full
URL shown in Admin Settings, not one you construct by hand.

### 4.2 One Wallet (the only gateway)

Admin → Settings shows one card only — One Wallet. Paste the secret
key (`ok_live_…` / `ok_test_…`) and enable it; the active gateway is
fixed to One Wallet, there is no selector. Base URL is fixed read-only
(`https://www.onenwallet.com/v1`). There is **no webhook secret**: deliveries
are Ed25519-signed and verified against One Wallet's published keys.
Register the webhook URL shown in Admin Settings
(`<callback-host>/provider/onewallet/callback`) in the One Wallet dashboard.
Tap **Test connection** (GET /account) before going live.

Flow: direct MoMo prompt (MTN/Telecel/AT), amounts in minor units, unique
reference + Idempotency-Key. OTP only when the provider returns
`next_action: submit_otp` — the checkout page then asks for the code and
authorizes; never assumed. Confirmation re-queries the intent and credits
once. No key / disabled = honest 503, never a fake prompt, never substituted
with another gateway. Merchant payouts park pending for manual admin
payment + confirm (reject refunds the reserved amount). The key is
admin-set only — there is no env fallback.
Go-live: real GH₵5 payment-link test → prompt → approve → credited once.

### 4.3 A note on branding

SMS confirmations were removed entirely on 2026-11-23 (no SMS is sent
by kevPay anymore). Confirmation now comes via webhook only.
But three things can still leak the underlying provider, in increasing
order of difficulty:

- **Their emails.** Turn them off in the gateway dashboard.
- **Their hosted checkout page.** Use inline or direct APIs and host your own.
- **The name on the customer's MoMo statement.** That is whoever is registered
  as merchant of record with MTN. No amount of rebranding changes it, and changing it
  means being the merchant of record yourself, which means holding the money,
  which means a Bank of Ghana licence.

---

## 5. Testing without a real gateway

The mock provider is always registered in test mode, and the **reference decides
the outcome**.

| Reference contains | Result |
|---|---|
| anything else | succeeds |
| `fail` | resolves to `failed` |
| `timeout` | resolves to `unknown` and stays there |
| `pending` | stays `processing` |
| `reject` | refused at creation with a 402 |
| `insufficient` | resolves to `failed` with `insufficient_funds` |

### A full loop

```bash
npm run seed            # a test merchant, prints a secret key once
```

Then create an intent and simulate the customer approving it. Both calls are in
`/docs/testing` in copy-pasteable form for curl and PowerShell.

### The test that matters most

Run the same two calls with `fail-` in the reference. The callback still claims
`COMPLETED`, and the merchant is still **not** credited — because the callback
is treated as a doorbell and the gateway's own answer wins.

That is why someone who guesses your callback URL cannot move money. Run it once
so you have seen it happen.

### Watching an escalation without waiting a day

```sql
UPDATE charges
SET created_at = now() - interval '25 hours', next_poll_at = now()
WHERE status = 'unknown';
```

The next sweep logs `AMBIGUOUS CHARGE ESCALATED` and opens a row in
`review_items`.

---

## 6. Verification commands

```bash
npm test                  # 561 tests, no database needed
npm run migrate           # apply pending migrations
npm run verify            # ledger invariants against real Neon
npm run verify:payments   # payments schema and state machine
npm run verify:redis      # queue lifecycle against real Upstash
npm run e2e               # full loop through every component
npm run receiver -- whsec_xxx   # sample webhook receiver
```

`npm run verify` asserts deltas rather than absolute balances, so it stays green
however many payments you have taken.

---

## 7. Identity verification

The face scan is Smile ID: liveness plus a match against the Ghana Card, checked
against the ID authority database.

Its keys are admin-set in the console, never env.

**Without them configured, scans queue for a human reviewer rather than passing.** That is
deliberate. A verification step that always succeeds is worse than none at all,
because it looks like a control and is not one.

Two things worth knowing about the design:

**No biometric data is stored.** Frames go from the browser through our server to
Smile ID and are never written to disk. Biometrics are *sensitive* personal data
under the Data Protection Act, 2012, and the safest amount to hold is none. What
lands in `identity_verifications` is the job reference and the answer.

**A vendor rather than our own model.** Generic face matching has documented
accuracy problems on darker skin. For an entirely Ghanaian user base that is not
an edge case, it is the population.

---

## 8. Security decisions worth knowing about

**Admins are a separate table and a separate cookie** from merchants. The usual
shortcut — one users table with a `role` column — means a single forgotten
`WHERE` clause promotes a merchant to administrator.

**Payouts send straight through at any amount.** The ≥ GH₵1,000
approval lock (and the dual-approval step above GH₵5,000) was removed
by the owner on 2026-11-27 — no payout waits on an admin any more.
The old `payout_approvals` rows stay as history; the approve/reject
endpoint is gone.

**Suspension does not touch the ledger.** It stops new activity and revokes open
sessions immediately, but money already owed stays owed. Suspension is not
confiscation.

**Every rejection and suspension requires a written reason.** The API refuses
without one, so a merchant asking in nine months why they were cut off gets an
answer.

**Terms acceptance is an event with a version**, not a boolean. A flag cannot
tell you which revision someone agreed to, and that is the question that
actually gets asked.

**Approval refuses on incomplete applications.** No owners, no identity check,
no settlement account or no accepted terms, and the API declines rather than
letting a reviewer click through.

---

## 9. Still to build

| | Why it matters |
|---|---|
| Reconciliation | Daily three-way: ledger against gateway statement against float. |
| Settlement engine | Money reaches `merchant_payable` and stays there. |
| Name enquiry | MoMo numbers are checked by account-name lookup before prompting; bank settlement accounts are still stored unverified. |

And the one that is not engineering: **the custody decision.** `platform` mode
means merchant balances sit with you until withdrawal, which is holding other
people's money and requires a Bank of Ghana licence. `byo` mode, where merchants
connect their own gateway accounts and funds settle directly to them, avoids it
entirely. That decision gates whether you can legally go live, and no amount of
code moves it.
