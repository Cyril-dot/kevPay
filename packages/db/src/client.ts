/**
 * Neon connection layer.
 *
 * Neon gives you two transports and two connection strings, and picking wrong
 * is quiet rather than loud — things work in development and fail at load.
 *
 *   HTTP  (`neon()`)        one round trip, no session state. Transactions are
 *                           NON-INTERACTIVE: you submit an array of statements
 *                           and cannot read a result mid-transaction.
 *   WS    (`Pool`/`Client`) full pg semantics, interactive transactions,
 *                           session state. Costs a connection handshake.
 *
 * Rule used throughout this codebase: HTTP for everything, including ledger
 * writes, because those were designed to need no mid-transaction reads (see
 * ledger-repo.ts). WebSocket only for migrations and admin tooling, which need
 * multi-statement DDL and session settings.
 *
 * CONNECTION STRINGS
 *   pooled   ...-pooler.region.aws.neon.tech   → PgBouncer. Default for the app.
 *   direct   ...region.aws.neon.tech           → no pooler. Migrations only.
 *
 * PgBouncer runs in transaction mode, so session state does not survive between
 * transactions. `SET search_path` in one query is gone by the next. Anything
 * that needs session state uses DIRECT_DATABASE_URL.
 */

import { neon, neonConfig, Pool, type NeonQueryFunction } from '@neondatabase/serverless';

export interface DbConfig {
  /** Pooled URL. Ends in `-pooler`. */
  readonly databaseUrl: string;
  /** Direct URL, for migrations and anything needing session state. */
  readonly directUrl?: string;
}

/**
 * HTTP client. Use for essentially all application queries.
 *
 * `fetchConnectionCache` is on by default in driver v1+; setting it explicitly
 * documents the intent and survives a future default change.
 */
/**
 * kevPay lives in its OWN Postgres schema, never `public`.
 *
 * 2026-12-29 live failure: kevPay was deployed against the same Neon
 * database FastPay already used. FastPay's incompatible
 * `public.merchants` made migration 001 die ("relation merchants
 * already exists") and every kevPay table stayed missing. Sharing a
 * database must be safe, and FastPay data must never be touched, so
 * EVERY kevPay query runs with `search_path = kevpay, public`
 * (public second only so extensions like pgcrypto still resolve).
 *
 * The Neon HTTP transport has no session, so a bare
 * `SET search_path` would be gone by the next query. Instead each
 * statement is wrapped in a one-statement transaction prefixed with
 * `SET LOCAL search_path` — atomic, pooler-proof, and invisible to
 * callers (results/indices are preserved, see below).
 */
export const KEVPAY_SCHEMA = 'kevpay';
export const KEVPAY_SEARCH_PATH = 'kevpay, public';

type AnySql = NeonQueryFunction<false, false>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyQuery = any;

const WRAPPED = Symbol.for('kevpay.wrappedQuery');

function unwrap(q: AnyQuery): AnyQuery {
  return q?.[WRAPPED] ?? q;
}

const WRAPPED_CLIENT = Symbol.for('kevpay.wrappedClient');

