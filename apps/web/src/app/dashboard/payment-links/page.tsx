"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { api, ApiError, formatMoney } from "@/lib/api";
import { Empty, Rows } from "@/components/dashboard/bits";
import { QrImage, useQrPng } from "@/components/dashboard/QrCode";
import { useMe, useDemo } from "@/components/dashboard/Shell";
import { demoPaymentLinks } from "@/lib/demo";

/**
 * Payment Links — create a link, share it anywhere, get paid.
 *
 * A link is either FIXED amount (the customer pays exactly that) or
 * OPEN (the customer enters the amount — the donations / pay-what-
 * you-want / scan-at-the-counter case). Every link also has a QR
 * code: the code encodes the link URL and nothing else, so it is
 * safe to print. Deleting a link deactivates it; the URL then
 * answers the same "not valid" page as a link that never existed.
 */

interface PaymentLink {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  amount_minor: number | null;
  currency: string;
  is_active: boolean;
  path: string;
  created_at: string;
}

const FORM_PANEL = "bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6 min-w-0 max-w-full";
const INPUT = "w-full bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-500 outline-none focus:border-[#D92D20] focus:ring-2 focus:ring-[#D92D20]/15";
const LABEL = "block text-[0.72rem] font-bold uppercase tracking-[0.14em] text-gray-500 mb-1.5";

function linkUrl(path: string): string {
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
}

