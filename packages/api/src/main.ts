/**
 * API runtime + standalone entry point, plus a seed command.
 *
 * Production is ONE combined service (packages/service mounts this
 * runtime's handler + webhook ingress + the embedded worker on one
 * port — owner order 2026-12-29, like PrimeMarket/FastPay).
 * `npm run api` below is a LOCAL DEV fallback only, not a deployable.
 *
 *   npm run service    combined backend (production entrypoint)
 *   npm run api        API only (dev fallback)
 *   npm run seed       create a test merchant and print its keys
 */

import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { neon } from '@neondatabase/serverless';
import { IdentityRepo, PaymentsRepo, WebhookRepo, AdminRepo, SessionRepo, LedgerRepo, PayoutRepo, Vault, DocumentStore, purgeExpiredDocuments, GATEWAY_FEE_BPS, getActiveGateway, resolveGatewayKey, migrate, directUrl, normalizeCallbackBaseUrl } from '@kevpay/db';
import { mintApiKey, mintMerchantPublicId } from '@kevpay/identity';
import { SmileIdVendor } from './smile-id.js';
import { makeCheckoutRechecker, type RecheckOutcome } from './checkout-recheck.js';
import { buildProviders, describeProviders, ensureOneWalletProvider, applyOneWalletDefault } from './providers.js';
import { createApiHandler, type AccountHolderCheck, type ApiHandler } from './server.js';
import { makeChargeResolutionHandler, type ChargeResolutionStatus } from './phone-guard.js';
import { type RefundSender } from './refunds.js';

function loadEnv(): void {
  const path = resolve(process.cwd(), '.env');
  if (!existsSync(path)) return;
  try {
    (process as unknown as { loadEnvFile?: (p: string) => void }).loadEnvFile?.(path);
  } catch {
    /* the specific errors below are clearer */
  }
}

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set. Add the pooled Neon string to .env.');
    process.exit(1);
  }
  return url;
}

/* ------------------------------------------------------------------ *
 * Seed
 * ------------------------------------------------------------------ */

export async function seed(): Promise<void> {
  loadEnv();
  const sql = neon(requireDatabaseUrl());
  const identity = new IdentityRepo(sql);

  const publicId = mintMerchantPublicId();
  const merchantId = await identity.createMerchant({
    publicId,
    legalName: 'Test Merchant Ltd',
    status: 'active',
  });

  const secret = mintApiKey('test', 'secret');
  const publishable = mintApiKey('test', 'publishable');

  for (const k of [secret, publishable]) {
    await identity.insertApiKey({
      merchantId,
      mode: 'test',
      keyType: k.keyType,
      lookupPrefix: k.lookupPrefix,
      keyHash: k.keyHash,
      lastFour: k.lastFour,
      label: 'Seeded',
    });
  }

  console.log('\nTest merchant created.\n');
  console.log(`  Merchant ID      ${publicId}`);
  console.log(`  Publishable key  ${publishable.plaintext}`);
  console.log(`  Secret key       ${secret.plaintext}`);
  console.log('\nThe secret key is shown once — only a hash is stored. Copy it now.\n');
}

/* ------------------------------------------------------------------ *
 * Server
 * ------------------------------------------------------------------ */

export function resolveMode(): 'test' | 'live' {
  return process.env.KEVPAY_MODE === 'live' ? 'live' : 'test';
}

/**
 * Apply pending migrations on server boot (owner order 2026-11-08).
 *
 * Deploys must update the database themselves — nobody should have to
 * run `npm run migrate` by hand after a push. (The Messages tab's
 * migration 029 went live on the site while the database still lacked
 * the table, so sends failed with a "run the migration" error.)
 *
 * Runs once per process, before the server starts listening. The direct
 * URL is derived from DATABASE_URL by @kevpay/db (strips "-pooler",
 * or uses DIRECT_DATABASE_URL when set) — no new env var to set on
 * Render. NEVER fatal: if the migration fails the error is logged
 * loudly and the server keeps booting — the admin UI already shows
 * its friendly "migration needed" error in that case.
 * AUTO_MIGRATE=false skips it (escape hatch for a manual run).
 */
