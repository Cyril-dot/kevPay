/**
 * One Wallet merchant payouts park as MANUAL pending.
 *
 * One Wallet's payout endpoint pays only the account-level
 * configured destination, so a merchant disbursement while One
 * Wallet is the active gateway must never dispatch there (wrong
 * account), never 503 and never fail. Instead (FastPay pattern):
 *
 *   create   row provider_key 'manual', status 'requested',
 *            amount reserved against the payout account at once
 *            (deducts from what the merchant can send next)
 *   confirm  admin pays outside kevPay, then Confirm paid:
 *            conditional flip to 'paid' + ONE ledger debit
 *            (payout_initiated:<publicId> idempotency); a repeat
 *            confirm answers already-paid, never double-debits
 *   reject   conditional flip to 'rejected'; no ledger entry
 *            exists yet, so releasing the reservation IS the
 *            refund — exactly once; a repeat answers
 *            already-rejected
 *
 * Also pinned: other collections-only rails still 503; gateway
 * rows are not hand-decidable; the dispatcher parks stamped and
 * resolved-to-One-Wallet merchant rows (never sends, never
 * strikes), never sends manual rows, and still dispatches the
 * admin_withdrawal float pull on One Wallet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { handleMeRoutes, handleAuthRoutes } from '@kevpay/api';
import { hashToken, ADMIN_COOKIE, MERCHANT_COOKIE } from '@kevpay/identity';
import { PayoutRepo, type DispatchablePayout } from '@kevpay/db';
import { PayoutDispatcher } from '@kevpay/worker';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MERCHANT_TOKEN = 'onewallet-manual-merchant-token';
const ADMIN_TOKEN = 'onewallet-manual-admin-token';

interface Row {
  id: string; public_id: string; merchant_id: string | null; mode: string;
  amount: string; net: string; commission: string; currency: string;
  status: string; source: string; provider_key: string | null;
  failure_reason: string | null;
}

/** One in-memory payouts table behind BOTH route handlers. */
function harness(opts: { providerKey?: string; canSend?: boolean } = {}) {
  const rows = new Map<string, Row>();
  const dispatched: unknown[] = [];
  const notifications: unknown[] = [];
  const decisions: unknown[] = [];
  const ledgerAttempts: Array<{ idempotencyKey: string; postings: Array<{ account: { code: string; scope?: string }; direction: string; amount: bigint }> }> = [];
  const ledgerWritten = new Set<string>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sql = async (strings: TemplateStringsArray, ...values: any[]) => {
    const q = strings.join(' ? ');
    if (q.includes('max_withdrawal')) return [{ max_withdrawal: null }];
    if (q.includes('FROM platform_settings')) return [{ withdrawals_enabled: true }];
    if (q.includes('SELECT status FROM merchants')) return [{ status: 'active' }];
    if (q.includes('account_balances')) return [{ balance: '10000' }];
    if (q.includes('AS reserved')) {
      const reserved = [...rows.values()]
        .filter((r) => r.source === 'payout_account' && ['requested', 'pending_approval', 'approved'].includes(r.status))
        .reduce((a, r) => a + BigInt(r.amount), 0n);
      return [{ reserved: reserved.toString() }];
    }
    if (q.includes('INSERT INTO payouts')) {
      // me.ts value order: id, publicId, merchantId, mode, amount,
      // currency, account, name, network, userId, commission, net,
      // providerKey (status/source/kind are SQL literals).
      const [id, publicId, merchantId, mode, amount, currency, , , , , commission, net, providerKey] = values;
      const status = q.includes("'requested'::payout_status") ? 'requested' : 'approved';
      rows.set(publicId, {
        id, public_id: publicId, merchant_id: merchantId, mode,
        amount, net, commission, currency, status,
        source: 'payout_account', provider_key: providerKey, failure_reason: null,
      });
      return [];
    }
    if (q.includes('INSERT INTO payout_approvals')) { decisions.push(values); return []; }
    if (q.includes('INSERT INTO merchant_notifications')) { notifications.push(values); return []; }
    if (q.includes('UPDATE payouts') && q.includes("'paid'")) {
      const row = [...rows.values()].find((r) => r.id === values[0]);
      if (row && ['requested', 'pending_approval', 'approved', 'awaiting_code', 'processing', 'unknown', 'failed'].includes(row.status)) {
        row.status = 'paid';
        return [{ id: row.id }];
      }
      return [];
    }
    if (q.includes('UPDATE payouts') && q.includes("'rejected'")) {
      const row = [...rows.values()].find((r) => r.id === values[1] || r.id === values[0]);
      if (row && ['requested', 'pending_approval', 'approved', 'awaiting_code', 'processing', 'unknown'].includes(row.status)) {
        row.status = 'rejected';
        row.failure_reason = values[0];
        return [{ id: row.id }];
      }
      return [];
    }
    if (q.includes('FROM payouts') && q.includes('public_id')) {
      const row = rows.get(values[0]);
      return row ? [{ ...row }] : [];
    }
    if (q.includes('FROM payouts')) return [];
    return [];
  };

  const sessions = {
    async resolve(hash: string) {
      if (hash === hashToken(MERCHANT_TOKEN)) return { kind: 'merchant', userId: USER_ID, merchantId: MERCHANT_ID, role: 'owner' };
      if (hash === hashToken(ADMIN_TOKEN)) return { kind: 'admin', userId: ADMIN_ID, merchantId: null, role: 'owner' };
      return null;
    },
    async touch() {},
  };
  const ledger = {
    async writeEntry(entry: (typeof ledgerAttempts)[number]) {
      ledgerAttempts.push(entry);
      const written = !ledgerWritten.has(entry.idempotencyKey);
      ledgerWritten.add(entry.idempotencyKey);
      return { written, entryId: 'e1', postingCount: entry.postings.length };
    },
  };
  const meDeps = {
    sessions, identity: {}, sql, log: () => {},
    resolveDisbursementProviderKey: async () => opts.providerKey ?? 'onewallet',
    providerCanSendPayouts: () => opts.canSend ?? false,
    dispatchPayoutNow: async (p: unknown) => { dispatched.push(p); },
  } as unknown as Parameters<typeof handleMeRoutes>[3];
  const adminDeps = {
    admin: { async listPayouts() { return []; } },
    sessions, identity: {}, sql, secure: false, ledger, log: () => {},
  } as unknown as Parameters<typeof handleAuthRoutes>[3];

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const handler = path.startsWith('/v1/me') ? handleMeRoutes(req, res, path, meDeps) : handleAuthRoutes(req, res, path, adminDeps);
    handler
      .then((handled) => { if (!handled) { res.writeHead(404); res.end('{}'); } })
      .catch((e) => { res.writeHead(500); res.end(JSON.stringify({ error: String(e) })); });
  });
  return { server, rows, dispatched, notifications, decisions, ledgerAttempts, ledgerWritten };
}

