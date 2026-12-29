/**
 * Marketing copy in one place.
 *
 * No invented metrics: publishing figures that have not been
 * measured live on a payments site is the kind of thing a
 * regulator reads back to you.
 *
 * 2026 NIGERIA EXPANSION: NETWORKS now covers both markets. Kept as one
 * list rather than splitting into NETWORKS_GH / NETWORKS_NG, because the
 * landing page's point is "one integration, multiple payment rails" —
 * fragmenting the list by country undercuts that message. The network
 * strip component groups them with a country tag instead.
 */

export const CAPABILITIES = [
  {
    n: "01",
    title: "A real double-entry ledger",
    body: "Every naira and every cedi is two postings that must balance, enforced by the database rather than by hope. Append-only, so mistakes are corrected with reversing entries and never edits.",
  },
  {
    n: "02",
    title: "A timeout is never a failure",
    body: "If a gateway goes quiet mid-charge, the customer may already have been debited. We mark it unresolved and go and ask. We do not re-issue and hope.",
  },
  {
    n: "03",
    title: "Signed webhooks that keep trying",
    body: "Every event carries an HMAC and a timestamp. Delivery retries across two days, and nothing is ever silently dropped.",
  },
  {
    n: "04",
    title: "Idempotent by default",
    body: "Send the same key twice and you get the same response, not a second charge. Send it with a different body and we refuse rather than guess which one you meant.",
  },
  {
    n: "05",
    title: "USSD and bank transfer, surfaced",
    body: "Push prompts do not always arrive, and not every customer wants one. We hand you the USSD string or a virtual account number so the customer can finish paying however suits them.",
  },
];

export const NETWORKS = [
  { name: "MTN MoMo", detail: "Prompt, USSD fallback", country: "GH" },
  { name: "Telecel Cash", detail: "Prompt, voucher", country: "GH" },
  { name: "AirtelTigo Money", detail: "Prompt", country: "GH" },
  { name: "Bank transfer", detail: "GhIPSS instant pay", country: "GH" },
  { name: "Bank transfer", detail: "Virtual account, NIBSS instant pay", country: "NG" },
  { name: "USSD", detail: "Any Nigerian bank", country: "NG" },
  { name: "Visa, Mastercard", detail: "Hosted, 3-D Secure", country: "GH+NG" },
];

// Honest facts only — no invented metrics (the old "1.4s median
// prompt delivery" / "Instant settlement" placeholders are gone;
// do not re-add a figure that has not been measured live).
export const LEDGER_FACTS = [
  { label: "MoMo networks", value: "3", note: ", one integration" },
  { label: "Prompt", value: "Direct", note: " to the phone" },
  { label: "Settlement", value: "To balance", note: " on confirmation" },
  { label: "Ledger", value: "Double-entry", note: "" },
];

export const ONBOARDING = [
  {
    when: "In minutes",
    title: "Apply",
    body: "One short form: the business, a person we can talk to, and the withdrawal commission you would like. No document uploads, no face scans.",
  },
  {
    when: "In person",
    title: "We review it with you",
    body: "Every application is reviewed personally. We confirm your details and your final rate with you directly — the rate agreed is the rate on your account.",
  },
  {
    when: "On approval",
    title: "Go live",
    body: "Live keys and hosted checkout from day one, settlements to your balance from the next. Test keys work from the moment you sign up, so integration never waits on us.",
  },
];

/**
 * THE FEE MODEL (owner decisions, 2026-10-14 + 2026-10-15).
 *
 * Three charges, each taken at its own moment. Deposits carry a
 * 3% fee paid by the CUSTOMER on top of the payment — a GH₵ 100
 * payment prompts for GH₵ 103.00 — and a 1% deduction taken when
 * the payment settles, so the merchant is credited GH₵ 99.00.
 * The kevPay commission (5% standard) is charged on PAYOUTS.
 * The commission is per-merchant at the admin's discretion — a
 * merchant may REQUEST a rate in their application, and the rate
 * the admin sets is the rate that applies.
 */
export const FEES = {
  depositRate: "3%",
  commissionRate: "5%",
  lines: [
    {
      label: "Customer fee on deposits",
      rate: "3%",
      note: "Paid by your customer on top of the payment — a GH₵ 100 payment prompts for GH₵ 103.00. A separate 1% is deducted when the payment settles, so GH₵ 99.00 is credited to you.",
    },
    {
      label: "kevPay commission",
      rate: "5%",
      note: "Charged on withdrawals only: the ledger, the routing, the reconciliation — and a person when you need one. Standard rate; yours is confirmed with you when you apply.",
    },
  ],
  example: {
    // A GH₵ 1,000 deposit under the full stack: the customer pays
    // GH₵ 1,030.00 (3% theirs), 1% (GH₵ 10.00) is deducted when it
    // settles leaving GH₵ 990.00, and a payout of that GH₵ 990.00
    // carries the 5% commission (GH₵ 49.50) — GH₵ 940.50 received.
    collected: "GH\u20B5 1,030.00",
    collectionFee: "GH\u20B5 30.00",
    withdrawn: "GH\u20B5 990.00",
    withdrawalFee: "GH\u20B5 49.50",
    received: "GH\u20B5 940.50",
  },
};

/**
 * Homepage FAQ (v3). The fees live in the pricing section and
 * nowhere else on the page, so no answer here repeats a rate —
 * the questions cover starting, settling, methods, and applying.
 */
export const FAQ = [
  {
    q: "How do I start taking payments?",
    a: "Open an account and send the short application. Test keys work from the moment you sign up, so you can build and test your integration while we review the application with you.",
  },
  {
    q: "When do I get my money?",
    a: "Payments land in your kevPay balance the moment they succeed. From there, move money to your payout account and send it to mobile money instantly — whenever you like.",
  },
  {
    q: "Which payment methods can my customers use?",
    a: "MTN MoMo, Telecel Cash and AT Money — plus hosted checkout, payment links and QR payments, all through the same account and the same integration.",
  },
  {
    q: "What do I need to apply?",
    a: "A registered business and a person we can talk to. The application is one short form, and every application is reviewed personally — we confirm your details with you directly.",
  },
];

export const JOURNAL = [
  { tag: "Engineering", title: "Why a timeout is not a failure", read: "8 min" },
  { tag: "Product", title: "A ledger you can defend", read: "5 min" },
  { tag: "Expansion", title: "Bringing Nigeria online, one virtual account at a time", read: "6 min" },
];