export type MigrationStatus = 'ok' | 'skipped' | 'failed';

async function autoMigrate(): Promise<MigrationStatus> {
  if (process.env.AUTO_MIGRATE === 'false') {
    console.log('auto-migrate: skipped (AUTO_MIGRATE=false)');
    return 'skipped';
  }
  console.log('auto-migrate: checking for pending migrations…');
  try {
    await migrate({ directUrl: directUrl() });
    console.log('auto-migrate: up to date.');
    return 'ok';
  } catch (err) {
    const detail = (err as Error).message || (err as Error).name || String(err);
    console.error(
      'auto-migrate: AUTOMATIC MIGRATION FAILED — the server is still booting, but pending migrations were NOT applied. ' +
        'Run `npm run migrate` by hand and check the error. ' +
        `Error: ${detail}`,
    );
    return 'failed';
  }
}

export interface EmbeddedWorkerStatusLike {
  readonly alive: boolean;
  readonly startedAt: string | null;
  readonly lastBeatAt: string | null;
  readonly restarts: number;
  readonly lastError: string | null;
}

export interface ApiRuntime {
  readonly handler: ApiHandler;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly sql: any;
  readonly port: number;
  readonly callbackBaseUrl: string;
  readonly mode: 'test' | 'live';
  readonly migrationStatus: MigrationStatus;
  /** Worker enabled by config (default ON; WORKER_IN_API=false = dev only). */
  readonly workerEnabled: boolean;
  /** Embedded worker actually started (false = enabled but failed to load). */
  readonly workerStarted: boolean;
  readonly workerStatus: () => EmbeddedWorkerStatusLike | null;
  readonly stopWorker: () => void;
}

/**
 * Build the whole API runtime WITHOUT listening: providers, embedded
 * worker (default on, supervised — a worker crash restarts it and
 * never kills the API), checkout re-check, and the request handler.
 * The combined service (packages/service) mounts `handler` next to
 * webhook ingress on one port; main() below is the dev fallback.
 * Auto-migrate runs here, so the combined path migrates on boot too.
 */
