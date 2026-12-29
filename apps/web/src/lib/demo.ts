/**
 * Demo data for the dashboard, used ONLY on explicit ?demo=1. Nothing here is real money: the merchant,
 * the payments and the payouts are all made-up sample numbers
 * so the sample dashboard can be previewed on purpose. A failed
 * real load is an honest error — this file is never a fallback.
 *
 * Every figure is Ghana cedis. Daily rows are generated once
 * from a fixed seed, so the numbers are the same on every load
 * instead of reshuffling on each visit.
 */

import type { Me } from "@/components/dashboard/Shell";
import type { DailyRow, MethodRow, StatsResponse } from "@/components/dashboard/charts/series";

export interface DemoPayment {
  id: string; reference: string; amountMinor: string; currency: string; status: string;
  method: string; network: string | null; customer: string | null; createdAt: string;
}

export interface DemoPayout {
  id: string; amountMinor: string; commissionMinor: string; netMinor: string;
  currency: string; status: string; destination: string;
  requestedAt: string; completedAt: string | null; failureReason: string | null;
}

export const DEMO_ME: Me = {
  merchant: {
    id: "mch_demo_amas_mart",
    name: "Ama's Mart",
    status: "active",
    tradingName: "Ama's Mart",
    businessRegNumber: null,
    tin: null,
    country: "GH",
    reserveBps: 0,
    settlementDays: 1,
    rejectReason: null,
    suspendedReason: null,
  },
  user: { email: "demo@kevpay.com", fullName: "Ama Serwaa", phone: "0244128821", role: "merchant" },
  application: null,
  balances: { payableMinor: "482350", reserveMinor: "0", payoutMinor: "120000" },
  counts: { succeeded: 128, failed: 6, unresolved: 0, total: 134 },
};

/** Fixed-seed PRNG: same demo numbers on every load. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_MS = 86_400_000;

/** 60 days of daily rows, oldest first, ending today. */
function buildDaily(): DailyRow[] {
  const rand = mulberry32(20261117);
  const rows: DailyRow[] = [];
  for (let i = 59; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY_MS);
    const day = d.toISOString().slice(0, 10);
    if (rand() < 0.12) {
      rows.push({ day, currency: "GHS", succeeded_count: 0, failed_count: 0, succeeded_minor: "0" });
      continue;
    }
    const count = 1 + Math.floor(rand() * 6);
    const failed = rand() < 0.18 ? 1 : 0;
    // GH₵ 120 – 950 a day, busier toward the weekend.
    const weekend = d.getDay() === 5 || d.getDay() === 6 ? 1.35 : 1;
    const minor = Math.round((12000 + rand() * 83000) * weekend);
    rows.push({ day, currency: "GHS", succeeded_count: count, failed_count: failed, succeeded_minor: String(minor) });
  }
  return rows;
}

const DAILY_60 = buildDaily();

/** Stats for the last `days` days, method mix split from the same totals. */
export function demoStats(days: number): StatsResponse {
  const daily = DAILY_60.slice(-days);
  const total = daily.reduce((s, r) => s + Number(r.succeeded_minor), 0);
  const count = daily.reduce((s, r) => s + r.succeeded_count, 0);
  const momo = Math.round(total * 0.68);
  const card = Math.round(total * 0.22);
  const bank = total - momo - card;
  const methodBreakdown: MethodRow[] = [
    { method: "mobile_money", currency: "GHS", count: Math.round(count * 0.68), total_minor: String(momo) },
    { method: "card", currency: "GHS", count: Math.round(count * 0.22), total_minor: String(card) },
    { method: "bank_transfer", currency: "GHS", count: Math.max(0, count - Math.round(count * 0.68) - Math.round(count * 0.22)), total_minor: String(bank) },
  ];
  return { days, daily, methodBreakdown };
}

const MIN_AGO = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** The latest 8 payments, newest first. */
export function demoPayments(): DemoPayment[] {
  return [
    { id: "pay_demo_1", reference: "AM-1042", amountMinor: "25000", currency: "GHS", status: "succeeded", method: "mobile_money", network: "MTN", customer: "Kwame Mensah", createdAt: MIN_AGO(8) },
    { id: "pay_demo_2", reference: "AM-1041", amountMinor: "12000", currency: "GHS", status: "succeeded", method: "mobile_money", network: "Telecel", customer: "Ama Serwaa", createdAt: MIN_AGO(26) },
    { id: "pay_demo_3", reference: "AM-1040", amountMinor: "50000", currency: "GHS", status: "pending", method: "mobile_money", network: "MTN", customer: "Yaw Boateng", createdAt: MIN_AGO(54) },
    { id: "pay_demo_4", reference: "AM-1039", amountMinor: "7500", currency: "GHS", status: "succeeded", method: "mobile_money", network: "AirtelTigo", customer: "Akosua Frimpong", createdAt: MIN_AGO(95) },
    { id: "pay_demo_5", reference: "AM-1038", amountMinor: "100000", currency: "GHS", status: "succeeded", method: "card", network: null, customer: "Kofi Asante", createdAt: MIN_AGO(160) },
    { id: "pay_demo_6", reference: "AM-1037", amountMinor: "34000", currency: "GHS", status: "succeeded", method: "mobile_money", network: "MTN", customer: "Efua Danso", createdAt: MIN_AGO(240) },
    { id: "pay_demo_7", reference: "AM-1036", amountMinor: "6000", currency: "GHS", status: "succeeded", method: "mobile_money", network: "MTN", customer: "Nana Yaa", createdAt: MIN_AGO(380) },
    { id: "pay_demo_8", reference: "AM-1035", amountMinor: "18000", currency: "GHS", status: "succeeded", method: "mobile_money", network: "Telecel", customer: "Kwabena Osei", createdAt: MIN_AGO(560) },
  ];
}

