/**
 * Combined service tests (owner order 2026-12-29): ONE process, ONE
 * port serving API + webhook ingress, worker in-process — like
 * the other kevPay services. These boot the real gateway handler with the
 * real ingress handler (fake queue) and a stub API handler, and
 * prove routing, health/readiness honesty, hardening, and that
 * provider webhooks are rate-limit-exempt but signature-gated.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createGatewayHandler, maskPath, publicBaseUrl, type ReadinessReport } from '@kevpay/service';
import { createIngressHandler } from '@kevpay/ingress';
import { createOneWalletWebhookVerifier } from '@kevpay/provider-onewallet';
import type { RedisQueue } from '@kevpay/queue';

const TOKEN = 'test-token-abcdefghijklmnop';

function fakeQueue() {
  const calls: unknown[] = [];
  const queue = {
    async enqueue(...args: unknown[]) {
      calls.push(args);
      return { enqueued: true, jobId: 'job_1' };
    },
    async ping() { return 1; },
  } as unknown as RedisQueue;
  return { queue, calls };
}

async function withGateway(
  opts: {
    readiness?: ReadinessReport;
    rateLimitPerMinute?: number;
    authRateLimitPerMinute?: number;
    statsToken?: string;
  },
  fn: (base: string, calls: unknown[]) => Promise<void>,
): Promise<void> {
  const { queue, calls } = fakeQueue();
  const ingress = createIngressHandler({
    port: 0,
    queue,
    callbackTokens: { mock: TOKEN },
    callbackVerifiers: { onewallet: createOneWalletWebhookVerifier() },
    log: () => {},
  });
  const handler = createGatewayHandler({
    apiHandler: (req, res) => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      res.writeHead(path.startsWith('/v1/') ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(path.startsWith('/v1/') ? { ok: true, path } : { error: { code: 'not_found' } }));
    },
    ingressHandler: ingress.handler,
    ingressStats: () => ingress.stats,
    readiness: async () => opts.readiness ?? {
      db: 'ok', redis: 'ok', worker: 'on', migration: 'ok', ingressProviders: ['onewallet'],
    },
    rateLimitPerMinute: opts.rateLimitPerMinute,
    authRateLimitPerMinute: opts.authRateLimitPerMinute,
    statsToken: opts.statsToken,
    allowedOrigins: new Set(['https://app.example.com']),
    log: () => {},
  });
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, calls);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test('one port: /health, API route, webhook route and 404 all answer', async () => {
  await withGateway({}, async (base, calls) => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json() as { status: string; service: string; components: Record<string, string> };
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.service, 'kevpay');
    assert.equal(healthBody.components.api, 'on');
    assert.equal(healthBody.components.ingress, 'on');
    // Hardening headers + request id on every response.
    assert.ok(health.headers.get('x-request-id'));
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');

    const api = await fetch(`${base}/v1/account`);
    assert.equal(api.status, 200);

    const unknown = await fetch(`${base}/nope`);
    assert.equal(unknown.status, 404);

    // Token-gated provider callback reaches ingress and queues.
    const cb = await fetch(`${base}/provider/mock/callback/${TOKEN}`, {
      method: 'POST', body: '{"reference":"r1"}', headers: { 'content-type': 'application/json' },
    });
    assert.equal(cb.status, 200);
    assert.equal(calls.length, 1);

    // Wrong token: 404, nothing queued.
    const bad = await fetch(`${base}/provider/mock/callback/wrong`, { method: 'POST', body: '{}' });
    assert.equal(bad.status, 404);
    assert.equal(calls.length, 1);
  });
});

test('unsigned One Wallet webhook is rejected 401 on the combined port, never queued', async () => {
  await withGateway({}, async (base, calls) => {
    const res = await fetch(`${base}/provider/onewallet/callback`, {
      method: 'POST', body: '{"event":"payment.succeeded"}', headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.status, 401);
    assert.equal(calls.length, 0);
  });
});

test('/health/ready is honest: db down or worker failed = 503, /health stays 200', async () => {
  await withGateway(
    { readiness: { db: 'error', redis: 'not_configured', worker: 'on', migration: 'failed', ingressProviders: ['onewallet'] } },
    async (base) => {
      const ready = await fetch(`${base}/health/ready`);
      assert.equal(ready.status, 503);
      const body = await ready.json() as Record<string, unknown>;
      assert.equal(body.status, 'not_ready');
      assert.equal(body.db, 'error');
      assert.equal(body.redis, 'not_configured');
      assert.equal(body.migration, 'failed');
      const health = await fetch(`${base}/health`);
      assert.equal(health.status, 200);
    },
  );
  await withGateway(
    { readiness: { db: 'ok', redis: 'error', worker: 'failed', migration: 'ok', ingressProviders: ['onewallet'] } },
    async (base) => {
      const ready = await fetch(`${base}/health/ready`);
      assert.equal(ready.status, 503);
      assert.equal(((await ready.json()) as Record<string, unknown>).worker, 'failed');
    },
  );
  await withGateway({}, async (base) => {
    const ready = await fetch(`${base}/health/ready`);
    assert.equal(ready.status, 200);
    assert.equal(((await ready.json()) as Record<string, unknown>).status, 'ready');
  });
});

test('rate limit: API throttled, provider webhooks and health exempt', async () => {
  await withGateway({ rateLimitPerMinute: 2 }, async (base) => {
    assert.equal((await fetch(`${base}/v1/account`)).status, 200);
    assert.equal((await fetch(`${base}/v1/account`)).status, 200);
    assert.equal((await fetch(`${base}/v1/account`)).status, 429);
    // Webhooks never throttled (a retry storm must not lose payments).
    for (let i = 0; i < 5; i++) {
      const cb = await fetch(`${base}/provider/mock/callback/${TOKEN}`, { method: 'POST', body: `{"i":${i}}` });
      assert.equal(cb.status, 200);
    }
    assert.equal((await fetch(`${base}/health`)).status, 200);
  });
});

test('CSRF guard: cross-site session mutation refused, allowed origin and GET pass', async () => {
  await withGateway({}, async (base) => {
    const evil = await fetch(`${base}/v1/me/payouts`, {
      method: 'POST', headers: { origin: 'https://evil.example.com' }, body: '{}',
    });
    assert.equal(evil.status, 403);
    const good = await fetch(`${base}/v1/me/payouts`, {
      method: 'POST', headers: { origin: 'https://app.example.com' }, body: '{}',
    });
    assert.equal(good.status, 200);
    const get = await fetch(`${base}/v1/me/profile`, { headers: { origin: 'https://evil.example.com' } });
    assert.equal(get.status, 200);
  });
});

test('/stats is token-gated on the combined port', async () => {
  await withGateway({}, async (base) => {
    assert.equal((await fetch(`${base}/stats`)).status, 404);
  });
  await withGateway({ statsToken: 's3cret' }, async (base) => {
    assert.equal((await fetch(`${base}/stats`)).status, 404);
    const ok = await fetch(`${base}/stats`, { headers: { 'x-stats-token': 's3cret' } });
    assert.equal(ok.status, 200);
  });
});

test('maskPath never logs a callback token; publicBaseUrl derives from platform origin', () => {
  assert.equal(maskPath(`/provider/mock/callback/${TOKEN}`), '/provider/mock/callback/***');
  // No PUBLIC_CALLBACK_BASE_URL env var: platform-injected origin only.
  assert.equal(publicBaseUrl(3000, { RENDER_EXTERNAL_URL: 'https://kevpay.onrender.com/' }), 'https://kevpay.onrender.com');
  assert.equal(publicBaseUrl(3000, { RAILWAY_PUBLIC_DOMAIN: 'kevpay.up.railway.app' }), 'https://kevpay.up.railway.app');
  assert.equal(publicBaseUrl(3000, {}), 'http://localhost:3000');
});
