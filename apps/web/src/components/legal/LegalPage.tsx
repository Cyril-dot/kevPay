import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Wordmark, MarkGlyph } from "@/components/ui/Mark";
import { MobileNav } from "@/components/marketing/MobileNav";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";

/**
 * Shared shell for the legal pages (Terms, Privacy, Acceptable
 * Use). Header, footer, colours and type match the homepage:
 * white + red #D92D20, ink text, mobile-first.
 */

const wrap = "w-full max-w-[1160px] mx-auto px-5 sm:px-6";

export type LegalSection = {
  heading: string;
  body: string[];
  list?: string[];
};

const LEGAL_LINKS = [
  ["Terms", "/terms"],
  ["Privacy", "/privacy"],
  ["Acceptable use", "/acceptable-use"],
] as const;

export function LegalPage({
  eyebrow,
  title,
  intro,
  active,
  sections,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  active: "/terms" | "/privacy" | "/acceptable-use";
  sections: LegalSection[];
}) {
  return (
    <>
      {/* Header — same as homepage */}
      <header className="sticky top-0 z-40 border-b border-[#e5e7eb] bg-white/95 backdrop-blur">
        <div className={`${wrap} flex h-[64px] items-center gap-8`}>
          <Link href="/" aria-label="kevPay home">
            <Wordmark size={30} />
          </Link>
          <nav className="hidden gap-7 text-[0.92rem] font-medium text-[#4b5563] lg:flex" aria-label="Homepage">
            {[
              ["Products", "/#products"],
              ["How it works", "/#how"],
              ["Stories", "/#stories"],
              ["Developers", "/#developers"],
              ["Pricing", "/#pricing"],
              ["Questions", "/#faq"],
            ].map(([label, href]) => (
              <Link key={href} href={href} className="py-1 transition-colors hover:text-[#D92D20]">
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <Link href="/login" className="type-label hidden px-2 py-2 text-[0.9rem] text-[#111827] hover:text-[#D92D20] sm:block">
              Sign in
            </Link>
            <div className="hidden sm:block">
              <Button href="/register" size="sm" variant="green">
                Create free account
              </Button>
            </div>
            <MobileNav />
          </div>
        </div>
      </header>

      <main className="bg-white">
        <section className="border-b border-[#e5e7eb] bg-gradient-to-b from-[#FFF5F5] via-white to-white">
          <div className={`${wrap} pb-10 pt-10 sm:pt-14`}>
            <p className="eyebrow mb-4 flex items-center gap-2.5 text-[#D92D20]">
              <MarkGlyph size={11} className="text-[#D92D20]" />
              {eyebrow}
            </p>
            <h1 className="type-display max-w-[20ch] text-[clamp(2rem,7vw,3.2rem)] text-[#111827]">
              {title}
            </h1>
            <p className="mt-5 max-w-[62ch] text-[1rem] leading-relaxed text-[#4b5563]">
              {intro}
            </p>
            <p className="mt-4 text-[0.88rem] font-medium text-[#6b7280]">
              Last updated 29 December 2026
            </p>
            <nav className="mt-7 flex flex-wrap gap-2" aria-label="Legal pages">
              {LEGAL_LINKS.map(([label, href]) => (
                <Link
                  key={href}
                  href={href}
                  aria-current={href === active ? "page" : undefined}
                  className={
                    href === active
                      ? "rounded-full bg-[#D92D20] px-4 py-2 text-[0.88rem] font-bold text-white"
                      : "rounded-full border border-[#e5e7eb] bg-white px-4 py-2 text-[0.88rem] font-semibold text-[#4b5563] transition-colors hover:border-[#D92D20]/50 hover:text-[#D92D20]"
                  }
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        </section>

        <section className={wrap}>
          <div className="mx-auto max-w-[760px] py-10 sm:py-14">
            {sections.map((s, i) => (
              <article key={s.heading} className={i === 0 ? "" : "mt-10 border-t border-[#f3f4f6] pt-10"}>
                <h2 className="type-heading flex items-baseline gap-3 text-[1.2rem] text-[#111827]">
                  <span className="type-display shrink-0 text-[1rem] text-[#D92D20]">{i + 1}.</span>
                  <span className="min-w-0">{s.heading}</span>
                </h2>
                {s.body.map((p) => (
                  <p key={p.slice(0, 48)} className="mt-3 text-[0.98rem] leading-relaxed text-[#4b5563]">
                    {p}
                  </p>
                ))}
                {s.list && (
                  <ul className="mt-4 grid gap-2.5">
                    {s.list.map((item) => (
                      <li key={item.slice(0, 48)} className="flex items-start gap-2.5 text-[0.98rem] leading-relaxed text-[#4b5563]">
                        <span className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[#D92D20]" aria-hidden="true" />
                        <span className="min-w-0">{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}

            <div className="mt-12 rounded-3xl border border-[#e5e7eb] bg-[#f9fafb] p-6">
              <h2 className="type-heading text-[1.05rem] text-[#111827]">Questions about this page?</h2>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-[#4b5563]">
                Email{" "}
                <a href="mailto:support@kevpay.com" className="font-semibold text-[#D92D20] hover:underline break-all">
                  support@kevpay.com
                </a>{" "}
                and we will help. If anything here is unclear, ask before you rely on it —
                this page is written to be read, not to hide things.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer — same as homepage */}
      <footer className="bg-[#111827] pb-8 pt-12 text-[#9ca3af]">
        <div className={wrap}>
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.5fr_repeat(4,1fr)]">
            <div>
              <Wordmark size={30} tone="light" />
              <p className="mt-4 max-w-[28ch] text-[0.9rem] leading-relaxed">
                Money that moves in cedis. Built in Accra, for Ghanaian business.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {["MTN", "TELECEL", "AT"].map((logo) => (
                  <span key={logo} className="inline-flex items-center rounded-full bg-white px-3 py-1.5">
                    <NetworkLogo network={logo} className="h-4 w-auto" />
                  </span>
                ))}
              </div>
            </div>
            {(
              [
                ["Product", [["Payment links & QR", "/#products"], ["How it works", "/#how"], ["Merchant stories", "/#stories"], ["Pricing", "/#pricing"]]],
                ["Developers", [["Documentation", "/docs"], ["Authentication", "/docs/authentication"], ["Payments API", "/docs/payments"], ["Webhooks", "/docs/webhooks"]]],
                ["Company", [["Open an account", "/register"], ["Sign in", "/login"], ["Questions", "/#faq"]]],
                ["Legal", [["Privacy", "/privacy"], ["Terms", "/terms"], ["Acceptable use", "/acceptable-use"]]],
              ] as [string, [string, string][]][]
            ).map(([heading, links]) => (
              <div key={heading}>
                <h4 className="type-label mb-4 text-[0.85rem] text-white">{heading}</h4>
                <ul className="grid gap-2.5 text-[0.9rem]">
                  {links.map(([label, href]) => (
                    <li key={label}>
                      <Link href={href} className="inline-block py-0.5 transition-colors hover:text-white">
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-10 flex flex-col gap-3 border-t border-white/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[0.84rem]">© 2026 kevPay · Get paid by MoMo.</p>
            <p className="type-mono text-[0.7rem] tracking-[0.18em] text-[#d1d5db]">ACCRA · GHANA</p>
          </div>
        </div>
      </footer>
    </>
  );
}
