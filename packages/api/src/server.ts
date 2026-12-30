// Surcharge: 639245840566332085
/**
 * The merchant-facing API. This is the front door.
 *
 * Everything a merchant can do goes through here, authenticated by a secret
 * key, and no merchant ever learns which gateway carried their payment.
 *
 * DESIGN NOTES
 *
 * Idempotency wraps every mutating route, not just the ones that felt risky.
 * A merchant's HTTP client retries on timeout by default, and the request most
 * likely to time out is the one that reached the gateway — so the naive path is
 * exactly the double-charge path.
 *
 * Errors carry a machine-readable `code` and a human `message`. The message is
 * written for the developer reading it at 2am with a customer on the phone, not
 * for a log aggregator.
 *
 * No framework: node:http, same as ingress. The routing here is a handful of
 * paths and the dependency surface of a payment API is worth keeping small.
 */

import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

import { parseApiKey, verifyKeyHash, authenticate, httpStatusFor, type MerchantStatus } from '@kevpay/identity';
import type { ChargeRow, IdentityRepo, PaymentsRepo, WebhookRepo, Vault, Mode } from '@kevpay/db';
import { handleAuthRoutes, type AuthDeps } from './admin.js';
import { handleMeRoutes, type MeDeps } from './me.js';
import { handleApplyRoutes, type ApplyDeps } from './apply.js';
import { handleOpsRoutes, type OpsDeps } from './ops.js';
import { handlePaymentLinkRoutes } from './payment-links.js';
import { handleRefundRoutes, type RefundDeps } from './refunds.js';
import { checkWebhookUrl, insertMerchantNotification, customerFeeMinor, MAX_DEPOSIT_MINOR, resolveGatewayKey, getCommissionSettings, DEFAULT_COMMISSION } from '@kevpay/db';
import { FAIL_LIMIT, getInFlightInitiation, getPhoneBlock, normaliseGhPhone, recordInitiationFailure, type PhoneBlockInfo } from './phone-guard.js';
import { mintWebhookSecret } from '@kevpay/identity';
import type { PaymentProvider, ProviderContext } from '@kevpay/providers-contract';
import { money, toDecimalString } from '@kevpay/providers-contract';
import { maskPhone, redact } from '@kevpay/providers-shared';
import { ensureOneWalletProvider } from './providers.js';
import { frontendOrigins, checkoutBaseUrl } from './env-derive.js';
export { frontendOrigins, checkoutBaseUrl, servicePublicBaseUrl, derivedOpsToken, derivedStatsToken } from './env-derive.js';

const MAX_BODY_BYTES = 64 * 1024;

/** Advisory verify-number deadline: fail open without a name. */
const LOOKUP_DEADLINE_MS = 700;

/** [KEVPAY-TIMING] step timing, ms only, never secrets/phones. */
function timing(log:(l:'info'|'warn'|'error',m:string,f?:Record<string,unknown>)=>void, step:string, t0:number, fields:Record<string,unknown>={}):void{
  log('info', `[KEVPAY-TIMING] ${step}`, { ms: Math.round(performance.now()-t0), ...fields });
}

/* ------------------------------------------------------------------ *
 * Cross-origin browser calls (2026-11-23).
 *
 * The web UI may call this API straight at its host (when
 * NEXT_PUBLIC_KEVPAY_API_URL is set), not only through the
 * frontend's same-origin rewrite — so the browser
 * enforces CORS on every call. The session cookie is
 * SameSite=None; Secure in production, which only rides along
 * when the response explicitly allows this origin AND
 * credentials: a bare `*` blocks credentialed fetches.
 *
 * Only exact frontend origins ever get credentials. Anything
 * else keeps the old `*` (no credentials) behaviour — the
 * public checkout routes are called without cookies and must
 * work from any page that hosts them. The allowlist is the ONE
 * frontend env var: CORS_ORIGIN (see env-derive.ts), plus local
 * dev always. Read per request.
 * ------------------------------------------------------------------ */
/**
 * Routes that read the session cookie (login, logout, the
 * cookie-authenticated dashboard at /v1/me/*, the admin console,
 * and the application flow, which reads the merchant session
 * too — apply.ts resolves MERCHANT_COOKIE). Every other route
 * is key-, secret- or capability-authenticated and needs no
 * cookie, so it keeps the public `*` answer.
 */
function isSessionRoute(path: string): boolean {
  return (
    path.startsWith('/v1/auth/') ||
    path.startsWith('/v1/admin/') ||
    path.startsWith('/v1/me') ||
    path.startsWith('/v1/apply')
  );
}

/**
 * Sets the CORS headers for one response. A session route called
 * from a listed frontend origin gets that origin reflected with
 * credentials allowed; anything else gets the historic `*`.
 * Returns true when credentials were allowed.
 */
