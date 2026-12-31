"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useMe, useDemo } from "@/components/dashboard/Shell";
import { useToast } from "@/components/dashboard/Toasts";
import { Pill, Rows, Empty } from "@/components/dashboard/bits";
import { Button } from "@/components/ui/Button";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";
import { demoPayouts, demoMoves } from "@/lib/demo";
import { api, formatMoney, ApiError } from "@/lib/api";

interface Payout {
  id: string; amountMinor: string; commissionMinor: string; netMinor: string;
  currency: string; status: string; destination: string;
  requestedAt: string; completedAt: string | null; failureReason: string | null;
}

interface Move {
  id: string; amount_minor: number; commission_minor: number; net_minor: number;
  currency: string; created_at: string;
}

const SETTLED = ["completed", "paid", "succeeded", "disbursed"];

const inputCls = "px-3.5 py-2.5 rounded-xl bg-white border-2 border-gray-200 focus:border-[#D92D20] focus:ring-2 focus:ring-[#D92D20]/15 outline-none text-gray-900 placeholder:text-gray-500 text-[0.95rem] w-full";
const panelCls = "bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6 min-w-0";
const labelCls = "type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-600 block mb-1.5";

function noteCls(tone: "ok" | "warn"): string {
  return tone === "ok"
    ? "bg-[#15803d]/10 border border-[#15803d]/40 text-[#15803d] rounded-xl px-3.5 py-2.5 text-[0.85rem]"
    : "bg-[#E8A13A]/10 border border-[#E8A13A]/50 text-[#7A5510] rounded-xl px-3.5 py-2.5 text-[0.85rem]";
}

/**
 * Settlements — the payout-account flow (2026-10-14, fee model
 * updated 2026-10-15, approval lock removed 2026-11-27).
 *
 * Two accounts, both read from the ledger via /v1/me:
 *   main    (merchant_payable) — collections land here, net of the
 *           deposit fees taken when each payment settles.
 *   payout  (merchant_payout)  — the merchant moves money here;
 *           the withdrawal commission comes off the MOVE, so
 *           everything in this account can be sent in full.
 *           A send reserves the amount and parks as a pending
 *           manual payout: an admin pays the merchant, then
 *           confirms paid (reject refunds the reserved amount).
 *           The destination name is checked before anything is
 *           created, and a verified name replaces whatever was
 *           typed.
 *
 * Layout (2026-11-27): the money reads as a FLOW, not two account
 * cards — Main → Payout account → In flight, one strip with
 * arrows. The actions are a two-step journey in the same order the
 * money moves: FIRST fund the payout account (the deep-green lead
 * panel), THEN send it out. The history is ONE combined activity
 * list on the right, newest first, instead of two separate tables
 * stacked below.
 */
