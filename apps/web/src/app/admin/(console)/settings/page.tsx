"use client";

import { useEffect, useState, useCallback } from "react";
import { api, ApiError } from "@/lib/api";
import { LoadingState, Notice, PageHeader, Pill, Toggle } from "@/components/admin/ui";

/**
 * One Wallet is the only gateway. Admin Settings shows this one
 * card — secret key + enable toggle + connection test — and there
 * is no gateway selector: the active gateway is fixed to
 * One Wallet. Documented fields only: secret key + enable toggle.
 * There is NO webhook-secret field — One Wallet signs callbacks
 * with Ed25519, verified server-side. Base URL is fixed/read-only.
 *
 * Secrets are masked on read and never round-trip: an empty secret
 * field on save means "keep the stored one". The show/hide toggle
 * reveals only what the operator just typed, never the stored
 * secret. Admin-only on the API, so a non-admin sees the access
 * message instead of the form.
 */
interface OneWalletView {
  configured: boolean;
  api_key_masked: string | null;
  is_active?: boolean;
  live?: boolean;
  registered?: boolean;
  key_mode?: string | null;
  enabled: boolean;
  webhook_url: string | null;
  webhook_registered_at?: string | null;
  webhook_register_status?: string | null;
  last_webhook_at?: string | null;
  last_webhook_status?: string | null;
  base_url?: string | null;
  updated_at: string | null;
}

interface CommissionView {
  customer_fee_bps: number; settlement_fee_bps: number;
  withdrawal_commission_bps: number; payout_platform_fee_bps: number;
}
interface OneWalletTestResult {
  ok: boolean;
  status: number | null;
  message: string;
}

const ONEWALLET_BASE_URL = "https://www.onenwallet.com/v1";