function setCorsHeaders(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  const origin = req.headers.origin;
  if (isSessionRoute(path) && origin && frontendOrigins().has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    return true;
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  return false;
}

/** The pre-prompt account check (see ApiConfig.accountHolderCheck). */
export type AccountHolderCheck = (input: { network: 'MTN' | 'TELECEL' | 'AIRTELTIGO'; phone: string; amountMinor?: bigint }) => Promise<
  | { ok: true; name: string }
  | { ok: false; reason: 'no_account' | 'unavailable'; error?: string }
>;

export interface ApiConfig {
  readonly port: number;
  readonly identity: IdentityRepo;
  readonly payments: PaymentsRepo;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly sql?: any;
  /** providerKey → adapter. The routing engine picks; the merchant never does. */
  readonly providers: Map<string, PaymentProvider>;
  readonly defaultProviderKey: string;
  readonly callbackBaseUrl: string;
  /**
   * The mode this process booted in — hardcoded 'live' in the
   * service runtime (minimal-env backend, no KEVPAY_MODE); tests
   * inject 'test' explicitly. Surfaced on GET /version. Absent
   * reads as 'live', the runtime default.
   */
  readonly mode?: Mode;
  /**
   * When set, the kevPay fee is added ON TOP of the merchant-requested
   * amount and charged to the customer, rather than deducted from what the
   * merchant receives. Off by default — this changes what the customer
   * actually pays, so it must be an explicit opt-in.
   *
   * The fee is computed once here and pinned onto the charge row
   * (kevpay_fee_minor, set at creation) so the settlement worker
   * (callback-worker.ts) uses this exact figure instead of recomputing
   * calculateFees against the grossed-up charge amount — see
   * payments-repo.ts and callback-worker.ts for the full chain.
   *
   * OPEN QUESTION, not yet decided: whether gateway/reserve fees should
   * also be surcharged to the customer in this mode, or continue being
   * deducted from the merchant as before. The current implementation only
   * surcharges the kevpay cut; gateway/reserve fees are zeroed on the
   * pinned settlement path. Confirm this is the intended behavior before
   * relying on it for a merchant/provider combination with non-zero
   * gateway or reserve fees.
   *
   * UPDATE (2026-10-07 fee model): the platform commission is no longer
   * charged at charge time at all — it moved to withdrawals. The create
   * handler therefore pins 0 in this mode (the pin survives so these
   * charges keep their pinned settlement path, and so historical
   * charges with real pins settle exactly as they were created). The
   * `kevpayBps` field is retained on this config shape for host
   * compatibility but no longer prices anything.
   *
   * UPDATE (2026-10-14 fee model): the customer-borne fee is now the
   * ONLY mode — every charge grosses up by CUSTOMER_FEE_BPS and pins
   * that fee (see createPaymentIntent). `customerPaysFee` no longer
   * gates anything; the field remains only for host compatibility.
   */
  readonly feeConfig?: { kevpayBps: number; customerPaysFee: boolean };
  /**
   * Instant-credit re-check (owner order, 2026-11-27). When set, the
   * public checkout read (GET /v1/checkout/:id) re-queries the
   * gateway at once for a charge that is still settleable, through
   * the one settlement pipeline — see checkout-recheck.ts. Absent →
   * the route only re-reads the stored status (the old behaviour).
   * Never throws; the route falls back to the stored status.
   */
  readonly recheckCharge?: (chargePublicId: string) => Promise<import('./checkout-recheck.js').RecheckOutcome>;
  /**
   * Whether the instant-credit re-check actually loaded (owner order,
   * 2026-11-27 — never-again guardrail). The re-check's StatusPoller
   * is loaded by dynamic import in main.ts; when that import fails
   * (the 2026-11-27 exports-map bug: `@kevpay/worker/status-poller`
   * was not in the worker package's exports, so the built api could
   * not load it while tests passed), recheckCharge stays unset and
   * checkout reads silently return stored status only. That failure
   * must be LOUD: main.ts logs it as an ERROR at boot, and this flag
   * — false when the import failed, true when it loaded — is surfaced
   * on GET /version as `checkoutRecheck: 'enabled' | 'disabled'` so
   * the degraded state is visible without reading logs. Absent (tests
   * and hosts that never wire a re-check) reads as 'disabled'.
   */
  readonly checkoutRecheckEnabled?: boolean;
  /** Override for LOOKUP_DEADLINE_MS (ms). Tests only. */
  readonly lookupDeadlineMs?: number;
  /** Optional pre-prompt account check; absent = no check. */
  readonly accountHolderCheck?: AccountHolderCheck;
  /** Active gateway resolver — always 'onewallet'. */
  readonly resolveActiveGatewayKey?: () => Promise<string | null>;
  /** Per-gateway account checker (One Wallet). */
  readonly accountHolderCheckForGateway?: (gatewayKey: string) => AccountHolderCheck | undefined;
  /** Explicit number-verification checker for POST /v1/verify-number. */
  readonly numberVerification?: AccountHolderCheck;
  /** Optional: without these, endpoint registration returns 501. */
  readonly webhooks?: WebhookRepo;
  readonly vault?: Vault;
  /** Present enables /v1/auth/* and the whole /v1/admin/* console. */
  readonly authDeps?: AuthDeps;
  /** Present enables the cookie-authenticated dashboard API at /v1/me/*. */
  readonly meDeps?: MeDeps;
  /** Present enables the ops-token payout loop API at /v1/ops/*. */
  readonly opsDeps?: OpsDeps;
  /** Present enables the merchant application flow at /v1/apply/*. */
  readonly applyDeps?: ApplyDeps;
  /** Present enables the public customer refund endpoints at /v1/refunds/*. */
  readonly refundDeps?: RefundDeps;
  // 'debug' included because this logger is handed to provider adapters via
  // ProviderContext, and their signature accepts it.
  readonly log?: (level: 'debug' | 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => void;
}

interface AuthedRequest {
  merchantId: string;
  merchantPublicId: string;
  mode: Mode;
  apiKeyId: string;
}

export type ApiHandler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * The API as a bare request handler, so the combined service
 * (packages/service) can mount it on the SAME port as webhook
 * ingress — one process, one port (owner order, 2026-12-29).
 * createApiServer below is the standalone dev fallback only.
 */
export function createApiHandler(cfg: ApiConfig): ApiHandler {
  const log = cfg.log ?? ((level, msg, fields) => console.log(JSON.stringify({ level, msg, ...fields })));

  return (req, res) => {
    // One short id per request, returned on the generic 500 below and
    // logged on the matching 'unhandled api error' line — so a caller
    // who hits a 500 can quote the id and the exact throw is findable
    // in the Railway api logs. Random hex: no internals leak through
    // it, and it is the ONLY new field on that error shape.
    const requestId = `req_${randomBytes(8).toString('hex')}`;
    route(req, res, cfg, log).catch((err) => {
      log('error', 'unhandled api error', { requestId, error: String(err), stack: (err as Error).stack });
      if (!res.headersSent) {
        sendError(res, 500, 'internal_error', 'Something went wrong on our side. If this persists, contact support.', requestId);
      }
    });
  };
}

export function createApiServer(cfg: ApiConfig): Server {
  const server = createServer(createApiHandler(cfg));
  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;
  return server;
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  cfg: ApiConfig,
  log: NonNullable<ApiConfig['log']>,
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;

  // CORS — applied to every response, not just the checkout/momo routes.
  // `send()` itself never set this, so any browser (Vercel-hosted test
  // consoles included) calling a normal /v1/* route would have the
  // preflight pass but the actual response get blocked client-side with
  // no server-side error to explain why. Session routes called from a
  // listed frontend origin get that origin reflected with credentials
  // allowed; everything else keeps the public `*` (see setCorsHeaders).
  setCorsHeaders(req, res, path);

  // CORS preflight — answered FIRST, before any route dispatch.
  // The auth/admin/me/apply handlers all demand a session and
  // 401 an OPTIONS request that carries no cookie, so a preflight
  // that reaches them never gets an HTTP-ok status and the browser
  // blocks the real request (this broke admin sign-in: the
  // preflight to /v1/admin/auth/login came back 401). A session
  // route preflight from a listed frontend origin gets that origin
  // reflected with credentials allowed; everything else keeps the public star.
  if (req.method === 'OPTIONS') {
    const origin = req.headers.origin;
    const headers: Record<string, string> = {
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key',
      'Access-Control-Max-Age': '86400',
    };
    if (isSessionRoute(path) && origin && frontendOrigins().has(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Vary'] = 'Origin';
    } else {
      headers['Access-Control-Allow-Origin'] = '*';
    }
    res.writeHead(204, headers);
    res.end();
    return;
  }

  if (req.method === 'GET' && path === '/health') {
    return send(res, 200, { status: 'ok' });
  }

  // Public build identity (added 2026-11-27): the deployed commit,
  // so a deploy can be verified without an API key. Railway sets
  // RAILWAY_GIT_COMMIT_SHA on deploys from GitHub; Vercel sets
  // VERCEL_GIT_COMMIT_SHA. 'unknown' when neither is present (a
  // local run). No version endpoint existed before this — GET
  // /v1/version only ever answered 401 from the generic auth gate,
  // which proves nothing about the running build.
  if (req.method === 'GET' && path === '/version') {
    // checkoutRecheck (2026-11-27 never-again guardrail): 'disabled'
    // means the instant-credit re-check failed to load at boot — the
    // checkout page still works, but a payment approved on the handset
    // only credits on the next worker sweep instead of the next page
    // poll. `degraded` is true exactly then, so a deploy check can
    // treat it as a failure without reading the boot log.
    const recheckEnabled = cfg.checkoutRecheckEnabled === true;
    return send(res, 200, {
      status: 'ok',
      commit: process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA ?? 'unknown',
      // The mode the API booted in: 'live' hardcoded in the
      // service runtime; tests inject 'test'. The worker sweeps
      // both modes regardless.
      mode: cfg.mode ?? 'live',
      checkoutRecheck: recheckEnabled ? 'enabled' : 'disabled',
      degraded: !recheckEnabled,
    });
  }

  // Public — no auth, no client_secret. This is reference data (a list of
  // Nigerian/Ghanaian bank names and codes), needed by the checkout page
  // BEFORE a payment method is even chosen, so it cannot be gated behind
  // the same client_secret the rest of /v1/checkout/ uses.
  // Public pricing — admin-variable commission, read fresh from DB
  // every request (no cache). Homepage/docs render these variables.
  if (req.method === 'GET' && path === '/v1/pricing') {
    const sql = (cfg as any).sql;
    const c = sql ? await getCommissionSettings(sql) : { ...DEFAULT_COMMISSION };
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, {
      customer_fee_bps: c.customerFeeBps, customer_fee_percent: c.customerFeeBps / 100,
      settlement_fee_bps: c.settlementFeeBps, settlement_fee_percent: c.settlementFeeBps / 100,
      withdrawal_commission_bps: c.withdrawalCommissionBps, withdrawal_commission_percent: c.withdrawalCommissionBps / 100,
      payout_platform_fee_bps: c.payoutPlatformFeeBps, payout_platform_fee_percent: c.payoutPlatformFeeBps / 100,
      source: sql ? 'admin' : 'default',
    });
  }

  if (req.method === 'GET' && path === '/v1/banks') {
    const country = url.searchParams.get('country');
    if (country !== 'NG' && country !== 'GH') {
      return sendError(res, 400, 'invalid_country', 'country must be NG or GH.');
    }
    if (!cfg.providers || !cfg.defaultProviderKey) {
      return sendError(res, 501, 'not_configured', 'No payment provider configured.');
    }
    const provider = cfg.providers.get(cfg.defaultProviderKey);
    if (!provider || !('listBanks' in provider) || typeof provider.listBanks !== 'function') {
      return sendError(res, 501, 'not_supported', 'Bank list is not available for the active gateway.');
    }
    const result = await provider.listBanks(country, {
      correlationId: `banks-${country}-${Date.now()}`,
      log,
      recordAttempt: () => {},
    });
    if (!result.ok) {
      return sendError(res, 502, 'gateway_error', result.error.message);
    }
    return send(res, 200, { data: result.value });
  }

  if (!path.startsWith('/v1/')) {
    return sendError(res, 404, 'not_found', `No such endpoint: ${path}`);
  }

  // Auth and admin routes carry their OWN session-cookie
  // authentication, so they must be matched BEFORE the API-key
  // check below. Otherwise a browser that has never held an API
  // key gets "No Authorization header" when trying to sign in,
  // which is exactly backwards.
  if (cfg.authDeps && (path.startsWith('/v1/auth/') || path.startsWith('/v1/admin/'))) {
    const handled = await handleAuthRoutes(req, res, path, cfg.authDeps);
    if (handled) return;
  }

  // The dashboard API is cookie-authenticated, so it must also be
  // matched before the API-key check. A browser holds a session,
  // never a secret key.
  if (cfg.meDeps && path.startsWith('/v1/me')) {
    const handled = await handleMeRoutes(req, res, path, cfg.meDeps);
    if (handled) return;
  }

  // The ops API is token-authenticated (no session, no API key), so
  // it too must be matched before the API-key check below.
  if (cfg.opsDeps && path.startsWith('/v1/ops')) {
    const handled = await handleOpsRoutes(req, res, path, cfg.opsDeps);
    if (handled) return;
  }

  if (cfg.applyDeps && path.startsWith('/v1/apply')) {
    const handled = await handleApplyRoutes(req, res, path, cfg.applyDeps);
    if (handled) return;
  }

  // The public refund endpoints are capability-authenticated (the
  // payment reference + the paying number verify the request; the
  // rfd_ id is the status capability), so they too are matched
  // before the API-key check.
  if (cfg.refundDeps && path.startsWith('/v1/refunds')) {
    const handled = await handleRefundRoutes(req, res, path, {
      ...cfg.refundDeps,
      readBody: (r) => readBody(r, MAX_BODY_BYTES),
    });
    if (handled) return;
  }

  // Public OTP validate route - authenticated by client_secret
  const publicValidateMatch = /^\/v1\/checkout\/([A-Za-z0-9_]+)\/validate$/.exec(path);
  if (req.method === 'POST' && publicValidateMatch) {
    const url = new URL(req.url ?? '/', `http://localhost`);
    const cs = url.searchParams.get('cs');
    if (!cs) return sendError(res, 401, 'client_secret_required', 'Pass ?cs=cs_... in the URL.');

    // FIXED: this used to always resolve `cfg.defaultProviderKey` — the
    // GLOBAL default — rather than whichever gateway actually handled THIS
    // charge. That's silently wrong the moment two charges route to two
    // different gateways, which is the entire point of routing at all: an
    // OTP for a charge that landed on gateway B would get validated against
    // gateway A's adapter instead. See findIntentWithHandlingProvider().
    const resolved = await cfg.payments.findIntentWithHandlingProvider(publicValidateMatch[1], cs);
    if (!resolved) return sendError(res, 404, 'not_found', 'No payment intent found, or it has no provider attempt yet to validate against.');

    let body: { otp?: string; provider_ref?: string };
    try {
      body = JSON.parse(await readBody(req, MAX_BODY_BYTES)) as { otp?: string; provider_ref?: string };
    } catch {
      return sendError(res, 400, 'invalid_json', 'Request body is not valid JSON.');
    }
    if (!body.otp) return sendError(res, 400, 'otp_required', 'otp is required.');

    const clientSuppliedRef = body.provider_ref;
    if (clientSuppliedRef && clientSuppliedRef !== resolved.providerRef) {
      log('warn', 'OTP validate: client-supplied provider ref does not match the server-recorded one — using the server-recorded one', {
        intentId: resolved.intentId, clientSuppliedRef, serverRef: resolved.providerRef,
      });
    }

    const provider = cfg.providers.get(resolved.providerKey);
    if (!provider) {
      return sendError(res, 501, 'not_supported', `No adapter registered for provider '${resolved.providerKey}'.`);
    }
    if (!('validateOtp' in provider)) {
      return sendError(res, 501, 'not_supported', `OTP validation is not implemented for provider '${resolved.providerKey}'.`);
    }
    const providerCtx: ProviderContext = {
      correlationId: publicValidateMatch[1],
      log,
      recordAttempt: () => {},
    };
    const result = await (provider as any).validateOtp(resolved.providerRef, body.otp, providerCtx);
    if (!result.ok) return sendError(res, 402, 'otp_invalid', result.error.message);

    // Persist a gateway-issued providerRef if OTP validation
    // returns a different one, so the poller checks the right ref.
    if (result.value.providerRef && result.value.providerRef !== resolved.providerRef) {
      try {
        await cfg.payments.updateAttemptProviderRef(resolved.chargeId, result.value.providerRef);
      } catch (err) {
        log('error', 'FAILED to store gateway provider_ref after OTP validation', {
          intentId: resolved.intentId, providerKey: resolved.providerKey, error: String(err),
        });
      }
    }

    if (result.value.nextAction) {
      cfg.payments.updateIntentNextAction(resolved.intentId, result.value.nextAction).catch(() => {});
    }
    return send(res, 200, { status: result.value.status ?? 'requires_action', next_action: result.value.nextAction });
  }

  // Generic prepare alias: checkout page never names a gateway.
  // POST /v1/checkout/:id/prepare dispatches to One Wallet's
  // verify step below — selected = active, never substituted.
  const prepareMatch = /^\/v1\/checkout\/([A-Za-z0-9_]+)\/prepare$/.exec(path);
  const prepareGateway = prepareMatch && cfg.resolveActiveGatewayKey
    ? await cfg.resolveActiveGatewayKey().catch(() => null)
    : null;
  if (req.method === 'POST' && prepareMatch && prepareGateway !== null && prepareGateway !== 'onewallet') {
    return sendError(res, 503, 'gateway_unavailable', 'Payments are not live yet — no prompt sent.');
  }

  // Public One Wallet checkout route — authenticated by client_secret
  // POST /v1/checkout/:id/onewallet?cs=cs_...
  // Body: { phone: string, network: "MTN" | "TELECEL" | "AIRTELTIGO" }
  //
  // Step 1 of the direct MoMo flow: verify the payer's number via One Wallet
  // POST /verify-number at the grossed charge amount and bind
  // phone + network + account name (when the provider states
  // one) server-side. NOTHING is charged, no prompt sent — only
  // the payer's confirm calls POST /momo, which initiates and
  // branches on next_action (await_prompt / submit_otp / …).
  // Advisory-only, fail OPEN: a lookup that
  // finds no name, is refused, is slow, or cannot run returns
  // 201 with account_name null — the prompt is the final check.
  // Idempotent repeat returns the stored binding (200).
  const oneWalletInitiateMatch = /^\/v1\/checkout\/([A-Za-z0-9_]+)\/(?:onewallet|prepare)$/.exec(path);
  if (req.method === 'POST' && oneWalletInitiateMatch && (!prepareMatch || prepareGateway === 'onewallet')) {
    const owT0 = performance.now();
    const owPublicId = oneWalletInitiateMatch[1];
    const owUrl = new URL(req.url ?? '/', 'http://localhost');
    const owCs = owUrl.searchParams.get('cs');
    if (!owCs) return sendError(res, 401, 'client_secret_required', 'Pass ?cs=cs_... in the URL.');

    const [owIntent, owBodyParsed, owStoredContact, owChargeEarly] = await Promise.all([
      cfg.payments.findIntentByPublicIdAndSecret(owPublicId, owCs),
      readJsonBodyOrEmpty(req).then((b)=>({ok:true as const,b:b as {phone?:string;network?:string}})).catch(()=>({ok:false as const,b:{} as {phone?:string;network?:string}})),
      readStoredIntentContact(cfg, owPublicId),
      cfg.payments.findChargeByPublicId(owPublicId.replace(/^pi_/, 'chg_')),
    ]);
    if (!owIntent) return sendError(res, 404, 'not_found', 'No payment intent found.');
    if (!owBodyParsed.ok) return sendError(res, 400, 'invalid_json', 'Request body is not valid JSON.');
    const owBody = owBodyParsed.b;
    if (!owBody.phone && owStoredContact?.phone) owBody.phone = owStoredContact.phone;
    if (!owBody.network && owStoredContact?.network) owBody.network = owStoredContact.network;
    if (!owBody.phone) return sendError(res, 400, 'phone_required', 'phone is required.');
    if (!owBody.network || !['MTN', 'TELECEL', 'AIRTELTIGO'].includes(owBody.network)) {
      return sendError(res, 400, 'invalid_network', 'network must be MTN, TELECEL or AIRTELTIGO.');
    }

    const owCharge = owChargeEarly;
    if (!owCharge) return sendError(res, 404, 'not_found', 'No charge found.');

    const owStored = (owCharge.nextAction ?? null) as { type?: string; phone?: string; network?: string; account_name?: string | null } | null;
    if (owStored?.type === 'onewallet_ready') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return send(res, 200, {
        status: owCharge.status,
        phone: owStored.phone ?? owBody.phone,
        network: owStored.network ?? owBody.network,
        account_name: owStored.account_name ?? null,
        amount_minor: Number(owCharge.amountMinor),
        currency: owCharge.currency,
        next_action: owStored,
      });
    }

    const owAttemptLive =
      owCharge.status === 'requires_action' || owCharge.status === 'processing' ||
      owCharge.status === 'unknown' || owCharge.status === 'manual_review';
    if (owCharge.status === 'succeeded' || owAttemptLive) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return send(res, 200, {
        status: owCharge.status,
        next_action: owCharge.nextAction ?? null,
        intentId: owPublicId,
        clientSecret: owCs,
      });
    }
    if (owCharge.status === 'expired') {
      return sendError(res, 410, 'checkout_expired', 'This checkout has expired. Create a new payment and try again.');
    }

    // Selected = active, never substituted: lazy-ensure from
    // current credentials, then the toggle must name One Wallet
    let owProvider = cfg.providers.get('onewallet');
    if (!owProvider) {
      await ensureOneWalletProvider(
        { providers: cfg.providers, defaultProviderKey: cfg.defaultProviderKey, summary: [] },
        { sql: (cfg as any).sql, vault: cfg.vault ?? null },
      ).catch(() => undefined);
      owProvider = cfg.providers.get('onewallet');
    }
    const owActive = prepareMatch ? prepareGateway : (cfg.resolveActiveGatewayKey
      ? await cfg.resolveActiveGatewayKey().catch(() => null)
      : null);
    if (!owProvider || (owActive !== null && owActive !== 'onewallet')) {
      return sendError(
        res, 503, 'onewallet_unavailable',
        !owProvider
          ? 'Payments are not live yet — no prompt sent. An admin must save the gateway key in the admin console and set the active gateway to One Wallet.'
          : 'One Wallet is configured, but the active gateway is not One Wallet.',
      );
    }

    // Advisory verify-number, raced against the deadline:
    // slow/refused/nameless all fail open
    // with account_name null.
    let owAccountName: string | null = null;
    const owVerify = (owProvider as unknown as {
      verifyNumber?: (input: { phone: string; network: 'MTN' | 'TELECEL' | 'AIRTELTIGO'; amountMinor: bigint }) => Promise<{ ok: boolean; accountName: string | null; message?: string }>;
    }).verifyNumber;
    if (typeof owVerify === 'function') {
      const owPhone = owBody.phone;
      const owNetwork = owBody.network as 'MTN' | 'TELECEL' | 'AIRTELTIGO';
      const owOutcomePromise = (async () => {
        try {
          const r = await owVerify({ phone: owPhone, network: owNetwork, amountMinor: BigInt(owCharge.amountMinor) });
          return { done: true as const, r };
        } catch (err: unknown) {
          return { done: true as const, err };
        }
      })();
      let owTimer: ReturnType<typeof setTimeout> | undefined;
      const owDeadline = new Promise<{ done: false }>((resolve) => {
        owTimer = setTimeout(() => resolve({ done: false as const }), cfg.lookupDeadlineMs ?? LOOKUP_DEADLINE_MS);
      });
      const owVerifyT0 = performance.now();
      const owOutcome = await Promise.race([owOutcomePromise, owDeadline]);
      timing(log, 'prepare.verify', owVerifyT0, { chargeId: owCharge.publicId, done: owOutcome.done });
      if (owTimer) clearTimeout(owTimer);
      if (!owOutcome.done) {
        log('warn', 'onewallet verify-number too slow — proceeding without a verified name', { chargeId: owCharge.publicId });
      } else if ('err' in owOutcome) {
        log('warn', 'onewallet verify-number failed — proceeding without a verified name', {
          chargeId: owCharge.publicId, error: String(owOutcome.err),
        });
      } else if (owOutcome.r.ok && owOutcome.r.accountName?.trim()) {
        owAccountName = owOutcome.r.accountName.trim();
      } else {
        log('warn', 'onewallet verify-number: no verified name — proceeding', {
          chargeId: owCharge.publicId, message: owOutcome.r.message,
        });
      }
    }

    const owStoredNextAction = {
      type: 'onewallet_ready',
      phone: owBody.phone,
      network: owBody.network,
      account_name: owAccountName,
    };
    await cfg.payments.updateIntentNextAction(owIntent.intentId, owStoredNextAction).catch(() => {});
    timing(log, 'prepare.total', owT0, { chargeId: owCharge.publicId });
    res.setHeader('Access-Control-Allow-Origin', '*');
    return send(res, 201, {
      status: 'created',
      phone: owBody.phone,
      network: owBody.network,
      account_name: owAccountName,
      amount_minor: Number(owCharge.amountMinor),
      amount: toDecimalString({ amount: BigInt(owCharge.amountMinor), currency: owCharge.currency as 'GHS' | 'NGN' }),
      currency: owCharge.currency,
      next_action: owStoredNextAction,
    });
  }

  // Public MoMo initiate route — authenticated by client_secret, not API key
  // POST /v1/checkout/:id/momo?cs=cs_...
  // Body: { phone: string; network: string }
  // Initiates a MoMo collection for an existing checkout intent.
  // No merchant API key needed — client_secret proves ownership.
  const momoInitiateMatch = /^\/v1\/checkout\/([A-Za-z0-9_]+)\/momo$/.exec(path);
  if (req.method === 'POST' && momoInitiateMatch) {
    const momoT0 = performance.now();
    const momoPublicId = momoInitiateMatch[1];
    const momoUrl = new URL(req.url ?? '/', 'http://localhost');
    const momoCs  = momoUrl.searchParams.get('cs');
    if (!momoCs) return sendError(res, 401, 'client_secret_required', 'Pass ?cs=cs_... in the URL.');

    const [intent, momoBodyParsed, chargeEarly, momoActiveEarly] = await Promise.all([
      cfg.payments.findIntentByPublicIdAndSecret(momoPublicId, momoCs),
      readJsonBodyOrEmpty(req).then((b)=>({ok:true as const,b:b as {phone?:string;network?:string}})).catch(()=>({ok:false as const,b:{} as {phone?:string;network?:string}})),
      cfg.payments.findChargeByPublicId(momoPublicId.replace(/^pi_/, 'chg_')),
      cfg.resolveActiveGatewayKey ? cfg.resolveActiveGatewayKey().catch(() => null) : Promise.resolve(null),
    ]);
    if (!intent) return sendError(res, 404, 'not_found', 'No payment intent found.');

    // Empty-body tolerance: a POST with no body reads as {}, and
    // the stored onewallet_ready binding supplies phone and
    // network. Without a stored binding and without a body this
    // still refuses with phone_required — the tolerance alone never
    // invents a number to prompt.
    if (!momoBodyParsed.ok) return sendError(res, 400, 'invalid_json', 'Request body is not valid JSON.');
    let momoBody: { phone?: string; network?: string } = momoBodyParsed.b;
    const charge = chargeEarly;
    if (!charge) return sendError(res, 404, 'not_found', 'No charge found.');

    // The prepare step binds phone + network server-side
    // (next_action type 'onewallet_ready'): confirm may carry
    // them again, but the stored values are the fallback — never
    // trust the frontend alone for the number that gets prompted.
    const momoStored = (charge.nextAction ?? null) as { type?: string; phone?: string; network?: string } | null;
    const momoBound = momoStored?.type === 'onewallet_ready';
    const momoPhone = momoBody.phone ?? (momoBound ? momoStored.phone : undefined);
    const momoNetwork = momoBody.network ?? (momoBound ? momoStored.network : undefined);

    if (!momoPhone) return sendError(res, 400, 'phone_required', 'phone is required.');
    if (!momoNetwork || !['MTN', 'TELECEL', 'AIRTELTIGO'].includes(momoNetwork)) {
      return sendError(res, 400, 'invalid_network', 'network must be MTN, TELECEL or AIRTELTIGO.');
    }
    // From here on the effective values are used, not the raw body.
    momoBody = { phone: momoPhone, network: momoNetwork };

    // NEVER re-initiate over a live or settled attempt (bug fix,
    // 2026-10-08). Re-initiating used to mint a second prompt and
    // REWRITE the charge's only provider_attempt ref to it: a
    // customer who then approved the FIRST prompt paid a reference
    // no charge pointed at any more — the money settled at the
    // gateway, the charge tracked the unpaid second prompt, failed,
    // and the checkout page told a customer who had paid "Payment
    // not completed". So:
    //   succeeded            → report the success, send nothing.
    //   attempt in flight    → return the in-flight state; the page
    //     (requires_action /     shows the original prompt's await
    //      processing /          screen. A 'created' charge counts as
    //      unknown /             in flight only if a next_action was
    //      manual_review, or     already recorded (proof a prompt
    //      created with a        went out).
    //      recorded next_action)
    //   terminal-dead        → re-initiation is the legitimate retry
    //     (failed / expired /    and falls through.
    //      reversed)
    // A stored 'onewallet_ready' action is NOT a live prompt —
    // it is the prepare binding; this call sends the
    // prompt. Every other stored next_action on a 'created' charge
    // still counts as in flight, exactly as before.
    const momoStoredType = (charge.nextAction as { type?: string } | null)?.type;
    const attemptLive =
      charge.status === 'requires_action' || charge.status === 'processing' ||
      charge.status === 'unknown' || charge.status === 'manual_review' ||
      (charge.status === 'created' && charge.nextAction != null && momoStoredType !== 'onewallet_ready');
    if (charge.status === 'succeeded') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return send(res, 200, {
        status: charge.status,
        next_action: charge.nextAction ?? null,
        intentId: momoPublicId,
        clientSecret: momoCs,
      });
    }
    if (attemptLive) {
      // A prompt already on the handset: 409, poll instead — never
      // a second prompt, never a second charge.
      if (momoStoredType === 'await_prompt') {
        return sendError(res, 409, 'already_submitted', 'A payment prompt is already waiting on this number. Approve it on your phone, or wait for it to expire.');
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      return send(res, 200, {
        status: charge.status,
        next_action: charge.nextAction ?? null,
        intentId: momoPublicId,
        clientSecret: momoCs,
      });
    }
    if (charge.status === 'expired') {
      return sendError(res, 410, 'checkout_expired', 'This checkout has expired. Create a new payment and try again.');
    }

    // Route through the ACTIVE gateway (selected = active, never
    // substituted): when the toggle names a rail, that rail
    // prompts — lazy-ensuring One Wallet from current
    // credentials first — and an unregistered active rail is an
    // honest 503, not a fallover to the default. No toggle =
    // the configured default, exactly as before.
    const momoActive = momoActiveEarly;
    if (momoActive === 'onewallet' && !cfg.providers.has('onewallet')) {
      await ensureOneWalletProvider(
        { providers: cfg.providers, defaultProviderKey: cfg.defaultProviderKey, summary: [] },
        { sql: (cfg as any).sql, vault: cfg.vault ?? null },
      ).catch(() => undefined);
    }
    const provider = momoActive
      ? cfg.providers.get(momoActive)
      : cfg.providers.get(cfg.defaultProviderKey);
    if (!provider) {
      return sendError(
        res, 503, 'gateway_unavailable',
        momoActive
          ? 'Payments are not live yet — no prompt sent.'
          : 'No payment gateway available.',
      );
    }

    const newRef = (charge.status === 'failed' || charge.status === 'reversed')
      ? `${charge.reference}-momo-r${Date.now()}`
      : `${charge.reference}-momo`;
    const momoCtx: ProviderContext = {
      correlationId: momoPublicId,
      log,
      // Record the attempt for real (owner order 2026-11-27): this
      // used to be a no-op, so the gateway request/response for a
      // checkout initiation were discarded — a failed initiation left
      // no row in provider_attempts and no line in the log, and the
      // exact gateway response was unrecoverable. Fire and forget: a
      // failure to record must not fail the payment (same pattern as
      // the callback worker).
      recordAttempt: (rec) => {
        void cfg.payments
          .recordAttempt({
            chargeId: charge.id,
            merchantId: charge.merchantId,
            mode: charge.mode,
            providerKey: rec.providerKey,
            adapterVersion: rec.adapterVersion,
            attemptNumber: rec.attemptNumber,
            operation: rec.operation,
            providerRef: rec.providerRef,
            httpStatus: rec.httpStatus,
            latencyMs: rec.latencyMs,
            outcome: rec.outcome,
            requestBody: rec.requestBody,
            responseBody: rec.responseBody,
          })
          .catch(() => {});
      },
      // See createPaymentIntent: internal merchant id for adapters that
      // mirror it into provider metadata.
      meta: { merchantId: charge.merchantId },
    };

    const callbackBaseUrl = (cfg as any).callbackBaseUrl as string;

    // Fetch description from payment_intents (not on ChargeRow)
    let intentDescription = 'Payment';
    try {
      const sql = (cfg as any).sql;
      const rows = await sql`SELECT description FROM payment_intents WHERE id = ${charge.intentId}::uuid LIMIT 1` as Array<{ description: string | null }>;
      intentDescription = rows[0]?.description ?? 'Payment';
    } catch { /* use default */ }

    timing(log, 'momo.pre_provider', momoT0, { chargeId: charge.publicId });
    const momoProviderT0 = performance.now();
    const result = await provider.initiateCollection(
      {
        chargeId:       charge.publicId,
        idempotencyKey: newRef,
        amount:         { amount: BigInt(charge.amountMinor), currency: charge.currency as 'GHS' | 'NGN' },
        method:         'mobile_money',
        network:        momoBody.network as 'MTN' | 'TELECEL' | 'AIRTELTIGO',
        reference:      newRef,
        description:    intentDescription,
        customer:       { msisdn: momoBody.phone },
        callbackUrl:    `${callbackBaseUrl}/provider/${provider.key}/callback`,
        returnUrl:      undefined,
        metadata:       {},
      },
      momoCtx,
    );

    timing(log, 'momo.provider', momoProviderT0, { chargeId: charge.publicId, ok: result.ok });
    if (!result.ok) {
      // A failed initiation MUST leave a clear error line in the api
      // log (owner order 2026-11-27): this used to return the 402
      // silently, so a GH₵10 ZentraPay deposit failing at initiation
      // showed nothing as an error in the log. The gateway
      // body is redacted (phones masked) — the full redacted
      // request/response also lands in provider_attempts now.
      log('error', 'checkout initiation rejected by provider', {
        chargeId: charge.publicId,
        intentId: momoPublicId,
        merchantId: charge.merchantId,
        amountMinor: Number(charge.amountMinor),
        currency: charge.currency,
        network: momoBody.network,
        phone: maskPhone(momoBody.phone ?? ''),
        provider: provider.key,
        code: result.error.code,
        message: result.error.message,
        httpStatus: result.error.httpStatus,
        providerCode: result.error.providerCode,
        providerBody: redact(result.error.raw),
      });
      return sendError(res, 402, 'payment_failed', result.error.message);
    }

    // Persist the new provider ref as a NEW attempt row — never by
    // overwriting the previous attempt (owner fix, 2026-10-20). The
    // previous prompt's ref must keep resolving to this charge: if
    // the customer approves that old prompt late, its callback has to
    // find this charge, not land as orphaned money. (The guard above
    // already refuses re-initiation over a LIVE attempt; this covers
    // the terminal-dead retry, whose predecessor prompt can still be
    // sitting unexpired in the telco's queue.)
    await Promise.all([
      cfg.payments.appendAttemptProviderRef({
        chargeId: charge.id, merchantId: charge.merchantId, mode: charge.mode,
        providerKey: provider.key, adapterVersion: provider.version,
        providerRef: result.value.providerRef,
      }).catch(() => {}),
      result.value.nextAction
        ? cfg.payments.updateIntentNextAction(intent.intentId, result.value.nextAction).catch(() => {})
        : Promise.resolve(),
      cfg.payments.updateChargeStatus(
        charge.id,
        result.value.nextAction?.type === 'submit_otp' ? 'requires_action' : 'processing',
      ).catch((err) => {
        log('warn', 'failed to move charge to processing after prompt sent (non-fatal)', {
          chargeId: charge.publicId, error: String(err),
        });
      }),
    ]);
    timing(log, 'momo.total', momoT0, { chargeId: charge.publicId });
    res.setHeader('Access-Control-Allow-Origin', '*');
    return send(res, 201, {
      status:      result.value.status,
      next_action: result.value.nextAction ?? null,
    });
  }

  // Public checkout route — authenticated by client_secret, not API key
  const checkoutMatch = /^\/v1\/checkout\/([A-Za-z0-9_]+)$/.exec(path);
  if (req.method === 'GET' && checkoutMatch) {
    return getCheckoutIntent(req, res, cfg, checkoutMatch[1]);
  }

  // Public payment-link routes — the slug is the capability, no API
  // key. Paying a link runs executeCreateIntent under the link's
  // merchant, so there is exactly one intent-creation path.
  if (path.startsWith('/v1/payment_links')) {
    const handled = await handlePaymentLinkRoutes(req, res, path, {
      sql: cfg.sql,
      log,
      readBody: (r) => readBody(r, MAX_BODY_BYTES),
      executeCreateIntent: (ctx, raw, idem) => executeCreateIntent(cfg, ctx, raw, idem, log),
    });
    if (handled) return;
  }

  // ---- Authenticate -------------------------------------------------------

  const auth = await authenticateRequest(req, cfg, requiresSecretKey(req.method ?? 'GET'));
  if ('error' in auth) {
    return sendError(res, auth.status, auth.code, auth.message);
  }
  const ctx = auth.ctx;
  cfg.identity.touchApiKey(ctx.apiKeyId);

  // ---- Routes -------------------------------------------------------------

  if (req.method === 'POST' && path === '/v1/payment_intents') {
    return createPaymentIntent(req, res, cfg, ctx, log);
  }

  const intentMatch = /^\/v1\/payment_intents\/([A-Za-z0-9_]+)$/.exec(path);
  if (req.method === 'GET' && intentMatch) {
    return getPaymentIntent(res, cfg, ctx, intentMatch[1]);
  }

  if (req.method === 'POST' && path === '/v1/webhook_endpoints') {
    return createWebhookEndpoint(req, res, cfg, ctx);
  }

  const validateMatch = /^\/v1\/payment_intents\/([A-Za-z0-9_]+)\/validate$/.exec(path);
  if (req.method === 'POST' && validateMatch) {
    return validateOtp(req, res, cfg, ctx, validateMatch[1], log);
  }

  if (req.method === 'GET' && path === '/v1/account') {
    return send(res, 200, { merchant_id: ctx.merchantPublicId, mode: ctx.mode });
  }

  if (req.method === 'POST' && path === '/v1/verify-number') {
    return verifyNumber(req, res, cfg, ctx, log);
  }

  return sendError(res, 404, 'not_found', `No such endpoint: ${req.method} ${path}`);
}

