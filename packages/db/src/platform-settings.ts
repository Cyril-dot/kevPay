/**
 * Platform settings — withdrawals/payouts pause switches.
 *
 * kevPay has exactly one gateway: One Wallet. There is no
 * active-gateway toggle anymore; getActiveGateway() always
 * answers 'onewallet' so any saved legacy value heals
 * automatically with no SQL, and resolveGatewayKey() always
 * routes to One Wallet (internal 'mock' test double excepted).
 * Unconfigured/disabled One Wallet answers honest 503s —
 * never a substituted rail.
 */

import type { NeonQueryFunction } from '@neondatabase/serverless';

export type GatewayKey = 'onewallet';

type Sql = NeonQueryFunction<false, false>;

/**
 * Always 'onewallet' — the only gateway. Any saved legacy
 * active_gateway value heals to One Wallet with no SQL.
 */
export async function getActiveGateway(_sql: Sql): Promise<GatewayKey> {
  return 'onewallet';
}

/**
 * The withdrawals pause (migration 017), read the fail-soft way: true ONLY when a settings row exists AND
 * withdrawals_enabled is false. A missing row, a missing column
 * (pre-migration 017) or any read error means NOT paused — exactly
 * the rule the merchant API's withdrawalsPaused() helper uses, so
 * the console toggle and the request gates can never disagree about
 * whether new withdrawals are paused.
 *
 * Since migration 028 this switch gates REQUESTS only (move /
 * disburse / automated queueing). It no longer gates the dispatcher
 * — sending approved payouts is the payouts switch below, so the
 * two can be opened and closed independently.
 */
export async function withdrawalsPaused(sql: Sql): Promise<boolean> {
  try {
    const rows = (await sql`
      SELECT withdrawals_enabled FROM platform_settings LIMIT 1
    `) as unknown as Array<{ withdrawals_enabled: boolean }>;
    const row = rows[0];
    return row ? row.withdrawals_enabled === false : false;
  } catch {
    return false;
  }
}

/**
 * The payouts pause (migration 028), read the same fail-soft way:
 * true ONLY when a settings row exists AND payouts_enabled is false.
 * A missing row, a missing column (pre-migration 028) or any read
 * error means NOT paused — sending stays open by default, never
 * paused by accident.
 *
 * Owner order, 2026-10-27: the dispatcher reads this before every
 * send, so an approved payout waits out a payouts pause instead of
 * going out on the next sweep or the in-request instant dispatch.
 * Paused payouts are NOT failed and NOT deferred: they stay
 * approved and due, and the first sweep after the pause lifts sends
 * them normally. This switch is independent of withdrawals: payouts
 * can be open while withdrawals are paused (the approved queue
 * drains, no new requests come in), and vice versa.
 */
export async function payoutsPaused(sql: Sql): Promise<boolean> {
  try {
    const rows = (await sql`
      SELECT payouts_enabled FROM platform_settings LIMIT 1
    `) as unknown as Array<{ payouts_enabled: boolean }>;
    const row = rows[0];
    return row ? row.payouts_enabled === false : false;
  } catch {
    return false;
  }
}

/**
 * The routing rule as a pure function, so every seam (charge
 * creation, payout dispatch, refund send, admin reporting) resolves
 * the same way and the rule is unit-testable without a database.
 */
export function resolveGatewayKey(input: {
  pin?: string | null;
  activeGateway?: string | null;
  isRegistered: (key: string) => boolean;
  defaultKey: string;
}): string {
  // Internal test double: recorded pin, or a test harness whose
  // default is mock with no One Wallet registered. Production
  // default is always 'onewallet', so this never routes live money.
  if (input.pin === 'mock') return 'mock';
  if ((input.defaultKey === 'mock' || input.activeGateway === 'mock') && input.isRegistered('mock') && !input.isRegistered('onewallet')) return 'mock';
  return 'onewallet';
}

/* ------------------------------------------------------------------ *
 * Provider send fees
 * ------------------------------------------------------------------ */

/** One Wallet carries no platform send-fee pass-through: 0 bps. */
export function sendFeeBpsForProvider(_providerKey: string): number {
  return 0;
}

/** The send fee in minor units — always zero on the only rail. */
export function providerSendFeeMinor(_sentMinor: bigint, _providerKey: string): bigint {
  return 0n;
}

/* ------------------------------------------------------------------ *
 * Admin-variable commission (owner order 2026-12-29)
 * Paying side: customerFeeBps (on top, customer pays) +
 * settlementFeeBps (deducted from merchant at settlement).
 * Payout side: withdrawalCommissionBps (global default; per-merchant
 * override/request still wins) + payoutPlatformFeeBps.
 * Read FRESH from DB on every transaction — no cache. Defaults are
 * seed/fallback only (pre-migration or unreadable settings row).
 * ------------------------------------------------------------------ */
export interface CommissionSettings {
  customerFeeBps: number;
  settlementFeeBps: number;
  withdrawalCommissionBps: number;
  payoutPlatformFeeBps: number;
}
export const DEFAULT_COMMISSION: CommissionSettings = {
  customerFeeBps: 300,
  settlementFeeBps: 100,
  withdrawalCommissionBps: 500,
  payoutPlatformFeeBps: 200,
};
const validBps = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 10_000 ? n : fallback;
};
export async function getCommissionSettings(sql: Sql): Promise<CommissionSettings> {
  try {
    const rows = (await sql`
      SELECT customer_fee_bps, settlement_fee_bps, withdrawal_commission_bps, payout_platform_fee_bps
      FROM platform_settings LIMIT 1
    `) as unknown as Array<Record<string, unknown>>;
    const r = rows[0];
    if (!r) return { ...DEFAULT_COMMISSION };
    return {
      customerFeeBps: validBps(r.customer_fee_bps, DEFAULT_COMMISSION.customerFeeBps),
      settlementFeeBps: validBps(r.settlement_fee_bps, DEFAULT_COMMISSION.settlementFeeBps),
      withdrawalCommissionBps: validBps(r.withdrawal_commission_bps, DEFAULT_COMMISSION.withdrawalCommissionBps),
      payoutPlatformFeeBps: validBps(r.payout_platform_fee_bps, DEFAULT_COMMISSION.payoutPlatformFeeBps),
    };
  } catch {
    return { ...DEFAULT_COMMISSION };
  }
}
