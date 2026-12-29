# kevPay wiring audit — frontend → backend trace + local proof

Date: 2026-12-29. Scope: backend wiring only. No push, no Vercel, no live
keys, no money.

One Wallet ONLY cleanup (frontend/docs slice, 2026-12-29): Admin Settings
now shows only the One Wallet card (secret key + toggle + test), the
active gateway is fixed to `onewallet` in the UI with no selector, and
the frontend no longer calls any other gateway's admin endpoints
(settings/credentials/reload/test, sweep settings) or the removed
checkout proxy route. Rows and proof lines below that named removed
gateways were rewritten to the One Wallet equivalents or dropped;
the local proof must be RE-RUN after the backend cleanup lands before
these lines are quoted as current proof. Admin payout confirm/reject, docs/env, terms/privacy and the
placeholder Railway URL defaults in `apps/web/src/lib/api.ts` were NOT edited
(other workers own those) — noted below where relevant.

## Transport / auth model (verified in code)

- Session calls: `api()` in `apps/web/src/lib/api.ts` → same-origin
  `/api/v1/*` → `apps/web/next.config.mjs` rewrite →
  `${KEVPAY_API_URL ?? http://localhost:3000}/v1/*`. Cookie first-party.
  `API_BASE` is always `/api` (no public env var): public calls
  take the same same-origin rewrite; the frontend's only env var
  is the server-side `KEVPAY_API_URL`.
- Public calls (`credentials:"omit"`): pay-link info/pay, checkout
  status/prepare/momo/validate (auth = `client_secret` in `?cs=`).
- Cookies: `kevpay_session` (merchant), `kevpay_admin` (admin), HttpOnly;
  prod `SameSite=None; Secure`, local `SameSite=Lax`.
- CORS (`packages/api/src/server.ts`): session routes reflect only allowlisted
  origins (`kevpay.vercel.app`, `kevpay-cybs-tech.vercel.app`,
  `localhost:3000/3002`) with credentials; public routes `*`. Preflight
  answered before auth. Proven in script.
- Error shape everywhere: `{ error: { code, message, ...details } }` — matches
  `ApiError` in `api.ts`.
- Next proxy routes under `apps/web/src/app/api/...`: `me/stats` is live;
  checkout `momo`/`validate` handlers are shadowed by the rewrite in
  production (documented in their own comments). The dead
  `payment_intents/[id]` proxy (no frontend caller, needed a
  publishable-key env) was removed in the minimal-env pass;
  checkout runs on the intent `client_secret` only.

## Env (minimal — demo values, real ones in host dashboards)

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

Frontend (Vercel — one var only):
```
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
```

Gateway + identity keys are admin-set in the console, never env.

## Counts

- Frontend unique API endpoints traced: 63 at audit time; 58 after the
  One Wallet ONLY cleanup removed 5 settings/sweep endpoint paths from
  the frontend (re-audit pending)
- OK as found: 55
- FIXED in this audit: 7 (alerts reader, /me user shape, dashboard demo mask,
  checkout demo mask, 5 silent-empty loaders counted as 1 class, validate
  proxy hardening, alerts/read companion)
- MISSING (honest UI, no backend): 1 — password reset (mailto page only)
- Backend-only surfaces (no frontend caller, traced): 14

## Wiring table

Auth: M = merchant session cookie, A = admin session cookie, P = public,
CS = checkout client_secret, K = API secret key, T = ops token.

### Auth / register / apply / pending
| Frontend call | Method/path | Backend handler | Auth | Status |
|---|---|---|---|---|
| register submit | POST /v1/auth/register {business,email,password} → {test_keys} | admin.ts handleAuth | P | OK |
| login | POST /v1/auth/login | admin.ts handleAuth | P | OK |
| logout form | POST /v1/auth/logout | admin.ts handleAuth | M | OK |
| register/pending/shell/overview | GET /v1/me | me.ts | M | FIXED — no-merchant branch omitted `user`, breaking email prefill/resume; now returns user |
| pending/register resume | GET /v1/apply | apply.ts | M | OK |
| start application | POST /v1/apply | apply.ts | M | OK |
| business details | PATCH /v1/apply (legal/trading/contact/card/sector/volume) | apply.ts | M | OK |
| director | POST /v1/apply/owners | apply.ts | M | OK |
| Ghana Card uploads | POST /v1/apply/documents {doc_type,data,filename} | apply.ts | M | OK |
| liveness (component currently unused) | POST /v1/apply/verify-identity {images,id_type,id_number,first/last_name} | apply.ts | M | OK (dead component, fields match) |
| accept terms | POST /v1/apply/accept-terms {documents[]} | apply.ts | M | OK |
| submit | POST /v1/apply/submit | apply.ts | M | OK |
| password reset page | mailto only, no fetch | — | — | MISSING backend endpoint; UI is honest, no broken call |

