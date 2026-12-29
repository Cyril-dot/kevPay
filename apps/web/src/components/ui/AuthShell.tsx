"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Wordmark, Mark } from "@/components/ui/Mark";

/**
 * Split auth layout: form card on paper, merchant photo panel
 * on the side (desktop only).
 *
 * The two halves are separate SURFACES, not sections of one
 * scrolling page, so this does not break the one-mode-per-page
 * rule. On mobile the dark panel is dropped rather than stacked
 * (a decorative panel above a form is just something to scroll
 * past) and a compact wordmark carries the brand at the top; on
 * desktop the form sits in a white card on the paper ground,
 * matching the dashboard's card language, and the photo panel
 * carries the logo, a red-tinted scrim for legibility, and the
 * quote in a glass card at the foot.
 *
 * Entrance is a short, shallow rise on the card and the panel
 * contents — capped at 300ms, and never starting from
 * near-zero opacity, so the form is readable the moment the
 * page arrives. Under prefers-reduced-motion everything renders
 * in its final state (and the global CSS rule flattens the rest).
 */
export function AuthShell({
  children,
  title,
  sub,
  aside,
  image = "/images/hero-merchant.jpg",
  imageAlt = "Merchant taking a mobile money payment",
}: {
  children: ReactNode;
  title: string;
  sub: string;
  aside: { quote: string; name: string; role: string };
  image?: string;
  imageAlt?: string;
}) {
  const still = useReducedMotion();

  const rise = (delay: number) =>
    still
      ? {}
      : {
          initial: { opacity: 0.85, y: 4 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.3, delay: Math.min(delay, 0.1), ease: [0.22, 0.8, 0.24, 1] as const },
        };

  return (
    <div className="min-h-[100dvh] grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[1fr_0.95fr] bg-[#f9fafb]">
      {/* ============================ FORM ============================ */}
      <div className="flex min-w-0 flex-col px-4 py-6 sm:px-10 lg:px-14 lg:py-10">
        {/* Desktop: compact wordmark, top left. */}
        <Link href="/" className="hidden lg:inline-flex self-start" aria-label="kevPay home">
          <Wordmark size={28} />
        </Link>

        {/* Mobile: compact wordmark row — brand first, form second. */}
        <motion.div {...rise(0)} className="lg:hidden flex items-center justify-between gap-3 mb-6">
          <Link href="/" aria-label="kevPay home" className="inline-flex min-w-0">
            <Wordmark size={30} />
          </Link>
          <span className="eyebrow text-[#6b7280] shrink-0">Payment infrastructure</span>
        </motion.div>

        <div className="flex-1 flex items-center justify-center w-full py-2">
          <motion.div
            {...rise(0.08)}
            className="w-full min-w-0 max-w-[430px] bg-white border border-[#e5e7eb] rounded-[24px] sm:rounded-[28px] shadow-[0_1px_2px_rgba(17,24,39,0.05),0_24px_48px_-24px_rgba(17,24,39,0.18)] px-5 py-7 sm:px-9 sm:py-10"
          >
            <h1 className="type-heading text-[1.65rem] sm:text-[1.85rem] text-[#111827] mb-2">{title}</h1>
            <p className="text-[0.92rem] text-[#4b5563] mb-7 leading-relaxed">{sub}</p>
            {children}
          </motion.div>
        </div>

        <p className="mt-7 flex flex-wrap items-center justify-center lg:justify-start gap-x-2 gap-y-1 type-mono text-[0.7rem] text-[#6b7280]">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="text-[#D92D20]">
            <rect x="4.5" y="10" width="15" height="10" rx="2.2" stroke="currentColor" strokeWidth="2.2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2.2" />
          </svg>
          Secured by kevPay · kevPay Ltd, Accra
        </p>
      </div>

      {/* ============================ PHOTO ============================ */}
      <aside className="hidden lg:flex relative overflow-hidden bg-[#111827] flex-col justify-between p-12 xl:p-14">
        {/* eslint-disable-next-line @next/next/no-img-element -- local marketing photo */}
        <img src={image} alt={imageAlt} className="absolute inset-0 h-full w-full object-cover" />
        {/* Scrim: ink at the top for the logo, deep red-ink at the
            foot for the quote — the photo stays visible between. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(17,24,39,0.62) 0%, rgba(17,24,39,0.08) 34%, rgba(17,24,39,0.10) 55%, rgba(69,10,10,0.88) 100%)",
          }}
        />

        <motion.div {...rise(0.15)} className="relative">
          <span className="flex items-center gap-3">
            <Mark size={40} blade="#f9fafb" core="#D92D20" />
            <span className="type-display text-[1.15rem] tracking-[0.18em] text-white">
              KEVPAY
            </span>
          </span>
          <p className="eyebrow text-white/85 mt-4">Built in Accra, live in Lagos</p>
        </motion.div>

        <motion.div
          {...rise(0.25)}
          className="relative rounded-3xl border border-white/25 bg-black/25 backdrop-blur-md px-7 py-6"
        >
          <div className="w-10 h-[3px] rounded-full bg-[#D92D20] mb-5" />
          <blockquote className="type-heading text-[1.3rem] leading-[1.4] text-white mb-5 max-w-[42ch]">
            &ldquo;{aside.quote}&rdquo;
          </blockquote>
          <b className="type-label block text-[0.86rem] text-white">{aside.name}</b>
          <span className="type-mono text-[0.75rem] text-white/75">{aside.role}</span>
          <p className="type-mono text-[0.7rem] text-white/60 mt-5">Test keys issued on signup</p>
        </motion.div>
      </aside>
    </div>
  );
}