export default function SettingsPage() {
  const [owView, setOwView] = useState<OneWalletView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [owSecretKey, setOwSecretKey] = useState("");
  const [showOwSecretKey, setShowOwSecretKey] = useState(false);
  const [owSaving, setOwSaving] = useState(false);
  const [owToggling, setOwToggling] = useState(false);
  const [owTesting, setOwTesting] = useState(false);
  const [owCopied, setOwCopied] = useState(false);
  const [owTestResult, setOwTestResult] = useState<OneWalletTestResult | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [commission, setCommission] = useState<Record<string, string>>({});
  const [commissionSaving, setCommissionSaving] = useState(false);

  const load = useCallback(() => {
    api<OneWalletView>("/admin/settings/onewallet")
      .then((r) => { setOwView(r); setOwSecretKey(""); setLoadError(null); })
      .catch((e) => {
        setLoadError(
          e instanceof ApiError && (e.status === 401 || e.status === 403)
            ? "Only admins can see settings. Sign in with an admin account."
            : (e as Error).message,
        );
      });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api<CommissionView>("/admin/settings").then((r) => setCommission({
      customer_fee_bps: String(r.customer_fee_bps / 100),
      settlement_fee_bps: String(r.settlement_fee_bps / 100),
      withdrawal_commission_bps: String(r.withdrawal_commission_bps / 100),
      payout_platform_fee_bps: String(r.payout_platform_fee_bps / 100),
    })).catch(() => {});
  }, []);
  async function saveCommission() {
    setCommissionSaving(true); setNote(null);
    try {
      const body: Record<string, number> = {};
      for (const [k, v] of Object.entries(commission)) {
        const n = Number(v);
        if (v.trim() === "" || Number.isNaN(n) || n < 0 || n > 100) throw new Error("Enter percentages between 0 and 100.");
        body[k] = Math.round(n * 100);
      }
      await api("/admin/settings", { method: "PATCH", body: JSON.stringify(body) });
      setNote({ tone: "ok", text: "Commission saved. Homepage and new payments/payouts use the new rates now." });
    } catch (e) { setNote({ tone: "error", text: (e as Error).message }); }
    finally { setCommissionSaving(false); }
  }

  async function saveOneWallet() {
    setNote(null);
    setOwTestResult(null);
    if (!owView?.configured && !owSecretKey) {
      setNote({ tone: "error", text: "First save needs the One Wallet secret key." });
      return;
    }
    setOwSaving(true);
    try {
      const body: Record<string, string> = {};
      if (owSecretKey) body.api_key = owSecretKey;
      const saved = await api<OneWalletView>("/admin/settings/onewallet", {
        method: "PUT",
        body: JSON.stringify(body),
      });
      setOwView(saved);
      setOwSecretKey("");
      setLoadError(null);
      setNote({ tone: "ok", text: "One Wallet secret key saved." });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setOwSaving(false);
    }
  }

  async function toggleOneWallet() {
    if (!owView) return;
    const next = !owView.enabled;
    setOwToggling(true);
    try {
      const saved = await api<OneWalletView>("/admin/settings/onewallet", {
        method: "PUT",
        body: JSON.stringify({ enabled: next }),
      });
      setOwView(saved);
      setNote({
        tone: "ok",
        text: saved.live
          ? "One Wallet is LIVE."
          : next
            ? "One Wallet enabled — save a secret key to go live."
            : "One Wallet is off. Collections stay off until it is enabled again.",
      });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setOwToggling(false);
    }
  }

  async function testOneWallet() {
    setOwTestResult(null);
    setOwTesting(true);
    try {
      const r = await api<OneWalletTestResult>("/admin/settings/onewallet/test", { method: "POST" });
      setOwTestResult(r);
    } catch (e) {
      setOwTestResult({ ok: false, status: null, message: (e as Error).message });
    } finally {
      setOwTesting(false);
    }
  }

  async function copyOneWalletWebhookUrl() {
    if (!owView?.webhook_url) return;
    try {
      await navigator.clipboard.writeText(owView.webhook_url);
    } catch {
      const el = document.getElementById("onewallet-webhook-url");
      if (el) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      return;
    }
    setOwCopied(true);
    setTimeout(() => setOwCopied(false), 2000);
  }

  const owLive = Boolean(owView?.live);
  const inputCls =
    "w-full px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] text-[#111827] placeholder:text-[#9ca3af] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.92rem] transition";

  return (
    <div className="grid gap-6">
      <PageHeader title="Settings">
        Commission + One Wallet.
      </PageHeader>

      {loadError && <Notice tone="error">{loadError}</Notice>}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      {owView === null && !loadError && <LoadingState label="Loading settings" />}


      <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
        <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Commission</h2>
        <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1">
          Paying and payouts. Saved rates apply immediately to homepage, new payments and new payouts.
          Per-merchant withdrawal override still wins for that merchant.
        </p>
        <div className="grid gap-4 mt-4 sm:grid-cols-2">
          {([
            ["customer_fee_bps", "Customer fee on paying (%)", "Added on top — customer pays"],
            ["settlement_fee_bps", "Settlement commission (%)", "Deducted from merchant when payment settles"],
            ["withdrawal_commission_bps", "Withdrawal commission (%)", "Default on payouts/withdrawals"],
            ["payout_platform_fee_bps", "Payout platform fee (%)", "Platform fee on every payout (move + auto)"],
          ] as const).map(([key, label, hint]) => (
            <label key={key} className="grid gap-1.5 min-w-0">
              <span className="type-label text-[0.82rem] text-[#111827]">{label}</span>
              <input type="number" min="0" max="100" step="0.01" inputMode="decimal"
                value={commission[key] ?? ""}
                onChange={(e) => setCommission((c) => ({ ...c, [key]: e.target.value }))}
                className={inputCls} />
              <span className="text-[0.72rem] text-[#6b7280]">{hint}</span>
            </label>
          ))}
        </div>
        <button onClick={() => void saveCommission()} disabled={commissionSaving}
          className="type-label text-[0.86rem] px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] cursor-pointer disabled:opacity-40 transition mt-5">
          {commissionSaving ? "Saving…" : "Save commission"}
        </button>
      </section>

      {(owView !== null || loadError) && (
        <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">One Wallet</h2>
                <Pill tone={owLive ? "green" : owView?.enabled ? "warn" : "neutral"}>
                  {owLive ? "LIVE" : "Not live"}
                </Pill>
                {owView && (
                  <Pill tone={owView.configured ? "mint" : "warn"}>
                    {owView.configured ? "Key saved" : "No key"}
                  </Pill>
                )}
              </div>
              <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1">
                Active gateway: One Wallet (fixed). Direct MoMo prompt.
                Secret key only — no webhook secret.
              </p>
            </div>
            <Toggle
              on={Boolean(owView?.enabled)}
              onClick={() => void toggleOneWallet()}
              disabled={owToggling || !owView}
              label={owView?.enabled ? "Disable One Wallet" : "Enable One Wallet"}
            />
          </div>

          <div className="grid gap-4 mt-4 sm:grid-cols-2">
            <label className="grid gap-1.5 min-w-0">
              <span className="type-label text-[0.82rem] text-[#111827]">Secret key</span>
              <span className="flex gap-2">
                <input
                  type={showOwSecretKey ? "text" : "password"}
                  value={owSecretKey}
                  onChange={(e) => setOwSecretKey(e.target.value)}
                  placeholder={owView?.api_key_masked ?? "Paste the secret key"}
                  autoComplete="off"
                  className={`${inputCls} min-w-0 flex-1`}
                />
                <button
                  type="button"
                  onClick={() => setShowOwSecretKey((v) => !v)}
                  className="shrink-0 type-label text-[0.82rem] px-3 py-2 rounded-xl border border-[#e5e7eb] text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20] cursor-pointer"
                >
                  {showOwSecretKey ? "Hide" : "Show"}
                </button>
              </span>
              {owView?.api_key_masked && (
                <span className="type-mono text-[0.72rem] text-[#6b7280]">Stored: {owView.api_key_masked}</span>
              )}
            </label>

            <label className="grid gap-1.5 min-w-0">
              <span className="type-label text-[0.82rem] text-[#111827]">Base URL</span>
              <input
                type="text"
                readOnly
                value={owView?.base_url || ONEWALLET_BASE_URL}
                aria-label="One Wallet base URL (read-only)"
                className={`${inputCls} bg-[#f9fafb] text-[#4b5563] type-mono text-[0.82rem]`}
              />
              <span className="type-mono text-[0.72rem] text-[#6b7280]">Fixed — read-only.</span>
            </label>
          </div>

          <div className="grid gap-1.5 mt-4">
            <span className="type-label text-[0.82rem] text-[#111827]">Webhook URL</span>
            {owView?.webhook_url ? (
              <div className="flex items-center gap-2 min-w-0">
                <code
                  id="onewallet-webhook-url"
                  className="flex-1 min-w-0 type-mono text-[0.78rem] text-[#111827] bg-[#f9fafb] border border-[#e5e7eb] rounded-xl px-3 py-2.5 break-all"
                >
                  {owView.webhook_url}
                </code>
                <button
                  type="button"
                  onClick={() => void copyOneWalletWebhookUrl()}
                  className="shrink-0 type-label text-[0.82rem] px-3 py-2.5 rounded-xl border border-[#e5e7eb] text-[#111827] hover:border-[#D92D20]/50 hover:text-[#D92D20] cursor-pointer"
                >
                  {owCopied ? "Copied" : "Copy"}
                </button>
              </div>
            ) : (
              <p className="text-[0.84rem] text-[#4b5563]">Your callback host + /provider/onewallet/callback</p>
            )}
            <p className="text-[0.78rem] text-[#6b7280]">
              Saving the key or Test connection auto-registers this URL with One Wallet.
              If that fails, register it manually: One Wallet dashboard → Developers → Webhooks.
              No webhook secret — Ed25519 verified.
            </p>
            <p className="text-[0.78rem] text-[#6b7280]">
              Webhook registration: {owView?.webhook_register_status ?? "not attempted yet"}
              {owView?.webhook_registered_at ? ` · ${new Date(owView.webhook_registered_at).toLocaleString("en-GB")}` : ""}
              {" · "}Last webhook received: {owView?.last_webhook_at ? `${new Date(owView.last_webhook_at).toLocaleString("en-GB")} (${owView.last_webhook_status ?? "unknown"})` : "none yet"}
            </p>
          </div>

          <div className="flex gap-2 flex-wrap mt-5">
            <button
              onClick={() => void saveOneWallet()}
              disabled={owSaving || !owView}
              className="type-label text-[0.86rem] px-5 py-2.5 rounded-full bg-[#D92D20] text-white shadow-[0_10px_24px_-12px_rgba(217,45,32,0.8)] hover:bg-[#B42318] cursor-pointer disabled:opacity-40 transition"
            >
              {owSaving ? "Saving…" : "Save secret key"}
            </button>
            <button
              onClick={() => void testOneWallet()}
              disabled={owTesting || !owView?.configured}
              className="type-label text-[0.86rem] px-5 py-2.5 rounded-full border border-[#D92D20]/50 text-[#111827] hover:bg-[#FDECEC] cursor-pointer disabled:opacity-40 transition"
            >
              {owTesting ? "Testing…" : "Test connection"}
            </button>
          </div>
          {owView?.updated_at && (
            <p className="text-[0.78rem] text-[#6b7280] mt-2">
              Last saved {new Date(owView.updated_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.
            </p>
          )}
          {owTestResult && (
            <p
              role="status"
              className={`text-[0.87rem] rounded-xl px-4 py-3 border mt-4 ${
                owTestResult.ok
                  ? "bg-[#15803d]/10 border-[#15803d]/40 text-[#166534]"
                  : "bg-[#FDECEC] border-[#E5484D]/50 text-[#C62F35]"
              }`}
            >
              {owTestResult.ok ? "Passed" : "Failed"} — {owTestResult.message}
              {owTestResult.status !== null ? ` [HTTP ${owTestResult.status}]` : ""}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