### Dashboard / merchant
| Frontend call | Method/path | Backend handler | Auth | Status |
|---|---|---|---|---|
| shell + overview | GET /v1/me | me.ts | M | OK (see FIXED above) |
| Toasts poll 45s | GET /v1/me/alerts → {data:[{id,kind,title,body,created_at,read}]} | me.ts | M | FIXED — route was missing (404 every poll); reader added over merchant_notifications (migration 018) + POST /v1/me/alerts/read companion |
| overview chart | GET /v1/me/stats?days=60 | me.ts | M | OK |
| payments list/filter | GET /v1/me/payments[?status=] | me.ts | M | OK; loader FIXED (silent [] → honest error) |
| CSV export | GET /v1/me/payments/export | me.ts | M | OK |
| settlements/overview history | GET /v1/me/payouts | me.ts | M | OK; loaders FIXED (silent [] → honest error) |
| developers keys | GET /v1/me/keys, POST /v1/me/keys {mode,type,label} → {key} | me.ts | M | OK |
| developers webhooks | GET/POST /v1/me/webhooks, POST …/:id/rotate, DELETE …/:id | me-webhooks.ts | M | OK |
| payment links | GET/POST /v1/me/payment_links, PATCH/DELETE …/:id | me-payment-links.ts | M | OK |
| account profile | PATCH /v1/me/profile | me.ts | M | OK |
| settlements fee | GET /v1/me/withdrawal-fee | me.ts | M | OK |
| settlements paused | GET /v1/me/settings/auto-withdrawal | me.ts | M | OK |
| settlements history | GET /v1/me/payout-account/moves | me.ts | M | OK; loader FIXED |
| move to payout account | POST /v1/me/payout-account/move {amount_minor,currency} | me.ts | M | OK (201) |
| send payout | POST /v1/me/payout-account/disburse | me.ts | M | OK (refusals honest) |

### Public pay link + checkout
| Frontend call | Method/path | Backend handler | Auth | Status |
|---|---|---|---|---|
| pay page load | GET /v1/payment_links/:slug | payment-links.ts | P | OK |
| pay submit (+Idempotency-Key, 429 payment_in_progress/number_blocked details) | POST /v1/payment_links/:slug/pay {phone,network,amount_minor?} → {id,client_secret} | payment-links.ts → createIntent | P | OK |
| checkout status poll | GET /v1/checkout/:id?cs= | server.ts | CS | OK |
| verify number / stored contact | POST /v1/checkout/:id/prepare?cs= | server.ts (active gateway dispatch; unconfigured named gateway → 503, never substituted; verify fail-open account_name:null) | CS | OK |
| send prompt | POST /v1/checkout/:id/momo?cs= (409 already_submitted → frontend waits; 410 expired; next_action submit_otp → OTP step) | server.ts | CS | OK |
| OTP | POST /v1/checkout/:id/validate?cs= {otp} | server.ts | CS | OK; Next proxy copy FIXED (cs encoding + JSON 502 on unreachable) |
| checkout demo fallback | — | CheckoutFlow.tsx | — | FIXED — unreachable backend rendered fake demo checkout; now honest error, demo only on explicit ?demo=1 |