export async function createApiRuntime(opts: {
  port?: number;
  callbackBaseUrl?: string;
  worker?: boolean;
} = {}): Promise<ApiRuntime> {
  loadEnv();
  const sql = neon(requireDatabaseUrl());

  const migrationStatus = await autoMigrate();

  const port = opts.port ?? Number(process.env.API_PORT || process.env.PORT || 3000);
  // Callbacks land on THIS service now (ingress is mounted on the
  // same port), so the default base is this port — no separate
  // ingress host. CALLBACK_BASE_URL / PUBLIC_CALLBACK_BASE_URL
  // override with the public origin in production.
  const callbackBaseUrl = normalizeCallbackBaseUrl(
    opts.callbackBaseUrl
      ?? process.env.CALLBACK_BASE_URL
      ?? process.env.PUBLIC_CALLBACK_BASE_URL
      ?? `http://localhost:${port}`,
  );

  const built = buildProviders(process.env);
  for (const line of describeProviders(built)) console.log(line);

  // No pre-prompt account-holder gate: prompts go out direct.
  // The explicit verify-number endpoint uses One Wallet's own
  // verifyNumber (oneWalletAccountCheck below).
  const accountHolderCheck = undefined;

  // One Wallet only: the active gateway is always 'onewallet'.
  const resolveActiveGatewayKey = async (): Promise<string | null> => getActiveGateway(sql as never);

  // One Wallet account check (POST /verify-number on the
  // adapter): the endpoint prices a stated amount, so the
  // checker needs amountMinor — the verify-number route and the
  // create path pass the grossed amount the prompt will ask
  // for. No amount = 'unavailable' (advisory paths fail open;
  // the explicit verify endpoint answers honestly). A stated
  // name verifies; verified-with-no-name and every failure are
  // 'unavailable', never a fabricated 'no_account' — FastPay
  // never reads a no-account signal off this endpoint.
  const oneWalletAccountCheck: AccountHolderCheck = async (input) => {
    const provider = built.providers.get('onewallet') as unknown as {
      verifyNumber?: (i: { phone: string; network: 'MTN' | 'TELECEL' | 'AIRTELTIGO'; amountMinor: bigint }) => Promise<{ ok: boolean; accountName: string | null; message?: string }>;
    } | undefined;
    const fn = provider?.verifyNumber;
    if (typeof fn !== 'function' || input.amountMinor === undefined) {
      return { ok: false, reason: 'unavailable' };
    }
    try {
      const r = await fn({ phone: input.phone, network: input.network, amountMinor: input.amountMinor });
      if (r.ok && r.accountName?.trim()) return { ok: true, name: r.accountName.trim() };
      return { ok: false, reason: 'unavailable', error: r.message };
    } catch (err) {
      return { ok: false, reason: 'unavailable', error: String(err) };
    }
  };
  const accountHolderCheckForGateway = (_gatewayKey: string): AccountHolderCheck | undefined =>
    oneWalletAccountCheck;
  const numberVerification: AccountHolderCheck = oneWalletAccountCheck;

  // Refunds: One Wallet payout destination is account-level, so
  // refund sends park at 'approved' for manual admin payment
  // (Confirm paid / Reject-refund) — never a fake send.
  const refundSender: RefundSender | null = null; // manual park, sender_unavailable
  console.log('customer refunds: manual admin payment (approvals park at approved)');

  // Document bytes live in Postgres (migration 042) — local disk
  // does not survive a redeploy here. Still ciphertext under
  // CREDENTIAL_VAULT_KEY; without that key uploads stay refused.
  const documents = DocumentStore.fromEnv(process.env, sql as never);
  if (!documents) {
    console.warn('CREDENTIAL_VAULT_KEY not set - identity document upload is disabled.');
  } else {
    console.log(`identity documents: ENABLED (backend: ${documents.backendName})`);
    // Retention purge: documents past delete_after lose their
    // bytes, keep their row. Hourly, fail-soft, idempotent.
    const purgeDocuments = () => {
      purgeExpiredDocuments(sql as never, documents)
        .then((n) => { if (n > 0) console.log(`document retention purge: ${n} document(s) deleted`); })
        .catch((err) => console.error('document retention purge failed:', String(err)));
    };
    purgeDocuments();
    setInterval(purgeDocuments, 60 * 60 * 1000).unref();
  }

  let vault: Vault | undefined;
  try {
    vault = Vault.fromEnv();
  } catch {
    console.warn('CREDENTIAL_VAULT_KEY not set — webhook endpoint registration will return 501.');
  }

  // One Wallet: register from admin-stored credentials (or
  // ONEWALLET_API_KEY env) before server/worker start; preloads
  // the Ed25519 webhook keys. Fail-closed.
  const oneWalletRegistration = await ensureOneWalletProvider(built, {
    sql: sql as never,
    vault: vault ?? null,
  });
  applyOneWalletDefault(built, true);
  console.log(oneWalletRegistration.registered
    ? `onewallet: registered (${oneWalletRegistration.source}, ${oneWalletRegistration.mode})`
    : `onewallet: not registered — ${oneWalletRegistration.error ?? 'not configured'}`);

  const lookupAccountName = undefined;

  let stopWorker: () => void = () => {};
  const workerEnabled = opts.worker ?? process.env.WORKER_IN_API !== 'false';
  let workerStarted = false;
  let workerStatusFn: (() => EmbeddedWorkerStatusLike) | null = null;
  if (workerEnabled) {
    try {
      const workerEntry = '@kevpay/worker/embedded-worker';
      const workerMod = (await import(workerEntry)) as {
        getEmbeddedWorkerStatus?: () => EmbeddedWorkerStatusLike;
        startEmbeddedWorker: (deps: {
          sql: unknown;
          providers: unknown;
          mode: 'test' | 'live';
          onChargeResolved?: (charge: { id: string; merchantId: string }, status: ChargeResolutionStatus) => Promise<void>;
          onCollectionSettled?: (charge: { id: string; merchantId: string }) => Promise<void>;
          // Auto-sweep RETRY (owner order, 2026-11-27): the same
          // sweep, fired on a timer by the worker loop — a failed
          // sweep must not wait for the next settlement to retry.
          onSweepTick?: () => Promise<void>;
        }) => () => void;
      };
      const { startEmbeddedWorker } = workerMod;
      workerStatusFn = workerMod.getEmbeddedWorkerStatus ?? null;
      const onCollectionSettledHandler = async (_charge: { id: string; merchantId: string }): Promise<void> => {};
      stopWorker = startEmbeddedWorker({
        sql: sql as never,
        providers: built.providers,
        mode: resolveMode(),
        // Phone blockade feed (2026-10-17): charges the embedded
        // worker resolves strike/reset their number's prefix.
        onChargeResolved: makeChargeResolutionHandler(sql, (level, msg, fields) =>
          console.log(JSON.stringify({ level, msg, ...fields })),
        ),
        onCollectionSettled: onCollectionSettledHandler,
        onSweepTick: () => onCollectionSettledHandler({ id: 'periodic', merchantId: 'periodic' }),
      });
      workerStarted = true;
    } catch (err) {
      console.error(
        `[worker] failed to start in-process: ${(err as Error).message} — ` +
        `API + ingress stay up, but callbacks will not settle until this is fixed ` +
        `(GET /health/ready reports worker: failed).`,
      );
    }
  } else {
    console.log('[worker] OFF (WORKER_IN_API=false — local dev only; production runs the worker in the combined service)');
  }

  // Shared ledger repo — used by authDeps for mark-paid ledger writes
  const ledger = new LedgerRepo(sql as never);

  // Instant credit (owner order, 2026-11-27): the checkout status
  // read re-queries the gateway at once for a charge that is still
  // settleable — see packages/api/src/checkout-recheck.ts. Built on
  // its own StatusPoller instance (stateless over the same repos, so
  // it settles through the exact same pipeline as the embedded
  // worker above, which keeps running its sweeps unchanged).
  // Best-effort: if the worker modules cannot be loaded, the hook
  // stays unset and GET /v1/checkout/:id behaves as before (stored
  // status only). The dynamic imports go through variables, like
  // the embedded-worker import above — a literal import makes
  // TypeScript resolve the worker package at compile time and the
  // Railway build fails with TS2307.
  let recheckCharge: ((chargePublicId: string) => Promise<RecheckOutcome>) | undefined;
  // Never-again guardrail (2026-11-27): whether the re-check loaded.
  // Surfaced on GET /version — a failed import must be visible
  // without reading the boot log.
  let recheckEnabled = false;
  try {
    const pollerEntry = '@kevpay/worker/status-poller';
    const { StatusPoller } = (await import(pollerEntry)) as {
      StatusPoller: new (deps: {
        payments: unknown; ledger: unknown; webhooks: unknown; providers: unknown; mode: 'test' | 'live';
        feeConfig: { kevpayBps: number; gatewayBps: number; reserveBps: number };
        payouts: unknown; autoWithdraw: unknown;
        onChargeResolved?: (charge: { id: string; merchantId: string }, status: 'succeeded' | 'failed' | 'expired') => Promise<void>;
        onCollectionSettled?: (charge: { id: string; merchantId: string }) => Promise<void>;
        log?: (level: 'debug' | 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => void;
      }) => { pollOne(charge: unknown): Promise<unknown> };
    };
    const autoWithdrawEntry = '@kevpay/worker/auto-withdrawal';
    const { autoWithdrawConfigFromEnv } = (await import(autoWithdrawEntry)) as {
      autoWithdrawConfigFromEnv: (env?: NodeJS.ProcessEnv) => { cutoffHourUtc: number; commission: { capMinor?: bigint | null } };
    };
    const recheckPayments = new PaymentsRepo(sql as never);
    const recheckPoller = new StatusPoller({
      payments: recheckPayments,
      ledger: new LedgerRepo(sql as never),
      webhooks: new WebhookRepo(sql as never),
      providers: built.providers,
      mode: resolveMode(),
      feeConfig: { kevpayBps: 0, gatewayBps: GATEWAY_FEE_BPS, reserveBps: 0 },
      payouts: new PayoutRepo(sql as never),
      autoWithdraw: autoWithdrawConfigFromEnv(),
      onChargeResolved: makeChargeResolutionHandler(sql, (level, msg, fields) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
      ),
      onCollectionSettled: async () => {},
      log: (level, msg, fields) => console.log(JSON.stringify({ level, msg, ...fields })),
    });
    recheckCharge = makeCheckoutRechecker({
      findCharge: (chargePublicId) => recheckPayments.findPollableChargeByPublicId(chargePublicId),
      hasProvider: (key) => built.providers.has(key),
      pollOne: (charge) => recheckPoller.pollOne(charge),
    });
    recheckEnabled = true;
    console.log('checkout re-check: ENABLED (GET /v1/checkout/:id re-queries the gateway for open charges)');
  } catch (err) {
    // LOUD, not silent (2026-11-27): this exact failure shipped once
    // (the worker package's exports map lacked ./status-poller) and
    // sat undetected for 40 minutes while payments stalled, because
    // the single [err] line drowned in the boot log and nothing
    // surfaced the degraded state. The message names the fix, and
    // GET /version reports checkoutRecheck: 'disabled' + degraded:
    // true until the import loads.
    console.error(
      '!!! CHECKOUT RE-CHECK DISABLED — instant credit is OFF: ' +
      `${(err as Error).message} — checkout reads return stored status only; ` +
      'payments still settle on the worker sweeps, but slower. ' +
      'FIX: make sure the worker package exports the subpath the api imports ' +
      '(@kevpay/worker/status-poller and @kevpay/worker/auto-withdrawal in ' +
      'packages/worker/package.json) and rebuild. ' +
      'GET /version shows checkoutRecheck: disabled until then.',
    );
  }

  const handler = createApiHandler({
    port,
    mode: resolveMode(),
    sql: sql as never,
    identity: new IdentityRepo(sql),
    payments: new PaymentsRepo(sql),
    webhooks: new WebhookRepo(sql),
    accountHolderCheck,
    resolveActiveGatewayKey,
    accountHolderCheckForGateway,
    numberVerification,
    vault,
    authDeps: {
      admin: new AdminRepo(sql),
      sessions: new SessionRepo(sql),
      identity: new IdentityRepo(sql),
      sql: sql as never,
      secure: process.env.NODE_ENV === "production",
      documents,
      ledger,
      providers: built.providers,
      defaultProviderKey: built.defaultProviderKey,
      vault,
      callbackBaseUrl,
      refundSender,
      reloadOneWalletProvider: async () => {
        const active = await getActiveGateway(sql as never).catch(() => null);
        const result = await ensureOneWalletProvider(built, {
          sql: sql as never,
          vault: vault ?? null,
          force: true,
        });
        applyOneWalletDefault(built, true); void active;
        return result;
      },
      lookupAccountName,
      // Instant dispatch for admin direct withdrawals (owner order,
      // 2026-11-28): the same one-shot dispatcher the merchant
      // disburse endpoint uses, lazily imported like meDeps'.
      dispatchPayoutNow: async (payout: unknown) => {
        const workerEntry = '@kevpay/worker/embedded-worker';
        const mod = (await import(workerEntry)) as {
          dispatchPayoutNow: (
            deps: { sql: unknown; providers: unknown; mode: 'test' | 'live' },
            payout: unknown,
          ) => Promise<void>;
        };
        await mod.dispatchPayoutNow(
          { sql: sql as never, providers: built.providers, mode: resolveMode() },
          payout,
        );
      },
      log: (level: string, msg: string, fields?: Record<string, unknown>) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
    },
    refundDeps: {
      sql: sql as never,
      log: (level: string, msg: string, fields?: Record<string, unknown>) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
    },
    applyDeps: {
      sessions: new SessionRepo(sql),
      sql: sql as never,
      identityVendor: SmileIdVendor.fromEnv(),
      documents,
      log: (level: string, msg: string, fields?: Record<string, unknown>) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
    },
    opsDeps: {
      sql: sql as never,
      // The owner-confirmed payout loop's token. Unset → the ops
      // routes answer 503 and the loop is disabled.
      opsToken: process.env.PAYOUT_OPS_TOKEN || null,
      log: (level: string, msg: string, fields?: Record<string, unknown>) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
    },
    meDeps: {
      sessions: new SessionRepo(sql),
      identity: new IdentityRepo(sql),
      sql: sql as never,
      vault,
      // Disbursements stamp One Wallet (manual admin payout).
      resolveDisbursementProviderKey: async () => {
        const active = await resolveActiveGatewayKey();
        return resolveGatewayKey({
          activeGateway: active,
          isRegistered: (key) => built.providers.has(key),
          defaultKey: built.defaultProviderKey,
        });
      },
      providerCanSendPayouts: (key: string) =>
        built.providers.get(key)?.capabilities.payouts === true,
      lookupAccountName,
      // Instant dispatch: a payout-account disbursement fires the
      // one-shot dispatcher in its creating request (2026-10-15
      // late evening — sends run through the gateway API with no
      // owner code); the worker sweep remains the safety net.
      dispatchPayoutNow: async (payout: unknown) => {
        const workerEntry = '@kevpay/worker/embedded-worker';
        const mod = (await import(workerEntry)) as {
          dispatchPayoutNow: (
            deps: { sql: unknown; providers: unknown; mode: 'test' | 'live' },
            payout: unknown,
          ) => Promise<void>;
        };
        await mod.dispatchPayoutNow(
          { sql: sql as never, providers: built.providers, mode: resolveMode() },
          payout,
        );
      },
      log: (level: string, msg: string, fields?: Record<string, unknown>) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
    },
    providers: built.providers,
    defaultProviderKey: built.defaultProviderKey,
    callbackBaseUrl,
    recheckCharge,
    // Never-again guardrail: surfaced on GET /version.
    checkoutRecheckEnabled: recheckEnabled,
  });

  return {
    handler,
    sql: sql as never,
    port,
    callbackBaseUrl,
    mode: resolveMode(),
    migrationStatus,
    workerEnabled,
    workerStarted,
    workerStatus: () => (workerStatusFn ? workerStatusFn() : null),
    stopWorker,
  };
}

/** Standalone API-only entry — LOCAL DEV fallback, not for production. */
export async function main(): Promise<void> {
  const runtime = await createApiRuntime();
  const server = createServer(runtime.handler);
  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;
  server.listen(runtime.port, () => {
    console.log(`api listening on http://localhost:${runtime.port} (standalone dev mode — production is the combined service: npm run service)`);
    console.log(`callbacks will be sent to ${runtime.callbackBaseUrl}`);
    console.log('');
    console.log('  POST /v1/payment_intents      create a payment');
    console.log('  GET  /v1/payment_intents/:id  read one');
    console.log('  POST /v1/webhook_endpoints    register a webhook URL');
    console.log('  GET  /v1/me/webhooks          list endpoints (dashboard)');
    console.log('  POST /v1/me/webhooks          register one (dashboard)');
    console.log('  GET  /v1/account              who am I');
    console.log('');
    console.log(runtime.workerEnabled
      ? '  worker: running in this process'
      : '  worker: OFF (WORKER_IN_API=false — dev only)');
    console.log(`  mode:   ${runtime.mode}  (charges and the status poller both use this)`);
    if (process.env.KEVPAY_MODE === undefined) {
      console.error(
        '  WARNING: KEVPAY_MODE is NOT SET — this process booted in \'test\' mode. ' +
        'Real merchants on sk_live_ keys create \'live\' charges; the worker sweeps both modes, ' +
        'but set KEVPAY_MODE=live on this host and restart so the boot mode matches the live traffic.',
      );
    }
    console.log('');
    console.log('No test merchant yet? Run:  npm run seed');
  });

  const shutdown = () => {
    runtime.stopWorker();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] !== undefined && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href;

if (isMain) {
  const command = process.argv.includes('--seed') ? seed : main;
  command().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