export interface DemoPaymentLink {
  id: string; slug: string; title: string; description: string | null;
  amount_minor: number | null; currency: string; is_active: boolean;
  path: string; created_at: string;
}

/** Sample payment links, newest first. */
export function demoPaymentLinks(): DemoPaymentLink[] {
  const daysAgo = (d: number) => new Date(Date.now() - d * DAY_MS).toISOString();
  return [
    { id: "paylink_demo_1", slug: "amas-mart", title: "Ama's Mart — Pay", description: "Pay Ama's Mart by mobile money.", amount_minor: null, currency: "GHS", is_active: true, path: "/pay/amas-mart", created_at: daysAgo(10) },
    { id: "paylink_demo_2", slug: "market-stall", title: "Saturday Market Stall", description: "Fresh produce, Saturdays 7am–2pm.", amount_minor: 5000, currency: "GHS", is_active: true, path: "/pay/market-stall", created_at: daysAgo(6) },
    { id: "paylink_demo_3", slug: "delivery-fee", title: "Delivery Fee", description: null, amount_minor: 1500, currency: "GHS", is_active: false, path: "/pay/delivery-fee", created_at: daysAgo(3) },
  ];
}

export interface DemoKey {
  id: string; mode: string; type: string; masked: string;
  label: string | null; createdAt: string; lastUsedAt: string | null; active: boolean;
}

/** Sample API keys — masked the way the real list shows them. */
export function demoKeys(): DemoKey[] {
  const daysAgo = (d: number) => new Date(Date.now() - d * DAY_MS).toISOString();
  return [
    { id: "key_demo_1", mode: "test", type: "secret", masked: "sk_test_••••••••4f2a", label: "Test key", createdAt: daysAgo(12), lastUsedAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(), active: true },
    { id: "key_demo_2", mode: "live", type: "secret", masked: "sk_live_••••••••9c17", label: "Live key", createdAt: daysAgo(12), lastUsedAt: null, active: true },
  ];
}

export interface DemoWebhook {
  id: string; mode: string; url: string; masked: string;
  events: string[]; active: boolean; createdAt: string;
  lastDeliveredAt: string | null; deadCount: number;
}

/** Sample webhook endpoints. */
export function demoWebhooks(): DemoWebhook[] {
  const daysAgo = (d: number) => new Date(Date.now() - d * DAY_MS).toISOString();
  return [
    { id: "wh_demo_1", mode: "live", url: "https://amas-mart.example.com/webhooks/kevpay", masked: "whsec_••••••••7d3e", events: ["payment.succeeded", "payout.completed"], active: true, createdAt: daysAgo(9), lastDeliveredAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(), deadCount: 0 },
    { id: "wh_demo_2", mode: "test", url: "https://hooks.example.com/test", masked: "whsec_••••••••b81c", events: ["payment.succeeded"], active: false, createdAt: daysAgo(20), lastDeliveredAt: null, deadCount: 2 },
  ];
}

/** One sample move: the GH₵ 1,200 that funded the payout account. */
export function demoMoves(): { id: string; amount_minor: number; commission_minor: number; net_minor: number; currency: string; created_at: string }[] {
  return [
    { id: "move_demo_1", amount_minor: 100000, commission_minor: 5000, net_minor: 95000, currency: "GHS", created_at: new Date(Date.now() - 3 * DAY_MS).toISOString() },
  ];
}

/** Latest payouts, newest first. */
export function demoPayouts(): DemoPayout[] {
  return [
    {
      id: "payout_demo_1", amountMinor: "120000", commissionMinor: "1200", netMinor: "118800",
      currency: "GHS", status: "completed", destination: "MTN MoMo · 024 412 8821",
      requestedAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
      completedAt: new Date(Date.now() - 2 * DAY_MS).toISOString(), failureReason: null,
    },
    {
      id: "payout_demo_2", amountMinor: "45000", commissionMinor: "450", netMinor: "44550",
      currency: "GHS", status: "pending", destination: "Telecel Cash · 020 555 0193",
      requestedAt: new Date(Date.now() - 6 * 60 * 60_000).toISOString(),
      completedAt: null, failureReason: null,
    },
  ];
}
