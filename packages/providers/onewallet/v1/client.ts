/**
 * Minimal One Wallet API client for the adapter's standalone
 * helpers (connection test, verify-number, account/balance read).
 *
 * The PaymentProvider implementation in index.ts goes through the
 * shared HttpClient instead, because provider calls must record
 * attempts and obey the timeout-is-AMBIGUOUS rule. These helpers
 * mirror One WalletClient: bearer auth, abort timeout, transport
 * failures THROW and each caller translates them into its own
 * outcome vocabulary. Endpoints are FastPay's exactly
 * (lib/onewallet.js): GET /account, POST /verify-number.
 */

import { parseErrorBody, str, unwrapData, type OneWalletNetwork } from './mapper.js';

export interface OneWalletClientConfig {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const ONEWALLET_DEFAULT_BASE_URL = 'https://www.onenwallet.com/v1';
const DEFAULT_TIMEOUT_MS = 25_000; // FastPay's per-call timeout.

/** ok_live_… / ok_test_… — FastPay's key-format check, unchanged. */
export const ONEWALLET_KEY_PATTERN = /^ok_(live|test)_[A-Za-z0-9]{20,}$/;

export function oneWalletKeyMode(apiKey: string | undefined | null): 'live' | 'test' | null {
  if (!apiKey) return null;
  if (apiKey.startsWith('ok_live_')) return 'live';
  if (apiKey.startsWith('ok_test_')) return 'test';
  return null;
}

export class OneWalletClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(cfg: OneWalletClientConfig) {
    this.apiKey = cfg.apiKey ?? '';
    this.baseUrl = (cfg.baseUrl || ONEWALLET_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = cfg.fetchImpl ?? fetch;
    this.timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  static isConfigured(cfg: OneWalletClientConfig): boolean {
    return Boolean(cfg.apiKey);
  }

  get configured(): boolean {
    return Boolean(this.apiKey);
  }

  /** One authenticated call. Throws on timeout / transport failure. */
  async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    opts: { idempotencyKey?: string } = {},
  ): Promise<{ status: number; json: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
          ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { status: res.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * GET /account — the connection test (FastPay api/gateways.js).
   * Returns the provider status and, on refusal, its code+message
   * verbatim. Throws only on transport failure.
   */
  async getAccount(): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    message: string;
    data: Record<string, unknown>;
  }> {
    const res = await this.request('GET', '/account');
    const ok = res.status >= 200 && res.status < 300;
    if (ok) {
      return { ok, status: res.status, message: 'Connected — gateway answered OK.', data: unwrapData(res.json) };
    }
    const parsed = parseErrorBody(res.json, res.status);
    return {
      ok,
      status: res.status,
      code: parsed.code,
      message: `Gateway answered ${res.status}: ${parsed.message}`,
      data: unwrapData(res.json),
    };
  }

  /**
   * POST /verify-number { phone, network, amount_minor, currency }
   * — FastPay's verifyNumber, same body. The response shape is
   * not pinned down in FastPay (it never reads fields off it), so
   * this returns the raw record plus the account name ONLY when
   * the provider actually states one (account_name / name /
   * customer_name) and a `verified` flag only when stated.
   * Nothing is invented: no name in the answer = accountName null.
   */
  async verifyNumber(input: {
    phone: string;
    network: OneWalletNetwork;
    amountMinor: bigint;
  }): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    message?: string;
    verified: boolean | null;
    accountName: string | null;
    data: Record<string, unknown>;
  }> {
    const res = await this.request('POST', '/verify-number', {
      phone: input.phone,
      network: input.network,
      amount_minor: Number(input.amountMinor),
      currency: 'GHS',
    });
    const data = unwrapData(res.json);
    const ok = res.status >= 200 && res.status < 300;
    if (!ok) {
      const parsed = parseErrorBody(res.json, res.status);
      return {
        ok,
        status: res.status,
        code: parsed.code,
        message: parsed.message,
        verified: null,
        accountName: null,
        data,
      };
    }
    const accountName =
      str(data.account_name) ?? str(data.name) ?? str(data.customer_name) ?? null;
    const verified =
      typeof data.verified === 'boolean'
        ? data.verified
        : typeof data.valid === 'boolean'
          ? data.valid
          : null;
    return { ok, status: res.status, verified, accountName, data };
  }
}
