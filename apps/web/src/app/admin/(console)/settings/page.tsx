"use client";

import { useEffect, useState, useCallback } from "react";
import { api, ApiError } from "@/lib/api";
import { LoadingState, Notice, PageHeader, Pill, Toggle } from "@/components/admin/ui";

interface YebeckView {
  configured: boolean;
  api_key_masked: string | null;
  callback_token_masked: string | null;
  webhook_url: string | null;
  updated_at: string | null;
  environment: string;
  ingress_token_env_set: boolean;
  ingress_token_matches_env: boolean | null;
  max_disbursement_minor: number;
  max_withdrawal_minor: number;
}

/**
 * One Wallet gateway (admin only — this name never appears on
 * any customer-facing surface). Documented fields only: secret
 * key + enable toggle. There is NO webhook-secret field — One
 * Wallet signs callbacks with Ed25519, verified server-side.
 * Base URL is fixed/read-only.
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
  base_url?: string | null;
  updated_at: string | null;
}

interface OneWalletTestResult {
  ok: boolean;
  status: number | null;
  message: string;
}

const ONEWALLET_BASE_URL = "https://www.onenwallet.com/v1";

interface PlatformSettings {
  active_gateway?: string;
}

interface SweepWalletView {
  id: string;
  admin_user_id: string;
  admin_name: string;
  destination_kind: "mobile_money" | "bank";
  account_number: string;
  network: string | null;
  bank_code: string | null;
  account_name: string;
  created_at: string;
}

interface SweepSettingsView {
  threshold_minor: string;
  wallets: SweepWalletView[];
}

interface TestResult {
  ok: boolean;
  environment: string;
  status: number | null;
  message: string;
}

interface ReloadResult {
  ok: boolean;
  registered: boolean;
  source: string;
  error?: string;
  environment: string;
}

/**
 * Yebeck gateway settings (live only — no sandbox, no test keys).
 *
 * Admin-only on the API (guard("*") on every endpoint here), so a
 * non-admin hitting this page gets a 401/403 from the backend and
 * sees the access message below instead of the form — same pattern
 * as the payouts page, no separate client-side auth scheme.
 *
 * Secrets are masked on read (•••• + last 4) and never round-trip:
 * an empty secret field on save means "keep the stored one", and
 * the API rejects a masked value outright, so the form never sends
 * the display value back. The show/hide toggle reveals only what
 * the operator just typed, never the stored secret.
 */
