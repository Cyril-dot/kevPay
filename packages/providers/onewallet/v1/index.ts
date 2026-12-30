/**
 * One Wallet provider adapter (v1) — direct MoMo collections over
 * the One Wallet API (https://www.onenwallet.com/v1), wired
 * exactly like FastPay/InstantPay runs it live
 * (~/workspace/fastpay-repo/lib/onewallet.js, api/payments.js,
 * api/webhook.js, api/gateways.js, api/settings.js):
 *
 *   - ONE admin-set secret: the Bearer key (ok_live_… / ok_test_…).
 *     No webhook secret exists — deliveries are Ed25519-signed
 *     against public keys at /.well-known/onewallet-webhook-keys.json
 *     (webhook-keys.ts). Mode follows the key prefix.
 *   - Collections: POST /payment_intents (minor units, GHS,
 *     mobile_money, MTN|TELECEL|AIRTELTIGO, customer.phone,
 *     reference) + Idempotency-Key. Branch on next_action.type:
 *     await_prompt = prompt sent; submit_otp = collect the code
 *     and POST /payment_intents/{id}/authorize { otp } (ONLY in
 *     that branch); redirect/embedded/modal = hosted checkout;
 *     anything else = honest provider error, no claimed prompt.
 *   - Status: GET /payment_intents/{id}. Credit is the
 *     re-queried merchant_amount ?? amount, once, through the
 *     existing ledger path — the callback is a doorbell
 *     (parseCallback always requiresStatusQuery), even signed.
 *   - Ghana cap GH₵5,000 per payment, enforced before the call.
 *   - No key / gateway disabled = 503-shaped honest refusal
 *     (PROVIDER_UNAVAILABLE, httpStatus 503), never a silent
 *     substitution: routing keeps the selected gateway selected.
 *   - Provider refusals surface code+message VERBATIM.
 *
 * PAYOUTS — READ THIS. POST /me/payouts { amount_minor, currency }
 * takes NO destination: FastPay uses it only to pull the platform
 * float to the payout account configured on the One Wallet
 * account itself (api/ops.js admin withdraw), and merchant
 * payouts there are manual. So this adapter implements
 * initiatePayout as that float withdrawal (destination ignored,
 * documented on the method) and declares capabilities.payouts
 * FALSE: merchant disbursements must never dispatch here, or a
 * merchant payout would be marked paid while the money landed in
 * the platform's own configured account. The admin float
 * withdrawal path is the one caller allowed through (dispatcher
 * exception for source 'admin_withdrawal'). There is no payout
 * status endpoint in the FastPay integration, so
 * queryPayoutStatus answers 'unknown' honestly — a human
 * resolves it; nothing is guessed paid or failed.
 */

import {
  Ok,
  Err,
  ProviderError,
  money,
  type PaymentProvider,
  type ProviderConfigRow,
  type ProviderContext,
  type ProviderResult,
  type CollectionRequest,
  type CollectionAck,
  type PayoutRequest,
  type PayoutAck,
  type StatusResult,
  type RawCallback,
  type ParsedCallbackEvent,
  type VerificationResult,
  type ProviderCapabilities,
  type HealthStatus,
  type Network,
  type PaymentMethod,
} from '@kevpay/providers-contract';
import { HttpClient, msisdn } from '@kevpay/providers-shared';
import {
  OneWalletClient,
  ONEWALLET_DEFAULT_BASE_URL,
  oneWalletKeyMode,
} from './client.js';
import {
  ONEWALLET_MAX_COLLECTION_MINOR,
  ONEWALLET_MIN_COLLECTION_MINOR,
  callbackIntentId,
  callbackKind,
  callbackStatus,
  minorFromWire,
  parseCallbackBody,
  parseErrorBody,
  str,
  toCanonicalStatus,
  toErrorCode,
  toNextAction,
  toOneWalletNetwork,
  unwrapData,
} from './mapper.js';
import {
  OneWalletWebhookKeyCache,
  signatureHeadersFrom,
} from './webhook-keys.js';

const KEY = 'onewallet';
const VERSION = 'v1';
const TIMEOUT_MS = 25_000; // FastPay's per-call timeout.

