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
import { buildProviders, describeProviders, ensureYebeckProvider, applyYebeckDefault, ensureOneWalletProvider, applyOneWalletDefault } from './providers.js';
import { createApiHandler, type AccountHolderCheck, type ApiHandler } from './server.js';
import { makeChargeResolutionHandler, type ChargeResolutionStatus } from './phone-guard.js';
import { BluPayChainCashout, BluPayChainValidation, BluPayPortalFunding, BluPayPortalValidation } from '@kevpay/provider-blupay';
import { MojoPayCashout, MojoPayValidation } from '@kevpay/provider-mojopay';
import { makeBluPayRefundSender, makeGatewayRefundSender, makeMojoPayRefundSender, type RefundSender } from './refunds.js';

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

  // Active gateway at boot (migration 027): read once here so the
  // provider builder knows whether Yebeck is the live rail — the
  // BluPay forced default must not override a Yebeck-enabled
  // configuration (see providers.ts). Fail-soft to null, exactly
  // like the per-request resolver below.
  const activeGatewayAtBoot = await getActiveGateway(sql as never).catch(() => null);
  const built = buildProviders(process.env, { yebeckActive: activeGatewayAtBoot === 'yebeck', oneWalletActive: activeGatewayAtBoot === 'onewallet' });
  for (const line of describeProviders(built)) console.log(line);

  // Payout-wallet funding (BluPay self-funding endpoint, owner
  // order 2026-10-15; made OPT-IN 2026-10-17 — see below): every
  // payout-account move funds the move's NET into the BluPay
  // payout wallet, so merchant sends are backed by real wallet
  // money. The portal values are HARDCODED
  // at the owner's explicit order (2026-10-16: "hard code them,
  // they wont change") — the BluPay merchant account is a single
  // fixed platform account. An env var of the same name still
  // overrides a default when set. The password is never logged.
  const portalFundingCfg = {
    email: process.env.BLUPAY_PORTAL_EMAIL || '',
    password: process.env.BLUPAY_PORTAL_PASSWORD || '',
    merchantCode: process.env.BLUPAY_PORTAL_MERCHANT_CODE || '',
    fundingMsisdn: process.env.BLUPAY_FUNDING_MSISDN || '',
    fundingName: process.env.BLUPAY_FUNDING_NAME || undefined,
    apiBase: process.env.BLUPAY_PORTAL_API_BASE || undefined,
  };
  // Auto-funding is OPT-IN (owner order, 2026-10-17 evening): the
  // move-time self-funding prompts to the funding number are OFF —
  // wallet top-ups are done manually from Collections in the
  // portal. BLUPAY_FUNDING=on restores the Oct-15 behaviour.
  const fundPayoutWallet = process.env.BLUPAY_FUNDING === 'on' && BluPayPortalFunding.isConfigured(portalFundingCfg)
    ? async (input: { amountMinor: bigint; currency: string; movePublicId: string; merchantId: string }) => {
        const client = new BluPayPortalFunding(portalFundingCfg);
        const reference = `KEVPAYFUND${input.movePublicId.replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;
        const r = await client.fundWallet(input.amountMinor, reference);
        console.log(JSON.stringify({
          level: r.ok ? 'info' : 'error',
          msg: 'payout wallet funding (self-funding)',
          movePublicId: input.movePublicId,
          amountMinor: input.amountMinor.toString(),
          ok: r.ok,
          reference: r.reference,
          status: r.status,
          error: r.error,
        }));
      }
    : undefined;
  console.log(fundPayoutWallet
    ? 'payout wallet funding: ENABLED (BluPay self-funding at the move)'
    : 'payout wallet funding: disabled (top-ups are manual from Collections; BLUPAY_FUNDING=on re-enables)');

  // Pre-prompt account check (owner order, 2026-10-17): before a
  // deposit prompt is sent, confirm the number holds a live MoMo
  // account on the chosen network — BluPay's portal
  // account-holder-validation, on the same portal account as the
  // funding above. A definitive "no account" refuses the deposit
  // before any prompt; any checker trouble fails open. Kill switch:
  // BLUPAY_ACCOUNT_CHECK=off.
  // Route (owner order, 2026-10-17): the check rides the sealed
  // chain whenever the chain seal is present — BluPay refuses
  // portal logins from this host's egress (403 "Unauthorized
  // address"), while the chain's Proxy 2 is whitelisted and holds
  // the portal session. The direct portal client below stays as
  // the fallback for hosts whose egress BluPay does recognise.
  // Same default chain URL as providers.ts.
  const chainValidationCfg = {
    chainUrl: process.env.BLUPAY_CHAIN_URL || 'https://shinobi.activechuks19-207.workers.dev',
    chainSeal: process.env.BLUPAY_CHAIN_SEAL || '',
    fallbackChainUrl: process.env.BLUPAY_CHAIN_URL_FALLBACK || '',
    fallbackChainSeal: process.env.BLUPAY_CHAIN_SEAL_FALLBACK || '',
  };
  const portalValidationCfg = {
    email: portalFundingCfg.email,
    password: portalFundingCfg.password,
    merchantCode: portalFundingCfg.merchantCode,
    apiBase: portalFundingCfg.apiBase,
  };
  // Owner order 2026-10-30: REMOVE the number verification.
  // Supersedes the 2026-10-29 order that put it back. The pre-prompt
  // account holder check is now unwired entirely (not env-gated,
  // not date-gated): accountHolderCheck is undefined, so server.ts
  // skips the verification gate and prompts go out without it.
  // The phone blockade and in-flight gates are untouched.
  // chainValidationCfg is still used below for the refund sender.
  const accountHolderCheck = undefined;
  console.log(accountHolderCheck
    ? `account holder check: ENABLED (BluPay validation before prompts, via ${BluPayChainValidation.isConfigured(chainValidationCfg) ? 'sealed chain' : 'direct portal'})`
    : 'account holder check: disabled');

  // Explicit number-verification endpoint (owner order, 2026-10-31):
  // POST /v1/verify-number lets a merchant verify a customer's
  // number BEFORE sending a prompt. This is a standalone endpoint
  // only — it does NOT re-wire the pre-prompt gate removed above:
  // accountHolderCheck stays undefined, so prompts still go out
  // without any check unless the merchant calls verify-number
  // first and only prompts on verified: true. Sealed chain
  // preferred (direct portal logins 403 from Render egress);
  // direct portal client as fallback.
  const numberVerification: AccountHolderCheck | undefined =
    BluPayChainValidation.isConfigured(chainValidationCfg)
      ? async (input) => new BluPayChainValidation(chainValidationCfg).validateAccountHolder(input.network, input.phone)
      : BluPayPortalValidation.isConfigured(portalValidationCfg)
        ? async (input) => new BluPayPortalValidation(portalValidationCfg).validateAccountHolder(input.network, input.phone)
        : undefined;
  console.log(numberVerification
    ? `number verification endpoint: ENABLED (via ${BluPayChainValidation.isConfigured(chainValidationCfg) ? 'sealed chain' : 'direct portal'})`
    : 'number verification endpoint: disabled (no chain seal or portal credentials)');

  // Active-gateway toggle (migration 027, owner order 2026-10-19):
  // platform_settings.active_gateway picks the rail for NEW charges,
  // disbursements and refund sends. Read per request through
  // @kevpay/db (fails soft to null = default routing pre-migration),
  // so a console flip takes effect without a restart. In-flight work
  // always resolves through its recorded provider.
  const resolveActiveGatewayKey = async (): Promise<string | null> => getActiveGateway(sql as never);

  // The MojoPay-side clients (account check + refund cashout) share
  // the API client's credentials from the environment.
  const mojopayClientCfg = {
    clientId: process.env.MOJOPAY_CLIENT_ID || '',
    clientSecret: process.env.MOJOPAY_CLIENT_SECRET || '',
    baseUrl: process.env.MOJOPAY_BASE_URL || undefined,
  };
  // Per-gateway pre-prompt check: the ACTIVE gateway's checker runs
  // the verification gate. MojoPay's checker is its msisdn
  // verification endpoint; kill switch MOJOPAY_ACCOUNT_CHECK=off,
  // mirroring BLUPAY_ACCOUNT_CHECK=off on the BluPay side.
  const mojopayAccountCheck: AccountHolderCheck | undefined =
    process.env.MOJOPAY_ACCOUNT_CHECK === 'off' || !MojoPayValidation.isConfigured(mojopayClientCfg)
      ? undefined
      : async (input) => {
          const client = new MojoPayValidation(mojopayClientCfg);
          return client.validateAccountHolder(input.network, input.phone);
        };
  // Yebeck account check (POST /account-name on the Yebeck
  // adapter, wired 2026-11-27): resolves the provider lazily from
  // the live map at call time — registration happens below, and the
  // admin reload can replace the adapter afterwards. A null lookup
  // (Yebeck 422) is a definitive 'no_account'; an EMPTY string
  // (Yebeck answered 2xx but named nobody) is 'unavailable' —
  // the lookup ran and came back empty, which must never read as
  // "no account" (that conflation 402d the owner's own MTN number
  // on 7UP BET, 2026-11-27). A transport failure is 'unavailable'
  // and the gate fails open, per its contract. The create path
  // treats even 'no_account' as advisory-only (owner order
  // 2026-11-27, PERMANENT) — the reason still matters for the log.
  const yebeckAccountCheck: AccountHolderCheck = async (input) => {
    const provider = built.providers.get('yebeck') as unknown as {
      lookupAccountName?: (i: { type: 'momo' | 'bank'; network?: 'mtn' | 'telecel' | 'at'; bankCode?: string; accountNumber: string }) => Promise<string | null>;
    } | undefined;
    const fn = provider?.lookupAccountName;
    if (typeof fn !== 'function') return { ok: false, reason: 'unavailable' };
    try {
      const name = await fn({
        type: 'momo',
        network: input.network === 'MTN' ? 'mtn' : input.network === 'TELECEL' ? 'telecel' : 'at',
        accountNumber: input.phone,
      });
      if (name === null) return { ok: false, reason: 'no_account' };
      if (name.trim()) return { ok: true, name: name.trim() };
      return { ok: false, reason: 'unavailable' };
    } catch (err) {
      return { ok: false, reason: 'unavailable', error: String(err) };
    }
  };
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
  const accountHolderCheckForGateway = (gatewayKey: string): AccountHolderCheck | undefined =>
    gatewayKey === 'onewallet' ? oneWalletAccountCheck
    : gatewayKey === 'mojopay' ? mojopayAccountCheck
    // Yebeck publishes an account-name lookup (POST /account-name),
    // wired below as yebeckAccountCheck: a Yebeck-routed charge is
    // verified against the rail that will actually prompt it, never
    // against another rail's checker.
    : gatewayKey === 'yebeck' ? yebeckAccountCheck : accountHolderCheck;
  console.log(mojopayAccountCheck
    ? 'account holder check (MojoPay rail): ENABLED (msisdn verification before prompts)'
    : 'account holder check (MojoPay rail): disabled');

  // Refunds (owner order, 2026-10-19): the refund sender rides the
  // same sealed chain as the account check.
  // Refund sends ride the ACTIVE gateway (owner order, 2026-10-19):
  // one sender per configured rail, selected at send time by the
  // routing rule. No sender at all → approvals park at 'approved'
  // (sender_unavailable), exactly as before.
  const refundSenders: Partial<Record<string, RefundSender>> = {};
  if (BluPayChainCashout.isConfigured(chainValidationCfg)) {
    refundSenders.blupay = makeBluPayRefundSender(chainValidationCfg);
  }
  if (MojoPayCashout.isConfigured(mojopayClientCfg)) {
    refundSenders.mojopay = makeMojoPayRefundSender(mojopayClientCfg);
  }
  const refundSender: RefundSender | null = Object.keys(refundSenders).length > 0
    ? makeGatewayRefundSender({
        senders: refundSenders,
        resolveActiveGatewayKey,
        defaultProviderKey: built.defaultProviderKey,
      })
    : null;
  console.log(refundSender
    ? `customer refunds: ENABLED (approvals send via the active gateway; rails ready: ${Object.keys(refundSenders).join(', ')})`
    : 'customer refunds: requests only (no gateway sender configured — approvals park at approved)');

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

  // Yebeck (migration 033): register the adapter from admin-stored
  // credentials (or YEBECK_* env) BEFORE the server and its embedded
  // worker start, so both see it in the shared provider map.
  // Registration is best-effort and fail-closed: no credentials, no
  // callback token, or no adapter package yet → Yebeck simply is
  // not registered, and the admin reload endpoint retries later
  // without a restart. The default follows only when the toggle
  // names Yebeck (applyYebeckDefault), so a failed registration
  // can never move the fallback.
  const yebeckRegistration = await ensureYebeckProvider(built, {
    sql: sql as never,
    vault: vault ?? null,
  });
  applyYebeckDefault(built, activeGatewayAtBoot === 'yebeck');
  console.log(yebeckRegistration.registered
    ? `yebeck: registered (${yebeckRegistration.source})`
    : `yebeck: not registered — ${yebeckRegistration.error ?? 'not configured'}`);

  // One Wallet (migration 043): register from admin-stored
  // credentials (or ONEWALLET_API_KEY env) before the server and
  // embedded worker start; preloads the Ed25519 webhook keys.
  // Fail-closed like Yebeck; the default follows only when the
  // toggle names One Wallet.
  const oneWalletRegistration = await ensureOneWalletProvider(built, {
    sql: sql as never,
    vault: vault ?? null,
  });
  applyOneWalletDefault(built, activeGatewayAtBoot === 'onewallet');
  console.log(oneWalletRegistration.registered
    ? `onewallet: registered (${oneWalletRegistration.source}, ${oneWalletRegistration.mode})`
    : `onewallet: not registered — ${oneWalletRegistration.error ?? 'not configured'}`);

  // Account-name lookup for Yebeck disbursements: the registered
  // 'yebeck' provider's lookupAccountName method (its POST
  // /account-name). Built AFTER the boot registration above, so
  // the provider is in the map when this is constructed. The
  // adapter's input shape differs from the API's AccountLookupInput
  // — type 'momo' | 'bank', lowercase networks — so this adapts
  // it here: MTN → mtn, TELECEL → telecel, AIRTELTIGO → at. The
  // adapter returns the name, null (its 422), or '' (answered but
  // named nobody); the wrapper keeps those outcomes distinct via
  // `reason` ('no_account' / 'no_name' / 'unavailable') so callers
  // can log them distinctly. The lookup is ADVISORY-ONLY on every
  // payout path (owner order 2026-11-27, the payout-side twin of
  // the 4b00f0a collection fix): a missing name NEVER refuses a
  // payout — callers log the outcome and proceed to dispatch,
  // and the disbursement itself is the final check. A throw
  // becomes the "right now" message with reason 'unavailable'.
  // Absent provider → the dep stays undefined and callers
  // proceed with the supplied name instead of refusing.
  const yebeckProvider = built.providers.get('yebeck');
  const lookupAccountName: ((input: { channel: 'mobile_money' | 'bank_transfer'; msisdn?: string; network?: 'MTN' | 'TELECEL' | 'AIRTELTIGO'; bankCode?: string; accountNumber?: string }) => Promise<{ ok: true; accountName: string } | { ok: false; message: string; reason?: 'no_account' | 'no_name' | 'unavailable' }>) | undefined =
    yebeckProvider &&
    'lookupAccountName' in yebeckProvider &&
    typeof (yebeckProvider as unknown as { lookupAccountName?: unknown }).lookupAccountName === 'function'
      ? async (input) => {
          const fn = (yebeckProvider as unknown as {
            lookupAccountName: (i: { type: 'momo' | 'bank'; network?: 'mtn' | 'telecel' | 'at'; bankCode?: string; accountNumber: string }) => Promise<string | null>;
          }).lookupAccountName;
          let name: string | null = null;
          try {
            name = await fn(
              input.channel === 'mobile_money'
                ? {
                    type: 'momo' as const,
                    network: input.network === 'MTN' ? 'mtn' as const : input.network === 'TELECEL' ? 'telecel' as const : 'at' as const,
                    accountNumber: input.msisdn ?? '',
                  }
                : {
                    type: 'bank' as const,
                    bankCode: input.bankCode,
                    accountNumber: input.accountNumber ?? '',
                  },
            );
          } catch (err) {
            return { ok: false, message: `The account could not be verified right now (${String(err)}).`, reason: 'unavailable' as const };
          }
          if (name === null) {
            return { ok: false, message: 'The recipient account could not be verified. Check the details and try again.', reason: 'no_account' as const };
          }
          return name && name.trim()
            ? { ok: true, accountName: name.trim() }
            : { ok: false, message: 'Yebeck answered but returned no account name for this destination.', reason: 'no_name' as const };
        }
      : undefined;
  if (yebeckProvider && !lookupAccountName) {
    console.log('yebeck: registered but no account-name lookup — disbursements will proceed unverified until the adapter exposes lookupAccountName');
  }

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
      // Auto-sweep (owner order, 2026-11-27): after a collection
      // settles, the embedded worker checks the Yebeck float and
      // sweeps it to an admin wallet at the threshold. Resolved
      // lazily — the adapter may not be registered yet. The specifier
      // goes through a variable (like the embedded-worker import
      // above): a literal import makes TypeScript resolve the worker
      // package at compile time and the Railway build fails with
      // TS2307, because the api package is compiled before the
      // worker's type declarations exist.
      const sweepEntry = '@kevpay/worker/sweep';
      const { makeCollectionSettledHandler } = (await import(sweepEntry)) as {
        makeCollectionSettledHandler: (
          sql: unknown,
          getAdapter: () => unknown,
          log: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void,
        ) => (charge: { id: string; merchantId: string }) => Promise<void>;
      };
      const getYebeckSweepAdapter = (): unknown => {
        const provider = built.providers.get('yebeck') as unknown as {
          getAvailableBalance?: unknown; initiatePayout?: unknown;
        } | undefined;
        if (!provider || typeof provider.getAvailableBalance !== 'function' || typeof provider.initiatePayout !== 'function') return null;
        return provider;
      };
      // The settled handler ignores its charge argument (the sweep
      // re-reads the balance itself), so the same function serves
      // both the settlement trigger and the 5-minute retry tick —
      // a failed sweep must not wait for the next settlement to
      // retry (owner order, 2026-11-27).
      const onCollectionSettledHandler = makeCollectionSettledHandler(sql, getYebeckSweepAdapter, (level, msg, fields) =>
        console.log(JSON.stringify({ level, msg, ...fields })),
      );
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
    const recheckSweepEntry = '@kevpay/worker/sweep';
    const { makeCollectionSettledHandler: makeRecheckSettledHandler } = (await import(recheckSweepEntry)) as {
      makeCollectionSettledHandler: (
        sql: unknown,
        getAdapter: () => unknown,
        log: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void,
      ) => (charge: { id: string; merchantId: string }) => Promise<void>;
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
      onCollectionSettled: makeRecheckSettledHandler(sql, () => {
        const provider = built.providers.get('yebeck') as unknown as { getAvailableBalance?: unknown; initiatePayout?: unknown } | undefined;
        if (!provider || typeof provider.getAvailableBalance !== 'function' || typeof provider.initiatePayout !== 'function') return null;
        return provider;
      }, (level, msg, fields) => console.log(JSON.stringify({ level, msg, ...fields }))),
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
      reloadYebeckProvider: async () => {
        const active = await getActiveGateway(sql as never).catch(() => null);
        const result = await ensureYebeckProvider(built, {
          sql: sql as never,
          vault: vault ?? null,
          force: true,
        });
        applyYebeckDefault(built, active === 'yebeck');
        return result;
      },
      reloadOneWalletProvider: async () => {
        const active = await getActiveGateway(sql as never).catch(() => null);
        const result = await ensureOneWalletProvider(built, {
          sql: sql as never,
          vault: vault ?? null,
          force: true,
        });
        applyOneWalletDefault(built, active === 'onewallet');
        return result;
      },
      // Same Yebeck account-name lookup the disbursement endpoint
      // uses — the sweep-wallet save verifies against it.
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
      // New disbursements stamp the ACTIVE gateway (migration 027),
      // returned as-is — including 'yebeck'. Yebeck supports
      // payouts, so a Yebeck-stamped disbursement is created
      // `requested` and, once an admin approves it in the
      // Withdrawals queue, the dispatcher sends it through Yebeck
      // automatically (see me.ts). The dispatcher enforces the same
      // capability rule (payout-dispatcher.ts) for payouts that
      // arrive without a stamped provider.
      resolveDisbursementProviderKey: async () => {
        const active = await resolveActiveGatewayKey();
        return resolveGatewayKey({
          activeGateway: active,
          isRegistered: (key) => built.providers.has(key),
          defaultKey: built.defaultProviderKey,
        });
      },
      // Per-request payout-capability lookup over the LIVE provider
      // map (not a boot-time snapshot): the map is mutated in place
      // by the admin Yebeck reload, so a gateway that registers
      // or unregisters after boot is reflected on the next request.
      // Absent → the SEND handler keeps the historical auto flow.
      providerCanSendPayouts: (key: string) =>
        built.providers.get(key)?.capabilities.payouts === true,
      // Lookup-first account-name check for Yebeck disbursements
      // (owner order, 2026-11-27): the disburse endpoint verifies
      // the destination against Yebeck BEFORE creating any row — a
      // 422 (no account) creates nothing. Undefined while Yebeck
      // is unregistered, and the endpoint refuses 501 then.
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
      fundPayoutWallet,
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
