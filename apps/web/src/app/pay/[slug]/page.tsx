"use client";

import React, { use, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mark } from "@/components/ui/Mark";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";
import { GoldCoin } from "@/components/checkout/GoldCoin";
import { CheckoutFlow, Rise, type MomoNetwork } from "@/components/checkout/CheckoutFlow";
import { LockGlyph } from "@/components/checkout/LockGlyph";
import { api, ApiError } from "@/lib/api";

/**
 * The public payment-link page: /pay/<slug>
 *
 * What a customer sees when they open a merchant's link or scan
 * their QR code. Two ways to pay, one number:
 *
 *   (a) Pay with Mobile Money — primary, default, first. The
 *       number goes in here, the prompt goes straight to the
 *       phone, and the whole flow (verify → consent → prompt →
 *       poll) runs inline on this page, in the shared CheckoutFlow.
 *   (b) Continue on the hosted checkout page — secondary. The
 *       same payment on kevPay's full hosted checkout page
 *       (checkout/[id]): merchant, amount, order summary, MoMo
 *       form and status, running the same direct push underneath.
 *       Never an external or third-party page.
 *
 * No "Ways to pay" section anywhere on this page (settled
 * 2026-11-23): the page shows the amount, the merchant, the MoMo
 * form and the two options — nothing else about payment methods.
 *
 * This page never touches a card or an API key; the slug is the
 * whole credential, and paying can only ever pay the merchant who
 * owns the link.
 *
 * If a prompt for the number is already live, the API answers 429
 * payment_in_progress and this page REATTACHES — it hands the
 * customer to the in-flight intent's flow (or tells them to
 * approve the prompt already on their phone). It never rotates its
 * idempotency key to force a second payment past that lock: stacked
 * prompts are how customers get double-debited.
 */

interface LinkInfo {
  slug: string;
  merchant_name: string;
  title: string;
  description: string | null;
  amount_minor: number | null;
  currency: string;
}

const INPUT =
  "w-full rounded-2xl border border-[#e5e7eb] bg-white px-4 py-3.5 text-[0.92rem] tabular-nums text-[#111827] placeholder:text-[#6b7280] outline-none focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/15";
const LABEL = "block text-[0.85rem] font-semibold text-[#4b5563] mb-1.5";

/** A provider throttle surfaced as an API error: the customer should
    wait and try again later, not hammer retry — every immediate retry
    burns more of the day's shared provider quota. */
function isRateLimitError(code: string, message: string): boolean {
  return code === "PROVIDER_UNAVAILABLE" || /\b429\b/.test(message) || /rate limit/i.test(message);
}

const BUSY_MESSAGE =
  "The network is busy right now — please wait a few minutes and try again. No money has been taken.";

function detectNetwork(phone: string): string | null {
  const p = phone.replace(/\D/g, "");
  const local = p.startsWith("233") ? `0${p.slice(3)}` : p;
  const prefix = local.slice(0, 3);
  if (["024", "025", "053", "054", "055", "059"].includes(prefix)) return "MTN";
  if (["020", "050"].includes(prefix)) return "TELECEL";
  if (["026", "027", "056", "057"].includes(prefix)) return "AT";
  return null;
}

/** The flow's network code: the page detects "AT", the API
    expects "AIRTELTIGO". */
function flowNetwork(short: string | null): MomoNetwork {
  if (short === "TELECEL") return "TELECEL";
  if (short === "AT") return "AIRTELTIGO";
  return "MTN";
}

function amountParts(amountMinor: number) {
  return {
    major: Math.floor(amountMinor / 100).toLocaleString("en-GH"),
    minor: String(amountMinor % 100).padStart(2, "0"),
  };
}

function amountString(amountMinor: number): string {
  const p = amountParts(amountMinor);
  return `GH₵${p.major}.${p.minor}`;
}

/** A lift/retry time as a short local time ("6:30 PM", or
    "tomorrow, 6:30 PM" when it is not today). Null when the input
    is absent or unparseable — the caller then falls back to the
    API's own message instead of showing a broken time. */
function shortLiftTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return time;
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow, ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

