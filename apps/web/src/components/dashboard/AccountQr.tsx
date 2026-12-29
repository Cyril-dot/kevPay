"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { api, ApiError, formatMoney } from "@/lib/api";
import { QrImage, useQrPng } from "@/components/dashboard/QrCode";
import { useMe, useDemo } from "@/components/dashboard/Shell";
import { demoPaymentLinks } from "@/lib/demo";

/**
 * "Your QR code" — the merchant's counter card, on the Account page.
 *
 * The code points at one of the merchant's payment links (their
 * first active link by default; any active link can be chosen).
 * A merchant with no links yet gets one created in place — an
 * open-amount link named after the business, which is exactly the
 * scan-and-pay case. Everything here rides the payment-links API;
 * this card holds no state of its own beyond the selection.
 */

interface PaymentLink {
  id: string;
  slug: string;
  title: string;
  amount_minor: number | null;
  currency: string;
  is_active: boolean;
  path: string;
}

/* Ledger v2: the QR panel is the page's only boxed element — a
   tinted borderless panel, no card border, no shadow. */
const PANEL = "bg-gray-50 rounded-2xl p-5 sm:p-6";
const SECTION_TITLE = "font-semibold text-[0.95rem] sm:text-[1.02rem] mb-4";

export function AccountQr({ businessName }: { businessName: string }) {
  const me = useMe();
  const demo = useDemo();
  const loadGen = useRef(0);
  const [links, setLinks] = useState<PaymentLink[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (demo) {
      const active = demoPaymentLinks().filter((l) => l.is_active);
      setLinks(active);
      setSelectedId((cur) => cur ?? active[0]?.id ?? null);
      setError(null);
      return;
    }
    const gen = ++loadGen.current;
    try {
      const res = await api<{ data: PaymentLink[] }>("/me/payment_links");
      if (gen !== loadGen.current) return;
      const active = res.data.filter((l) => l.is_active);
      setLinks(active);
      setSelectedId((cur) => cur ?? active[0]?.id ?? null);
      setError(null);
    } catch (e) {
      if (gen !== loadGen.current) return;
      setError(e instanceof ApiError ? e.message : "Could not load your payment links.");
      setLinks([]);
    }
  }, [demo]);

  /* Don't fire until /me has answered — a call fired while the
     Shell is still deciding demo vs live can resolve after the
     demo data lands and wipe it out. */
  useEffect(() => {
    if (me) void load();
  }, [load, me]);

  const selected = links?.find((l) => l.id === selectedId) ?? links?.[0] ?? null;
  const url = selected && typeof window !== "undefined" ? `${window.location.origin}${selected.path}` : "";
  const png = useQrPng(url || null);

  const createDefault = async () => {
    setCreating(true);
    setError(null);
    if (demo) {
      const slug = businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "pay";
      const created: PaymentLink = {
        id: `paylink_demo_${Date.now()}`, slug, title: businessName,
        amount_minor: null, currency: "GHS", is_active: true,
        path: `/pay/${slug}`,
      };
      setLinks([created]);
      setSelectedId(created.id);
      setCreating(false);
      return;
    }
    try {
      const created = await api<PaymentLink>("/me/payment_links", {
        method: "POST",
        body: JSON.stringify({ title: businessName, amount_minor: null }),
      });
      setLinks([created]);
      setSelectedId(created.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not create your QR payment link.");
    } finally {
      setCreating(false);
    }
  };

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Copy failed — your browser blocked clipboard access.");
    }
  };

  return (
    <section className={PANEL}>
      <h2 className={SECTION_TITLE}>Your QR code</h2>
      {links === null ? (
        <div className="h-[180px] rounded-2xl bg-white animate-pulse" aria-label="Loading QR code" />
      ) : selected ? (
        <div className="flex flex-col sm:flex-row gap-5">
          <div className="rounded-2xl bg-white p-3 self-start shrink-0 mx-auto sm:mx-0">
            <QrImage value={url} size={188} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[0.92rem] text-gray-600 leading-relaxed">
              Customers scan this code and pay you by mobile money — no app, no typing.
              Print it for your counter, table or delivery bike.
            </p>
            {links.length > 1 && (
              <div className="mt-4">
                <label className="block text-[0.72rem] font-bold uppercase tracking-[0.14em] text-gray-500 mb-1.5" htmlFor="qr-link-select">
                  Code points to
                </label>
                <select
                  id="qr-link-select"
                  value={selected.id}
                  onChange={(e) => setSelectedId(e.target.value)}
                  className="w-full max-w-sm bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-400"
                >
                  {links.map((l) => (
                    <option key={l.id} value={l.id} className="bg-white">
                      {l.title} — {l.amount_minor === null ? "any amount" : formatMoney(l.amount_minor, l.currency)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <p className="type-mono text-[0.72rem] text-gray-500 mt-3 break-all">{url}</p>
            <div className="flex flex-wrap gap-2 mt-4">
              {png && (
                <a href={png} download={`kevpay-qr-${selected.slug}.png`} className="btn-primary !py-2 !px-4 text-[0.82rem]">
                  Download PNG
                </a>
              )}
              <button onClick={() => void copy()} className="btn-ghost !py-2 !px-4 text-[0.82rem]">
                {copied ? "Copied!" : "Copy link"}
              </button>
              <Link href="/dashboard/payment-links" className="btn-ghost !py-2 !px-4 text-[0.82rem]">
                Manage payment links
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div>
          <p className="text-[0.92rem] text-gray-600 leading-relaxed">
            You don&apos;t have a payment link yet. Create your QR link now — customers scan it,
            enter any amount, and pay by mobile money.
          </p>
          <button onClick={() => void createDefault()} disabled={creating} className="btn-primary !py-2.5 !px-5 text-sm mt-4 disabled:opacity-50">
            {creating ? "Creating…" : "Create my QR payment link"}
          </button>
        </div>
      )}
      {error && <p className="text-sm text-[#E5484D] mt-3">{error}</p>}
    </section>
  );
}