/* ------------------------------------------------------------------ *
 * Authentication
 * ------------------------------------------------------------------ */

/** Publishable keys can read. Anything that moves money needs the secret key. */
function requiresSecretKey(method: string): boolean {
  return method !== 'GET';
}

async function authenticateRequest(
  req: IncomingMessage,
  cfg: ApiConfig,
  needSecret: boolean,
): Promise<{ ctx: AuthedRequest } | { error: true; status: number; code: string; message: string }> {
  const header = req.headers.authorization;
  const presented = header?.startsWith('Bearer ') ? header.slice(7).trim() : header?.trim();

  const parsed = presented ? parseApiKey(presented) : null;
  const found = parsed ? await cfg.identity.findApiKeyByPrefix(parsed.lookupPrefix) : null;

  // The pure decision logic lives in @kevpay/identity and is tested
  // exhaustively there; this is only the plumbing.
  const result = authenticate({
    presentedKey: presented,
    parse: parseApiKey,
    verify: verifyKeyHash,
    lookup: () =>
      found
        ? {
            key: { ...found.key, keyType: found.key.keyType, mode: found.key.mode },
            merchant: { id: found.merchant.id, publicId: found.merchant.publicId, status: found.merchant.status as MerchantStatus },
          }
        : null,
    requireSecretKey: needSecret,
  });

  if (!result.ok) {
    return {
      error: true,
      status: httpStatusFor(result.failure),
      code: result.failure.kind,
      message: result.failure.message,
    };
  }

  return {
    ctx: {
      merchantId: result.ctx.merchantId,
      merchantPublicId: result.ctx.merchantPublicId,
      mode: result.ctx.mode,
      apiKeyId: result.ctx.apiKeyId,
    },
  };
}

