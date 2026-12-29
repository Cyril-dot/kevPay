# kevPay — go-live checklist

## Repo + deploy
- [x] Repo `Cyril-dot/kevPay` created by Chuks — push `main` (this build)
- [ ] Web: Vercel project, Root Directory `./` (root `vercel.json` builds `apps/web`, output `apps/web/.next`; `apps/web` root also works)
- [ ] Backend: ONE service (API + ingress + worker, `Dockerfile`/`railway.json`/`render.yaml`), Postgres + Redis external — one instance only, never scale replicas
- [ ] Migrations auto-apply on boot (incl. One Wallet settings) — no manual migrate/SQL; check `GET /health/ready` after deploy
- [ ] Real domain + API host (docs/examples are env-driven `$KEVPAY_API_URL`, no fake domain in code)
- [ ] Support mailbox `support@kevpay.com` + `NEXT_PUBLIC_SITE_URL` on real domain (password resets are team-completed via that mailbox until email delivery is wired)
- [ ] Set `KEVPAY_API_URL` (web rewrite) + `NEXT_PUBLIC_KEVPAY_API_URL` to real API host
- [ ] Set `PUBLIC_CALLBACK_BASE_URL` + `CHECKOUT_BASE_URL` to real hosts

## Env (DEMO values below — replace with real backend/Vercel URLs + real secrets after hosting; real values in host dashboard, never in repo)
```
DATABASE_URL=postgresql://demo:demo@your-neon-host/neondb?sslmode=require
DIRECT_DATABASE_URL=postgresql://demo:demo@your-neon-host/neondb?sslmode=require
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=change-me-demo
CREDENTIAL_VAULT_KEY=change-me-demo-32-byte-base64
KEVPAY_MODE=live
NODE_ENV=production
PORT=3000
API_PORT=3000
INGRESS_PORT=3001
AUTO_MIGRATE=true
WORKER_IN_API=true
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
NEXT_PUBLIC_KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
NEXT_PUBLIC_SITE_URL=https://your-kevpay.vercel.app
PUBLIC_CALLBACK_BASE_URL=https://your-kevpay-backend.onrender.com
CALLBACK_BASE_URL=https://your-kevpay-backend.onrender.com
PUBLIC_BASE_URL=https://your-kevpay-backend.onrender.com
CHECKOUT_BASE_URL=https://your-kevpay.vercel.app
FRONTEND_URL=https://your-kevpay.vercel.app
CORS_ORIGINS=https://your-kevpay.vercel.app
ONEWALLET_API_KEY=
ONEWALLET_WEBHOOK=on
KEVPAY_PUBLISHABLE_KEY=
WEBHOOK_SECRET=change-me-demo
PAYOUT_OPS_TOKEN=change-me-demo
STATS_TOKEN=change-me-demo
QUEUE_PREFIX=kevpay
FEE_WITHDRAWAL_CAP_MINOR=
AUTO_WITHDRAWAL_CUTOFF_HOUR_UTC=22
AUTO_WITHDRAWAL_SWEEP_INTERVAL_MS=60000
POLL_SWEEP_INTERVAL_MS=120000
RECONCILE_SWEEP_INTERVAL_MS=1800000
RECONCILE_WINDOW_DAYS=7
SWEEP_RETRY_INTERVAL_MS=
BACKFILL_DRY_RUN=false
RATE_LIMIT_PER_MINUTE=
AUTH_RATE_LIMIT_PER_MINUTE=
SERVICE_MAX_BODY_BYTES=
RECEIVER_PORT=
SMILE_PARTNER_ID=
SMILE_API_KEY=
SMILE_ENV=sandbox
DOCUMENT_STORAGE_PATH=./.document-storage
```
Web env for Vercel paste (demo — update after hosting): `KEVPAY_API_URL`, `NEXT_PUBLIC_KEVPAY_API_URL`, `NEXT_PUBLIC_SITE_URL` as above.
Backend env is set ONCE on the one backend service (web env on Vercel).
Never set `WORKER_IN_API=false` in production — worker runs in-process.
Gateway keys are admin-set in the console, not env. `ONEWALLET_API_KEY` env is fallback only.

## One Wallet gateway
- [ ] Admin → Settings → One Wallet (the only gateway card; active gateway is fixed): paste secret key (`ok_live_…`) and enable
- [ ] Tap Test connection — must answer connected
- [ ] Register webhook URL shown in Admin Settings in the One Wallet dashboard
  (Ed25519 verified automatically — there is no webhook secret to set)
- [ ] Confirm LIVE pill shows on the One Wallet card
- [ ] Real GH₵5 test: payment link → MoMo prompt → approve → balance credited once
- [ ] OTP path: only if provider returns `submit_otp` — enter code, confirm prompt/credit
- [ ] Payout test: small merchant withdrawal parks manual pending → pay merchant → Admin Confirm paid (or Reject = refund) → balance correct once

## Confirm before go-live
- [ ] Pricing: 1% settlement / 5% withdrawals (inherited — confirm or change in admin)
- [ ] Merchant keys stay `sk_live_` / `pk_live_`
- [ ] Admin account seeded, demo data off, real merchant approval flow tested
- [ ] Rotate any key ever pasted in chat
