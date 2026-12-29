/**
 * One Wallet gateway — adapter + wiring contracts.
 *
 * Mock fetch throughout: no live key, no real money, no network.
 * Pins the FastPay/InstantPay wire exactly:
 *   - POST /payment_intents minor units, canonical network,
 *     customer.phone, reference, Bearer + Idempotency-Key headers;
 *   - next_action await_prompt vs submit_otp (+ OTP authorize
 *     ONLY in the submit_otp branch), unknown step = honest error;
 *   - provider error code+message verbatim;
 *   - no key / disabled = 503-shaped honest refusal, and routing
 *     never substitutes another gateway for a selected One Wallet;
 *   - Ed25519 webhook verify: valid signed accepted, unsigned /
 *     tampered / expired rejected; parseCallback doorbell
 *     (requiresStatusQuery) resolving the intent id;
 *   - payout mapping (/me/payouts amount only — destination is
 *     account-level) and honest unknown payout status;
 *   - the tokenless ingress route verifies before enqueue.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import {
  OneWalletProviderV1,
  OneWalletWebhookKeyCache,
  createOneWalletWebhookVerifier,
} from '@kevpay/provider-onewallet';
import type { ProviderConfigRow, ProviderContext } from '@kevpay/providers-contract';
import { resolveGatewayKey, Vault } from '@kevpay/db';
import { ensureOneWalletProvider, type BuiltProviders } from '@kevpay/api';
import { createIngressServer } from '@kevpay/ingress';

const API_KEY = 'ok_test_1234567890abcdefghij';

function cfg(credentials: Record<string, string> = { apiKey: API_KEY }): ProviderConfigRow {
  return {
    providerKey: 'onewallet',
    adapterVersion: 'v1',
    mode: 'test',
    enabled: true,
    priority: 0,
    weight: 1,
    baseUrl: 'https://www.onenwallet.com/v1',
    credentials,
  };
}

function ctx(attempts: unknown[] = []): ProviderContext {
  return {
    correlationId: 'chg_test',
    log: () => {},
    recordAttempt: (rec) => attempts.push(rec),
  };
}

interface SeenCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

function mockFetch(
  handler: (call: SeenCall) => { status: number; json: unknown },
  seen: SeenCall[] = [],
): typeof fetch {
  return (async (url: string, init: RequestInit = {}) => {
    const call: SeenCall = {
      url: String(url),
      method: init.method ?? 'GET',
      headers: Object.fromEntries(
        Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [
          k.toLowerCase(),
          v,
        ]),
      ),
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    };
    seen.push(call);
    const { status, json } = handler(call);
    return new Response(JSON.stringify(json), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

function collectionReq(overrides: Record<string, unknown> = {}) {
  return {
    chargeId: 'chg_test',
    reference: 'order-1-momo-1',
    amount: { amount: 5150n, currency: 'GHS' as const },
    method: 'mobile_money' as const,
    network: 'TELECEL' as const,
    customer: { msisdn: '0201234567' },
    description: 'Test payment',
    callbackUrl: 'https://hooks.test/provider/onewallet/callback',
    idempotencyKey: 'idem-1',
    ...overrides,
  };
}

test('initiateCollection maps the FastPay payment_intents body and await_prompt ack', async () => {
  const seen: SeenCall[] = [];
  const attempts: unknown[] = [];
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch(
      () => ({
        status: 201,
        json: {
          id: 'pi_ow_1',
          status: 'processing',
          amount: 5150,
          merchant_amount: 5000,
          fee_charged_to_customer: 150,
          reference: 'order-1-momo-1',
          next_action: { type: 'await_prompt' },
        },
      }),
      seen,
    ),
  });

  const result = await provider.initiateCollection(collectionReq(), ctx(attempts));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.providerRef, 'pi_ow_1');
  assert.equal(result.value.status, 'processing');
  assert.equal(result.value.nextAction.type, 'await_prompt');
  assert.equal(result.value.providerFeeDeductionMinor, 150n);

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://www.onenwallet.com/v1/payment_intents');
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].headers.authorization, `Bearer ${API_KEY}`);
  assert.equal(seen[0].headers['idempotency-key'], 'idem-1');
  assert.deepEqual(seen[0].body, {
    amount: 5150,
    currency: 'GHS',
    method: 'mobile_money',
    network: 'TELECEL',
    customer: { phone: '233201234567' },
    reference: 'order-1-momo-1',
    description: 'Test payment',
  });

  // Attempt recorded, redacted: no key material anywhere in it.
  assert.equal(attempts.length, 1);
  assert.ok(!JSON.stringify(attempts[0]).includes(API_KEY));
});

test('submit_otp branch: requires_action, then validateOtp authorizes the intent', async () => {
  const seen: SeenCall[] = [];
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch((call) => {
      if (call.url.endsWith('/authorize')) {
        return {
          status: 200,
          json: {
            id: 'pi_ow_2',
            status: 'processing',
            amount: 5150,
            merchant_amount: 5000,
            next_action: { type: 'await_prompt' },
          },
        };
      }
      return {
        status: 201,
        json: {
          id: 'pi_ow_2',
          status: 'processing',
          amount: 5150,
          merchant_amount: 5000,
          next_action: { type: 'submit_otp', hint: 'Enter the code sent to your phone.' },
        },
      };
    }, seen),
  });

  const initiated = await provider.initiateCollection(collectionReq(), ctx());
  assert.equal(initiated.ok, true);
  if (!initiated.ok) return;
  assert.equal(initiated.value.status, 'requires_action');
  assert.deepEqual(initiated.value.nextAction, {
    type: 'submit_otp',
    hint: 'Enter the code sent to your phone.',
  });

  const authorized = await provider.validateOtp('pi_ow_2', '123456', ctx());
  assert.equal(authorized.ok, true);
  if (!authorized.ok) return;
  assert.equal(authorized.value.providerRef, 'pi_ow_2');
  assert.equal(authorized.value.nextAction.type, 'await_prompt');

  const authorizeCall = seen.find((c) => c.url.endsWith('/authorize'));
  assert.equal(
    authorizeCall?.url,
    'https://www.onenwallet.com/v1/payment_intents/pi_ow_2/authorize',
  );
  assert.deepEqual(authorizeCall?.body, { otp: '123456' });
});

test('unknown next_action is an honest provider error, never a claimed prompt', async () => {
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch(() => ({
      status: 201,
      json: { id: 'pi_ow_3', status: 'processing', next_action: { type: 'carrier_pigeon' } },
    })),
  });
  const result = await provider.initiateCollection(collectionReq(), ctx());
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'PROVIDER_ERROR');
  assert.equal(result.error.providerCode, 'unexpected_next_action');
  assert.equal(result.error.httpStatus, 502);
  assert.match(result.error.message, /carrier_pigeon/);
});

test('provider refusal surfaces code and message verbatim', async () => {
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch(() => ({
      status: 422,
      json: { error: { code: 'insufficient_balance', message: 'Wallet balance too low for this payment.' } },
    })),
  });
  const result = await provider.initiateCollection(collectionReq(), ctx());
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.providerCode, 'insufficient_balance');
  assert.equal(result.error.message, 'Wallet balance too low for this payment.');
  assert.equal(result.error.httpStatus, 422);
});

test('GH₵5,000 cap is enforced before any provider call', async () => {
  const seen: SeenCall[] = [];
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch(() => ({ status: 201, json: {} }), seen),
  });
  const result = await provider.initiateCollection(
    collectionReq({ amount: { amount: 500_001n, currency: 'GHS' as const } }),
    ctx(),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'LIMIT_EXCEEDED');
  assert.equal(seen.length, 0);
});

test('no key and disabled both refuse 503-shaped, no prompt sent', async () => {
  const noKey = new OneWalletProviderV1(cfg({ apiKey: '' }), {
    fetchImpl: mockFetch(() => ({ status: 201, json: {} })),
  });
  const r1 = await noKey.initiateCollection(collectionReq(), ctx());
  assert.equal(r1.ok, false);
  if (!r1.ok) {
    assert.equal(r1.error.httpStatus, 503);
    assert.equal(r1.error.providerCode, 'provider_not_configured');
  }

  const disabled = new OneWalletProviderV1(cfg({ apiKey: API_KEY, enabled: 'false' }), {
    fetchImpl: mockFetch(() => ({ status: 201, json: {} })),
  });
  const r2 = await disabled.initiateCollection(collectionReq(), ctx());
  assert.equal(r2.ok, false);
  if (!r2.ok) {
    assert.equal(r2.error.httpStatus, 503);
    assert.equal(r2.error.providerCode, 'provider_disabled');
  }
});

test('selected One Wallet is never substituted when unconfigured', async () => {
  assert.equal(
    resolveGatewayKey({
      activeGateway: 'onewallet',
      isRegistered: () => false,
      defaultKey: 'onewallet',
    }),
    'onewallet',
  );

  const built: BuiltProviders = {
    providers: new Map(),
    defaultProviderKey: 'onewallet',
    summary: [],
  };
  // Admin DB only — no env fallback (minimal-env backend).
  const noKey = await ensureOneWalletProvider(built, {});
  assert.equal(noKey.registered, false);
  assert.match(noKey.error ?? '', /not configured/);
  assert.equal(built.providers.has('onewallet'), false);

  // A stored key with the wrong format is refused at registration.
  const vault = new Vault(randomBytes(32).toString('base64'));
  const sealed = vault.seal('not-a-key');
  const sql = async () => [{
    api_key_encrypted: sealed.ciphertext,
    api_key_last_four: '-key',
    api_key_key_id: sealed.keyId,
    enabled: true,
    updated_at: null,
  }];
  const badKey = await ensureOneWalletProvider(built, { sql, vault });
  assert.equal(badKey.registered, false);
  assert.match(badKey.error ?? '', /ok_live_/);
});

test('queryCollectionStatus reports the gross amount and stated deduction', async () => {
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch(() => ({
      status: 200,
      json: {
        id: 'pi_ow_1',
        status: 'succeeded',
        amount: 5150,
        merchant_amount: 5000,
        fee_charged_to_customer: 150,
        reference: 'order-1-momo-1',
      },
    })),
  });
  const result = await provider.queryCollectionStatus('pi_ow_1', ctx());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.status, 'succeeded');
  assert.equal(result.value.amount?.amount, 5150n);
  assert.equal(result.value.providerFeeMinor, 150n);
});

/* ------------------------------------------------------------------ *
 * Ed25519 webhooks
 * ------------------------------------------------------------------ */

