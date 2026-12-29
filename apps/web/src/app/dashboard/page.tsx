"use client";

import Link from "next/link";
import { useEffect, useState, useCallback, useRef } from "react";
import { useMe, useDemo, type Me } from "@/components/dashboard/Shell";
import { Money, Pill, Rows, Empty, LiveMark } from "@/components/dashboard/bits";
import { NetworkTag } from "@/components/dashboard/NetworkTag";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";
import { AreaChart } from "@/components/dashboard/charts/AreaChart";
import {
  fillDaily, statsCurrencies, windowTotals, relativeTime,
  type StatsResponse,
} from "@/components/dashboard/charts/series";
import { api, formatMoney, ApiError } from "@/lib/api";
import { demoPayments, demoPayouts, demoStats, type DemoPayment, type DemoPayout } from "@/lib/demo";

// ── Inline icons ─────────────────────────────────────────────────────────────
type IconProps = { size?: number; className?: string };
function IconArrowRight({ size = 13, className }: IconProps) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className}><path d="M2 8h11M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

type Payment = DemoPayment;
type Payout = DemoPayout;

const POLL_MS = 30_000;

/**
 * Cold-start resilience: the numbers service can take the better
 * part of a minute to wake on the first load of the day, and a
 * single failed attempt used to drop the merchant straight into
 * the error panel. The stats loaders now retry on a lengthening
 * backoff — 5 attempts in all — and the error state is only
 * reached when every attempt has failed.
 */
const STATS_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Font size steps down as the digit count grows, so a big balance never bursts its card. */
function adaptiveSize(minor: string): string {
  const n = BigInt(minor || "0");
  const abs = n < 0n ? -n : n;
  const digits = (abs / 100n).toString().length;
  return digits <= 3 ? "text-[1.3rem] sm:text-[1.55rem]"
    : digits <= 5 ? "text-[1.1rem] sm:text-[1.3rem]"
    : "text-[0.9rem] sm:text-[1.05rem]";
}

function DeltaChip({ delta, format }: { delta: number | null; format: (d: number) => string }) {
  if (delta === null || !Number.isFinite(delta)) return null;
  const up = delta >= 0;
  return (
    <span className={`type-mono text-[0.62rem] sm:text-[0.66rem] px-1.5 py-0.5 rounded-full border whitespace-nowrap ${
      up ? "border-[#15803d]/40 bg-[#15803d]/10 text-[#15803d]" : "border-[#E5484D]/50 bg-[#E5484D]/10 text-[#C62F35]"
    }`}>
      <svg aria-hidden="true" width="8" height="8" viewBox="0 0 10 10" className={`inline-block align-[-1px] ${up ? "" : "rotate-180"}`} fill="currentColor"><path d="M5 1.5 9 8H1z" /></svg> {format(Math.abs(delta))}
    </span>
  );
}

function StatsError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="py-4 border-b border-gray-200 text-center">
      <p className="font-semibold text-[0.95rem] text-gray-900 mb-1">Couldn&apos;t load your chart data</p>
      <p className="text-[0.83rem] text-gray-600 leading-relaxed mb-4">
        The numbers service didn&apos;t answer. Your money is unaffected — this is only the charts.
      </p>
      <button
        onClick={onRetry}
        className="font-semibold text-[0.82rem] px-4 py-2 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition cursor-pointer"
      >
        Retry
      </button>
    </div>
  );
}