export default function Settlements() {
  const me = useMe();
  const demo = useDemo();
  const loadGen = useRef(0);
  const { toast } = useToast();

  const [payouts, setPayouts] = useState<Payout[] | null>(null);
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [feePercent, setFeePercent] = useState(5);
  const [platformFeePercent, setPlatformFeePercent] = useState(2);
  // The send fee on the gateway rail disbursements currently ride,
  // in basis points of the amount — quoted by /me/withdrawal-fee for
  // the same rail the API will resolve at send time. 0 on rails
  // where no send fee is deducted.
  const [sendFeeBps, setSendFeeBps] = useState(0);
  const [paused, setPaused] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Local copies of the two balances, seeded from /me and updated from
  // the move/disburse responses so the page never shows stale money.
  const [mainMinor, setMainMinor] = useState<string | null>(null);
  const [payoutMinorState, setPayoutMinorState] = useState<string | null>(null);

  useEffect(() => {
    if (me?.balances) {
      setMainMinor(me.balances.payableMinor ?? "0");
      setPayoutMinorState(me.balances.payoutMinor ?? "0");
    }
  }, [me?.balances]);

  const main = mainMinor ?? "0";
  const payoutBal = payoutMinorState ?? "0";
  const canTransact = me?.merchant?.status === "active" && !paused;

  // ── Reference data ───────────────────────────────────────────────────────
  useEffect(() => {
    api<{ withdrawal_fee_percent?: number; platform_fee_percent?: number; send_fee_bps?: number }>("/me/withdrawal-fee")
      .then((r) => {
        if (typeof r.withdrawal_fee_percent === "number") setFeePercent(r.withdrawal_fee_percent);
        if (typeof r.platform_fee_percent === "number") setPlatformFeePercent(r.platform_fee_percent);
        if (typeof r.send_fee_bps === "number") setSendFeeBps(r.send_fee_bps);
      })
      .catch(() => {});
    api<{ withdrawals_enabled?: boolean }>("/me/settings/auto-withdrawal")
      .then((r) => setPaused(r.withdrawals_enabled === false))
      .catch(() => {});
  }, []);

  const loadHistory = useCallback(() => {
    if (demo) {
      setPayouts(demoPayouts());
      setMoves(demoMoves());
      return;
    }
    const gen = ++loadGen.current;
    setHistoryError(null);
    api<{ data: Payout[] }>("/me/payouts")
      .then((r) => { if (gen === loadGen.current) setPayouts(r.data); })
      .catch((e) => { if (gen === loadGen.current) { setPayouts([]); setHistoryError(e instanceof ApiError ? e.message : "Could not load payout history."); } });
    api<{ moves: Move[] }>("/me/payout-account/moves")
      .then((r) => { if (gen === loadGen.current) setMoves(r.moves); })
      .catch((e) => { if (gen === loadGen.current) { setMoves([]); setHistoryError(e instanceof ApiError ? e.message : "Could not load payout history."); } });
  }, [demo]);
  /* Don't fire until /me has answered — a call fired while the
     Shell is still deciding demo vs live can resolve after the
     demo data lands and wipe it out. */
  useEffect(() => { if (me) loadHistory(); }, [loadHistory, me]);

  // ── Move: main → payout account ──────────────────────────────────────────
  const [moveCedis, setMoveCedis] = useState("");
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveNote, setMoveNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  const moveMinor = Math.round(Number(moveCedis || 0) * 100);
  const moveCommission = Number.isFinite(moveMinor) && moveMinor > 0 ? Math.floor((moveMinor * Math.round(feePercent * 100)) / 10_000) + Math.floor((moveMinor * Math.round(platformFeePercent * 100)) / 10_000) : 0; // withdrawal + platform, taken once at the move
  const moveNet = moveMinor - moveCommission;

  async function doMove(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!Number.isFinite(moveMinor) || moveMinor <= 0) {
      setMoveNote({ tone: "warn", text: "Enter an amount in cedis." });
      return;
    }
    if (demo) {
      if (moveMinor > Number(main)) {
        setMoveNote({ tone: "warn", text: "More than your main balance." });
        return;
      }
      setMainMinor(String(Number(main) - moveMinor));
      setPayoutMinorState(String(Number(payoutBal) + moveNet));
      setMoves((prev) => [
        { id: `move_demo_${Date.now()}`, amount_minor: moveMinor, commission_minor: moveCommission, net_minor: moveNet, currency: "GHS", created_at: new Date().toISOString() },
        ...(prev ?? []),
      ]);
      setMoveNote({ tone: "ok", text: `${formatMoney(moveNet, "GHS")} is now in your payout account.` });
      toast("Moved to payout account", `${formatMoney(moveNet, "GHS")} ready to send.`);
      setMoveCedis("");
      return;
    }
    setMoveBusy(true);
    setMoveNote(null);
    try {
      const r = await api<{ net_minor: number; commission_minor: number; payable_minor: number; payout_minor: number }>(
        "/me/payout-account/move",
        { method: "POST", body: JSON.stringify({ amount_minor: moveMinor, currency: "GHS" }) },
      );
      setMainMinor(String(r.payable_minor));
      setPayoutMinorState(String(r.payout_minor));
      setMoveNote({
        tone: "ok",
        text: `${formatMoney(r.net_minor, "GHS")} is now in your payout account.`,
      });
      toast("Moved to payout account", `${formatMoney(r.net_minor, "GHS")} ready to send.`);
      setMoveCedis("");
      loadHistory();
    } catch (err) {
      setMoveNote({ tone: "warn", text: err instanceof ApiError ? err.message : "Could not complete the move." });
    } finally {
      setMoveBusy(false);
    }
  }

  // ── Disburse: payout account → MoMo ──────────────────────────────────────
  const [sendCedis, setSendCedis] = useState("");
  const [network, setNetwork] = useState("MTN");
  const [msisdn, setMsisdn] = useState("");
  const [accountName, setAccountName] = useState("");
  const [useLast, setUseLast] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [sendNote, setSendNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  const sendMinor = Math.round(Number(sendCedis || 0) * 100);
  // The withdrawal commission came off the move into this account.
  // When a send fee applies, the fee is
  // DEDUCTED from the amount entered — the payout account is debited
  // exactly what is typed, and the recipient receives the rest. On
  // rails without one, the full amount lands.
  const sendFee = Number.isFinite(sendMinor) && sendMinor > 0 ? Math.floor((sendMinor * sendFeeBps) / 10_000) : 0;
  const sendNet = sendMinor - sendFee;
  const lastDestination = payouts?.find((r) => r.status !== "failed" && r.status !== "rejected") ?? null;

  async function doDisburse(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!Number.isFinite(sendMinor) || sendMinor <= 0) {
      setSendNote({ tone: "warn", text: "Enter an amount in cedis." });
      return;
    }
    if (!useLast && !msisdn.trim()) {
      setSendNote({ tone: "warn", text: "Enter the MoMo number." });
      return;
    }
    // No name check here: the account name is optional — the
    // wallet is checked server-side and a verified name replaces
    // whatever was typed (or a blank).
    if (demo) {
      if (sendMinor > Number(payoutBal)) {
        setSendNote({ tone: "warn", text: "More than your payout balance." });
        return;
      }
      const label = network === "MTN" ? "MTN MoMo" : network === "TELECEL" ? "Telecel Cash" : "AT Money";
      const dest = useLast ? (lastDestination?.destination ?? "MTN MoMo") : `${label} · ${msisdn.trim()}`;
      setPayoutMinorState(String(Number(payoutBal) - sendMinor));
      setPayouts((prev) => [
        {
          id: `payout_demo_${Date.now()}`, amountMinor: String(sendMinor), commissionMinor: "0",
          netMinor: String(sendNet), currency: "GHS", status: "processing",
          destination: dest, requestedAt: new Date().toISOString(), completedAt: null, failureReason: null,
        },
        ...(prev ?? []),
      ]);
      setSendNote({ tone: "ok", text: `${formatMoney(sendNet, "GHS")} is on its way to ${dest}.` });
      toast("Payout sent", `${formatMoney(sendNet, "GHS")} is on its way.`);
      setSendCedis("");
      return;
    }
    setSendBusy(true);
    setSendNote(null);
    try {
      const r = await api<{ id: string; message: string; status?: string }>("/me/payout-account/disburse", {
        method: "POST",
        body: JSON.stringify(
          useLast
            ? { amount_minor: sendMinor, use_last_destination: true }
            : { amount_minor: sendMinor, account: msisdn.trim(), account_name: accountName.trim(), network },
        ),
      });
      // No approval lock (owner order, 2026-11-27): every send goes
      // straight through at any amount — the API never returns
      // 'pending' for a new send any more, so there is no waiting
      // branch here. A legacy `pending` row still shows as pending
      // in the history until the worker sweep sends it.
      setSendNote({ tone: "ok", text: `${r.id}: ${r.message}` });
      toast(r.status === "pending" ? "Payout pending" : "Payout sent", r.message);
      // The request reserves its amount against the payout account
      // while it waits for confirmation; refresh history so the new
      // row (and its live status) shows.
      loadHistory();
      setTimeout(loadHistory, 4000);
      setSendCedis("");
    } catch (err) {
      setSendNote({ tone: "warn", text: err instanceof ApiError ? err.message : "Could not send." });
    } finally {
      setSendBusy(false);
    }
  }

  const awaiting = payouts?.filter((p) => !SETTLED.includes(p.status) && p.status !== "failed" && p.status !== "rejected").length ?? 0;

  /* While a payout is still in flight, re-read the list so a send
     flips to Paid on its own — no manual refresh. The interval
     starts only while something is unsettled and stops the moment
     everything is settled (owner order, 2026-11-27: watch it turn
     Paid). Demo data never polls. */
  useEffect(() => {
    if (demo || awaiting === 0) return;
    const t = setInterval(loadHistory, 10_000);
    return () => clearInterval(t);
  }, [awaiting, demo, loadHistory]);

  /* One combined activity list: moves and payouts together, newest
     first, each row tagged with what it is — instead of two
     separate history tables. */
  const activity = (moves === null || payouts === null) ? null : [
    ...moves.map((m) => ({
      key: `m-${m.id}`, at: m.created_at, kind: "move" as const,
      amountMinor: String(m.net_minor), currency: m.currency,
      detail: `${formatMoney(m.amount_minor, m.currency)} moved · commission ${formatMoney(m.commission_minor, m.currency)}`,
      status: null as string | null, note: null as string | null,
    })),
    ...payouts.map((p) => ({
      key: `p-${p.id}`, at: p.requestedAt, kind: "payout" as const,
      amountMinor: p.netMinor, currency: p.currency,
      detail: `to ${p.destination}`,
      status: p.status,
      note:
        p.status === "pending"
          ? "Pending — queued to be paid to your MoMo number. The amount is reserved from your payout account; kevPay confirms here once it lands."
          : p.status === "sending"
          ? "Sending — if the payout wallet is short, this completes on its own once it is funded. Nothing for you to do."
          : p.failureReason && (p.status === "failed" || p.status === "unknown" || p.status === "rejected")
            ? p.failureReason
            : null,
    })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  return (
    <>
      {historyError && <p role="alert" className="text-[0.85rem] text-[#C62F35] bg-[#FDECEC] border border-[#E5484D]/35 rounded-xl px-3.5 py-2.5 mb-4">Couldn&apos;t load settlement history — {historyError}</p>}
    <div className="grid grid-cols-1 gap-5 sm:gap-6">
      <div>
        <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-1.5">Payouts</p>
        <h1 className="font-extrabold text-[1.5rem] sm:text-[1.8rem]">Settlements</h1>
        <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
        <p className="text-[0.86rem] sm:text-[0.89rem] text-gray-600 mt-3">
          Move money to your payout account, then send it to a MoMo number.
        </p>
      </div>

      {paused && (
        <p className={noteCls("warn")}>
          Movements and disbursements are currently paused by kevPay. Your balances are safe — please try again later.
        </p>
      )}

      {/* ── The money flow: Main → Payout account → In flight ────────
          One strip with arrows, not two account cards. */}
      <section className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] px-4 py-5 sm:px-6 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-0">
          <div className="min-w-0 flex-1">
            <span className={labelCls}>Collections · main</span>
            <span className="font-extrabold text-[1.5rem] sm:text-[1.7rem] lg:text-[2.1rem] leading-none block break-words text-gray-900">{formatMoney(main, "GHS")}</span>
            <span className="block mt-2 text-[0.78rem] text-gray-600">Collections land here.</span>
          </div>
          <span aria-hidden="true" className="hidden sm:flex items-center justify-center w-8 h-8 mx-3 rounded-full bg-[#FEF3F2] text-[#D92D20] shrink-0"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2 8h11M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
          <div className="min-w-0 flex-1 sm:border-l sm:border-gray-200 sm:pl-6 pt-4 sm:pt-0 border-t sm:border-t-0 border-gray-200">
            <span className={labelCls}>Payout account</span>
            <span className="font-extrabold text-[1.5rem] sm:text-[1.7rem] lg:text-[2.1rem] leading-none block break-words text-gray-900">{formatMoney(payoutBal, "GHS")}</span>
            <span className="block mt-2 text-[0.78rem] text-gray-600">Ready to send in full — nothing more taken.</span>
          </div>
          <span aria-hidden="true" className="hidden sm:flex items-center justify-center w-8 h-8 mx-3 rounded-full bg-[#FEF3F2] text-[#D92D20] shrink-0"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2 8h11M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
          <div className="min-w-0 flex-1 sm:border-l sm:border-gray-200 sm:pl-6 pt-4 sm:pt-0 border-t sm:border-t-0 border-gray-200">
            <span className={labelCls}>In flight</span>
            <span className="font-extrabold text-[1.5rem] sm:text-[1.7rem] lg:text-[2.1rem] leading-none block break-words text-gray-900">{awaiting}</span>
            <span className="block mt-2 text-[0.78rem] text-gray-600">
              {awaiting === 0 ? "Nothing being processed." : awaiting === 1 ? "payout being processed." : "payouts being processed."}
            </span>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 sm:gap-6 items-start">
        {/* ── Actions, left: fund first, then send — the order the
            money moves in. The payout depends on the move, so the
            move leads the page. ─────────────────────────────── */}
        <div className="lg:col-span-3 grid grid-cols-1 gap-5 sm:gap-6 min-w-0">
          {/* ── Move panel — the lead action, on dark ─── */}
          <section className="bg-gradient-to-br from-[#D92D20] to-[#912018] text-white rounded-2xl shadow-[0_8px_28px_rgba(217,45,32,0.28)] p-4 sm:p-6 min-w-0">
            <span className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-400 block mb-1.5">First · fund</span>
            <h2 className="font-bold text-[1.05rem] mb-1 text-white">Move to payout account</h2>
            <p className="text-[0.84rem] text-white/75 leading-relaxed mb-4">
              Move money out of your main balance — what lands in your payout account is yours to send in full, with nothing more taken.
            </p>
            <form onSubmit={doMove} className="grid gap-3">
              <div>
                <label className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-white/70 block mb-1.5" htmlFor="move-amount">Amount (GH₵)</label>
                <input
                  id="move-amount"
                  className={inputCls}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={moveCedis}
                  onChange={(e) => setMoveCedis(e.target.value)}
                />
                <span className="block mt-1.5 text-[0.76rem] text-white/60">
                  Main balance: {formatMoney(main, "GHS")}
                </span>
              </div>
              {moveMinor > 0 && (
                <div className="text-[0.85rem] text-white/85 leading-relaxed bg-white/10 rounded-xl px-3.5 py-2.5">
                  <div className="flex justify-between"><span>Commission ({feePercent}% + {platformFeePercent}% platform)</span><span>− {formatMoney(moveCommission, "GHS")}</span></div>
                  <div className="flex justify-between mt-1"><span>Lands in payout account</span><span className="text-white">{formatMoney(moveNet, "GHS")}</span></div>
                </div>
              )}
              <div className="form-actions">
                <Button type="submit" variant="white" disabled={!canTransact || moveBusy}>
                  {moveBusy ? "Moving…" : "Move money"}
                </Button>
              </div>
              {moveNote && <p className="bg-white/10 border border-white/25 text-white rounded-xl px-3.5 py-2.5 text-[0.85rem]">{moveNote.text}</p>}
              {!canTransact && !paused && (
                <p className="text-[0.8rem] text-white/70">Available once your business verification is approved.</p>
              )}
            </form>
          </section>

          {/* ── Disburse panel ─────────────────────────────────────── */}
          <section className={panelCls}>
            <span className={labelCls}>Then · send</span>
            <h2 className="font-bold text-[1.05rem] mb-1">Send to MoMo</h2>
            <p className="text-[0.84rem] text-gray-600 leading-relaxed mb-4">
              Send from your payout account to a mobile money number. The amount is reserved and queued for payment; the status updates here once it lands.
            </p>
            <form onSubmit={doDisburse} className="grid gap-3">
              <div>
                <label className={labelCls} htmlFor="send-amount">Amount (GH₵)</label>
                <input
                  id="send-amount"
                  className={inputCls}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={sendCedis}
                  onChange={(e) => setSendCedis(e.target.value)}
                />
                <span className="block mt-1.5 text-[0.76rem] text-gray-500">
                  Payout account balance: {formatMoney(payoutBal, "GHS")}
                </span>
              </div>
              {sendMinor > 0 && (
                <div className="text-[0.85rem] text-gray-600 leading-relaxed bg-gray-50 rounded-xl px-3.5 py-2.5">
                  <div className="flex justify-between"><span>Will be sent</span><span className="text-gray-700">{formatMoney(sendNet, "GHS")}</span></div>
                </div>
              )}
              {lastDestination && (
                <label className="flex items-center gap-2.5 text-[0.86rem] text-gray-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useLast}
                    onChange={(e) => setUseLast(e.target.checked)}
                    className="w-4 h-4 accent-[#D92D20]"
                  />
                  Send to my last number ({lastDestination.destination})
                </label>
              )}
              {!useLast && (
                <>
                  <div>
                    <span className={labelCls} id="send-network-label">Network</span>
                    <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby="send-network-label">
                      {([
                        ["MTN", "MTN"],
                        ["TELECEL", "Telecel"],
                        ["AIRTELTIGO", "AirtelTigo"],
                      ] as const).map(([value, label]) => {
                        const selected = network === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setNetwork(value)}
                            aria-pressed={selected}
                            className={`flex items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2.5 transition-colors cursor-pointer ${
                              selected
                                ? "border-[#D92D20] bg-[#FEF3F2]"
                                : "border-gray-200 bg-white hover:border-gray-400"
                            }`}
                          >
                            <NetworkLogo network={value} className="h-4 w-auto shrink-0" />
                            <span className="text-[0.82rem] font-semibold text-gray-900 truncate">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="send-number">MoMo number</label>
                    <input
                      id="send-number"
                      className={inputCls}
                      inputMode="tel"
                      placeholder="05X XXX XXXX"
                      value={msisdn}
                      onChange={(e) => setMsisdn(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="send-name">Account name (optional)</label>
                    <input
                      id="send-name"
                      className={inputCls}
                      placeholder="Leave blank — we check the name on the wallet"
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                    />
                    <span className="block mt-1.5 text-[0.76rem] text-gray-500">
                      We verify the name on the wallet before sending, so you can leave this blank.
                    </span>
                  </div>
                </>
              )}
              <div className="form-actions">
                <Button type="submit" variant="dark" disabled={!canTransact || sendBusy}>
                  {sendBusy ? "Sending…" : "Send payout"}
                </Button>
              </div>
              {sendNote && <p className={noteCls(sendNote.tone)}>{sendNote.text}</p>}
            </form>
          </section>

        </div>

        {/* ── Recent activity, right: one list, moves + payouts ────── */}
        <section className="lg:col-span-2 lg:sticky lg:top-[89px] bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-5 min-w-0">
          <h2 className="font-bold text-[1.05rem] mb-1">Recent activity</h2>
          <p className="text-[0.82rem] text-gray-600 mb-4">Moves and payouts, newest first.</p>
          {activity === null ? (
            <Rows />
          ) : activity.length === 0 ? (
            <Empty title="Nothing yet" body="Move money from your main balance, or send a payout, and it will show here." />
          ) : (
            <div>
              {activity.map((a) => (
                <div key={a.key} className="py-3 border-b border-gray-200 last:border-b-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`type-mono text-[0.64rem] px-2 py-0.5 rounded-full border ${
                      a.kind === "move"
                        ? "border-gray-300 bg-gray-100 text-gray-700"
                        : "border-[#15803d]/40 bg-[#15803d]/10 text-[#15803d]"
                    }`}>
                      {a.kind === "move" ? "move" : "payout"}
                    </span>
                    <span className="type-mono text-[0.7rem] text-gray-500">{new Date(a.at).toLocaleString("en-GB")}</span>
                    <span className="ml-auto text-[0.92rem] text-gray-900 break-words">{formatMoney(a.amountMinor, a.currency)}</span>
                    {a.status && (
                      <span className="shrink-0"><Pill status={a.status} /></span>
                    )}
                  </div>
                  <p className="text-[0.8rem] text-gray-600 mt-1.5 truncate">{a.detail}</p>
                  {a.note && (
                    <p className={`text-[0.78rem] mt-1 leading-relaxed ${a.status === "sending" || a.status === "pending" ? "text-gray-600" : "text-[#F0858A]"}`}>{a.note}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
    </>
  );
}