export interface OneWalletCredentials {
  /** Bearer API key (ok_live_… / ok_test_…). Admin-set; env fallback only. */
  apiKey: string;
  /** 'false' disables the gateway (admin toggle) — honest 503s. */
  enabled?: string;
  /**
   * Optional pinned webhook public keys as JSON { kid: pem }.
   * Public keys, not a secret — the well-known document is the
   * normal source; this only pre-seeds the verify cache.
   */
  webhookPublicKeys?: string;
}

export interface OneWalletAdapterOptions {
  fetchImpl?: typeof fetch;
  webhookKeyCache?: OneWalletWebhookKeyCache;
  now?: () => number;
}

export class OneWalletProviderV1 implements PaymentProvider {
  readonly key = KEY;
  readonly version = VERSION;
  readonly mode: 'test' | 'live';
  readonly capabilities: ProviderCapabilities;

  private readonly http: HttpClient;
  private readonly client: OneWalletClient;
  private readonly baseUrl: string;
  private readonly creds: OneWalletCredentials;
  private readonly webhookKeys: OneWalletWebhookKeyCache;

  constructor(cfg: ProviderConfigRow, opts: OneWalletAdapterOptions = {}) {
    const rawBase = (cfg.baseUrl || ONEWALLET_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.baseUrl = rawBase.endsWith('/v1') ? rawBase : `${rawBase}/v1`;
    this.creds = cfg.credentials as unknown as OneWalletCredentials;
    // Mode follows the key (ok_live_ / ok_test_); cfg.mode is the
    // fallback when no key is set yet.
    this.mode = oneWalletKeyMode(this.creds.apiKey) ?? cfg.mode;
    this.http = new HttpClient({
      providerKey: KEY,
      adapterVersion: VERSION,
      defaultTimeoutMs: TIMEOUT_MS,
      fetchImpl: opts.fetchImpl,
    });
    this.client = new OneWalletClient({
      apiKey: this.creds.apiKey,
      baseUrl: this.baseUrl,
      fetchImpl: opts.fetchImpl,
      timeoutMs: TIMEOUT_MS,
    });
    this.webhookKeys =
      opts.webhookKeyCache ??
      new OneWalletWebhookKeyCache({ fetchImpl: opts.fetchImpl, now: opts.now });
    if (this.creds.webhookPublicKeys) {
      try {
        const pinned = JSON.parse(this.creds.webhookPublicKeys) as Record<string, string>;
        this.webhookKeys.seed(pinned);
      } catch {
        /* a malformed pin must not stop the adapter booting */
      }
    }

    this.capabilities = {
      collections: true,
      // FALSE on purpose — see the header. /me/payouts pays the
      // account-level configured destination only; it cannot pay
      // an arbitrary merchant destination.
      payouts: false,
      nativeRefunds: false,
      hostedCheckout: true,
      statusQuery: true,
      cards: false,
      bankTransfer: false,
      directMomoPrompt: true,
      networks: ['MTN', 'TELECEL', 'AIRTELTIGO'],
      currencies: ['GHS'],
      minAmount: ONEWALLET_MIN_COLLECTION_MINOR,
      maxAmount: ONEWALLET_MAX_COLLECTION_MINOR,
      ...cfg.capabilitiesOverride,
    };
  }

  supportsNetwork(n: Network): boolean {
    return this.capabilities.networks.includes(n);
  }

  supportsMethod(m: PaymentMethod): boolean {
    return m === 'mobile_money';
  }

  /** Configured = a key is set and the admin toggle is on. */
  get configured(): boolean {
    return Boolean(this.creds.apiKey) && this.creds.enabled !== 'false';
  }

  private authHeaders(): Record<string, string> {
    return { authorization: `Bearer ${this.creds.apiKey}` };
  }

  /**
   * The honest no-key/disabled refusal (FastPay: 503
   * provider_not_configured / provider_disabled, "no prompt
   * sent"). httpStatus carries the 503 so HTTP surfaces can
   * answer it as-is.
   */
  private notConfiguredError(): ProviderError {
    const disabled = Boolean(this.creds.apiKey) && this.creds.enabled === 'false';
    return this.http.error(
      'PROVIDER_UNAVAILABLE',
      disabled
        ? 'Payments are temporarily unavailable — no prompt sent'
        : 'Payments are not live yet — no prompt sent',
      { httpStatus: 503, providerCode: disabled ? 'provider_disabled' : 'provider_not_configured' },
    );
  }

  /**
   * Fire-and-forget cache refresh when stale (off the verify
   * path). Cold-cache loading is ensure/healthCheck's job — a
   * collection must never wait on, or trigger, a key fetch.
   */
  private maybeRefreshWebhookKeys(): void {
    if (this.webhookKeys.size > 0 && this.webhookKeys.isStale()) {
      void this.webhookKeys.refresh().catch(() => {});
    }
  }

  /**
   * Refresh the Ed25519 key cache from the well-known document.
   * Called by ensureOneWalletProvider at registration/reload and
   * by healthCheck — verifyCallback itself never does I/O.
   */
  async refreshWebhookKeys(): Promise<boolean> {
    return this.webhookKeys.refresh();
  }

  /* ---------------------------------------------------------------- *
   * Collections — POST /payment_intents, direct MoMo push.
   * ---------------------------------------------------------------- */

  async initiateCollection(req: CollectionRequest, ctx: ProviderContext): Promise<ProviderResult<CollectionAck>> {
    try {
      if (!this.configured) return Err(this.notConfiguredError());
      if (req.method !== 'mobile_money') {
        return Err(this.http.error('VALIDATION_REJECTED', `onewallet handles mobile_money only, got '${req.method}'`));
      }
      if (req.amount.currency !== 'GHS') {
        return Err(this.http.error('VALIDATION_REJECTED', `onewallet is GHS-only, got '${req.amount.currency}'`));
      }
      if (req.amount.amount > ONEWALLET_MAX_COLLECTION_MINOR) {
        return Err(
          this.http.error('LIMIT_EXCEEDED', 'Maximum single payment is GH₵5,000.00 — split it.', {
            providerCode: 'amount_above_maximum',
          }),
        );
      }
      if (!req.customer.msisdn) {
        return Err(this.http.error('VALIDATION_REJECTED', 'mobile_money collection requires customer.msisdn'));
      }
      if (!req.network) {
        return Err(this.http.error('VALIDATION_REJECTED', 'mobile_money collection requires a network'));
      }
      const network = toOneWalletNetwork(req.network);
      if (!network) {
        return Err(this.http.error('VALIDATION_REJECTED', `Network ${req.network} is not offered by One Wallet.`));
      }
      const phone = normaliseMsisdn(req.customer.msisdn);
      if (!phone) {
        return Err(this.http.error('INVALID_NUMBER', `Not a valid Ghanaian MSISDN: ${req.customer.msisdn}`));
      }

      this.maybeRefreshWebhookKeys();
      const sendOnce = () => this.http.send(
        {
          method: 'POST',
          url: `${this.baseUrl}/payment_intents`,
          headers: { ...this.authHeaders(), 'idempotency-key': req.idempotencyKey },
          json: {
            amount: Number(req.amount.amount),
            currency: 'GHS',
            method: 'mobile_money',
            network,
            customer: { phone },
            reference: req.reference,
            ...(req.description ? { description: req.description } : {}),
            ...(req.metadata && Object.keys(req.metadata).length > 0
              ? { metadata: req.metadata }
              : {}),
          },
          operation: 'onewallet.collection',
          chargeId: req.chargeId,
          retryable: false,
        },
        ctx,
      );
      let res = await sendOnce();
      // Idempotency replay (7UP hit same-key rejection): a racing
      // retry with the same key+reference must replay the original
      // intent, never error and never double-prompt. On a conflict
      // answer, wait briefly and re-send the SAME key once — the
      // provider then returns the stored original response.
      if (res.status === 409 || /idempoten/i.test(JSON.stringify(res.json ?? ''))) {
        await new Promise((r) => setTimeout(r, 400));
        const replay = await sendOnce();
        if (replay.status >= 200 && replay.status < 300) res = replay;
        else if (replay.status !== 409) res = replay;
      }
      if (res.status < 200 || res.status >= 300) {
        const parsed = parseErrorBody(res.json, res.status);
        return Err(
          this.http.error(toErrorCode(res.status, parsed), parsed.message, {
            httpStatus: res.status,
            providerCode: parsed.code,
            raw: res.json,
          }),
        );
      }
      return this.toCollectionAck(res.json, res.status);
    } catch (err) {
      return Err(asProviderError(err));
    }
  }

  /**
   * Shared intent-answer mapping (create + OTP authorize): the
   * providerRef is the intent id, next_action branches exactly
   * like FastPay, an unrecognised step is an honest
   * PROVIDER_ERROR (FastPay's 502 unexpected_next_action).
   */
  private toCollectionAck(json: unknown, httpStatus: number): ProviderResult<CollectionAck> {
    const data = unwrapData(json);
    const intentId = str(data.id);
    if (!intentId) {
      return Err(
        this.http.error('PROVIDER_ERROR', 'One Wallet accepted the payment but returned no intent id', {
          httpStatus,
          raw: json,
        }),
      );
    }
    const status = toCanonicalStatus(data.status);
    if (status === 'failed' || status === 'expired') {
      const parsed = parseErrorBody(json, httpStatus);
      const reason =
        parsed.message !== `Payment provider refused (HTTP ${httpStatus}) — no prompt sent.`
          ? parsed.message
          : (str(data.failure_reason) ?? str(data.reason) ?? 'no reason given');
      return Err(
        this.http.error('PROVIDER_ERROR', `One Wallet reported the payment as ${String(data.status)} at initiation: ${reason}`, {
          httpStatus,
          providerCode: parsed.code,
          raw: json,
        }),
      );
    }
    const nextAction = toNextAction(data);
    if (!nextAction) {
      const na = str((data.next_action as Record<string, unknown> | undefined)?.type);
      return Err(
        this.http.error(
          'PROVIDER_ERROR',
          `Payment provider returned an unexpected step (${na ?? str(data.status) ?? 'none'}) — no prompt sent. Try again.`,
          { httpStatus: 502, providerCode: 'unexpected_next_action', raw: json },
        ),
      );
    }
    // Stated settlement deduction: amount − merchant_amount when
    // both are stated (fee_charged_to_customer is the same figure
    // from the customer's side). Reporting only — settlement
    // pricing stays kevPay's pinned fee stack.
    const amount = minorFromWire(data.amount);
    const merchantAmount = minorFromWire(data.merchant_amount);
    const deduction =
      amount !== null && merchantAmount !== null && amount >= merchantAmount
        ? amount - merchantAmount
        : minorFromWire(data.fee_charged_to_customer);
    return Ok({
      providerRef: intentId,
      // submit_otp is a customer action even when the provider
      // calls the intent 'processing'.
      status: nextAction.type === 'submit_otp' ? 'requires_action' : status,
      nextAction,
      ...(deduction !== null ? { providerFeeDeductionMinor: deduction } : {}),
      raw: json,
    });
  }

  /**
   * OTP authorize — POST /payment_intents/{id}/authorize { otp }.
   * Called ONLY when initiation answered next_action submit_otp
   * (the existing /validate routes reach it via validateOtp).
   * The answer is another intent read: await_prompt means the
   * prompt now goes out, succeeded means done — settlement still
   * comes from the status re-query / poller, never from here.
   */
  async validateOtp(
    providerRef: string,
    otp: string,
    ctx: ProviderContext,
  ): Promise<ProviderResult<CollectionAck>> {
    try {
      if (!this.configured) return Err(this.notConfiguredError());
      if (!/^\d{4,8}$/.test(otp)) {
        return Err(this.http.error('VALIDATION_REJECTED', 'otp must be 4–8 digits'));
      }
      const res = await this.http.send(
        {
          method: 'POST',
          url: `${this.baseUrl}/payment_intents/${encodeURIComponent(providerRef)}/authorize`,
          headers: this.authHeaders(),
          json: { otp },
          operation: 'onewallet.authorize_otp',
          retryable: false,
        },
        ctx,
      );
      if (res.status < 200 || res.status >= 300) {
        const parsed = parseErrorBody(res.json, res.status);
        return Err(
          this.http.error(toErrorCode(res.status, parsed), parsed.message, {
            httpStatus: res.status,
            providerCode: parsed.code,
            raw: res.json,
          }),
        );
      }
      return this.toCollectionAck(res.json, res.status);
    } catch (err) {
      return Err(asProviderError(err));
    }
  }

  async queryCollectionStatus(providerRef: string, ctx: ProviderContext): Promise<ProviderResult<StatusResult>> {
    try {
      if (!this.configured) return Err(this.notConfiguredError());
      const res = await this.http.send(
        {
          method: 'GET',
          url: `${this.baseUrl}/payment_intents/${encodeURIComponent(providerRef)}`,
          headers: this.authHeaders(),
          operation: 'onewallet.collection_status',
          retryable: true,
        },
        ctx,
      );
      if (res.status === 404) {
        return Ok({ status: 'unknown', providerRef });
      }
      if (res.status < 200 || res.status >= 300) {
        const parsed = parseErrorBody(res.json, res.status);
        return Err(
          this.http.error(toErrorCode(res.status, parsed), parsed.message, {
            httpStatus: res.status,
            providerCode: parsed.code,
            raw: res.json,
          }),
        );
      }
      return Ok(toStatusResult(providerRef, res.json));
    } catch (err) {
      return Err(asProviderError(err));
    }
  }

  /* ---------------------------------------------------------------- *
   * Payouts — POST /me/payouts, ACCOUNT-LEVEL destination only.
   * The destination on the request is NOT sent (the endpoint has
   * no field for it): money goes to the payout account configured
   * on the One Wallet account. capabilities.payouts is false so
   * merchant disbursements never land here; the admin float
   * withdrawal is the intended caller.
   * ---------------------------------------------------------------- */

  async initiatePayout(req: PayoutRequest, ctx: ProviderContext): Promise<ProviderResult<PayoutAck>> {
    try {
      if (!this.configured) return Err(this.notConfiguredError());
      if (req.amount.currency !== 'GHS') {
        return Err(this.http.error('VALIDATION_REJECTED', `onewallet is GHS-only, got '${req.amount.currency}'`));
      }
      const res = await this.http.send(
        {
          method: 'POST',
          url: `${this.baseUrl}/me/payouts`,
          headers: { ...this.authHeaders(), 'idempotency-key': req.idempotencyKey },
          json: { amount_minor: Number(req.amount.amount), currency: 'GHS' },
          operation: 'onewallet.payout',
          retryable: false,
        },
        ctx,
      );
      if (res.status < 200 || res.status >= 300) {
        const parsed = parseErrorBody(res.json, res.status);
        return Err(
          this.http.error(toErrorCode(res.status, parsed), parsed.message, {
            httpStatus: res.status,
            providerCode: parsed.code,
            raw: res.json,
          }),
        );
      }
      const data = unwrapData(res.json);
      const id = str(data.id);
      if (!id) {
        // Accepted (2xx) with no handle to query by: money may
        // have moved — AMBIGUOUS, never failed, never re-sent.
        return Err(
          this.http.error('AMBIGUOUS', 'One Wallet accepted the payout but returned no id — money may have moved, resolve manually', {
            httpStatus: res.status,
            raw: res.json,
          }),
        );
      }
      const status = toCanonicalStatus(data.status);
      if (status === 'failed' || status === 'expired') {
        const parsed = parseErrorBody(res.json, res.status);
        return Err(
          this.http.error('PROVIDER_ERROR', `One Wallet reported the payout as ${String(data.status)} at initiation: ${parsed.message}`, {
            httpStatus: res.status,
            providerCode: parsed.code,
            raw: res.json,
          }),
        );
      }
      // FastPay reads net_minor off the answer; the gap to the
      // requested amount is the provider's stated fee.
      const netMinor = minorFromWire(data.net_minor);
      const fee =
        netMinor !== null && req.amount.amount >= netMinor
          ? req.amount.amount - netMinor
          : minorFromWire(data.fee_minor);
      return Ok({
        providerRef: id,
        status: status === 'unknown' ? 'processing' : status,
        ...(fee !== null ? { providerFeeMinor: fee } : {}),
        raw: res.json,
      });
    } catch (err) {
      return Err(asProviderError(err));
    }
  }

  /**
   * No payout status endpoint exists in the FastPay integration
   * — do not invent one. 'unknown' keeps the payout processing
   * for a human to resolve against the One Wallet dashboard;
   * it is never guessed paid (double-pay risk) or failed
   * (refund-while-paid risk).
   */
  async queryPayoutStatus(providerRef: string, _ctx: ProviderContext): Promise<ProviderResult<StatusResult>> {
    return Ok({
      status: 'unknown',
      providerRef,
      raw: { note: 'One Wallet payout status is not queryable via the documented API — resolve manually.' },
    });
  }

  /* ---------------------------------------------------------------- *
   * Callbacks — Ed25519 against the cached well-known keys.
   * verifyCallback is synchronous and fail-closed (unsigned,
   * tampered, expired, unknown kid all reject); the cache
   * refresh path is documented in webhook-keys.ts. parseCallback
   * always requiresStatusQuery: the worker re-queries the intent
   * and credits merchant_amount ?? amount once via the ledger.
   * ---------------------------------------------------------------- */

  verifyCallback(raw: RawCallback): VerificationResult {
    const outcome = this.webhookKeys.verifySync(raw.body, signatureHeadersFrom(raw.headers));
    if (!outcome.ok) {
      return { ok: false, reason: `One Wallet webhook verification failed: ${outcome.reason}`, alert: true };
    }
    const event = parseCallbackBody(raw.body, outcome.eventId);
    if (!event || !callbackIntentId(event)) {
      return { ok: false, reason: 'One Wallet callback body was not a recognisable event (needs type + data.intent_id)', alert: false };
    }
    // 'hmac' is the contract's signed-delivery method label; the
    // actual scheme is Ed25519 (no shared secret exists).
    return { ok: true, method: 'hmac' };
  }

  parseCallback(raw: RawCallback): ProviderResult<ParsedCallbackEvent> {
    const event = parseCallbackBody(raw.body, raw.headers['x-onewallet-event-id']);
    if (!event) {
      return Err(this.http.error('VALIDATION_REJECTED', 'One Wallet callback body was not a recognisable webhook event'));
    }
    const intentId = callbackIntentId(event);
    if (!intentId) {
      return Err(this.http.error('VALIDATION_REJECTED', 'One Wallet callback carried no data.intent_id to resolve'));
    }
    const amountMinor = minorFromWire(event.data.merchant_amount) ?? minorFromWire(event.data.amount);
    let payload: unknown = null;
    try {
      payload = JSON.parse(raw.body) as unknown;
    } catch {
      payload = null;
    }
    return Ok({
      providerRef: intentId,
      status: callbackStatus(event.type, event.data),
      ...(amountMinor !== null ? { amount: money(amountMinor, 'GHS') } : {}),
      metadata: {
        event: event.type,
        event_id: event.eventId,
        reference: str(event.data.reference) ?? null,
        network: str(event.data.network) ?? null,
      },
      kind: callbackKind(event.type),
      // Doorbell, not a statement — signed or not, settlement
      // comes from GET /payment_intents/{id} in the worker.
      requiresStatusQuery: true,
      raw: payload,
    });
  }

  /* ---------------------------------------------------------------- *
   * Standalone helpers (non-contract, probed by name like
   * One Wallet's): verify-number, account/balance, connection test.
   * ---------------------------------------------------------------- */

  /**
   * POST /verify-number for a stated amount — the account-check
   * pattern. Arrow property: callers extract it unbound (the
   * One Wallet lookupAccountName lesson).
   */
  verifyNumber = async (input: {
    phone: string;
    network: Network;
    amountMinor: bigint;
  }): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    message?: string;
    verified: boolean | null;
    accountName: string | null;
  }> => {
    const network = toOneWalletNetwork(input.network);
    const phone = normaliseMsisdn(input.phone);
    if (!network || !phone) {
      return { ok: false, status: 400, code: 'invalid_number', message: 'Not a valid Ghana MoMo number/network.', verified: null, accountName: null };
    }
    const r = await this.client.verifyNumber({ phone, network, amountMinor: input.amountMinor });
    return {
      ok: r.ok,
      status: r.status,
      code: r.code,
      message: r.message,
      verified: r.verified,
      accountName: r.accountName,
    };
  };

