/** Speed fix proof: slow verify must not block prompt path;
 *  idempotency conflict replays; fresh recheck throttle 1.2s. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApiServer, makeCheckoutRechecker } from '@kevpay/api';
import { OneWalletProviderV1 } from '@kevpay/provider-onewallet';
import type { IdentityRepo, PaymentsRepo } from '@kevpay/db';

test('prepare with 3s-slow verify returns fast, account_name null, timing logged', async () => {
  const charge = {
    id: 'cu1', publicId: 'chg_test1', intentId: 'iu1', intentPublicId: 'pi_test1',
    reference: 'order-1', merchantId: '11111111-1111-4111-8111-111111111111',
    mode: 'test' as const, amountMinor: 5000n, currency: 'GHS',
    status: 'created', settledProviderKey: null, nextAction: null,
  };
  const payments = {
    async findIntentByPublicIdAndSecret() { return { intentId: 'iu1', publicId: 'pi_test1' }; },
    async findChargeByPublicId() { return charge; },
    async updateIntentNextAction() {},
  } as unknown as PaymentsRepo;
  const logs: string[] = [];
  const provider = {
    key: 'onewallet', version: 'v1',
    verifyNumber: async () => {
      await new Promise((r) => setTimeout(r, 3_000));
      return { ok: true, accountName: 'Slow Name' };
    },
  };
  const server = createApiServer({
    port: 0, identity: {} as IdentityRepo, payments,
    providers: new Map([['onewallet', provider as never]]),
    defaultProviderKey: 'onewallet', callbackBaseUrl: 'https://hooks.test',
    resolveActiveGatewayKey: async () => 'onewallet',
    log: (_l: string, msg: string) => { logs.push(msg); },
  } as never);
  await new Promise<void>((r) => server.listen(0, r));
  const { port } = server.address() as AddressInfo;
  try {
    const t0 = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/v1/checkout/pi_test1/prepare?cs=cs_test`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '0244123456', network: 'MTN' }),
    });
    const ms = Date.now() - t0;
    assert.equal(res.status, 201);
    const body = (await res.json()) as { account_name: string | null };
    assert.equal(body.account_name, null);
    assert.ok(ms < 1_500, `prepare took ${ms}ms with slow verify`);
    assert.ok(logs.some((m) => m.includes('[KEVPAY-TIMING] prepare.total')), logs.join(','));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('onewallet idempotency conflict replays same key, no error, one intent', async () => {
  let calls = 0;
  const seenKeys: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit = {}) => {
    calls += 1;
    seenKeys.push(String((init.headers as Record<string, string>)['idempotency-key']));
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { code: 'idempotency_conflict', message: 'key in flight' } }),
        { status: 409, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      id: 'pi_ow_1', status: 'processing', amount: 5150, reference: 'order-1-momo',
      next_action: { type: 'await_prompt' },
    }), { status: 201, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const provider = new OneWalletProviderV1({
    providerKey: 'onewallet', adapterVersion: 'v1', mode: 'test', enabled: true,
    priority: 0, weight: 1, baseUrl: 'https://www.onenwallet.com/v1',
    credentials: { apiKey: 'ok_test_1234567890abcdefghij' },
  }, { fetchImpl });
  const result = await provider.initiateCollection({
    chargeId: 'chg_test', reference: 'order-1-momo',
    amount: { amount: 5150n, currency: 'GHS' }, method: 'mobile_money',
    network: 'MTN', customer: { msisdn: '0244123456' },
    callbackUrl: 'https://hooks.test/provider/onewallet/callback',
    idempotencyKey: 'order-1-momo',
  } as never, { correlationId: 'chg_test', log: () => {}, recordAttempt: () => {} });
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.deepEqual(seenKeys, ['order-1-momo', 'order-1-momo']);
});

test('fresh charge recheck has no quiet, old charge 3s', async () => {
  const now = Date.now();
  let polls = 0;
  const mk = (ageMs: number, polledAgoMs: number) => makeCheckoutRechecker({
    findCharge: async () => ({
      id: 'c1', publicId: 'chg_1', merchantId: 'm1', mode: 'live',
      status: 'processing', amountMinor: 5000n, currency: 'GHS',
      providerKey: 'onewallet', providerRef: 'pi_ow_1', pollAttempts: 1,
      createdAt: new Date(now - ageMs), lastPolledAt: new Date(now - polledAgoMs),
    }),
    hasProvider: () => true,
    pollOne: async () => { polls += 1; return { kind: 'resolved' }; },
    now: () => now,
  });
  assert.equal(await mk(10_000, 1_300)('chg_1'), 'settled'); // fresh: re-query
  assert.equal(await mk(10_000, 500)('chg_1'), 'settled'); // fresh: no quiet (2026-12-30)
  assert.equal(await mk(600_000, 1_300)('chg_1'), 'skipped'); // old, 3s quiet
  assert.equal(polls, 2);
});
