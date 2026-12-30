"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";
import { API_BASE } from "@/lib/api";
import { GoldCoin } from "./GoldCoin";

/**
 * CheckoutFlow — the whole payer payment flow, shared by the
 * hosted checkout page (checkout/[id]) and the payment-link page
 * (pay/[slug], inline direct push).
 *
 * One component owns the flow so the two pages can never drift
 * apart: the amount hero (principal + service fee + total, in
 * GH₵ only, never a %), the MoMo form, verify → consent → prompt
 * → poll, waiting, success and failure. The payer never sees the
 * gateway's name anywhere, and no fee percentage is ever printed.
 *
 * Lifecycle: created (intent exists, nothing submitted) ->
 * processing (prompt sent, awaiting PIN — do not create another
 * payment) -> successful / failed, verified by polling the intent
 * (GET /v1/checkout/{id}?cs=). Only a verified successful status
 * shows success. Polling runs every 2s in the first minute after
 * the prompt is sent, then every 5s, then every 15s (owner order,
 * 2026-11-27 — confirmation must land within ~5s of approval;
 * the server re-checks the gateway at most once per 3s per
 * charge, so a 2s poll is the fastest useful cadence).
 *
 * Flow, all in place — no hosted redirect anywhere:
 *   1. details: phone + network ->
 *      POST ${API_BASE}/v1/checkout/[id]/prepare (201) looks the
 *      number up and returns the registered account name.
 *   2. consent: the payer checks the amount, the account name and
 *      the number, then confirms.
 *   3. Confirm -> POST ${API_BASE}/v1/checkout/[id]/momo, which
 *      sends the prompt straight to the payer's phone -> waiting
 *      screen. The prompt is only sent after the payer confirms —
 *      never silently. An already-submitted payment (409) goes
 *      straight to the waiting screen — never a second charge. If
 *      the checkout has expired (410 checkout_expired), the payer
 *      needs a fresh payment link from the merchant.
 *
 * Direct MoMo push BY DEFAULT (owner order, 2026-11-27): on the
 * hosted checkout page the intent already knows the payer's phone
 * + network (stored at creation), so the page auto-verifies the
 * stored contact on load and lands straight on the consent screen
 * — no re-typing, no chooser. The prompt still goes out ONLY after
 * the payer taps Confirm on the consent screen: "direct by
 * default" removes the re-typing, never the payer's confirmation
 * of amount + account name. An intent with no stored phone falls
 * back to the manual form, exactly as before. The pay page's own
 * auto-verify (autoVerifyPhone, the number typed there) is
 * untouched, and so is its secondary hosted-checkout option.
 *
 * The poller pauses while the payer is on the consent screen (or a
 * verify/submit is in flight): a poll landing mid-consent would
 * flip the intent to requires_action and unmount the consent
 * screen before the payer can confirm. A requires_action intent
 * carrying a stored onewallet_ready next_action (reloaded page, or
 * back from consent) reopens the consent screen from the stored
 * phone, network and account name — a payment that was never
 * submitted is never left stranded.
 *
 * Return: after a RECORDED failed outcome, the flow returns to
 * return_url after 3 seconds and offers a "Return now" link. A
 * CONFIRMED payment never auto-redirects: the confirmation screen
 * stays until the payer taps "Start new payment" (or refreshes,
 * which starts a fresh session instead of restoring the old
 * confirmation — owner order, 2026-11-27). Pending/processing
 * never auto-redirect. The return is never proof of payment: only
 * a verified successful status shows the success screen, and the
 * flow says so.
 *
 * With no backend reachable the flow says so plainly and keeps
 * polling — a labelled demo intent renders ONLY when explicitly
 * requested with ?demo=1, never as a mask for a broken backend.
 *
 * Design (direction: sentence-as-layout, seed 1355878245): the
 * amount IS the sentence — set at poster scale in system type, with
 * the silver coin sitting inline on the baseline where a word would
 * be. One dark field holds the amount; the paper field
 * below holds the form. Flat colour, no gradients, no shadows at
 * rest, no monospace, labels in sentence case. Motion answers
 * actions: steps rise in, the coin turns, the prompt pulses rings
 * while it waits.
 */

interface Checkout {
  id: string;
  status: string;
  amount_minor: number;
  currency: string;
  reference: string;
  description: string | null;
  merchant_name: string;
  method: string;
  network: string | null;
  customer_hint: string | null;
  /** Not sent by the API today (verified in getCheckoutIntent);
      the test banner below arms itself if it ever appears. */
  mode?: string;
  /** The payer receipt, from GET /v1/checkout/:id (pinned at
      creation): principal + service fee, both in minor units.
      Absent on old intents — the hero then shows the total only. */
  merchant_amount?: number | null;
  fee_charged_to_customer?: number | null;
  next_action: {
    type?: string;
    url?: string;
    phone?: string;
    network?: string;
    account_name?: string | null;
    ussd_fallback?: string;
    ussdFallback?: string;
    /** The prompt's expiry, as the adapter stores it (camelCase). */
    expiresAt?: string;
    expires_at?: string;
    flw_ref?: string;
  } | null;
  return_url: string | null;
  /** The payment link this intent was created from, when it was
      one — the hosted checkout offers a fresh payment on the same
      link after this one completes. Null for API-created intents
      and for intents created before the slug was stored. */
  payment_link_slug?: string | null;
  expires_at: string;
}

// Ghana MNO prefix detection
const NETWORK_PREFIXES: Record<string, { name: string; color: string; short: string }> = {
  "24": { name: "MTN MoMo",    color: "#FFCC00", short: "MTN" },
  "54": { name: "MTN MoMo",    color: "#FFCC00", short: "MTN" },
  "55": { name: "MTN MoMo",    color: "#FFCC00", short: "MTN" },
  "59": { name: "MTN MoMo",    color: "#FFCC00", short: "MTN" },
  "25": { name: "MTN MoMo",    color: "#FFCC00", short: "MTN" },
  "53": { name: "MTN MoMo",    color: "#FFCC00", short: "MTN" },
  "20": { name: "Telecel Cash", color: "#E4002B", short: "TELECEL" },
  "50": { name: "Telecel Cash", color: "#E4002B", short: "TELECEL" },
  "26": { name: "AT Money",     color: "#00A0DC", short: "AT" },
  "56": { name: "AT Money",     color: "#00A0DC", short: "AT" },
  "27": { name: "AT Money",     color: "#00A0DC", short: "AT" },
  "57": { name: "AT Money",     color: "#00A0DC", short: "AT" },
};

function detectNetwork(phone: string): { name: string; color: string; short: string } | null {
  const digits = phone.replace(/\D/g, "");
  let local = digits;
  if (digits.startsWith("233") && digits.length === 12) local = digits.slice(3);
  else if (digits.startsWith("0") && digits.length === 10) local = digits.slice(1);
  if (local.length < 2) return null;
  return NETWORK_PREFIXES[local.slice(0, 2)] ?? null;
}

/** A provider throttle surfaced as an API error: the customer should
    wait and try again later, not hammer retry — every immediate retry
    burns more of the day's shared provider quota. */
function isRateLimitError(code: string, message: string): boolean {
  return code === "PROVIDER_UNAVAILABLE" || /\b429\b/.test(message) || /rate limit/i.test(message);
}

const BUSY_MESSAGE =
  "The network is busy right now — please wait a few minutes and try again. No money has been taken.";

/** The backend's network code for a detected prefix: the page
    detects "AT" from the number, the API expects "AIRTELTIGO". */
function networkCode(short: string): "MTN" | "TELECEL" | "AIRTELTIGO" | null {
  if (short === "MTN") return "MTN";
  if (short === "TELECEL") return "TELECEL";
  if (short === "AT") return "AIRTELTIGO";
  return null;
}

/** Demo intent, shown ONLY on explicit ?demo=1. Clearly labelled
    demo wherever it appears; paying from it explains the service
    isn't live. A real checkout whose backend is unreachable gets
    an honest error instead — never this. */
