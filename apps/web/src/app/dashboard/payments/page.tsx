"use client";

import { Fragment, useEffect, useState, useCallback, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Pill, Empty, SegTabs, timeAgo } from "@/components/dashboard/bits";
import { NetworkTag } from "@/components/dashboard/NetworkTag";
import { useMe, useDemo } from "@/components/dashboard/Shell";
import { demoPayments } from "@/lib/demo";
import { api, formatMoney, ApiError } from "@/lib/api";

interface Payment {
  id: string; reference: string; amountMinor: string; currency: string; status: string;
  method: string; network: string | null; customer: string | null; createdAt: string;
}

const FILTERS = ["", "succeeded", "failed", "unknown", "requires_action"];

/** Statuses after which a payment never moves again. */
const TERMINAL = new Set(["succeeded", "paid", "failed", "rejected", "expired", "reversed"]);

/** Status accent colours, matching the Pill tones in bits.tsx. */
function statusAccent(status: string): string {
  if (status === "succeeded" || status === "paid") return "#15803d";
  if (status === "failed" || status === "rejected") return "#E5484D";
  if (status === "unknown" || status === "manual_review" || status === "pending_approval") return "#E8A13A";
  return "#6B7280";
}

function exactTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" });
}

/** Group rows by the local calendar day of createdAt, newest day
    first, keeping each day's rows in the order they arrived. */
function groupByDay(list: Payment[]): { key: string; label: string; rows: Payment[] }[] {
  const groups: { key: string; label: string; rows: Payment[] }[] = [];
  for (const p of list) {
    const key = dayKey(p.createdAt);
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, label: dayLabel(p.createdAt), rows: [] };
      groups.push(g);
    }
    g.rows.push(p);
  }
  return groups;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const atMidnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const daysAgo = Math.round((atMidnight(new Date()) - atMidnight(d)) / 86400000);
  const datePart = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  if (daysAgo === 0) return `Today · ${datePart}`;
  if (daysAgo === 1) return `Yesterday · ${datePart}`;
  return `${d.toLocaleDateString("en-GB", { weekday: "short" })} · ${datePart}`;
}

