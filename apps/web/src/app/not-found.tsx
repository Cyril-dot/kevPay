import Link from "next/link";
import { Wordmark } from "@/components/ui/Mark";

export const metadata = {
  title: "Page not found - kevPay",
  description: "That page is not here. Head back to kevPay home, the docs, or sign in.",
};

/**
 * Branded 404: wordmark, one clear line, three ways back.
 * Photo side on desktop only, matching the auth split.
 */
export default function NotFound() {
  return (
    <div className="min-h-[100dvh] grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[1fr_0.95fr] bg-[#f9fafb]">
      <div className="flex min-w-0 flex-col px-4 py-6 sm:px-10 lg:px-14 lg:py-10">
        <Link href="/" aria-label="kevPay home" className="inline-flex self-start">
          <Wordmark size={28} />
        </Link>

        <div className="flex-1 flex items-center justify-center w-full py-10">
          <div className="w-full min-w-0 max-w-[430px] text-center lg:text-left">
            <p className="type-display text-[4.5rem] sm:text-[5.5rem] leading-none tracking-tight text-[#D92D20]">
              404
            </p>
            <h1 className="type-heading text-[1.65rem] sm:text-[1.85rem] text-[#111827] mt-4 mb-2">
              This page is not here
            </h1>
            <p className="text-[0.92rem] text-[#4b5563] leading-relaxed mb-8">
              The link may be old, or the address mistyped. Nothing was charged,
              and no payment is waiting on this page.
            </p>
            <div className="flex flex-wrap justify-center lg:justify-start gap-3">
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-full bg-[#D92D20] hover:bg-[#B42318] text-white font-semibold text-[0.92rem] px-6 py-3 shadow-[0_8px_20px_-8px_rgba(217,45,32,0.55)] transition-colors"
              >
                Back to home
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4 12h15M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
              <Link
                href="/docs"
                className="inline-flex items-center rounded-full border-2 border-[#e5e7eb] hover:border-[#D92D20] hover:text-[#D92D20] text-[#111827] font-semibold text-[0.92rem] px-6 py-3 transition-colors"
              >
                Read the docs
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center rounded-full border-2 border-[#e5e7eb] hover:border-[#D92D20] hover:text-[#D92D20] text-[#111827] font-semibold text-[0.92rem] px-6 py-3 transition-colors"
              >
                Sign in
              </Link>
            </div>
          </div>
        </div>

        <p className="type-mono text-[0.7rem] text-[#6b7280] text-center lg:text-left">
          Secured by kevPay · kevPay Ltd, Accra
        </p>
      </div>

      <aside className="hidden lg:block relative overflow-hidden bg-[#111827]" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- local marketing photo */}
        <img
          src="/images/hero-merchant.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(17,24,39,0.35) 0%, rgba(17,24,39,0.05) 45%, rgba(69,10,10,0.75) 100%)",
          }}
        />
      </aside>
    </div>
  );
}
