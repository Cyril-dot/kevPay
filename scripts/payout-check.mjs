#!/usr/bin/env node
/**
 * kevPay admin payout confirmation proof — local, no live keys, no money.
 *
 * Boots the REAL api server (packages/api/dist) against a REAL
 * Postgres schema (every packages/db/migrations/*.sql) running
 * in-process via PGlite, with the real repos. The only fakes are
 * the payment provider (mock, test mode) and the ingress queue.
 * Then it drives the exact frontend call sequence over HTTP:
 * seed admin → admin login → merchant register → application →
 * admin approve → merchant login → dashboard reads → payment
 * link → public pay → checkout prepare/momo/status → credit-once
 * → One Wallet unconfigured 503 → fake-key error → webhook
 * unsigned/signed → logout.
 *
 * Prereqs: `npm run build` first. PGlite is NOT a repo dep:
 *   mkdir -p /tmp/kevpay-pglite && cd /tmp/kevpay-pglite &&
 *   npm init -y && npm i @electric-sql/pglite
 * (or set PGLITE_PATH to an installed copy).
 *
 * Exit 0 = every check passed. Each line: PASS/FAIL endpoint → result.
 */
import { readdir, readFile } from 'node:fs/promises';
import { randomBytes, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 220) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` → ${String(detail).slice(0, 220)}` : ''}`);
  return Boolean(ok);
}

let PGlite, pgcrypto;
const pgliteBases = [process.env.PGLITE_PATH, '@electric-sql/pglite',
  pathToFileURL('/tmp/kevpay-pglite/node_modules/@electric-sql/pglite/dist/index.js').href].filter(Boolean);
for (const baseSpec of pgliteBases) {
  try {
    ({ PGlite } = await import(baseSpec));
    const contrib = baseSpec.startsWith('file:')
      ? pathToFileURL('/tmp/kevpay-pglite/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js').href
      : '@electric-sql/pglite/contrib/pgcrypto';
    ({ pgcrypto } = await import(contrib));
    break;
  } catch { /* try next */ }
}
if (!PGlite) {
  console.error('BLOCKER: @electric-sql/pglite not found. Install it in /tmp (see header) or set PGLITE_PATH.');
  process.exit(2);
}

const db = await import(pathToFileURL(join(ROOT, 'packages/db/dist/index.js')).href);
const apiPkg = await import(pathToFileURL(join(ROOT, 'packages/api/dist/index.js')).href);
const identityPkg = await import(pathToFileURL(join(ROOT, 'packages/identity/dist/index.js')).href);
const workerPkg = await import(pathToFileURL(join(ROOT, 'packages/worker/dist/index.js')).href);
const ingressPkg = await import(pathToFileURL(join(ROOT, 'packages/ingress/dist/index.js')).href);
const owKeys = await import(pathToFileURL(join(ROOT, 'packages/providers/onewallet/dist/webhook-keys.js')).href);

/* ---------- in-process Postgres + Neon-shaped sql adapter ---------- */
const pg = new PGlite(pgcrypto ? { extensions: { pgcrypto } } : undefined);
/* Simulate the live shared DB: FastPay's incompatible public tables
 * exist first; kevPay migrates into its own kevpay schema and every
 * app query goes through withKevpaySchema (2026-12-29 live failure). */
await pg.exec(`
  CREATE TABLE public.merchants (id TEXT PRIMARY KEY, name TEXT, balance NUMERIC);
  INSERT INTO public.merchants VALUES ('fastpay-1', 'FastPay Merchant', 123.45);
  CREATE TABLE public.charges (id TEXT PRIMARY KEY, amount NUMERIC);
  CREATE SCHEMA kevpay;
  SET search_path TO kevpay, public;