function signedDelivery(opts: { tamper?: boolean; expired?: boolean; unsigned?: boolean } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const cache = new OneWalletWebhookKeyCache({ initialKeys: { 'kid-test': pem } });
  const body = JSON.stringify({
    id: 'evt_1',
    type: 'payment_intent.succeeded',
    data: {
      intent_id: 'pi_ow_1',
      reference: 'order-1-momo-1',
      amount: 5150,
      merchant_amount: 5000,
      network: 'TELECEL',
    },
  });
  const ts = String(Math.floor(Date.now() / 1000) - (opts.expired ? 10_000 : 0));
  const eventId = 'evt_1';
  const signedBody = opts.tamper ? body.replace('5000', '999999') : body;
  const signature = cryptoSign(
    null,
    Buffer.from(`${ts}.${eventId}.${body}`, 'utf8'),
    privateKey,
  ).toString('base64url');
  const headers: Record<string, string> = opts.unsigned
    ? {}
    : {
        'x-onewallet-timestamp': ts,
        'x-onewallet-event-id': eventId,
        'x-onewallet-signature': `kid=kid-test,v1=${signature}`,
      };
  return { cache, body: signedBody, headers };
}

test('Ed25519 verify accepts a valid signed delivery; parse is a doorbell', () => {
  const { cache, body, headers } = signedDelivery();
  const provider = new OneWalletProviderV1(cfg(), { webhookKeyCache: cache });
  const raw = { body, headers, receivedAt: new Date().toISOString() };

  const verdict = provider.verifyCallback(raw);
  assert.equal(verdict.ok, true);

  const parsed = provider.parseCallback(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.providerRef, 'pi_ow_1');
  assert.equal(parsed.value.status, 'succeeded');
  assert.equal(parsed.value.kind, 'collection');
  assert.equal(parsed.value.requiresStatusQuery, true);
  assert.equal(parsed.value.amount?.amount, 5000n, 'merchant_amount ?? amount');
});

