# kevPay — go-live checklist

## Repo + deploy
- [x] Repo `Cyril-dot/kevPay` created by Chuks — push `main` (this build)
- [ ] Web: Vercel project, Root Directory `./` (root `vercel.json` builds `apps/web`, output `apps/web/.next`; `apps/web` root also works)
- [ ] Backend: ONE service (API + ingress + worker, `Dockerfile`/`railway.json`/`render.yaml`), Postgres + Redis external — one instance only, never scale replicas
- [ ] Migrations auto-apply on boot (incl. One Wallet settings) — no manual migrate/SQL; check `GET /health/ready` after deploy
- [ ] Real domain + API host (docs/examples are env-driven `$KEVPAY_API_URL`, no fake domain in code)
- [ ] Support mailbox `support@kevpay.com` on real domain (password resets are team-completed via that mailbox until email delivery is wired)
- [ ] Set the few env vars below (backend service + Vercel) to real values

## Env (DEMO values — replace with real values after hosting; real values in host dashboard, never in repo)

Backend (the one backend service — set once):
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

Frontend (Vercel — one var only; browser calls go same-origin via `/api` rewrites):
```
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
```

Gateway + identity keys are admin-set in the console (Admin Settings), never env.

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
- [ ] Pricing: admin-variable in Admin Settings → Commission (defaults customer 3% / settlement 1% / withdrawal 5% / payout platform 2%) — set your rates there; homepage + backend follow
- [ ] Merchant keys stay `sk_live_` / `pk_live_`
- [ ] Admin account seeded, demo data off, real merchant approval flow tested
- [ ] Rotate any key ever pasted in chat