export default function PaymentLinks() {
  const me = useMe();
  const demo = useDemo();
  const loadGen = useRef(0);
  const [links, setLinks] = useState<PaymentLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // create form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<"open" | "fixed">("open");
  const [amount, setAmount] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo) {
      setLinks(demoPaymentLinks());
      setError(null);
      return;
    }
    const gen = ++loadGen.current;
    try {
      const res = await api<{ data: PaymentLink[] }>("/me/payment_links");
      if (gen !== loadGen.current) return;
      setLinks(res.data);
      setError(null);
    } catch (e) {
      if (gen !== loadGen.current) return;
      setError(e instanceof ApiError ? e.message : "Could not load your payment links.");
    }
  }, [demo]);

  /* Don't fire until /me has answered — a call fired while the
     Shell is still deciding demo vs live can resolve after the
     demo data lands and wipe it out. */
  useEffect(() => {
    if (me) void load();
  }, [load, me]);

  const create = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setFormError(null);
    let amountMinor: number | null = null;
    if (mode === "fixed") {
      const ghs = Number(amount);
      if (!Number.isFinite(ghs) || ghs < 1) {
        setFormError("Enter a fixed amount of at least GHS 1.00.");
        return;
      }
      amountMinor = Math.round(ghs * 100);
    }
    setCreating(true);
    if (demo) {
      const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "link";
      const created: PaymentLink = {
        id: `paylink_demo_${Date.now()}`,
        slug,
        title: title.trim(),
        description: description.trim() || null,
        amount_minor: amountMinor,
        currency: "GHS",
        is_active: true,
        path: `/pay/${slug}`,
        created_at: new Date().toISOString(),
      };
      setLinks((prev) => [created, ...(prev ?? [])]);
      setTitle("");
      setDescription("");
      setAmount("");
      setMode("open");
      setCreating(false);
      return;
    }
    try {
      const created = await api<PaymentLink>("/me/payment_links", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          amount_minor: amountMinor,
        }),
      });
      setLinks((prev) => [created, ...(prev ?? [])]);
      setTitle("");
      setDescription("");
      setAmount("");
      setMode("open");
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : "Could not create the link.");
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (link: PaymentLink) => {
    setBusy(link.id);
    if (demo) {
      setLinks((prev) => prev?.map((l) => (l.id === link.id ? { ...l, is_active: !l.is_active } : l)) ?? prev);
      setBusy(null);
      return;
    }
    try {
      if (link.is_active) {
        await api(`/me/payment_links/${link.id}`, { method: "DELETE" });
        setLinks((prev) => prev?.map((l) => (l.id === link.id ? { ...l, is_active: false } : l)) ?? prev);
      } else {
        const updated = await api<PaymentLink>(`/me/payment_links/${link.id}`, {
          method: "PATCH",
          body: JSON.stringify({ is_active: true }),
        });
        setLinks((prev) => prev?.map((l) => (l.id === link.id ? updated : l)) ?? prev);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not update the link.");
    } finally {
      setBusy(null);
    }
  };

  const copy = async (link: PaymentLink) => {
    try {
      await navigator.clipboard.writeText(linkUrl(link.path));
      setCopied(link.id);
      window.setTimeout(() => setCopied((c) => (c === link.id ? null : c)), 1800);
    } catch {
      setError("Copy failed — your browser blocked clipboard access.");
    }
  };

  return (
    <div className="grid gap-6 sm:gap-8 min-w-0 max-w-full">
      <header className="min-w-0">
        <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-gray-500 mb-1.5">Collections</p>
        <h1 className="font-extrabold text-[1.5rem] sm:text-[1.8rem]">Payment Links</h1>
        <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
        <p className="text-[0.86rem] sm:text-[0.89rem] text-gray-600 mt-3 max-w-xl">
          Create a link, share it anywhere — WhatsApp, Instagram, a poster — and get paid by mobile money.
          No website or code needed. Every link comes with a QR code.
        </p>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:gap-10 items-start min-w-0 max-w-full">
        <section className={FORM_PANEL}>
          <h2 className="font-semibold text-[0.95rem] sm:text-[1.02rem] mb-4">Create a link</h2>
          <form onSubmit={create} className="grid gap-4">
            <div>
              <label className={LABEL} htmlFor="pl-title">What is this payment for?</label>
              <input id="pl-title" className={INPUT} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. School fees — Term 1" maxLength={120} required />
            </div>
            <div>
              <label className={LABEL} htmlFor="pl-desc">Description (optional)</label>
              <input id="pl-desc" className={INPUT} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Shown to the customer on the payment page" maxLength={500} />
            </div>
            <div>
              <span className={LABEL}>Amount</span>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setMode("open")} aria-pressed={mode === "open"} className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold text-left transition-colors ${mode === "open" ? "border-[#D92D20] bg-[#D92D20] text-white" : "border-gray-200 bg-white text-gray-600 hover:text-gray-900"}`}>
                  Customer enters amount
                  <span className="block text-[0.72rem] font-normal mt-0.5 opacity-80">Donations, bills, scan &amp; pay</span>
                </button>
                <button type="button" onClick={() => setMode("fixed")} aria-pressed={mode === "fixed"} className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold text-left transition-colors ${mode === "fixed" ? "border-[#D92D20] bg-[#D92D20] text-white" : "border-gray-200 bg-white text-gray-600 hover:text-gray-900"}`}>
                  Fixed amount
                  <span className="block text-[0.72rem] font-normal mt-0.5 opacity-80">Fees, products, set prices</span>
                </button>
              </div>
            </div>
            {mode === "fixed" && (
              <div>
                <label className={LABEL} htmlFor="pl-amount">Amount (GHS)</label>
                <input id="pl-amount" className={INPUT} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="250.00" inputMode="decimal" />
              </div>
            )}
            {formError && <p className="text-sm text-[#E5484D]">{formError}</p>}
            <div>
              <button type="submit" disabled={creating || !title.trim()} className="btn-primary w-full sm:w-auto text-[0.95rem] disabled:opacity-50">
                {creating ? "Creating…" : "Create payment link"}
              </button>
            </div>
          </form>
        </section>

        <section className="min-w-0 bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6">
          <h2 className="font-semibold text-[0.95rem] sm:text-[1.02rem] mb-2">Your links</h2>
          {error && <p className="text-sm text-[#E5484D] mb-3">{error}</p>}
          {links === null ? (
            <Rows n={3} />
          ) : links.length === 0 ? (
            <Empty title="No payment links yet" body="Create your first link above — it takes ten seconds, and you can share it immediately." />
          ) : (
            <ul className="min-w-0 divide-y divide-gray-200 border-t border-gray-200">
              {links.map((link) => (
                <li key={link.id} className="py-5 min-w-0 first:pt-4">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <p className="font-semibold text-gray-900 truncate">{link.title}</p>
                        <span className={`text-[0.68rem] font-black uppercase tracking-[0.12em] rounded-full px-2.5 py-1 shrink-0 ${link.is_active ? "bg-[#FEF3F2] text-[#B42318] ring-1 ring-[#FECDCA]" : "bg-gray-100 text-gray-500"}`}>
                          {link.is_active ? "Active" : "Off"}
                        </span>
                      </div>
                      <p className="type-mono text-[0.72rem] text-gray-500 truncate mt-0.5 max-w-full">{linkUrl(link.path)}</p>
                      <p className="text-[0.8rem] text-gray-500 mt-1">
                        {new Date(link.created_at).toLocaleDateString("en-GB", { dateStyle: "medium" })}
                      </p>
                    </div>
                    <div className="shrink-0 sm:text-right">
                      <p className="text-lg sm:text-xl font-bold text-gray-900 leading-tight break-words">
                        {link.amount_minor === null ? "Open" : formatMoney(link.amount_minor, link.currency)}
                      </p>
                      <p className="text-[0.75rem] text-gray-500 mt-0.5">
                        {link.amount_minor === null ? "Customer enters the amount" : "Fixed amount"}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3">
                    <button onClick={() => void copy(link)} className="btn-ghost !py-1.5 !px-3 text-[0.8rem]">{copied === link.id ? "Copied!" : "Copy link"}</button>
                    <button onClick={() => setQrFor((q) => (q === link.id ? null : link.id))} className="btn-ghost !py-1.5 !px-3 text-[0.8rem]" aria-expanded={qrFor === link.id}>QR code</button>
                    <a href={link.path} target="_blank" rel="noreferrer" className="btn-ghost !py-1.5 !px-3 text-[0.8rem]">Open page</a>
                    <button onClick={() => void toggleActive(link)} disabled={busy === link.id} className={`!py-1.5 !px-3 text-[0.8rem] rounded-lg font-semibold disabled:opacity-50 ${link.is_active ? "text-[#E5484D] hover:bg-[#E5484D]/10" : "text-gray-700 hover:bg-gray-100"}`}>
                      {busy === link.id ? "Working…" : link.is_active ? "Deactivate" : "Reactivate"}
                    </button>
                  </div>
                  {qrFor === link.id && <QrPanel link={link} />}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function QrPanel({ link }: { link: PaymentLink }) {
  const url = linkUrl(link.path);
  const png = useQrPng(url);
  return (
    <div className="mt-4 pt-4 border-t border-gray-200 flex flex-col sm:flex-row items-center gap-4">
      <div className="bg-white p-2 shrink-0">
        <QrImage value={url} size={168} />
      </div>
      <div className="min-w-0 text-center sm:text-left">
        <p className="font-semibold text-gray-900 text-sm">Print it. Post it. Get paid.</p>
        <p className="text-[0.82rem] text-gray-500 mt-1">
          Anyone who scans this code lands on your payment page for “{link.title}”. The code never expires while the link is active.
        </p>
        <div className="flex flex-wrap justify-center sm:justify-start gap-2 mt-3">
          {png && (
            <a href={png} download={`kevpay-qr-${link.slug}.png`} className="btn-primary !py-1.5 !px-3.5 text-[0.8rem]">Download PNG</a>
          )}
          <a href={url} target="_blank" rel="noreferrer" className="btn-ghost !py-1.5 !px-3 text-[0.8rem]">Preview the page</a>
        </div>
      </div>
    </div>
  );
}