export default function SettingsPage() {
  const [view, setView] = useState<YebeckView | null>(null);
  const [activeGateway, setActiveGateway] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [apiKey, setApiKey] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  // Payout limits, in GH₵ as typed (the API stores minor units).
  const [maxDisbursement, setMaxDisbursement] = useState("");
  const [maxWithdrawal, setMaxWithdrawal] = useState("");

  // One Wallet card state — mirrors the Yebeck pattern below:
  // masked on read, empty secret on save keeps the stored one.
  const [owView, setOwView] = useState<OneWalletView | null>(null);
  const [owLoadError, setOwLoadError] = useState<string | null>(null);
  const [owSecretKey, setOwSecretKey] = useState("");
  const [showOwSecretKey, setShowOwSecretKey] = useState(false);
  const [owSaving, setOwSaving] = useState(false);
  const [owToggling, setOwToggling] = useState(false);
  const [owTesting, setOwTesting] = useState(false);
  const [owCopied, setOwCopied] = useState(false);
  const [owTestResult, setOwTestResult] = useState<OneWalletTestResult | null>(null);

  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  // Auto-sweep (owner order, 2026-11-27): the platform float out
  // of the gateway to an admin wallet at the threshold.
  const [sweep, setSweep] = useState<SweepSettingsView | null>(null);
  const [sweepThreshold, setSweepThreshold] = useState("");
  const [walletKind, setWalletKind] = useState<"mobile_money" | "bank">("mobile_money");
  const [walletAccount, setWalletAccount] = useState("");
  const [walletNetwork, setWalletNetwork] = useState<"MTN" | "TELECEL" | "AIRTELTIGO">("MTN");
  const [walletBankCode, setWalletBankCode] = useState("");
  const [walletName, setWalletName] = useState("");
  const [savingSweep, setSavingSweep] = useState(false);
  const [savingWallet, setSavingWallet] = useState(false);
  const [removingWallet, setRemovingWallet] = useState(false);

  const load = useCallback(() => {
    api<YebeckView>("/admin/settings/yebeck")
      .then((r) => {
        setView(r);
        setApiKey("");
        setMaxDisbursement(String((r.max_disbursement_minor ?? 1000000) / 100));
        setMaxWithdrawal(String((r.max_withdrawal_minor ?? 1000000) / 100));
      })
      .catch((e) => {
        setLoadError(
          e instanceof ApiError && (e.status === 401 || e.status === 403)
            ? "Only admins can see settings. Sign in with an admin account."
            : (e as Error).message,
        );
      });
    api<PlatformSettings>("/admin/settings")
      .then((r) => setActiveGateway(r.active_gateway ?? "blupay"))
      .catch(() => setActiveGateway(null));
    api<OneWalletView>("/admin/settings/onewallet")
      .then((r) => { setOwView(r); setOwSecretKey(""); setOwLoadError(null); })
      .catch((e) => setOwLoadError((e as Error).message));
    api<SweepSettingsView>("/admin/settings/sweep")
      .then((r) => {
        setSweep(r);
        setSweepThreshold(String(Number(r.threshold_minor ?? 500000) / 100));
      })
      .catch(() => setSweep(null));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function save() {
    setNote(null);
    setTestResult(null);
    if (!view?.configured && !apiKey) {
      setNote({ tone: "error", text: "First save needs the live API key." });
      return;
    }
    const disbursementMinor = maxDisbursement.trim() === "" ? undefined : Math.round(Number(maxDisbursement) * 100);
    const withdrawalMinor = maxWithdrawal.trim() === "" ? undefined : Math.round(Number(maxWithdrawal) * 100);
    for (const [label, v] of [["Max disbursement", disbursementMinor], ["Max withdrawal", withdrawalMinor]] as const) {
      if (v !== undefined && (!Number.isInteger(v) || v < 0)) {
        setNote({ tone: "error", text: `${label} must be a non-negative amount in GH₵.` });
        return;
      }
    }
    setSaving(true);
    try {
      const body: Record<string, string | number> = {};
      if (apiKey) body.api_key = apiKey;
      if (disbursementMinor !== undefined) body.max_disbursement_minor = disbursementMinor;
      if (withdrawalMinor !== undefined) body.max_withdrawal_minor = withdrawalMinor;
      const saved = await api<YebeckView>("/admin/settings/yebeck", {
        method: "PUT",
        body: JSON.stringify(body),
      });
      setView(saved);
      setApiKey("");
      setMaxDisbursement(String((saved.max_disbursement_minor ?? 1000000) / 100));
      setMaxWithdrawal(String((saved.max_withdrawal_minor ?? 1000000) / 100));
      setNote({ tone: "ok", text: "Yebeck credentials saved. Applying them now…" });
      await reload();
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function reload() {
    setReloading(true);
    try {
      const r = await api<ReloadResult>("/admin/settings/yebeck/reload", { method: "POST" });
      setNote({
        tone: r.ok ? "ok" : "error",
        text: r.ok
          ? `Yebeck is live with the saved credentials (source: ${r.source}, ${r.environment}).`
          : `Reload did not register Yebeck${r.error ? `: ${r.error}` : "."}`,
      });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setReloading(false);
    }
  }

  async function testConnection() {
    setTestResult(null);
    setTesting(true);
    try {
      const r = await api<TestResult>("/admin/settings/yebeck/test", { method: "POST" });
      setTestResult(r);
    } catch (e) {
      setTestResult({ ok: false, environment: view?.environment ?? "test", status: null, message: (e as Error).message });
    } finally {
      setTesting(false);
    }
  }

  async function toggleGateway() {
    if (activeGateway === null) return;
    const next = activeGateway === "yebeck" ? "blupay" : "yebeck";
    setToggling(true);
    try {
      await api("/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ active_gateway: next }),
      });
      setActiveGateway(next);
      setNote({
        tone: "ok",
        text: next === "yebeck"
          ? "Yebeck is now the active gateway — new collections and payouts go through Yebeck."
          : "Yebeck is off — collections are back on BluPay.",
      });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setToggling(false);
    }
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
      setOwLoadError(null);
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
      if (next) {
        await api("/admin/settings", { method: "PATCH", body: JSON.stringify({ active_gateway: "onewallet" }) });
        setActiveGateway("onewallet");
      }
      setOwView(saved);
      setNote({
        tone: "ok",
        text: saved.live
          ? "One Wallet is LIVE."
          : next
            ? "One Wallet enabled — save a secret key to go live."
            : "One Wallet is off.",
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

  async function saveSweepThreshold() {
    setNote(null);
    const minor = Math.round(Number(sweepThreshold) * 100);
    if (!Number.isInteger(minor) || minor < 0) {
      setNote({ tone: "error", text: "Sweep threshold must be a non-negative amount in GH₵." });
      return;
    }
    setSavingSweep(true);
    try {
      const r = await api<{ threshold_minor: string }>("/admin/settings/sweep", {
        method: "PUT",
        body: JSON.stringify({ threshold_minor: minor }),
      });
      setSweep((prev) => (prev ? { ...prev, threshold_minor: r.threshold_minor } : prev));
      setNote({ tone: "ok", text: `Auto-sweep threshold set to GH₵${minor / 100}.` });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setSavingSweep(false);
    }
  }

  async function saveSweepWallet() {
    setNote(null);
    setSavingWallet(true);
    try {
      const r = await api<{ wallet: SweepWalletView }>("/admin/settings/sweep/wallet", {
        method: "POST",
        body: JSON.stringify({
          destination_kind: walletKind,
          account_number: walletAccount.trim(),
          network: walletKind === "mobile_money" ? walletNetwork : undefined,
          bank_code: walletKind === "bank" ? walletBankCode.trim() : undefined,
          account_name: walletName.trim() || undefined,
        }),
      });
      setSweep((prev) => {
        if (!prev) return prev;
        const rest = prev.wallets.filter((w) => w.admin_user_id !== r.wallet.admin_user_id);
        return { ...prev, wallets: [...rest, r.wallet] };
      });
      setWalletAccount("");
      setWalletBankCode("");
      setWalletName("");
      setNote({ tone: "ok", text: `Sweep wallet saved for ${r.wallet.admin_name} — ${r.wallet.account_name}.` });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setSavingWallet(false);
    }
  }

  async function removeSweepWallet() {
    setNote(null);
    setRemovingWallet(true);
    try {
      await api<{ deleted: boolean }>("/admin/settings/sweep/wallet", { method: "DELETE" });
      load();
      setNote({ tone: "ok", text: "Your sweep wallet was removed. Sweeps rotate over the wallets that remain." });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setRemovingWallet(false);
    }
  }

  async function copyWebhookUrl() {
    if (!view?.webhook_url) return;
    try {
      await navigator.clipboard.writeText(view?.webhook_url);
    } catch {
      // Clipboard API unavailable (non-secure context): select the
      // text instead so the operator can copy it by hand.
      const el = document.getElementById("yebeck-webhook-url");
      if (el) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const yebeckActive = activeGateway === "yebeck";
  const owLive = Boolean(owView?.live);
  const inputCls =
    "w-full px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] text-[#111827] placeholder:text-[#9ca3af] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.92rem] transition";

  return (
    <div className="grid gap-6">
      <PageHeader title="Settings">
        Gateways, payout limits and auto-sweep.
      </PageHeader>

      {loadError && <Notice tone="error">{loadError}</Notice>}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}

{view === null && !loadError && <LoadingState label="Loading settings" />}

      {(view !== null || loadError) && (
        <>
          {/* ── Active gateway ─────────────────────────────────── */}
          <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Yebeck is the active gateway</h2>
                  <Pill tone={yebeckActive ? "mint" : "neutral"}>
                    {activeGateway === null ? "Unknown" : yebeckActive ? "Active" : "Off"}
                  </Pill>
                </div>
                <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
{yebeckActive ? "Collections and payouts go through Yebeck." : "Off — collections use the previous gateway."}
                </p>
                <p className="type-mono text-[0.74rem] text-[#6b7280] mt-2">
                  Current active gateway: {activeGateway ?? "unknown"}
                </p>
              </div>
              <Toggle on={yebeckActive} onClick={() => void toggleGateway()} disabled={toggling || activeGateway === null} label={yebeckActive ? "Switch Yebeck off" : "Switch Yebeck on"} />
            </div>
          </section>

          {/* ── One Wallet gateway (admin only) ──────────────────
              Secret key + enable toggle only. No webhook-secret
              field exists for this gateway (Ed25519 callbacks). */}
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
                  Direct MoMo prompt. Secret key only — no webhook secret.
                </p>
              </div>
              <Toggle
                on={Boolean(owView?.enabled)}
                onClick={() => void toggleOneWallet()}
                disabled={owToggling || !owView}
                label={owView?.enabled ? "Disable One Wallet" : "Enable One Wallet"}
              />
            </div>

            {owLoadError && !owView && (
              <p className="text-[0.84rem] text-[#7A5510] bg-[#E8A13A]/10 border border-[#E8A13A]/50 rounded-xl px-3.5 py-2.5 mt-4">
                Not loaded yet: {owLoadError}
              </p>
            )}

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
            </div>

            <div className="flex gap-2 flex-wrap mt-5">
              <button
                onClick={() => void saveOneWallet()}
                disabled={owSaving}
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

          {/* ── Credentials ────────────────────────────────────── */}
          <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Yebeck credentials</h2>
              <Pill tone={view?.configured ? "mint" : "warn"}>
                {view?.configured ? "Configured" : "Not configured"}
              </Pill>
              {view?.environment && <Pill tone="neutral">{view?.environment}</Pill>}
            </div>
            <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
Live API key. Leave empty to keep the stored one.
            </p>

            <div className="grid gap-4 mt-4 sm:grid-cols-2">
              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">API key</span>
                <span className="flex gap-2">
                  <input
                    type={showApiKey ? "text" : "password"}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={view?.api_key_masked ?? "Paste the full API key"}
                    autoComplete="off"
                    className={`${inputCls} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    className="shrink-0 type-label text-[0.82rem] px-3 py-2 rounded-xl border border-[#e5e7eb] text-[#4b5563] hover:bg-[#f9fafb] cursor-pointer"
                  >
                    {showApiKey ? "Hide" : "Show"}
                  </button>
                </span>
                {view?.api_key_masked && (
                  <span className="type-mono text-[0.72rem] text-[#6b7280]">Stored: {view?.api_key_masked}</span>
                )}
              </label>
              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Max disbursement (GH₵)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={maxDisbursement}
                  onChange={(e) => setMaxDisbursement(e.target.value)}
                  placeholder="10000"
                  autoComplete="off"
                  className={inputCls}
                />
                <span className="type-mono text-[0.72rem] text-[#6b7280]">Largest single payout the gateway will send.</span>
              </label>
              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Max withdrawal (GH₵)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={maxWithdrawal}
                  onChange={(e) => setMaxWithdrawal(e.target.value)}
                  placeholder="10000"
                  autoComplete="off"
                  className={inputCls}
                />
                <span className="type-mono text-[0.72rem] text-[#6b7280]">Largest single merchant withdrawal request.</span>
              </label>
            </div>

            <div className="flex gap-2 flex-wrap mt-5">
              <button
                onClick={() => void save()}
                disabled={saving}
                className="type-label text-[0.86rem] px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] cursor-pointer disabled:opacity-40"
              >
                {saving ? "Saving…" : "Save credentials"}
              </button>
              <button
                onClick={() => void reload()}
                disabled={reloading || !view?.configured}
                className="type-label text-[0.86rem] px-5 py-2.5 rounded-full border border-[#e5e7eb] text-[#111827] hover:bg-[#f9fafb] cursor-pointer disabled:opacity-40"
              >
                {reloading ? "Applying…" : "Apply saved credentials now"}
              </button>
            </div>
            <p className="text-[0.78rem] text-[#6b7280] mt-2 max-w-[68ch]">
Saving applies the credentials automatically.
              {view?.updated_at && <> Last saved {new Date(view?.updated_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.</>}
            </p>
          </section>

          {/* ── Webhook URL ────────────────────────────────────── */}
          <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
            <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Webhook URL</h2>
            <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
Paste this into Yebeck Settings as the webhook URL.
            </p>
            {view?.webhook_url ? (
              <div className="flex items-center gap-2 mt-3 min-w-0">
                <code
                  id="yebeck-webhook-url"
                  className="flex-1 min-w-0 type-mono text-[0.78rem] text-[#111827] bg-[#f9fafb] border border-[#e5e7eb] rounded-xl px-3 py-2.5 break-all"
                >
                  {view?.webhook_url}
                </code>
                <button
                  type="button"
                  onClick={() => void copyWebhookUrl()}
                  className="shrink-0 type-label text-[0.82rem] px-3 py-2.5 rounded-xl border border-[#e5e7eb] text-[#111827] hover:bg-[#f9fafb] cursor-pointer"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            ) : (
              <p className="text-[0.84rem] text-[#4b5563] mt-3">
                No webhook URL yet — set YEBECK_CALLBACK_TOKEN in the ingress env, or save the credentials first.
              </p>
            )}
            {view?.configured && view?.ingress_token_matches_env === false && (
              <p className="text-[0.84rem] text-[#7A5510] bg-[#E8A13A]/10 border border-[#E8A13A]/50 rounded-xl px-3.5 py-2.5 mt-3">
                Warning: the stored callback token does not match the ingress environment.
                Set YEBECK_CALLBACK_TOKEN in the ingress env and restart ingress, or
                Yebeck callbacks will be rejected.
              </p>
            )}
          </section>

          {/* ── Connection test ────────────────────────────────── */}
          <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
            <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Connection test</h2>
            <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
              Checks stored credentials. Nothing is charged.
            </p>
            <button
              onClick={() => void testConnection()}
              disabled={testing || !view?.configured}
              className="type-label text-[0.86rem] px-5 py-2.5 rounded-full border border-[#D92D20]/50 text-[#111827] hover:bg-[#D92D20]/5 cursor-pointer disabled:opacity-40 mt-4"
            >
              {testing ? "Testing…" : "Test connection"}
            </button>
            {testResult && (
              <p
                role="status"
                className={`text-[0.87rem] rounded-xl px-4 py-3 border mt-4 ${
                  testResult.ok
                    ? "bg-[#15803d]/10 border-[#15803d]/40 text-[#166534]"
                    : "bg-[#E5484D]/10 border-[#E5484D]/50 text-[#C62F35]"
                }`}
              >
                {testResult.ok ? "Passed" : "Failed"} — {testResult.message}
                {testResult.environment ? ` (${testResult.environment})` : ""}
                {testResult.status !== null ? ` [HTTP ${testResult.status}]` : ""}
              </p>
            )}
          </section>

          {/* ── Auto-sweep ─────────────────────────────────────── */}
          <section className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)]">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="type-display text-[1rem] sm:text-[1.1rem] text-[#111827]">Auto-sweep</h2>
              <Pill tone={sweep && sweep.wallets.length > 0 ? "mint" : "warn"}>
                {sweep === null ? "Loading" : sweep.wallets.length > 0 ? "On" : "Off — no wallet set"}
              </Pill>
            </div>
            <p className="text-[0.8rem] sm:text-[0.82rem] text-[#4b5563] mt-1 max-w-[62ch]">
At the threshold, the full balance sweeps to an admin wallet. No fee.
            </p>

            <div className="grid gap-4 mt-4 sm:grid-cols-2">
              <label className="grid gap-1.5 min-w-0">
                <span className="type-label text-[0.82rem] text-[#111827]">Sweep threshold (GH₵)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={sweepThreshold}
                  onChange={(e) => setSweepThreshold(e.target.value)}
                  placeholder="5000"
                  autoComplete="off"
                  className={inputCls}
                />
                <span className="type-mono text-[0.72rem] text-[#6b7280]">Sweep when the Yebeck balance reaches this amount.</span>
              </label>
            </div>
            <div className="flex gap-2 flex-wrap mt-4">
              <button
                onClick={() => void saveSweepThreshold()}
                disabled={savingSweep || sweep === null}
                className="type-label text-[0.86rem] px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] cursor-pointer disabled:opacity-40"
              >
                {savingSweep ? "Saving…" : "Save threshold"}
              </button>
            </div>

            <div className="border-t border-[#e5e7eb] mt-5 pt-5">
              <h3 className="type-display text-[0.95rem] text-[#111827]">Your sweep wallet</h3>
              <p className="text-[0.8rem] text-[#4b5563] mt-1 max-w-[62ch]">
Verified on save — a wallet that does not exist is refused.
              </p>
              <div className="grid gap-4 mt-4 sm:grid-cols-2">
                <label className="grid gap-1.5 min-w-0">
                  <span className="type-label text-[0.82rem] text-[#111827]">Destination</span>
                  <select
                    value={walletKind}
                    onChange={(e) => setWalletKind(e.target.value as "mobile_money" | "bank")}
                    className={inputCls}
                  >
                    <option value="mobile_money">Mobile Money</option>
                    <option value="bank">Bank account</option>
                  </select>
                </label>
                <label className="grid gap-1.5 min-w-0">
                  <span className="type-label text-[0.82rem] text-[#111827]">
                    {walletKind === "mobile_money" ? "MoMo number" : "Account number"}
                  </span>
                  <input
                    value={walletAccount}
                    onChange={(e) => setWalletAccount(e.target.value)}
                    placeholder={walletKind === "mobile_money" ? "024 000 0000" : "0123456789"}
                    autoComplete="off"
                    className={inputCls}
                  />
                </label>
                {walletKind === "mobile_money" ? (
                  <label className="grid gap-1.5 min-w-0">
                    <span className="type-label text-[0.82rem] text-[#111827]">Network</span>
                    <select
                      value={walletNetwork}
                      onChange={(e) => setWalletNetwork(e.target.value as "MTN" | "TELECEL" | "AIRTELTIGO")}
                      className={inputCls}
                    >
                      <option value="MTN">MTN</option>
                      <option value="TELECEL">Telecel</option>
                      <option value="AIRTELTIGO">AirtelTigo</option>
                    </select>
                  </label>
                ) : (
                  <label className="grid gap-1.5 min-w-0">
                    <span className="type-label text-[0.82rem] text-[#111827]">Bank code</span>
                    <input
                      value={walletBankCode}
                      onChange={(e) => setWalletBankCode(e.target.value)}
                      placeholder="300301"
                      autoComplete="off"
                      className={inputCls}
                    />
                  </label>
                )}
                <label className="grid gap-1.5 min-w-0">
                  <span className="type-label text-[0.82rem] text-[#111827]">Account name (optional — verified on save)</span>
                  <input
                    value={walletName}
                    onChange={(e) => setWalletName(e.target.value)}
                    placeholder="As registered with the network"
                    autoComplete="off"
                    className={inputCls}
                  />
                </label>
              </div>
              <div className="flex gap-2 flex-wrap mt-4">
                <button
                  onClick={() => void saveSweepWallet()}
                  disabled={savingWallet || !walletAccount.trim()}
                  className="type-label text-[0.86rem] px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] cursor-pointer disabled:opacity-40"
                >
                  {savingWallet ? "Saving…" : "Save my sweep wallet"}
                </button>
                <button
                  onClick={() => void removeSweepWallet()}
                  disabled={removingWallet}
                  className="type-label text-[0.86rem] px-5 py-2.5 rounded-full border border-[#E5484D]/50 text-[#C62F35] hover:bg-[#E5484D]/10 cursor-pointer disabled:opacity-40"
                >
                  {removingWallet ? "Removing…" : "Remove my sweep wallet"}
                </button>
              </div>
            </div>

            <div className="border-t border-[#e5e7eb] mt-5 pt-5">
              <h3 className="type-display text-[0.95rem] text-[#111827]">Configured wallets</h3>
              {sweep === null ? (
                <div role="status" aria-label="Loading sweep wallets" className="mt-2 h-10 animate-pulse rounded-xl bg-[#f3f4f6]" />
              ) : sweep.wallets.length === 0 ? (
                <p className="text-[0.84rem] text-[#4b5563] mt-2">
                  No wallet set — auto-sweep is off.
                </p>
              ) : (
                <>
                  <p className="text-[0.8rem] text-[#4b5563] mt-1">Sweeps rotate in this order.</p>
                  <ul className="grid gap-2 mt-3">
                    {sweep.wallets.map((w, i) => (
                      <li key={w.id} className="flex items-baseline gap-3 rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3.5 py-2.5">
                        <span className="type-mono text-[0.78rem] text-[#6b7280]">{i + 1}.</span>
                        <span className="text-[0.88rem] text-[#111827] font-medium">{w.admin_name}</span>
                        <span className="type-mono text-[0.8rem] text-[#4b5563] truncate">
                          {w.account_name} · {w.destination_kind === "mobile_money" ? `${w.network} ${w.account_number}` : `bank ${w.bank_code} · ${w.account_number}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
