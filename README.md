# kevPay — provider layer

Payment gateway for Ghana — white + red, direct MoMo prompt (MTN, Telecel, AT).
The gateway is **One Wallet**, integrated like FastPay/InstantPay: admin-set
secret key + toggle in Admin Settings, no webhook secret (Ed25519 callbacks),
OTP only on `submit_otp`. One Wallet is the only gateway: the active
gateway is fixed, there is no selector and no failover, and a missing
or disabled key answers an honest 503 — never a fake prompt.
Go-live steps: see [KEVPAY_TODO.md](KEVPAY_TODO.md).

This is the `packages/providers/` slice of the architecture: the adapter
contract, the One Wallet adapter (plus the test-mode mock), and the
registry. The ledger, payments core, ingress app and dashboard sit
above it.

## Setup

```bash
npm install
npx tsc -b                            # typecheck + build all packages
npx tsc -p tests/tsconfig.json
node --test dist-tests/contract.test.js   # 24 tests
```

The workspace uses TypeScript project references, so `tsc -b` builds in dependency order and a change to `contract` forces a rebuild of everything downstream. That is deliberate: the contract package is where a breaking change should be loudest.

## What's here

```
packages/providers/
├── contract/     PaymentProvider interface, canonical types, Money, error taxonomy
├── shared/       HTTP client, redaction, crypto, MSISDN handling
├── onewallet/    One Wallet — direct MoMo prompt (MTN, Telecel, AT), account-name lookup, Ed25519 callbacks
├── mock/v1/      Test-mode mock — the reference decides the outcome
└── registry/     Registry and circuit breaker
```

## The one thing to read before changing anything

`contract/src/errors.ts` holds `FAILOVER_SAFE`. Three codes are failover-safe:

| Code | Why it's safe |
|---|---|
| `PROVIDER_UNAVAILABLE` | Connection refused or 5xx — the request never reached the rails |
| `AUTH_ERROR` | Our credentials; the gateway rejected before processing (also pages on-call) |
| `VALIDATION_REJECTED` | Pre-authorisation rejection |

Everything else is unsafe, and `AMBIGUOUS` — a timeout — is the one that matters. A timeout means the MNO may already have debited the customer. The chain halts, the charge goes to `unknown`, and the status poller resolves it. It is never re-issued.

There's a test asserting exactly this list. If it goes red, someone has widened the retry surface, and that is how you double-charge people.

## The gateway

One Wallet, and only One Wallet:

|  | One Wallet |
|---|---|
| Auth | Secret key, admin-set in Admin Settings (key + toggle + test) |
| Direct MoMo prompt | Yes — MTN, Telecel, AirtelTigo; no hosted checkout, no card |
| Callback auth | Ed25519 signature, verified server-side; no webhook secret |
| OTP | Only when the gateway returns `submit_otp` |
| Payouts | Merchant payouts park pending for manual admin payment + confirm; reject refunds |

Callbacks are a doorbell, not a statement: the adapter sets
`requiresStatusQuery: true`, so the worker re-queries before writing
to the ledger.

## Routing

There is no routing order and no gateway selector: the active gateway
is fixed to One Wallet. Admin Settings shows the one One Wallet card
(secret key, enable toggle, connection test). If the key is missing
or the gateway is disabled, collections answer an honest 503 — the
charge is never substituted onto another rail and no prompt is faked.

## Still open

Things this code depends on that aren't settled:

- **Callback source IPs.** The allowlist is empty (= disabled). Ask the gateway for theirs.
- **Fixture corpus.** `__fixtures__/` directories are empty. Every real response you see in test mode should land in one — that's what makes the contract suite meaningful rather than decorative.

## And the thing that isn't a code problem

The merchant-wallet model — balances sitting with kevPay until a merchant withdraws — is custody of other people's money. That's PSP-Enhanced / e-money territory under Act 987, not Technical Service Provider, and BoG expects customer float in a segregated trust account at a partner bank. §0.2 and §17.1 of the architecture doc cover it.

Nothing in this package layer forces that decision, which is intentional: whether the gateway stays merchant-of-record or kevPay holds float is a settlement-engine question. But it does need answering before the settlement engine gets built, and the honest sequencing is legal conversation first.

---

## One repository, two halves

```
kevpay/
├── packages/          the backend: ledger, payments, gateways, workers
├── apps/web/          the frontend: Next.js marketing site and dashboard
├── tests/             561 tests over the backend
└── docs/              merchant-facing API documentation
```

They are one npm workspace, which is not just tidiness. `apps/web` imports
`@kevpay/providers-contract` and uses **the same `toDecimalString` the ledger
uses**. That function formats the amount written to the ledger and
shown on the prompt; the dashboard renders through it too.

If the two ever diverged, a merchant could read GHS 250.00 on screen while the
ledger held 249.99, and nobody would notice until reconciliation. Sharing the
function makes that class of bug impossible rather than merely unlikely.

The status pill is keyed on `CanonicalStatus` from the same package, so adding a
state to the backend machine becomes a TypeScript error in the dashboard rather
than an unstyled pill discovered in production.

### Build order

The web app consumes the *compiled* contract package, so the backend builds
first. `npm run build:all` does both in order.

```bash
npm install
npm run build:all
```

### Running everything

The backend is **ONE service** (like PrimeMarket/FastPay):
`packages/service` mounts the API (`/v1/*`), webhook ingress
(`/provider/*/callback/*`, One Wallet Ed25519-verified) and the
worker (callback consumer, status poller, webhook sender, payout
dispatcher, sweeps) in one process on one port. Migrations
auto-run on boot. Env is set once, on that one service.

```bash
npm run dev            # combined backend (3000) + web (3002)
npm run service        # combined backend only — the production entrypoint
```

| Command | Port | What it is |
|---|---|---|
| `npm run service` | 3000 (`PORT`) | **Production backend: API + ingress + worker** |
| `npm run dev:web` | 3002 | Next.js frontend |
| `npm run api` / `ingress` / `worker` | 3000 / 3001 / - | Local-dev fallbacks only — never deploy these |

Deploy: one web service from the `Dockerfile` (`railway.json` /
`render.yaml` included) + Neon Postgres + Upstash Redis, both
external. **One instance only** — worker sweeps assume a single
scheduler; do not scale replicas or run a standalone worker
alongside. `GET /health` is liveness; `GET /health/ready` reports
db/redis/worker/migration honestly (503 when db is down, the
worker failed, or migrations failed).

Env is a few lines per side (demo values — real ones in the host
dashboard, never in the repo). Gateway + identity keys are
admin-set in the console (Admin Settings), never env.

Backend (the one backend service):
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

Frontend (Vercel — one var only; browser calls go same-origin
via `/api` rewrites to it):
```
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
```

### Verifying

```bash
npm test               # 561 backend tests, no database needed
npm run verify         # ledger invariants against real Neon
npm run verify:payments
npm run verify:redis
npm run e2e            # full loop: HTTP -> queue -> worker -> ledger
```