/** Small line glyphs per collection method, drawn not typed. */
function MethodGlyph({ method }: { method: string }) {
  const common = {
    width: 17, height: 17, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (method) {
    case "mobile_money":
      return (
        <svg {...common}>
          <rect x="7" y="2.5" width="10" height="19" rx="2.4" />
          <path d="M10.5 18.6h3" />
        </svg>
      );
    case "card":
      return (
        <svg {...common}>
          <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
          <path d="M3 10h18" />
          <path d="M6.5 14.8h4" />
        </svg>
      );
    case "bank_transfer":
      return (
        <svg {...common}>
          <path d="M4 9.2 12 4l8 5.2" />
          <path d="M6 9.2V17M10 9.2V17M14 9.2V17M18 9.2V17" />
          <path d="M4.5 20.2h15" />
        </svg>
      );
    case "ussd":
      return (
        <svg {...common}>
          <path d="M9.5 4 8 20M16.5 4 15 20M4.5 9h16M3.5 15h16" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3.2" />
        </svg>
      );
  }
}

/** The method tile: glyph on a light chip. The network's real logo
    now rides in the Network column beside it, so the tile no
    longer carries a colour dot. */
function MethodTile({ p, size = 38 }: { p: Payment; size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-xl bg-gray-50 border border-gray-200 text-gray-600 shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <MethodGlyph method={p.method} />
    </span>
  );
}

/** Created → final, drawn honestly: the payload carries one
    timestamp (created), so the second dot is the status itself —
    filled when terminal, breathing while still in flight. */
function StatusTimeline({ p, reduced }: { p: Payment; reduced: boolean }) {
  const terminal = TERMINAL.has(p.status);
  const accent = statusAccent(p.status);
  return (
    <div className="flex items-center gap-0 max-w-[340px]" aria-hidden="true">
      <span className="flex flex-col items-center gap-1.5 shrink-0">
        <span className="w-2.5 h-2.5 rounded-full bg-gray-400" />
        <span className="type-mono text-[0.6rem] tracking-[0.08em] uppercase text-gray-500">Created</span>
      </span>
      <span className="flex-1 h-px bg-gray-200 mx-2 -translate-y-[9px]" />
      <span className="flex flex-col items-center gap-1.5 shrink-0">
        <span className="relative flex w-2.5 h-2.5">
          {!terminal && !reduced && (
            <motion.span
              className="absolute inline-flex h-full w-full rounded-full"
              style={{ backgroundColor: accent }}
              initial={{ scale: 1, opacity: 0.55 }}
              animate={{ scale: 2.4, opacity: 0 }}
              transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
            />
          )}
          <span
            className="relative inline-flex rounded-full w-2.5 h-2.5"
            style={{ backgroundColor: accent }}
          />
        </span>
        <span className="type-mono text-[0.6rem] tracking-[0.08em] uppercase" style={{ color: accent }}>
          {p.status.replace(/_/g, " ")}
        </span>
      </span>
    </div>
  );
}

/** The expanded detail drawer — every field the payload already carries. */
function PaymentDetail({ p, reduced }: { p: Payment; reduced: boolean }) {
  const fields: { label: string; value: React.ReactNode }[] = [
    { label: "Reference", value: <span className="type-mono text-[0.8rem] text-gray-900 break-all">{p.reference}</span> },
    { label: "Payment ID", value: <span className="type-mono text-[0.8rem] text-gray-600 break-all">{p.id}</span> },
    {
      label: "Method",
      value: p.network
        ? <NetworkTag network={p.network} className="text-[0.8rem] text-gray-900" />
        : <span className="type-mono text-[0.8rem] text-gray-900">{p.method.replace(/_/g, " ")}</span>,
    },
    { label: "Customer", value: <span className="type-mono text-[0.8rem] text-gray-600">{p.customer ?? "—"}</span> },
    {
      label: "Created",
      value: (
        <span className="text-[0.8rem] text-gray-900">
          {exactTime(p.createdAt)}
          <span className="text-gray-500"> · {timeAgo(p.createdAt)}</span>
        </span>
      ),
    },
    { label: "Status", value: <Pill status={p.status} /> },
  ];
  return (
    <div className="grid gap-5 sm:grid-cols-[1fr_auto] sm:gap-8">
      <dl className="grid grid-cols-2 gap-x-5 gap-y-4">
        {fields.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 mb-1">{f.label}</dt>
            <dd className="min-w-0">{f.value}</dd>
          </div>
        ))}
      </dl>
      <div className="sm:self-center">
        <p className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 mb-2.5">Progress</p>
        <StatusTimeline p={p} reduced={reduced} />
      </div>
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"
      className={`text-gray-500 transition-transform duration-300 ${open ? "rotate-180 text-gray-700" : ""}`}
    >
      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Shimmer placeholders in the shape of the real rows. */
function PaymentsSkeleton() {
  return (
    <div className="animate-pulse" aria-hidden="true">
      <div className="grid gap-2.5 md:hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="border-b border-gray-200 py-4 flex items-center gap-3">
            <div className="w-[38px] h-[38px] rounded-xl bg-gray-100 shrink-0" />
            <div className="flex-1 grid gap-2">
              <div className="h-3.5 w-2/5 rounded bg-gray-100" />
              <div className="h-3 w-3/5 rounded bg-gray-100" />
            </div>
            <div className="h-6 w-16 rounded-full bg-gray-100 shrink-0" />
          </div>
        ))}
      </div>
      <div className="hidden md:grid gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-[52px] border-b border-gray-200" />
        ))}
      </div>
    </div>
  );
}

/**
 * Currency correctness + mobile card layout (2026), elevated:
 * a statement-style hero, method tiles with network identity,
 * relative times, and an inline detail drawer per payment.
 * The data contract is unchanged: /me/payments, the status
 * filter, and the "in view" summary of the capped 100-row list.
 */
