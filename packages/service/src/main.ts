/**
 * kevPay — ONE backend service (owner order, 2026-12-29:
 * "backend both the api and ingress combined like fastpay and
 * prime market").
 *
 * One process, one port (PORT), one hosting bill:
 *
 *   ingress layer (gateway.ts: request IDs, logs, security headers,
 *   body ceiling, rate limit — provider webhooks exempt)
 *     → webhook ingress   POST /provider/onewallet/callback (Ed25519)
 *     → API               /v1/* (auth, admin, me, checkout, links…)
 *     → worker jobs       in-process (callback consumer, status
 *                         poller, webhook sender, payout dispatcher,
 *                         reconciliation, auto-withdrawal)
 *
 * Env is set ONCE on this service — the minimal FastPay-style
 * set only: DATABASE_URL, DIRECT_DATABASE_URL (optional, derived
 * blank), UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN,
 * CREDENTIAL_VAULT_KEY, ADMIN_EMAIL, ADMIN_PASSWORD, CORS_ORIGIN
 * (single frontend origin; checkout links derive from it) and
 * platform PORT. Callback base derives from the platform public
 * origin (RENDER_EXTERNAL_URL / RAILWAY_PUBLIC_DOMAIN). Gateway
 * keys are NOT env: they are set in Admin Settings. Mode is
 * hardcoded live; worker/migrate always on.
 *
 * Auto-migrate runs on boot inside createApiRuntime — no manual
 * SQL, no separate migrate step in production.
 *
 * Standalone api/ingress/worker entries still exist for LOCAL DEV
 * only; this is the deployable. Run ONE instance: worker claims
 * are atomic and payout dispatch is lease-guarded, but job sweeps
 * assume a single scheduler — do not scale replicas and do not
 * run a standalone worker alongside without a leader lock.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApiRuntime, frontendOrigins, derivedStatsToken } from '@kevpay/api';
import { createIngressHandler, callbackTokensFromEnv } from '@kevpay/ingress';
import { RedisQueue } from '@kevpay/queue';
import { createOneWalletWebhookVerifier } from '@kevpay/provider-onewallet';
import { createGatewayServer, type ReadinessReport } from './gateway.js';

function loadEnv(): void {
  const path = resolve(process.cwd(), '.env');
  if (!existsSync(path)) return;
  try {
    (process as unknown as { loadEnvFile?: (p: string) => void }).loadEnvFile?.(path);
  } catch {
    /* the named missing-env errors below are clearer */
  }
}

function log(level: 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>): void {
  console.log(JSON.stringify({ level, msg: `[KEVPAY-SERVICE] ${msg}`, ts: new Date().toISOString(), ...fields }));
}