/** Wrap a raw neon() client so every statement hits the kevpay schema. */
export function withKevpaySchema(raw: AnySql): AnySql {
  // Idempotent: wrapping an already-wrapped client (a repo handed
  // the app sql and re-wrapping defensively) must not stack
  // transactions — one SET LOCAL per statement is the contract.
  if ((raw as AnyQuery)?.[WRAPPED_CLIENT]) return raw;
  const setLocal = (): AnyQuery => raw`SET LOCAL search_path TO kevpay, public`;

  const wrapQuery = (q: AnyQuery): AnyQuery => {
    // Return the driver's OWN query object, with only its
    // then/catch/finally patched to execute inside a
    // SET LOCAL transaction. Returning a plain Promise instead
    // breaks nested-fragment composition (`${sql`a.col,`}` in
    // admin-repo listApplications): the driver inlines fragments
    // by recognising its query type / queryData, and a native
    // Promise was bound as a {} parameter — syntax error live.
    // queryData/text stay intact for composition and for
    // sql.transaction([...]), which unwraps to this same bare
    // statement inside ITS transaction (no nesting).
    let p: Promise<unknown> | null = null;
    const execute = (): Promise<unknown> =>
      (p ??= (raw.transaction([setLocal(), q]) as Promise<unknown[]>).then((r) => r[1]));
    q.then = (res?: AnyQuery, rej?: AnyQuery) => execute().then(res, rej);
    q.catch = (rej?: AnyQuery) => execute().catch(rej);
    q.finally = (fn?: AnyQuery) => execute().finally(fn);
    q[WRAPPED] = q;
    return q;
  };

  const fn = ((strings: TemplateStringsArray, ...values: unknown[]) =>
    wrapQuery((raw as AnyQuery)(strings, ...values))) as AnyQuery;

  fn.query = (text: string, params?: unknown[], opts?: unknown) =>
    wrapQuery((raw as AnyQuery).query(text, params, opts));

  fn.transaction = (queriesOrFn: AnyQuery, opts?: unknown) => {
    if (typeof queriesOrFn === 'function') {
      return (raw as AnyQuery)
        .transaction((txn: AnyQuery) => [txn`SET LOCAL search_path TO kevpay, public`, ...queriesOrFn(txn).map(unwrap)], opts)
        .then((r: unknown[]) => r.slice(1));
    }
    // Slice the SET LOCAL result off so caller indices are unchanged
    // (ledger-repo reads results[accountStatements.length]).
    return (raw as AnyQuery)
      .transaction([setLocal(), ...queriesOrFn.map(unwrap)], opts)
      .then((r: unknown[]) => r.slice(1));
  };

  fn[WRAPPED_CLIENT] = true;
  return fn as AnySql;
}

export function createSqlClient(cfg: DbConfig): NeonQueryFunction<false, false> {
  if (!cfg.databaseUrl) throw new Error('DATABASE_URL is not set');

  if (!cfg.databaseUrl.includes('-pooler')) {
    // Not fatal — someone may have a deliberate reason — but a direct
    // URL in the deployed service means you'll exhaust connections
    // under load rather than at a convenient moment during testing.
    // (No NODE_ENV gate: the backend env is minimal by design.)
    console.warn('[db] DATABASE_URL is not a pooled Neon endpoint. Expect connection exhaustion under load.');
  }

  return withKevpaySchema(neon(cfg.databaseUrl));
}

/**
 * WebSocket pool. Only for migrations, admin scripts, and anything genuinely
 * needing interactive transactions.
 *
 * In a serverless runtime a WebSocket cannot outlive a request, so a pool held
 * in module scope will be silently dead on the next invocation. If you find
 * yourself reaching for this in request-handling code, check whether the query
 * can be restructured to avoid mid-transaction reads instead.
 */
export function createPool(cfg: DbConfig): Pool {
  const url = cfg.directUrl ?? cfg.databaseUrl;
  // Startup search_path: every pooled session lands in kevpay first.
  return new Pool({ connectionString: url, options: `-c search_path=${KEVPAY_SEARCH_PATH}` });
}

/**
 * Node 22 has WebSocket built in. Under Node 18 or a runtime without it you
 * must supply one, or `Pool` fails with an unhelpful constructor error.
 */
export function configureWebSocketPolyfill(ws: unknown): void {
  neonConfig.webSocketConstructor = ws as never;
}

export function dbConfigFromEnv(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. Copy the POOLED connection string from the Neon console (the host containing "-pooler").');
  }
  return { databaseUrl, directUrl: env.DIRECT_DATABASE_URL };
}

/**
 * Neon scales compute to zero after inactivity. The first query after an idle
 * period pays a cold start — typically a few hundred milliseconds, occasionally
 * more. The connection itself triggers the wake, so nothing special is needed
 * in application code, but it does have two practical consequences.
 *
 * First: do not put a hard sub-100ms budget on any code path whose first act is
 * a database query. The webhook ingress app in particular should acknowledge
 * from a queue write, not from a Postgres write, or a cold start turns into a
 * gateway-side timeout and a retry storm.
 *
 * Second: health checks that query the database keep the compute awake, which
 * defeats scale-to-zero and costs money. Poll something cheaper, or accept the
 * cold start.
 */
export async function warmUp(sql: NeonQueryFunction<false, false>): Promise<number> {
  const t0 = Date.now();
  await sql`SELECT 1`;
  return Date.now() - t0;
}
