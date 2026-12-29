"use client";

import { useEffect, useState } from "react";

/**
 * Live commission variables (owner order 2026-12-29): every rate
 * shown publicly comes from GET /v1/pricing — the admin-set values
 * in Admin Settings — fetched fresh (no-store) on mount. Defaults
 * below are fallback ONLY if the API is unreachable, so the page
 * never shows blank; they match the seed defaults.
 */
export interface Pricing {
  customerFeeBps: number;
  settlementFeeBps: number;
  withdrawalCommissionBps: number;
  payoutPlatformFeeBps: number;
  live: boolean;
}

export const DEFAULT_PRICING: Pricing = {
  customerFeeBps: 300,
  settlementFeeBps: 100,
  withdrawalCommissionBps: 500,
  payoutPlatformFeeBps: 200,
  live: false,
};

let cache: Promise<Pricing> | null = null;
export function fetchPricing(): Promise<Pricing> {
  if (!cache) {
    cache = fetch("/api/v1/pricing", { credentials: "omit", cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const b = await r.json();
        return {
          customerFeeBps: Number(b.customer_fee_bps ?? 300),
          settlementFeeBps: Number(b.settlement_fee_bps ?? 100),
          withdrawalCommissionBps: Number(b.withdrawal_commission_bps ?? 500),
          payoutPlatformFeeBps: Number(b.payout_platform_fee_bps ?? 200),
          live: true,
        } as Pricing;
      })
      .catch(() => ({ ...DEFAULT_PRICING }));
  }
  return cache;
}

export function usePricing(): Pricing {
  const [p, setP] = useState<Pricing>(DEFAULT_PRICING);
  useEffect(() => {
    let on = true;
    fetchPricing().then((v) => { if (on) setP(v); });
    return () => { on = false; };
  }, []);
  return p;
}

export const pct = (bps: number) =>
  `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

export function CustomerFeeRate() {
  return <>{pct(usePricing().customerFeeBps)}</>;
}
export function SettlementRate() {
  return <>{pct(usePricing().settlementFeeBps)}</>;
}
export function WithdrawalRate() {
  return <>{pct(usePricing().withdrawalCommissionBps)}</>;
}

/** GH₵1,000 example, computed from live rates. */
export function pricingExample(p: Pricing) {
  const collect = 1000;
  const balance = collect - (collect * p.settlementFeeBps) / 10000;
  const received = balance - (balance * p.withdrawalCommissionBps) / 10000;
  const fmt = (n: number) =>
    `GH₵${n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  return { collect: fmt(collect), balance: fmt(balance), received: fmt(received) };
}

export function SettlementCardText() {
  const p = usePricing();
  const ex = pricingExample(p);
  return <>Collect {ex.collect} and {ex.balance} lands in your balance.</>;
}
export function PricingExampleLine() {
  const p = usePricing();
  const ex = pricingExample(p);
  return (
    <>
      <li>Collect <strong className="type-display text-white">{ex.collect}</strong></li>
      <li aria-hidden="true" className="text-[#D92D20]">→</li>
      <li><strong className="type-display text-white">{ex.balance}</strong> in your balance</li>
      <li aria-hidden="true" className="text-[#D92D20]">→</li>
      <li>Withdraw, receive <strong className="type-display text-[#7ee2a8]">{ex.received}</strong></li>
    </>
  );
}
export function PricingFaqAnswer() {
  const p = usePricing();
  const ex = pricingExample(p);
  return (
    <>
      Nothing to set up. {pct(p.settlementFeeBps)} is taken at settlement — collect {ex.collect} and{" "}
      {ex.balance} lands in your balance — and {pct(p.withdrawalCommissionBps)} only when you withdraw
      to mobile money.
    </>
  );
}