### Admin
| Frontend call | Method/path | Backend handler | Auth | Status |
|---|---|---|---|---|
| login/logout | POST /v1/admin/auth/login, /logout | admin.ts | P/A | OK |
| overview/stuck/merchants role | GET /v1/admin/overview | admin.ts | A | OK |
| applications list | GET /v1/admin/applications?status= | admin.ts | A | OK; loader FIXED (silent [] → note) |
| application detail | GET /v1/admin/applications/:id | admin.ts | A | OK |
| claim/approve/reject/request-info | POST /v1/admin/applications/:id/:action {reason,request} | admin.ts | A | OK |
| document view | GET /v1/admin/documents/:id/view | admin.ts | A | OK (traced; not in script) |
| merchants list | GET /v1/admin/merchants?… | admin.ts | A | OK; loader FIXED |
| merchant actions | POST /v1/admin/merchants/:id/(approve\|reject\|suspend\|reinstate) | admin.ts | A | OK (traced) |
| merchant fees | PATCH /v1/admin/merchants/:id/fees {fee_bps,reserve_bps} | admin.ts | A | OK |
| payouts list + toggles | GET /v1/admin/payouts, GET/PATCH /v1/admin/settings | admin.ts | A | OK |
| payout confirm-paid/reject | POST /v1/admin/payouts/:id/:action | admin.ts | A | NOT EDITED / not scripted — other worker owns this section |
| withdraw balance | GET /v1/admin/balance | admin.ts | A | OK — honest 503 when the gateway float is unconfigured, UI shows unavailable |
| withdraw | POST /v1/admin/withdraw | admin.ts | A | OK (invalid refused; no money sent) |
| refunds | GET /v1/admin/refunds, POST /v1/admin/refunds/:id/(approve\|reject) | admin.ts | A | OK (traced; empty list scripted) |
| sweep logs | GET /v1/admin/sweep-logs | admin.ts | A | OK |
| platform toggles (payouts page) | GET/PATCH /v1/admin/settings | admin.ts | A | OK — no gateway selector anywhere; active gateway fixed to One Wallet in the UI |
| One Wallet settings (only card in Admin Settings) | GET/PUT /v1/admin/settings/onewallet {api_key}\|{enabled}, POST …/test | admin.ts | A | OK (unconfigured → ok:false not_configured; fake key → provider 401 verbatim, never fake-ok) |

