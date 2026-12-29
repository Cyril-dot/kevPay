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
DATABASE_URL=postgresql://demo:change-me-demo@ep-demo-pooler.region.aws.neon.tech/neondb?sslmode=require
DIRECT_DATABASE_URL=postgresql://demo:change-me-demo@ep-demo.region.aws.neon.tech/neondb?sslmode=require
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=change-me-demo
CREDENTIAL_VAULT_KEY=change-me-demo-generate-32-byte-base64
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
NEXT_PUBLIC_KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
NEXT_PUBLIC_SITE_URL=https://your-kevpay.vercel.app
PUBLIC_CALLBACK_BASE_URL=https://your-kevpay-backend.onrender.com
CHECKOUT_BASE_URL=https://your-kevpay.vercel.app
FRONTEND_URL=https://your-kevpay.vercel.app
CORS_ORIGINS=https://your-kevpay.vercel.app
KEVPAY_MODE=live
NODE_ENV=production
```
Web env for Vercel paste (demo — update after hosting): `KEVPAY_API_URL`, `NEXT_PUBLIC_KEVPAY_API_URL`, `NEXT_PUBLIC_SITE_URL` as above.
Backend env is set ONCE on the one backend service (web env on Vercel).
Never set `WORKER_IN_API=false` in production — worker runs in-process.
Gateway keys are admin-set in the console, not env. `ONEWALLET_API_KEY` env is fallback only.

## One Wallet gateway
- [ ] Admin → Settings → One Wallet: paste secret key (`ok_live_…`), enable, select as active gateway
- [ ] Tap Test connection — must answer connected
- [ ] Register webhook URL shown in Admin Settings in the One Wallet dashboard
  (Ed25519 verified automatically — there is no webhook secret to set)
- [ ] Confirm LIVE pill + selected gateway agree
- [ ] Real GH₵5 test: payment link → MoMo prompt → approve → balance credited once
- [ ] OTP path: only if provider returns `submit_otp` — enter code, confirm prompt/credit
- [ ] Payout test: small merchant withdrawal parks manual pending → pay merchant → Admin Confirm paid (or Reject = refund) → balance correct once

## Confirm before go-live
- [ ] Pricing: 1% settlement / 5% withdrawals (inherited — confirm or change in admin)
- [ ] Merchant keys stay `sk_live_` / `pk_live_`
- [ ] Admin account seeded, demo data off, real merchant approval flow tested
- [ ] Rotate any key ever pasted in chat
- [ ] Rotate BluPay portal password — hardcoded default removed from code, env-only now