export default function PayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const router = useRouter();
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "unavailable">("loading");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Which option the payer chose: null until they tap one.
  const [paying, setPaying] = useState<"inline" | "hosted" | null>(null);
  // After a throttle rejection the Pay buttons cool down for 60s:
  // the buttons, not just the message, are what stop a frustrated
  // customer from re-submitting straight into the same throttle.
  const [busyCooldown, setBusyCooldown] = useState(false);
  const busyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (busyTimer.current) clearTimeout(busyTimer.current);
  }, []);
  // A prompt for this number is already live at the telco: the API
  // refused a second initiation (429 payment_in_progress) and the
  // only correct move is to point the customer at the prompt they
  // already have — never to stack another one on top of it.
  const [inProgress, setInProgress] = useState(false);
  // When the last /pay refusal named a time — a blockade's lift
  // time (number_blocked) or an in-flight payment's retry time
  // (payment_in_progress) — it rides here so the page shows the
  // real reason and the real wait instead of a generic "try again
  // later". Both come from the API's own 429 details, never
  // invented on the page.
  const [retryAt, setRetryAt] = useState<string | null>(null);
  // The inline direct push, once its intent exists: the shared
  // checkout flow renders here, in place of the options.
  const [intent, setIntent] = useState<{ id: string; cs: string } | null>(null);
  const [flowPhone, setFlowPhone] = useState("");
  const [flowNet, setFlowNet] = useState<MomoNetwork>("MTN");
  const idemRef = useRef<string>("");
  if (!idemRef.current && typeof crypto !== "undefined") idemRef.current = crypto.randomUUID();

  // Start a NEW payment session after one completes (owner order,
  // 2026-11-27): the confirmation screen's "Start new payment"
  // button, and a refresh/revisit that restores an already-confirmed
  // intent, both land here. A fresh idempotency key (the old one is
  // consumed by the completed payment), a blank form, no banners —
  // the merchant and the link stay, only the payment starts over.
  // The old session is never restored: the intent lives in memory
  // only, so a refresh already drops it, and this reset drops it
  // without one.
  const startNewPayment = useCallback(() => {
    if (typeof crypto !== "undefined") idemRef.current = crypto.randomUUID();
    setIntent(null);
    setPhone("");
    setAmount("");
    setFlowPhone("");
    setInProgress(false);
    setRetryAt(null);
    setError(null);
    setPaying(null);
  }, []);

  useEffect(() => {
    let live = true;
    // Public route — the slug is the capability, no session.
    // A credentialed fetch here is blocked by the browser: the
    // server answers public routes with a bare `*`, which a
    // credentials:"include" request may not use.
    api<LinkInfo>(`/payment_links/${slug}`, { credentials: "omit" })
      .then((d) => {
        if (!live) return;
        setInfo(d);
        setState("ready");
      })
      .catch((e) => {
        if (!live) return;
        setState(e instanceof ApiError && e.status === 404 ? "invalid" : "unavailable");
      });
    return () => {
      live = false;
    };
  }, [slug]);

  // The network is read off the number itself — no picker. The
  // customer just types the number and pays.
  const detectedNetwork = detectNetwork(phone);

  const openAmount = info?.amount_minor === null;
  const amountMinor = openAmount ? Math.round(Number(amount) * 100) : info?.amount_minor ?? 0;
  const amountValid = openAmount ? Number.isFinite(amountMinor) && amountMinor >= 100 : true;
  const phoneValid = phone.replace(/\D/g, "").length >= 9;
  const canPay = state === "ready" && phoneValid && amountValid && !paying && !busyCooldown;

  /** Create the intent for the link, then hand it to the option
      the payer chose: inline (the flow renders here) or hosted
      (navigate to the hosted checkout page). */
  const startPayment = async (choice: "inline" | "hosted") => {
    if (!canPay || !info) return;
    setError(null);
    setRetryAt(null);
    setPaying(choice);
    try {
      // Public route (slug + idempotency key) — no session, so no
      // credentials: the server answers `*` and a credentialed
      // fetch is blocked at the preflight.
      const res = await api<{ id: string; client_secret: string }>(`/payment_links/${slug}/pay`, {
        method: "POST",
        credentials: "omit",
        headers: { "Idempotency-Key": idemRef.current },
        body: JSON.stringify({
          phone: phone.trim(),
          network: detectedNetwork ?? "MTN",
          ...(openAmount ? { amount_minor: amountMinor } : {}),
        }),
      });
      if (choice === "hosted") {
        router.push(`/checkout/${res.id}?cs=${encodeURIComponent(res.client_secret)}`);
        return;
      }
      setFlowPhone(phone.trim());
      setFlowNet(flowNetwork(detectedNetwork));
      setIntent({ id: res.id, cs: res.client_secret });
      setPaying(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429 && e.code === "payment_in_progress") {
        // A prompt for this number is already live (the API holds
        // the lock for the prompt's whole approvable life). Do NOT
        // rotate the idempotency key and do NOT mint a new payment —
        // that is exactly how customers ended up with stacked
        // prompts and double debits. Reattach instead: the API names
        // the in-flight intent, and when it is THIS merchant's
        // intent it also hands back the checkout credential, so the
        // customer lands on the flow that is already polling that
        // prompt's status. Without the credential (the in-flight
        // intent belongs to another merchant) just tell them to
        // approve the prompt already on their phone.
        const intentId = typeof e.details.intent_id === "string" ? e.details.intent_id : null;
        const cs = typeof e.details.client_secret === "string" ? e.details.client_secret : null;
        // The refusal names when a new payment may start — keep it,
        // so the reattached flow can say so instead of waiting
        // silently on a prompt that may never have arrived.
        const retry = typeof e.details.retry_at === "string" ? e.details.retry_at : null;
        if (intentId && cs) {
          if (choice === "hosted") {
            router.push(`/checkout/${intentId}?cs=${encodeURIComponent(cs)}`);
            return;
          }
          setRetryAt(retry);
          setFlowPhone(phone.trim());
          setFlowNet(flowNetwork(detectedNetwork));
          setIntent({ id: intentId, cs });
          setPaying(null);
          return;
        }
        setRetryAt(retry);
        setInProgress(true);
        setPaying(null);
        return;
      }
      // A blocked number (429 number_blocked): the phone guard
      // refused the payment after repeated failed initiations, and
      // the API names when the block lifts (details.blocked_until).
      // Show the block and the lift time plainly — never the
      // "network is busy" message, which would send the customer
      // retrying straight into the same refusal. No busy cooldown:
      // a blockade is not a throttle, and the button stays usable
      // so a retry past the lift time works.
      if (e instanceof ApiError && e.status === 429 && e.code === "number_blocked") {
        const lift = shortLiftTime(typeof e.details.blocked_until === "string" ? e.details.blocked_until : null);
        setError(
          lift
            ? `This number is temporarily blocked after several failed payments. Try again after ${lift}.`
            : "This number is temporarily blocked after several failed payments. Please try again later.",
        );
        setPaying(null);
        return;
      }
      // A throttle rejection is not a completed attempt — nothing was
      // sent — but the customer must not re-submit straight into it:
      // show the busy message and cool the buttons down for 60s.
      if (e instanceof ApiError && isRateLimitError(e.code, e.message)) {
        idemRef.current = crypto.randomUUID();
        setError(BUSY_MESSAGE);
        setPaying(null);
        setBusyCooldown(true);
        if (busyTimer.current) clearTimeout(busyTimer.current);
        busyTimer.current = setTimeout(() => setBusyCooldown(false), 60_000);
        return;
      }
      // A completed attempt (paid, failed or rejected) consumes the
      // idempotency key — the next try is a NEW payment and must not
      // replay the old outcome.
      idemRef.current = crypto.randomUUID();
      setError(e instanceof ApiError ? e.message : "The payment could not be started. Please try again.");
      setPaying(null);
    }
  };

  return (
    <main className="min-h-dvh bg-[#f9fafb] text-[#111827] px-4 py-10 sm:py-14">
      <div className="mx-auto w-full max-w-md">
        <header className="sticky top-0 z-30 -mx-4 -mt-10 sm:-mt-14 bg-white/95 backdrop-blur border-b border-[#e5e7eb] px-4 py-3 mb-6">
          <div className="mx-auto w-full max-w-md flex items-center gap-3">
            <span className="flex items-center gap-2 shrink-0">
              <Mark size={22} />
              <span className="type-display text-[0.95rem] text-[#111827] tracking-[0.18em]">KEVPAY</span>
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

        {state === "loading" && (
          <div className="rounded-[1.5rem] bg-white border border-[#e5e7eb] p-6 sm:p-8">
            <div className="h-14 w-14 rounded-full bg-[#f3f4f6] animate-pulse mx-auto" />
            <div className="h-6 w-2/3 rounded bg-[#f3f4f6] animate-pulse mx-auto mt-4" />
            <div className="h-4 w-1/2 rounded bg-[#f3f4f6] animate-pulse mx-auto mt-3" />
            <div className="h-12 rounded-xl bg-[#f3f4f6] animate-pulse mt-6" />
            <div className="h-12 rounded-xl bg-[#f3f4f6] animate-pulse mt-3" />
          </div>
        )}

        {state === "invalid" && (
          <div className="rounded-[1.5rem] bg-white border border-[#e5e7eb] border-t-4 border-t-[#D92D20] p-6 sm:p-8 text-center">
            <span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[#FDECEC]" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="text-[#C62F35]">
                <path d="M6 6 L18 18 M18 6 L6 18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
              </svg>
            </span>
            <h1 className="font-display text-xl font-semibold">This payment link is not valid</h1>
            <p className="text-[0.92rem] text-[#4b5563] mt-2 leading-relaxed">
              The link may have been turned off by the merchant, or the address is incomplete.
              Ask the merchant for a new link or QR code.
            </p>
          </div>
        )}

        {state === "unavailable" && (
          <div className="rounded-[1.5rem] bg-white border border-[#e5e7eb] border-t-4 border-t-[#D92D20] p-6 sm:p-8 text-center">
            <span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[#FBEED3]" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="text-[#9A6A14]">
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.2" />
                <path d="M12 7v5l3.5 2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <h1 className="font-display text-xl font-semibold">Payments are briefly unavailable</h1>
            <p className="text-[0.92rem] text-[#4b5563] mt-2 leading-relaxed">Please try again in a few minutes.</p>
          </div>
        )}

        {state === "ready" && info && intent && (
          <>
            {retryAt && (
              <div className="rounded-[1.5rem] border border-[#D92D20]/25 bg-[#D92D20]/5 px-5 py-4 text-center mb-4" role="status">
                <p className="text-[0.92rem] text-[#111827] leading-relaxed">
                  A prompt for this number is already on its way — approve it on your phone.
                  {shortLiftTime(retryAt) ? ` If no prompt arrived, you can start a new payment after ${shortLiftTime(retryAt)}.` : ""}
                </p>
              </div>
            )}
            <CheckoutFlow id={intent.id} cs={intent.cs} autoVerifyPhone={flowPhone} autoVerifyNetwork={flowNet} onStartNew={startNewPayment} />
          </>
        )}

        {state === "ready" && info && !intent && (
          <div className="flex flex-col gap-4">
            {/* Merchant + amount — one flat dark field. The
                amount is the sentence, with the silver coin inline. */}
            <section className="rounded-[1.5rem] bg-[#D92D20] px-5 sm:px-6 pt-6 pb-6 text-white shadow-[0_18px_36px_-18px_rgba(217,45,32,0.65)]" aria-label="Payment details">
              {!openAmount && (
                <Rise delay={0.05}>
                <div>
                  <p className="type-display flex flex-wrap items-baseline gap-x-[0.14em] text-[clamp(2.9rem,13vw,4.25rem)] leading-none tracking-[-0.03em] text-white">
                    <GoldCoin />
                    <span className="whitespace-nowrap">
                      GH₵{amountParts(info.amount_minor!).major}
                      <span className="text-[0.45em] text-white/75">.{amountParts(info.amount_minor!).minor}</span>
                    </span>
                  </p>
                </div>
                </Rise>
              )}
              <Rise delay={0.12}>
              <div className={`flex items-center gap-3 ${!openAmount ? "mt-5" : ""}`}>
                <div
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white/15 font-display text-[1.35rem] font-bold text-white border-2 border-white/40"
                  aria-hidden="true"
                >
                  {info.merchant_name.trim().charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h1 className="font-display text-[1.25rem] leading-tight font-bold truncate">{info.merchant_name}</h1>
                  <p className="font-medium text-white/90 mt-0.5 truncate">{info.title}</p>
                </div>
              </div>
              </Rise>
              {info.description && <Rise delay={0.19}><p className="text-[0.92rem] text-white/90 mt-4 leading-relaxed break-words">{info.description}</p></Rise>}
            </section>

            {inProgress ? (
              <div className="rounded-[1.5rem] border border-[#D92D20]/25 bg-[#D92D20]/5 px-5 py-6 text-center">
                <h2 className="font-display text-lg font-semibold">Check your phone</h2>
                <p className="text-[0.92rem] text-[#4b5563] mt-2 leading-relaxed">
                  A payment prompt for this number is already on its way. Approve it with your MoMo PIN to
                  finish paying — please don&apos;t start another payment, or you could be charged twice.
                </p>
                <p className="text-[0.92rem] text-[#4b5563] mt-3 leading-relaxed">
                  Nothing arrived yet? Prompts can take a little while on a slow network. You can safely
                  close this page — the payment completes when you approve the prompt.
                  {retryAt && shortLiftTime(retryAt) ? ` You can start a new payment after ${shortLiftTime(retryAt)}.` : ""}
                </p>
              </div>
            ) : (
            <>
              {/* Option (a) — direct MoMo push, primary, first. */}
              <section className="rounded-[1.5rem] bg-white border border-[#e5e7eb] px-5 py-6 sm:px-6" aria-label="Pay with Mobile Money">
                <Rise delay={0.26}>
                <h2 className="type-display text-[1.25rem] text-[#111827]">Pay with Mobile Money</h2>
                <p className="text-[0.92rem] text-[#4b5563] leading-relaxed mt-1">
                  A prompt goes straight to your phone — approve it with your MoMo PIN.
                </p>
                </Rise>
                <form
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    void startPayment("inline");
                  }}
                  className="grid gap-4 mt-5"
                >
                  {openAmount && (
                    <div>
                      <label className={LABEL} htmlFor="pay-amount">Amount (GHS)</label>
                      <div className="flex items-center gap-2 rounded-2xl border border-[#e5e7eb] bg-white px-4 focus-within:border-[#D92D20] focus-within:ring-4 focus-within:ring-[#D92D20]/15">
                        <span className="font-display text-[1.25rem] font-semibold text-[#6b7280]" aria-hidden="true">GH₵</span>
                        <input
                          id="pay-amount"
                          className="w-full bg-transparent py-3.5 font-display text-[1.25rem] font-semibold tabular-nums text-[#111827] placeholder:text-[#6b7280] outline-none"
                          value={amount}
                          onChange={(e) => setAmount(e.target.value)}
                          placeholder="0.00"
                          inputMode="decimal"
                          required
                        />
                      </div>
                    </div>
                  )}
                  <Rise delay={0.33}>
                  <div>
                    <label className={LABEL} htmlFor="pay-phone">Mobile money number</label>
                    <input
                      id="pay-phone"
                      className={INPUT}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        // A different number is a different payment: the
                        // in-progress panel was about the old number's
                        // prompt, so it no longer applies.
                        setInProgress(false);
                        setError(null);
                      }}
                      placeholder="053 000 0000"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                    />
                    {detectedNetwork && (
                      <p className="mt-2">
                        <span className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full bg-[#D92D20]/[0.07] border border-[#D92D20]/20 px-2.5 py-1 text-[0.82rem] font-semibold text-[#111827]">
                          <NetworkLogo network={detectedNetwork} className="h-4 w-auto shrink-0" />
                          {detectedNetwork === "MTN" ? "MTN MoMo" : detectedNetwork === "TELECEL" ? "Telecel Cash" : "AT Money"} — detected from your number
                        </span>
                      </p>
                    )}
                  </div>
                  </Rise>

                  {error && (
                    <p className="text-[0.92rem] text-[#B3261E] bg-[#E5484D]/10 border border-[#E5484D]/25 rounded-xl px-3.5 py-2.5" role="alert">{error}</p>
                  )}

                  <Rise delay={0.4}>
                  <button
                    type="submit"
                    disabled={!canPay}
                    className="w-full rounded-2xl bg-[#D92D20] hover:bg-[#B42318] text-white type-display text-[0.95rem] py-4 shadow-[0_10px_24px_-10px_rgba(217,45,32,0.7)] transition-colors active:scale-[0.99] disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed"
                  >
                    {busyCooldown ? "Network busy — try again shortly" : paying === "inline" ? "Sending prompt…" : openAmount ? "Pay" : `Pay ${amountString(info.amount_minor!)}`}
                  </button>
                  </Rise>
                </form>
              </section>

              {/* Option (b) — the hosted checkout page, secondary. */}
              <section aria-label="Hosted checkout">
                <Rise delay={0.47}>
                <button
                  type="button"
                  onClick={() => void startPayment("hosted")}
                  disabled={!canPay}
                  className="w-full rounded-2xl border-2 border-[#e5e7eb] bg-white text-[#111827] type-display text-[0.92rem] py-4 px-4 hover:border-[#D92D20] hover:text-[#D92D20] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {paying === "hosted" ? "Opening checkout…" : "Continue on the hosted checkout page"}
                </button>
                </Rise>
                <p className="text-[0.92rem] text-[#4b5563] text-center leading-relaxed mt-2.5">
                  Prefer the full checkout page? Same payment, same prompt — on the hosted checkout instead.
                </p>
              </section>
            </>
            )}
          </div>
        )}

        <Rise delay={0.54}>
        <p className="flex items-center justify-center gap-1.5 text-center text-[0.85rem] text-[#4b5563] mt-6"><LockGlyph /> Secured by kevPay · Never share your PIN here</p>
        </Rise>
      </div>
    </main>
  );
}
