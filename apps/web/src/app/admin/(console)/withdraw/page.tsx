"use client";

import { useEffect, useState } from "react";
import { api, ApiError, ghs } from "@/lib/api";
import { LoadingState, Notice, PageHeader } from "@/components/admin/ui";

/**
 * Admin direct withdrawal (owner order 2026-11-28).
 *
 * The admin pulls money straight from the gateway float to any
 * MoMo number — the manual, on-demand twin of the auto-sweep.
 * No commission on this path (the 5% is the merchant rate; the
 * admin takes their own money in full), so the amount shown is
 * the amount sent: net == gross. Max GH₵10,000 per withdrawal,
 * enforced by the endpoint.
 *
 * Pause bypass (owner order 2026-11-28): admin withdrawals send
 * straight through the payouts pause — the pause gates merchant
 * payouts only, never this tab.
 *
 * One spare form (title + fields + button, no paragraph). The
 * call goes same-origin through the Next.js /api/v1 rewrite
 * with the kevpay_admin session cookie — never straight at
 * the Railway host, no key anywhere in the page. A fresh
 * Idempotency-Key rides every submit, and the button is
 * disabled while the request is in flight, so a double-tap
 * cannot double-send.
 *
 * finance and owner only: the endpoint guards with
 * payouts.approve, and this page probes GET /admin/payouts
 * (payouts.read — held by finance and owner, nobody else) on
 * mount. A role that cannot withdraw sees the plain note and
 * no form, never a form that pretends it can.
 *
 * Live balance (owner order 2026-11-28): the card on the
 * RIGHT of the form shows the LIVE gateway available balance —
 * the same float, read the same way, as the withdrawal float
 * check (GET /v1/admin/balance, a live read on every call, no
 * caching). Two columns on desktop, stacked below the form on
 * phones. A failed read clears the card to "Balance
 * unavailable" — the page never shows a stale number. The
 * balance re-reads after a successful withdrawal, and the
 * Refresh button re-reads it on demand. An amount above the
 * shown balance warns plainly before submit; the submit still
 * goes through and the endpoint refuses it with 400.
 */

const NETWORKS = [
  { value: "MTN", label: "MTN" },
  { value: "TELECEL", label: "Telecel" },
  { value: "AIRTELTIGO", label: "AT (AirtelTigo)" },
] as const;

/** "5000" / "5000.50" → pesewas. Null when the text is not a plain amount. */
function ghsToMinor(value: string): number | null {
  const m = value.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}

function withdrawErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "migration_required") {
      return "Migration 041 has not been run yet — withdrawals are unavailable until it is run.";
    }
    if (e.status === 403) return "Only finance and owner accounts can withdraw.";
    return e.message;
  }
  return e instanceof Error ? e.message : "Something went wrong. Nothing was sent.";
}

interface WithdrawResult {
  id: string;
  status: string;
  amount_minor: number;
  commission_minor: number;
  net_minor: number;
  destination: { account: string; name: string; network: string | null };
  provider_ref: string | null;
  message: string;
}

const inputCls =
  "w-full px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.92rem]";

