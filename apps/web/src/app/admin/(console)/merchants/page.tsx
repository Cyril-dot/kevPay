"use client";

import { useEffect, useState, useCallback } from "react";
import { api, ApiError, ghs } from "@/lib/api";
import { Dialog, DialogActions, DialogButton } from "@/components/admin/Dialog";
import { fetchPricing } from "@/components/home/LivePricing";
import { EmptyState, FilterChips, LoadingState, Notice, PageHeader, Pill } from "@/components/admin/ui";

interface Merchant {
  id: string; publicId: string; legalName: string; tradingName: string | null; status: string; createdAt: string;
  documentsUploaded: number; documentsApproved: number; payableMinor: string; liveCharges: number;
  feeKevpayBpsOverride: number | null; feeReserveBpsOverride: number | null;
}

/** Platform defaults, mirrored for display: FEE_KEVPAY_BPS / FEE_RESERVE_BPS. */
export const DEFAULT_FEE_BPS = 500;
export const DEFAULT_RESERVE_BPS = 500;

const STATUS_TONE: Record<string, "mint" | "warn" | "red" | "neutral"> = {
  active: "mint",
  pending_kyb: "warn",
  kyb_rejected: "red",
  suspended: "red",
  pending_email: "neutral",
  pending_profile: "neutral",
  closed: "neutral",
};

type ReasonAction = { merchant: Merchant; action: "reject" | "suspend" | "reinstate" };

const bpsToPct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/**
 * The merchant command view.
 *
 * One card per merchant carrying the numbers an operator actually
 * decides with: what we owe them, the commission rate they are on —
 * editable here (finance/owner) instead of in SQL, which is where
 * it lived before the PATCH /admin/merchants/:id/fees endpoint
 * existed — plus live charges and documents.
 *
 * Role gates mirror the backend exactly (CAPABILITIES in
 * packages/identity/src/auth.ts): suspend/reinstate and KYB
 * decisions are reviewer + owner; fee edits are finance + owner.
 * The role comes from /admin/overview's viewer field; if that
 * cannot be read, actions stay visible and the API's own 403 is
 * what the operator sees — the page never invents a permission
 * the backend did not grant.
 */
