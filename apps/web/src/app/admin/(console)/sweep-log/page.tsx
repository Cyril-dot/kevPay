"use client";

import { useEffect, useState, useCallback } from "react";
import { api, ApiError, ghs } from "@/lib/api";
import { EmptyState, LoadingState, Notice, PageHeader, Pill, StatCard } from "@/components/admin/ui";

/**
 * Auto-sweep log (owner order, 2026-11-27).
 *
 * Every automatic sweep of the Yebeck float to an admin wallet,
 * newest first — amount, recipient admin (name + wallet), time,
 * Yebeck reference, status (sent / failed with reason). Per-day
 * totals group the sent sweeps by day, with a grand total at the
 * top. The log is append-only: rows are never deleted, so what is
 * here is the whole history of platform money leaving the gateway.
 */

interface SweepLogRow {
  id: string;
  amount_minor: string;
  admin_user_id: string | null;
  admin_name: string;
  destination_kind: string;
  destination_account: string;
  destination_network: string | null;
  destination_bank_code: string | null;
  yebeck_reference: string | null;
  status: "sending" | "sent" | "failed";
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
}

interface SweepLogView {
  data: SweepLogRow[];
  per_day: Array<{ day: string; total_minor: string }>;
  grand_total_minor: string;
}

function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function walletLabel(r: SweepLogRow): string {
  if (r.destination_kind === "mobile_money") {
    return `${r.destination_network ?? ""} ${r.destination_account}`.trim();
  }
  return `bank ${r.destination_bank_code ?? ""} · ${r.destination_account}`.trim();
}

export default function SweepLogPage() {
  const [view, setView] = useState<SweepLogView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<SweepLogView>("/admin/sweep-logs")
      .then(setView)
      .catch((e) => {
        setLoadError(
          e instanceof ApiError && (e.status === 401 || e.status === 403)
            ? "Only admins can see the sweep log. Sign in with an admin account."
            : (e as Error).message,
        );
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  const rows = view?.data ?? [];
  const byDay = new Map<string, SweepLogRow[]>();
  for (const r of rows) {
    const day = r.created_at.slice(0, 10);
    const list = byDay.get(day) ?? [];
    list.push(r);
    byDay.set(day, list);
  }
  const days = [...byDay.keys()].sort().reverse();

  return (
    <div className="grid gap-6">
      <PageHeader title="Sweep log">
Every automatic sweep to an admin wallet. No commission, no fee.
      </PageHeader>

      {loadError && <Notice tone="error">{loadError}</Notice>}
{view === null && !loadError && <LoadingState label="Loading sweep log" />}

      {view !== null && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <StatCard label="Total swept">{ghs(view.grand_total_minor)}</StatCard>
            <StatCard label="Sweeps" accent="#15803d">{String(rows.filter((r) => r.status === "sent").length)}</StatCard>
          </div>

          {rows.length === 0 ? (
<EmptyState title="No sweeps yet" />
          ) : (
            days.map((day) => {
              const dayRows = byDay.get(day) ?? [];
              const dayTotal = view.per_day.find((d) => d.day === day);
              return (
                <section key={day} className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
                  <div className="flex items-baseline justify-between gap-3 flex-wrap">
                    <h2 className="type-display text-[1rem] text-[#111827]">{dayLabel(day)}</h2>
                    <span className="type-mono text-[0.86rem] text-[#4b5563]">
                      {dayTotal ? ghs(dayTotal.total_minor) : "—"}
                    </span>
                  </div>
                  <ul className="grid gap-2 mt-3">
                    {dayRows.map((r) => (
                      <li key={r.id} className="rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3.5 py-3">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="type-mono text-[1rem] text-[#111827]">{ghs(r.amount_minor)}</span>
                          <Pill tone={r.status === "sent" ? "mint" : r.status === "failed" ? "red" : "warn"}>
                            {r.status === "sending" ? "sending" : r.status}
                          </Pill>
                          <span className="ml-auto type-mono text-[0.72rem] text-[#6b7280]">
                            {new Date(r.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                          </span>
                        </div>
                        <p className="text-[0.84rem] text-[#4b5563] mt-1.5">
                          To <b className="text-[#111827]">{r.admin_name}</b> — {walletLabel(r)}
                        </p>
                        {r.yebeck_reference && (
                          <p className="type-mono text-[0.74rem] text-[#6b7280] mt-0.5">
                            Yebeck ref: {r.yebeck_reference}
                          </p>
                        )}
                        {r.status === "failed" && r.failure_reason && (
                          <p className="text-[0.82rem] text-[#C62F35] mt-1.5">{r.failure_reason}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </>
      )}
    </div>
  );
}
