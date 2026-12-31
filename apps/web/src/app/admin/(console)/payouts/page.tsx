"use client";

import { Fragment, useEffect, useState, useCallback } from "react";
import { api, ApiError, ghs } from "@/lib/api";
import { Dialog, DialogActions, DialogButton } from "@/components/admin/Dialog";
import { EmptyState, FilterChips, LoadingState, Notice, PageHeader, Pill, Toggle } from "@/components/admin/ui";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";

interface PayoutDecision { adminName: string; decision: string; note: string | null; at: string }

interface Payout {
  id: string; publicId: string; amountMinor: string; currency: string; status: string;
  providerKey?: string | null;
  commissionMinor?: string; netMinor?: string;
  destination: { kind: string; account: string; name: string; network: string | null };
  requestedAt: string; merchantName: string; merchantPublicId: string;
  approvals: number; failureReason: string | null;
  source?: string; scheduledFor?: string | null; merchantEmail?: string | null;
  decisions?: PayoutDecision[];
}

const fmtDT = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const kindLabel = (kind: string) => (kind === "momo" ? "Mobile money" : kind === "bank" ? "Bank account" : kind);
const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, new Date())) return "Today";
  if (sameDay(d, new Date(Date.now() - 86_400_000))) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
};
const FINISHED = ["paid", "rejected"];

const STATUS_TONE: Record<string, "mint" | "green" | "warn" | "red" | "neutral" | "indigo"> = {
  paid: "green",
  approved: "mint",
  processing: "indigo",
  pending: "warn",
  rejected: "red",
  failed: "red",
  unknown: "red",
};

/**
 * The withdrawal queue.
 *
 * No approval lock (owner order, 2026-11-27 — the ≥ GH₵1,000
 * approval tier is REMOVED): gateway payouts are created
 * approved and sent straight through at any amount.
 *
 * MANUAL rows are the exception: a merchant payout created while
 * One Wallet is the active gateway cannot disburse through it
 * (its payout endpoint pays only the account-level destination),
 * so it parks here as `pending` + Manual. Pay the merchant
 * yourself, then Confirm paid — or Reject to refund the reserved
 * amount back to their payout account.
 *
 * finance and owner only — see CAPABILITIES.
 */
