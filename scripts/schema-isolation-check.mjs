#!/usr/bin/env node
/**
 * kevPay schema-isolation proof (2026-12-29 live failure).
 *
 * Simulates the real Render boot: kevPay deployed against the SAME
 * Neon database FastPay already uses — incompatible public.merchants
 * (+ public.charges, empty public.schema_migrations left by the
 * failed pre-schema boot). Proves, in-process via PGlite:
 *   1. auto-migrate lands every table in the kevpay schema,
 *   2. a second migrate run skips everything (idempotent/resume),
 *   3. wrapped app queries (withKevpaySchema) hit kevpay tables,
 *   4. FastPay's public tables/rows are untouched.
 *
 * Prereqs: `npm run build`; PGlite in /tmp/kevpay-pglite (see
 * scripts/wiring-check.mjs header) or PGLITE_PATH set.
 */
import { readdir, readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` → ${detail}` : ''}`);
  if (!ok) failures++;
};

let PGlite, pgcrypto;
for (const base of [process.env.PGLITE_PATH,
  pathToFileURL('/tmp/kevpay-pglite/node_modules/@electric-sql/pglite/dist/index.js').href].filter(Boolean)) {
  try {
    ({ PGlite } = await import(base));
    ({ pgcrypto } = await import(pathToFileURL('/tmp/kevpay-pglite/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js').href));
    break;
  } catch { /* next */ }
}
if (!PGlite) { console.error('BLOCKER: pglite not found in /tmp/kevpay-pglite'); process.exit(2); }

const db = await import(pathToFileURL(join(ROOT, 'packages/db/dist/index.js')).href);
const pg = new PGlite(pgcrypto ? { extensions: { pgcrypto } } : undefined);

/* FastPay's incompatible public schema + failed-boot leftovers */
await pg.exec(`
  CREATE TABLE public.merchants (id TEXT PRIMARY KEY, name TEXT, balance NUMERIC);
  INSERT INTO public.merchants VALUES ('fastpay-1', 'FastPay Merchant', 123.45);
  CREATE TABLE public.charges (id TEXT PRIMARY KEY, amount NUMERIC);
  INSERT INTO public.charges VALUES ('fastpay-charge', 50);
  CREATE TABLE public.schema_migrations (filename TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());