test('Ed25519 verify rejects unsigned, tampered and expired deliveries', () => {
  for (const opts of [{ unsigned: true }, { tamper: true }, { expired: true }]) {
    const { cache, body, headers } = signedDelivery(opts);
    const provider = new OneWalletProviderV1(cfg(), { webhookKeyCache: cache });
    const verdict = provider.verifyCallback({
      body,
      headers,
      receivedAt: new Date().toISOString(),
    });
    assert.equal(verdict.ok, false, JSON.stringify(opts));
  }
});

test('ingress tokenless route verifies Ed25519 before enqueue, dedupes on event id', async () => {
  const { cache, body, headers } = signedDelivery();
  const enqueued: Array<{ dedupeKey?: string }> = [];
  const queue = {
    async enqueue(_q: string, _name: string, _payload: unknown, opts: { dedupeKey?: string }) {
      enqueued.push(opts);
      return { enqueued: true };
    },
  };
  const { server } = createIngressServer({
    port: 0,
    queue: queue as never,
    callbackTokens: {},
    callbackVerifiers: { onewallet: createOneWalletWebhookVerifier({ cache }) },
    log: () => {},
  });
  await new Promise<void>((r) => server.listen(0, r));
  const { port } = server.address() as AddressInfo;
  try {
    const unsigned = await fetch(`http://127.0.0.1:${port}/provider/onewallet/callback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    assert.equal(unsigned.status, 401);
    assert.equal(enqueued.length, 0);

    const signed = await fetch(`http://127.0.0.1:${port}/provider/onewallet/callback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });
    assert.equal(signed.status, 200);
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].dedupeKey, 'onewallet:event:evt_1');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

/* ------------------------------------------------------------------ *
 * Payouts + helpers
 * ------------------------------------------------------------------ */

test('initiatePayout sends amount only (account-level destination), fee from net_minor', async () => {
  const seen: SeenCall[] = [];
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch(
      () => ({ status: 201, json: { id: 'po_ow_1', status: 'processing', net_minor: 9900 } }),
      seen,
    ),
  });
  assert.equal(provider.capabilities.payouts, false, 'merchant disbursements must not dispatch here');

  const result = await provider.initiatePayout(
    {
      payoutId: 'po_test',
      reference: 'po_test',
      amount: { amount: 10_000n, currency: 'GHS' },
      destination: { kind: 'mobile_money', msisdn: '233244123456', network: 'MTN' },
      narration: 'float withdrawal',
      idempotencyKey: 'po-idem-1',
    },
    ctx(),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.providerRef, 'po_ow_1');
  assert.equal(result.value.status, 'processing');
  assert.equal(result.value.providerFeeMinor, 100n);
  assert.equal(seen[0].url, 'https://www.onenwallet.com/v1/me/payouts');
  assert.equal(seen[0].headers['idempotency-key'], 'po-idem-1');
  assert.deepEqual(seen[0].body, { amount_minor: 10_000, currency: 'GHS' });

  const status = await provider.queryPayoutStatus('po_ow_1', ctx());
  assert.equal(status.ok, true);
  if (status.ok) assert.equal(status.value.status, 'unknown', 'no invented payout status endpoint');
});

test('verifyNumber helper posts the FastPay body; healthCheck reads /account', async () => {
  const seen: SeenCall[] = [];
  const provider = new OneWalletProviderV1(cfg(), {
    fetchImpl: mockFetch((call) => {
      if (call.url.endsWith('/verify-number')) {
        return { status: 200, json: { verified: true, account_name: 'AMA SERWAA' } };
      }
      return { status: 200, json: { id: 'acct_1' } };
    }, seen),
  });

  const verified = await provider.verifyNumber({
    phone: '0244123456',
    network: 'MTN',
    amountMinor: 5150n,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.accountName, 'AMA SERWAA');
  assert.deepEqual(seen[0].body, {
    phone: '233244123456',
    network: 'MTN',
    amount_minor: 5150,
    currency: 'GHS',
  });

  const health = await provider.healthCheck();
  assert.equal(health.state, 'healthy');
  assert.ok(seen.some((c) => c.url === 'https://www.onenwallet.com/v1/account'));
});