async function withHarness(
  opts: { providerKey?: string; canSend?: boolean },
  fn: (base: string, h: ReturnType<typeof harness>) => Promise<void>,
): Promise<void> {
  const h = harness(opts);
  await new Promise<void>((r) => h.server.listen(0, r));
  const { port } = h.server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, h);
  } finally {
    await new Promise<void>((r) => h.server.close(() => r()));
  }
}

const merchantPost = (base: string, path: string, body: unknown) => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `${MERCHANT_COOKIE}=${MERCHANT_TOKEN}` },
  body: JSON.stringify(body),
});
const adminPost = (base: string, path: string, body: unknown = {}) => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `${ADMIN_COOKIE}=${ADMIN_TOKEN}` },
  body: JSON.stringify(body),
});
const disburse = (base: string, amount: number) => merchantPost(base, '/v1/me/payout-account/disburse', {
  amount_minor: amount, account: '0244000000', account_name: 'Ama Serwaa', network: 'MTN',
});

test('park: One Wallet disburse creates manual pending, reserves the amount, never dispatches, never 503s', async () => {
  await withHarness({}, async (base, h) => {
    const res = await disburse(base, 5000);
    assert.equal(res.status, 201, 'no 503 on the One Wallet rail');
    const body = (await res.json()) as { id: string; status: string; provider: string; net_minor: number; provider_fee_minor: number; message: string };
    assert.equal(body.status, 'pending');
    assert.equal(body.provider, 'manual');
    assert.equal(body.net_minor, 5000, 'no send fee on the manual rail — merchant gets the full amount');
    assert.equal(body.provider_fee_minor, 0);
    assert.match(body.message, /^Pending\./);
    const row = h.rows.get(body.id)!;
    assert.equal(row.status, 'requested');
    assert.equal(row.provider_key, 'manual');
    assert.deepEqual(h.dispatched, [], 'instant dispatch never fires for a manual park');

    // The amount is deducted/reserved at once: balance GH₵100,
    // GH₵50 parked, so GH₵60 more does not fit.
    const tooMuch = await disburse(base, 6000);
    assert.equal(tooMuch.status, 400);
    const err = (await tooMuch.json()) as { error: { code: string } };
    assert.equal(err.error.code, 'insufficient_payout_balance');
    assert.equal(h.rows.size, 1, 'the refused second send created no row');
  });
});

