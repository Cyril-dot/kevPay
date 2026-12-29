/**
 * kevPay — ONE backend service (owner order, 2026-12-29:
 * "backend both the api and ingress combined like fastpay and
 * prime market").
 *
 * One process, one port (PORT), one hosting bill:
 *
 *   ingress layer (gateway.ts: request IDs, logs, security headers,
 *   body ceiling, rate limit — provider webhooks exempt)
 *     → webhook ingress   POST /provider/{provider}/callback/{token}
 *                         POST /provider/onewallet/callback (Ed25519)
 *     → API               /v1/* (auth, admin, me, checkout, links…)
 *     → worker jobs       in-process (callback consumer, status
 *                         poller, webhook sender, payout dispatcher,
 *                         reconciliation, auto-withdrawal, sweep)
 *
 * Env is set ONCE on this service: DATABASE_URL /
 * CREDENTIAL_VAULT_KEY → api+worker, UPSTASH_REDIS_* → ingress
 * queue + callback consumer, *_CALLBACK_TOKEN → ingress,
 * FRONTEND_URL/CORS_ORIGINS → api CORS, PUBLIC_CALLBACK_BASE_URL
 * (or CALLBACK_BASE_URL) → callback URLs shown in admin. Gateway
 * keys are NOT env: they are set in Admin Settings.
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
import { createApiRuntime, frontendOrigins } from '@kevpay/api';
import { createIngressHandler, callbackTokensFromEnv } from '@kevpay/ingress';
import { RedisQueue } from '@kevpay/queue';
import { Vault, getYebeckSettings } from '@kevpay/db';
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
  const explicit = env.PUBLIC_CALLBACK_BASE_URL ?? env.CALLBACK_BASE_URL ?? env.PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  if (env.RENDER_EXTERNAL_URL) return env.RENDER_EXTERNAL_URL.replace(/\/$/, '');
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

  const port = Number(process.env.PORT || process.env.API_PORT || 3000);
  const baseUrl = publicBaseUrl(port);
  const tokens = callbackTokensFromEnv();
  // Worker default ON in the combined service. WORKER_IN_API=false
  // is a local-dev escape hatch only — production must not set it.
  const workerOn = process.env.WORKER_IN_API !== 'false';
  if (!workerOn) {
    log('warn', 'WORKER_IN_API=false — worker OFF. Local dev only; callbacks will not settle in production like this.');
  }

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
  if (process.env.KEVPAY_MODE === undefined) {
    log('warn', "KEVPAY_MODE not set — booting in 'test' mode; set KEVPAY_MODE=live for real money");
  }

  // API + embedded worker (auto-migrates on boot, no manual SQL).
  // Callback base = this same service: ingress is mounted below
  // on the same port, so gateway callback URLs point here.
  const runtime = await createApiRuntime({
    port,
    callbackBaseUrl: baseUrl,
    worker: workerOn,
  });

  // Stored Yebeck callback-token adoption: Admin Settings mints/
  // stores the token and displays a webhook URL carrying it, but
  // ingress only knew env tokens — save keys in admin and the
  // displayed URL would 404 unless YEBECK_CALLBACK_TOKEN was also
  // copied into env. One process holds DB+vault+ingress, so merge
  // the stored token into the live map at boot and refresh every
  // minute (a fresh admin save starts working without a restart).
  // Stored wins over env: it is the token in the displayed URL.
  const adoptStoredTokens = async (): Promise<void> => {
    let vault: Vault | null = null;
    try { vault = Vault.fromEnv(); } catch { return; }
    try {
      const creds = await getYebeckSettings(runtime.sql, vault);
      if (creds?.callbackToken && tokens.yebeck !== creds.callbackToken) {
        if (tokens.yebeck) log('warn', 'stored yebeck callback token differs from env — using the stored one (it is the URL Admin Settings displays)');
        tokens.yebeck = creds.callbackToken;
        log('info', 'ingress: adopted stored yebeck callback token from Admin Settings');
      }
    } catch { /* DB not ready / pre-migration: env tokens still apply */ }
  };
  await adoptStoredTokens();
  const tokenRefresh = setInterval(() => { void adoptStoredTokens(); }, 60_000);
  tokenRefresh.unref();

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
    callbackVerifiers: { onewallet: createOneWalletWebhookVerifier() },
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
    log,
  });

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
    log('info', `webhook URLs look like: ${baseUrl}/provider/{provider}/callback/<token> and ${baseUrl}/provider/onewallet/callback (exact URLs are shown in Admin Settings)`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    log('info', `${signal} — draining (finishing in-flight requests, stopping worker)`);
    clearInterval(tokenRefresh);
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
