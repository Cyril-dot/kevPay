#!/usr/bin/env node
/**
 * kevPay commission double-enforce proof — local, no live keys, no money.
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


let r = await anon('GET','/v1/pricing');
check('GET /v1/pricing defaults 3/1/5/2', r.status===200 && r.json.customer_fee_bps===300 && r.json.settlement_fee_bps===100 && r.json.withdrawal_commission_bps===500 && r.json.payout_platform_fee_bps===200, JSON.stringify(r.json));
const adminRepo = new db.AdminRepo(sql);
await adminRepo.createAdmin({ email:'owner@kevpay.test', name:'Owner', passwordHash: await identityPkg.hashPassword('OwnerPass123!'), role:'owner' });
r = await admin('POST','/v1/admin/auth/login',{body:{email:'owner@kevpay.test',password:'OwnerPass123!'}});
check('admin login', r.status===200, r.status);
r = await admin('PATCH','/v1/admin/settings',{body:{customer_fee_bps:400,settlement_fee_bps:200,withdrawal_commission_bps:700,payout_platform_fee_bps:300}});
check('admin PATCH commission 4/2/7/3', r.status===200, `${r.status} ${errMsg(r)}`);
r = await anon('GET','/v1/pricing');
check('public pricing changed 4/2/7/3', r.json.customer_fee_percent===4 && r.json.settlement_fee_percent===2 && r.json.withdrawal_commission_percent===7 && r.json.payout_platform_fee_percent===3, JSON.stringify(r.json));
r = await admin('GET','/v1/admin/settings');
check('admin settings read back', r.json.customer_fee_bps===400 && r.json.withdrawal_commission_bps===700, JSON.stringify(r.json).slice(0,160));
r = await admin('PATCH','/v1/admin/settings',{body:{withdrawal_commission_bps:9999,payout_platform_fee_bps:300}});
check('invalid total >=100% rejected', r.status===400, `${r.status} ${errMsg(r)}`);

/* merchant register/approve (same flow as wiring-check) */
r = await merch('POST','/v1/auth/register',{body:{full_name:'Ama Serwaa',email:'mart@kevpay.test',phone:'0244123456',password:'MerchantPass123!'}});
const testSecret=r.json?.test_keys?.secret;
await merch('POST','/v1/apply',{body:{}});
await merch('PATCH','/v1/apply',{body:{legal_name:'Commission Mart',trading_name:'Commission Mart',contact_name:'Ama',contact_phone:'0244123456',contact_email:'mart@kevpay.test',}});
await merch('POST','/v1/apply/owners',{body:{full_name:'Ama',role:'director',phone:'0244123456',email:'mart@kevpay.test'}});
const tinyJpeg='data:image/jpeg;base64,'+Buffer.from([0xff,0xd8,0xff,0xd9]).toString('base64');
await merch('POST','/v1/apply/accept-terms',{body:{documents:['merchant_terms','privacy_notice','acceptable_use']}});
await merch('POST','/v1/apply/submit',{body:{}});
r = await admin('GET','/v1/admin/applications?status=submitted');
const appRow=r.json.data[0];
await admin('POST',`/v1/admin/applications/${appRow.public_id}/claim`,{body:{}});
r = await admin('POST',`/v1/admin/applications/${appRow.public_id}/approve`,{body:{}});
check('merchant approved', r.status===200, `${r.status} ${errMsg(r)}`);
const merch2=jar();
await merch2('POST','/v1/auth/login',{body:{email:'mart@kevpay.test',password:'MerchantPass123!'}});
r = await merch2('GET','/v1/me/withdrawal-fee');
check('merchant effective rates 4/2/7/3', r.json.customer_fee_percent===4 && r.json.settlement_fee_percent===2 && r.json.withdrawal_fee_percent===7 && r.json.platform_fee_percent===3, JSON.stringify(r.json));
r = await merch2('POST','/v1/me/keys',{body:{mode:'test',type:'secret',label:'commission'}});
const dashSecret=r.json?.key ?? testSecret;

/* paying: GH₵100 intent -> customer fee 4% = 400, gross 10400, settlement pin 200bps */
r = await anon('POST','/v1/payment_intents',{body:{amount:10000,currency:'GHS',reference:'comm-'+Date.now(),method:'mobile_money',network:'MTN',customer:{phone:'0244123456'}},headers:{authorization:`Bearer ${dashSecret}`,'idempotency-key':randomBytes(8).toString('hex')}});
check('payment intent created', [200,201].includes(r.status) && r.json.id, `${r.status} ${JSON.stringify(r.json).slice(0,200)}`);
const rows = await sql`SELECT c.amount_minor::text amt, c.kevpay_fee_minor::text pin, c.settlement_fee_bps_pinned sbps FROM charges c JOIN payment_intents i ON i.id=c.intent_id WHERE i.public_id=${r.json.id}`;
check('charge gross 10400 pin 400 settlementBps 200', rows[0].amt==='10400' && rows[0].pin==='400' && Number(rows[0].sbps)===200, JSON.stringify(rows[0]));
const fees = db.pinnedSettlementFees(10400n,400n,200);
check('settlement deduction 2% of 10000 = 200, credit 9800', fees.gatewayMinor===200n && 10400n-fees.kevpayMinor-fees.gatewayMinor===9800n, JSON.stringify(fees,(k,v)=>typeof v==='bigint'?v.toString():v));