/** The one public origin of this service — webhook URLs point here. */
export function publicBaseUrl(port: number, env: NodeJS.ProcessEnv = process.env): string {
  // Platform-injected public origin only — no callback env var.
  if (env.RENDER_EXTERNAL_URL) return env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  return `http://localhost:${port}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref()),
  ]);
}

/** Worker heartbeat older than this = loop wedged, not merely busy. */
const WORKER_STALE_MS = 300_000;

export async function main(): Promise<void> {
  // Last-resort guard: a stray rejection must log, not kill the
  // one service that holds API + ingress + worker.
  process.on('unhandledRejection', (err) => {
    log('error', 'unhandled rejection (service stays up)', { error: String(err) });
  });
  loadEnv();

  if (!process.env.DATABASE_URL) {
    console.error('[KEVPAY-SERVICE] DATABASE_URL is not set — the one required env var. Set it on this service and redeploy.');
    process.exit(1);
  }

  const port = Number(process.env.PORT || 3000);
  const baseUrl = publicBaseUrl(port);
  const tokens = callbackTokensFromEnv();
  // Worker always ON in the combined service (no env switch).
  const workerOn = true;

  // Redis queue: ingress writes, callback consumer reads. Optional
  // at boot (the status poller still settles charges), loud when
  // missing — ingress then 500s callbacks so providers retry.
  let queue: RedisQueue | null = null;
  try {
    queue = RedisQueue.fromEnv();
    const latency = await withTimeout(queue.ping(), 5_000);
    log('info', 'redis connected', { latencyMs: latency });
  } catch (err) {
    log('error', 'redis NOT connected — webhook callbacks cannot be queued (providers will retry); status polling still settles payments', {
      error: String(err).split('\n')[0],
    });
    queue = null;
  }

  if (!process.env.CREDENTIAL_VAULT_KEY) {
    log('warn', 'CREDENTIAL_VAULT_KEY not set — gateway keys/documents/webhook signing that need the vault stay disabled');
  }
  // API + embedded worker (auto-migrates on boot, no manual SQL).
  // Callback base = this same service: ingress is mounted below
  // on the same port, so gateway callback URLs point here.
  const runtime = await createApiRuntime({
    port,
    callbackBaseUrl: baseUrl,
    worker: workerOn,
  });

  const queueForIngress = queue ?? ({
    enqueue: async () => { throw new Error('redis_not_configured'); },
  } as unknown as RedisQueue);
  const ingress = createIngressHandler({
    port,
    queue: queueForIngress,
    callbackTokens: tokens,
    // One Wallet's route is tokenless and Ed25519-gated (public
    // keys only — no secret to configure), always mounted:
    // POST /provider/onewallet/callback. Unsigned deliveries 401
    // before anything is queued; the worker re-verifies.
    callbackVerifiers: { onewallet: (() => {
      const inner = createOneWalletWebhookVerifier();
      return { verify: async (input: { body: string; headers: Readonly<Record<string, string>> }) => {
        const verdict = await inner.verify(input);
        // Last-webhook visibility for Admin Settings (fire-forget).
        void runtime.sql`UPDATE onewallet_settings SET last_webhook_at = now(), last_webhook_status = ${verdict.ok ? 'accepted' : `rejected: ${verdict.reason ?? 'bad signature'}`} WHERE id = TRUE`.catch(() => {});
        return verdict;
      } };
    })() },
    log: (level, msg, fields) => log(level, `ingress: ${msg}`, fields),
  });

  const readiness = async (): Promise<ReadinessReport> => {
    let db: ReadinessReport['db'] = 'unknown';
    try {
      await withTimeout(runtime.sql`SELECT 1`, 2_000);
      db = 'ok';
    } catch {
      db = 'error';
    }
    let redis: ReadinessReport['redis'] = queue ? 'error' : 'not_configured';
    if (queue) {
      try {
        await withTimeout(queue.ping(), 2_000);
        redis = 'ok';
      } catch {
        redis = 'error';
      }
    }
    // Actual worker state: enabled-but-never-started, crashed
    // beyond supervision, or heartbeat stale = 'failed' and the
    // deploy must not go healthy. Redis does NOT gate readiness:
    // without it callbacks retry at the provider and the status
    // poller still settles — degraded, reported, not down.
    const ws = runtime.workerStatus();
    const stale = ws?.lastBeatAt != null && Date.now() - Date.parse(ws.lastBeatAt) > WORKER_STALE_MS;
    const worker: ReadinessReport['worker'] = !workerOn
      ? 'off'
      : !runtime.workerStarted || (ws != null && !ws.alive) || stale
        ? 'failed'
        : 'on';
    return {
      db,
      redis,
      worker,
      workerRestarts: ws?.restarts,
      workerLastBeatAt: ws?.lastBeatAt ?? null,
      migration: runtime.migrationStatus,
      ingressProviders: [...Object.keys(tokens), 'onewallet'],
    };
  };

  const server = createGatewayServer({
    apiHandler: runtime.handler,
    ingressHandler: ingress.handler,
    ingressStats: () => ingress.stats,
    readiness,
    allowedOrigins: frontendOrigins(),
    // /stats token derived from CREDENTIAL_VAULT_KEY (no env var).
    statsToken: derivedStatsToken() ?? undefined,
    log,
  });

  // Keep the One Wallet TLS connection warm: a cold handshake on
  // the prompt path added seconds. Cheap HEAD every 20s reuses
  // the undici pool socket (no auth, no key, response ignored).
  const warm = setInterval(() => {
    fetch('https://www.onenwallet.com/v1/account', { method: 'HEAD' }).catch(() => {});
  }, 20_000);
  warm.unref();
  fetch('https://www.onenwallet.com/v1/account', { method: 'HEAD' }).catch(() => {});

  server.listen(port, () => {
    log('info', 'kevPay ONE service listening', {
      port,
      publicBaseUrl: baseUrl,
      mode: runtime.mode,
      api: 'on (/v1/*)',
      ingress: `on (/provider/*/callback/*, providers: ${[...Object.keys(tokens), 'onewallet (Ed25519)'].join(', ')})`,
      worker: workerOn ? (runtime.workerStarted ? 'on (in-process)' : 'FAILED TO START — see /health/ready') : 'OFF (dev only)',
      migration: runtime.migrationStatus,
      health: '/health',
      readiness: '/health/ready',
    });
    log('info', `webhook URL: ${baseUrl}/provider/onewallet/callback (Ed25519, shown in Admin Settings)`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    log('info', `${signal} — draining (finishing in-flight requests, stopping worker)`);
    runtime.stopWorker();
    server.close(() => {
      log('info', 'stopped cleanly', { ingress: ingress.stats });
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => {
      log('error', 'drain timed out — forcing exit');
      process.exit(1);
    }, 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isMain = process.argv[1] !== undefined && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href;

if (isMain) {
  main().catch((err) => {
    console.error(`[KEVPAY-SERVICE] failed to start: ${(err as Error).message}`);
    process.exit(1);
  });
}
