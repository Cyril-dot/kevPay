#!/usr/bin/env node
/**
 * kevPay backend wiring proof — local, no live keys, no money.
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

/* ---------- health / CORS ---------- */
let r = await anon('GET', '/health');
check('GET /health', r.status === 200 && r.json.status === 'ok', r.status);
r = await anon('GET', '/version');
check('GET /version', r.status === 200 && r.json.mode === 'live', JSON.stringify(r.json));
r = await anon('OPTIONS', '/v1/me', { headers: { origin: 'http://localhost:3002' } });
check('OPTIONS /v1/me (session CORS)', r.status === 204 && r.headers.get('access-control-allow-credentials') === 'true', `${r.status} acao=${r.headers.get('access-control-allow-origin')}`);
r = await anon('OPTIONS', '/v1/checkout/x/prepare', { headers: { origin: 'https://example.com' } });
check('OPTIONS checkout (public CORS *)', r.status === 204 && r.headers.get('access-control-allow-origin') === '*', r.status);

/* ---------- seed admin + admin login ---------- */
const adminRepo = new db.AdminRepo(sql);
await adminRepo.createAdmin({ email: 'owner@kevpay.test', name: 'Owner', passwordHash: await identityPkg.hashPassword('OwnerPass123!'), role: 'owner' });
check('seed admin (AdminRepo.createAdmin, seed-admin path)', true);
r = await admin('POST', '/v1/admin/auth/login', { body: { email: 'owner@kevpay.test', password: 'wrong-password' } });
check('POST /v1/admin/auth/login (wrong pw → 401)', r.status === 401, errMsg(r));
r = await admin('POST', '/v1/admin/auth/login', { body: { email: 'owner@kevpay.test', password: 'OwnerPass123!' } });
check('POST /v1/admin/auth/login', r.status === 200 && r.json.role === 'owner', JSON.stringify(r.json));
for (const [path, key] of [
  ['/v1/admin/overview', 'stats'], ['/v1/admin/merchants', 'data'], ['/v1/admin/applications', 'data'],
  ['/v1/admin/payouts', 'data'], ['/v1/admin/refunds', 'data'],
  ['/v1/admin/settings', 'active_gateway'],
  ['/v1/admin/settings/onewallet', 'configured'],
]) {
  r = await admin('GET', path);
  check(`GET ${path}`, r.status === 200 && (key === null || key in (r.json ?? {})), `${r.status} ${key ? `${key}=${JSON.stringify(r.json?.[key])?.slice(0, 60)}` : ''} ${r.status !== 200 ? errMsg(r) : ''}`);
}
r = await admin('GET', '/v1/admin/balance');
check('GET /v1/admin/balance (no One Wallet float → honest 503, UI shows unavailable)', r.status === 200 ? 'available_minor' in r.json : r.status === 503, `${r.status} ${errMsg(r)}`);
r = await admin('POST', '/v1/admin/settings/onewallet/test', { body: {} });
check('POST /v1/admin/settings/onewallet/test (unconfigured, honest)', r.status !== 200 || r.json.ok === false, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

/* ---------- merchant register → application → approve ---------- */
r = await merch('POST', '/v1/auth/register', { body: { business: 'Wiring Mart', email: 'mart@kevpay.test', password: 'MerchantPass123!' } });
check('POST /v1/auth/register', r.status === 201 && r.json.test_keys?.secret, `${r.status} test_keys issued`);
const testSecret = r.json?.test_keys?.secret;
r = await merch('GET', '/v1/me');
check('GET /v1/me (no merchant yet, user present)', r.status === 200 && r.json.merchant === null && r.json.user?.email === 'mart@kevpay.test', JSON.stringify(r.json).slice(0, 160));
r = await merch('GET', '/v1/apply');
check('GET /v1/apply (none)', r.status === 200 && r.json.application === null, r.status);
r = await merch('POST', '/v1/apply', { body: {} });
check('POST /v1/apply (start draft)', [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json)}`);
r = await merch('PATCH', '/v1/apply', { body: {
  legal_name: 'Wiring Mart', trading_name: 'Wiring Mart', contact_name: 'Ama Serwaa',
  contact_phone: '0244123456', contact_email: 'mart@kevpay.test',
  ghana_card_number: 'GHA-123456789-0', sector: 'retail', description: 'wiring check',
  expected_monthly_volume_minor: 100000,
} });
check('PATCH /v1/apply (business + card number)', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await merch('POST', '/v1/apply/owners', { body: { full_name: 'Ama Serwaa', role: 'director', ghana_card_number: 'GHA-123456789-0', phone: '0244123456', email: 'mart@kevpay.test' } });
check('POST /v1/apply/owners', [200, 201].includes(r.status), `${r.status} ${errMsg(r)}`);
const tinyJpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
for (const docType of ['ghana_card_front', 'ghana_card_back']) {
  r = await merch('POST', '/v1/apply/documents', { body: { doc_type: docType, data: tinyJpeg, filename: `${docType}.jpg` } });
  check(`POST /v1/apply/documents (${docType})`, [200, 201].includes(r.status) && r.json.id, `${r.status} ${errMsg(r)}`);
}
r = await merch('POST', '/v1/apply/accept-terms', { body: { documents: ['merchant_terms', 'privacy_notice', 'acceptable_use'] } });
check('POST /v1/apply/accept-terms', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await merch('POST', '/v1/apply/submit', { body: {} });
check('POST /v1/apply/submit', r.status === 200 && r.json.status === 'submitted', `${r.status} ${errMsg(r)} ${JSON.stringify(r.json?.error?.missing ?? '')}`);
r = await merch('GET', '/v1/me');
check('GET /v1/me (pending application)', r.status === 200 && r.json.application?.status === 'submitted', JSON.stringify(r.json.application));

r = await admin('GET', '/v1/admin/applications?status=submitted');
const appRow = r.json?.data?.[0];
check('GET /v1/admin/applications?status=submitted', r.status === 200 && appRow?.public_id, `${r.status} n=${r.json?.data?.length}`);
r = await admin('GET', `/v1/admin/applications/${appRow.public_id}`);
check('GET /v1/admin/applications/:id', r.status === 200, `${r.status} keys=${Object.keys(r.json ?? {}).join(',').slice(0, 100)}`);
r = await admin('POST', `/v1/admin/applications/${appRow.public_id}/claim`, { body: { reason: '', request: '' } });
check('POST /v1/admin/applications/:id/claim', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await admin('POST', `/v1/admin/applications/${appRow.public_id}/approve`, { body: { reason: '', request: '' } });
check('POST /v1/admin/applications/:id/approve', r.status === 200 && r.json.merchant_id, `${r.status} ${JSON.stringify(r.json)} ${errMsg(r)}`);

/* ---------- merchant login → dashboard real ---------- */
const merch2 = jar();
r = await merch2('POST', '/v1/auth/login', { body: { email: 'mart@kevpay.test', password: 'MerchantPass123!' } });
check('POST /v1/auth/login', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
r = await merch2('GET', '/v1/me');
check('GET /v1/me (active merchant, real balances)', r.status === 200 && r.json.merchant?.status === 'active' && r.json.balances, `${r.json?.merchant?.id} payable=${r.json?.balances?.payableMinor}`);
const merchantPublicId = r.json.merchant.id;
for (const [path, key] of [
  ['/v1/me/stats?days=60', 'daily'], ['/v1/me/payments', 'data'], ['/v1/me/payouts', 'data'],
  ['/v1/me/keys', 'data'], ['/v1/me/webhooks', 'data'], ['/v1/me/payment_links', 'data'],
  ['/v1/me/withdrawal-fee', 'withdrawal_fee_percent'], ['/v1/me/settings/auto-withdrawal', 'withdrawals_enabled'],
  ['/v1/me/payout-account/moves', 'moves'], ['/v1/me/alerts', 'data'],
]) {
  r = await merch2('GET', path);
  check(`GET ${path}`, r.status === 200 && key in (r.json ?? {}), `${r.status} ${r.status !== 200 ? errMsg(r) : `${key}=${JSON.stringify(r.json[key])?.slice(0, 70)}`}`);
}
r = await merch2('GET', '/v1/me/payments/export');
check('GET /v1/me/payments/export (CSV)', r.status === 200 && r.text.startsWith('created_at,'), `${r.status} ${r.headers.get('content-type')}`);
r = await merch2('PATCH', '/v1/me/profile', { body: { full_name: 'Ama Serwaa', phone: '0244123456', legal_name: 'Wiring Mart', trading_name: 'Wiring Mart', business_reg_number: '', tin: '' } });
check('PATCH /v1/me/profile', r.status === 200 && r.json.merchant?.name === 'Wiring Mart', `${r.status} ${errMsg(r)}`);
r = await merch2('POST', '/v1/me/keys', { body: { mode: 'test', type: 'secret', label: 'Created from dashboard' } });
check('POST /v1/me/keys', r.status === 201 && r.json.key, `${r.status} ${errMsg(r)}`);
const dashSecret = r.json?.key ?? testSecret;
r = await merch2('POST', '/v1/me/webhooks', { body: { url: 'https://example.com/hook', mode: 'test' } });
check('POST /v1/me/webhooks', [200, 201].includes(r.status) && r.json.secret, `${r.status} ${errMsg(r)}`);
r = await merch2('GET', '/v1/me/webhooks');
const whId = r.json?.data?.[0]?.id;
check('GET /v1/me/webhooks (created listed)', r.status === 200 && whId, `n=${r.json?.data?.length}`);
if (whId) {
  r = await merch2('POST', `/v1/me/webhooks/${whId}/rotate`, { body: {} });
  check('POST /v1/me/webhooks/:id/rotate', r.status === 200 && r.json.secret, `${r.status} ${errMsg(r)}`);
  r = await merch2('DELETE', `/v1/me/webhooks/${whId}`);
  check('DELETE /v1/me/webhooks/:id', r.status === 200, `${r.status} ${errMsg(r)}`);
}

/* ---------- payment link → public pay → checkout (mock) ---------- */
r = await merch2('POST', '/v1/me/payment_links', { body: { title: 'Wiring Mart — Pay', amount_minor: 5000 } });
check('POST /v1/me/payment_links', r.status === 201 && r.json.slug, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
const link = r.json;
r = await merch2('GET', '/v1/me/payment_links');
check('GET /v1/me/payment_links (created listed)', r.status === 200 && r.json.data.some((l) => l.id === link.id), `n=${r.json?.data?.length}`);
r = await anon('GET', `/v1/payment_links/${link.slug}`);
check('GET /v1/payment_links/:slug (public)', r.status === 200 && r.json.amount_minor === 5000, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
r = await anon('POST', `/v1/payment_links/${link.slug}/pay`, { body: { phone: '0244123456', network: 'MTN' }, headers: { 'idempotency-key': randomBytes(8).toString('hex') } });
check('POST /v1/payment_links/:slug/pay', [200, 201].includes(r.status) && r.json.id && r.json.client_secret, `${r.status} ${errMsg(r)}`);
const intent1 = r.json;
r = await anon('GET', `/v1/checkout/${intent1.id}?cs=${encodeURIComponent(intent1.client_secret)}`);
check('GET /v1/checkout/:id?cs= (status poll)', r.status === 200 && r.json.id === intent1.id, `${r.status} status=${r.json?.status} amount=${r.json?.amount_minor}`);
r = await anon('POST', `/v1/checkout/${intent1.id}/momo?cs=${encodeURIComponent(intent1.client_secret)}`, { body: { phone: '0244123456', network: 'MTN' } });
check('POST /v1/checkout/:id/momo (prompt already sent at create → 409 already_submitted, frontend waits)', [200, 201].includes(r.status) || (r.status === 409 && r.json?.error?.code === 'already_submitted'), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

/* credit-once: poller settles via provider truth, twice → one credit */
const paymentsRepo = new db.PaymentsRepo(sql);
const poller = new workerPkg.StatusPoller({
  payments: paymentsRepo, ledger: new db.LedgerRepo(sql), webhooks: new db.WebhookRepo(sql),
  providers: built.providers, mode: 'live', log,
});
const chargeRow = await paymentsRepo.findPollableChargeByPublicId(
  (await sql`SELECT c.public_id FROM charges c JOIN payment_intents i ON i.id = c.intent_id WHERE i.public_id = ${intent1.id}`)[0].public_id,
).catch(() => null);
check('charge pollable row found', Boolean(chargeRow), chargeRow?.publicId);
if (chargeRow) {
  const o1 = await poller.pollOne(chargeRow);
  const bal1 = (await merch2('GET', '/v1/me')).json.balances.payableMinor;
  const o2 = await poller.pollOne(chargeRow);
  const bal2 = (await merch2('GET', '/v1/me')).json.balances.payableMinor;
  check('credit-once (poll ×2, balance moves once)', bal1 === bal2 && BigInt(bal1) > 0n, `poll1=${o1.kind} poll2=${o2.kind} payable=${bal1}→${bal2}`);
  r = await anon('GET', `/v1/checkout/${intent1.id}?cs=${encodeURIComponent(intent1.client_secret)}`);
  check('GET /v1/checkout/:id after settle', r.json?.status === 'succeeded', `status=${r.json?.status}`);
}

/* ---------- API-key surface ---------- */
r = await anon('GET', '/v1/account', { headers: { authorization: `Bearer ${dashSecret}` } });
check('GET /v1/account (sk_)', r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
r = await anon('POST', '/v1/payment_intents', {
  body: { amount: 5000, currency: 'GHS', reference: `wiring-${Date.now()}`, method: 'mobile_money', network: 'MTN', customer: { phone: '0244123456' } },
  headers: { authorization: `Bearer ${dashSecret}`, 'idempotency-key': randomBytes(8).toString('hex') },
});
check('POST /v1/payment_intents (sk_)', [200, 201].includes(r.status) && r.json.id, `${r.status} ${errMsg(r)} ${JSON.stringify(r.json).slice(0, 140)}`);
const intent2 = r.json;
if (intent2?.id) {
  r = await anon('GET', `/v1/payment_intents/${intent2.id}`, { headers: { authorization: `Bearer ${dashSecret}` } });
  check('GET /v1/payment_intents/:id (sk_)', r.status === 200, `${r.status} status=${r.json?.status}`);
}

/* ---------- One Wallet selected but unconfigured → honest 503 ---------- */
harnessActiveKey = 'onewallet';
r = await admin('PATCH', '/v1/admin/settings', { body: { active_gateway: 'onewallet' } });
check('PATCH /v1/admin/settings active_gateway=onewallet', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await anon('POST', '/v1/payment_intents', {
  body: { amount: 5000, currency: 'GHS', reference: `wiring-ow-${Date.now()}`, method: 'mobile_money', network: 'MTN', customer: { phone: '0244555001' } },
  headers: { authorization: `Bearer ${dashSecret}`, 'idempotency-key': randomBytes(8).toString('hex') },
});
check('POST /v1/payment_intents (onewallet selected, unconfigured → honest 503, no substitution)', r.status === 503, `${r.status} ${errMsg(r)}`);
if (intent2?.id && intent2?.client_secret) {
  r = await anon('POST', `/v1/checkout/${intent2.id}/prepare?cs=${encodeURIComponent(intent2.client_secret)}`, { body: { phone: '0244123456', network: 'MTN' } });
  check('POST /v1/checkout/:id/prepare (already-initiated charge → stored state, idempotent)', r.status === 200 && r.json.next_action, `${r.status} status=${r.json?.status}`);
}
/* fake key: save + enable + test → provider error verbatim, never fake-ok */
r = await admin('PUT', '/v1/admin/settings/onewallet', { body: { api_key: 'ok_test_wiringcheckfake000000', enabled: true } });
check('PUT /v1/admin/settings/onewallet (fake key save, hot-registers no restart)', r.status === 200 && r.json.configured && r.json.registration?.registered === true && r.json.registered === true, `${r.status} ${errMsg(r)} live=${r.json?.live} registration=${JSON.stringify(r.json?.registration)}`);
r = await admin('POST', '/v1/admin/settings/onewallet/reload', { body: {} });
check('POST /v1/admin/settings/onewallet/reload', r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
r = await admin('GET', '/v1/admin/balance');
check('GET /v1/admin/balance (no One Wallet float → honest 503, UI shows unavailable)', r.status === 200 ? 'available_minor' in r.json : r.status === 503, `${r.status} ${errMsg(r)}`);
r = await admin('POST', '/v1/admin/settings/onewallet/test', { body: {} });
check('POST /v1/admin/settings/onewallet/test (fake key → not ok)', r.status !== 200 || r.json.ok === false, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
r = await anon('POST', '/v1/payment_intents', {
  body: { amount: 5000, currency: 'GHS', reference: `wiring-owfake-${Date.now()}`, method: 'mobile_money', network: 'MTN', customer: { phone: '0244555002' } },
  headers: { authorization: `Bearer ${dashSecret}`, 'idempotency-key': randomBytes(8).toString('hex') },
});
check('POST /v1/payment_intents (onewallet fake key, deferred initiation)', [200, 201].includes(r.status) && r.json.id, `${r.status} ${errMsg(r)}`);
const owIntent = r.json;
if (owIntent?.id && owIntent?.client_secret) {
  r = await anon('POST', `/v1/checkout/${owIntent.id}/prepare?cs=${encodeURIComponent(owIntent.client_secret)}`, { body: { phone: '0244555002', network: 'MTN' } });
  check('POST /v1/checkout/:id/prepare (fake key verify fails open, account_name null)', r.status === 201 && r.json.account_name === null, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await anon('POST', `/v1/checkout/${owIntent.id}/momo?cs=${encodeURIComponent(owIntent.client_secret)}`, { body: { phone: '0244555002', network: 'MTN' } });
  check('POST /v1/checkout/:id/momo (fake onewallet key → provider error verbatim, no fake prompt)', r.status >= 400, `${r.status} ${errMsg(r)}`);
  r = await anon('POST', `/v1/checkout/${owIntent.id}/validate?cs=${encodeURIComponent(owIntent.client_secret)}`, { body: { otp: '123456' } });
  check('POST /v1/checkout/:id/validate (no OTP step reached → honest error)', r.status >= 400, `${r.status} ${errMsg(r)}`);
}
r = await admin('PATCH', '/v1/admin/settings', { body: { active_gateway: 'onewallet' } });
check('PATCH /v1/admin/settings (onewallet only)', r.status === 200, r.status);

/* ---------- refunds public surface (invalid refs, honest errors) ---------- */
r = await anon('POST', '/v1/refunds/request', { body: { provider_ref: 'nope', phone: '0244123456' } });
check('POST /v1/refunds/request (unknown ref)', r.status >= 400, `${r.status} ${errMsg(r)}`);
r = await anon('GET', '/v1/refunds/status/rfd_nope');
check('GET /v1/refunds/status/:id (unknown)', r.status >= 400, `${r.status} ${errMsg(r)}`);

/* ---------- payment link deactivate ---------- */
r = await merch2('PATCH', `/v1/me/payment_links/${link.id}`, { body: { is_active: true } });
check('PATCH /v1/me/payment_links/:id', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await merch2('DELETE', `/v1/me/payment_links/${link.id}`);
check('DELETE /v1/me/payment_links/:id', r.status === 200, `${r.status} ${errMsg(r)}`);

/* ---------- ingress: unsigned rejected, signed accepted once ---------- */
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const cache = new owKeys.OneWalletWebhookKeyCache({ initialKeys: { 'kid-wiring': pem } });
const enqueued = [];
const { server: ingress } = ingressPkg.createIngressServer({
  port: 0,
  queue: { async enqueue(_q, _n, _p, opts) { enqueued.push(opts); return { enqueued: true }; } },
  callbackTokens: {},
  callbackVerifiers: { onewallet: owKeys.createOneWalletWebhookVerifier({ cache }) },
  log,
});
await new Promise((res) => ingress.listen(0, '127.0.0.1', res));
const ibase = `http://127.0.0.1:${ingress.address().port}`;
const evtBody = JSON.stringify({ id: 'evt_wiring', type: 'payment_intent.succeeded', data: { intent_id: 'pi_x', reference: 'r1', amount: 5150 } });
let ir = await fetch(`${ibase}/provider/onewallet/callback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: evtBody });
check('POST ingress /provider/onewallet/callback (unsigned → 401)', ir.status === 401 && enqueued.length === 0, ir.status);
const ts = String(Math.floor(Date.now() / 1000));
const sig = cryptoSign(null, Buffer.from(`${ts}.evt_wiring.${evtBody}`, 'utf8'), privateKey).toString('base64url');
const signedHeaders = { 'content-type': 'application/json', 'x-onewallet-timestamp': ts, 'x-onewallet-event-id': 'evt_wiring', 'x-onewallet-signature': `kid=kid-wiring,v1=${sig}` };
ir = await fetch(`${ibase}/provider/onewallet/callback`, { method: 'POST', headers: signedHeaders, body: evtBody });
check('POST ingress /provider/onewallet/callback (signed → 200, enqueued)', ir.status === 200 && enqueued.length === 1, `${ir.status} dedupe=${enqueued[0]?.dedupeKey}`);
ir = await fetch(`${ibase}/health`);
check('GET ingress /health', ir.status === 200, ir.status);
ingress.close();


/* ---------- admin + settlements remaining surfaces ---------- */
r = await admin('GET', '/v1/admin/merchants');
check('GET /v1/admin/merchants (approved listed)', r.status === 200 && r.json.data.some((m) => m.publicId === merchantPublicId), `n=${r.json?.data?.length}`);
r = await admin('PATCH', `/v1/admin/merchants/${merchantPublicId}/fees`, { body: { fee_bps: 300, reserve_bps: 0 } });
check('PATCH /v1/admin/merchants/:id/fees', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await admin('PATCH', '/v1/admin/settings', { body: { withdrawals_enabled: true, payouts_enabled: true } });
check('PATCH /v1/admin/settings (toggles)', r.status === 200, `${r.status} ${errMsg(r)}`);
r = await admin('POST', '/v1/admin/withdraw', { body: { amount_minor: 0, account: '0244123456', network: 'MTN' }, headers: { 'idempotency-key': randomBytes(8).toString('hex') } });
check('POST /v1/admin/withdraw (invalid amount refused, no money)', r.status >= 400, `${r.status} ${errMsg(r)}`);
r = await merch2('POST', '/v1/me/payout-account/move', { body: { amount_minor: 1000, currency: 'GHS' } });
check('POST /v1/me/payout-account/move (from credited balance)', [200, 201].includes(r.status) && r.json.net_minor > 0, `${r.status} ${JSON.stringify(r.json).slice(0, 140)} ${errMsg(r)}`);
r = await merch2('GET', '/v1/me/payout-account/moves');
check('GET /v1/me/payout-account/moves (move listed)', r.status === 200 && r.json.moves.length >= 1, `n=${r.json?.moves?.length}`);
r = await merch2('POST', '/v1/me/payout-account/disburse', { body: { amount_minor: 99999999, account: '0244123456', account_name: 'Ama', network: 'MTN' } });
check('POST /v1/me/payout-account/disburse (over balance refused)', r.status >= 400, `${r.status} ${errMsg(r)}`);
r = await merch2('POST', '/v1/me/alerts/read', { body: {} });
check('POST /v1/me/alerts/read', r.status === 200, r.status);

/* ---------- logout ---------- */
r = await merch2('POST', '/v1/auth/logout', { body: {} });
check('POST /v1/auth/logout', r.status === 200, r.status);
r = await merch2('GET', '/v1/me');
check('GET /v1/me after logout → 401', r.status === 401, r.status);
r = await admin('POST', '/v1/admin/auth/logout', { body: {} });
check('POST /v1/admin/auth/logout', r.status === 200, r.status);

server.close();
await pg.close();
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? ` — FAILED: ${failed.map((f) => f.name).join(' | ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
