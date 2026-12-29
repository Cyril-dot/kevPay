"use client";

import React, { use } from "react";
import { useRouter } from "next/navigation";
import { Mark } from "@/components/ui/Mark";
import { CheckoutFlow } from "@/components/checkout/CheckoutFlow";
import { LockGlyph } from "@/components/checkout/LockGlyph";

/**
 * kevPay hosted checkout page — /checkout/[id].
 *
 * The full checkout experience: merchant, amount (principal +
 * service fee + total, in GH₵ only), the MoMo form and the live
 * prompt status, running the same direct MoMo push underneath.
 * Direct MoMo push BY DEFAULT (owner order, 2026-11-27): the
 * intent already knows the payer's phone + network, so the page
 * auto-verifies the stored contact on load and lands straight on
 * the consent screen — the payer checks the amount and the
 * registered account name and confirms, and only then does the
 * prompt go to their phone to approve with their MoMo PIN. An
 * intent with no stored phone falls back to the manual form.
 * No hosted redirect anywhere — this page IS the hosted checkout,
 * and the prompt goes straight to the phone.
 *
 * The flow itself lives in components/checkout/CheckoutFlow,
 * shared with the payment-link page's inline direct push so the
 * two can never drift apart. This page is only the shell: header,
 * footer, and the return detection (a reference or status in the
 * URL — read only to know a return happened, never trusted as
 * proof of payment; the verified status comes from the poll).
 *
 * Design (direction: sentence-as-layout, seed 1355878245): the
 * amount is the sentence, set at poster scale with the silver coin
 * inline on the baseline. One flat dark field holds the
 * amount; the paper field below holds the form. Flat colour, no
 * gradients, no shadows at rest, labels in sentence case.
 * Generic styling (owner order, 2026-11-27): neutral grays,
 * system type.
 */

/** Params a return to our return_url may carry. Legacy: no rail
    sends the payer to an external payment page any more (direct
    MoMo prompt only), so these are read only to know a return
    happened — never trusted as proof of payment; the verified
    status comes from the backend poll. */
const RETURN_PARAMS = [
  "ref",
  "reference",
  "txn_ref",
  "tx_ref",
  "transaction_id",
];

function firstParam(v: string | string[] | undefined): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && v.length > 0) return v[0];
  return null;
}

export default function CheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = use(params);
  const sp = use(searchParams);
  const router = useRouter();
  const cs = firstParam(sp.cs) ?? undefined;
  // A return carries a reference (or a status) in the URL. The
  // reference only says "a payment was attempted" — the verified
  // outcome still comes from the poll.
  const returnRef =
    RETURN_PARAMS.map((k) => firstParam(sp[k])).find((v) => v !== null) ?? null;
  const isReturn = returnRef !== null || firstParam(sp.status) !== null;

  return (
    <div className="min-h-[100dvh] bg-gray-50 flex flex-col relative">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#e5e7eb]">
        <div className="w-full max-w-[480px] mx-auto px-4 py-3 flex items-center gap-3">
          <span className="flex items-center gap-2 shrink-0">
            <Mark size={22} />
            <span className="type-display text-[0.95rem] text-gray-900 tracking-[0.18em]">KEVPAY</span>
          </span>
          <span className="ml-auto flex items-center gap-1.5 shrink-0">
            <LockGlyph />
            <span className="text-[0.88rem] text-gray-900 font-semibold whitespace-nowrap">Secure checkout</span>
            <span className="relative flex w-2 h-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-[#16a34a] opacity-60 animate-ping" />
              <span className="relative inline-flex rounded-full w-2 h-2 bg-[#16a34a]" />
            </span>
          </span>
        </div>
      </header>

      <main className="relative flex-1 w-full min-w-0 max-w-[480px] mx-auto px-4 py-5 flex flex-col gap-4">
        <CheckoutFlow
          id={id}
          cs={cs}
          isReturn={isReturn}
          autoVerifyStored
          onStartNew={(data) => {
            // A NEW payment session after this one completes (owner
            // order, 2026-11-27): back to the payment link this
            // checkout came from — a fresh form there — or back to
            // the shop. The flow only offers the button (and only
            // auto-starts on a refresh) when one of those exists.
            if (data.payment_link_slug) router.push(`/pay/${data.payment_link_slug}`);
            else if (data.return_url) window.location.href = data.return_url;
          }}
        />
      </main>

      <footer className="relative px-5 py-4 text-center bg-white border-t border-[#e5e7eb]">
        <p className="text-[0.85rem] text-gray-600 max-w-[42ch] mx-auto leading-relaxed">
          Never share your PIN on this page. Mobile money is approved on your phone.
        </p>
      </footer>
    </div>
  );
}