/* ------------------------------------------------------------------ *
 * POST /v1/verify-number
 * ------------------------------------------------------------------ */

/** Ghana prefix → network, same map the checkout page detects from. */
function detectNetworkFromPhone(phone: string): 'MTN' | 'TELECEL' | 'AIRTELTIGO' | null {
  const d = phone.replace(/\D/g, '');
  const local = d.startsWith('233') && d.length === 12 ? `0${d.slice(3)}` : d;
  const prefix = local.slice(0, 3);
  if (['024', '025', '053', '054', '055', '059'].includes(prefix)) return 'MTN';
  if (['020', '050'].includes(prefix)) return 'TELECEL';
  if (['026', '027', '056', '057'].includes(prefix)) return 'AIRTELTIGO';
  return null;
}

function formatAmountDisplay(amountMinor: bigint, currency: string): string {
  const symbol = currency === 'GHS' ? 'GH₵' : currency === 'NGN' ? '₦' : `${currency} `;
  const major = (amountMinor / 100n).toString();
  const minor = (amountMinor % 100n).toString().padStart(2, '0');
  return `${symbol}${major}.${minor}`;
}

interface VerifyNumberBody {
  phone?: unknown;
  network?: unknown;
  amount_minor?: unknown;
  currency?: unknown;
}

