"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useMe, useDemo, type Me } from "@/components/dashboard/Shell";
import { Rows, Money, LiveMark, GhostButton } from "@/components/dashboard/bits";
import { KevAvatar, useKevAvatar } from "@/components/dashboard/KevAvatar";
import { AccountQr } from "@/components/dashboard/AccountQr";
import { api, ApiError } from "@/lib/api";
import { useEffect } from "react";

/**
 * Account — the merchant's own page: profile, verification
 * status, workspace shortcuts and the session. The merchant's
 * own details (their name and phone, the business identity
 * fields) are editable here via PATCH /v1/me/profile; what is
 * changed elsewhere (documents, keys, withdrawals) links to
 * the place that actually changes it.
 */

const INPUT = "w-full bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-500 outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-900/15 disabled:opacity-50";
const FIELD_LABEL = "type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 mb-1.5 block";

function EffectiveRates() {
  const [r, setR] = useState<{ customer_fee_percent?: number; settlement_fee_percent?: number; withdrawal_fee_percent?: number } | null>(null);
  useEffect(() => { api("/me/withdrawal-fee").then((v) => setR(v as never)).catch(() => {}); }, []);
  if (!r) return <>Loading your rates…</>;
  return <>{r.customer_fee_percent ?? 3}% paid by your customer on top, {r.settlement_fee_percent ?? 1}% deducted at settlement, {r.withdrawal_fee_percent ?? 5}% on withdrawals</>;
}

function ProfileDetailsForm({ me, onSaved }: { me: Me; onSaved: (name: string) => void }) {
  const merchant = me.merchant!;
  const role = me.user?.role ?? "owner";
  const canEditBusiness = role === "owner" || role === "admin";
  const [fullName, setFullName] = useState(me.user?.fullName ?? "");
  const [phone, setPhone] = useState(me.user?.phone ?? "");
  const [legalName, setLegalName] = useState(merchant.name ?? "");
  const [tradingName, setTradingName] = useState(merchant.tradingName ?? "");
  const [regNumber, setRegNumber] = useState(merchant.businessRegNumber ?? "");
  const [tin, setTin] = useState(merchant.tin ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const r = await api<{
        merchant: { name: string; tradingName: string | null; businessRegNumber: string | null; tin: string | null };
        user: { fullName: string | null; phone: string | null } | null;
      }>("/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          full_name: fullName,
          phone,
          ...(canEditBusiness
            ? { legal_name: legalName, trading_name: tradingName, business_reg_number: regNumber, tin }
            : {}),
        }),
      });
      setLegalName(r.merchant.name);
      setTradingName(r.merchant.tradingName ?? "");
      setRegNumber(r.merchant.businessRegNumber ?? "");
      setTin(r.merchant.tin ?? "");
      if (r.user) {
        setFullName(r.user.fullName ?? "");
        setPhone(r.user.phone ?? "");
      }
      onSaved(r.merchant.name);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your details. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="bg-[#FAFAF9] border border-gray-200 rounded-2xl p-4 sm:p-5 grid gap-5 min-w-0">
      <div className="grid sm:grid-cols-2 gap-5">
        <label className="block min-w-0">
          <span className={FIELD_LABEL}>Your name</span>
          <input className={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Ama Serwaa" autoComplete="name" />
        </label>
        <label className="block min-w-0">
          <span className={FIELD_LABEL}>Phone</span>
          <input className={INPUT} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. 024 412 3456" autoComplete="tel" />
        </label>
        <label className="block min-w-0">
          <span className={FIELD_LABEL}>Business legal name</span>
          <input className={INPUT} value={legalName} onChange={(e) => setLegalName(e.target.value)} disabled={!canEditBusiness} placeholder="Registered business name" />
        </label>
        <label className="block min-w-0">
          <span className={FIELD_LABEL}>Trading name</span>
          <input className={INPUT} value={tradingName} onChange={(e) => setTradingName(e.target.value)} disabled={!canEditBusiness} placeholder="Name customers see, if different" />
        </label>
        <label className="block min-w-0">
          <span className={FIELD_LABEL}>Business registration no.</span>
          <input className={INPUT} value={regNumber} onChange={(e) => setRegNumber(e.target.value)} disabled={!canEditBusiness} placeholder="e.g. CS123456789" />
        </label>
        <label className="block min-w-0">
          <span className={FIELD_LABEL}>TIN</span>
          <input className={INPUT} value={tin} onChange={(e) => setTin(e.target.value)} disabled={!canEditBusiness} placeholder="Tax identification number" />
        </label>
      </div>

      {!canEditBusiness && (
        <p className="text-[0.8rem] text-gray-600 leading-relaxed">
          Business details can be changed by the account owner or an admin — your own name and phone above are yours to update.
        </p>
      )}

      <div className="flex items-center gap-4 flex-wrap">
        <button
          type="submit"
          disabled={saving}
          className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition text-[0.85rem] disabled:opacity-60 cursor-pointer"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
        {saved && <span className="text-[0.82rem] text-gray-700">Saved — your details are up to date.</span>}
        {error && <span className="text-[0.82rem] text-[#C62F35]">{error}</span>}
      </div>

      <p className="type-mono text-[0.66rem] text-gray-500 leading-relaxed">
        Sign-in email{me.user?.email ? <>: <span className="text-gray-600">{me.user.email}</span></> : ""} — this is your login and stays fixed here.
        {merchant.country ? <> · Country: <span className="text-gray-600">{merchant.country}</span></> : ""}
      </p>
    </form>
  );
}

