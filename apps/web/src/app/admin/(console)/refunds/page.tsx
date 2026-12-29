"use client";

import { Fragment, useEffect, useState, useCallback } from "react";
import { api, ApiError, ghs } from "@/lib/api";
import { Dialog, DialogActions, DialogButton } from "@/components/admin/Dialog";
import { EmptyState, FilterChips, LoadingState, Notice, PageHeader, Pill } from "@/components/admin/ui";

interface Refund {
  public_id: string;
  status: string;
  amount_minor: string;
  charged_minor: string;
  customer_msisdn: string;
  provider_ref: string;
  reason: string | null;
  refund_ref: string | null;
  failure_reason: string | null;
  created_at: string;
  decided_at: string | null;
  merchant_name: string;
  charge_public_id: string;
}

const fmtDT = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, new Date())) return "Today";
  if (sameDay(d, new Date(Date.now() - 86_400_000))) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
};

const STATUS_TONE: Record<string, "mint" | "warn" | "red" | "neutral" | "indigo"> = {
  sent: "mint",
  approved: "indigo",
  pending: "warn",
  rejected: "neutral",
  failed: "red",
};

type DecideTarget = { refund: Refund; action: "approve" | "reject" } | null;

/**
 * Customer refund requests (owner order, 2026-10-19).
 *
 * Every row was verified at creation against a real succeeded
 * payment (provider reference + the number that paid), so this page
 * is a decision, not an investigation. Approving sends the refund
 * from the kevPay wallet immediately and texts the customer;
 * the amount shown is the refund amount (the requested basis —
 * what the merchant was credited), with the charged amount beside
 * it because the difference is the customer's 3% and the customer
 * will ask about it.
 */