/**
 * POST /v1/verify-number — the explicit verify-first step (owner
 * order, 2026-10-31): a merchant checks that a customer's number
 * holds a live MoMo account BEFORE sending a prompt, and shows the
 * customer the amount they will pay. Only a `verified: true`
 * answer approves sending the prompt; `no_account` means do not
 * send it, and `unavailable` means the check itself could not run
 * (retry later — the prompt endpoint is unchanged and still sends
 * without any check).
 *
 * This endpoint never sends a prompt itself and never gates the
 * prompt endpoint: the 2026-10-30 removal of the automatic
 * pre-prompt gate stands. Verification here is opt-in per payment,
 * driven by the merchant.
 *
 * Quota note: each verification is a provider validation call
 * against the gateway quota —
 * verify once per number (e.g. first payment) and reuse the result,
 * don't verify every payment.
 */
async function verifyNumber(
  req: IncomingMessage,
  res: ServerResponse,
  cfg: ApiConfig,
  ctx: AuthedRequest,
  log: NonNullable<ApiConfig['log']>,
): Promise<void> {
  let raw: string;
  try {
    raw = await readBody(req, MAX_BODY_BYTES);
  } catch {
    return sendError(res, 413, 'payload_too_large', 'Request body too large.');
  }
  let body: VerifyNumberBody;
  try {
    body = JSON.parse(raw) as VerifyNumberBody;
  } catch {
    return sendError(res, 400, 'invalid_body', 'Request body must be valid JSON.');
  }
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!phone || phone.replace(/\D/g, '').length < 9) {
    return sendError(res, 400, 'invalid_phone', 'phone is required (a Ghana mobile money number).');
  }
  const networkRaw = typeof body.network === 'string' ? body.network.trim().toUpperCase() : '';
  const network = (['MTN', 'TELECEL', 'AIRTELTIGO'].includes(networkRaw)
    ? networkRaw
    : detectNetworkFromPhone(phone)) as 'MTN' | 'TELECEL' | 'AIRTELTIGO' | null;
  if (!network) {
    return sendError(res, 400, 'invalid_network', 'network is required (MTN, TELECEL or AIRTELTIGO) when it cannot be detected from the number.');
  }
  const currency = typeof body.currency === 'string' && body.currency.trim()
    ? body.currency.trim().toUpperCase()
    : 'GHS';
  let amountMinor: bigint | null = null;
  if (body.amount_minor !== undefined && body.amount_minor !== null) {
    if (typeof body.amount_minor !== 'number' || !Number.isInteger(body.amount_minor) || body.amount_minor <= 0) {
      return sendError(res, 400, 'invalid_amount', 'amount_minor must be a positive integer in minor units (pesewas for GHS).');
    }
    amountMinor = BigInt(body.amount_minor);
  }

  // One Wallet checker — the only rail.
  let checker: AccountHolderCheck | undefined;
  let activeGateway: string | null = null;
  if (cfg.resolveActiveGatewayKey) {
    try { activeGateway = await cfg.resolveActiveGatewayKey(); } catch { /* never block verification */ }
  }
  checker = cfg.accountHolderCheckForGateway?.(activeGateway ?? 'onewallet') ?? cfg.numberVerification;
  if (!checker) {
    return sendError(res, 501, 'number_verification_unavailable', 'Number verification is not configured for the active gateway.');
  }

  const canonical = normaliseGhPhone(phone) ?? phone;
  // One Wallet's verify-number prices a stated amount: pass the
  // grossed total the prompt will ask for (requested + customer
  // fee), or the requested amount when no fee applies. Other
  // checkers ignore the extra field.
  const commission = (cfg as any).sql ? await getCommissionSettings((cfg as any).sql) : { ...DEFAULT_COMMISSION };
  const checkAmountMinor = amountMinor !== null ? amountMinor + customerFeeMinor(amountMinor, commission.customerFeeBps) : undefined;
  const result = await checker({ network, phone: canonical, amountMinor: checkAmountMinor });
  // The amount the customer will actually pay: requested + the 3%
  // customer fee, exactly as createPaymentIntent grosses it up — so
  // the figure the merchant shows here matches the prompt.
  const feeMinor = amountMinor !== null ? customerFeeMinor(amountMinor, commission.customerFeeBps) : null;
  const totalMinor = amountMinor !== null && feeMinor !== null ? amountMinor + feeMinor : null;
  const amount = {
    requested_minor: amountMinor !== null ? Number(amountMinor) : null,
    customer_fee_minor: feeMinor !== null ? Number(feeMinor) : null,
    total_minor: totalMinor !== null ? Number(totalMinor) : null,
    total_display: totalMinor !== null ? formatAmountDisplay(totalMinor, currency) : null,
    currency,
  };
  if (!result.ok) {
    if (result.reason === 'no_account') {
      log('info', 'number verification: no account', { merchantId: ctx.merchantPublicId, network });
      return send(res, 200, {
        verified: false, reason: 'no_account', can_prompt: false,
        phone: canonical, network, amount,
      });
    }
    return sendError(res, 502, 'verification_unavailable', 'Number verification could not be completed right now. Try again later — do not send the prompt until verification approves it.');
  }
  log('info', 'number verification: approved', { merchantId: ctx.merchantPublicId, network });
  return send(res, 200, {
    verified: true, account_name: result.name, can_prompt: true,
    phone: canonical, network, amount,
  });
}

/* ------------------------------------------------------------------ *
 * POST /v1/payment_intents
 * ------------------------------------------------------------------ */

interface CreateIntentBody {
  amount?: number;
  currency?: string;
  reference?: string;
  description?: string;
  method?: string;
  network?: string;
  /** Required for method='ussd' (Nigeria only) — the customer's own bank's numeric code. */
  bank_code?: string;
  customer?: { phone?: string; email?: string; name?: string };
  return_url?: string;
  metadata?: Record<string, string>;
}

export interface IntentExecution {
  status: number;
  payload: unknown;
  replay?: boolean;
}

/**
 * The HTTP shell for POST /v1/payment_intents: reads the request,
 * then delegates to executeCreateIntent. The split exists so other
 * first-party surfaces — payment links — can create intents through
 * the exact same execution path (same idempotency, same fee
 * rules, same provider call) without holding an API key.
 * There is deliberately ONE implementation of intent creation.
 */
async function createPaymentIntent(
  req: IncomingMessage,
  res: ServerResponse,
  cfg: ApiConfig,
  ctx: AuthedRequest,
  log: NonNullable<ApiConfig['log']>,
): Promise<void> {
  const idempotencyKey = req.headers['idempotency-key'];
  let raw: string;
  try {
    raw = await readBody(req, MAX_BODY_BYTES);
  } catch {
    return sendError(res, 413, 'payload_too_large', 'Request body too large.');
  }
  const out = await executeCreateIntent(
    cfg,
    ctx,
    raw,
    typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
    log,
  );
  if (out.replay) res.setHeader('idempotent-replay', 'true');
  return send(res, out.status, out.payload);
}

/** Payee name shown to the customer. */
export function customerPayeeName(merchantName: string): string {
  return /gabi/i.test(merchantName) ? 'Gabi' : merchantName;
}