export default function MerchantsPage() {
  const [rows, setRows] = useState<Merchant[] | null>(null);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<ReasonAction | null>(null);
  const [feesFor, setFeesFor] = useState<Merchant | null>(null);
  const [defaultFeeBps, setDefaultFeeBps] = useState(DEFAULT_FEE_BPS);
  useEffect(() => { fetchPricing().then((p) => setDefaultFeeBps(p.withdrawalCommissionBps)); }, []);

  const load = useCallback(() => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (search) q.set("q", search);
    api<{ data: Merchant[] }>(`/admin/merchants?${q}`).then((r) => setRows(r.data)).catch((e) => { setRows([]); setNote({ tone: "error", text: `Could not load merchants: ${(e as Error).message}` }); });
  }, [status, search]);

  useEffect(() => { load(); }, [load]);

  // The viewer's role, for gating the controls the backend would
  // refuse anyway. Failure leaves role null = "unknown".
  useEffect(() => {
    api<{ viewer: { role: string } }>("/admin/overview")
      .then((r) => setRole(r.viewer.role))
      .catch(() => setRole(null));
  }, []);

  const canSuspend = role === null || role === "reviewer" || role === "owner";
  const canDecide = role === null || role === "reviewer" || role === "owner";
  const canFees = role === null || role === "finance" || role === "owner";

  async function simpleAct(m: Merchant, action: "approve") {
    setBusy(m.publicId);
    try {
      await api(`/admin/merchants/${m.publicId}/${action}`, { method: "POST", body: JSON.stringify({}) });
      setNote({ tone: "ok", text: `${m.legalName}: ${action} recorded.` });
      load();
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function reasonAct(text: string) {
    if (!reasonFor) return;
    const { merchant: m, action } = reasonFor;
    setBusy(m.publicId);
    try {
      await api(`/admin/merchants/${m.publicId}/${action}`, {
        method: "POST",
        body: JSON.stringify({ reason: text, note: text }),
      });
      setNote({ tone: "ok", text: `${m.legalName}: ${action} recorded.` });
      setReasonFor(null);
      load();
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="Merchants">
        Check documents before approving — approval lets an account take real money.
      </PageHeader>

      <div className="flex flex-col gap-2 items-stretch sm:flex-row sm:flex-wrap sm:items-center min-w-0">
        <FilterChips
          ariaLabel="Status filter"
          options={[
            { value: "", label: "all" },
            { value: "pending_kyb", label: "pending kyb" },
            { value: "active", label: "active" },
            { value: "suspended", label: "suspended" },
            { value: "kyb_rejected", label: "kyb rejected" },
          ]}
          value={status}
          onChange={setStatus}
        />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, trading name, id, email or phone"
          aria-label="Search merchants"
          className="sm:ml-auto w-full sm:w-auto px-3.5 py-2 rounded-full bg-white border border-[#e5e7eb] text-[0.86rem] placeholder:text-[#6b7280] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none"
        />
      </div>

      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      {rows === null && <LoadingState label="Loading merchants" />}
      {rows?.length === 0 && (
<EmptyState title="No merchants match" />
      )}

      <div className="grid gap-3">
        {rows?.map((m) => {
          const effectiveFee = m.feeKevpayBpsOverride ?? defaultFeeBps;
          return (
            <article key={m.id} className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
              <div className="flex items-start gap-3 flex-wrap">
                <div className="min-w-0">
                  <h2 className="type-label text-[1rem] text-[#111827] leading-snug">{m.legalName}</h2>
                  {m.tradingName && m.tradingName !== m.legalName && (
                    <p className="text-[0.8rem] text-[#4b5563]">trades as {m.tradingName}</p>
                  )}
                  <p className="type-mono text-[0.7rem] text-[#6b7280]">{m.publicId}</p>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <Pill tone={STATUS_TONE[m.status] ?? "neutral"}>{m.status.replace(/_/g, " ")}</Pill>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-3 mt-4">
                <Figure
                  label="Commission rate"
                  value={bpsToPct(effectiveFee)}
                  hint={m.feeKevpayBpsOverride === null ? "platform default" : "custom"}
                />
                {/* What we owe them. The first thing anyone should
                    look at before suspending an account. */}
                <Figure label="Owed to merchant" value={ghs(m.payableMinor)} />
                <Figure label="Live charges" value={String(m.liveCharges)} />
                <Figure label="Documents" value={`${m.documentsApproved}/${m.documentsUploaded} approved`} />
              </div>

              <div className="flex gap-2 flex-wrap mt-4 pt-4 border-t border-[#e5e7eb]">
                {m.status === "pending_kyb" && canDecide && (
                  <>
                    <ActionButton onClick={() => simpleAct(m, "approve")} busy={busy === m.publicId} tone="go">Approve</ActionButton>
                    <ActionButton onClick={() => setReasonFor({ merchant: m, action: "reject" })} busy={busy === m.publicId} tone="stop">Reject</ActionButton>
                  </>
                )}
                {m.status === "active" && canSuspend && (
                  <ActionButton onClick={() => setReasonFor({ merchant: m, action: "suspend" })} busy={busy === m.publicId} tone="stop">Suspend</ActionButton>
                )}
                {m.status === "suspended" && canSuspend && (
                  <ActionButton onClick={() => setReasonFor({ merchant: m, action: "reinstate" })} busy={busy === m.publicId} tone="go">Reinstate</ActionButton>
                )}
                {canFees && (
                  <ActionButton onClick={() => setFeesFor(m)} busy={busy === m.publicId} tone="neutral">Edit commission</ActionButton>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <p className="text-[0.82rem] text-[#4b5563]">Suspension stops new activity; money owed stays owed.</p>

      <ReasonDialog target={reasonFor} onClose={() => setReasonFor(null)} onSubmit={reasonAct} busy={busy !== null} />
      <FeesDialog
        merchant={feesFor}
        defaultFeeBps={defaultFeeBps}
        onClose={() => setFeesFor(null)}
        onSaved={(msg) => { setNote({ tone: "ok", text: msg }); load(); }}
        onError={(msg) => setNote({ tone: "error", text: msg })}
      />
    </div>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <p className="type-mono text-[0.62rem] text-[#6b7280] uppercase tracking-[0.08em]">{label}</p>
      <p className="type-mono text-[0.95rem] mt-0.5 text-[#111827]">{value}</p>
      {hint && <p className="text-[0.7rem] text-[#6b7280]">{hint}</p>}
    </div>
  );
}

function ActionButton({
  children, onClick, busy, tone,
}: { children: React.ReactNode; onClick: () => void; busy: boolean; tone: "go" | "stop" | "neutral" }) {
  const tones = {
    go: "bg-[#D92D20] border-[#D92D20] text-white hover:bg-[#B42318]",
    stop: "border-[#E5484D]/50 text-[#C62F35] hover:bg-[#E5484D]/10",
    neutral: "border-[#e5e7eb] text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20]",
  };
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className={`type-label text-[0.82rem] px-3.5 py-2 rounded-full border cursor-pointer transition-colors disabled:opacity-40 ${tones[tone]}`}
    >
      {children}
    </button>
  );
}

/**
 * Reason capture for suspend / reject / reinstate.
 *
 * A rejection or suspension without a recorded reason is useless
 * to the merchant and indefensible to a regulator — the API
 * refuses an empty reason for suspend and reject, and so does
 * this dialog. Reinstate takes an optional note.
 */
function ReasonDialog({
  target, onClose, onSubmit, busy,
}: {
  target: ReasonAction | null;
  onClose: () => void;
  onSubmit: (text: string) => void;
  busy: boolean;
}) {
  const [text, setText] = useState("");
  useEffect(() => { if (target) setText(""); }, [target]);

  if (!target) return null;
  const { merchant: m, action } = target;
  const required = action !== "reinstate";
  const titles = {
    reject: `Reject ${m.legalName}`,
    suspend: `Suspend ${m.legalName}`,
    reinstate: `Reinstate ${m.legalName}`,
  };
  const bodies = {
    reject: "The merchant will be told this reason. Their application stays on record.",
    suspend: "Suspension is immediate: live keys stop working and open sessions are revoked. Money already owed stays owed. The merchant will be told this reason.",
    reinstate: "The merchant returns to active and can take payments again. A note is kept on the audit record.",
  };

  return (
    <Dialog open onClose={onClose} title={titles[action]}>
      <p className="text-[0.9rem] text-[#4b5563]">{bodies[action]}</p>
      <label className="grid gap-1.5 mt-4">
        <span className="type-label text-[0.82rem] text-[#111827]">{required ? "Reason" : "Note (optional)"}</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          autoFocus
          placeholder={action === "reinstate" ? "Why is this account coming back?" : "Why is this happening?"}
          className="px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.92rem] resize-none"
        />
      </label>
      <DialogActions>
        <DialogButton onClick={onClose}>Cancel</DialogButton>
        <DialogButton
          tone={action === "reinstate" ? "go" : "stop"}
          busy={busy}
          onClick={() => { if (!required || text.trim()) onSubmit(text.trim()); }}
        >
          {busy ? "Saving…" : `${action[0].toUpperCase()}${action.slice(1)}`}
        </DialogButton>
      </DialogActions>
    </Dialog>
  );
}

/**
 * The commission editor.
 *
 * Commission and reserve are edited side by side but labelled as
 * what they are: the commission is kevPay's revenue; the
 * reserve is a rolling withholding credited back to the merchant
 * later. Conflating the two in one "fee" field is how merchants
 * end up believing they were charged 12% when they were charged
 * 5% and withheld 5%.
 */
function FeesDialog({
  merchant: m, onClose, onSaved, onError, defaultFeeBps,
}: {
  merchant: Merchant | null;
  defaultFeeBps: number;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [feePct, setFeePct] = useState("");
  const [reservePct, setReservePct] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!m) return;
    setFeePct(((m.feeKevpayBpsOverride ?? defaultFeeBps) / 100).toString());
    setReservePct(((m.feeReserveBpsOverride ?? DEFAULT_RESERVE_BPS) / 100).toString());
    setError(null);
  }, [m]);

  if (!m) return null;

  const parseBps = (s: string): number | null => {
    const n = Number(s);
    if (s.trim() === "" || Number.isNaN(n) || n < 0 || n > 100) return null;
    return Math.round(n * 100);
  };

  async function save(clear: boolean) {
    if (!m) return;
    const feeBps = clear ? null : parseBps(feePct);
    const reserveBps = clear ? null : parseBps(reservePct);
    if (!clear && (feeBps === null || reserveBps === null)) {
      setError("Enter percentages between 0 and 100 (two decimals at most).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/merchants/${m.publicId}/fees`, {
        method: "PATCH",
        body: JSON.stringify({ fee_bps: feeBps, reserve_bps: reserveBps }),
      });
      onSaved(clear
        ? `${m.legalName}: back on the platform defaults (${bpsToPct(defaultFeeBps)} commission, ${bpsToPct(DEFAULT_RESERVE_BPS)} reserve).`
        : `${m.legalName}: commission ${bpsToPct(feeBps!)}, reserve ${bpsToPct(reserveBps!)} — future charges only.`);
      onClose();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : (e as Error).message;
      setError(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Commission — ${m.legalName}`}>
      <p className="text-[0.9rem] text-[#4b5563]">
        {m.feeKevpayBpsOverride === null
          ? <>Currently on the platform default of <b>{bpsToPct(defaultFeeBps)}</b>.</>
          : <>Currently on a custom rate of <b>{bpsToPct(m.feeKevpayBpsOverride)}</b>.</>}
        {" "}Changes apply to future charges only.
      </p>

      <div className="grid gap-4 mt-4">
        <label className="grid gap-1.5">
          <span className="type-label text-[0.82rem] text-[#111827]">Commission (%)</span>
          <input
            type="number" min="0" max="100" step="0.05"
            value={feePct}
            onChange={(e) => setFeePct(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.95rem] type-mono"
          />
          <span className="text-[0.76rem] text-[#6b7280]">What kevPay earns on each collection.</span>
        </label>
        <label className="grid gap-1.5">
          <span className="type-label text-[0.82rem] text-[#111827]">Rolling reserve (%)</span>
          <input
            type="number" min="0" max="100" step="0.05"
            value={reservePct}
            onChange={(e) => setReservePct(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.95rem] type-mono"
          />
          <span className="text-[0.76rem] text-[#6b7280]">
            Withheld from settlements and credited back later. Not revenue — kept separate on purpose.
          </span>
        </label>
      </div>

      {error && <p role="alert" className="text-[0.85rem] text-[#C62F35] mt-3">{error}</p>}

      <DialogActions>
        <DialogButton onClick={() => save(true)} busy={busy}>Use defaults</DialogButton>
        <DialogButton onClick={onClose}>Cancel</DialogButton>
        <DialogButton tone="dark" onClick={() => save(false)} busy={busy}>{busy ? "Saving…" : "Save rates"}</DialogButton>
      </DialogActions>
    </Dialog>
  );
}