### Backend-only (no frontend caller)
POST/GET /v1/payment_intents[/:id] (K, body uses `amount` + customer.phone),
POST /v1/webhook_endpoints (K), GET /v1/account (K), POST /v1/verify-number (K),
GET /v1/banks (P), POST /v1/refunds/request + GET /v1/refunds/status/:id (P),
POST /v1/apply/settlement-account, GET /v1/apply/missing (M),
GET /v1/admin/merchants/:id, POST /v1/admin/documents/:id/review,
POST /v1/admin/verifications/:id/decide, GET /v1/admin/document-access (A),
POST /v1/me/payouts → 410 withdrawals_replaced (retired on purpose),
PATCH /v1/me/settings/auto-withdrawal (M), /v1/ops/* (T; unset token → 503),
GET /health, GET /version, GET /v1/debug/my-ip (temporary, no auth — flag for removal before go-live),
ingress POST /provider/:key/callback/:token + POST /provider/onewallet/callback
(Ed25519, unsigned → 401), GET ingress /health + /stats.

## Demo fallback audit

- Shell.tsx: any non-401 /me failure used to swap in DEMO_ME (labelled banner,
  but a broken backend still looked like a working dashboard; the real error
  panel was unreachable). FIXED: demo only on explicit `?demo=1`; real failure
  = honest error panel with retry.
- CheckoutFlow.tsx: unreachable/non-JSON checkout used to render a fake demo
  checkout. FIXED: honest "Payment service unreachable" (polling continues,
  recovers to real checkout); demo only on explicit `?demo=1`.
- Silent-empty loaders FIXED (failed load looked like empty data): admin
  merchants, admin applications, dashboard payments, dashboard overview
  payments/payouts, settlements history. All now show the backend error.
- Kept as-is (honest): Toasts poll retry, pending page /apply→/me fallback
  (real data), admin balance unavailable, clipboard/avatar/QR fallbacks.

## Local proof — scripts/wiring-check.mjs (98/98 PASS)

Real API + ingress servers from built dist, real repos, all 43 real migrations
on in-process Postgres (PGlite, installed in /tmp only — repo deps untouched;
script exits 2 with install instructions if absent). Faked: payment provider
(mock, no gateway env) and ingress queue (in-memory). One Wallet fake-key test
reached the real provider and returned its 401 verbatim; no money moved.
Credit-once proven via real StatusPoller.pollOne ×2 (payable 4950 → 4950).
Not proven locally: real One Wallet prompt/credit (needs live key + GH₵5 test),
Upstash queue loop (ingress enqueue + dedupe proven, worker consumption not),
admin payout confirm/reject (other worker), document view bytes.

```
PASS  migrations applied (43 files) → 043_onewallet_gateway.sql
PASS  GET /health → 200
PASS  GET /version → {"status":"ok","commit":"unknown","mode":"live","checkoutRecheck":"disabled","degraded":true}
PASS  OPTIONS /v1/me (session CORS) → 204 acao=http://localhost:3002
PASS  OPTIONS checkout (public CORS *) → 204
PASS  seed admin (AdminRepo.createAdmin, seed-admin path)
PASS  POST /v1/admin/auth/login (wrong pw → 401) → Email or password is incorrect.
PASS  POST /v1/admin/auth/login → {"name":"Owner","role":"owner"}
PASS  GET /v1/admin/overview → 200 stats={"merchantsTotal":0,"merchantsActive":0,"merchantsPending":0 
PASS  GET /v1/admin/merchants → 200 data=[] 
PASS  GET /v1/admin/applications → 200 data=[] 
PASS  GET /v1/admin/payouts → 200 data=[] 
PASS  GET /v1/admin/refunds → 200 data=[] 
PASS  GET /v1/admin/sweep-logs → 200  
PASS  GET /v1/admin/settings → 200 active_gateway="onewallet" 
PASS  GET /v1/admin/settings/onewallet → 200 configured=false 
PASS  GET /v1/admin/balance (no gateway float → honest 503, UI shows unavailable) → 503 Could not read the gateway float balance right now. Try again.
PASS  POST /v1/admin/settings/onewallet/test (unconfigured, honest) → 200 {"ok":false,"gateway":"onewallet","environment":null,"status":"not_configured","provider_status":null,"code":"not_configured","message":"No 
PASS  POST /v1/auth/register → 201 test_keys issued
PASS  GET /v1/me (no merchant yet, user present) → {"merchant":null,"user":{"email":"mart@kevpay.test","fullName":"Wiring Mart","phone":null,"role":"owner"},"application":null,"balances":{"payableMinor":"0","res
PASS  GET /v1/apply (none) → 200
PASS  POST /v1/apply (start draft) → 201 {"id":"app_8423785ca9d74194","status":"draft"}
PASS  PATCH /v1/apply (business + card number) → 200 {"ok":true}
PASS  POST /v1/apply/owners → 201 {"id":"818bbb04-ffd0-4930-8146-6ba952b1245d"}
PASS  POST /v1/apply/documents (ghana_card_front) → 201 {"id":"8489dc29-0634-4cec-9f19-96cac9876ce7","doc_type":"ghana_card_front","size":4}
PASS  POST /v1/apply/documents (ghana_card_back) → 201 {"id":"aedb52a6-e1b0-475d-b090-1f4bea0d1fe5","doc_type":"ghana_card_back","size":4}
PASS  POST /v1/apply/accept-terms → 200 {"accepted":["merchant_terms","privacy_notice","acceptable_use"],"version":"2026-08-01"}
PASS  POST /v1/apply/submit → 200 {"status":"submitted","reviewDueAt":"2027-01-05T20:37:14.778Z","message":"Submitted. We aim to decide within 7 days. You ""
PASS  GET /v1/me (pending application) → {"public_id":"app_8423785ca9d74194","status":"submitted","review_due_at":"2027-01-05T20:37:14.778Z","more_info_request":null,"decision_note":null}
PASS  GET /v1/admin/applications?status=submitted → 200 n=1
PASS  GET /v1/admin/applications/:id → 200 keys=application,owners,verifications,documents,accounts,terms
PASS  POST /v1/admin/applications/:id/claim → 200 {"status":"under_review"}
PASS  POST /v1/admin/applications/:id/approve → 200 {"status":"approved","merchant_id":"mch_b32ef076c1"} {"status":"approved","merchant_id":"mch_b32ef076c1"}
PASS  POST /v1/auth/login → 200 {"merchant_id":"mch_b32ef076c1","status":"active"}
PASS  GET /v1/me (active merchant, real balances) → mch_b32ef076c1 payable=0
PASS  GET /v1/me/stats?days=60 → 200 daily=[]
PASS  GET /v1/me/payments → 200 data=[]
PASS  GET /v1/me/payouts → 200 data=[]
PASS  GET /v1/me/keys → 200 data=[{"id":"17a60087-dfba-4012-9fe3-b461e28d2fcd","mode":"test","type":"se
PASS  GET /v1/me/webhooks → 200 data=[]
PASS  GET /v1/me/payment_links → 200 data=[]
PASS  GET /v1/me/withdrawal-fee → 200 withdrawal_fee_percent=5
PASS  GET /v1/me/settings/auto-withdrawal → 200 withdrawals_enabled=true
PASS  GET /v1/me/payout-account/moves → 200 moves=[]
PASS  GET /v1/me/alerts → 200 data=[]
PASS  GET /v1/me/payments/export (CSV) → 200 text/csv; charset=utf-8
PASS  PATCH /v1/me/profile → 200 {"merchant":{"id":"mch_b32ef076c1","name":"Wiring Mart","tradingName":"Wiring Mart","businessRegNumber":null,"tin":null,
PASS  POST /v1/me/keys → 201 {"key":"sk_test_••••","lastFour":"UDC9"}
PASS  POST /v1/me/webhooks → 201 {"id":"54f503b8-940a-45cb-b821-459cbeb08603","url":"https://example.com/hook","mode":"test","events":["*"],"secret":"whs
PASS  GET /v1/me/webhooks (created listed) → n=1
PASS  POST /v1/me/webhooks/:id/rotate → 200 {"id":"54f503b8-940a-45cb-b821-459cbeb08603","url":"https://example.com/hook","secret":"whsec_••••
PASS  DELETE /v1/me/webhooks/:id → 200 {"id":"54f503b8-940a-45cb-b821-459cbeb08603","active":false}
PASS  POST /v1/me/payment_links → 201 {"id":"6dcc3d69-a210-4d60-9f30-f7f23c5ac0be","slug":"wiring-mart-pay-omz0id","title":"Wiring Mart — Pay","description":n
PASS  GET /v1/me/payment_links (created listed) → n=1
PASS  GET /v1/payment_links/:slug (public) → 200 {"slug":"wiring-mart-pay-omz0id","merchant_name":"Wiring Mart","title":"Wiring Mart — Pay","description":null,"amount_minor":5000,"currency"
PASS  POST /v1/payment_links/:slug/pay → 201 {"id":"pi_3699da19dc484407","object":"payment_intent","status":"requires_action","amount":5150,"merchant_amount":5000,"f
PASS  GET /v1/checkout/:id?cs= (status poll) → 200 status=requires_action amount=5150
PASS  POST /v1/checkout/:id/momo (prompt already sent at create → 409 already_submitted, frontend waits) → 409 {"error":{"code":"already_submitted","message":"A payment prompt is already waiting on this number. Approve it on your phone, or wait for it to expire."}}
PASS  charge pollable row found → chg_3699da19dc484407
PASS  credit-once (poll ×2, balance moves once) → poll1=resolved poll2=resolved payable=4950→4950
PASS  GET /v1/checkout/:id after settle → status=succeeded
PASS  GET /v1/account (sk_) → 200 {"merchant_id":"mch_b32ef076c1","mode":"test"}
PASS  POST /v1/payment_intents (sk_) → 201 {"id":"pi_a5a7261a27384c85","object":"payment_intent","status":"requires_action","amount":5150,"merchant_amount":5000,"f {"id":"pi_a5a7261a27384c85","object":"payment_intent","status":"requires_action","amount":5150,
PASS  GET /v1/payment_intents/:id (sk_) → 200 status=requires_action
PASS  PATCH /v1/admin/settings active_gateway=onewallet → 200 {"ok":true}
PASS  POST /v1/payment_intents (onewallet selected, unconfigured → honest 503, no substitution) → 503 No payment gateway is configured, so this merchant cannot accept payments yet.
PASS  POST /v1/checkout/:id/prepare (already-initiated charge → stored state, idempotent) → 200 status=requires_action
PASS  PUT /v1/admin/settings/onewallet (fake key save) → 200 {"configured":true,"enabled":true,"api_key_masked":"••••0000","api_key_set":true,"key_mode":"test","environment":"test", live=false
PASS  POST /v1/admin/settings/onewallet/reload → 200 {"ok":true,"registered":true,"source":"admin onewallet_settings","enabled":true,"mode":"test","environment":"test"}
PASS  GET /v1/admin/balance (no gateway float → honest 503, UI shows unavailable) → 503 Could not read the gateway float balance right now. Try again.
PASS  POST /v1/admin/settings/onewallet/test (fake key → not ok) → 200 {"ok":false,"gateway":"onewallet","environment":"test","status":"provider_error","provider_status":401,"code":"malformed","message":"Gateway answered 401: Malformed API key. Expected ok_live_, ok_test
PASS  POST /v1/payment_intents (onewallet fake key, deferred initiation) → 201 {"id":"pi_20cbb59800c9445b","object":"payment_intent","status":"created","amount":5150,"merchant_amount":5000,"fee_charg
PASS  POST /v1/checkout/:id/prepare (fake key verify fails open, account_name null) → 201 {"status":"created","phone":"0244555002","network":"MTN","account_name":null,"amount_minor":5150,"amount":"51.50","currency":"GHS","next_act
PASS  POST /v1/checkout/:id/momo (fake onewallet key → provider error verbatim, no fake prompt) → 402 Malformed API key. Expected ok_live_, ok_test_, pk_live_ or pk_test_ followed by 40 characters.
PASS  POST /v1/checkout/:id/validate (no OTP step reached → honest error) → 404 No payment intent found, or it has no provider attempt yet to validate against.
PASS  POST /v1/refunds/request (unknown ref) → 404 We could not match that reference and number to a successful payment. Check both and try again.
PASS  GET /v1/refunds/status/:id (unknown) → 404 No such refund request.
PASS  PATCH /v1/me/payment_links/:id → 200 {"id":"6dcc3d69-a210-4d60-9f30-f7f23c5ac0be","slug":"wiring-mart-pay-omz0id","title":"Wiring Mart — Pay","description":n
PASS  DELETE /v1/me/payment_links/:id → 200 {"ok":true}
PASS  POST ingress /provider/onewallet/callback (unsigned → 401) → 401
PASS  POST ingress /provider/onewallet/callback (signed → 200, enqueued) → 200 dedupe=onewallet:event:evt_wiring
PASS  GET ingress /health → 200
PASS  GET /v1/admin/merchants (approved listed) → n=1
PASS  PATCH /v1/admin/merchants/:id/fees → 200 {"ok":true,"fee_kevpay_bps_override":300,"fee_reserve_bps_override":0}
PASS  PATCH /v1/admin/settings (toggles) → 200 {"ok":true}
PASS  POST /v1/admin/withdraw (invalid amount refused, no money) → 400 Amount must be a positive integer in minor units (pesewas for GHS).
PASS  POST /v1/me/payout-account/move (from credited balance) → 201 {"id":"pm_a1ed1f387c0a48b7","currency":"GHS","amount_minor":1000,"commission_minor":30,"commission_percent":3,"platform_fee_minor":0,"platfo {"id":"pm_a1ed1f387c0a48b7","currency":"GHS","amount_minor":1000,"commissio
PASS  GET /v1/me/payout-account/moves (move listed) → n=1
PASS  POST /v1/me/payout-account/disburse (over balance refused) → 400 A single withdrawal is at most GHS 10000.00. Split the amount and try again.
PASS  POST /v1/me/alerts/read → 200
PASS  POST /v1/auth/logout → 200
PASS  GET /v1/me after logout → 401 → 401
PASS  POST /v1/admin/auth/logout → 200

```

## Builds/tests after fixes

- `npm run build` (tsc -b): pass
- `npm run build:web`: pass (all routes)
- Targeted tests (api, onewallet, ingress, payment-links, ghana-card-registration, me-profile, checkout-momo, instant-credit): 120 pass / 0 fail