function IconArrowRight({ size = 13, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className}><path d="M2 8h11M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

/* Ledger v2: sections are separated by hairline rules on plain
   white — no boxed cards. The only tinted surface is the form
   panel above (bg-gray-50, borderless, rounded-2xl). */
const SECTION = "bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6 mt-5 sm:mt-6 min-w-0";
const SECTION_TITLE = "font-semibold text-[0.95rem] sm:text-[1.02rem] mb-4";
/* One settings row: label left, value/control right. */
const ROW = "grid sm:grid-cols-[200px_1fr] gap-1 sm:gap-4 py-4 first:pt-0 last:pb-0";
const ROW_VALUE = "min-w-0 sm:text-right";

const WORKSPACE_LINKS = [
  {
    href: "/dashboard/payment-links",
    title: "Payment Links & QR",
    body: "Shareable pay pages and QR codes — create a link, share it anywhere, get paid.",
  },
  {
    href: "/dashboard/developers",
    title: "API keys & webhooks",
    body: "Secret and publishable keys, webhook endpoints and signing secrets.",
  },
  {
    href: "/dashboard/settlements",
    title: "Settlements",
    body: "Balances, withdrawal requests and payout history.",
  },
  {
    href: "/dashboard/payments",
    title: "Payments",
    body: "Every charge on your account, with its status and reference.",
  },
];

export default function Account() {
  const me = useMe();
  const demo = useDemo();
  const [savedName, setSavedName] = useState<string | null>(null);
  const { seed: avatarSeed, isOverride, shuffle, reset } = useKevAvatar(me?.merchant?.id ?? null);
  const prefersReduced = useReducedMotion();
  const sectionAnim = (delay: number) => ({
    initial: prefersReduced ? undefined : { opacity: 0, y: 14 },
    animate: { opacity: 1, y: 0 },
    transition: { delay, duration: 0.4 },
  });

  if (!me) return <Rows n={5} />;

  if (!me.merchant) {
    return (
      <div className="grid grid-cols-1 gap-6 sm:gap-7 max-w-[620px]">
        <div>
          <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-1.5">Merchant</p>
          <h1 className="font-extrabold text-[1.5rem] sm:text-[1.8rem]">Account</h1>
          <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
        </div>
        <p className="text-[0.9rem] text-gray-600 leading-relaxed border-t border-gray-200 pt-6">
          Your account page opens once your business is verified. Your test keys work
          throughout — head to the Developers page to start building.
        </p>
      </div>
    );
  }

  const merchant = me.merchant;
  const live = merchant.status === "active" && !demo;
  const currenciesHeld = me.balancesByCurrency
    ? Object.keys(me.balancesByCurrency)
    : ["GHS"];

  return (
    <div className="max-w-[1060px]">
      <div>
        <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-1.5">Merchant</p>
        <h1 className="font-extrabold text-[1.5rem] sm:text-[1.8rem]">Account</h1>
        <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
        <p className="text-[0.86rem] sm:text-[0.89rem] text-gray-600 mt-3">
          Your merchant profile, verification status and workspace.
        </p>
      </div>

      {/* ── Profile ──────────────────────────────────────────────────── */}
      <motion.section {...sectionAnim(0)} className={SECTION}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-4 min-w-0">
            <span className="rounded-full overflow-hidden ring-1 ring-gray-200 shrink-0">
              <KevAvatar seed={avatarSeed} size={64} />
            </span>
            <div className="min-w-0">
              <h2 className="font-extrabold text-[1.45rem] sm:text-[1.8rem] leading-tight break-words">
                {savedName ?? merchant.name}
              </h2>
              <p className="type-mono text-[0.72rem] sm:text-[0.78rem] text-gray-500 mt-1.5 break-all">
                {merchant.id}
              </p>
            </div>
          </div>
          <span className="flex items-center gap-2 shrink-0 pt-1.5">
            <LiveMark variant={live ? "live" : "test"} size="md" />
            <span className="type-mono text-[0.62rem] tracking-[0.1em] uppercase text-gray-600">mode</span>
          </span>
        </div>

        {/* Your avatar — one of a hundred, derived from
            your merchant id. Shuffling stores a local override
            the header wears too. */}
        <div className="flex items-center gap-3 flex-wrap mt-5">
          <GhostButton onClick={shuffle}>Shuffle my avatar</GhostButton>
          {isOverride && (
            <button
              type="button"
              onClick={reset}
              className="type-mono text-[0.68rem] tracking-[0.06em] uppercase text-gray-600 hover:text-gray-900 active:scale-95 transition cursor-pointer"
            >
              Reset to my merchant face
            </button>
          )}
          <span className="type-mono text-[0.66rem] text-gray-500">
            Face {avatarSeed + 1} of 100 · {isOverride ? "your shuffle, saved on this device" : "derived from your merchant id"}
          </span>
        </div>

        {/* The money at a glance — three big figures, no list. */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 sm:gap-0 mt-7 pt-6 border-t border-gray-200">
          <div className="min-w-0">
            <p className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500">Available balance</p>
            <p className="mt-1.5"><Money minor={me.balances.payableMinor} className="text-[1.5rem] sm:text-[1.7rem] text-gray-900" /></p>
          </div>
          <div className="min-w-0 sm:border-l sm:border-gray-200 sm:pl-6">
            <p className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500">In payout account</p>
            <p className="mt-1.5"><Money minor={me.balances.payoutMinor ?? "0"} className="text-[1.5rem] sm:text-[1.7rem] text-gray-900" /></p>
            <p className="mt-1 text-[0.72rem] text-gray-600">Send to MoMo instantly, any time</p>
          </div>
          <div className="min-w-0 sm:border-l sm:border-gray-200 sm:pl-6">
            <p className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500">Payments taken</p>
            <p className="mt-1.5 font-extrabold text-[1.5rem] sm:text-[1.7rem] text-gray-900">{me.counts.total}</p>
            <p className="mt-1 text-[0.72rem] text-gray-600">{me.counts.succeeded} succeeded · {me.counts.failed} failed</p>
          </div>
        </div>
      </motion.section>

      {/* ── Body: two columns from lg — details + QR left, the rest
          right. ─────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 sm:gap-8 items-start">
        <div className="lg:col-span-3 min-w-0">
      {/* ── Your details — editable ──────────────────────────────────── */}
      <motion.section {...sectionAnim(0.03)} className={SECTION}>
        <h2 className={SECTION_TITLE}>Your details</h2>
        <p className="text-[0.85rem] text-gray-600 leading-relaxed -mt-2 mb-5">
          Keep your name and business details up to date — changes save straight to your account.
        </p>
        <ProfileDetailsForm me={me} onSaved={setSavedName} />
      </motion.section>

      {/* ── Your QR code ─────────────────────────────────────────────── */}
      <motion.section {...sectionAnim(0.03)} className={SECTION}>
        <AccountQr businessName={savedName ?? merchant.name} />
      </motion.section>

        </div>
        <div className="lg:col-span-2 min-w-0">
      {/* ── Account terms ────────────────────────────────────────────── */}
      <motion.section {...sectionAnim(0.05)} className={SECTION}>
        <h2 className={SECTION_TITLE}>Account terms</h2>
        <dl className="divide-y divide-gray-200">
          <div className={ROW}>
            <dt className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 sm:pt-1">Reserve held</dt>
            <dd className={ROW_VALUE}>
              <Money minor={me.balances.reserveMinor} className="text-[1.05rem] sm:text-[1.15rem] text-gray-900" />
            </dd>
          </div>
          <div className={ROW}>
            <dt className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 sm:pt-1">Fee per payment</dt>
            <dd className={`${ROW_VALUE} type-mono text-[0.92rem] sm:text-[0.98rem] text-gray-900`}>
              <EffectiveRates />
            </dd>
          </div>
          <div className={ROW}>
            <dt className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 sm:pt-1">Settlement window</dt>
            <dd className={`${ROW_VALUE} type-mono text-[0.92rem] sm:text-[0.98rem] text-gray-900`}>
              {merchant.settlementDays
                ? `${merchant.settlementDays} day${merchant.settlementDays === 1 ? "" : "s"}`
                : "—"}
            </dd>
          </div>
          <div className={ROW}>
            <dt className="type-mono text-[0.6rem] tracking-[0.12em] uppercase text-gray-500 sm:pt-1">Currencies held</dt>
            <dd className={`${ROW_VALUE} flex flex-wrap gap-1.5 sm:justify-end`}>
              {currenciesHeld.map((c) => (
                <span key={c} className="type-mono text-[0.68rem] px-2 py-1 rounded-full border border-gray-200 bg-gray-50 text-gray-600">
                  {c}
                </span>
              ))}
            </dd>
          </div>
        </dl>
      </motion.section>

      {/* ── Business & verification ──────────────────────────────────── */}
      <motion.section {...sectionAnim(0.06)} className={SECTION}>
        <h2 className={SECTION_TITLE}>Business &amp; verification</h2>
        {merchant.status === "active" ? (
          <div className="flex items-start gap-3">
            <span className="w-2 h-2 rounded-full bg-[#16A34A] mt-[7px] shrink-0" aria-hidden="true" />
            <p className="text-[0.88rem] sm:text-[0.92rem] text-gray-600 leading-relaxed">
              <span className="text-gray-900 font-medium">Verified.</span> Your business is
              verified and live keys are issued on this account.
            </p>
          </div>
        ) : merchant.status === "kyb_rejected" ? (
          <div>
            <p className="text-[0.88rem] sm:text-[0.92rem] text-[#7A5510] leading-relaxed">
              Verification was not accepted: {merchant.rejectReason ?? "no reason recorded"}.
              Resubmit your documents and we will look again.
            </p>
            <Link href="/register" className="font-semibold inline-flex items-center gap-2 mt-4 px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition text-[0.85rem]">
              Resubmit <IconArrowRight size={11} />
            </Link>
          </div>
        ) : merchant.status === "suspended" ? (
          <p className="text-[0.88rem] sm:text-[0.92rem] text-[#C62F35] leading-relaxed">
            This account is suspended: {merchant.suspendedReason ?? "contact support"}.
          </p>
        ) : (
          <div>
            <p className="text-[0.88rem] sm:text-[0.92rem] text-gray-600 leading-relaxed">
              Verification in progress. Test keys work now; live keys are issued on approval.
            </p>
            <Link href="/register" className="font-semibold inline-flex items-center gap-2 mt-4 px-5 py-2.5 rounded-full border border-gray-200 text-gray-900 hover:border-gray-400 active:scale-[0.98] transition text-[0.85rem]">
              View application <IconArrowRight size={11} />
            </Link>
          </div>
        )}
        {me.application && (
          <p className="type-mono text-[0.68rem] text-gray-500 mt-5 pt-4 border-t border-gray-200">
            Application {me.application.public_id} · {me.application.status.replace(/_/g, " ")}
            {me.application.review_due_at
              ? ` · decision due ${new Date(me.application.review_due_at).toLocaleDateString("en-GB")}`
              : ""}
          </p>
        )}
      </motion.section>

      {/* ── Workspace ────────────────────────────────────────────────── */}
      <motion.section {...sectionAnim(0.12)} className={SECTION}>
        <h2 className={SECTION_TITLE}>Workspace</h2>
        <div>
          {WORKSPACE_LINKS.map((l, i) => (
            <Link
              key={l.href}
              href={l.href}
              className={`group flex items-center gap-3 py-3.5 ${i > 0 ? "border-t border-gray-200" : "pt-0"} ${i === WORKSPACE_LINKS.length - 1 ? "pb-0" : ""}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[0.92rem] text-gray-900 group-hover:underline underline-offset-4 decoration-[#D92D20]">
                  {l.title}
                </span>
                <span className="block text-[0.8rem] text-gray-600 mt-0.5 leading-relaxed">
                  {l.body}
                </span>
              </span>
              <IconArrowRight size={13} className="text-gray-500 group-hover:text-[#D92D20] group-hover:translate-x-0.5 transition shrink-0" />
            </Link>
          ))}
        </div>
      </motion.section>

      {/* ── Session ──────────────────────────────────────────────────── */}
      <motion.section {...sectionAnim(0.18)} className={SECTION}>
        <h2 className={SECTION_TITLE}>Session</h2>
        <p className="text-[0.88rem] sm:text-[0.92rem] text-gray-600 leading-relaxed">
          You are signed in as <span className="text-gray-900">{savedName ?? merchant.name}</span>. Your
          session stays signed in on this device until you sign out.
        </p>
        <form action="/api/v1/auth/logout" method="post" className="mt-5">
          <button className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full border-2 border-[#E5484D]/50 text-[#C62F35] hover:bg-[#E5484D]/10 active:scale-[0.98] transition text-[0.85rem] cursor-pointer">
            Sign out
          </button>
        </form>
      </motion.section>
        </div>
      </div>
    </div>
  );
}