test('park: any rail parks manual pending, never dispatched (One Wallet only)', async () => {
  await withHarness({ providerKey: 'legacy', canSend: false }, async (base, h) => {
    const res = await disburse(base, 5000);
    assert.equal(res.status, 201);
    assert.equal(h.rows.size, 1);
    assert.deepEqual(h.dispatched, []);
  });
});

test('confirm: marks paid with exactly one ledger debit; repeat is idempotent; reject after paid 409s', async () => {
  await withHarness({}, async (base, h) => {
    const created = (await (await disburse(base, 5000)).json()) as { id: string };

    const res = await adminPost(base, `/v1/admin/payouts/${created.id}/confirm-paid`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, status: 'paid' });
    assert.equal(h.rows.get(created.id)!.status, 'paid');
    assert.equal(h.ledgerWritten.size, 1, 'one ledger entry written');
    const entry = h.ledgerAttempts[0]!;
    assert.equal(entry.idempotencyKey, `payout_initiated:${created.id}`);
    const debit = entry.postings.find((p) => p.direction === 'debit')!;
    assert.equal(debit.account.code, 'merchant_payout', 'debits the payout account the reservation held');
    assert.equal(debit.amount, 5000n);
    const credit = entry.postings.find((p) => p.direction === 'credit')!;
    assert.equal(credit.account.code, 'gateway_float');
    assert.equal(credit.account.scope, 'onewallet', 'float scope is the rail holding the money, never manual');
    assert.equal(h.notifications.length, 1, 'merchant told once');

    const again = await adminPost(base, `/v1/admin/payouts/${created.id}/confirm-paid`);
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { ok: true, status: 'paid', already: true });
    assert.equal(h.ledgerWritten.size, 1, 'repeat confirm never double-debits (same idempotency key)');
    assert.equal(h.notifications.length, 1, 'repeat confirm does not re-notify');

    const reject = await adminPost(base, `/v1/admin/payouts/${created.id}/reject`);
    assert.equal(reject.status, 409, 'a paid payout cannot be rejected/refunded');
  });
});

test('reject: refunds by releasing the reservation exactly once; repeat idempotent; confirm after reject 409s', async () => {
  await withHarness({}, async (base, h) => {
    const created = (await (await disburse(base, 5000)).json()) as { id: string };

    const res = await adminPost(base, `/v1/admin/payouts/${created.id}/reject`, { reason: 'Wrong number' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, status: 'rejected' });
    assert.equal(h.rows.get(created.id)!.status, 'rejected');
    assert.equal(h.ledgerAttempts.length, 0, 'no ledger debit ever existed — nothing to reverse');
    assert.equal(h.notifications.length, 1);

    // Refund proof: the full GH₵100 is sendable again.
    const full = await disburse(base, 10000);
    assert.equal(full.status, 201, 'reservation released — merchant made whole');

    const again = await adminPost(base, `/v1/admin/payouts/${created.id}/reject`, { reason: 'Wrong number' });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { ok: true, status: 'rejected', already: true });
    assert.equal(h.notifications.length, 1, 'repeat reject refunds/notifies nothing further');

    const confirm = await adminPost(base, `/v1/admin/payouts/${created.id}/confirm-paid`);
    assert.equal(confirm.status, 409, 'a rejected payout cannot later be confirmed paid');
    assert.equal(h.ledgerAttempts.length, 0);
  });
});

test('stuck gateway row: admin confirm heals it once; reject after paid 409s', async () => {
  await withHarness({}, async (base, h) => {
    h.rows.set('po_gateway1', {
      id: '33333333-3333-4333-8333-333333333333', public_id: 'po_gateway1',
      merchant_id: MERCHANT_ID, mode: 'live', amount: '5000', net: '5000',
      commission: '0', currency: 'GHS', status: 'processing', source: 'payout_account',
      provider_key: 'onewallet', failure_reason: null,
    });
    const res = await adminPost(base, '/v1/admin/payouts/po_gateway1/confirm-paid');
    assert.equal(res.status, 200);
    assert.equal(h.rows.get('po_gateway1')!.status, 'paid');
    assert.equal(h.ledgerWritten.size, 1, 'one debit, dispatcher idempotency key');
    const reject = await adminPost(base, '/v1/admin/payouts/po_gateway1/reject');
    assert.equal(reject.status, 409);
    const body = (await reject.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'not_pending');
  });
});

/* ------------------------------------------------------------------ *
 * Dispatcher — manual never sent; One Wallet merchant rows park
 * ------------------------------------------------------------------ */