  /** GET /account — connection test with verbatim provider error. */
  async testConnection(): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    message: string;
  }> {
    const r = await this.client.getAccount();
    return { ok: r.ok, status: r.status, code: r.code, message: r.message };
  }

  /**
   * Gateway float from GET /account, major units, null when the
   * answer states no balance figure we recognise — never a
   * made-up number (admin balance/withdraw fail closed on null).
   * FastPay passes /account through unread, so field names here
   * are read defensively: *_minor integers first, then major
   * numbers.
   */
  async getAvailableBalance(currency: string): Promise<number | null> {
    if (currency !== 'GHS' || !this.configured) return null;
    try {
      const r = await this.client.getAccount();
      if (!r.ok) return null;
      const d = r.data;
      for (const field of ['available_balance_minor', 'balance_minor', 'available_minor']) {
        const minor = minorFromWire(d[field]);
        if (minor !== null) return Number(minor) / 100;
      }
      for (const field of ['available_balance', 'balance', 'available']) {
        const v = d[field];
        if (typeof v === 'number' && Number.isFinite(v)) return v;
      }
      return null;
    } catch {
      return null;
    }
  }

  async getGatewayBalance(): Promise<{
    accountName: string | null;
    accountNumber: string | null;
    accountType: string | null;
    availableBalanceMajor: number;
    currency: string;
  } | null> {
    const available = await this.getAvailableBalance('GHS');
    if (available === null) return null;
    return {
      accountName: null,
      accountNumber: null,
      accountType: 'onewallet account',
      availableBalanceMajor: available,
      currency: 'GHS',
    };
  }

  /* ---------------------------------------------------------------- *
   * Health — GET /account (authenticated; proves key + reachability)
   * and a webhook-key cache refresh while we are here.
   * ---------------------------------------------------------------- */

  async healthCheck(): Promise<HealthStatus> {
    if (!this.configured) {
      return { state: 'down', detail: 'One Wallet is not configured (no key set, or gateway disabled)' };
    }
    const t0 = Date.now();
    try {
      const [account] = await Promise.all([
        this.client.getAccount(),
        this.webhookKeys.refresh().catch(() => false),
      ]);
      const latencyMs = Date.now() - t0;
      if (!account.ok) {
        return { state: 'down', detail: account.message };
      }
      if (latencyMs > 5_000) return { state: 'degraded', latencyMs, detail: 'account check slow' };
      return { state: 'healthy', latencyMs };
    } catch (err) {
      return { state: 'down', detail: `One Wallet account check failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function toStatusResult(providerRef: string, json: unknown): StatusResult {
  const data = unwrapData(json);
  const status = toCanonicalStatus(data.status);
  // `amount` is what the customer paid (the gross the charge row
  // carries); merchant_amount is the settlement figure. Report
  // the gross so reconciliation compares like with like, and
  // surface the stated deduction as the provider fee.
  const amountMinor = minorFromWire(data.amount) ?? minorFromWire(data.merchant_amount);
  const merchantAmount = minorFromWire(data.merchant_amount);
  const gross = minorFromWire(data.amount);
  const fee =
    gross !== null && merchantAmount !== null && gross >= merchantAmount
      ? gross - merchantAmount
      : minorFromWire(data.fee_charged_to_customer);
  return {
    status,
    ...(amountMinor !== null ? { amount: money(amountMinor, 'GHS') } : {}),
    providerRef: str(data.id) ?? providerRef,
    ...(fee !== null ? { providerFeeMinor: fee } : {}),
    raw: json,
  };
}

function normaliseMsisdn(input: string): string | null {
  try {
    return msisdn.normalise(input, 'GH');
  } catch {
    return null;
  }
}

function asProviderError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  return new ProviderError({
    code: 'PROVIDER_ERROR',
    message: `Unhandled One Wallet adapter error: ${String(err)}`,
    providerKey: KEY,
    adapterVersion: VERSION,
    cause: err,
  });
}

export const oneWalletV1Factory = (cfg: ProviderConfigRow) => new OneWalletProviderV1(cfg);

export {
  NETWORK_TO_ONEWALLET,
  ONEWALLET_MAX_COLLECTION_MINOR,
  ONEWALLET_MIN_COLLECTION_MINOR,
  toOneWalletNetwork,
  toCanonicalStatus,
  toErrorCode,
  toNextAction,
  parseCallbackBody,
} from './mapper.js';

export {
  OneWalletClient,
  type OneWalletClientConfig,
  ONEWALLET_DEFAULT_BASE_URL,
  ONEWALLET_KEY_PATTERN,
  oneWalletKeyMode,
} from './client.js';

export {
  OneWalletWebhookKeyCache,
  createOneWalletWebhookVerifier,
  signatureHeadersFrom,
  ONEWALLET_WEBHOOK_KEYS_URL,
  ONEWALLET_WEBHOOK_REPLAY_WINDOW_SECONDS,
  type OneWalletSignatureHeaders,
  type OneWalletVerifyOutcome,
} from './webhook-keys.js';