export async function executeCreateIntent(
  cfg: ApiConfig,
  ctx: AuthedRequest,
  raw: string,
  idempotencyKey: string | undefined,
  log: NonNullable<ApiConfig['log']>,
): Promise<IntentExecution> {
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
    return {
      status: 400,
      payload: {
        error: {
          code: 'idempotency_key_required',
          message: 'Send an Idempotency-Key header. Your HTTP client retries on timeout, and the request most likely to time out is the one that already reached the gateway.',
        },
      },
    };
  }

  let body: CreateIntentBody;
  try {
    body = JSON.parse(raw) as CreateIntentBody;
  } catch {
    return { status: 400, payload: { error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } } };
  }

  const invalid = validateCreateIntent(body);
  if (invalid) return { status: 400, payload: { error: { code: invalid.code, message: invalid.message } } };

  // The hash covers the body, so the same key with a different body is caught.
  const requestHash = createHash('sha256').update(raw).digest('hex');
  const createT0 = performance.now();
  const claim = await cfg.identity.claimIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode, requestHash);

  if (claim.outcome === 'replay') {
    return { status: claim.status, payload: claim.body, replay: true };
  }
  if (claim.outcome === 'conflict') {
    return { status: 409, payload: { error: { code: 'idempotency_key_reuse', message: claim.reason } } };
  }
  if (claim.outcome === 'in_flight') {
    return { status: 409, payload: { error: { code: 'request_in_flight', message: 'A request with this Idempotency-Key is still being processed. Retry shortly.' } } };
  }

  try {
    // Check if payments are globally enabled
    const sql = (cfg as any).sql;
    if (sql) {
      try {
        const [settings] = await sql`SELECT payments_enabled, gateway_message FROM platform_settings LIMIT 1` as Array<{ payments_enabled: boolean; gateway_message: string | null }>;
        if (settings && !settings.payments_enabled) {
          const msg = settings.gateway_message ?? "Gateway unavailable. Please try again later.";
          await cfg.identity.releaseIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode).catch(() => {});
          return { status: 503, payload: { error: { code: "gateway_unavailable", message: msg } } };
        }
      } catch {
        // If table doesn't exist yet, allow payments through
      }
    }

    // Active-gateway routing (migration 027, owner order 2026-10-19):
    // this charge routes to the ACTIVE gateway when that provider is
    // registered, else the configured default. Resolved here, once,
    // and used for BOTH the pre-prompt account check (the checker of
    // the rail that will actually prompt) and the provider call
    // below. The chosen provider is recorded on the charge row, so
    // in-flight resolution (poller, callbacks) always uses the
    // RECORDED provider — flipping the toggle never reroutes a
    // charge that already exists.
    const activeGatewayKey = cfg.resolveActiveGatewayKey
      ? await cfg.resolveActiveGatewayKey().catch(() => null)
      : null;
    // One Wallet selected but not yet registered (key saved after
    // boot, no reload pressed): lazy-ensure from current
    // credentials before routing. Still unregistered after that
    // = unconfigured/disabled, and resolveGatewayKey returns
    // 'onewallet' anyway so the refusal below is the honest 503
    // — never a silent substitution to another rail.
    if (activeGatewayKey === 'onewallet' && !cfg.providers.has('onewallet')) {
      await ensureOneWalletProvider(
        { providers: cfg.providers, defaultProviderKey: cfg.defaultProviderKey, summary: [] },
        { sql: (cfg as any).sql, vault: cfg.vault ?? null },
      ).catch(() => undefined);
    }
    const routedProviderKey = resolveGatewayKey({
      activeGateway: activeGatewayKey,
      isRegistered: (key) => cfg.providers.has(key),
      defaultKey: cfg.defaultProviderKey,
    });
    // One Wallet defers initiation: intent + charge are created
    // WITHOUT initiateCollection; checkout drives POST /prepare
    // (verify + payer binding) then POST /momo (prompt / OTP).
    const deferInitiation = routedProviderKey === 'onewallet';
    const accountCheck = cfg.accountHolderCheckForGateway?.(routedProviderKey) ?? cfg.accountHolderCheck;

    // Phone blockade (migration 021, owner decision 2026-10-08): a
    // number blocked for repeated failed initiations cannot start
    // another one until the block lifts. Fails open — no sql or no
    // migration yet means no blockade.
    const commissionPromise = sql ? getCommissionSettings(sql).catch(() => ({ ...DEFAULT_COMMISSION })) : Promise.resolve({ ...DEFAULT_COMMISSION });
    const guardPhone = normaliseGhPhone(body.customer?.phone);
    // One alert writer for every blockade this request can land —
    // the merchant whose account the attempts came through learns
    // the number was blocked (used by the pre-prompt check below
    // and by the provider-refusal path at dispatch).
    const notifyNumberBlocked = async (info: PhoneBlockInfo) => {
      await insertMerchantNotification(sql, {
        merchantId: ctx.merchantId,
        kind: 'number_blocked',
        title: 'Phone number blocked from payment requests',
        body: `The number ${info.phone} was blocked for ${info.hours} hour${info.hours === 1 ? '' : 's'} after ${FAIL_LIMIT} failed payment initiations in a row on your account. It cannot start new payments until the block lifts.`,
      });
      log('warn', 'phone number blockaded after repeated failed initiations', {
        phone: info.phone, offences: info.offences, hours: info.hours, merchantId: ctx.merchantId,
      });
    };
    if (guardPhone) {
      // Pre-prompt account check — ADVISORY-ONLY (owner order
      // 2026-11-27, PERMANENT, superseding the 2026-10-17 refusal):
      // when a checker is wired, look the number up against the
      // rail that will prompt and LOG the outcome, then ALWAYS
      // proceed to create the intent. The lookup must never block
      // a payment — with a name, with no name, on a genuine 422,
      // or with the lookup down. The prompt itself is the final
      // check: a truly dead number is refused at /momo dispatch
      // with a real provider error. No 402 from this check, no
      // phone-guard strike from it. Runs FIRST among the number
      // gates, ahead of the blockade and in-flight checks below.
      // Only mobile_money with a stated network can be checked;
      // anything else proceeds.
      if (accountCheck && body.method === 'mobile_money' && body.network) {
        const checkT0 = performance.now();
        void (async () => {
        const check = await accountCheck({
          network: body.network as 'MTN' | 'TELECEL' | 'AIRTELTIGO',
          phone: guardPhone,
          amountMinor: typeof body.amount === 'number' ? BigInt(body.amount) + customerFeeMinor(BigInt(body.amount), (await commissionPromise).customerFeeBps) : undefined,
        }).catch(() => ({ ok: false, reason: 'unavailable', error: 'check threw' } as const));
        timing(log, 'create.verify_background', checkT0, {});
        if (check.ok) {
          log('info', 'account holder check: name found, proceeding', { phone: maskPhone(guardPhone), network: body.network, name: check.name });
        } else {
          // reason 'no_account' / 'unavailable' =
          // answered with no name, or the lookup could not run.
          // Either way the intent is created — the line exists so
          // the next failure is diagnosable from the Railway log.
          log('warn', 'account holder check: proceeding without a verified name', { phone: maskPhone(guardPhone), network: body.network, reason: check.reason, error: check.error });
        }
        })();
      }

      const [block, inFlightEarly] = await Promise.all([
        getPhoneBlock(sql, guardPhone),
        getInFlightInitiation(sql, guardPhone),
      ]);
      if (block) {
        await cfg.identity.releaseIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode).catch(() => {});
        return {
          status: 429,
          payload: {
            error: {
              code: 'number_blocked',
              message: 'This payment could not be started right now. Please try again later.',
              blocked_until: block.blockedUntil.toISOString(),
            },
          },
        };
      }

      // In-flight wait period (owner decision 2026-10-09; window cut
      // to 10 minutes by owner order 2026-11-10, REVERTING the
      // 2026-10-20 alignment to the prompt's 60-minute life): while a
      // payment for this number is still going, a new initiation waits
      // until the window passes (or until it resolves — a resolved
      // intent no longer blocks). The prompt itself stays approvable
      // for 60 minutes, so a retry in minutes 10–60 can mint a
      // sibling prompt — the known double-pay risk, his explicit call.
      // Fails open, same as the blockade above.
      //
      // The refusal NAMES the in-flight intent (additions only — the
      // original fields are untouched) so a client can reattach the
      // customer to the prompt already on their phone instead of
      // minting a sibling. The checkout credential (client_secret /
      // checkout_url) rides along ONLY when the in-flight intent
      // belongs to the requesting merchant — the normal retry case
      // (same merchant's checkout, same merchant's payment link). A
      // caller from another merchant learns that a payment is in
      // progress, and which intent it is, but gets no way into
      // somebody else's checkout.
      const inFlight = inFlightEarly;
      if (inFlight) {
        await cfg.identity.releaseIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode).catch(() => {});
        const mins = Math.max(1, Math.ceil(inFlight.retryAfterSeconds / 60));
        const ownIntent = inFlight.intentMerchantId === ctx.merchantId;
        return {
          status: 429,
          payload: {
            error: {
              code: 'payment_in_progress',
              message: `A payment is already in progress for this number. Please wait for it to complete, or try again in about ${mins} minute${mins === 1 ? '' : 's'}.`,
              retry_after_seconds: inFlight.retryAfterSeconds,
              retry_at: inFlight.retryAt.toISOString(),
              intent_id: inFlight.intentPublicId,
              intent_status: inFlight.intentStatus,
              ...(ownIntent && inFlight.intentClientSecret
                ? {
                    client_secret: inFlight.intentClientSecret,
                    checkout_url: `${checkoutBaseUrl()}/checkout/${inFlight.intentPublicId}?cs=${inFlight.intentClientSecret}`,
                  }
                : {}),
            },
          },
        };
      }

    }

    // The name the customer sees (owner decision, 2026-10-15): the
    // prompt carries the MERCHANT's trade name as the payee — and as
    // the charge description when the merchant gave none — never the
    // platform's name. Resolved fail-soft: no sql (tests) or a missing
    // row leaves the request exactly as it was, and the provider
    // chain's default name applies.
    let merchantName = '';
    if (sql) {
      try {
        const [m] = await sql`SELECT trading_name, legal_name FROM merchants WHERE id = ${ctx.merchantId}` as Array<{ trading_name: string | null; legal_name: string | null }>;
        merchantName = (m?.trading_name || m?.legal_name || '').trim();
      } catch { /* a name lookup must never block a payment */ }
    }
    // Owner order 2026-10-21: Gabi's collections must not carry the
    // merchant's full name as the payee/reference the customer sees —
    // just "Gabi" (customerPayeeName above). Every other merchant
    // keeps its trade name per the 2026-10-15 decision above. The
    // charge description default below rides the same variable, so
    // it becomes "Gabi" too when the merchant passed none.
    merchantName = customerPayeeName(merchantName);
    const description = typeof body.description === 'string' && body.description.trim() ? body.description : merchantName;

    const provider = cfg.providers.get(routedProviderKey);
    if (!provider) {
      // No gateway is configured on this deployment at all (no
      // provider credentials — One Wallet key never saved).
      // That is a configuration state, not a
      // crash: refuse cleanly as 503 so the payer gets a real
      // message instead of a bare 500, and release the idempotency
      // key so the payment can be retried once a gateway is live.
      await cfg.identity.releaseIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode).catch(() => {});
      log('warn', 'payment intent refused: no provider configured', { providerKey: routedProviderKey, merchantId: ctx.merchantId });
      return {
        status: 503,
        payload: {
          error: {
            code: 'gateway_unavailable',
            message: 'No payment gateway is configured, so this merchant cannot accept payments yet.',
          },
        },
      };
    }

    const currency = (body.currency ?? 'GHS') as 'GHS' | 'NGN';
    const amount = money(BigInt(body.amount!), currency);
    const reference = body.reference!;

    // ── The deposit fee stack (owner-confirmed 2026-11-23) ─────
    // The customer pays the requested amount PLUS 3% (CUSTOMER_FEE_BPS
    // in @kevpay/db); at settlement a further 1% of the requested
    // amount is deducted when the money comes in, so the merchant is
    // credited 99% of the request. (Unpinned legacy charges settle at
    // the same 1% with no customer layer — see payments-repo.)
    //
    // Mechanics (the platform's original customer-pays-fee design):
    //   - the stored charge/intent amount is the GROSSED amount, so the
    //     provider is asked for it, the amount it later reports matches
    //     the stored figure exactly, and settlement's gross is the
    //     money that actually moved;
    //   - the customer fee is PINNED on the charge
    //     (pinnedkevPayFeeMinor), and both settlement paths price the
    //     charge through pinnedSettlementFees: pin plus 1% of the
    //     requested amount — the merchant receives
    //     grossed − pin − 1% = 99% of the request, to the pesewa.
    const commission = await commissionPromise;
    timing(log, 'create.pre_persist', createT0, {});
    const customerFee = customerFeeMinor(amount.amount, commission.customerFeeBps);
    const chargeAmountMinor = amount.amount + customerFee;
    const pinnedkevPayFeeMinor: bigint = customerFee;

    // gatewayChargeAmount = what the customer actually pays (requested + fee)
    // chargeAmount        = the same grossed figure, stored in the DB and
    //                       used for all fee calculations.
    const gatewayChargeAmount = money(chargeAmountMinor, currency);
    const chargeAmount        = money(chargeAmountMinor, currency);

    // Ask the gateway first, then persist. The other order would leave a charge
    // row referencing a provider_ref that does not exist if the call fails.
    const providerRef = reference;

    const created = await cfg.payments.createIntentWithCharge({
      merchantId: ctx.merchantId,
      mode: ctx.mode,
      // Store the GROSSED amount (requested + customer fee) — settlement
      // deducts exactly the pinned fee from it, crediting the merchant
      // the requested amount (see the fee note above createIntentWithCharge).
      amountMinor: chargeAmount.amount,
      currency,
      reference,
      description,
      method: body.method as 'mobile_money' | 'card' | 'bank_transfer' | 'ussd',
      network: body.network as 'MTN' | 'TELECEL' | 'AIRTELTIGO' | undefined,
      bankCode: body.bank_code,
      customerMsisdn: body.customer?.phone,
      providerKey: provider.key,
      adapterVersion: provider.version,
      providerRef,
      pinnedkevPayFeeMinor,
      pinnedSettlementFeeBps: commission.settlementFeeBps,
      metadata: body.metadata,
      // Deferred initiation (see above): born 'created', no
      // attempt row, no initiation here.
      initialStatus: deferInitiation ? 'created' : undefined,
    });

    if (deferInitiation) {
      // No provider call was made: the intent + charge exist
      // (status 'created', no next_action) and the checkout page
      // drives creation via POST /prepare then POST /momo. The
      // merchant-API 201 therefore carries the checkout_url but no
      // next_action — the direct-prompt model (create → verify →
      // prompt). Fee
      // pinning above is unchanged (fees come from the requested
      // amount, not the provider), and the idempotency key is
      // completed with this deferred response, so a replay
      // returns the same intent with no second charge and no
      // initiation.
      const deferredResponse = {
        id: created.intentPublicId,
        object: 'payment_intent',
        status: 'created',
        amount: Number(chargeAmount.amount),
        // The split of `amount` (the total the customer will be charged):
        // the merchant's requested amount and the fee the customer
        // bears on top. Always present since the 2026-10-14
        // customer-fee model.
        merchant_amount: Number(amount.amount),
        fee_charged_to_customer: Number(customerFee),
        currency,
        reference,
        // Never the gateway's name. A merchant who learns their payment went
        // through the gateway will build on that.
        next_action: null,
        client_secret: created.clientSecret,
        checkout_url: `${checkoutBaseUrl()}/checkout/${created.intentPublicId}?cs=${created.clientSecret}`,
        created_at: new Date().toISOString(),
      };
      await cfg.identity.completeIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode, 201, deferredResponse);
      log('info', `payment intent created (${routedProviderKey} initiation deferred to checkout)`, { intentId: created.intentPublicId, merchantId: ctx.merchantPublicId, amount: Number(chargeAmount.amount) });
      return { status: 201, payload: deferredResponse };
    }

    const providerCtx: ProviderContext = {
      correlationId: created.chargePublicId,
      log,
      recordAttempt: () => {},
      // Adapter pass-through (the ProviderContext.meta mechanism): the
      // internal merchant id, for adapters that mirror it into the
      // provider's own metadata for traceability. Adapters that don't
      // use it ignore it.
      meta: { merchantId: ctx.merchantId },
    };

    const ack = await provider.initiateCollection(
      {
        chargeId: created.chargePublicId,
        reference,
        amount: gatewayChargeAmount,  // customer pays the requested amount plus the 3% fee
        method: body.method as 'mobile_money' | 'card' | 'bank_transfer' | 'ussd',
        network: body.network as 'MTN' | 'TELECEL' | 'AIRTELTIGO' | undefined,
        bankCode: body.bank_code,
        customer: { msisdn: body.customer?.phone, email: body.customer?.email },
        description,
        payeeName: merchantName || undefined,
        callbackUrl: `${cfg.callbackBaseUrl}/provider/${provider.key}/callback`,
        returnUrl: body.return_url,
        metadata: body.metadata,
        idempotencyKey,
      },
      providerCtx,
    );

    if (!ack.ok) {
      // Detailed initiation logging (owner order 2026-11-09): the
      // adapter logs the collect itself, but the charge-level line
      // is what ties a failed pay-page attempt to its merchant and
      // provider outcome in one place.
      log('warn', 'charge initiation rejected by provider', {
        chargeId: created.chargePublicId,
        merchantId: ctx.merchantId,
        provider: provider.key,
        code: ack.error.code,
        message: ack.error.message,
      });
      await cfg.payments.updateChargeStatus(created.chargeId, 'failed');
      // Blockade bookkeeping: a refused initiation extends the
      // number's failure streak; crossing the limit blocks it and
      // alerts the merchant whose account the attempts came through.
      if (guardPhone) {
        await recordInitiationFailure(sql, guardPhone, notifyNumberBlocked);
      }
      const response = {
        error: { code: mapProviderError(ack.error.code), message: ack.error.message, retryable_by_customer: isCustomerRetryable(ack.error.code) },
      };
      await cfg.identity.completeIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode, 402, response);
      return { status: 402, payload: response };
    }

    // Initiation accepted. The failure streak deliberately does NOT
    // reset here (owner decision, 2026-10-17): acceptance only means
    // a prompt was sent — the enumeration probes were all accepted
    // and never paid. The streak now resets when a charge actually
    // settles (recordChargeResolution, fed by the worker's
    // finalisation paths), and a charge that resolves failed/expired
    // adds a strike from there too.

    // Store the gateway's OWN reference if it issued one —
    // otherwise the poller asks about a ref it never saw.
    if (ack.value.providerRef && ack.value.providerRef !== providerRef) {
      try {
        await cfg.payments.updateAttemptProviderRef(created.chargeId, ack.value.providerRef);
        log('info', 'stored gateway-issued provider_ref', {
          chargeId: created.chargePublicId,
          providerKey: provider.key,
          ours: providerRef,
          theirs: ack.value.providerRef,
        });
      } catch (err) {
        // Loud, because a charge that reaches this state cannot be polled and
        // will need a human with the log line below to reconcile it by hand.
        log('error', 'FAILED to store gateway provider_ref — this charge cannot be auto-reconciled', {
          chargeId: created.chargePublicId,
          providerKey: provider.key,
          theirs: ack.value.providerRef,
          error: String(err),
        });
      }
    }

    // Record the provider's stated settlement deduction (reporting).
    if (ack.value.providerFeeDeductionMinor != null) {
      try {
        await cfg.payments.recordChargeProviderFee(created.chargeId, ack.value.providerFeeDeductionMinor);
      } catch (err) {
        log('warn', 'failed to record provider fee deduction on charge (reporting only)', {
          chargeId: created.chargePublicId,
          providerKey: provider.key,
          error: String(err),
        });
      }
    }

    // Persist the next_action so the public checkout route can serve it
    // without contacting the gateway again. Fire-and-forget is intentional:
    // the response is already correct; a DB hiccup here must not block it.
    if (ack.value.nextAction != null) {
      cfg.payments.updateIntentNextAction(created.intentId, ack.value.nextAction).catch((err) => {
        log('warn', 'failed to persist next_action', { intentId: created.intentPublicId, error: String(err) });
      });
    }

    const response = {
      id: created.intentPublicId,
      object: 'payment_intent',
      status: ack.value.status,
      amount: Number(chargeAmount.amount),
      // The split of `amount` (the total the customer was charged): the
      // merchant's requested amount — which is what they are credited
      // at settlement — and the fee the customer bore on top. Always
      // present since the 2026-10-14 customer-fee model.
      merchant_amount: Number(amount.amount),
      fee_charged_to_customer: Number(customerFee),
      currency,
      reference,
      // Never the gateway's name. A merchant who learns their payment went
      // through the gateway will build on that.
      next_action: ack.value.nextAction,
      client_secret: created.clientSecret,
      checkout_url: `${checkoutBaseUrl()}/checkout/${created.intentPublicId}?cs=${created.clientSecret}`,
      created_at: new Date().toISOString(),
    };

    await cfg.identity.completeIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode, 201, response);
    log('info', 'payment intent created', { intentId: created.intentPublicId, merchantId: ctx.merchantPublicId, amount: Number(chargeAmount.amount) });

    return { status: 201, payload: response };
  } catch (err) {
    // Release the key so an immediate retry works. Holding it hostage until
    // expiry means the merchant cannot retry the request that just failed.
    await cfg.identity.releaseIdempotencyKey(ctx.merchantId, idempotencyKey, ctx.mode).catch(() => {});

    const message = String((err as Error).message ?? err);
    if (/duplicate key|unique constraint/i.test(message)) {
      return { status: 409, payload: { error: { code: 'duplicate_reference', message: 'You have already created a payment intent with this reference.' } } };
    }
    throw err;
  }
}