export default function PayoutsPage() {
  const [rows, setRows] = useState<Payout[] | null>(null);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [details, setDetails] = useState<Payout | null>(null);
  // "Clear the section" (owner, 2026-10-09): hide payouts that are
  // finished with — paid or rejected — so the queue shows only
  // what still needs work. View-only: nothing is deleted, and the
  // choice is remembered on this device.
  const [hideFinished, setHideFinished] = useState(false);
  useEffect(() => {
    try { setHideFinished(localStorage.getItem("admin_payouts_hide_finished") === "1"); } catch { /* private mode */ }
    // Deep links from the Overview's Needs attention cards
    // (/admin/payouts?status=failed) land on the filtered list:
    // read the query once on mount. window.location, not
    // useSearchParams, so no Suspense boundary is needed.
    try {
      const wanted = new URLSearchParams(window.location.search).get("status") ?? "";
      if (["pending", "approved", "processing", "paid", "failed", "rejected", "unknown"].includes(wanted)) setStatus(wanted);
    } catch { /* ignore */ }
  }, []);
  const toggleHideFinished = () => {
    setHideFinished((v) => {
      try { localStorage.setItem("admin_payouts_hide_finished", v ? "0" : "1"); } catch { /* ignore */ }
      return !v;
    });
  };

  const load = useCallback(() => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    api<{ data: Payout[] }>(`/admin/payouts?${q}`)
      .then((r) => { setRows(r.data); })
      .catch((e) => {
        setRows([]);
        setNote({
          tone: "warn",
          text: e instanceof ApiError && e.status === 403
            ? "Only finance and owner accounts can see withdrawals."
            : (e as Error).message,
        });
      });
  }, [status]);

  useEffect(() => { load(); }, [load]);

  /* ── Manual payout decisions ─────────────────────────────────
     Confirm paid = the external payment is already made; the API
     flips the row to paid and writes the ledger debit once
     (idempotent — a second tap answers already-paid). Reject =
     the reserved amount returns to the merchant's payout account,
     once. Both get a confirm dialog: these move money. */
  const [deciding, setDeciding] = useState<{ payout: Payout; action: "confirm-paid" | "reject" } | null>(null);
  const [decideBusy, setDecideBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [decideError, setDecideError] = useState<string | null>(null);

  async function doDecide() {
    if (!deciding) return;
    const { payout, action } = deciding;
    setDecideBusy(true);
    setDecideError(null);
    try {
      const r = await api<{ ok: boolean; status: string; already?: boolean }>(
        `/admin/payouts/${payout.publicId}/${action}`,
        { method: "POST", body: JSON.stringify(action === "reject" ? { reason: rejectReason.trim() } : {}) },
      );
      setNote({
        tone: "ok",
        text: r.already
          ? `${payout.publicId} was already ${r.status} — nothing changed twice.`
          : action === "confirm-paid"
            ? `${payout.publicId} confirmed paid — ${ghs(payout.netMinor ?? payout.amountMinor)} to ${payout.destination.name}.`
            : `${payout.publicId} rejected — ${ghs(payout.amountMinor)} is back in the merchant's payout account.`,
      });
      setDeciding(null);
      setRejectReason("");
      load();
    } catch (e) {
      // Verbatim server reason, inside the dialog AND the banner —
      // never a silent/generic failure on a money decision.
      setDecideError((e as Error).message);
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setDecideBusy(false);
    }
  }

  /* ── Platform-wide withdrawals + payouts switches ─────────────
     Owner-only on the API (same guard as the payments toggle), so
     the cards simply never render for roles that cannot use them.
     Withdrawals (migration 017) gates NEW requests and automated
     queueing; payouts (migration 028) gates SENDING the approved
     queue — the two are independent, so payouts can stay open
     while withdrawals are paused. Marking a payout paid stays
     available under either pause: that is a human decision, not
     an automatic send. */
  const [wdEnabled, setWdEnabled] = useState<boolean | null>(null);
  const [wdBusy, setWdBusy] = useState(false);
  const [wdConfirm, setWdConfirm] = useState(false);
  const [poEnabled, setPoEnabled] = useState<boolean | null>(null);
  const [poBusy, setPoBusy] = useState(false);
  const [poConfirm, setPoConfirm] = useState(false);

  useEffect(() => {
    api<{ withdrawals_enabled?: boolean; payouts_enabled?: boolean }>("/admin/settings")
      .then((r) => {
        setWdEnabled(r.withdrawals_enabled !== false);
        setPoEnabled(r.payouts_enabled !== false);
      })
      .catch(() => {
        setWdEnabled(null);
        setPoEnabled(null);
      });
  }, []);

  async function doToggleWithdrawals(next: boolean) {
    setWdConfirm(false);
    setWdBusy(true);
    try {
      await api("/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ withdrawals_enabled: next }),
      });
      setWdEnabled(next);
      setNote({
        tone: "ok",
        text: next
          ? "Withdrawals are open — merchants can request payouts again."
          : "Withdrawals paused — merchants can no longer request new payouts.",
      });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setWdBusy(false);
    }
  }

  function toggleWithdrawals() {
    if (wdEnabled === null) return;
    // Pausing is the consequential direction: it gets a dialog.
    if (wdEnabled) setWdConfirm(true);
    else void doToggleWithdrawals(true);
  }

  async function doTogglePayouts(next: boolean) {
    setPoConfirm(false);
    setPoBusy(true);
    try {
      await api("/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ payouts_enabled: next }),
      });
      setPoEnabled(next);
      setNote({
        tone: "ok",
        text: next
          ? "Payout sending is open — approved gateway payouts will go out again."
          : "Payout sending paused — approved gateway payouts will wait until it reopens.",
      });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setPoBusy(false);
    }
  }

  function togglePayouts() {
    if (poEnabled === null) return;
    // Pausing is the consequential direction: it gets a dialog.
    if (poEnabled) setPoConfirm(true);
    else void doTogglePayouts(true);
  }

  const waiting = (rows ?? []).filter((p) => p.status === "pending" && p.providerKey === "manual").length;
  const hasManual = (rows ?? []).some((p) => p.providerKey === "manual");
  const visibleRows = (rows ?? []).filter((p) => !hideFinished || !FINISHED.includes(p.status));

  return (
    <div className="grid gap-6">
      <PageHeader title="Withdrawals">
        Gateway payouts send straight through — no approval lock.
        {waiting > 0 ? ` ${waiting} manual payout(s) waiting: pay the merchant, then confirm paid.` : ""}
      </PageHeader>

      {wdEnabled !== null && (
        <div className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Withdrawal requests</h2>
                <Pill tone={wdEnabled ? "mint" : "red"}>{wdEnabled ? "Open" : "Paused"}</Pill>
              </div>
              <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
{wdEnabled ? "Merchants can request withdrawals." : "Paused — no new withdrawal requests."}
              </p>
            </div>
            <Toggle on={wdEnabled} onClick={toggleWithdrawals} disabled={wdBusy} label={wdEnabled ? "Pause withdrawals" : "Reopen withdrawals"} />
          </div>
        </div>
      )}

      {poEnabled !== null && (
        <div className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Payout sending</h2>
                <Pill tone={poEnabled ? "mint" : "red"}>{poEnabled ? "Open" : "Paused"}</Pill>
              </div>
              <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
{poEnabled ? "Approved payouts send automatically. Manual payouts: pay outside kevPay, then mark paid." : "Paused — approved payouts wait until this reopens."}
              </p>
            </div>
            <Toggle on={poEnabled} onClick={togglePayouts} disabled={poBusy} label={poEnabled ? "Pause payout sending" : "Reopen payout sending"} />
          </div>
        </div>
      )}

      <FilterChips
        ariaLabel="Status filter"
        options={["", "pending", "approved", "processing", "paid", "failed", "rejected", "unknown"]
          .map((s) => ({ value: s, label: (s || "all").replace(/_/g, " ") }))}
        value={status}
        onChange={setStatus}
      />

      <div className="flex items-center gap-3 flex-wrap -mt-2">
        <button
          onClick={toggleHideFinished}
          className={`type-label text-[0.8rem] px-3.5 py-1.5 rounded-full border cursor-pointer ${
            hideFinished
              ? "border-[#D92D20]/60 text-[#111827] bg-[#D92D20]/10"
              : "border-[#e5e7eb] text-[#4b5563] hover:bg-[#f9fafb]"
          }`}
        >
          {hideFinished ? "Finished hidden · Show them" : "Clear finished"}
        </button>
        <span className="text-[0.78rem] text-[#6b7280]">
          View only — records are kept.
        </span>
      </div>

      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      {rows !== null && hasManual && (
        <p className="text-[0.82rem] text-[#4b5563] bg-white border border-[#e5e7eb] rounded-2xl px-4 py-3 -mb-3">
Manual withdrawals: pay the merchant yourself, then Confirm paid. Reject refunds the reserved amount.
        </p>
      )}

      <div className="grid gap-3">
        {rows === null && <LoadingState label="Loading withdrawals" />}
        {rows?.length === 0 && (
<EmptyState title="No withdrawals match" />
        )}

        {rows !== null && rows.length > 0 && visibleRows.length === 0 && (
<EmptyState title="All caught up">Finished withdrawals are hidden.</EmptyState>
        )}

        {visibleRows.map((p, i) => {
          // The amount a withdrawal is SHOWN as in admin is the
          // deducted amount — the net after the withdrawal
          // commission (owner's rule, 2026-10-08). The requested
          // gross and the commission are the breakdown, on the right.
          const shownMinor = p.netMinor ?? p.amountMinor;
          const showDay = i === 0 || dayKey(visibleRows[i - 1].requestedAt) !== dayKey(p.requestedAt);
          return (
            <Fragment key={p.id}>
              {showDay && (
                <p className="type-mono text-[0.66rem] tracking-[0.14em] uppercase text-[#6b7280] mt-3 first:mt-0">
                  {dayLabel(p.requestedAt)}
                </p>
              )}
              <article className={
                p.status === "paid"
                  ? "bg-white border border-[#e5e7eb] border-l-4 border-l-[#15803d] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]"
                  : p.status === "rejected"
                    ? "bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 opacity-60"
                    : "bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]"
              }>
              <div className="flex items-start gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-3 flex-wrap">
                    <span className={`type-display text-[1.5rem] leading-none text-[#111827]`}>{ghs(shownMinor)}</span>
                    <Pill tone={STATUS_TONE[p.status] ?? "neutral"}>{p.status.replace(/_/g, " ")}</Pill>
                    {p.providerKey === "manual" && <Pill tone="neutral">Manual</Pill>}
                  </div>
                  <p className={`text-[0.92rem] mt-2 text-[#111827]`}>{p.merchantName}</p>
                  <p className={`type-mono text-[0.74rem] mt-0.5 break-all text-[#4b5563]`}>
                    {p.destination.name} · {p.destination.account}
                    {p.destination.network && (
                      <> · <NetworkLogo network={p.destination.network} className="inline h-3.5 w-auto align-[-2px]" /> {p.destination.network}</>
                    )} · {p.publicId}
                  </p>
                  <p className={`type-mono text-[0.72rem] mt-0.5 text-[#6b7280]`}>
                    requested {new Date(p.requestedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                </div>

                <div className="ml-auto flex flex-col items-end gap-2">
                  {p.netMinor !== undefined && (
                    <div className="text-right">
                      <p className={`type-mono text-[0.62rem] uppercase tracking-[0.08em] text-[#6b7280]`}>Requested</p>
                      <p className={`type-mono text-[1rem] text-[#111827]`}>{ghs(p.amountMinor)}</p>
                      <p className={`type-mono text-[0.72rem] text-[#4b5563]`}>
                        commission {ghs(p.commissionMinor ?? "0")} · net is the headline figure
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Error text belongs on payouts that still need
                  attention. Once a payout is paid or the decision
                  is confirmed, the card drops the message (owner,
                  2026-10-09) — it stays readable in Details. */}
              {p.failureReason && ["failed", "unknown"].includes(p.status) && (
                <p className="text-[0.84rem] text-[#C62F35] mt-3">{p.failureReason}</p>
              )}

              <div className={`flex gap-2 flex-wrap mt-4 pt-4 border-t border-[#e5e7eb]`}>
                <button
                  onClick={() => setDetails(p)}
                  className="type-label text-[0.86rem] px-4 py-2 rounded-full border cursor-pointer border-[#e5e7eb] text-[#111827] hover:border-[#D92D20]/50 hover:text-[#D92D20]"
                >
                  Details
                </button>
                {["pending", "approved", "processing", "unknown", "failed"].includes(p.status) && (
                  <>
                    <button
                      onClick={() => setDeciding({ payout: p, action: "confirm-paid" })}
                      className="type-label text-[0.86rem] px-4 py-2 rounded-full border cursor-pointer border-[#15803d] bg-[#15803d] text-white hover:bg-[#166534]"
                    >
                      Confirm paid
                    </button>
                    {p.status !== "failed" && <button
                      onClick={() => { setRejectReason(""); setDeciding({ payout: p, action: "reject" }); }}
                      className="type-label text-[0.86rem] px-4 py-2 rounded-full border cursor-pointer border-[#e5e7eb] text-[#C62F35] hover:border-[#C62F35]/60"
                    >
                      Reject
                    </button>}
                  </>
                )}
              </div>
              </article>
            </Fragment>
          );
        })}
      </div>

      <p className="text-[0.82rem] text-[#4b5563]">Unknown = gateway never confirmed. Never auto re-sent — check the statement first.</p>

      <DetailsDialog
        payout={details}
        onClose={() => setDetails(null)}
      />

      <Dialog
        open={deciding !== null}
        onClose={() => setDeciding(null)}
        title={deciding?.action === "reject" ? "Reject this withdrawal?" : "Confirm paid?"}
      >
        {deciding && (
          <>
            <p className="text-[0.9rem] text-[#4b5563]">
              {deciding.action === "confirm-paid" ? (
                <>Only confirm after you have paid <strong className="text-[#111827]">{ghs(deciding.payout.netMinor ?? deciding.payout.amountMinor)}</strong> to{" "}
                <strong className="text-[#111827]">{deciding.payout.destination.name} · {deciding.payout.destination.account}</strong>
                {deciding.payout.destination.network ? ` (${deciding.payout.destination.network})` : ""} yourself.
                This marks {deciding.payout.publicId} paid and debits the merchant's payout account.</>
              ) : (
                <>{ghs(deciding.payout.amountMinor)} goes back to {deciding.payout.merchantName}'s payout account.
                The merchant is told it was rejected.</>
              )}
            </p>
            {decideError && (
              <p className="mt-3 rounded-xl border border-[#C62F35]/40 bg-[#C62F35]/5 px-3.5 py-2.5 text-[0.86rem] text-[#C62F35] break-words">{decideError}</p>
            )}
            {deciding.action === "reject" && (
              <input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason (optional, shown to the merchant)"
                className="mt-3 w-full rounded-xl border border-[#e5e7eb] px-3.5 py-2.5 text-[0.9rem] text-[#111827] outline-none focus:border-[#D92D20]/60"
              />
            )}
            <DialogActions>
              <DialogButton onClick={() => setDeciding(null)}>Cancel</DialogButton>
              <DialogButton
                tone={deciding.action === "reject" ? "stop" : "dark"}
                busy={decideBusy}
                onClick={() => void doDecide()}
              >
                {decideBusy ? "Working…" : deciding.action === "reject" ? "Reject + refund" : "Yes, I paid — confirm"}
              </DialogButton>
            </DialogActions>
          </>
        )}
      </Dialog>

      <Dialog open={wdConfirm} onClose={() => setWdConfirm(false)} title="Pause withdrawals?">
        <p className="text-[0.9rem] text-[#4b5563]">
No new withdrawal requests until you reopen.
        </p>
        <DialogActions>
          <DialogButton onClick={() => setWdConfirm(false)}>Keep open</DialogButton>
          <DialogButton tone="stop" busy={wdBusy} onClick={() => void doToggleWithdrawals(false)}>
            {wdBusy ? "Pausing…" : "Pause withdrawals"}
          </DialogButton>
        </DialogActions>
      </Dialog>

      <Dialog open={poConfirm} onClose={() => setPoConfirm(false)} title="Pause payout sending?">
        <p className="text-[0.9rem] text-[#4b5563]">
Approved payouts wait until you reopen. Nothing is lost.
        </p>
        <DialogActions>
          <DialogButton onClick={() => setPoConfirm(false)}>Keep open</DialogButton>
          <DialogButton tone="stop" busy={poBusy} onClick={() => void doTogglePayouts(false)}>
            {poBusy ? "Pausing…" : "Pause payout sending"}
          </DialogButton>
        </DialogActions>
      </Dialog>
    </div>
  );
}

/**
 * The full withdrawal record — everything an admin needs before
 * money moves: who it is for, exactly where it goes, the complete
 * amount split, where the request came from, and every decision
 * recorded so far (legacy rows only — no new payout waits on a
 * decision any more).
 */
function DetailsDialog({
  payout: p, onClose,
}: {
  payout: Payout | null;
  onClose: () => void;
}) {
  if (!p) return null;
  const gross = BigInt(p.amountMinor);
  const commission = BigInt(p.commissionMinor ?? "0");
  const rate = gross > 0n ? (Number(commission) / Number(gross)) * 100 : 0;
  const rows: Array<[string, React.ReactNode]> = [
    ["Status", p.status.replace(/_/g, " ")],
    ...(p.providerKey === "manual"
      ? [["Payment", "Manual — paid outside kevPay, then marked paid"] as [string, React.ReactNode]]
      : []),
    ["Merchant", `${p.merchantName} (${p.merchantPublicId})`],
    ...(p.merchantEmail ? [["Merchant email", p.merchantEmail] as [string, React.ReactNode]] : []),
    ["Send to", kindLabel(p.destination.kind)],
    ...(p.destination.network
      ? [[
          "Network",
          <span key="network" className="inline-flex items-center gap-1.5">
            <NetworkLogo network={p.destination.network} className="h-4 w-auto" />
            {p.destination.network}
          </span>,
        ] as [string, React.ReactNode]]
      : []),
    ["Account number", p.destination.account],
    ["Account name", p.destination.name],
    ["Requested amount", ghs(p.amountMinor)],
    ["Withdrawal commission", `${ghs(p.commissionMinor ?? "0")} (${rate.toFixed(1)}%)`],
    ["Net to send", ghs(p.netMinor ?? p.amountMinor)],
    ["Requested at", fmtDT(p.requestedAt)],
    ["Source", p.source === "auto_withdrawal" ? "Automatic nightly withdrawal" : "Merchant request"],
    ...(p.scheduledFor ? [["Scheduled for", fmtDT(p.scheduledFor)] as [string, string]] : []),
    ...(p.failureReason ? [["Failure reason", p.failureReason] as [string, string]] : []),
  ];
  return (
    <Dialog open onClose={onClose} title={`Withdrawal ${p.publicId}`}>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-[#6b7280]">{label}</dt>
            <dd className="text-[0.92rem] text-[#111827] mt-0.5 break-words">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 pt-4 border-t border-[#e5e7eb]">
        <p className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-[#6b7280] mb-2">Decision history</p>
        {p.decisions && p.decisions.length > 0 ? (
          <ul className="grid gap-2">
            {p.decisions.map((d, i) => (
              <li key={i} className="text-[0.86rem] text-[#4b5563]">
                <span className="text-[#111827]">{d.adminName}</span> — {d.decision === "approve" ? "approved" : "rejected"} · {fmtDT(d.at)}
                {d.note && <span className="block text-[0.82rem] italic mt-0.5">“{d.note}”</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[0.86rem] text-[#4b5563]">No decisions recorded yet.</p>
        )}
      </div>

      <DialogActions>
        <DialogButton onClick={onClose}>Close</DialogButton>
      </DialogActions>
    </Dialog>
  );
}