function demoCheckout(id: string): Checkout {
  return {
    id,
    status: "created",
    amount_minor: 10000,
    currency: "GHS",
    reference: "DEMO-" + id.slice(0, 8).toUpperCase(),
    description: "Demo payment — no real money moves.",
    merchant_name: "Demo Merchant",
    method: "mobile_money",
    network: null,
    customer_hint: null,
    merchant_amount: 9800,
    fee_charged_to_customer: 200,
    next_action: null,
    return_url: null,
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
}

/** A verified MoMo number: the registered account name the
    lookup returned, shown on the consent screen before anything
    is sent. Null name means the lookup couldn't confirm a name
    (transport failure, fail open) — the payer still confirms the
    number and amount. */
interface VerifiedInfo {
  accountName: string | null;
  phone: string;
  network: string;
}

/** A direct MoMo payment in flight. Kept at the flow level so the
    waiting screen survives the intent flipping to "processing"
    (which swaps the body from the form to the waiting state) — the
    payer keeps seeing the prompt instructions and the total, and
    cancelling here drops back to the generic waiting card, never
    to a fresh pay form. Cleared on a terminal status. */
interface DirectInfo {
  totalMinor: number;
  phone: string;
  network: string;
  submittedAt: number;
  /** The submit came back as already-submitted: the prompt is
      already on the phone, this tap didn't send a second one. */
  alreadySubmitted?: boolean;
}

/* Amount rendering honours the session's own currency (the API
   returns it per intent) — GH₵ / ₦ symbols, code as fallback. */
const CURRENCY_SYMBOLS: Record<string, string> = { GHS: "GH₵", NGN: "₦" };

function amountParts(amount_minor: number, currency: string) {
  return {
    symbol: CURRENCY_SYMBOLS[currency] ?? `${currency} `,
    major: Math.floor(amount_minor / 100).toLocaleString("en-GH"),
    minor: String(amount_minor % 100).padStart(2, "0"),
  };
}

function amountString(amount_minor: number, currency: string): string {
  const p = amountParts(amount_minor, currency);
  return `${p.symbol}${p.major}.${p.minor}`;
}

/** A prompt's expiry as a short local time ("6:30 PM") — the
    customer sees when the prompt on their phone stops being
    approvable, so a missing prompt is diagnosable instead of a
    silent wait. Null when the input is absent or unparseable. */
function shortTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** The live prompt's expiry from the intent's await_prompt
    next_action. The gateway adapter stores it as `expiresAt`
    (camelCase — the Checkout type used to declare only the
    snake_case `expires_at`, which is why the waiting card never
    showed it); `expires_at` is read as a fallback for older
    stored actions. Null when no prompt is live. */
function promptExpiresAt(data: Checkout): string | null {
  const na = data.next_action;
  if (na?.type !== "await_prompt") return null;
  return na.expiresAt ?? na.expires_at ?? null;
}

/** The payer receipt: principal + service fee + total, all in
    minor units, from the pinned fields the API returns. Null when
    the fee is zero or the fields are absent — the hero then shows
    the total alone rather than a GH₵0.00 fee line. */
function receiptBreakdown(data: Checkout): { principal: number; fee: number; total: number } | null {
  if (typeof data.fee_charged_to_customer !== "number" || typeof data.merchant_amount !== "number") return null;
  if (data.fee_charged_to_customer <= 0) return null;
  return { principal: data.merchant_amount, fee: data.fee_charged_to_customer, total: data.amount_minor };
}

/** One entrance rise, staggered by delay. Motion answers the
    action; reduced motion gets the content with no travel. */
export function Rise({ delay = 0, className, children }: { delay?: number; className?: string; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduced ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

const TERMINAL = new Set(["succeeded", "failed", "reversed", "expired"]);

/** A fresh payment session exists for this checkout: it was created
    from a payment link (go back to the link) or it carries a
    return_url (go back to the shop). Without either, there is
    nothing new to start, so no "Start new payment" button. */
function canStartNew(data: Checkout): boolean {
  return Boolean(data.payment_link_slug) || Boolean(data.return_url);
}

/** While a prompt is in flight, poll every 2s in the first minute
    after it was sent — that is when most customers approve — then
    every 5s, then every 15s once the prompt is old. The server
    re-queries the gateway at most once per 3s per charge, so a 2s
    poll phase keeps the confirmation within ~5s of approval
    without hammering the gateway once the minute is up. */
function directPollDelay(submittedAt: number): number {
  const age = Date.now() - submittedAt;
  if (age < 90_000) return 1_000;
  if (age < 180_000) return 2_500;
  return 10_000;
}

/** No poll on this flow runs faster than every 5s while no prompt
    is in flight — the provider rate-limits faster polling, and
    hammering it burns the day's shared quota. */
function pollDelay(attempt: number): number {
  if (attempt < 25) return 5_000;
  return 15_000;
}

export type MomoNetwork = "MTN" | "TELECEL" | "AIRTELTIGO";

export function CheckoutFlow({
  id,
  cs,
  isReturn = false,
  autoVerifyPhone = null,
  autoVerifyNetwork = null,
  autoVerifyStored = false,
  autoSubmit = false,
  onStartNew = undefined,
}: {
  id: string;
  cs: string | undefined;
  /** The page was opened from a return (a reference or status in
      the URL): if the intent can't be read, show the waiting
      screen rather than spinning on Loading. */
  isReturn?: boolean;
  /** Payment-link inline flow: the number (and network) the payer
      already typed on the pay page — verify it straight away
      instead of asking for it again. */
  autoVerifyPhone?: string | null;
  autoVerifyNetwork?: MomoNetwork | null;
  /** Hosted checkout, direct by default (owner order 2026-11-27):
      the intent already carries the payer's phone + network, so
      verify the STORED contact on load and land straight on the
      consent screen — no re-typing, no chooser. The prompt still
      goes out only after the payer taps Confirm there. An intent
      with no stored phone falls back to the manual form. */
  autoVerifyStored?: boolean;
  /** Payment link single page: prepare then prompt immediately,
      no consent page in between. */
  autoSubmit?: boolean;
  /** Start a NEW payment session after this one is confirmed.
      Called with the confirmed checkout when the payer taps "Start
      new payment", and automatically when the flow first loads an
      already-confirmed intent (a refresh/revisit — the completed
      session is never restored, owner order 2026-11-27). The host
      decides what "new" means: the pay page resets to its fresh
      form, the hosted checkout goes back to the payment link. The
      flow only offers it when a fresh start exists — a payment-link
      slug or a return_url — so an API-created intent with neither
      shows the confirmation with no dead button. */
  onStartNew?: (data: Checkout) => void;
}) {
  const [data, setData] = useState<Checkout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  // On a return the payer may have already paid: if the intent
  // can't be read at all (backend unreachable / not yet consistent),
  // show the waiting screen rather than spinning on Loading — the
  // poll keeps trying in the background.
  const [returnPending, setReturnPending] = useState(false);
  const [direct, setDirect] = useState<DirectInfo | null>(null);
  // Hold the poller while the payer is on the consent screen (or a
  // create/submit is in flight): a poll that lands mid-consent
  // would flip the intent to requires_action and unmount the
  // consent screen before the payer can confirm. The form sets
  // this; the poller resumes the moment the hold lifts.
  const [holdPoll, setHoldPoll] = useState(false);
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduced = useReducedMotion();

  // A terminal status ends the direct flow: the body switches to
  // the success / failure card and the waiting screen is done.
  useEffect(() => {
    if (data && TERMINAL.has(data.status)) setDirect(null);
  }, [data]);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_BASE}/v1/checkout/` + id + "?cs=" + encodeURIComponent(cs ?? ""), {
        cache: "no-store",
      });
      let body: Checkout & { error?: { message?: string } };
      try {
        body = await r.json();
      } catch {
        // No JSON came back — the proxy/backend is unreachable, not
        // "link not valid". Say so plainly (the poll keeps trying,
        // and a later success clears this); demo only on ?demo=1.
        // On a return, the waiting screen is the honest state.
        if (isReturn) {
          setReturnPending(true);
        } else if (new URLSearchParams(window.location.search).get("demo") === "1") {
          setDemo(true);
          setData(demoCheckout(id));
        } else {
          setError("The payment service isn't reachable right now. No money has been taken — this page keeps checking, or try again in a few minutes.");
        }
        return null;
      }
      if (!r.ok) {
        if (isReturn) {
          setReturnPending(true);
          return null;
        }
        setError(body?.error?.message ?? "This payment link is not valid.");
        return null;
      }
      setDemo(false);
      setError(null);
      setReturnPending(false);
      setData(body);
      return body as Checkout;
    } catch {
      if (isReturn) {
        setReturnPending(true);
      } else if (new URLSearchParams(window.location.search).get("demo") === "1") {
        setDemo(true);
        setData(demoCheckout(id));
      } else {
        setError("The payment service isn't reachable right now. No money has been taken — this page keeps checking, or try again in a few minutes.");
      }
      return null;
    }
  }, [id, cs, isReturn]);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      // Consent hold (see holdPoll above): idle on a 5s timer
      // instead of loading, so the consent screen is never
      // unmounted by a poll landing mid-confirm.
      if (holdPoll) {
        timer.current = setTimeout(tick, 5_000);
        return;
      }
      const tickT0 = Date.now();
      const body = await load();
      if (!live) return;
      // Success NEVER auto-starts a new payment (owner fix
      // 2026-12-29): confirmed stays confirmed on reload/remount;
      // only the explicit Start new payment button resets.
      if (body && TERMINAL.has(body.status)) {
        // After a RECORDED failed outcome, the checkout returns to
        // return_url after 3 seconds and offers a "Return now" link
        // (on the terminal card below). A CONFIRMED payment never
        // auto-redirects — the confirmation screen stays until the
        // payer taps "Start new payment". Pending/processing never
        // auto-redirect. The return itself is never proof of
        // payment — these cards only render on a verified status.
        if (body.status === "failed" && body.return_url) {
          setTimeout(() => { window.location.href = body.return_url!; }, 3000);
        }
        return;
      }
      attempt.current += 1;
      // While a direct MoMo payment is in flight, the verified
      // status is polled every 2s in the first minute after the
      // prompt, then 5s, then 15s (directPollDelay above).
      const delay = isReturn ? 1_500 : direct ? directPollDelay(direct.submittedAt) : pollDelay(attempt.current);
      // Cadence from tick START, not after the response: delay +
      // response time stacked into a 2.7s poll cycle live.
      timer.current = setTimeout(tick, Math.max(250, delay - (Date.now() - tickT0)));
    };
    tick();
    return () => {
      live = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load, isReturn, direct, holdPoll, onStartNew]);

  if (error) return <ErrorCard title={error.includes("isn't reachable") ? "Payment service unreachable" : "Link not valid"} body={error} />;
  if (!data) {
    if (isReturn && returnPending) {
      return <WaitingCard merchantName="the merchant" onRefresh={load} isReturn />;
    }
    return <Loading />;
  }

  const bodyKey = TERMINAL.has(data.status) ? data.status : "active"; // stable: remounting on next_action flips re-ran prepare = loop

  return (
    <div className="flex flex-col gap-4">
      {demo && (
        <p className="rounded-2xl bg-[#FBEED3] border border-[#E8A13A]/50 px-4 py-2.5 text-center text-[0.85rem] font-medium text-[#7A5510]">
          Demo preview — the payment service isn&apos;t connected, no real money moves
        </p>
      )}
      {data.mode === "test" && !demo && (
        <p className="rounded-2xl bg-[#FBEED3] border border-[#E8A13A]/50 px-4 py-2.5 text-center text-[0.85rem] font-medium text-[#7A5510]">
          Test mode — practice checkout, no real money moves
        </p>
      )}
      <Rise delay={0}>
        <AmountHero data={data} />
      </Rise>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={bodyKey}
          initial={reduced ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? undefined : { opacity: 0, y: -8 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
        >
          <Body
            data={data}
            cs={cs}
            onRefresh={load}
            isReturn={isReturn}
            demo={demo}
            direct={direct}
            onDirectChange={setDirect}
            onHoldPollChange={setHoldPoll}
            autoVerifyPhone={autoVerifyPhone}
            autoVerifyNetwork={autoVerifyNetwork}
            autoVerifyStored={autoVerifyStored}
            autoSubmit={autoSubmit}
            onStartNew={onStartNew}
          />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Amount hero — the sentence is the layout. The amount, set at
 * poster scale in system type, with the silver coin inline on the
 * baseline where a word would be. One flat dark field; the
 * paper field below holds the form. The receipt underneath shows
 * the three figures in GH₵ only: principal, service fee, total.
 * ------------------------------------------------------------------ */

function AmountHero({ data }: { data: Checkout }) {
  const p = amountParts(data.amount_minor, data.currency);
  const receipt = receiptBreakdown(data);
  return (
    <section className="rounded-[1.5rem] bg-[#D92D20] px-5 sm:px-6 pt-6 pb-6 text-white shadow-[0_18px_36px_-18px_rgba(217,45,32,0.65)]" aria-label="Amount to pay">
      <Rise delay={0.05}>
      <p className="type-display flex flex-wrap items-baseline gap-x-[0.14em] text-[clamp(2.9rem,13vw,4.25rem)] leading-none tracking-[-0.03em] text-white">
        <GoldCoin />
        <span className="whitespace-nowrap">
          {p.symbol}
          {p.major}
          <span className="text-[0.45em] text-white/75">.{p.minor}</span>
        </span>
      </p>
      </Rise>
      <Rise delay={0.12}>
      <p className="mt-4 text-[0.92rem] font-semibold text-white break-words">Pay to {data.merchant_name}</p>
      {data.description && (
        <p className="mt-1 text-[0.92rem] leading-relaxed text-white/90 break-words">{data.description}</p>
      )}
      </Rise>
      {receipt && (
        <Rise delay={0.19}>
        <dl className="mt-5 rounded-2xl bg-white/15 border border-white/20 px-4 py-1.5">
          <div className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-[0.92rem] text-white">Amount</dt>
            <dd className="text-[0.92rem] font-semibold tabular-nums text-white text-right min-w-0 break-words">
              {amountString(receipt.principal, data.currency)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-[0.92rem] text-white">Service fee</dt>
            <dd className="text-[0.92rem] font-semibold tabular-nums text-white text-right min-w-0 break-words">
              {amountString(receipt.fee, data.currency)}
            </dd>
          </div>
        </dl>
        </Rise>
      )}
      <Rise delay={0.26}>
      <p className="mt-4 text-[0.82rem] text-white/80 break-all">Ref {data.reference}</p>
      </Rise>
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * Body — switches on payment status
 * ------------------------------------------------------------------ */

function Body({ data, cs, onRefresh, isReturn, demo, direct, onDirectChange, onHoldPollChange, autoVerifyPhone, autoVerifyNetwork, autoVerifyStored, autoSubmit, onStartNew }: {
  data: Checkout;
  cs: string | undefined;
  onRefresh: () => void;
  isReturn: boolean;
  demo: boolean;
  direct: DirectInfo | null;
  onDirectChange: (d: DirectInfo | null) => void;
  onHoldPollChange: (v: boolean) => void;
  autoVerifyPhone: string | null;
  autoVerifyNetwork: MomoNetwork | null;
  autoVerifyStored: boolean;
  autoSubmit: boolean;
  onStartNew?: (data: Checkout) => void;
}) {
  // A failed payment can be retried in place, on this page.
  const [retry, setRetry] = useState(false);
  const formProps = {
    data,
    cs,
    demo,
    onDirectChange,
    onRefresh,
    onHoldPollChange,
    autoVerifyPhone,
    autoVerifyNetwork,
    autoVerifyStored,
    autoSubmit,
  };

  switch (data.status) {
    case "succeeded":
      return <SucceededCard data={data} onStartNew={onStartNew && canStartNew(data) ? () => onStartNew(data) : undefined} />;

    case "failed":
      if (retry) return <PaymentForm {...formProps} />;
      return (
        <StatusCard tone="bad">
          <CrossIcon />
          <h1 className="type-display text-[1.25rem] text-[#C62F35] mt-3 mb-1.5">Payment not completed</h1>
          <p className="text-[0.92rem] text-[#9E2126] leading-relaxed mb-5">
            Nothing was taken. The payment didn&apos;t go through — you can try again.
            {data.return_url && " Returning in 3 seconds."}
          </p>
          <button
            onClick={() => { try { localStorage.removeItem(`kevpay:submitted:${data.id}`); } catch {} onDirectChange(null); setRetry(true); }}
            className="inline-block px-6 py-3 rounded-2xl bg-[#D92D20] text-white font-semibold text-[0.92rem] hover:bg-[#B42318] transition-colors cursor-pointer"
          >
            Try again
          </button>
          {data.return_url && (
            <span className="block mt-3">
              <BackLink url={data.return_url} label="Return now" />
            </span>
          )}
        </StatusCard>
      );

    case "expired":
      return (
        <StatusCard tone="neutral">
          <ClockIcon />
          <h1 className="type-display text-[1.25rem] text-gray-900 mt-3 mb-1.5">This link has expired</h1>
          <p className="text-[0.92rem] text-gray-600 leading-relaxed mb-5">
            Nothing was taken. Return to {data.merchant_name} to get a fresh payment link.
          </p>
          {data.return_url && <BackLink url={data.return_url} label={"Back to " + data.merchant_name} />}
        </StatusCard>
      );

    case "requires_action":
      // Nothing submitted yet — the page was reloaded after the
      // verify step, or the payer went back from the consent
      // screen. A stored onewallet_ready next_action reopens the
      // consent screen from the verified phone, network and
      // account name; never a waiting screen for a payment that
      // was never sent, and never a second payment created for
      // the same intent.
      if (data.next_action?.type === "onewallet_ready") {
        return (
          <PaymentForm
            {...formProps}
            initialStep="consent"
            initialVerified={{
              accountName: data.next_action.account_name ?? null,
              phone: data.next_action.phone ?? "",
              network: data.next_action.network ?? "",
            }}
          />
        );
      }
      return <WaitingCard merchantName={data.merchant_name} onRefresh={onRefresh} isReturn={isReturn} promptExpiresAt={promptExpiresAt(data)} />;

    case "unknown":
    case "manual_review":
    case "processing":
      // A direct MoMo payment in flight keeps its own waiting
      // screen (prompt instructions + total + a way to stop
      // waiting without paying again). Cancelling drops to the
      // generic waiting card — the payment stays processing and
      // can still be checked there.
      if (direct) {
        return (
          <DirectWaitingCard
            totalMinor={direct.totalMinor}
            currency={data.currency}
            merchantName={data.merchant_name}
            phone={direct.phone}
            network={direct.network}
            submittedAt={direct.submittedAt}
            alreadySubmitted={direct.alreadySubmitted}
            promptExpiresAt={promptExpiresAt(data)}
            onCancel={() => onDirectChange(null)}
            onRefresh={onRefresh}
            returnUrl={data.return_url}
          />
        );
      }
      return <WaitingCard merchantName={data.merchant_name} onRefresh={onRefresh} isReturn={isReturn} promptExpiresAt={promptExpiresAt(data)} />;

    default:
      // Back with a reference but the intent not yet terminal:
      // wait for the verified status, don't show the pay form
      // again — a second payment here could double-pay.
      if (isReturn) return <WaitingCard merchantName={data.merchant_name} onRefresh={onRefresh} isReturn={isReturn} promptExpiresAt={promptExpiresAt(data)} />;
      return <PaymentForm {...formProps} />;
  }
}

/* ------------------------------------------------------------------ *
 * Success — the verified receipt. Generic neutral styling (owner
 * order, 2026-11-27): white card, system type, dark-gray button.
 * Title + receipt rows + button, no paragraph: the amount paid,
 * the merchant, the reference and the time the page verified the
 * payment. The time is the moment THIS page observed the verified
 * successful status — the card only mounts on that status, so it
 * is never a guess and never a stored value from an old session
 * (a refresh never restores a confirmation).
 * ------------------------------------------------------------------ */

function SucceededCard({ data, onStartNew }: { data: Checkout; onStartNew?: () => void }) {
  // The moment this page verified the payment: the card mounts
  // when the polled status first reads succeeded.
  const [confirmedAt] = useState(() => new Date());
  const receipt = receiptBreakdown(data);
  const rows: [string, string][] = [
    ["Total paid", amountString(data.amount_minor, data.currency)],
    ...(receipt
      ? [
          ["Amount", amountString(receipt.principal, data.currency)],
          ["Service fee", amountString(receipt.fee, data.currency)],
        ] as [string, string][]
      : []),
    ["Merchant", data.merchant_name],
    ["Reference", data.reference],
    ...(data.network || data.method
      ? [["Method", data.network ?? data.method.replace(/_/g, " ")] as [string, string]]
      : []),
    ["Time", confirmedAt.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })],
    ["Status", "Paid"],
  ];

  return (
    <div className="rounded-[1.5rem] border border-gray-200 border-t-4 border-t-[#D92D20] bg-white px-5 sm:px-6 py-7 text-center">
      <SealCheck />
      <h1 className="type-display text-[1.25rem] text-gray-900 mt-4 mb-1.5">Payment received</h1>
      <dl className="mt-5 text-left bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-[0.92rem] font-semibold text-gray-600 shrink-0">{k}</dt>
            <dd className={`text-[0.92rem] text-gray-900 text-right min-w-0 break-words ${k === "Total paid" ? "type-display" : k === "Status" ? "font-semibold text-[#D92D20]" : "font-medium"}`}>{v}</dd>
          </div>
        ))}
      </dl>
      {onStartNew && (
        <button
          onClick={onStartNew}
          className="w-full px-6 py-3.5 rounded-2xl bg-[#D92D20] text-white font-semibold text-[0.92rem] hover:bg-[#B42318] transition-colors cursor-pointer mt-5"
        >
          Start new payment
        </button>
      )}
      {data.return_url && (
        <span className="block mt-5">
          <BackLink url={data.return_url} label="Return now" />
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Waiting — the payment is in flight or the return is being
 * verified. Nothing here claims success: only a verified
 * successful status shows the success screen.
 * ------------------------------------------------------------------ */

function WaitingCard({ merchantName, onRefresh, isReturn, promptExpiresAt = null }: {
  merchantName: string;
  onRefresh: () => void;
  isReturn: boolean;
  /** When a prompt is already live on the payer's phone
      (reattached in-flight intent), its expiry — so the customer
      sees the prompt is real and when it stops being approvable,
      instead of waiting on a silent spinner. */
  promptExpiresAt?: string | null;
}) {
  const [checking, setChecking] = useState(false);
  const expires = shortTime(promptExpiresAt);
  return (
    <StatusCard tone="wait">
      <Spinner />
      <h1 className="type-display text-[1.25rem] text-[#9A6A14] mt-3 mb-1.5">Confirming your payment</h1>
      <p className="text-[0.92rem] text-[#7A5510] leading-relaxed">
        {isReturn
          ? "We're confirming your payment. This page updates automatically — if money left your wallet, "
            + merchantName + " will be notified."
          : "Your payment is being processed. This page updates automatically — if money left your wallet, "
            + merchantName + " will be notified."}
      </p>
      {expires && (
        <p className="text-[0.92rem] text-[#7A5510] leading-relaxed mt-3">
          A prompt was already sent to your phone — approve it before {expires}. If no prompt arrived, wait for this payment to finish before starting another.
        </p>
      )}
      <p className="text-[0.92rem] text-[#7A5510] leading-relaxed mt-3">
        Do not create another payment — this one is still being confirmed.
      </p>
      <button
        onClick={async () => { setChecking(true); await onRefresh(); setChecking(false); }}
        disabled={checking}
        className="inline-block px-6 py-3 rounded-2xl border-2 border-[#e5e7eb] text-[#111827] font-semibold text-[0.92rem] hover:border-[#D92D20] hover:text-[#D92D20] transition-colors disabled:opacity-50 mt-5 cursor-pointer"
      >
        {checking ? "Checking…" : "Check status"}
      </button>
    </StatusCard>
  );
}

/* ------------------------------------------------------------------ *
 * Direct waiting — the MoMo prompt is on the payer's phone. The
 * payment stays processing until the poll verifies it successful
 * or failed; nothing here starts a new charge. After the poll
 * window the card says plainly it is still processing and offers
 * a re-check, never a new payment. Cancelling only stops waiting
 * here — the payment keeps processing and can be checked later.
 * ------------------------------------------------------------------ */

/** 30 polls at 5s: after this long with no verified outcome, say
    so plainly instead of spinning forever. */
const DIRECT_POLL_WINDOW_MS = 150_000;

/** The prompt, ringing: gray rings pulse out from the phone while
    the payer approves on it. One static ring when motion is reduced. */
function PromptRings() {
  const reduced = useReducedMotion();
  return (
    <div className="relative mx-auto grid h-[84px] w-[84px] place-items-center" aria-hidden="true">
      {!reduced && [0, 1].map((i) => (
        <motion.span
          key={i}
          className="absolute inset-0 rounded-full border-2 border-[#D92D20]/60"
          initial={{ scale: 0.55, opacity: 0.7 }}
          animate={{ scale: 1.7, opacity: 0 }}
          transition={{ duration: 2, repeat: Infinity, delay: i, ease: "easeOut" }}
        />
      ))}
      {reduced && <span className="absolute inset-2 rounded-full border-2 border-[#D92D20]/60" />}
      <span className="relative grid h-14 w-14 place-items-center rounded-full bg-[#D92D20]/10">
        <PhoneGlyph />
      </span>
    </div>
  );
}

function PhoneGlyph() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" className="text-[#D92D20]" aria-hidden="true">
      <path
        d="M6.8 3.5c.5-.5 1.3-.5 1.8 0l1.7 1.7c.4.4.5 1.1.2 1.6l-.8 1.3c-.3.5-.2 1.1.2 1.6l2.4 2.4c.5.4 1.1.5 1.6.2l1.3-.8c.5-.3 1.2-.2 1.6.2l1.7 1.7c.5.5.5 1.3 0 1.8l-1.2 1.2c-.7.7-1.6 1-2.5.8-2.9-.6-6.4-4.1-7-7-.2-.9.1-1.8.8-2.5l1.2-1.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

function DirectWaitingCard({ totalMinor, currency, merchantName, phone, network, submittedAt, alreadySubmitted = false, promptExpiresAt = null, onCancel, onRefresh, returnUrl }: {
  totalMinor: number;
  currency: string;
  merchantName: string;
  phone: string;
  network: string;
  submittedAt: number;
  alreadySubmitted?: boolean;
  /** The live prompt's expiry (from the intent's await_prompt
      next_action) — so the payer sees when the prompt on their
      phone stops being approvable. */
  promptExpiresAt?: string | null;
  onCancel: () => void;
  onRefresh: () => void;
  returnUrl: string | null;
}) {
  const [windowStart, setWindowStart] = useState(submittedAt);
  const [now, setNow] = useState(() => Date.now());
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);
  const stillProcessing = now - windowStart >= DIRECT_POLL_WINDOW_MS;
  const networkLabel = network === "AIRTELTIGO" ? "AT Money" : network === "TELECEL" ? "Telecel Cash" : "MTN MoMo";
  const expires = shortTime(promptExpiresAt);

  const recheck = async () => {
    setChecking(true);
    setWindowStart(Date.now());
    await onRefresh();
    setChecking(false);
  };

  return (
    <StatusCard tone="wait">
      <PromptRings />
      <h1 className="type-display text-[1.25rem] text-[#9A6A14] mt-3 mb-1.5">Approve the prompt on your phone</h1>
      <p className="text-[0.92rem] text-[#7A5510] leading-relaxed">
        {alreadySubmitted
          ? <>This payment was already submitted — the prompt is on <span className="font-semibold">{phone}</span> ({networkLabel}). Enter your MoMo PIN to approve it.</>
          : <>A payment prompt was sent to <span className="font-semibold">{phone}</span> ({networkLabel}). Enter your MoMo PIN to approve it.</>}
      </p>
      <p className="type-display text-[1.5rem] text-gray-900 mt-4">
        {amountString(totalMinor, currency)}
      </p>
      <p className="text-[0.92rem] text-[#7A5510] mt-1">
        This page updates automatically once {merchantName} is notified.
      </p>
      {expires && (
        <p className="text-[0.92rem] text-[#7A5510] mt-1">
          Approve it before {expires}.
        </p>
      )}
      {stillProcessing && (
        <p className="text-[0.92rem] text-[#7A5510] leading-relaxed mt-4 bg-white/60 border border-[#E8A13A]/40 rounded-2xl px-4 py-3">
          Still processing — check back, do not pay again. If money left your wallet, {merchantName} will be notified.
        </p>
      )}
      <div className="flex flex-col gap-2.5 mt-5">
        {stillProcessing && (
          <button
            onClick={recheck}
            disabled={checking}
            className="w-full px-6 py-3 rounded-2xl bg-[#D92D20] text-white font-semibold text-[0.92rem] hover:bg-[#B42318] transition-colors disabled:opacity-50 cursor-pointer"
          >
            {checking ? "Checking…" : "Check again"}
          </button>
        )}
        {returnUrl && (
          <BackLink url={returnUrl} label={"Back to " + merchantName} />
        )}
      </div>
      <p className="text-[0.92rem] text-[#7A5510] leading-relaxed mt-4">
        Cancelling only stops waiting here — the payment stays processing and can be checked later. Do not pay again.
      </p>
    </StatusCard>
  );
}

/* ------------------------------------------------------------------ *
 * Payment form — Mobile Money only, all three networks by direct
 * prompt: details -> verify (account name) -> consent -> submit
 * -> waiting. No hosted redirect anywhere.
 * ------------------------------------------------------------------ */

const MOMO_NETWORKS: { code: MomoNetwork; label: string; full: string; logo: string }[] = [
  { code: "MTN", label: "MTN", full: "MTN MoMo", logo: "MTN" },
  { code: "TELECEL", label: "Telecel", full: "Telecel Cash", logo: "TELECEL" },
  { code: "AIRTELTIGO", label: "AT", full: "AT Money", logo: "AT" },
];

/** Normalize to the 10-digit local form the backend submits
    (0XXXXXXXXX). International 233XXXXXXXXX is accepted too. */
function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("0")) return digits;
  if (digits.length === 12 && digits.startsWith("233")) return "0" + digits.slice(3);
  return null;
}

type FormStep = "details" | "consent" | "otp" | "waiting" | "paused" | "expired";

function PaymentForm({ data, cs, demo, initialStep, initialVerified, autoVerifyPhone, autoVerifyNetwork, autoVerifyStored, autoSubmit, onDirectChange, onRefresh, onHoldPollChange }: {
  data: Checkout;
  cs: string | undefined;
  demo: boolean;
  /** The expired screen, when the intent itself already expired. */
  initialStep?: FormStep;
  /** A verified number carried back from a stored onewallet_ready
      next_action (page reloaded after verify) — reopen consent
      straight from it. */
  initialVerified?: VerifiedInfo | null;
  /** The number (and network) the payer already typed on the pay
      page — verify it straight away instead of asking again. */
  autoVerifyPhone?: string | null;
  autoVerifyNetwork?: MomoNetwork | null;
  /** Hosted checkout, direct by default: verify the contact the
      intent was created with, instead of asking the payer to
      re-type it. See runVerifyStored below. */
  autoVerifyStored?: boolean;
  autoSubmit?: boolean;
  onDirectChange: (d: DirectInfo | null) => void;
  onRefresh: () => void;
  onHoldPollChange: (v: boolean) => void;
}) {
  const [phone, setPhone] = useState(
    autoVerifyPhone ?? initialVerified?.phone ?? (data.customer_hint ? data.customer_hint.replace(/\*/g, "") : ""),
  );
  // MTN is the default network. Typing a number auto-picks its
  // network until the payer taps a network themselves.
  const [networkSel, setNetworkSel] = useState<MomoNetwork>(
    autoVerifyNetwork ?? (initialVerified?.network as MomoNetwork) ?? "MTN",
  );
  const networkTouched = useRef(false);
  const [step, setStep] = useState<FormStep>(initialStep ?? "details");
  const [verified, setVerified] = useState<VerifiedInfo | null>(initialVerified ?? null);
  const [submittedAt, setSubmittedAt] = useState<number>(0);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [busyCooldown, setBusyCooldown] = useState(false);
  const [otp, setOtp] = useState("");
  const reduced = useReducedMotion();

  const normalizedPhone = normalizePhone(phone);
  const networkFull = MOMO_NETWORKS.find((n) => n.code === networkSel)?.full ?? networkSel;
  const receipt = receiptBreakdown(data);

  // Hold the page poller while a create/submit is in flight or the
  // payer is on the consent screen: a poll landing in that window
  // would flip the intent to requires_action and unmount this form
  // before the payer can confirm. The hold lifts the moment the
  // step leaves consent (or loading ends).
  useEffect(() => {
    onHoldPollChange(step === "consent" || step === "otp" || loading);
  }, [step, loading, onHoldPollChange]);

  // Auto-pick the network from the number's prefix until the payer
  // chooses one by hand.
  useEffect(() => {
    if (networkTouched.current) return;
    const detected = detectNetwork(phone);
    if (!detected) return;
    const code = networkCode(detected.short);
    if (code) setNetworkSel(code);
  }, [phone]);

  /** Verify the number (step 1): look the MoMo account up and
      show the registered name on the consent screen. Nothing is
      charged here — the prompt only goes out after the payer
      confirms the name and amount. */
  const runVerify = async (): Promise<boolean> => {
    setLoading(true);
    setErr(null);
    if (demo) {
      // Demo preview: there is no backend behind the proxy, so say
      // so straight away instead of waiting on a dead connection.
      setErr("Checkout isn't live yet — the payment service isn't connected. No money has been taken.");
      setLoading(false);
      return false;
    }
    try {
      // Straight at the API host — this public route is
      // authenticated by client_secret, so no session cookie rides
      // along and the API's public `*` CORS answer applies.
      // cs rides in the query string (as well as the body) because
      // the backend authenticates this public route by client_secret.
      const res = await fetch(`${API_BASE}/v1/checkout/${data.id}/prepare?cs=${encodeURIComponent(cs ?? "")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: normalizedPhone,
          network: networkSel,
          cs: cs ?? "",
        }),
      });
      let body: {
        account_name?: string | null;
        error?: { code?: string; message?: string };
      } | null = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (!res.ok || !body) {
        const code = typeof body?.error?.code === "string" ? body.error.code : "";
        const message = typeof body?.error?.message === "string" ? body.error.message : "";
        if (code === "backend_unavailable" || !body) {
          // No backend behind the proxy (or it answered unreadably):
          // say plainly the service isn't live. No money has moved.
          setErr("Checkout isn't live yet — the payment service isn't connected. No money has been taken.");
          return false;
        }
        if (code === "account_not_found") {
          // FAIL OPEN (owner order 2026-11-27, PERMANENT): the
          // account-name lookup is advisory-only and must never
          // block a payment. The backend no longer returns this
          // code — it answers 201 with account_name null — but if
          // it ever did, proceed to consent with no verified name,
          // exactly like the 201-with-null-name path. The MoMo
          // prompt itself is the final check.
          setVerified({ accountName: null, phone: normalizedPhone!, network: networkSel });
          if (!autoSubmit) setStep("consent");
          return true;
        }
        if (isRateLimitError(code, message)) {
          // A throttle rejection sent nothing — but the customer must
          // not re-submit straight into it: busy message + 60s button
          // cooldown, same as the payment-link page.
          setErr(BUSY_MESSAGE);
          setBusyCooldown(true);
          setTimeout(() => setBusyCooldown(false), 60_000);
          return false;
        }
        setErr(message || "Payment couldn't be started. Please try again.");
        return false;
      }
      // 200 (already verified for this intent) or 201: the number
      // is verified — show the registered name and the amount and
      // let the payer confirm before anything is sent.
      setVerified({ accountName: body.account_name ?? null, phone: normalizedPhone!, network: networkSel });
      if (!autoSubmit) setStep("consent");
      return true;
    } catch {
      setErr("Checkout isn't live yet — the payment service isn't connected. No money has been taken.");
      return false;
    } finally {
      setLoading(false);
    }
  };
  // The pay page hands the number over already typed: verify it
  // once, straight away, so the payer lands on consent without
  // re-typing. Guarded to run exactly once.
  const submitMomoRef = useRef<(phone: string, network: MomoNetwork) => Promise<void>>(async () => {});
  const runVerifyRef = useRef(runVerify);
  runVerifyRef.current = runVerify;
  const autoVerifiedRef = useRef(false);
  useEffect(() => {
    if (!autoVerifyPhone || autoVerifiedRef.current) return;
    if (!normalizedPhone) return;
    autoVerifiedRef.current = true;
    void (async () => {
      // Reload/remount resume: prompt already sent for THIS charge
      // — poll it, never prepare/momo again, never a new payment.
      try {
        if (localStorage.getItem(`kevpay:submitted:${data.id}`)) {
          const now = Date.now();
          setVerified({ accountName: null, phone: normalizedPhone, network: networkSel });
          setSubmittedAt(now); setAlreadySubmitted(true);
          onDirectChange({ totalMinor: data.amount_minor, phone: normalizedPhone, network: networkSel, submittedAt: now, alreadySubmitted: true });
          setStep("waiting"); onRefresh(); return;
        }
      } catch {}
      if (autoSubmit) {
        // Payment link: prompt straight away — prepare/verify was a
        // whole extra round trip (+ slow lookup) before the prompt.
        setVerified({ accountName: null, phone: normalizedPhone, network: networkSel });
        await submitMomoRef.current(normalizedPhone, networkSel);
        return;
      }
      await runVerifyRef.current();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoVerifyPhone, normalizedPhone]);

  /** Verify the STORED contact (hosted checkout, direct by
      default): the intent was created with the payer's phone +
      network, so POST /prepare with an empty body and let the API
      fall back to the stored contact. The response carries the
      verified phone + network + account name — the form fills from
      the RESPONSE, because the masked customer_hint can never be
      verified from. The prompt still goes out only after the payer
      taps Confirm on the consent screen: this removes the
      re-typing, never the confirmation. Any failure leaves the
      manual form in place, so the payer can type a number. */
  const runVerifyStored = async (): Promise<void> => {
    setLoading(true);
    setErr(null);
    if (demo) {
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/v1/checkout/${data.id}/prepare?cs=${encodeURIComponent(cs ?? "")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      let body: {
        phone?: string;
        network?: string;
        account_name?: string | null;
        error?: { code?: string; message?: string };
      } | null = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (!res.ok || !body || !body.phone || !body.network) {
        const code = typeof body?.error?.code === "string" ? body.error.code : "";
        const message = typeof body?.error?.message === "string" ? body.error.message : "";
        if (code === "backend_unavailable" || !body) {
          setErr("Checkout isn't live yet — the payment service isn't connected. No money has been taken.");
          return;
        }
        if (code === "account_not_found") {
          // FAIL OPEN (owner order 2026-11-27, PERMANENT): same as
          // runVerify — the lookup must never block a payment. The
          // backend answers 201 with account_name null instead of
          // this code, so this is a dead branch in practice. If it
          // ever fired with a phone + network in the body, go to
          // consent with no verified name; without them there is
          // no full number to consent with, so leave the manual
          // form in place with NO blocking error — the payer types
          // the number and pays. Either way the lookup never blocks.
          const fallbackPhone = body?.phone ? normalizePhone(body.phone) : null;
          const fallbackNetwork = (["MTN", "TELECEL", "AIRTELTIGO"] as const).includes(body?.network as "MTN" | "TELECEL" | "AIRTELTIGO")
            ? (body?.network as MomoNetwork)
            : null;
          if (fallbackPhone && fallbackNetwork) {
            setPhone(fallbackPhone);
            setNetworkSel(fallbackNetwork);
            setVerified({ accountName: null, phone: fallbackPhone, network: fallbackNetwork });
            setStep("consent");
          }
          return;
        }
        if (isRateLimitError(code, message)) {
          setErr(BUSY_MESSAGE);
          setBusyCooldown(true);
          setTimeout(() => setBusyCooldown(false), 60_000);
          return;
        }
        setErr(message || "Payment couldn't be started. Please try again.");
        return;
      }
      const storedPhone = normalizePhone(body.phone);
      const storedNetwork = (["MTN", "TELECEL", "AIRTELTIGO"] as const).includes(body.network as "MTN" | "TELECEL" | "AIRTELTIGO")
        ? (body.network as MomoNetwork)
        : null;
      if (!storedPhone || !storedNetwork) {
        setErr("Payment couldn't be started. Please try again.");
        return;
      }
      setPhone(storedPhone);
      setNetworkSel(storedNetwork);
      setVerified({ accountName: body.account_name ?? null, phone: storedPhone, network: storedNetwork });
      setStep("consent");
    } catch {
      setErr("Checkout isn't live yet — the payment service isn't connected. No money has been taken.");
    } finally {
      setLoading(false);
    }
  };
  // Hosted checkout, direct by default: the intent already knows
  // the payer (a network and a masked customer hint came back with
  // it) — verify the stored contact once, straight away, so the
  // payer lands on the consent screen without re-typing. Guarded
  // to run exactly once, and only while the form is still on the
  // details step with nothing verified yet — never over a consent
  // screen that is already open, and never on a demo intent (no
  // hint there) or an intent with no stored phone.
  const runVerifyStoredRef = useRef(runVerifyStored);
  runVerifyStoredRef.current = runVerifyStored;
  const storedAutoVerifiedRef = useRef(false);
  useEffect(() => {
    if (!autoVerifyStored || storedAutoVerifiedRef.current) return;
    if (!data.network || !data.customer_hint) return;
    if (step !== "details" || verified) return;
    storedAutoVerifiedRef.current = true;
    void runVerifyStoredRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoVerifyStored, data.network, data.customer_hint, step, verified]);

  const handlePay = async () => {
    if (!normalizedPhone) {
      setErr("Enter your mobile money number — 10 digits starting with 0.");
      return;
    }
    await runVerify();
  };

  /** Confirm (step 2): submit the number through /momo. The
      prompt is only sent now, after the payer confirmed the
      amount and the account name on the consent screen — never
      silently. */
  const submitMomo = async (payPhone: string, payNetwork: MomoNetwork) => {
    try { localStorage.setItem(`kevpay:submitted:${data.id}`, String(Date.now())); } catch {}
    setLoading(true);
    setSubmitErr(null);
    try {
      const res = await fetch(`${API_BASE}/v1/checkout/${data.id}/momo?cs=${encodeURIComponent(cs ?? "")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: payPhone, network: payNetwork }),
      });
      let body: {
        status?: string;
        already_submitted?: boolean;
        next_action?: { type?: string; hint?: string } | null;
        error?: { code?: string; message?: string };
      } | null = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.status === 409) {
        // The prompt is already on the phone — this tap didn't
        // send a second one. Straight to the waiting screen.
        const now = Date.now();
        setSubmittedAt(now);
        setAlreadySubmitted(true);
        onDirectChange({ totalMinor: data.amount_minor, phone: payPhone, network: payNetwork, submittedAt: now, alreadySubmitted: true });
        setStep("waiting");
        onRefresh();
        return;
      }
      if (res.status === 410 && body?.error?.code === "checkout_expired") {
        // The checkout expired before the prompt could be sent.
        // Nothing was taken; the payer needs a fresh payment link
        // from the merchant.
        setStep("expired");
        return;
      }
      if (!res.ok || !body) {
        const message = typeof body?.error?.message === "string" ? body.error.message : "";
        setSubmitErr(message || "The prompt couldn't be sent. Check the number and try again — nothing has been taken.");
        return;
      }
      if (body.next_action?.type === "submit_otp") {
        // Provider asked for a code first (never assumed): show the
        // OTP step; the prompt follows after authorize.
        setStep("otp");
        return;
      }
      if (typeof body.status === "string") {
        // processing (fresh or already submitted) — straight to
        // the waiting screen, never a second charge. A terminal
        // status here just lets the poller flip the page to the
        // receipt on the next check.
        const now = Date.now();
        const wasSubmitted = body.already_submitted === true || body.status === "processing";
        setSubmittedAt(now);
        setAlreadySubmitted(wasSubmitted);
        onDirectChange({ totalMinor: data.amount_minor, phone: payPhone, network: payNetwork, submittedAt: now, alreadySubmitted: wasSubmitted });
        setStep("waiting");
        onRefresh();
        return;
      }
      setSubmitErr("The prompt couldn't be sent. Check the number and try again — nothing has been taken.");
    } catch {
      setSubmitErr("Couldn't reach the payment service. Check your connection and try again — nothing has been taken.");
    } finally {
      setLoading(false);
    }
  };

  submitMomoRef.current = submitMomo;
  const handleConfirm = async () => {
    if (!verified || !normalizedPhone) return;
    await submitMomo(normalizedPhone, networkSel);
  };

  const handleOtp = async () => {
    if (!/^\d{4,8}$/.test(otp.trim())) { setSubmitErr("Enter the code sent to your phone."); return; }
    setLoading(true); setSubmitErr(null);
    try {
      const res = await fetch(`${API_BASE}/v1/checkout/${data.id}/validate?cs=${encodeURIComponent(cs ?? "")}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp: otp.trim() }),
      });
      const body = await res.json().catch(() => null) as { status?: string; error?: { message?: string } } | null;
      if (!res.ok || !body) { setSubmitErr(body?.error?.message || "That code was not accepted. Check it and try again — nothing has been taken."); return; }
      const now = Date.now();
      setSubmittedAt(now); setAlreadySubmitted(false);
      onDirectChange({ totalMinor: data.amount_minor, phone: normalizedPhone ?? phone, network: networkSel, submittedAt: now, alreadySubmitted: false });
      setStep("waiting"); onRefresh();
    } catch { setSubmitErr("Couldn't reach the payment service. Try again — nothing has been taken."); }
    finally { setLoading(false); }
  };

  const payLabel = busyCooldown
    ? "Network busy — try again shortly"
    : loading
      ? "Checking the number…"
      : "Continue";
  const payButtonCls =
    "w-full py-4 rounded-2xl bg-[#D92D20] hover:bg-[#B42318] text-white type-display text-[0.95rem] shadow-[0_10px_24px_-10px_rgba(217,45,32,0.7)] transition-colors active:scale-[0.99] disabled:opacity-40 disabled:shadow-none cursor-pointer";
  const canPay = !loading && !busyCooldown && normalizedPhone !== null;

  let content: React.ReactNode;

  /* --- Consent: the verified name and the exact amount, before anything is sent --- */
  if (step === "consent" && verified) {
    const rows: [string, string, boolean][] = [
      ...(receipt
        ? [
            ["Amount", amountString(receipt.principal, data.currency), false],
            ["Service fee", amountString(receipt.fee, data.currency), false],
          ] as [string, string, boolean][]
        : []),
      ["Total to pay", amountString(data.amount_minor, data.currency), true],
      ...(verified.accountName
        ? [["Account name", verified.accountName, false] as [string, string, boolean]]
        : []),
      ["Number", `${normalizedPhone} (${networkFull})`, false],
    ];
    content = (
      <div className="flex flex-col gap-3">
        <div className="bg-white rounded-[1.5rem] p-5 sm:p-6 border border-gray-200">
          <h1 className="type-display text-[1.25rem] text-gray-900">Check before you confirm</h1>
          <p className="text-[0.92rem] text-gray-600 leading-relaxed mt-1.5">
            A prompt for <span className="font-semibold text-gray-900">{amountString(data.amount_minor, data.currency)}</span> will
            be sent to <span className="font-semibold text-gray-900">{normalizedPhone}</span> ({networkFull}).
            Approve it on your phone with your MoMo PIN.
          </p>
          <dl className="mt-4 bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2">
            {rows.map(([k, v, big]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-[0.92rem] font-semibold text-gray-600 shrink-0">{k}</dt>
                <dd className={`text-gray-900 text-right min-w-0 break-words ${big ? "type-display text-[1.25rem]" : "text-[0.92rem] font-medium tabular-nums"}`}>{v}</dd>
              </div>
            ))}
          </dl>
          {submitErr && <p className="text-[0.9rem] text-[#B3261E] bg-[#FDECEC] border border-[#E5484D]/35 rounded-xl px-3.5 py-2.5 mt-4 break-words" role="alert">{submitErr}</p>}
          <button
            onClick={handleConfirm}
            disabled={loading}
            className={`${payButtonCls} mt-5`}
          >
            {loading ? "Sending the prompt…" : `Confirm — pay ${amountString(data.amount_minor, data.currency)}`}
          </button>
          <button
            onClick={() => { setStep("details"); setSubmitErr(null); }}
            disabled={loading}
            className="w-full py-3.5 rounded-2xl border-2 border-[#e5e7eb] text-[#111827] font-semibold text-[0.92rem] hover:border-[#D92D20] hover:text-[#D92D20] transition-colors disabled:opacity-50 cursor-pointer mt-2.5"
          >
            Back
          </button>
          <p className="text-[0.92rem] text-gray-600 text-center leading-relaxed mt-3">
            Nothing is charged until you approve the prompt on your phone.
          </p>
        </div>
      </div>
    );
  } else if (step === "otp" && verified) {
    content = (
      <div className="bg-white rounded-[1.5rem] p-5 sm:p-6 border border-gray-200">
        <h1 className="type-display text-[1.25rem] text-gray-900">Enter the code</h1>
        <p className="text-[0.92rem] text-gray-600 leading-relaxed mt-1.5">We sent a code to {normalizedPhone}. Enter it to continue — then approve the prompt on your phone.</p>
        <input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, "").slice(0, 8))}
          placeholder="Code" aria-label="One-time code"
          className="w-full mt-4 px-4 py-3.5 rounded-2xl border-2 border-[#e5e7eb] text-[1.1rem] tracking-[0.3em] text-center outline-none focus:border-[#D92D20]" />
        {submitErr && <p className="text-[0.9rem] text-[#B3261E] bg-[#FDECEC] border border-[#E5484D]/35 rounded-xl px-3.5 py-2.5 mt-4 break-words" role="alert">{submitErr}</p>}
        <button onClick={handleOtp} disabled={loading} className={`${payButtonCls} mt-5`}>{loading ? "Checking…" : "Continue"}</button>
      </div>
    );
  } else if (step === "waiting" && verified) {
    /* --- Waiting: the prompt is on the phone --- */
    content = (
      <DirectWaitingCard
        totalMinor={data.amount_minor}
        currency={data.currency}
        merchantName={data.merchant_name}
        phone={normalizedPhone ?? phone}
        network={networkSel}
        submittedAt={submittedAt}
        alreadySubmitted={alreadySubmitted}
        promptExpiresAt={promptExpiresAt(data)}
        onCancel={() => setStep("paused")}
        onRefresh={onRefresh}
        returnUrl={data.return_url}
      />
    );
  } else if (step === "paused" && verified) {
    /* --- Paused: stopped waiting, payment still processing, no new charge --- */
    content = (
      <StatusCard tone="wait">
        <ClockIcon />
        <h1 className="type-display text-[1.25rem] text-[#9A6A14] mt-3 mb-1.5">Still processing</h1>
        <p className="text-[0.92rem] text-[#7A5510] leading-relaxed">
          Your payment of {amountString(data.amount_minor, data.currency)} is still processing — do not pay again.
          If money left your wallet, {data.merchant_name} will be notified.
        </p>
        <button
          onClick={() => {
            const now = Date.now();
            setSubmittedAt(now);
            onDirectChange({ totalMinor: data.amount_minor, phone: normalizedPhone ?? phone, network: networkSel, submittedAt: now, alreadySubmitted });
            setStep("waiting");
            onRefresh();
          }}
          className="inline-block px-6 py-3 rounded-2xl bg-[#D92D20] text-white font-semibold text-[0.92rem] hover:bg-[#B42318] transition-colors cursor-pointer mt-5"
        >
          Check status
        </button>
        {data.return_url && (
          <span className="block mt-3">
            <BackLink url={data.return_url} label={"Back to " + data.merchant_name} />
          </span>
        )}
      </StatusCard>
    );
  } else if (step === "expired") {
    /* --- Expired: the checkout expired before the prompt was sent --- */
    content = (
      <StatusCard tone="neutral">
        <ClockIcon />
        <h1 className="type-display text-[1.25rem] text-gray-900 mt-3 mb-1.5">This payment has expired</h1>
        <p className="text-[0.92rem] text-gray-600 leading-relaxed mb-5">
          Nothing was taken. Return to {data.merchant_name} to get a fresh payment link.
        </p>
        {data.return_url && <BackLink url={data.return_url} label={"Back to " + data.merchant_name} />}
      </StatusCard>
    );
  } else {
    /* --- Details: the number and the network --- */
    content = (
      <div className="flex flex-col gap-3 pb-24 sm:pb-0">
        <div className="bg-white rounded-[1.5rem] border border-gray-200 px-5 py-6 sm:px-6">
          {/* Phone + network — the number goes to our backend,
              which verifies the account name, then sends the prompt
              to the phone after the payer confirms. */}
          <Rise delay={0.05}>
          <label htmlFor="checkout-phone" className="block text-[0.85rem] font-semibold text-gray-600 mb-1.5">
            Mobile money number
          </label>
          <input
            id="checkout-phone"
            type="tel"
            inputMode="numeric"
            placeholder="024 XXX XXXX"
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setErr(null); }}
            className="w-full min-w-0 text-[1rem] tabular-nums py-3.5 px-4 rounded-xl border-2 border-gray-200 focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/15 outline-none bg-white transition"
          />
          </Rise>
          <Rise delay={0.12}>
          <p className="text-[0.85rem] font-semibold text-gray-600 mt-5 mb-1.5" id="checkout-network-label">
            Network
          </p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="checkout-network-label">
            {MOMO_NETWORKS.map((n) => (
              <button
                key={n.code}
                type="button"
                role="radio"
                aria-checked={networkSel === n.code}
                onClick={() => { networkTouched.current = true; setNetworkSel(n.code); setErr(null); }}
                className={`relative rounded-2xl border-2 px-2 py-3 flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                  networkSel === n.code
                    ? "border-[#D92D20] bg-[#D92D20]/[0.06]"
                    : "border-gray-200 bg-white hover:border-[#D92D20]/50"
                }`}
              >
                {networkSel === n.code && (
                  <span className="absolute top-1.5 right-1.5 grid h-4 w-4 place-items-center rounded-full bg-[#D92D20]" aria-hidden="true">
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none">
                      <path d="M4.5 12.5 L10 18 L19.5 6.5" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                )}
                <NetworkLogo network={n.logo} className="h-5 w-auto max-w-full" />
                <span className={`text-[0.88rem] font-semibold leading-none ${networkSel === n.code ? "text-[#D92D20]" : "text-gray-900"}`}>{n.label}</span>
              </button>
            ))}
          </div>
          </Rise>
          <Rise delay={0.19}>
          <p className="text-[0.92rem] text-gray-600 mt-3 leading-relaxed">
            A prompt will be sent to your phone — approve it there with your MoMo PIN.
          </p>

          {err && <p className="text-[0.9rem] text-[#B3261E] bg-[#FDECEC] border border-[#E5484D]/35 rounded-xl px-3.5 py-2.5 mt-4 break-words" role="alert">{err}</p>}
          </Rise>
          <Rise delay={0.26}>
          <button onClick={handlePay} disabled={!canPay} className={`${payButtonCls} hidden sm:block mt-5`}>
            {payLabel}
          </button>
          <p className="text-[0.92rem] text-gray-600 text-center leading-relaxed mt-3">
            We&apos;ll send a prompt to your phone — check the total and approve it with your MoMo PIN.
          </p>
          </Rise>
        </div>

        {/* Sticky pay action — small screens only; the same button,
            pinned where the thumb already is. */}
        <div className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-gray-50 px-4 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom))]">
          <button onClick={handlePay} disabled={!canPay} className={payButtonCls}>
            {payLabel}
          </button>
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={step}
        initial={reduced ? false : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduced ? undefined : { opacity: 0, y: -8 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
      >
        {content}
      </motion.div>
    </AnimatePresence>
  );
}