function validateCreateIntent(b: CreateIntentBody): { code: string; message: string } | null {
  if (typeof b.amount !== 'number' || !Number.isInteger(b.amount) || b.amount <= 0) {
    return {
      code: 'invalid_amount',
      // The single most common integration mistake, so the message is explicit.
      message: 'amount must be a positive integer in pesewas (GHS) or kobo (NGN). GHS 50.00 is 5000, not 50.00.',
    };
  }
  // 2026 Nigeria expansion: NGN added alongside GHS. Same 2-decimal minor
  // unit structure (kobo vs pesewas), so no amount-conversion logic
  // changes anywhere else — only this allowlist.
  const currency = b.currency ?? 'GHS';
  if (!['GHS', 'NGN'].includes(currency)) {
    return { code: 'unsupported_currency', message: `Only GHS and NGN are supported. Received ${b.currency}.` };
  }
  // Platform deposit ceiling (owner decision, 2026-10-15): no single
  // deposit above 5,000.00 in the charge currency, judged on the
  // requested amount — the 3% customer fee grosses up from here, so
  // the largest prompt a customer can see is 5,150.00.
  if (b.amount > MAX_DEPOSIT_MINOR) {
    return {
      code: 'amount_above_maximum',
      message: `A single deposit cannot exceed ${currency} 5,000.00. Split larger payments into separate deposits.`,
    };
  }
  if (!b.reference || typeof b.reference !== 'string') {
    return { code: 'reference_required', message: 'reference is required and must be unique within your account.' };
  }
  if (!['mobile_money', 'card', 'bank_transfer', 'ussd'].includes(b.method ?? '')) {
    return { code: 'invalid_method', message: 'method must be one of: mobile_money, card, bank_transfer, ussd.' };
  }
  if (b.method === 'mobile_money') {
    // mobile_money is Ghana-only — Nigeria's equivalent wallet coverage
    // (OPay) is not wired up yet, tracked separately.
    if (currency !== 'GHS') {
      return { code: 'invalid_method_for_currency', message: 'mobile_money is only available for GHS.' };
    }
    if (!['MTN', 'TELECEL', 'AIRTELTIGO'].includes(b.network ?? '')) {
      return { code: 'invalid_network', message: 'mobile_money requires network: MTN, TELECEL or AIRTELTIGO.' };
    }
    if (!b.customer?.phone) {
      return { code: 'customer_phone_required', message: 'mobile_money requires customer.phone.' };
    }
  }
  if (b.method === 'ussd') {
    if (currency !== 'NGN') {
      return { code: 'invalid_method_for_currency', message: 'ussd is only available for NGN.' };
    }
    if (!b.bank_code || typeof b.bank_code !== 'string' || !/^\d{3,}$/.test(b.bank_code)) {
      return { code: 'bank_code_required', message: 'ussd requires bank_code: your bank\'s numeric code (3+ digits), e.g. "058" for GTBank.' };
    }
  }
  if (b.method === 'bank_transfer' && currency !== 'NGN') {
    return { code: 'invalid_method_for_currency', message: 'bank_transfer is only available for NGN.' };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * POST /v1/webhook_endpoints
 * ------------------------------------------------------------------ */

async function createWebhookEndpoint(
  req: IncomingMessage,
  res: ServerResponse,
  cfg: ApiConfig,
  ctx: AuthedRequest,
): Promise<void> {
  if (!cfg.webhooks || !cfg.vault) {
    return sendError(res, 501, 'not_configured', 'Webhook delivery is not configured on this deployment.');
  }

  let body: { url?: string; events?: string[] };
  try {
    body = JSON.parse(await readBody(req, MAX_BODY_BYTES)) as { url?: string; events?: string[] };
  } catch {
    return sendError(res, 400, 'invalid_json', 'Request body is not valid JSON.');
  }

  const url = body.url?.trim();
  if (!url) {
    return sendError(res, 400, 'url_required', 'url is required.');
  }

  // Single source of truth, shared with the repository. Duplicating this rule
  // is what let the route accept a URL the repository then rejected.
  const allowed = checkWebhookUrl(url, ctx.mode);
  if (!allowed.ok) {
    return sendError(res, 400, 'https_required', allowed.reason);
  }

  const secret = mintWebhookSecret();

  try {
    const id = await cfg.webhooks.createEndpoint({
      merchantId: ctx.merchantId,
      mode: ctx.mode,
      url,
      secret: secret.plaintext,
      vault: cfg.vault,
      events: body.events,
    });

    // Shown once, like an API key. Encrypted at rest rather than hashed,
    // because we sign every delivery with it.
    return send(res, 201, {
      id,
      object: 'webhook_endpoint',
      url,
      secret: secret.plaintext,
      events: body.events ?? ['*'],
      message: 'Store this secret now — it is shown only once. Use it to verify the X-KevPay-Signature header.',
    });
  } catch (err) {
    return sendError(res, 400, 'endpoint_rejected', String((err as Error).message));
  }
}

/* ------------------------------------------------------------------ *
 * GET /v1/payment_intents/:id
 * ------------------------------------------------------------------ */


/* ------------------------------------------------------------------ *
 * GET /v1/checkout/:id?cs=cs_...   (public - no API key needed)
 * ------------------------------------------------------------------ */

async function validateOtp(
  req: IncomingMessage,
  res: ServerResponse,
  cfg: ApiConfig,
  ctx: AuthedRequest,
  publicId: string,
  log: NonNullable<ApiConfig['log']>,
): Promise<void> {
  let body: { otp?: string; provider_ref?: string };
  try {
    body = JSON.parse(await readBody(req, MAX_BODY_BYTES)) as { otp?: string; provider_ref?: string };
  } catch {
    return sendError(res, 400, 'invalid_json', 'Request body is not valid JSON.');
  }

  if (!body.otp) return sendError(res, 400, 'otp_required', 'otp is required.');

  const charge = await cfg.payments.findChargeByPublicId(publicId.replace(/^pi_/, 'chg_'));
  if (!charge || charge.merchantId !== ctx.merchantId) {
    return sendError(res, 404, 'not_found', `No payment intent with id ${publicId}.`);
  }

  // FIXED: this used to always resolve `cfg.defaultProviderKey` regardless
  // of which gateway this specific charge actually routed to — silently
  // wrong the instant routing sends two charges to two different gateways,
  // which is the entire reason routing exists. See
  // findIntentWithHandlingProvider() in the public checkout route above for
  // the same fix applied there.
  const handling = await cfg.payments.findHandlingProviderForCharge(charge.id);
  if (!handling) {
    return sendError(res, 404, 'not_found', `No provider attempt recorded yet for ${publicId} — nothing to validate against.`);
  }

  const clientSuppliedRef = body.provider_ref;
  if (clientSuppliedRef && clientSuppliedRef !== handling.providerRef) {
    log('warn', 'OTP validate: client-supplied provider ref does not match the server-recorded one — using the server-recorded one', {
      chargeId: charge.publicId, clientSuppliedRef, serverRef: handling.providerRef,
    });
  }

  const provider = cfg.providers.get(handling.providerKey);
  if (!provider) {
    return sendError(res, 501, 'not_supported', `No adapter registered for provider '${handling.providerKey}'.`);
  }
  if (!('validateOtp' in provider)) {
    return sendError(res, 501, 'not_supported', `OTP validation is not implemented for provider '${handling.providerKey}'.`);
  }

  const providerCtx: ProviderContext = {
    correlationId: publicId,
    log,
    recordAttempt: () => {},
  };
  const result = await (provider as any).validateOtp(handling.providerRef, body.otp, providerCtx);

  if (!result.ok) {
    return sendError(res, 402, 'otp_invalid', result.error.message);
  }

  // Persist a changed gateway providerRef (see public validate).
  if (result.value.providerRef && result.value.providerRef !== handling.providerRef) {
    try {
      await cfg.payments.updateAttemptProviderRef(charge.id, result.value.providerRef);
    } catch (err) {
      log('error', 'FAILED to store gateway provider_ref after OTP validation', {
        chargeId: charge.publicId, providerKey: handling.providerKey, error: String(err),
      });
    }
  }

  if (result.value.nextAction) {
    cfg.payments.updateIntentNextAction(charge.intentId, result.value.nextAction).catch(() => {});
  }

  return send(res, 200, { status: result.value.status ?? 'requires_action', next_action: result.value.nextAction });
}

const checkoutStaticCache = new Map<string, { at: number; value: {
  merchantName: string; description: string | null; method: string;
  network: string | null; customerHint: string | null;
  returnUrl: string | null; paymentLinkSlug: string | null;
} }>();
async function checkoutStaticFields(cfg: ApiConfig, publicId: string) {
  const hit = checkoutStaticCache.get(publicId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const sql = (cfg as any).sql;
  const fallback = { merchantName: 'Merchant', description: null, method: 'mobile_money', network: null, customerHint: null, returnUrl: null, paymentLinkSlug: null };
  try {
    const rows = await sql`
      SELECT pi.description, pi.method, pi.network, pi.customer_msisdn, pi.return_url,
        pi.metadata->>'payment_link_slug' AS payment_link_slug,
        COALESCE(NULLIF(m.trading_name, ''), NULLIF(m.legal_name, ''), 'Merchant') AS merchant_name
      FROM payment_intents pi JOIN merchants m ON m.id = pi.merchant_id
      WHERE pi.public_id = ${publicId} LIMIT 1
    ` as Array<Record<string, string | null>>;
    if (!rows.length) return fallback;
    const msisdn = rows[0].customer_msisdn;
    const local = msisdn ? (msisdn.startsWith('233') ? '0' + msisdn.slice(3) : msisdn) : null;
    const value = {
      merchantName: rows[0].merchant_name ?? 'Merchant',
      description: rows[0].description, method: rows[0].method ?? 'mobile_money',
      network: rows[0].network,
      customerHint: local && local.length >= 6 ? local.slice(0, 3) + '*'.repeat(local.length - 6) + local.slice(-3) : local,
      returnUrl: rows[0].return_url, paymentLinkSlug: rows[0].payment_link_slug ?? null,
    };
    if (checkoutStaticCache.size > 500) checkoutStaticCache.clear();
    checkoutStaticCache.set(publicId, { at: Date.now(), value });
    return value;
  } catch (err) {
    cfg.log?.('warn', 'checkout intent read failed — serving generic merchant details', { publicId, error: String(err) });
    return fallback;
  }
}
async function getCheckoutIntent(req: IncomingMessage, res: ServerResponse, cfg: ApiConfig, publicId: string): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const cs = url.searchParams.get('cs');
  if (!cs) return sendError(res, 401, 'client_secret_required', 'Pass ?cs=cs_... in the URL.');

  const statusT0 = performance.now();
  const [intent, charge] = await Promise.all([
    cfg.payments.findIntentByPublicIdAndSecret(publicId, cs),
    cfg.payments.findChargeByPublicId(publicId.replace(/^pi_/, 'chg_')),
  ]);
  if (!intent) return sendError(res, 404, 'not_found', 'No payment intent found.');
  if (!charge) return sendError(res, 404, 'not_found', 'No payment intent found.');

  // Instant credit (owner order, 2026-11-27): this route is polled
  // every 2s by the payer's page in the first minute after the
  // prompt is sent (then 5s, then 15s), and it used to only re-read
  // the STORED status — so a payment approved on the handset waited
  // for the next worker sweep (up to
  // 120s, worst case 30 minutes) before the merchant was credited.
  // When the charge is still settleable, re-query the gateway AT
  // ONCE through the one settlement pipeline (see
  // checkout-recheck.ts) and answer with the fresh status. The
  // re-check is throttled (3s per charge), never flips a charge
  // without provider truth, never double-credits, and never fails
  // this read — any error leaves the stored status standing.
  let status = charge.status;
  // Static intent/merchant fields: cached 60s + fetched in
  // parallel with the re-query — they were a sequential Neon
  // round trip on every 1s poll (450-615ms status reads live).
  const staticP = checkoutStaticFields(cfg, publicId);
  if (cfg.recheckCharge && (status === 'unknown' || status === 'processing' || status === 'requires_action')) {
    const outcome = await cfg.recheckCharge(charge.publicId).catch(() => 'skipped' as const);
    timing(cfg.log ?? (() => {}), 'checkout.status_total', statusT0, { chargeId: charge.publicId, outcome });
    if (outcome === 'settled') {
      const fresh = await cfg.payments.findChargeByPublicId(publicId.replace(/^pi_/, 'chg_')).catch(() => null);
      if (fresh) status = fresh.status;
    }
  }

  const stat = await staticP;
  const merchantName = stat.merchantName;
  const description = stat.description;
  const method = stat.method;
  const network = stat.network;
  const customerHint = stat.customerHint;
  const returnUrl = stat.returnUrl;
  const paymentLinkSlug = stat.paymentLinkSlug;

  const customerFeeMinor = charge.kevpayFeeMinorPinned ?? 0n;
  return send(res, 200, {
    id:            publicId,
    object:        'payment_intent',
    status,
    amount_minor:  Number(charge.amountMinor),
    currency:      charge.currency,
    reference:     charge.reference,
    description,
    merchant_name: merchantName,
    method,
    network,
    customer_hint: customerHint,
    next_action:   charge.nextAction ?? null,
    return_url:    returnUrl,
    // The payment link this intent was created from, when it was
    // one — the hosted checkout offers a fresh payment on the same
    // link after this one completes (Job 4, 2026-11-27). Null for
    // API-created intents and for intents created before the slug
    // was stored.
    payment_link_slug: paymentLinkSlug,
    expires_at:    new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    // The payer's receipt, in GH₵ amounts only (never a %): the
    // principal the merchant asked for, the service fee pinned at
    // creation, and the grossed total amount_minor. The checkout
    // page shows all three; the fee is the pinned value, never
    // recomputed client-side.
    merchant_amount: Number(charge.amountMinor - customerFeeMinor),
    fee_charged_to_customer: Number(customerFeeMinor),
  });
}
async function getPaymentIntent(res: ServerResponse, cfg: ApiConfig, ctx: AuthedRequest, publicId: string): Promise<void> {
  const charge = await cfg.payments.findChargeByPublicId(publicId.replace(/^pi_/, 'chg_'));

  if (!charge || charge.merchantId !== ctx.merchantId) {
    // 404 rather than 403 for another merchant's intent: confirming it exists
    // would let anyone enumerate the platform's payment ids.
    return sendError(res, 404, 'not_found', `No payment intent with id ${publicId}.`);
  }

  // GET used to return ONLY `amount` (the grossed total the customer was
  // charged: requested + customer fee) with no merchant_amount. Merchants
  // verifying by GET then credited the grossed total, over-crediting
  // wallets by the fee (GH₵100 deposit -> GH₵102.00). `amount` stays the
  // grossed total for backward compatibility; `merchant_amount` is now
  // the requested figure merchants must settle against, matching the
  // creation response and the webhook's data.amount.
  const customerFeeMinor = charge.kevpayFeeMinorPinned ?? 0n;
  return send(res, 200, {
    id: publicId,
    object: 'payment_intent',
    status: charge.status,
    amount: Number(charge.amountMinor),
    amount_charged: Number(charge.amountMinor),
    merchant_amount: Number(charge.amountMinor - customerFeeMinor),
    fee_charged_to_customer: Number(customerFeeMinor),
    currency: charge.currency,
    reference: charge.reference,
  });
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** Canonical provider errors → merchant-facing codes. Gateway names never leak. */
function mapProviderError(code: string): string {
  switch (code) {
    case 'INSUFFICIENT_FUNDS': return 'insufficient_funds';
    case 'CUSTOMER_DECLINED': return 'customer_declined';
    case 'CUSTOMER_TIMEOUT': return 'customer_timeout';
    case 'INVALID_NUMBER': return 'invalid_number';
    case 'WRONG_NETWORK': return 'wrong_network';
    case 'LIMIT_EXCEEDED': return 'limit_exceeded';
    case 'PROVIDER_UNAVAILABLE': return 'provider_unavailable';
    case 'VALIDATION_REJECTED': return 'validation_rejected';
    default: return 'payment_failed';
  }
}

function isCustomerRetryable(code: string): boolean {
  return ['INSUFFICIENT_FUNDS', 'CUSTOMER_DECLINED', 'CUSTOMER_TIMEOUT', 'PROVIDER_UNAVAILABLE'].includes(code);
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        req.destroy();
        reject(new Error('too_large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Parse a JSON request body that may be absent entirely. A POST
 * sent with no body (fetch with no `body`, no Content-Type) reads
 * as an empty string, and JSON.parse('') throws — which is how the
 * test page's Steps 2–3 got 400 invalid_json on 2026-11-27. An
 * empty or whitespace-only body reads as {} here; the caller then
 * resolves missing fields from server-side state or refuses with
 * its own field error. Malformed non-empty JSON still throws, and
 * the caller answers 400 invalid_json as before.
 */
async function readJsonBodyOrEmpty(req: IncomingMessage): Promise<unknown> {
  const raw = await readBody(req, MAX_BODY_BYTES);
  if (raw.trim() === '') return {};
  return JSON.parse(raw);
}

/**
 * The payer contact the intent was created with (POST
 * /v1/payment_intents stores customer_msisdn + network on the
 * payment_intents row), for the public checkout steps to fall back
 * to when the caller sends no phone/network. Fails soft to null —
 * no sql (unit-test servers) or a failed read just means no stored
 * contact, and the caller refuses with its usual field error.
 * The phone comes back exactly as stored (233-form from an
 * API-key create, 0-form from a payment link); callers that
 * display it normalise client-side.
 */
async function readStoredIntentContact(
  cfg: ApiConfig,
  publicId: string,
): Promise<{ phone?: string; network?: string } | null> {
  const sql = (cfg as any).sql;
  if (!sql) return null;
  try {
    const rows = (await sql`
      SELECT customer_msisdn, network
      FROM payment_intents
      WHERE public_id = ${publicId}
      LIMIT 1
    `) as Array<{ customer_msisdn: string | null; network: string | null }>;
    if (!rows.length) return null;
    return {
      phone: rows[0].customer_msisdn ?? undefined,
      network: rows[0].network ?? undefined,
    };
  } catch {
    return null;
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

function sendError(res: ServerResponse, status: number, code: string, message: string, requestId?: string): void {
  send(res, status, { error: { code, message, ...(requestId ? { request_id: requestId } : {}) } });
}