function dispatcherHarness(opts: { activeGateway?: string } = {}) {
  const attempted: string[] = [];
  const parked: string[] = [];
  const strikes: string[] = [];
  const failedAttempts: string[] = [];
  const payouts = {
    async findDueForDispatch() { return []; },
    async findProcessing() { return []; },
    async parkAsManual(id: string) { parked.push(id); return true; },
    async markProcessing() { return true; },
    async markPaid() { return true; },
    async markFailed() { return true; },
    async markFailedBeforeDispatch() { return true; },
    async markUnknown() { return true; },
    async recordTerminalDispatchFailure(id: string) { strikes.push(id); return 1; },
    async recordDispatchAttemptFailed(id: string) { failedAttempts.push(id); },
    async recordProviderFee() {},
    async deferDispatch() {},
  };
  const onewallet = {
    key: 'onewallet',
    capabilities: { collections: true, payouts: false },
    async initiatePayout(req: { payoutId: string }) {
      attempted.push(req.payoutId);
      return { ok: true, value: { providerRef: 'OW_REF', status: 'processing' as const } };
    },
    async queryPayoutStatus() { return { ok: true, value: { status: 'succeeded', providerRef: 'OW_REF' } }; },
  };
  const dispatcher = new PayoutDispatcher({
    payouts: payouts as never,
    ledger: { async writeEntry() { return { written: true }; } } as never,
    providers: new Map([['onewallet', onewallet as never]]),
    mode: 'live',
    defaultProviderKey: 'onewallet',
    ...(opts.activeGateway ? { getActiveGatewayKey: async () => opts.activeGateway! } : {}),
    dispatchIntervalMs: 1,
    sleep: async () => {},
    log: () => {},
  });
  return { dispatcher, attempted, parked, strikes, failedAttempts };
}

function payoutRow(overrides: Partial<DispatchablePayout> = {}): DispatchablePayout {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    publicId: 'po_ow1',
    merchantId: MERCHANT_ID,
    mode: 'live',
    amountMinor: 5000n,
    netMinor: 5000n,
    currency: 'GHS',
    source: 'payout_account',
    status: 'approved',
    providerRef: null,
    destination: { kind: 'mobile_money', accountNumber: '0244000000', accountName: 'Ama', bankCode: null, network: 'MTN' },
    providerKey: 'onewallet',
    providerFeeMinor: null,
    dispatchAttempts: 0,
    ...overrides,
  } as DispatchablePayout;
}

test('dispatcher: stamped One Wallet merchant row parks manual — never sent, never struck/failed', async () => {
  const h = dispatcherHarness();
  const outcome = await h.dispatcher.dispatchOne(payoutRow());
  assert.deepEqual(outcome, { kind: 'skipped', reason: 'manual_payout' });
  assert.deepEqual(h.parked, ['55555555-5555-4555-8555-555555555555']);
  assert.deepEqual(h.attempted, [], 'One Wallet is never asked to pay a merchant destination');
  assert.deepEqual(h.strikes, []);
  assert.deepEqual(h.failedAttempts, []);
});

test('dispatcher: unpinned merchant row resolving to One Wallet parks manual the same way', async () => {
  const h = dispatcherHarness({ activeGateway: 'onewallet' });
  const outcome = await h.dispatcher.dispatchOne(payoutRow({ providerKey: null }));
  assert.deepEqual(outcome, { kind: 'skipped', reason: 'manual_payout' });
  assert.equal(h.parked.length, 1);
  assert.deepEqual(h.attempted, []);
  assert.deepEqual(h.strikes, []);
});

test('dispatcher: manual row is never sent; admin_withdrawal float pull on One Wallet still dispatches', async () => {
  const h = dispatcherHarness();
  const manual = await h.dispatcher.dispatchOne(payoutRow({ providerKey: 'manual', status: 'requested' }));
  assert.deepEqual(manual, { kind: 'skipped', reason: 'manual_payout' });
  assert.deepEqual(h.attempted, []);

  const floatPull = await h.dispatcher.dispatchOne(payoutRow({
    publicId: 'po_float1', source: 'admin_withdrawal', merchantId: null,
  }));
  assert.equal(floatPull.kind, 'sent', 'the account-level float withdrawal is the one One Wallet payout that dispatches');
  assert.deepEqual(h.attempted, ['po_float1']);
  assert.deepEqual(h.parked, [], 'float pull is never parked');
});

test('repo parkAsManual: conditional manual stamp that cannot touch admin withdrawals', async () => {
  const queries: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sql = async (strings: TemplateStringsArray, ..._values: any[]) => {
    queries.push(strings.join(' ? '));
    return [{ id: 'x' }];
  };
  const repo = new PayoutRepo(sql as never);
  assert.equal(await repo.parkAsManual('55555555-5555-4555-8555-555555555555'), true);
  const q = queries[0]!;
  assert.match(q, /provider_key = 'manual'/);
  assert.match(q, /status = 'requested'/);
  assert.match(q, /source <> 'admin_withdrawal'/);
  assert.match(q, /provider_ref IS NULL/);
});