export default function AdminWithdrawPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState("");
  const [network, setNetwork] = useState<string>("MTN");
  const [accountName, setAccountName] = useState("");
  const [narration, setNarration] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [result, setResult] = useState<WithdrawResult | null>(null);
  // Live gateway float: null = not loaded yet, "unavailable" = the
  // read failed — the card then says so instead of showing a
  // number that might be stale.
  const [balance, setBalance] = useState<{ minor: number } | "unavailable" | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);

  useEffect(() => {
    api("/admin/payouts")
      .then(() => setAllowed(true))
      .catch((e) => {
        // A 403 here means the role holds neither payouts.read
        // nor payouts.approve — it cannot withdraw, so the form
        // never renders for it. Any other failure (a blip, the
        // backend down) must not lock the form: the submit will
        // surface the real answer.
        setAllowed(!(e instanceof ApiError && e.status === 403));
      });
  }, []);

  const loadBalance = async () => {
    setBalanceLoading(true);
    try {
      const b = await api<{ available_minor: number }>("/admin/balance");
      setBalance({ minor: b.available_minor });
    } catch {
      // Never show a stale number: a failed read clears the
      // balance to the unavailable state, even if an earlier
      // read succeeded.
      setBalance("unavailable");
    } finally {
      setBalanceLoading(false);
    }
  };

  useEffect(() => {
    if (allowed === true) void loadBalance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  const minor = ghsToMinor(amount);
  const overBalance =
    minor != null && minor > 0 && balance !== null && balance !== "unavailable" && minor > balance.minor;

  const submit = async () => {
    if (submitting) return;
    if (minor == null || minor <= 0) {
      setNote({ tone: "error", text: "Enter an amount in GH₵, e.g. 5000." });
      return;
    }
    if (!account.trim()) {
      setNote({ tone: "error", text: "Enter the destination MoMo number." });
      return;
    }
    setSubmitting(true);
    setNote(null);
    setResult(null);
    try {
      const r = await api<WithdrawResult>("/admin/withdraw", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          amount_minor: minor,
          account: account.trim(),
          network,
          account_name: accountName.trim() || undefined,
          narration: narration.trim() || undefined,
        }),
      });
      setResult(r);
      setNote({ tone: "ok", text: r.message });
      setAmount("");
      setAccount("");
      setAccountName("");
      setNarration("");
      // The float moved — re-read the balance so the card
      // shows the new number.
      void loadBalance();
    } catch (e) {
      setNote({ tone: "error", text: withdrawErrorMessage(e) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid gap-6">
      <PageHeader title="Withdraw">
        To a MoMo number — no commission, the entered amount is sent in full.
      </PageHeader>

      {allowed === null && <LoadingState label="Loading withdraw" />}

      {allowed === false && (
        <Notice tone="warn">Only finance and owner accounts can withdraw.</Notice>
      )}

      {allowed === true && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,560px)_320px] items-start">
          <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5">
            <div className="grid gap-4">
              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Amount (GH₵)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="5000"
                  autoComplete="off"
                  className={inputCls}
                />
                {minor != null && minor > 0 && (
                  <span className="type-mono text-[0.78rem] text-[#166534]">
                    You withdraw {ghs(minor)} — sent in full.
                  </span>
                )}
                {overBalance && (
                  <span className="type-mono text-[0.78rem] text-[#b45309]">
                    More than the available balance — the withdrawal will be refused.
                  </span>
                )}
              </label>

              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">MoMo number</span>
                <input
                  type="tel"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  placeholder="0248774213"
                  autoComplete="off"
                  className={inputCls}
                />
              </label>

              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Network</span>
                <select
                  value={network}
                  onChange={(e) => setNetwork(e.target.value)}
                  className={inputCls}
                >
                  {NETWORKS.map((n) => (
                    <option key={n.value} value={n.value}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Account name (optional)</span>
                <input
                  type="text"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="Name on the wallet"
                  autoComplete="off"
                  className={inputCls}
                />
              </label>

              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Narration (optional)</span>
                <input
                  type="text"
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  placeholder="e.g. owner draw"
                  autoComplete="off"
                  className={inputCls}
                />
              </label>

              <div>
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={submitting}
                  className="type-label w-full sm:w-auto text-[0.86rem] px-6 py-3 rounded-full bg-[#D92D20] text-white shadow-[0_10px_24px_-12px_rgba(217,45,32,0.8)] hover:bg-[#B42318] cursor-pointer disabled:opacity-40 transition"
                >
                  {submitting ? "Sending…" : "Withdraw"}
                </button>
              </div>
            </div>
          </section>

          <aside className="bg-[#FDECEC]/50 border border-[#D92D20]/20 rounded-2xl p-4 sm:p-5">
            <p className="type-mono text-[0.66rem] text-[#4b5563] uppercase tracking-[0.1em]">
              Available balance
            </p>
            {balance === null && (
              <p className="text-[0.88rem] text-[#4b5563] mt-2">Loading balance…</p>
            )}
            {balance === "unavailable" && (
              <p className="text-[0.88rem] text-[#991b1b] mt-2">
                Balance unavailable — could not reach the gateway.
              </p>
            )}
            {balance !== null && balance !== "unavailable" && (
              <p className="text-[1.5rem] text-[#111827] mt-1">{ghs(balance.minor)}</p>
            )}
            <p className="text-[0.82rem] text-[#4b5563] mt-2">
              Live balance.
            </p>
            <button
              type="button"
              onClick={() => void loadBalance()}
              disabled={balanceLoading}
              className="type-label text-[0.82rem] mt-3 px-4 py-2 rounded-full border-2 border-[#e5e7eb] text-[#111827] hover:border-[#D92D20]/50 hover:text-[#D92D20] cursor-pointer disabled:opacity-40"
            >
              {balanceLoading ? "Refreshing…" : "Refresh"}
            </button>
          </aside>
        </div>
      )}

      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      {result && (
        <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 max-w-[560px]">
          <p className="type-mono text-[0.66rem] text-[#4b5563] uppercase tracking-[0.1em] mb-1.5">
            Withdrawal {result.status}
          </p>
          <p className="text-[1.15rem] text-[#111827]">
            {ghs(result.net_minor)} sent in full to {result.destination.account}
            {result.destination.name ? ` (${result.destination.name})` : ""}
          </p>
          <p className="text-[0.82rem] text-[#4b5563] mt-2">
            {result.provider_ref ? `Reference: ${result.provider_ref}` : `ID: ${result.id}`}
          </p>
        </section>
      )}
    </div>
  );
}
