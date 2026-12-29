/**
 * One Wallet webhook signing — Ed25519, exactly as FastPay verifies
 * it (~/workspace/fastpay-repo/api/webhook.js). There is NO webhook
 * secret to configure anywhere: One Wallet signs every delivery
 * with its private key and publishes the public keys at
 * https://www.onenwallet.com/.well-known/onewallet-webhook-keys.json
 * ({ keys: [{ kid, public_key }] }, public_key is a PEM).
 *
 * Delivery headers:
 *   x-onewallet-timestamp  unix seconds
 *   x-onewallet-event-id   event id
 *   x-onewallet-signature  kid=<kid>,v1=<base64url Ed25519 sig>
 * Signed bytes: `${timestamp}.${eventId}.${rawBody}` (utf8).
 * Replay window: 300 seconds either way. Unsigned, tampered,
 * expired, or unknown-kid deliveries FAIL CLOSED.
 *
 * THE CACHE, AND THE CONTRACT. PaymentProvider.verifyCallback
 * must not do I/O (50ms budget in the ingress/worker path), so
 * verification here is synchronous against a cached key set.
 * The cache is refreshed (async, off the verify path) by:
 *   - ensureOneWalletProvider at registration/boot and on every
 *     admin save/reload (it awaits refreshWebhookKeys()),
 *   - the adapter's healthCheck(),
 *   - the ingress verifier below, which MAY do I/O: on an unknown
 *     kid or a stale cache it refetches the well-known document
 *     once and then verifies synchronously,
 *   - opportunistically (fire-and-forget) from adapter calls when
 *     the cache is older than the TTL.
 * A cold cache in the worker therefore only happens if every
 * refresh above failed — verifyCallback then rejects (fail
 * closed) and the status poller still settles the charge from
 * provider truth; no credit ever rides on an unverified body.
 */

import { createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';

export const ONEWALLET_WEBHOOK_KEYS_URL =
  'https://www.onenwallet.com/.well-known/onewallet-webhook-keys.json';

/** Replay window, seconds — FastPay's 300s, unchanged. */
export const ONEWALLET_WEBHOOK_REPLAY_WINDOW_SECONDS = 300;

const CACHE_TTL_MS = 5 * 60_000;

export interface OneWalletSignatureHeaders {
  timestamp?: string;
  eventId?: string;
  signature?: string;
}

export type OneWalletVerifyOutcome =
  | { ok: true; kid: string; eventId: string }
  | { ok: false; reason: string };

export class OneWalletWebhookKeyCache {
  private keys = new Map<string, KeyObject>();
  private fetchedAtMs = 0;
  private readonly keysUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    opts: {
      keysUrl?: string;
      fetchImpl?: typeof fetch;
      now?: () => number;
      /** Pre-seeded kid → PEM public keys (tests, ops pinning). */
      initialKeys?: Record<string, string>;
    } = {},
  ) {
    this.keysUrl = opts.keysUrl ?? ONEWALLET_WEBHOOK_KEYS_URL;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    if (opts.initialKeys) this.seed(opts.initialKeys);
  }

  /** Install kid → PEM keys without any I/O. Bad PEMs are dropped. */
  seed(keys: Record<string, string>): void {
    for (const [kid, pem] of Object.entries(keys)) {
      try {
        this.keys.set(kid, createPublicKey(pem));
      } catch {
        /* a malformed pinned key must not take the cache down */
      }
    }
    if (this.keys.size > 0 && this.fetchedAtMs === 0) this.fetchedAtMs = this.now();
  }

  get size(): number {
    return this.keys.size;
  }

  has(kid: string): boolean {
    return this.keys.has(kid);
  }

  isStale(): boolean {
    return this.now() - this.fetchedAtMs > CACHE_TTL_MS;
  }

  /**
   * Refetch the well-known key document. Never throws: a failed
   * refresh keeps whatever keys are already cached (rotation
   * overlap means the old kid usually still verifies) and reports
   * false so callers can log it.
   */
  async refresh(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(this.keysUrl, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return false;
      const doc = (await res.json()) as {
        keys?: Array<{ kid?: unknown; public_key?: unknown }>;
      };
      const next = new Map<string, KeyObject>();
      for (const entry of doc.keys ?? []) {
        if (typeof entry.kid !== 'string' || typeof entry.public_key !== 'string') continue;
        try {
          next.set(entry.kid, createPublicKey(entry.public_key));
        } catch {
          /* skip a malformed entry, keep the rest */
        }
      }
      if (next.size === 0) return false;
      this.keys = next;
      this.fetchedAtMs = this.now();
      return true;
    } catch {
      return false;
    }
  }

  /** Refresh only when the cache is stale or lacks `kid`. */
  async refreshIfNeeded(kid?: string): Promise<void> {
    if (this.isStale() || (kid !== undefined && !this.keys.has(kid))) {
      await this.refresh();
    }
  }

  /**
   * Synchronous verification against the cached keys — the
   * verifyCallback path. No I/O, fail closed on anything missing.
   */
  verifySync(body: string, headers: OneWalletSignatureHeaders): OneWalletVerifyOutcome {
    const { timestamp, eventId, signature } = headers;
    if (!timestamp || !eventId || !signature) {
      return { ok: false, reason: 'missing x-onewallet-timestamp/event-id/signature headers (unsigned delivery rejected)' };
    }
    const ts = Number(timestamp);
    if (!Number.isFinite(ts)) {
      return { ok: false, reason: 'x-onewallet-timestamp is not a unix timestamp' };
    }
    if (Math.abs(this.now() / 1000 - ts) > ONEWALLET_WEBHOOK_REPLAY_WINDOW_SECONDS) {
      return { ok: false, reason: 'webhook timestamp outside the 300s replay window' };
    }
    const parts: Record<string, string> = {};
    for (const piece of signature.split(',')) {
      const eq = piece.indexOf('=');
      if (eq > 0) parts[piece.slice(0, eq).trim()] = piece.slice(eq + 1).trim();
    }
    const kid = parts.kid;
    const v1 = parts.v1;
    if (!kid || !v1) {
      return { ok: false, reason: 'x-onewallet-signature must carry kid= and v1=' };
    }
    const key = this.keys.get(kid);
    if (!key) {
      return {
        ok: false,
        reason: `no cached One Wallet webhook key for kid ${kid} (cache refreshes at boot/reload/health-check; failing closed)`,
      };
    }
    let valid = false;
    try {
      valid = cryptoVerify(
        null,
        Buffer.from(`${timestamp}.${eventId}.${body}`, 'utf8'),
        key,
        Buffer.from(v1, 'base64url'),
      );
    } catch {
      valid = false;
    }
    return valid
      ? { ok: true, kid, eventId }
      : { ok: false, reason: 'Ed25519 signature did not verify' };
  }

  /**
   * Async verification for the ingress route, which may do I/O:
   * refresh once on an unknown kid / stale cache (key rotation),
   * then verify synchronously. Still fail closed.
   */
  async verify(body: string, headers: OneWalletSignatureHeaders): Promise<OneWalletVerifyOutcome> {
    const kid = /(?:^|,)\s*kid=([^,]+)/.exec(headers.signature ?? '')?.[1]?.trim();
    await this.refreshIfNeeded(kid);
    return this.verifySync(body, headers);
  }
}

/** Read the three signing headers off a lower-cased header record. */
export function signatureHeadersFrom(
  headers: Readonly<Record<string, string>>,
): OneWalletSignatureHeaders {
  return {
    timestamp: headers['x-onewallet-timestamp'],
    eventId: headers['x-onewallet-event-id'],
    signature: headers['x-onewallet-signature'],
  };
}

/**
 * The verifier the ingress mounts for POST /provider/onewallet/callback
 * (tokenless route — the Ed25519 signature is the gate, exactly like
 * FastPay's webhook ingress). One instance per process; its key
 * cache is independent of any adapter instance's.
 */
export function createOneWalletWebhookVerifier(
  opts: { keysUrl?: string; fetchImpl?: typeof fetch; cache?: OneWalletWebhookKeyCache } = {},
): {
  verify: (input: {
    body: string;
    headers: Readonly<Record<string, string>>;
  }) => Promise<OneWalletVerifyOutcome>;
  refresh: () => Promise<boolean>;
  cache: OneWalletWebhookKeyCache;
} {
  const cache =
    opts.cache ??
    new OneWalletWebhookKeyCache({ keysUrl: opts.keysUrl, fetchImpl: opts.fetchImpl });
  return {
    cache,
    refresh: () => cache.refresh(),
    verify: ({ body, headers }) => cache.verify(body, signatureHeadersFrom(headers)),
  };
}