/* ------------------------------------------------------------------ *
 * Primitives
 * ------------------------------------------------------------------ */

function StatusCard({ tone, children }: { tone: "ok" | "wait" | "bad" | "neutral"; children: React.ReactNode }) {
  const cls = {
    ok:      "bg-[#f3f4f6] border-gray-400/40 text-[#15803D]",
    wait:    "bg-[#FBEED3] border-[#E8A13A]/50 text-[#E8A13A]",
    bad:     "bg-[#FDECEC] border-[#E5484D]/35 text-[#E5484D]",
    neutral: "bg-white border-gray-200 text-gray-600",
  }[tone];
  return (
    <div className={`rounded-[1.5rem] border px-5 sm:px-6 py-7 text-center ${cls}`}>
      {children}
    </div>
  );
}

function BackLink({ url, label }: { url: string; label: string }) {
  return (
    <a
      href={url}
      className="inline-block px-6 py-3 rounded-2xl border-2 border-[#e5e7eb] text-[#111827] font-semibold text-[0.92rem] hover:border-[#D92D20] hover:text-[#D92D20] transition-colors"
    >
      {label}
    </a>
  );
}

function ErrorCard({ title, body }: { title: string; body: string }) {
  return (
    <StatusCard tone="bad">
      <CrossIcon />
      <h1 className="type-display text-[1.35rem] text-[#C62F35] mt-3 mb-1.5">{title}</h1>
      <p className="text-[0.92rem] text-[#9E2126] leading-relaxed">{body}</p>
    </StatusCard>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-4" aria-label="Loading checkout">
      <div className="bg-white rounded-[1.5rem] px-6 py-8 border border-gray-200 animate-pulse">
        <div className="h-3 w-28 bg-gray-100 rounded-full mx-auto mb-4" />
        <div className="h-12 w-44 bg-gray-100 rounded-2xl mx-auto mb-4" />
        <div className="h-3 w-24 bg-gray-100 rounded-full mx-auto" />
      </div>
      <div className="bg-white rounded-[1.5rem] p-6 border border-gray-200 animate-pulse">
        <div className="h-12 rounded-xl bg-gray-100 mb-3" />
        <div className="h-12 rounded-2xl bg-gray-100" />
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <div
      className="w-[46px] h-[46px] mx-auto rounded-full border-[3.5px] border-current/25 border-t-current animate-spin"
      role="img"
      aria-label="Loading"
    />
  );
}

/** Mint seal with the check drawn in — the success moment. */
function SealCheck() {
  const reduced = useReducedMotion();
  return (
    <motion.svg width="78" height="78" viewBox="0 0 78 78" className="mx-auto" role="img" aria-label="Payment confirmed">
      <circle cx="39" cy="39" r="36.5" fill="#D92D20" opacity="0.08" />
      <motion.circle
        cx="39" cy="39" r="33" fill="none" stroke="#D92D20" strokeWidth="3"
        initial={reduced ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.7, ease: "easeOut" }}
      />
      <motion.path
        d="M25 40.5 L35 50 L54 30"
        fill="none" stroke="#111827" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"
        initial={reduced ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.45, delay: 0.5, ease: "easeOut" }}
      />
      <circle cx="39" cy="39" r="36.5" fill="none" stroke="#D92D20" strokeWidth="1" opacity="0.3" />
    </motion.svg>
  );
}

function CrossIcon() {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" className="mx-auto" role="img" aria-label="Failed">
      <circle cx="23" cy="23" r="20" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M16 16 L30 30 M30 16 L16 30" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" className="mx-auto" role="img" aria-label="Expired">
      <circle cx="23" cy="23" r="20" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M23 13v10l7 4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