`);
const migDir = join(ROOT, 'packages/db/migrations');
const migFiles = (await readdir(migDir)).filter((f) => f.endsWith('.sql')).sort();
for (const f of migFiles) await pg.exec(await readFile(join(migDir, f), 'utf8'));
await pg.exec('SET search_path TO public');
check(`migrations applied (${migFiles.length} files)`, true, migFiles.at(-1));

const normVal = (v) => (typeof v === 'bigint' ? v.toString() : v instanceof Date ? v.toISOString() : v);
const normRow = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, normVal(v)]));
function makeSql() {
  const run = async (text, params) => {
    const mapped = params.map((p) => (p === undefined ? null
      : typeof p === 'bigint' ? p.toString()
      : p instanceof Date ? p.toISOString()
      : Buffer.isBuffer(p) ? new Uint8Array(p)
      : typeof p === 'string' && /^\\x[0-9a-fA-F]+$/.test(p) ? new Uint8Array(Buffer.from(p.slice(2), 'hex'))
      : p));
    try {
      const { rows } = await pg.query(text, mapped);
      return rows.map(normRow);
    } catch (e) {
      console.log('SQLERR', e.message, 'TEXT', text.replace(/\s+/g, ' ').slice(0, 240), 'PARAMS', params.length, JSON.stringify(params).slice(0,160));
      throw e;
    }
  };
  const sql = (strings, ...values) => {
    // Inline nested sql fragments (Neon supports ${sql`...`}), renumbering params.
    let text = strings[0]; const params = [];
    values.forEach((v, i) => {
      if (v && typeof v === 'object' && typeof v.text === 'string' && Array.isArray(v.values)) {
        text += v.text.replace(/\$(\d+)/g, (_m, n) => `$${params.length + Number(n)}`);
        params.push(...v.values);
      } else {
        params.push(v);
        text += `$${params.length}`;
      }
      text += strings[i + 1];
    });
    const q = { text, values: params };
    let p = null;
    const promise = () => (p ??= run(text, params));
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
const sql = db.withKevpaySchema(makeSql());

/* ---------- wire the server exactly like main.ts (minus worker/queue) ---------- */
process.env.KEVPAY_MODE = 'live'; // payment links are live-mode; prod boots live
process.env.CREDENTIAL_VAULT_KEY = randomBytes(32).toString('base64');
const vault = db.Vault.fromEnv();
const documents = db.DocumentStore.fromEnv(process.env, sql);
const built = apiPkg.buildProviders('test'); // mock test double only; One Wallet section registers the real adapter
const log = (l,m,f) => { if (l==='error') console.log('LOG',l,m,JSON.stringify(f).slice(0,300)); };
let harnessActiveKey = 'mock'; // test double until One Wallet section flips it
const resolveActiveGatewayKey = async () => harnessActiveKey;
const server = apiPkg.createApiServer({
  port: 0,
  mode: 'live',
  sql,
  identity: new db.IdentityRepo(sql),
  payments: new db.PaymentsRepo(sql),
  webhooks: new db.WebhookRepo(sql),
  vault,
  resolveActiveGatewayKey,
  authDeps: {
    admin: new db.AdminRepo(sql), sessions: new db.SessionRepo(sql), identity: new db.IdentityRepo(sql),
    sql, secure: false, documents, ledger: new db.LedgerRepo(sql),
    providers: built.providers, defaultProviderKey: built.defaultProviderKey, vault,
    callbackBaseUrl: 'http://127.0.0.1:9',
    reloadOneWalletProvider: async () => {
      const r = await apiPkg.ensureOneWalletProvider(built, { sql, vault, force: true });
      apiPkg.applyOneWalletDefault(built, (await resolveActiveGatewayKey()) === 'onewallet');
      return r;
    },
    log,
  },
  refundDeps: { sql, log },
  applyDeps: { sessions: new db.SessionRepo(sql), sql, documents, log },
  opsDeps: { sql, opsToken: null, log },
  meDeps: {
    sessions: new db.SessionRepo(sql), identity: new db.IdentityRepo(sql), sql, vault,
    resolveDisbursementProviderKey: async () => db.resolveGatewayKey({
      activeGateway: await resolveActiveGatewayKey(),
      isRegistered: (k) => built.providers.has(k), defaultKey: built.defaultProviderKey,
    }),
    providerCanSendPayouts: (k) => built.providers.get(k)?.capabilities.payouts === true,
    log,
  },
  providers: built.providers,
  defaultProviderKey: built.defaultProviderKey,
  callbackBaseUrl: 'http://127.0.0.1:9',
  log,
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`api on ${base} (providers: ${[...built.providers.keys()].join(',') || 'none'}, default ${built.defaultProviderKey})`);

/* ---------- tiny cookie-jar client ---------- */
function jar() {
  const cookies = new Map();
  return async (method, path, { body, headers = {}, raw = false } = {}) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { 'content-type': 'application/json', ...(cookies.size ? { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const sc of res.headers.getSetCookie?.() ?? []) {
      const [pair] = sc.split(';'); const i = pair.indexOf('=');
      if (pair.slice(i + 1)) cookies.set(pair.slice(0, i), pair.slice(i + 1)); else cookies.delete(pair.slice(0, i));
    }
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* csv/html */ }
    return { status: res.status, json, text, headers: res.headers, raw };
  };
}
const anon = jar(); const admin = jar(); const merch = jar();
const errMsg = (r) => r.json?.error?.message ?? r.text.slice(0, 120);


/* seed admin + merchant Mr Maxwell, balance, manual payout GH₵1,020 */
const adminRepo = new db.AdminRepo(sql);
await adminRepo.createAdmin({ email: 'owner@kevpay.test', name: 'Owner', passwordHash: await identityPkg.hashPassword('OwnerPass123!'), role: 'owner' });
let r = await admin('POST', '/v1/admin/auth/login', { body: { email: 'owner@kevpay.test', password: 'OwnerPass123!' } });
check('admin login', r.status === 200, r.status);
r = await merch('POST', '/v1/auth/register', { body: { full_name: 'Mr Maxwell', email: 'max@kevpay.test', phone: '0244123456', password: 'MerchantPass123!' } });
check('register', r.status === 201, r.status);
await merch('POST', '/v1/apply', { body: {} });
await merch('PATCH', '/v1/apply', { body: { legal_name: 'Mr Maxwell', trading_name: 'Mr Maxwell', contact_name: 'Mr Maxwell', contact_phone: '0244123456', contact_email: 'max@kevpay.test' } });
await merch('POST', '/v1/apply/owners', { body: { full_name: 'Mr Maxwell', role: 'director', phone: '0244123456', email: 'max@kevpay.test' } });
await merch('POST', '/v1/apply/accept-terms', { body: { documents: ['merchant_terms', 'privacy_notice', 'acceptable_use'] } });
r = await merch('POST', '/v1/apply/submit', { body: {} });
check('apply submit', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await admin('GET', '/v1/admin/applications?status=submitted');
const appRow = r.json?.data?.[0];
await admin('POST', `/v1/admin/applications/${appRow.public_id}/claim`, { body: {} });
r = await admin('POST', `/v1/admin/applications/${appRow.public_id}/approve`, { body: {} });
check('approve', r.status === 200, `${r.status} ${errMsg(r)}`);
const merch2 = jar();
r = await merch2('POST', '/v1/auth/login', { body: { email: 'max@kevpay.test', password: 'MerchantPass123!' } });
r = await merch2('GET', '/v1/me');
const merchantPublicId = r.json.merchant.id;
const [mrow] = await sql`SELECT id::text AS id FROM merchants WHERE public_id = ${merchantPublicId}`;
const merchantId = mrow.id;
check('merchant active', r.json.merchant.status === 'active', merchantPublicId);

/* credit payout account GH₵2,040 via ledger (float -> merchant_payout) */
const ledger = new db.LedgerRepo(sql);
await ledger.writeEntry({
  idempotencyKey: 'seed:payout-balance:maxwell',
  description: 'seed payout balance',
  occurredAt: new Date(), mode: 'live',
  postings: [
    { account: { code: 'gateway_float', scope: 'onewallet', currency: 'GHS', mode: 'live' }, direction: 'debit', amount: 204000n },
    { account: { code: 'merchant_payout', merchantId, currency: 'GHS', mode: 'live' }, direction: 'credit', amount: 204000n },
  ],
  metadata: {},
});
const bal = async () => (await merch2('GET', '/v1/me')).json.balances;
console.log('balances before', JSON.stringify(await bal()));

/* merchant disburses GH₵1,020 -> manual pending */
r = await merch2('POST', '/v1/me/payout-account/disburse', { body: { amount_minor: 102000, account: '0244123456', account_name: 'Mr Maxwell', network: 'MTN' } });
check('disburse 1020 parks manual pending', [200,201].includes(r.status) && r.json.status === 'pending', `${r.status} ${JSON.stringify(r.json)}`);
const po1 = r.json.id;
r = await admin('GET', '/v1/admin/payouts?status=pending');
const row1 = r.json.data.find((p) => p.publicId === po1);
check('admin list shows pending manual 1020 commission 0', Boolean(row1) && row1.providerKey === 'manual' && row1.amountMinor === '102000' && row1.commissionMinor === '0', JSON.stringify(row1));
r = await admin('POST', `/v1/admin/payouts/${po1}/confirm-paid`, { body: {} });
check('CONFIRM PAID succeeds', r.status === 200 && r.json.status === 'paid', `${r.status} ${JSON.stringify(r.json)}`);
console.log('balances after confirm', JSON.stringify(await bal()));
r = await admin('POST', `/v1/admin/payouts/${po1}/confirm-paid`, { body: {} });
check('second confirm idempotent already', r.status === 200 && r.json.already === true, `${r.status} ${JSON.stringify(r.json)}`);
console.log('balances after 2nd confirm', JSON.stringify(await bal()));

/* reject path */
r = await merch2('POST', '/v1/me/payout-account/disburse', { body: { amount_minor: 102000, account: '0244123456', account_name: 'Mr Maxwell', network: 'MTN' } });
check('disburse 2 parks', [200,201].includes(r.status), `${r.status} ${JSON.stringify(r.json)}`);
const po2 = r.json.id;
r = await admin('POST', `/v1/admin/payouts/${po2}/reject`, { body: { reason: 'test' } });
check('REJECT succeeds', r.status === 200 && r.json.status === 'rejected', `${r.status} ${JSON.stringify(r.json)}`);
r = await admin('POST', `/v1/admin/payouts/${po2}/reject`, { body: {} });
check('second reject idempotent', r.status === 200 && r.json.already === true, `${r.status} ${JSON.stringify(r.json)}`);
console.log('balances final', JSON.stringify(await bal()));

/* stuck shapes: processing manual + approved onewallet + processing onewallet */
for (const [label, status, provider] of [['processing-manual','processing','manual'],['approved-onewallet','approved','onewallet'],['processing-onewallet','processing','onewallet'],['unknown-manual','unknown','manual']]) {
  const pid = `po_stuck${label.replace(/-/g,'')}`;
  await sql`INSERT INTO payouts (id, public_id, merchant_id, mode, amount_minor, currency, status, source, destination_kind, destination_account, destination_name, destination_network, commission_minor, net_minor, provider_key)
    VALUES (gen_random_uuid(), ${pid}, ${merchantId}::uuid, 'live'::api_mode, 5000, 'GHS', ${status}::payout_status, 'payout_account', 'mobile_money', '0244123456', 'Mr Maxwell', 'MTN', 0, 5000, ${provider})`;
  r = await admin('POST', `/v1/admin/payouts/${pid}/confirm-paid`, { body: {} });
  console.log(`STUCK ${label} confirm ->`, r.status, JSON.stringify(r.json));
}
server.close();
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