export default function RefundsPage() {
  const [rows, setRows] = useState<Refund[] | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [target, setTarget] = useState<DecideTarget>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ data: Refund[] }>(`/admin/refunds${status ? `?status=${status}` : ""}`);
      setRows(r.data);
    } catch (err) {
      setNote({ tone: "error", text: err instanceof ApiError ? err.message : "Could not load refund requests." });
      setRows([]);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  const decide = async () => {
    if (!target) return;
    const { refund, action } = target;
    setBusy(refund.public_id);
    setNote(null);
    try {
      const r = await api<{ ok: boolean; status: string; refund_ref?: string; message?: string }>(
        `/admin/refunds/${refund.public_id}/${action}`,
        { method: "POST", body: JSON.stringify({}) },
      );
      if (r.status === "sent") {
        setNote({ tone: "ok", text: `Refund of ${ghs(refund.amount_minor)} sent to ${refund.customer_msisdn} (provider ref ${r.refund_ref ?? "—"}).` });
      } else if (r.status === "rejected") {
        setNote({ tone: "ok", text: "Refund request rejected." });
      } else if (r.status === "approved") {
        setNote({ tone: "warn", text: r.message ?? "The send was accepted by the gateway but has not settled yet — verify before re-sending." });
      } else {
        setNote({ tone: "error", text: r.message ?? `The refund ${r.status}.` });
      }
      setTarget(null);
      await load();
    } catch (err) {
      setNote({ tone: "error", text: err instanceof ApiError ? err.message : "The decision failed." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-5">
      <PageHeader title="Refunds">
        Approving sends the refund at once.
      </PageHeader>

      <FilterChips
        ariaLabel="Filter refunds by status"
        value={status}
        onChange={setStatus}
        options={[
          { value: "", label: "All" },
          { value: "pending", label: "Pending" },
          { value: "approved", label: "Approved" },
          { value: "sent", label: "Sent" },
          { value: "rejected", label: "Rejected" },
          { value: "failed", label: "Failed" },
        ]}
      />

      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      <div className="grid gap-3">
        {rows === null && <LoadingState label="Loading refunds" />}
        {rows?.length === 0 && (
<EmptyState title="No refund requests match" />
        )}

        {rows?.map((r, i) => {
          const showDay = i === 0 || dayKey(rows[i - 1].created_at) !== dayKey(r.created_at);
          const actionable = r.status === "pending" || (r.status === "approved" && !r.refund_ref);
          return (
            <Fragment key={r.public_id}>
              {showDay && (
                <p className="type-mono text-[0.66rem] tracking-[0.14em] uppercase text-[#6b7280] mt-3 first:mt-0">
                  {dayLabel(r.created_at)}
                </p>
              )}
              <article className={
                r.status === "sent"
                  ? "bg-white border border-[#e5e7eb] border-l-4 border-l-[#15803d] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]"
                  : r.status === "rejected"
                    ? "bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 opacity-60"
                    : "bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]"
              }>
                <div className="flex items-start gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-3 flex-wrap">
                      <span className={`type-display text-[1.5rem] leading-none text-[#111827]`}>{ghs(r.amount_minor)}</span>
                      <Pill tone={STATUS_TONE[r.status] ?? "neutral"}>{r.status}</Pill>
                      <span className={`type-mono text-[0.72rem] text-[#6b7280]`}>charged {ghs(r.charged_minor)}</span>
                    </div>
                    <p className={`text-[0.92rem] mt-2 text-[#111827]`}>{r.merchant_name}</p>
                    <p className={`type-mono text-[0.74rem] mt-0.5 break-all text-[#4b5563]`}>
                      {r.customer_msisdn} · payment {r.provider_ref} · charge {r.charge_public_id}
                    </p>
                    {r.reason && <p className={`text-[0.84rem] mt-1 text-[#4b5563]`}>“{r.reason}”</p>}
                    {r.refund_ref && (
                      <p className={`type-mono text-[0.72rem] mt-0.5 text-[#374151]`}>refund ref {r.refund_ref}</p>
                    )}
                    {r.failure_reason && (
                      <p className={`type-mono text-[0.72rem] mt-0.5 break-all text-[#C62F35]`}>{r.failure_reason}</p>
                    )}
                    <p className={`type-mono text-[0.72rem] mt-0.5 text-[#6b7280]`}>
                      requested {fmtDT(r.created_at)}{r.decided_at ? ` · decided ${fmtDT(r.decided_at)}` : ""}
                    </p>
                  </div>

                  {actionable && (
                    <div className="ml-auto flex gap-2">
                      <button
                        type="button"
                        onClick={() => setTarget({ refund: r, action: "reject" })}
                        className="text-[0.84rem] px-3.5 py-2 rounded-full border bg-[#f9fafb] border-[#e5e7eb] text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20] transition-colors"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => setTarget({ refund: r, action: "approve" })}
                        className="text-[0.84rem] px-3.5 py-2 rounded-full border bg-[#D92D20] border-[#D92D20] text-white font-medium hover:bg-[#B42318] transition-colors"
                      >
                        {r.status === "approved" ? "Retry send" : "Approve & send"}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            </Fragment>
          );
        })}
      </div>

      <Dialog open={target !== null} onClose={() => setTarget(null)} title={target?.action === "approve" ? "Send this refund?" : "Reject this request?"}>
        {target?.action === "approve" ? (
          <p className="text-[0.9rem] text-[#4b5563]">
            {ghs(target.refund.amount_minor)} will be sent from the kevPay wallet to {target.refund.customer_msisdn} immediately.
            This cannot be undone.
          </p>
        ) : (
          <p className="text-[0.9rem] text-[#4b5563]">
            No money will move. The request will be marked rejected.
          </p>
        )}
        <DialogActions>
          <DialogButton onClick={() => setTarget(null)}>Cancel</DialogButton>
          <DialogButton
            tone={target?.action === "approve" ? "go" : "stop"}
            busy={busy !== null}
            onClick={() => void decide()}
          >
            {target?.action === "approve" ? "Send refund" : "Reject request"}
          </DialogButton>
        </DialogActions>
      </Dialog>
    </div>
  );
}