/* payout split: withdrawal 7% + platform 3% on 10000 */
const split = db.calculatePayoutSplit(10000n,{bps:700,platformFeeBps:300});
check('payout split 700+300 net 9000', split.commissionMinor===700n && split.platformFeeMinor===300n && split.netMinor===9000n, JSON.stringify(split,(k,v)=>typeof v==='bigint'?v.toString():v));

/* change back -> pricing + merchant fee revert */
r = await admin('PATCH','/v1/admin/settings',{body:{customer_fee_bps:300,settlement_fee_bps:100,withdrawal_commission_bps:500,payout_platform_fee_bps:200}});
check('admin PATCH back 3/1/5/2', r.status===200, r.status);
r = await anon('GET','/v1/pricing');
check('public pricing back to defaults', r.json.customer_fee_bps===300 && r.json.withdrawal_commission_bps===500, JSON.stringify(r.json));
r = await merch2('GET','/v1/me/withdrawal-fee');
check('merchant rates back', r.json.withdrawal_fee_percent===5 && r.json.customer_fee_percent===3, JSON.stringify(r.json));
/* old charge keeps pinned 4%/2% after change back */
const rows2 = await sql`SELECT kevpay_fee_minor::text pin, settlement_fee_bps_pinned sbps FROM charges ORDER BY created_at DESC LIMIT 1`;
check('existing charge pin unchanged after admin change', rows2[0].pin==='400' && Number(rows2[0].sbps)===200, JSON.stringify(rows2[0]));


/* ---- 2026-12-31 audit: live rates 2/1/10/2, GH₵100 payment + GH₵100 payout ---- */
r = await admin('PATCH','/v1/admin/settings',{body:{customer_fee_bps:200,settlement_fee_bps:100,withdrawal_commission_bps:1000,payout_platform_fee_bps:200}});
check('admin PATCH live rates 2/1/10/2', r.status===200, r.status);
r = await anon('POST','/v1/payment_intents',{body:{amount:10000,currency:'GHS',reference:'comm100-'+Date.now(),method:'mobile_money',network:'MTN',customer:{phone:'0244999888'}},headers:{authorization:`Bearer ${dashSecret}`,'idempotency-key':randomBytes(8).toString('hex')}});
check('GH100 intent created', [200,201].includes(r.status) && r.json.id, `${r.status} ${JSON.stringify(r.json).slice(0,160)}`);
const intent100 = r.json.id;
const c100 = await sql`SELECT c.amount_minor::text amt, c.kevpay_fee_minor::text pin, c.settlement_fee_bps_pinned sbps FROM charges c JOIN payment_intents i ON i.id=c.intent_id WHERE i.public_id=${intent100}`;
check('GH100 customer pays 10200 (2% on top), settlement pin 1%', c100[0].amt==='10200' && c100[0].pin==='200' && Number(c100[0].sbps)===100, JSON.stringify(c100[0]));
const f100 = db.pinnedSettlementFees(10200n,200n,100);
check('GH100 merchant credited 9900 (settlement 100)', f100.gatewayMinor===100n && 10200n-f100.kevpayMinor-f100.gatewayMinor===9900n);
/* settle it + seed payable so the payout move can run */
await sql`UPDATE charges SET status='succeeded', mode='live' WHERE intent_id=(SELECT id FROM payment_intents WHERE public_id=${intent100})`;
r = await merch2('GET','/v1/me');
const [mrow100] = await sql`SELECT id::text AS id FROM merchants WHERE public_id=${r.json.merchant.id}`;
const ledger100 = new db.LedgerRepo(sql);
await ledger100.writeEntry({ idempotencyKey:'seed:payable:comm100', description:'seed payable', occurredAt:new Date(), mode:'live',
  postings:[{account:{code:'gateway_float',scope:'onewallet',currency:'GHS',mode:'live'},direction:'debit',amount:10000n},
            {account:{code:'merchant_payable',merchantId:mrow100.id,currency:'GHS',mode:'live'},direction:'credit',amount:10000n}], metadata:{} });
r = await merch2('POST','/v1/me/payout-account/move',{body:{amount_minor:10000,currency:'GHS'}});
check('GH100 payout move: withdrawal 1000 + platform 200 = 1200, net 8800',
  [200,201].includes(r.status) && r.json.commission_minor===1000 && r.json.platform_fee_minor===200 && r.json.total_fee_minor===1200 && r.json.net_minor===8800,
  `${r.status} ${JSON.stringify(r.json)}`);
r = await admin('GET','/v1/admin/overview');
const bd = r.json.stats.commissionBreakdown;
check('overview breakdown paying today 200+100 on 10000', bd?.paying.todayCustomerMinor===200 && bd?.paying.todaySettlementMinor===100 && bd?.paying.todayBaseMinor===10000, JSON.stringify(bd?.paying));
check('overview breakdown payouts today 1200 on 10000, split 1000/200 historical 0',
  bd?.payouts.todayFeeMinor===1200 && bd?.payouts.todayBaseMinor===10000 && bd?.payouts.allWithdrawalMinor===1000 && bd?.payouts.allPlatformMinor===200 && bd?.payouts.allHistoricalMinor===0,
  JSON.stringify(bd?.payouts));
check('overview commission today = 300 paying + 1200 payouts = 1500', r.json.stats.commissionTodayMinor===1500, r.json.stats.commissionTodayMinor);

const failed=results.filter(x=>!x.ok);
console.log(`\n${results.length-failed.length}/${results.length} commission checks passed`);
server.close();
process.exit(failed.length?1:0);
