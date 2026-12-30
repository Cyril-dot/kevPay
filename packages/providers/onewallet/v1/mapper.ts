/**
 * One Wallet field mapping — the pure core of the adapter.
 *
 * Wire facts are the FastPay/InstantPay integration exactly
 * (~/workspace/fastpay-repo/lib/onewallet.js + api/payments.js +
 * api/webhook.js), which runs this gateway live:
 *
 *   - Base https://www.onenwallet.com/v1, `Authorization: Bearer
 *     ok_live_… / ok_test_…` (admin-set key; no webhook secret —
 *     deliveries are Ed25519-signed, see webhook-keys.ts).
 *   - Amounts are MINOR units (pesewas) as plain numbers:
 *     POST /payment_intents { amount, currency: 'GHS',
 *     method: 'mobile_money', network: 'MTN'|'TELECEL'|'AIRTELTIGO',
 *     customer: { phone }, reference, description?, metadata? }
 *     with an Idempotency-Key header.
 *   - The answer carries `next_action.type`:
 *     await_prompt | submit_otp | redirect | embedded | modal.
 *     Only await_prompt means a prompt is on the handset;
 *     submit_otp means collect the code and POST
 *     /payment_intents/{id}/authorize { otp } — and ONLY then.
 *     Anything else is an honest provider error, never a claimed
 *     prompt (FastPay answers 502 unexpected_next_action).
 *   - Money figures on the intent: `amount` (what the customer
 *     pays), `merchant_amount` (what settles to the merchant
 *     account), `fee_charged_to_customer`. Credit is
 *     merchant_amount ?? amount, once, after a status re-query.
 *   - Ghana single-payment cap GH₵5,000 (FastPay enforces it
 *     before calling; the adapter enforces it again).
 */

import type {
  CanonicalStatus,
  ErrorCode,
  Network,
  NextAction,
} from '@kevpay/providers-contract';

/* ------------------------------------------------------------------ *
 * Networks — One Wallet takes the canonical Ghana spellings as-is.
 * ------------------------------------------------------------------ */

export type OneWalletNetwork = 'MTN' | 'TELECEL' | 'AIRTELTIGO';

export const NETWORK_TO_ONEWALLET: Readonly<Record<Network, OneWalletNetwork>> = {
  MTN: 'MTN',
  TELECEL: 'TELECEL',
  AIRTELTIGO: 'AIRTELTIGO',
};

export function toOneWalletNetwork(network: Network): OneWalletNetwork | null {
  return NETWORK_TO_ONEWALLET[network] ?? null;
}

/** GH₵5,000 single-payment cap, minor units (FastPay docs limit). */
export const ONEWALLET_MAX_COLLECTION_MINOR = 500_000n;
/** GH₵1.00 — explicitly supported, no documented payin minimum. */
export const ONEWALLET_MIN_COLLECTION_MINOR = 100n;

/* ------------------------------------------------------------------ *
 * Statuses
 * ------------------------------------------------------------------ */

export function toCanonicalStatus(status: unknown): CanonicalStatus {
  switch (typeof status === 'string' ? status.toLowerCase() : '') {
    case 'succeeded':
    case 'successful':
    case 'success':
    case 'completed':
    case 'complete':
    case 'settled':
    case 'paid':
      return 'succeeded';
    case 'failed':
    case 'failure':
    case 'declined':
    case 'rejected':
      return 'failed';
    case 'cancelled':
    case 'canceled':
      return 'failed';
    case 'expired':
      return 'expired';
    case 'reversed':
    case 'refunded':
      return 'reversed';
    case 'requires_action':
    case 'requires_confirmation':
    case 'otp_required':
      return 'requires_action';
    case 'processing':
    case 'in_progress':
    case 'awaiting_confirmation':
    case 'pending':
    case 'created':
    case 'queued':
      return 'processing';
    default:
      // Never guess 'failed' for a money state we cannot name.
      return 'unknown';
  }
}

/* ------------------------------------------------------------------ *
 * Amounts — minor-unit numbers on the wire. Accept a clean integer
 * number or digit string; anything else is absent, not zero.
 * ------------------------------------------------------------------ */

