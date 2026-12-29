"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, formatMoney } from "@/lib/api";
import { EmptyState, LoadingState, Notice, PageHeader } from "@/components/admin/ui";

interface StuckCharge {
  publicId: string; merchantName: string; status: string;
  requestedMinor: number; amountMinor: number; currency: string;
  createdAt: string; ageMinutes: number; isToday: boolean;
  providerKey: string | null; hasRef: boolean;
  reviewReason: string | null; reviewDetail: string | null; reason: string;
}

interface Overview {
  stats: {
    chargesStuck: number; oldestStuckChargeId: string | null; oldestStuckAgeMinutes: number | null;
    lastSettlementAt: string | null;
  };
  stuckCharges: StuckCharge[];
  viewer: { role: string };
}

/** "5641 min" reads badly; "3d 22h" does not. */
function ageLabel(min: number): string {
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)}h ${min % 60}m`;
  return `${Math.floor(min / 1440)}d ${Math.floor((min % 1440) / 60)}h`;
}

/**
 * Stuck payments — the never-again guardrail's own tab (2026-11-27,
 * owner order). The red banner used to sit at the top of the
 * Overview; the owner asked for it moved here, so the Overview
 * stays clean and this page carries the same information: the
 * count, the oldest charge + age, one row per stuck charge with
 * its blocker, and the last-credit proof line. A charge lands
 * here when it sits non-terminal past 15 minutes, or in manual
 * review at any age — manual review never auto-resolves, so it
 * must be visible somewhere or it vanishes.
 */
export default function StuckPayments() {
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
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <LoadingState label="Loading stuck payments" />;

  const s = data.stats;
  // The api and the frontend deploy separately on one push; until
  // the api is on the new commit, stuckCharges is absent — treat
  // it as an empty list rather than crashing the page.
  const stuck = data.stuckCharges ?? [];

  return (
    <div className="grid gap-6">
      <PageHeader title="Stuck payments">
        No resolution for 15+ minutes, plus manual review.
      </PageHeader>

      {s.chargesStuck > 0 || stuck.length > 0 ? (
        <section className="bg-white border border-[#E5484D]/50 border-l-4 border-l-[#D92D20] text-[#111827] rounded-2xl sm:rounded-3xl p-5 sm:p-6 shadow-[0_18px_50px_-24px_rgba(217,45,32,0.45)]">
          <div className="type-display text-[1.25rem] leading-tight">
            {s.chargesStuck > 0
              ? `${s.chargesStuck} payment${s.chargesStuck === 1 ? "" : "s"} stuck — no resolution for 15+ minutes`
              : `${stuck.length} payment${stuck.length === 1 ? "" : "s"} in manual review`}
          </div>
          <p className="text-[0.9rem] text-[#4b5563] mt-2">
            {s.oldestStuckAgeMinutes != null
              ? `Oldest ${s.oldestStuckChargeId ?? "charge"} is ${ageLabel(s.oldestStuckAgeMinutes)} old. `
              : ""}
            Customers may have been debited without the merchant being credited.
          </p>
          {stuck.length > 0 && (
            <ul className="mt-4 grid gap-2">
              {stuck.map((c) => (
                <li key={c.publicId} className="bg-[#FDECEC]/60 border border-[#E5484D]/25 rounded-xl px-3 py-2.5 text-[0.85rem] leading-snug">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="type-mono font-semibold">{c.publicId}</span>
                    {c.isToday && (
                      <span className="bg-[#D92D20] text-white type-mono text-[0.6rem] uppercase tracking-[0.1em] rounded px-1.5 py-0.5">Today</span>
                    )}
                    <span className="text-[#4b5563]">{c.merchantName} · {formatMoney(c.requestedMinor, c.currency)} · {c.status} · {ageLabel(c.ageMinutes)} old</span>
                  </span>
                  <span className="block text-[#6b7280] mt-0.5">
                    {(c.providerKey ?? "—")} · {c.hasRef ? "provider reference on file" : "no provider reference"}
                  </span>
                  <span className="block text-[#111827] mt-1">{c.reason}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[0.85rem] text-[#4b5563] mt-3">
            Last payment credited: {s.lastSettlementAt
              ? new Date(s.lastSettlementAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
              : "none recorded"}.
          </p>
        </section>
      ) : (
        <EmptyState title="No stuck payments">
          Last payment credited: {s.lastSettlementAt
            ? new Date(s.lastSettlementAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
            : "none recorded"}.
        </EmptyState>
      )}
    </div>
  );
}