export default function Overview() {
  const meCtx = useMe();
  const demo = useDemo();
  const [meLive, setMeLive] = useState<Me | null>(null);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [stats60, setStats60] = useState<StatsResponse | null>(null);
  const [stats60Error, setStats60Error] = useState(false);
  const [payouts, setPayouts] = useState<Payout[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const stats60Req = useRef(0);

  const me = meLive ?? meCtx;
  const merchantId = meCtx?.merchant?.id ?? null;

  /* ── Loaders: in demo mode the sample data answers at once —
      no API calls, no retry backoff against a backend that
      isn't there. Live mode keeps the old behaviour. ─────── */
  const loadPayments = useCallback(async () => {
    if (demo) {
      setPayments(demoPayments());
      setLastSync(new Date());
      return;
    }
    try {
      const r = await api<{ data: Payment[] }>("/me/payments");
      setPayments(r.data);
      setLastSync(new Date());
    } catch (e) {
      setPayments((prev) => prev ?? []);
      setLoadError(e instanceof ApiError ? e.message : "Could not load recent payments.");
    }
  }, [demo]);

  const loadStats60 = useCallback(() => {
    if (demo) {
      setStats60(demoStats(60));
      setStats60Error(false);
      return;
    }
    const req = ++stats60Req.current;
    setStats60Error(false);
    void (async () => {
      for (let attempt = 0; attempt <= STATS_RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) {
          await sleep(STATS_RETRY_DELAYS_MS[attempt - 1]);
          if (stats60Req.current !== req) return;
        }
        try {
          const r = await api<StatsResponse>("/me/stats?days=60");
          if (stats60Req.current !== req) return;
          setStats60(r);
          setStats60Error(false);
          return;
        } catch {
          if (stats60Req.current !== req) return;
        }
      }
      if (stats60Req.current !== req) return;
      setStats60Error(true);
    })();
  }, [demo]);

  const retryStats = useCallback(() => {
    loadStats60();
  }, [loadStats60]);

  const loadPayouts = useCallback(() => {
    if (demo) {
      setPayouts(demoPayouts());
      return;
    }
    api<{ data: Payout[] }>("/me/payouts").then((r) => setPayouts(r.data)).catch((e) => { setPayouts([]); setLoadError(e instanceof ApiError ? e.message : "Could not load payouts."); });
  }, [demo]);

  const loadMe = useCallback(() => {
    if (demo) return;
    api<Me>("/me").then(setMeLive).catch(() => {});
  }, [demo]);

  useEffect(() => {
    if (!merchantId) {
      if (meCtx && !meCtx.merchant) setPayments([]);
      return;
    }
    loadPayments();
    loadStats60();
    loadPayouts();
  }, [merchantId, meCtx, loadPayments, loadStats60, loadPayouts]);

  /* ── Gentle live refresh: 30s, only while the tab is visible
      and only in live mode — demo numbers don't change. ─────── */
  useEffect(() => {
    if (!merchantId || demo) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      loadPayments();
      loadMe();
      loadStats60();
      loadPayouts();
    };
    const interval = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [merchantId, demo, loadPayments, loadMe, loadStats60, loadPayouts]);

  // Not-active merchants never render here: the Shell gate sends
  // them to /pending (the one waiting page) before `me` is set.
  if (!meCtx || !meCtx.merchant) return <Rows n={5} />;

  const m = me!;
  const currencies = statsCurrencies(stats60);
  const cur = currencies[0] ?? "GHS";

  /* KPI windows: trailing 30 days vs the 30 before, from the 60-day stats. */
  const filled60 = stats60 ? fillDaily(stats60.daily, cur, 60) : [];
  const cur30 = filled60.slice(-30);
  const prev30 = filled60.slice(0, 30);
  const vol = windowTotals(cur30);
  const volPrev = windowTotals(prev30);
  const volDelta = volPrev.volumeMinor > 0 ? ((vol.volumeMinor - volPrev.volumeMinor) / volPrev.volumeMinor) * 100 : null;
  const rateDelta = vol.rate !== null && volPrev.rate !== null ? (vol.rate - volPrev.rate) * 100 : null;

  const latestPayout = payouts?.[0] ?? null;
  const pendingPayouts = payouts?.filter(
    (p) => !["completed", "paid", "succeeded", "failed", "rejected"].includes(p.status)).length ?? 0;

  const feed = payments?.slice(0, 8) ?? null;

  /* Mobile money by network, from the payments on screen —
     no chart, just the three networks with what each took. */
  const networkRows = (() => {
    const byNetwork = new Map<string, { count: number; totalMinor: number }>();
    for (const p of payments ?? []) {
      if (p.method !== "mobile_money") continue;
      const name = p.network ?? "Other";
      const row = byNetwork.get(name) ?? { count: 0, totalMinor: 0 };
      row.count += 1;
      row.totalMinor += Number(p.amountMinor);
      byNetwork.set(name, row);
    }
    return [...byNetwork.entries()]
      .map(([network, row]) => ({ network, ...row }))
      .sort((a, b) => b.totalMinor - a.totalMinor);
  })();

  const modeVariant = demo ? "test" : m.merchant!.status === "active" ? "live" : "test";

  return (
    <div className="grid grid-cols-1 gap-5 sm:gap-6 w-full">
      {loadError && <p role="alert" className="text-[0.85rem] text-[#C62F35] bg-[#FDECEC] border border-[#E5484D]/35 rounded-xl px-3.5 py-2.5">Some dashboard data couldn&apos;t load — {loadError}</p>}

      {/* ── Balance ─────────────────────────────────────────────────────────
          Full-width band on white: big green figure left, the two
          actions right, bottom hairline. No card. */}
      <section className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-6 sm:py-6 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-1.5">Merchant</p>
            <h1 className="font-extrabold text-[1.4rem] sm:text-[1.8rem] leading-tight truncate">{m.merchant!.name}</h1>
            <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
            <p className="text-[0.85rem] text-gray-600 mt-3">Here&apos;s your money at a glance.</p>
          </div>
          <span className="flex items-center gap-1.5 shrink-0 pt-1.5">
            <LiveMark variant={modeVariant} size="sm" />
            {lastSync && (
              <span className="type-mono text-[0.62rem] sm:text-[0.68rem] text-gray-500 hidden min-[420px]:inline">
                updated {lastSync.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-5 mt-6 sm:mt-7">
          <div className="min-w-0">
            <p className="type-mono text-[0.6rem] sm:text-[0.66rem] tracking-[0.14em] uppercase text-gray-500 mb-1">
              Available balance
            </p>
            <span className="font-extrabold block text-[2rem] min-[420px]:text-[2.6rem] sm:text-[3.2rem] leading-none tracking-[-0.02em] text-gray-900 break-words">
              {formatMoney(m.balances.payableMinor, "GHS")}
            </span>
            <p className="mt-2 text-[0.8rem] text-gray-600">
              In payout account:{" "}
              <span className="font-semibold text-gray-900">{formatMoney(m.balances.payoutMinor ?? "0", "GHS")}</span>
              {" "}— ready to send to MoMo instantly
            </p>
          </div>

          <div className="flex w-full flex-wrap gap-2.5 sm:w-auto sm:shrink-0">
            <Link
              href="/dashboard/settlements"
              className="font-semibold inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-5 py-2.5 rounded-full bg-gray-900 sm:flex-none text-white hover:bg-gray-800 active:scale-[0.98] transition text-[0.85rem] sm:text-[0.9rem]"
            >
              Move &amp; send money <IconArrowRight size={11} />
            </Link>
            <Link
              href="/dashboard/payments"
              className="font-semibold inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-5 py-2.5 rounded-full border sm:flex-none border-gray-200 text-gray-900 hover:border-gray-400 active:scale-[0.98] transition text-[0.85rem] sm:text-[0.9rem]"
            >
              View payments
            </Link>
          </div>
        </div>
      </section>

      {/* ── Stats failure strip ──────────────────────────────────────────── */}
      {stats60Error && stats60 === null && (
        <div className="flex flex-wrap items-center gap-3 py-3 border-b border-gray-200">
          <p className="text-[0.85rem] text-[#C62F35] flex-1 min-w-[220px] leading-relaxed">
            Couldn&apos;t load your chart data — the 30-day figures are paused until it loads.
          </p>
          <button
            onClick={retryStats}
            className="font-semibold text-[0.8rem] px-4 py-2 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* ── Three numbers ──────────────────────────────────────────────────
          One inline strip: three figures in a row, hairline
          dividers between them. No cards. */}
      <div className="grid grid-cols-1 min-[520px]:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white border border-gray-200 border-t-[3px] border-t-[#D92D20] rounded-2xl shadow-[0_1px_12px_rgba(17,24,39,0.04)] p-4 sm:p-5 min-w-0">
          <p className="text-[0.62rem] sm:text-[0.66rem] tracking-[0.1em] uppercase text-gray-600 mb-2.5">
            Collections · 30 days{cur !== "GHS" ? ` · ${cur}` : ""}
          </p>
          <span className="flex items-center gap-2 flex-wrap">
            <Money minor={String(vol.volumeMinor)} currency={cur} className={`font-extrabold ${adaptiveSize(String(vol.volumeMinor))} tracking-[-0.02em] leading-none`} />
            <DeltaChip delta={volDelta} format={(d) => `${d.toFixed(1)}%`} />
          </span>
          <span className="block text-[0.72rem] text-gray-600 mt-1.5">vs previous 30 days</span>
        </div>

        <div className="bg-white border border-gray-200 border-t-[3px] border-t-[#D92D20] rounded-2xl shadow-[0_1px_12px_rgba(17,24,39,0.04)] p-4 sm:p-5 min-w-0">
          <p className="text-[0.62rem] sm:text-[0.66rem] tracking-[0.1em] uppercase text-gray-600 mb-2.5">
            Success rate · 30 days
          </p>
          <span className="flex items-center gap-2 flex-wrap">
            <span className="font-extrabold text-[1.3rem] sm:text-[1.55rem] tracking-[-0.02em] leading-none">
              {vol.rate !== null ? `${(vol.rate * 100).toFixed(1)}%` : "—"}
            </span>
            <DeltaChip delta={rateDelta} format={(d) => `${d.toFixed(1)} pts`} />
          </span>
          <span className="block text-[0.72rem] text-gray-600 mt-1.5">
            {vol.succeeded.toLocaleString("en-GH")} of {(vol.succeeded + vol.failed).toLocaleString("en-GH")} attempts settled
          </span>
        </div>

        <div className="bg-white border border-gray-200 border-t-[3px] border-t-[#D92D20] rounded-2xl shadow-[0_1px_12px_rgba(17,24,39,0.04)] p-4 sm:p-5 min-w-0">
          <p className="text-[0.62rem] sm:text-[0.66rem] tracking-[0.1em] uppercase text-gray-600 mb-2.5">
            Payments taken · all time
          </p>
          <span className={`font-extrabold ${adaptiveSize(String(m.counts.succeeded * 100))} tracking-[-0.02em] leading-none block`}>
            {m.counts.succeeded.toLocaleString("en-GH")}
          </span>
          <span className="block text-[0.72rem] text-gray-600 mt-1.5">
            settled successfully · {m.counts.total.toLocaleString("en-GH")} attempted
          </span>
        </div>
      </div>

      {/* ── Collections chart: last 30 days, red series ── */}
      <section className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-6 min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-3">
          <h2 className="font-semibold text-[0.95rem] sm:text-[1.05rem]">Collections · last 30 days</h2>
          <span className="type-mono text-[0.68rem] text-gray-500">{cur} · succeeded only{demo ? " · demo data" : ""}</span>
        </div>
        {stats60 === null && !stats60Error ? (
          <Rows n={3} />
        ) : cur30.length > 0 && vol.volumeMinor > 0 ? (
          <AreaChart
            points={cur30.map((d) => ({ label: d.label, value: d.volumeMinor }))}
            formatValue={(v) => formatMoney(String(Math.round(v)), cur)}
            ariaLabel={`Daily collections for the last 30 days, totalling ${formatMoney(String(vol.volumeMinor), cur)}`}
            height={190}
          />
        ) : (
          <p className="text-[0.86rem] text-gray-600 leading-relaxed py-4">
            No collections in the last 30 days yet — your daily chart will draw itself here as payments land.
          </p>
        )}
      </section>

      {/* ── Main zone: the feed on the left, settlements on the right ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start w-full">
        <div className="lg:col-span-8 grid grid-cols-1 gap-5 sm:gap-6 min-w-0">

          {/* ── Live activity feed ───────────────────────────────────────── */}
          <section className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-6 min-w-0">
            <div className="flex items-baseline justify-between gap-3 mb-4">
              <h2 className="font-semibold text-[0.95rem] sm:text-[1.05rem] flex items-center gap-2">
                Live activity
                <LiveMark variant="live" size="sm" label={false} />
              </h2>
              <Link href="/dashboard/payments" className="text-[0.78rem] sm:text-[0.85rem] text-[#d92d20] hover:underline shrink-0">
                All payments
              </Link>
            </div>

            {payments === null && <Rows />}
            {payments?.length === 0 && (
              <Empty
                title="No payments yet"
                body="Create a payment intent with your test secret key, then approve the prompt to see it here."
              />
            )}

            {feed && feed.length > 0 && (
              <>
                <ul className="relative ml-[5px] border-l border-gray-200 pl-6 space-y-5">
                  {feed.map((p) => (
                    <li key={p.id} className="relative">
                      <span aria-hidden="true" className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full bg-[#D92D20] ring-4 ring-white" />
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 min-w-0">
                            <NetworkTag network={p.network} className="text-[0.72rem] shrink-0" />
                            <span className="text-[0.8rem] sm:text-[0.84rem] text-gray-900 truncate">{p.reference}</span>
                          </span>
                          <span className="block type-mono text-[0.64rem] sm:text-[0.68rem] text-gray-500 mt-0.5 truncate">
                            {p.method.replace(/_/g, " ")}{p.customer ? ` · ${p.customer}` : ""} · {relativeTime(p.createdAt, lastSync ?? new Date())}
                          </span>
                        </div>
                        <Money minor={p.amountMinor} currency={p.currency} className="text-[0.88rem] sm:text-[0.95rem] shrink-0" />
                        <span className="shrink-0 hidden sm:inline"><Pill status={p.status} /></span>
                      </div>
                      <span className="sm:hidden mt-2 inline-block"><Pill status={p.status} /></span>
                    </li>
                  ))}
                </ul>
                {payments && payments.length > feed.length && (
                  <p className="mt-5 type-mono text-[0.66rem] text-gray-500">
                    Showing the latest {feed.length} of your {payments.length} most recent payments — the full list is on the Payments page.
                  </p>
                )}
              </>
            )}
          </section>

        </div>

        <div className="lg:col-span-4 grid grid-cols-1 gap-5 sm:gap-6 min-w-0 lg:sticky lg:top-6">
          {/* ── Mobile money by network ────────────────────────────────────
              The old donut lumped every network into one "Mobile
              money" slice. Now it's just three rows — what MTN,
              Telecel and AirtelTigo each took, from the payments
              on screen. */}
          <section className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-5 min-w-0">
            <h2 className="font-semibold text-[0.95rem] sm:text-[1.05rem] mb-1">Mobile money by network</h2>
            <p className="text-[0.78rem] sm:text-[0.82rem] text-gray-600 mb-4">
              From your latest payments.
            </p>
            {payments === null ? (
              <p className="text-[0.84rem] text-gray-600">Loading…</p>
            ) : networkRows.length === 0 ? (
              <p className="text-[0.84rem] sm:text-[0.87rem] text-gray-600 leading-relaxed">
                No mobile money payments yet.
              </p>
            ) : (
              <ul className="divide-y divide-gray-200">
                {networkRows.map((row) => {
                  return (
                    <li key={row.network} className="flex items-center gap-2.5 text-[0.83rem] py-3 first:pt-0 last:pb-0">
                      <NetworkLogo network={row.network} className="h-5 w-auto shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-gray-900 truncate">{row.network}</span>
                        <span className="block type-mono text-[0.7rem] text-gray-500 mt-0.5">
                          {row.count} payment{row.count === 1 ? "" : "s"}
                        </span>
                      </span>
                      <Money minor={String(row.totalMinor)} currency="GHS" className="text-[0.88rem] shrink-0" />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* ── Settlements ──────────────────────────────────────────────── */}
          <section className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-5 min-w-0">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="font-semibold text-[0.95rem] sm:text-[1.02rem]">Settlements</h2>
              <Link href="/dashboard/settlements" className="text-[0.76rem] sm:text-[0.8rem] text-[#d92d20] hover:underline shrink-0">View all</Link>
            </div>
            {payouts === null ? (
              <p className="text-[0.84rem] text-gray-600">Loading…</p>
            ) : latestPayout ? (
              <>
                <span className="type-mono text-[0.6rem] tracking-[0.1em] uppercase text-gray-500 block mb-1">Latest payout</span>
                <span className="flex items-center gap-2.5 flex-wrap">
                  <Money minor={latestPayout.netMinor} currency={latestPayout.currency} className="text-[1.25rem] sm:text-[1.4rem] leading-none" />
                  <Pill status={latestPayout.status} />
                </span>
                <p className="text-[0.78rem] sm:text-[0.82rem] text-gray-600 mt-2 truncate">{latestPayout.destination}</p>
                <p className="type-mono text-[0.68rem] text-gray-500 mt-1">
                  requested {new Date(latestPayout.requestedAt).toLocaleDateString("en-GB")}
                </p>
                <p className="text-[0.8rem] sm:text-[0.84rem] text-gray-600 mt-3 pt-3 border-t border-gray-200">
                  {pendingPayouts > 0
                    ? `${pendingPayouts} payout${pendingPayouts === 1 ? "" : "s"} still being processed.`
                    : "Nothing in flight — every payout has landed or closed."}
                </p>
              </>
            ) : (
              <p className="text-[0.84rem] sm:text-[0.87rem] text-gray-600 leading-relaxed">
                No payouts yet. Your first withdrawal will appear here with its status.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
