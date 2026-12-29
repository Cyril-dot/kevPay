import { NetworkLogo } from "@/components/dashboard/NetworkLogo";

/**
 * PaymentMethods — the ways customers can pay with kevPay.
 *
 * The three MoMo networks show their real logos (owner order):
 * MTN's yellow oval, Telecel's red roundel, AT's red "a" + navy
 * "t". The other brands stay text wordmarks in their own colours
 * — no copied logo artwork for them, no external images.
 *
 * Honesty rule: a method is tagged "Live" ONLY if the checkout
 * can actually take it today. Verified against the checkout
 * code (app/checkout/[id]/page.tsx):
 *   - MoMo (MTN MoMo, Telecel Cash, AT Money) — the phone form,
 *     network auto-detected from the number prefix. The prompt
 *     goes straight to the phone; there is no hosted page and no
 *     redirect anywhere in this flow.
 *   - Visa, Mastercard — NOT taken on the checkout page (the card
 *     method was removed with the Yebeck rebuild, 2026-11-27).
 *     They are "Coming soon" and never selectable.
 *   - PayPal, Apple Pay, Google Pay — NOT wired into the
 *     backend. They are "Coming soon" and never selectable.
 * Nothing here claims any tie-up with any of these brands:
 * this is a list of ways to pay, not an endorsement deal.
 */

type Status = "live" | "soon";

interface Method {
  id: string;
  /** Wordmark pieces: text + colour, rendered in order. */
  parts: { text: string; color: string }[];
  italic?: boolean;
  /** Dark chip (MTN yellow needs a dark ground to read). */
  dark?: boolean;
  /** Real network mark, shown before the wordmark (MoMo only). */
  logo?: string;
  status: Status;
}

function methods(cardLive: boolean): Method[] {
  const cardStatus: Status = cardLive ? "live" : "soon";
  return [
    {
      id: "mtn",
      parts: [
        { text: "MTN", color: "#FFCC00" },
        { text: " MoMo", color: "#FFFFFF" },
      ],
      dark: true,
      logo: "MTN",
      status: "live",
    },
    {
      id: "telecel",
      parts: [{ text: "Telecel Cash", color: "#E4002B" }],
      logo: "TELECEL",
      status: "live",
    },
    {
      id: "at",
      parts: [{ text: "AT Money", color: "#00A0DC" }],
      logo: "AT",
      status: "live",
    },
    {
      id: "visa",
      parts: [{ text: "VISA", color: "#1A1F71" }],
      italic: true,
      status: cardStatus,
    },
    {
      id: "mastercard",
      parts: [{ text: "Mastercard", color: "#EB001B" }],
      status: cardStatus,
    },
    {
      id: "paypal",
      parts: [
        { text: "Pay", color: "#003087" },
        { text: "Pal", color: "#009CDE" },
      ],
      italic: true,
      status: "soon",
    },
    {
      id: "apple-pay",
      parts: [{ text: "Apple Pay", color: "#000000" }],
      status: "soon",
    },
    {
      id: "google-pay",
      parts: [
        { text: "Google", color: "#4285F4" },
        { text: " Pay", color: "#5F6368" },
      ],
      status: "soon",
    },
  ];
}

function StatusTag({ status }: { status: Status }) {
  return status === "live" ? (
    <span className="rounded-full bg-[#FDECEC] px-2 py-0.5 text-[0.68rem] font-bold text-[#D92D20]">
      Live
    </span>
  ) : (
    <span className="rounded-full bg-[#f3f4f6] px-2 py-0.5 text-[0.68rem] font-bold text-[#4b5563]">
      Coming soon
    </span>
  );
}

function Badge({ method, compact }: { method: Method; compact: boolean }) {
  return (
    <div
      className={
        method.dark
          ? "flex items-center justify-between gap-2 rounded-xl bg-[#111111] px-3.5 py-3"
          : "flex items-center justify-between gap-2 rounded-xl border border-[#e5e7eb] bg-white px-3.5 py-3"
      }
    >
      <span
        className={`inline-flex items-center gap-2 text-[0.95rem] font-extrabold tracking-tight ${method.italic ? "italic" : ""} ${
          compact ? "text-[0.88rem]" : ""
        }`}
      >
        {method.logo && <NetworkLogo network={method.logo} className="h-5 w-auto shrink-0" />}
        <span>
          {method.parts.map((p) => (
            <span key={p.text} style={{ color: p.color }}>
              {p.text}
            </span>
          ))}
        </span>
      </span>
      <StatusTag status={method.status} />
    </div>
  );
}

/**
 * cardLive: whether this checkout can actually take cards today.
 * False everywhere now — cards were removed from checkout with
 * the Yebeck rebuild (2026-11-27) and there is no hosted checkout
 * to take them through. Default is false so no surface ever
 * labels Visa/Mastercard "Live" by accident; they show the
 * honest "Coming soon" tag and are never selectable (plain
 * divs, no button/link).
 */
export function PaymentMethods({
  cardLive = false,
  compact = false,
}: {
  cardLive?: boolean;
  compact?: boolean;
}) {
  const list = methods(cardLive);
  if (compact) {
    return (
      <div className="flex flex-wrap gap-2">
        {list.map((m) => (
          <Badge key={m.id} method={m} compact />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {list.map((m) => (
        <Badge key={m.id} method={m} compact={false} />
      ))}
    </div>
  );
}