`);

/* Migration runner — mirrors packages/db/src/migrate.ts exactly */
const migDir = join(ROOT, 'packages/db/migrations');
const migFiles = (await readdir(migDir)).filter((f) => f.endsWith('.sql')).sort();
async function runMigrations(limit = Infinity) {
  await pg.exec(`CREATE SCHEMA IF NOT EXISTS kevpay;
    CREATE TABLE IF NOT EXISTS kevpay.schema_migrations (
      filename TEXT PRIMARY KEY, checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now());`);
  await pg.exec('SET search_path TO kevpay, public');
  const { rows: applied } = await pg.query('SELECT filename, checksum FROM kevpay.schema_migrations');
  const done = new Map(applied.map((r) => [r.filename, r.checksum]));
  let appliedNow = 0, skipped = 0;
  for (const file of migFiles) {
    const text = await readFile(join(migDir, file), 'utf8');
    const checksum = createHash('sha256').update(text).digest('hex').slice(0, 16);
    if (done.has(file)) {
      if (done.get(file) !== checksum) throw new Error(`checksum drift ${file}`);
      skipped++; continue;
    }
    if (appliedNow >= limit) break;
    await pg.exec('BEGIN');
    try {
      await pg.exec(text);
      await pg.query('INSERT INTO kevpay.schema_migrations (filename, checksum) VALUES ($1,$2)', [file, checksum]);
      await pg.exec('COMMIT'); appliedNow++;
    } catch (e) { await pg.exec('ROLLBACK'); throw new Error(`${file}: ${e.message}`); }
  }
  await pg.exec('SET search_path TO public');
  return { appliedNow, skipped };
}

/* Partial first run (crash/resume), then full, then again */
const partial = await runMigrations(3);
check('partial migrate applies first 3', partial.appliedNow === 3);
const full = await runMigrations();
check('resume migrate completes rest', full.appliedNow === migFiles.length - 3 && full.skipped === 3,
  `${full.appliedNow} applied, ${full.skipped} skipped of ${migFiles.length}`);
const again = await runMigrations();
check('second migrate idempotent (all skip)', again.appliedNow === 0 && again.skipped === migFiles.length);

/* Neon-shaped raw adapter (same shape as wiring-check) + real wrapper */
function makeRawSql() {
  const run = async (text, params) => {
    const mapped = params.map((p) => (p === undefined ? null : typeof p === 'bigint' ? p.toString() : p));
    const { rows } = await pg.query(text, mapped);
    return rows;
  };
  const sql = (strings, ...values) => {
    let text = strings[0]; const params = [];
    values.forEach((v, i) => { params.push(v); text += `$${params.length}` + strings[i + 1]; });
    const q = { text, values: params };
    let p = null; const promise = () => (p ??= run(text, params));
    q.then = (res, rej) => promise().then(res, rej);
    q.catch = (rej) => promise().catch(rej);
    q.finally = (fn) => promise().finally(fn);
    return q;
  };
  sql.query = (text, params = []) => {
    const q = { text, values: params };
    let p = null; const promise = () => (p ??= run(text, params));
    q.then = (res, rej) => promise().then(res, rej);
    q.catch = (rej) => promise().catch(rej);
    q.finally = (fn) => promise().finally(fn);
    return q;
  };
  sql.transaction = async (queries) => {
    await pg.exec('BEGIN');
    try {
      const out = [];
      for (const q of queries) out.push(await run(q.text, q.values));
      await pg.exec('COMMIT');
      return out;
    } catch (e) { await pg.exec('ROLLBACK'); throw e; }
  };
  return sql;
}
const sql = db.withKevpaySchema(makeRawSql());

const tables = (await sql`SELECT tablename FROM pg_tables WHERE schemaname = 'kevpay'`).map((r) => r.tablename);
for (const t of ['merchants', 'admin_users', 'charges', 'payouts', 'webhook_deliveries', 'kyb_documents', 'schema_migrations'])
  check(`kevpay.${t} exists`, tables.includes(t));

const before = await sql`SELECT count(*)::int AS n FROM merchants`;
check('wrapped SELECT hits kevpay.merchants (empty)', before[0].n === 0);

const identity = new db.IdentityRepo(sql);
const merchantId = await identity.createMerchant({ publicId: 'kp_test_schema', legalName: 'Schema Test Ltd', status: 'active' });
check('IdentityRepo.createMerchant via wrapped sql', Boolean(merchantId));

const admin = new db.AdminRepo(sql);
await admin.createAdmin({ email: 'admin@kevpay.com', name: 'Owner', passwordHash: 'x', role: 'owner' });
const admins = await sql`SELECT count(*)::int AS n FROM admin_users`;
check('admin seed insert via wrapped sql', admins[0].n === 1);

const txn = await sql.transaction([sql`SELECT 1 AS a`, sql`SELECT count(*)::int AS n FROM merchants`]);
check('transaction indices preserved (no SET LOCAL shift)', txn.length === 2 && txn[0][0].a === 1 && txn[1][0].n === 1);

/* Every worker sweep + admin/me read path, via the REAL repos on
 * wrapped sql (2026-12-29 live log: webhook sweep relation-missing
 * during deploy overlap — prove the new instance's sweeps clean). */
const webhooks = new db.WebhookRepo(sql);
const payments = new db.PaymentsRepo(sql);
const payouts = new db.PayoutRepo(sql);
const sweep = async (name, fn) => {
  try { const r = await fn(); check(name, Array.isArray(r) ? true : r !== undefined, Array.isArray(r) ? `${r.length} rows` : 'ok'); }
  catch (e) { check(name, false, e.message); }
};
await sweep('webhook sweep findDue(live)', () => webhooks.findDue('live'));
await sweep('webhook deadLetters(live)', () => webhooks.deadLetters('live'));
await sweep('poll sweep findChargesToPoll(live)', () => payments.findChargesToPoll('live'));
await sweep('reconcile findChargesForSweep', () => payments.findChargesForSweep('live', new Date(0), 'processing', null));
await sweep('reconcile findManualReviewMismatchCharges', () => payments.findManualReviewMismatchCharges('live', new Date(0), null));
await sweep('stuck countStuckCharges(live)', async () => [(await payments.countStuckCharges('live')).count]);
await sweep('payout sweep findDueForDispatch(live)', () => payouts.findDueForDispatch('live'));
await sweep('payout pollProcessing(live)', () => payouts.findProcessing('live'));
await sweep('admin platformStats(live) incl webhook_deliveries count', async () => [await admin.platformStats('live')]);
await sweep('admin listStuckCharges(live)', () => admin.listStuckCharges('live'));
await sweep('document retention purgeExpiredDocuments', async () => [await db.purgeExpiredDocuments(sql, { remove: async () => {} })]);
await sweep('onewallet settings masked read (admin card)', async () => [await db.getOneWalletSettingsMasked(sql)]);
await sweep('me-webhooks deliveries count query', () => sql`
  SELECT (SELECT count(*) FROM webhook_deliveries d WHERE d.merchant_id = ${merchantId}::uuid) AS n`);
check('double-wrap is a no-op', db.withKevpaySchema(sql) === sql);
const pub = await pg.query('SELECT id, name, balance::text AS b FROM public.merchants');
check('FastPay public.merchants untouched', pub.rows.length === 1 && pub.rows[0].id === 'fastpay-1' && pub.rows[0].b === '123.45');
const pubMig = await pg.query('SELECT count(*)::int AS n FROM public.schema_migrations');
check('public.schema_migrations untouched (still empty)', pubMig.rows[0].n === 0);
const kevMig = await pg.query('SELECT count(*)::int AS n FROM kevpay.schema_migrations');
check('kevpay.schema_migrations records all', kevMig.rows[0].n === migFiles.length, `${kevMig.rows[0].n}/${migFiles.length}`);
check('randomUUID sanity', Boolean(randomUUID()));

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
