"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, formatMoney } from "@/lib/api";
import { EmptyState, Notice, Pill } from "@/components/admin/ui";

interface Overview {
  stats: {
    merchantsTotal: number; merchantsActive: number; merchantsPending: number; merchantsSuspended: number;
    chargesUnresolved: number; reviewOpen: number;
    chargesStuck: number; oldestStuckChargeId: string | null; oldestStuckAgeMinutes: number | null;
    payoutsWaiting: number; payoutsFailed: number; payoutsUnknown: number; webhooksDead: number;
    todayVolumeMinor: number; commissionTotalMinor: number; withdrawnTotalMinor: number;
    lastSettlementAt: string | null;
  };
  audit: Array<{ action: string; created_at: string; admin_name: string | null; merchant_name: string | null }>;
  viewer: { role: string };
}

/**
 * Platform overview.
 *
 * Ordered by what needs a human, not by what looks impressive.
 * Total merchants is a vanity number; unresolved charges and
 * waiting payouts are things where somebody is currently out of
 * pocket or in the dark.
 */
export default function AdminOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Overview>("/admin/overview")
      .then(setData)
      .catch((e) => setError(e instanceof ApiError && e.status === 401 ? "auth" : String(e.message)));
  }, []);

  if (error === "auth") {
    return (
      <Notice tone="warn">
        Not signed in. <Link href="/admin/login" className="font-semibold text-[#D92D20] underline">Sign in</Link>
      </Notice>
    );
  }
  if (error) return (
    <div className="grid gap-4">
      <div><h1 className="type-display text-[1.8rem] text-[#111827]">Overview</h1>
      <p className="text-[0.9rem] text-[#4b5563] mt-1">Money, merchants and anything needing a human.</p></div>
      <Notice tone="error">{error} — the backend is not reachable yet.</Notice>
    </div>
  );
  if (!data) return <Skeleton />;

  const s = data.stats;

  // Anything above zero here is somebody waiting on us.
  const needsAttention = [
    { label: "Applications awaiting review", value: s.merchantsPending, href: "/admin/applications" },
    { label: "Payouts awaiting approval", value: s.payoutsWaiting, href: "/admin/payouts" },
    // Failed payouts (owner order, 2026-11-27): the provider refused
    // the send, so the payout is `failed` — never silently approved —
    // and the admin re-drives it by hand. Unknown payouts are timeouts
    // the gateway never confirmed: money may have moved, so they need
    // a human check, never a blind re-send. Both link straight into
    // the filtered payouts list.
    { label: "Failed payouts", value: s.payoutsFailed, href: "/admin/payouts?status=failed" },
    { label: "Payouts needing checks", value: s.payoutsUnknown, href: "/admin/payouts?status=unknown" },
    { label: "Unresolved charges", value: s.chargesUnresolved, href: "/admin/merchants" },
    { label: "Stuck payments (15+ min, no resolution)", value: s.chargesStuck, href: "/admin/stuck" },
    { label: "Ledger items in review", value: s.reviewOpen, href: "/admin/merchants" },
    { label: "Dead webhook deliveries", value: s.webhooksDead, href: "/admin/merchants" },
  ];

  return (
    <div className="grid gap-6 sm:gap-8">
      {/* ── Hero ───────────────────────────────────────────────────────
          Money first: what the platform made today, and the total
          5% commission kept from withdrawals. Merchant counts sit
          below as secondary stats. Light card, dark text — the old
          dark-gradient band is gone (its text was unreadable). */}
      <section className="bg-white border border-[#e5e7eb] rounded-2xl sm:rounded-3xl p-5 sm:p-7 shadow-[0_18px_50px_rgba(17,24,39,0.08)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="type-display text-[1.8rem] text-[#111827]">Overview</h1>
            <p className="text-[0.9rem] text-[#4b5563] mt-1">
              Signed in as <span className="type-mono">{data.viewer.role}</span>
            </p>
          </div>
          <Pill tone="red">Platform</Pill>
        </div>

        <div className="grid sm:grid-cols-2 gap-4 mt-6 rounded-2xl bg-[#D92D20]/[0.06] border border-[#D92D20]/15 p-5 sm:p-6">
          <div className="min-w-0">
            <div className="type-display text-[1.9rem] sm:text-[2.2rem] leading-none text-[#111827]">
              {formatMoney(s.todayVolumeMinor, "GHS")}
            </div>
            <div className="type-mono text-[0.62rem] uppercase tracking-[0.1em] text-[#111827] mt-2">Made today</div>
            <div className="text-[0.82rem] text-[#4b5563] mt-1">Total amount made today · succeeded payments</div>
          </div>
          <div className="min-w-0 sm:border-l sm:border-[#D92D20]/15 sm:pl-6">
            <div className="type-display text-[1.9rem] sm:text-[2.2rem] leading-none text-[#111827]">
              {formatMoney(s.commissionTotalMinor, "GHS")}
            </div>
            <div className="type-mono text-[0.62rem] uppercase tracking-[0.1em] text-[#111827] mt-2">5% commission earned</div>
            {/* The base the commission was taken from, next to the
                figure: it is 5% of WITHDRAWALS, all time — not 5% of
                "Made today" next to it (owner order, 2026-11-27). */}
            <div className="text-[0.82rem] text-[#4b5563] mt-1">5% of {formatMoney(s.withdrawnTotalMinor, "GHS")} withdrawn · all time</div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6 pt-5 border-t border-[#e5e7eb]">
          {[
            ["Total merchants", s.merchantsTotal],
            ["Active", s.merchantsActive],
            ["Pending", s.merchantsPending],
            ["Suspended", s.merchantsSuspended],
          ].map(([label, value]) => (
            <div key={label as string} className="min-w-0">
              <div className="type-mono text-[1.15rem] sm:text-[1.25rem] leading-none text-[#111827]">{value as number}</div>
              <div className="type-mono text-[0.62rem] uppercase tracking-[0.1em] text-[#6b7280] mt-1.5">{label as string}</div>
            </div>
          ))}
        </div>

        {/* Proof the sweep is crediting (2026-11-27): the newest
            collection_succeeded journal entry. If it is old while
            payments are stuck, the sweep has credited nothing since. */}
        <p className="text-[0.82rem] text-[#4b5563] mt-5 pt-4 border-t border-[#e5e7eb]">
          Last payment credited: {s.lastSettlementAt
            ? new Date(s.lastSettlementAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
            : "none recorded"}
        </p>
      </section>

      <section>
        <h2 className="type-label text-[1.02rem] mb-3">Needs attention</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {needsAttention.map((n) => (
            <Link
              key={n.label}
              href={n.href}
              className={`group rounded-2xl p-4 sm:p-5 border shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)] transition hover:-translate-y-0.5 ${
                n.value > 0
                  ? "bg-[#FFF7E8] border-[#E8A13A]/60 hover:border-[#E8A13A]"
                  : "bg-white border-[#e5e7eb] hover:border-[#D92D20]/40"
              }`}
            >
              <div className={`type-display text-[2rem] leading-none ${n.value > 0 ? "text-[#7A5510]" : "text-[#111827]"}`}>
                {n.value}
              </div>
              <div className="flex items-center justify-between gap-2 text-[0.86rem] text-[#4b5563] mt-2"><span>{n.label}</span><span aria-hidden="true" className="text-[#D92D20] transition-transform group-hover:translate-x-0.5">→</span></div>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <h2 className="type-label text-[1.02rem] mb-3">Recent admin activity</h2>
        <div className="bg-white border border-[#e5e7eb] rounded-2xl overflow-hidden">
          {data.audit.length === 0 && (
            <div className="p-4"><EmptyState title="No activity yet" /></div>
          )}
          {data.audit.map((a, i) => (
            <div key={i} className="px-4 sm:px-5 py-3 border-b border-[#e5e7eb] last:border-b-0 flex flex-wrap gap-x-4 gap-y-0.5 items-baseline text-[0.86rem]">
              <span className="type-mono text-[0.76rem] text-[#4b5563]">
                {new Date(a.created_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}
              </span>
              <span className="type-mono text-[0.8rem] text-[#6b7280]">{a.action}</span>
              <span className="text-[#4b5563]">
                {a.admin_name ?? "system"}
                {a.merchant_name ? ` on ${a.merchant_name}` : ""}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Skeleton shaped like the content, not a spinner. */
function Skeleton() {
  return (
    <div role="status" aria-label="Loading overview" className="grid gap-6 animate-pulse">
      <div className="h-8 w-48 bg-white rounded-lg" />
      <div className="grid sm:grid-cols-3 gap-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-[104px] bg-white rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