export default function Payments() {
  const me = useMe();
  const demo = useDemo();
  const loadGen = useRef(0);
  const [rows, setRows] = useState<Payment[] | null>(null);
  const [status, setStatus] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const prefersReduced = useReducedMotion();
  const reduced = !!prefersReduced;

  /* CSV export — the server builds the file (up to 5,000 rows, the
     current status filter applied), so it is NOT limited to the
     100 rows on screen. Downloaded via a blob so the session
     cookie rides along exactly like every other call. In demo
     mode the file is built from the sample rows instead. */
  async function exportCsv() {
    setExportBusy(true);
    setExportMsg(null);
    try {
      let blob: Blob;
      if (demo) {
        const list = demoPayments().filter((p) => !status || p.status === status);
        const header = "reference,amount_minor,currency,status,method,network,customer,created_at";
        const lines = list.map((p) =>
          [p.reference, p.amountMinor, p.currency, p.status, p.method, p.network ?? "", p.customer ?? "", p.createdAt].join(","),
        );
        blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
      } else {
        const q = status ? `?status=${encodeURIComponent(status)}` : "";
        const res = await fetch(`/api/v1/me/payments/export${q}`, { credentials: "include", cache: "no-store" });
        if (!res.ok) throw new Error(`Export failed (${res.status})`);
        blob = await res.blob();
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kevpay-payments-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportMsg((e as Error).message);
    } finally {
      setExportBusy(false);
    }
  }

  const load = useCallback(() => {
    setRows(null);
    setOpenId(null);
    if (demo) {
      setRows(demoPayments().filter((p) => !status || p.status === status));
      return;
    }
    const gen = ++loadGen.current;
    const q = status ? `?status=${status}` : "";
    setLoadError(null);
    api<{ data: Payment[] }>(`/me/payments${q}`)
      .then((r) => { if (gen === loadGen.current) setRows(r.data); })
      .catch((e) => { if (gen === loadGen.current) { setRows([]); setLoadError(e instanceof ApiError ? e.message : "Could not load payments."); } });
  }, [status, demo]);

  /* Don't fire anything until /me has answered: the Shell hasn't
     decided demo vs live yet, and a call fired in that window can
     resolve after the demo data lands and wipe it out. The
     generation guard covers the same race on filter changes. */
  useEffect(() => { if (me) load(); }, [load, me]);

  /* Summary of what is on screen. The API caps this list at the
     latest 100 charges, so every figure here is labelled "in view" —
     lifetime totals live on the Overview, from /me/stats and /me. */
  const summary = (() => {
    if (!rows || rows.length === 0) return null;
    const counts = new Map<string, number>();
    const succeededByCurrency = new Map<string, bigint>();
    for (const p of rows) {
      counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
      if (p.status === "succeeded") {
        succeededByCurrency.set(p.currency, (succeededByCurrency.get(p.currency) ?? 0n) + BigInt(p.amountMinor));
      }
    }
    return { counts, succeededByCurrency };
  })();

  const toggle = (id: string) => setOpenId((cur) => (cur === id ? null : id));

  /* Rows grouped by day, newest day first, for both the mobile
     stacked list and the desktop table. */
  const groups = rows ? groupByDay(rows) : null;

  return (
    <div className="grid grid-cols-1 gap-5 sm:gap-6">
      <div>
        <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-1.5">Collections</p>
        <h1 className="font-extrabold text-[1.5rem] sm:text-[1.8rem]">Payments</h1>
        <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
        <p className="text-[0.86rem] sm:text-[0.89rem] text-gray-600 mt-3">
          Every charge on your account. Customer numbers are masked. Tap a payment for its full detail.
        </p>
      </div>

      {/* Statement header — the money in view, set like the top
          of a bank statement: huge serif totals per currency,
          then the status mix as one quiet line underneath.
          A plain band on white, closed by a hairline. */}
      {summary && (
        <section
          aria-label="Summary of payments in view"
          className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-6 min-w-0"
        >
          <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-4">
            Collected in view · succeeded only
          </p>
          <div className="flex flex-wrap gap-x-10 gap-y-5">
            {[...summary.succeededByCurrency.entries()].map(([cur, total], i) => (
              <div
                key={cur}
                className={`min-w-0 ${i > 0 ? "sm:border-l sm:border-gray-200 sm:pl-10" : ""}`}
              >
                <span className="type-mono text-[0.62rem] tracking-[0.12em] uppercase text-gray-500 block mb-1.5">
                  {cur}
                </span>
                <span className="font-extrabold text-[1.7rem] sm:text-[2.4rem] leading-none block text-gray-900 break-words">
                  {formatMoney(total.toString(), cur)}
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-5 pt-4 border-t border-gray-200">
            <span className="type-mono text-[0.62rem] tracking-[0.1em] uppercase text-gray-500">In view</span>
            {[...summary.counts.entries()].map(([s, n]) => (
              <span key={s} className="inline-flex items-center gap-1.5 type-mono text-[0.7rem] text-gray-600">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusAccent(s) }} aria-hidden="true" />
                {n} {s.replace(/_/g, " ")}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Filters sit on white, no panel — a segmented track
          whose active pill slides between statuses. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="type-mono text-[0.62rem] tracking-[0.12em] uppercase text-gray-500 mr-1">Status</span>
        <SegTabs
          ariaLabel="Filter by status"
          options={FILTERS.map((s) => ({ value: s, label: (s || "all").replace(/_/g, " ") }))}
          value={status}
          onChange={setStatus}
        />
        <button
          type="button"
          onClick={exportCsv}
          disabled={exportBusy}
          className="ml-auto inline-flex items-center gap-2 font-semibold text-[0.8rem] px-4 py-2 rounded-full border border-gray-200 text-gray-600 hover:border-[#D92D20] hover:text-[#B42318] active:scale-95 transition cursor-pointer disabled:opacity-40"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M4 21h16" />
          </svg>
          {exportBusy ? "Preparing…" : "Export CSV"}
        </button>
        {loadError && (
          <p role="alert" className="w-full text-[0.85rem] text-[#C62F35] mt-1">Couldn&apos;t load payments — {loadError}</p>
        )}
        {exportMsg && (
          <p className="w-full text-[0.8rem] text-[#C62F35] mt-1">{exportMsg}</p>
        )}
      </div>

      {rows === null && <PaymentsSkeleton />}
      {rows?.length === 0 && (
        <Empty
          title="Nothing here"
          body="No payments match this filter. Create one with your test secret key to see it appear."
        />
      )}

      {groups && groups.length > 0 && (
        <>
          {/* Mobile: rows grouped by day, each day under a plain
              subhead; rows are hairline-divided, the whole
              summary is the toggle, the drawer unfolds beneath
              on a tinted panel. */}
          <div className="md:hidden bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-4">
            {groups.map((g, gi) => (
              <div key={g.key} className={gi > 0 ? "pt-6" : ""}>
                <p className="type-mono text-[0.65rem] tracking-[0.12em] uppercase text-gray-500 pb-2.5">
                  {g.label}
                </p>
                {g.rows.map((p, i) => {
                  const open = openId === p.id;
                  return (
                    <motion.div
                      key={p.id}
                      initial={reduced ? undefined : { opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(i, 8) * 0.03, duration: 0.3 }}
                      className="border-b border-gray-200"
                    >
                      <button
                        type="button"
                        onClick={() => toggle(p.id)}
                        aria-expanded={open}
                        className="w-full flex items-center gap-3 py-4 text-left active:scale-[0.99] transition-transform cursor-pointer"
                      >
                        <MethodTile p={p} />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate ${p.status === "succeeded" ? "font-extrabold text-[1.12rem]" : "type-mono text-[1rem]"} text-gray-900`}
                          >
                            {formatMoney(p.amountMinor, p.currency)}
                          </span>
                          <span className="block type-mono text-[0.7rem] text-gray-500 truncate mt-0.5">
                            {p.reference} · {timeAgo(p.createdAt)}
                          </span>
                        </span>
                        <span className="flex flex-col items-end gap-1.5 shrink-0">
                          <Pill status={p.status} />
                          <Chevron open={open} />
                        </span>
                      </button>
                      <AnimatePresence initial={false}>
                        {open && (
                          <motion.div
                            key="detail"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: reduced ? 0 : 0.32, ease: [0.2, 0.8, 0.2, 1] }}
                            className="overflow-hidden"
                          >
                            <div className="bg-gray-50 rounded-2xl px-4 py-4 mb-4">
                              <PaymentDetail p={p} reduced={reduced} />
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* md and above: full table on white with hairline
              dividers; a day subhead row opens each day's rows,
              and a row unfolds its detail in a spanning tinted
              row beneath it. */}
          <div className="hidden md:block overflow-x-auto bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-2 py-1">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <caption className="sr-only">Payments</caption>
              <thead>
                <tr className="border-b border-gray-200">
                  {["Payment", "Reference", "Customer", "Method", "Amount", "Status", "When", ""].map((h, hi) => (
                    <th key={hi} scope="col" className="type-mono text-[0.65rem] tracking-[0.12em] uppercase text-gray-500 font-normal px-4 py-3 sticky top-0 bg-white/90 backdrop-blur z-10">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((g, gi) => (
                  <Fragment key={g.key}>
                    <tr className="border-b border-gray-200">
                      <td
                        colSpan={8}
                        className={`px-4 type-mono text-[0.65rem] tracking-[0.12em] uppercase text-gray-500 ${gi === 0 ? "pt-4 pb-2" : "pt-7 pb-2"}`}
                      >
                        {g.label}
                      </td>
                    </tr>
                    {g.rows.map((p, i) => {
                      const open = openId === p.id;
                      return (
                        <Fragment key={p.id}>
                          <motion.tr
                            initial={reduced ? undefined : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: Math.min(i, 10) * 0.025, duration: 0.28 }}
                            onClick={() => toggle(p.id)}
                            aria-expanded={open}
                            className={`border-b border-gray-200 cursor-pointer transition-colors ${open ? "bg-[#FEF3F2]" : "hover:bg-[#FEF3F2]/60"}`}
                          >
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-2.5 min-w-0">
                                <MethodTile p={p} size={32} />
                                <span className="type-mono text-[0.79rem] text-gray-900 truncate">{p.id}</span>
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[0.85rem] text-gray-900">{p.reference}</td>
                            <td className="px-4 py-3 type-mono text-[0.78rem] text-gray-600">{p.customer ?? "-"}</td>
                            <td className="px-4 py-3 text-[0.75rem] text-gray-600">
                              {p.network
                                ? <NetworkTag network={p.network} className="text-[0.75rem] text-gray-600" />
                                : <span className="type-mono">{p.method.replace(/_/g, " ")}</span>}
                            </td>
                            <td className="px-4 py-3">
                              <span className={p.status === "succeeded" ? "font-extrabold text-[1.02rem] text-gray-900" : "type-mono text-[0.88rem] text-gray-900"}>
                                {formatMoney(p.amountMinor, p.currency)}
                              </span>
                            </td>
                            <td className="px-4 py-3"><Pill status={p.status} /></td>
                            <td className="px-4 py-3 type-mono text-[0.74rem] text-gray-600" title={exactTime(p.createdAt)}>
                              {timeAgo(p.createdAt)}
                            </td>
                            <td className="px-3 py-3"><Chevron open={open} /></td>
                          </motion.tr>
                          {open && (
                            <tr className="border-b border-gray-200 bg-gray-50">
                              <td colSpan={8} className="px-5 py-4">
                                <motion.div
                                  initial={{ opacity: 0, y: -4 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ duration: reduced ? 0 : 0.25 }}
                                >
                                  <PaymentDetail p={p} reduced={reduced} />
                                </motion.div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