export function minorFromWire(value: unknown): bigint | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Number.isInteger(value) ? BigInt(value) : null;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Envelopes / small readers
 * ------------------------------------------------------------------ */

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Unwrap { data: { … } } one level; a flat object passes through. */
export function unwrapData(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  const inner = record.data;
  return inner && typeof inner === 'object' && !Array.isArray(inner)
    ? (inner as Record<string, unknown>)
    : record;
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/* ------------------------------------------------------------------ *
 * Errors — provider code + message VERBATIM (FastPay rule: surface
 * the exact provider refusal, never a silent generic). Shape is
 * { error: { code, message, retry_after_seconds? } }, with flat
 * { code, message } tolerated.
 * ------------------------------------------------------------------ */

export interface OneWalletErrorBody {
  code?: string;
  message: string;
  retryAfterSeconds?: number;
}

export function parseErrorBody(body: unknown, httpStatus: number): OneWalletErrorBody {
  const b = asRecord(body);
  const err = asRecord(b.error);
  const code = str(err.code) ?? str(b.code);
  const message =
    str(err.message) ??
    (typeof b.error === 'string' ? str(b.error) : undefined) ??
    str(b.message) ??
    `Payment provider refused (HTTP ${httpStatus}) — no prompt sent.`;
  const retryRaw = err.retry_after_seconds ?? b.retry_after_seconds;
  const retryAfterSeconds =
    typeof retryRaw === 'number' && Number.isFinite(retryRaw) ? retryRaw : undefined;
  return { code, message, retryAfterSeconds };
}

export function toErrorCode(httpStatus: number, err: OneWalletErrorBody): ErrorCode {
  const text = `${err.code ?? ''} ${err.message}`.toLowerCase();
  if (/insufficient/.test(text)) return 'INSUFFICIENT_FUNDS';
  if (/duplicate|already exists|idempot/.test(text)) return 'DUPLICATE_REFERENCE';
  if (/limit|maximum|exceed|too large|above_maximum/.test(text)) return 'LIMIT_EXCEEDED';
  if (/declin|reject.*(customer|user)|customer.*(declin|reject|cancel)/.test(text)) {
    return 'CUSTOMER_DECLINED';
  }
  if (/invalid.*(number|msisdn|mobile|phone)|unknown.*(number|msisdn)|not.?found.*(number|account)/.test(text)) {
    return 'INVALID_NUMBER';
  }
  if (/wrong.*network|network.*mismatch/.test(text)) return 'WRONG_NETWORK';
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /unauthor|forbidden|invalid.*(key|token)|authentication|mode_mismatch/.test(text)
  ) {
    return 'AUTH_ERROR';
  }
  if (httpStatus === 409) return 'DUPLICATE_REFERENCE';
  if (httpStatus === 400 || httpStatus === 422 || /validation|invalid|required/.test(text)) {
    return 'VALIDATION_REJECTED';
  }
  if (httpStatus === 429 || httpStatus >= 500) return 'PROVIDER_UNAVAILABLE';
  return 'PROVIDER_ERROR';
}

/* ------------------------------------------------------------------ *
 * next_action — branch exactly like FastPay. Only await_prompt
 * means a prompt was sent. embedded/modal complete on a hosted
 * checkout: canonical form is a redirect to the checkout URL when
 * the provider gave one, and an honest error when it did not
 * (claiming "approve the prompt" there strands the customer).
 * Returns null for an unrecognised/missing step — the caller
 * turns that into the 502-style PROVIDER_ERROR.
 * ------------------------------------------------------------------ */

const PROMPT_TTL_MS = 30 * 60_000;

export function toNextAction(
  data: Record<string, unknown>,
  nowMs: number = Date.now(),
): NextAction | null {
  const na = asRecord(data.next_action);
  const type = str(na.type);
  const checkoutUrl = str(data.checkout_url) ?? str(na.url) ?? str(na.checkout_url);
  switch (type) {
    case 'await_prompt': {
      const ussdFallback = str(na.ussdFallback) ?? str(na.ussd_fallback);
      return {
        type: 'await_prompt',
        expiresAt: new Date(nowMs + PROMPT_TTL_MS).toISOString(),
        ...(ussdFallback ? { ussdFallback } : {}),
      };
    }
    case 'submit_otp':
      return {
        type: 'submit_otp',
        hint: str(na.hint) ?? str(na.message) ?? 'Enter the code sent to your phone.',
      };
    case 'redirect':
    case 'embedded':
    case 'modal':
      return checkoutUrl ? { type: 'redirect', url: checkoutUrl } : null;
    default:
      // A succeeded intent needs no next step even when the
      // provider omits next_action on the terminal read.
      if (toCanonicalStatus(data.status) === 'succeeded') return { type: 'none' };
      return null;
  }
}

/* ------------------------------------------------------------------ *
 * Webhooks — One Wallet posts
 *   { id, type: 'payment_intent.succeeded' | 'payment_intent.failed'
 *               | …, data: { intent_id, reference, amount,
 *               merchant_amount, phone?, network? } }
 * Ed25519-signed (webhook-keys.ts). Even signed, the payload is a
 * doorbell: parseCallback always requiresStatusQuery and the
 * worker credits only the re-queried intent's figures, once.
 * ------------------------------------------------------------------ */

export interface OneWalletWebhookEvent {
  /** Event id (body `id`, else the x-onewallet-event-id header). */
  eventId: string | null;
  type: string;
  data: Record<string, unknown>;
}

export function parseCallbackBody(
  rawBody: string,
  eventIdHeader?: string,
): OneWalletWebhookEvent | null {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const type = str(parsed.type) ?? str(parsed.event) ?? '';
    const data = parsed.data;
    if (!type || !data || typeof data !== 'object' || Array.isArray(data)) return null;
    return {
      eventId: str(parsed.id) ?? (eventIdHeader ? eventIdHeader : null),
      type,
      data: data as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

/** The intent id a webhook event points at, when it names one. */
export function callbackIntentId(event: OneWalletWebhookEvent): string | undefined {
  return (
    str(event.data.intent_id) ??
    str(event.data.payment_intent_id) ??
    str(event.data.id)
  );
}

export function callbackKind(type: string): 'collection' | 'payout' | 'refund' | 'unknown' {
  if (type.startsWith('payment_intent.')) return 'collection';
  if (type.startsWith('payout.')) return 'payout';
  if (type.startsWith('refund.')) return 'refund';
  return 'unknown';
}

export function callbackStatus(type: string, data: Record<string, unknown>): CanonicalStatus {
  if (type.endsWith('.succeeded') || type.endsWith('.successful')) return 'succeeded';
  if (type.endsWith('.failed') || type.endsWith('.cancelled') || type.endsWith('.canceled')) {
    return 'failed';
  }
  if (type.endsWith('.expired')) return 'expired';
  return toCanonicalStatus(data.status);
}
