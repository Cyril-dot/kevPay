import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Wordmark, MarkGlyph } from "@/components/ui/Mark";
import { MobileNav } from "@/components/marketing/MobileNav";
import { NetworkLogo } from "@/components/dashboard/NetworkLogo";
import { Rise } from "@/components/home/Rise";

/**
 * kevPay homepage — impress-me rebuild.
 * White + red (#D92D20) brand, ink text, semantic green only
 * for Paid/success. Custom local images in /images.
 * Pricing truth: 1% at settlement, 5% on withdrawals.
 * Collect GH₵1,000 → GH₵990 balance → withdraw GH₵940.50.
 */

const wrap = "w-full max-w-[1160px] mx-auto px-5 sm:px-6";

const NETWORKS = [
  { logo: "MTN", name: "MTN MoMo", line: "Prompt straight to the phone" },
  { logo: "TELECEL", name: "Telecel Cash", line: "Prompt straight to the phone" },
  { logo: "AT", name: "AT Money", line: "Prompt straight to the phone" },
];

const STATS = [
  { big: "3", label: "MoMo networks live" },
  { big: "GH₵ 0", label: "To set up, no monthly fee" },
  { big: "1%", label: "At settlement, nothing hidden" },
  { big: "Day 1", label: "Test keys from sign-up" },
];

const STEPS = [
  {
    n: "1",
    img: "/images/shop-owner.jpg",
    alt: "Shop owner serving a customer at his mini-mart counter",
    title: "Open your account",
    line: "Short application, reviewed in person. Test keys work from sign-up.",
  },
  {
    n: "2",
    img: "/images/online-seller.jpg",
    alt: "Online seller packing a customer order at her desk",
    title: "Share a link — or integrate",
    line: "Payment links and QR with no code, or the API and hosted checkout.",
  },
  {
    n: "3",
    img: "/images/hero-merchant.jpg",
    alt: "Boutique owner holding her phone after a MoMo payment",
    title: "Get paid, then pay out",
    line: "Money lands in your balance. Withdraw to mobile money when you choose.",
  },
];

const TESTIMONIALS = [
  {
    quote:
      "I send one payment link on WhatsApp and the customer approves the MoMo prompt on her phone. No more screenshots, no more chasing. The money is in my balance before I pack the dress.",
    name: "Ama Serwaa",
    role: "Boutique owner · Accra",
    img: "/images/avatar-ama.jpg",
  },
  {
    quote:
      "At the counter it is simple — prompt goes to the customer's phone, they enter their PIN, we see Paid. MTN, Telecel, AT, all from the same account. My queue moves faster.",
    name: "Kwame Mensah",
    role: "Mini-mart owner · Kumasi",
    img: "/images/avatar-kwame.jpg",
  },
  {
    quote:
      "Every order gets its own link, so I always know who paid for what. When I am ready, I withdraw to my MoMo in one go. The fees were clear from day one — no surprises.",
    name: "Efua Asante",
    role: "Online seller · Takoradi",
    img: "/images/avatar-efua.jpg",
  },
  {
    quote:
      "One API call creates the payment, the signed webhook tells us it succeeded. Test keys worked before approval, so we shipped our checkout in days, not weeks.",
    name: "Yaw Boateng",
    role: "Founder & developer · Accra",
    img: "/images/avatar-yaw.jpg",
  },
];

const FAQ = [
  {
    q: "How do I start?",
    a: "Open an account and send the short application. Test keys work from sign-up, so you can build while we review it with you.",
  },
  {
    q: "Do I need a website or code?",
    a: "No. Create a payment link, share it on WhatsApp or an invoice, and get paid. Every link comes with a QR code too.",
  },
  {
    q: "When can I use the money?",
    a: "Successful payments sit in your kevPay balance immediately. Withdraw to mobile money whenever you like — rates are under Pricing.",
  },
  {
    q: "What can my customers pay with?",
    a: "MTN MoMo, Telecel Cash and AT Money — through hosted checkout, payment links, QR or your own integration.",
  },
  {
    q: "What does kevPay cost?",
    a: "Nothing to set up. 1% is taken at settlement — collect GH₵1,000 and GH₵990 lands in your balance — and 5% only when you withdraw to mobile money.",
  },
];

function Eyebrow({ children, light = false }: { children: React.ReactNode; light?: boolean }) {
  return (
    <p className={`eyebrow mb-4 flex items-center gap-2.5 ${light ? "text-[#FDECEC]" : "text-[#D92D20]"}`}>
      <MarkGlyph size={11} className={light ? "text-white" : "text-[#D92D20]"} />
      {children}
    </p>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-[#15803d]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12.5 9.5 18 20 6.5" />
    </svg>
  );
}

function Stars() {
  return (
    <span className="flex gap-0.5" aria-label="Rated 5 out of 5">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className="h-4 w-4 text-[#D92D20]" fill="currentColor" aria-hidden="true">
          <path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.45l-5.8 3.05 1.1-6.47L2.6 9.45l6.5-.95z" />
        </svg>
      ))}
    </span>
  );
}

const CODE_SAMPLE = `curl $KEVPAY_API_URL/v1/payment_intents \\
  -H "Authorization: Bearer sk_test_..." \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{
    "amount": 25000,
    "currency": "GHS",
    "method": "mobile_money",
    "network": "MTN",
    "customer": { "phone": "0244123456" },
    "reference": "order-4471"
  }'`;

export default function Home() {
  return (
    <>
      <style>{`
        @keyframes kp-float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
        @keyframes kp-pulse { 0% { box-shadow: 0 0 0 0 rgba(21,128,61,.45); } 70% { box-shadow: 0 0 0 8px rgba(21,128,61,0); } 100% { box-shadow: 0 0 0 0 rgba(21,128,61,0); } }
        @keyframes kp-rise { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: translateY(0); } }
        .kp-float { animation: kp-float 5.5s ease-in-out infinite; }
        .kp-float-late { animation: kp-float 6.5s ease-in-out 1.2s infinite; }
        .kp-pulse { animation: kp-pulse 2.4s ease-out infinite; }
        .kp-rise { animation: kp-rise .8s cubic-bezier(.2,.8,.2,1) both; }
        .kp-rise-1 { animation-delay: .08s; } .kp-rise-2 { animation-delay: .16s; } .kp-rise-3 { animation-delay: .24s; }
        .kp-snap { scroll-snap-type: x mandatory; scrollbar-width: none; }
        .kp-snap::-webkit-scrollbar { display: none; }
        .kp-snap > * { scroll-snap-align: start; }
        @media (prefers-reduced-motion: reduce) { .kp-float,.kp-float-late,.kp-pulse,.kp-rise { animation: none; } }
      `}</style>

      {/* ================= NAV ================= */}
      <header className="sticky top-0 z-40 border-b border-[#e5e7eb] bg-white/95 backdrop-blur">
        <div className={`${wrap} flex h-[64px] items-center gap-8`}>
          <Link href="/" aria-label="kevPay home">
            <Wordmark size={30} />
          </Link>
          <nav className="hidden gap-7 text-[0.92rem] font-medium text-[#4b5563] lg:flex" aria-label="Homepage">
            {[
              ["Products", "#products"],
              ["How it works", "#how"],
              ["Stories", "#stories"],
              ["Developers", "#developers"],
              ["Pricing", "#pricing"],
              ["Questions", "#faq"],
            ].map(([label, href]) => (
              <a key={href} href={href} className="py-1 transition-colors hover:text-[#D92D20]">
                {label}
              </a>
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

      {/* ================= HERO ================= */}
      <section className="overflow-hidden bg-gradient-to-b from-[#FFF5F5] via-white to-white">
        <div className={`${wrap} grid items-center gap-10 pb-12 pt-10 sm:pt-14 lg:grid-cols-[1.02fr_0.98fr] lg:pb-16 lg:pt-16`}>
          <div className="min-w-0">
            <p className="kp-rise inline-flex items-center gap-2 rounded-full border border-[#F3C6C2] bg-white px-3.5 py-1.5 text-[0.8rem] font-semibold text-[#4b5563] shadow-sm">
              <span className="kp-pulse h-2 w-2 rounded-full bg-[#15803d]" aria-hidden="true" />
              Mobile money payments · Ghana
            </p>
            <h1 className="kp-rise kp-rise-1 type-display mt-6 text-[clamp(2.5rem,9vw,4.3rem)] text-[#111827]">
              Get paid by <span className="text-[#D92D20]">MoMo.</span>
              <br />
              Pay out when
              <br />
              <span className="relative inline-block">
                you choose.
                <span className="absolute inset-x-0 -bottom-1 h-[0.14em] rounded-full bg-[#D92D20]/25" aria-hidden="true" />
              </span>
            </h1>
            <p className="kp-rise kp-rise-2 mt-6 max-w-[46ch] text-[1.06rem] leading-relaxed text-[#4b5563]">
              Payment links, hosted checkout and an API for Ghanaian businesses —
              MTN, Telecel and AT Money in one kevPay account, all in cedis.
            </p>
            <div className="kp-rise kp-rise-3 mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Button href="/register" size="lg" variant="green" full className="sm:w-auto">
                Create free account
              </Button>
              <Button href="/docs" size="lg" variant="outline" full className="sm:w-auto">
                Read the docs
              </Button>
            </div>
            <div className="mt-7 flex items-center gap-3">
              <span className="flex -space-x-2.5">
                {TESTIMONIALS.map((t) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={t.name} src={t.img} alt="" width={36} height={36} className="h-9 w-9 rounded-full border-2 border-white object-cover shadow" />
                ))}
              </span>
              <span className="min-w-0 text-[0.86rem] leading-snug text-[#4b5563]">
                <Stars />
                <span className="mt-0.5 block font-medium">Loved by merchants across Ghana</span>
              </span>
            </div>
            <p className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.88rem] font-medium text-[#4b5563]">
              <span className="inline-flex items-center gap-1.5"><Check /> Ghana Card–verified merchants</span>
              <span className="inline-flex items-center gap-1.5"><Check /> Test keys from sign-up</span>
            </p>
          </div>

          {/* Hero image + floating payment cards */}
          <div className="kp-rise kp-rise-2 relative mx-auto w-full max-w-[460px] min-w-0 lg:max-w-none">
            <div className="absolute -inset-3 rotate-2 rounded-[2.2rem] bg-[#D92D20]/10" aria-hidden="true" />
            <div className="relative overflow-hidden rounded-[2rem] shadow-[0_35px_70px_-30px_rgba(17,24,39,0.45)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/hero-merchant.jpg"
                alt="Ghanaian boutique owner smiling and holding her phone for a MoMo payment"
                width={960}
                height={1200}
                className="aspect-[4/5] w-full object-cover object-[50%_18%] sm:aspect-[5/5]"
                fetchPriority="high"
              />
              <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/35 to-transparent" aria-hidden="true" />
            </div>

            <div className="kp-float absolute -left-2 top-5 w-[68%] max-w-[270px] rounded-2xl border border-[#e5e7eb] bg-white/97 p-3.5 shadow-[0_22px_45px_-20px_rgba(17,24,39,0.45)] backdrop-blur sm:-left-5 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8rem] font-bold text-[#111827]">
                  <NetworkLogo network="MTN" className="h-4.5 w-auto" /> MTN MoMo
                </span>
                <span className="rounded-full bg-[#FDECEC] px-2 py-0.5 text-[0.65rem] font-bold text-[#D92D20]">APPROVE</span>
              </div>
              <p className="type-display mt-2 text-[1.45rem] leading-none text-[#111827]">GH₵ 250.00</p>
              <div className="mt-2.5 flex items-center justify-between rounded-xl bg-[#f3f4f6] px-3 py-2">
                <span className="text-[0.76rem] font-medium text-[#4b5563]">Enter MoMo PIN</span>
                <span className="flex gap-1.5" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className="h-1.5 w-1.5 rounded-full bg-[#D92D20]" />
                  ))}
                </span>
              </div>
            </div>

            <div className="kp-float-late absolute -right-2 bottom-6 w-[72%] max-w-[290px] rounded-2xl bg-[#D92D20] p-4 text-white shadow-[0_26px_50px_-20px_rgba(183,28,18,0.65)] sm:-right-4">
              <div className="flex items-center justify-between gap-2">
                <span className="type-mono text-[0.64rem] tracking-[0.14em] text-[#FDECEC] uppercase">Payment received</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[0.66rem] font-bold text-[#15803d]">Paid</span>
              </div>
              <p className="type-display mt-2 text-[1.7rem] leading-none">GH₵ 250.00</p>
              <p className="mt-1 text-[0.82rem] text-[#FDECEC]">In your kevPay balance</p>
            </div>
          </div>
        </div>

        {/* Payment methods */}
        <div className="border-t border-[#e5e7eb] bg-white">
          <div className={`${wrap} grid gap-3 py-6 sm:grid-cols-3`}>
            {NETWORKS.map((n) => (
              <div key={n.name} className="flex items-center gap-3.5 rounded-2xl border border-[#e5e7eb] bg-white px-4 py-3.5 transition-all hover:-translate-y-0.5 hover:border-[#D92D20]/50 hover:shadow-[0_14px_30px_-18px_rgba(217,45,32,0.5)]">
                <NetworkLogo network={n.logo} className="h-7 w-auto shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate text-[0.95rem] font-bold text-[#111827]">{n.name}</span>
                  <span className="block truncate text-[0.82rem] text-[#6b7280]">{n.line}</span>
                </span>
                <span className="ml-auto shrink-0 rounded-full bg-[#FDECEC] px-2 py-0.5 text-[0.68rem] font-bold text-[#D92D20]">Live</span>
              </div>
            ))}
          </div>
          {/* Stats strip */}
          <div className={`${wrap} mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-[#e5e7eb] bg-[#e5e7eb] shadow-[0_24px_50px_-30px_rgba(17,24,39,0.5)] lg:grid-cols-4`}>
            {STATS.map((s) => (
              <div key={s.label} className="bg-[#111827] px-5 py-5 text-center sm:py-6">
                <p className="type-display text-[1.7rem] leading-none text-white">
                  {s.big.includes("%") || s.big === "3" ? <span className="text-[#FF6B5E]">{s.big}</span> : s.big}
                </p>
                <p className="mt-1.5 text-[0.8rem] font-medium text-[#d1d5db]">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ================= HOW IT WORKS ================= */}
      <section id="how" className="scroll-mt-20 bg-white py-14 sm:py-20">
        <div className={wrap}>
          <Eyebrow>How it works</Eyebrow>
          <h2 className="type-display max-w-[20ch] text-[clamp(1.9rem,5.5vw,3rem)] text-[#111827]">
            From sign-up to paid in three steps.
          </h2>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <Rise key={s.n} delay={i * 0.07}>
                <article className="group h-full overflow-hidden rounded-3xl border border-[#e5e7eb] bg-white shadow-[0_18px_40px_-28px_rgba(17,24,39,0.35)] transition-all hover:-translate-y-1 hover:shadow-[0_26px_50px_-26px_rgba(217,45,32,0.45)]">
                  <div className="relative overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.img} alt={s.alt} width={800} height={500} loading="lazy" className="aspect-[16/10] w-full object-cover object-[50%_25%] transition-transform duration-500 group-hover:scale-[1.04]" />
                    <span className="type-display absolute left-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-[#D92D20] text-[1rem] text-white shadow-lg">
                      {s.n}
                    </span>
                  </div>
                  <div className="p-6">
                    <h3 className="type-heading text-[1.15rem] text-[#111827]">{s.title}</h3>
                    <p className="mt-2 text-[0.95rem] leading-relaxed text-[#4b5563]">{s.line}</p>
                  </div>
                </article>
              </Rise>
            ))}
          </div>
        </div>
      </section>

      {/* ================= PRODUCTS BENTO ================= */}
      <section id="products" className="scroll-mt-20 border-t border-[#e5e7eb] bg-[#f9fafb] py-14 sm:py-20">
        <div className={wrap}>
          <Eyebrow>Products</Eyebrow>
          <h2 className="type-display max-w-[22ch] text-[clamp(1.9rem,5.5vw,3rem)] text-[#111827]">
            One account. Every way to get paid.
          </h2>

          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <Rise className="md:col-span-2">
              <div className="relative grid h-full gap-6 overflow-hidden rounded-3xl bg-[#D92D20] p-6 text-white sm:grid-cols-[1fr_auto] sm:items-center sm:p-8">
                <div className="bg-dotgrid pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
                <div className="relative min-w-0">
                  <h3 className="type-heading text-[1.4rem]">Payment links &amp; QR</h3>
                  <p className="mt-2 max-w-[38ch] text-[0.98rem] leading-relaxed text-[#FDECEC]">
                    One link per sale — WhatsApp, invoice or counter. No website, no code.
                    Every link comes with a QR code.
                  </p>
                  <div className="mt-5 inline-flex max-w-full items-center gap-2 rounded-full bg-white/15 py-2 pl-4 pr-2">
                    <span className="type-mono truncate text-[0.8rem] text-white">kevpay.com/pay/your-shop</span>
                    <span className="shrink-0 rounded-full bg-white px-3 py-1 text-[0.75rem] font-bold text-[#D92D20]">Copy</span>
                  </div>
                </div>
                <div className="relative hidden shrink-0 rounded-2xl bg-white p-3 shadow-xl sm:block" aria-hidden="true">
                  <svg viewBox="0 0 72 72" className="h-24 w-24 text-[#111827]" fill="currentColor">
                    <path d="M4 4h22v22H4zM10 10v10h10V10z" fillRule="evenodd" />
                    <path d="M46 4h22v22H46zM52 10v10h10V10z" fillRule="evenodd" />
                    <path d="M4 46h22v22H4zM10 52v10h10V52z" fillRule="evenodd" />
                    <path d="M34 4h6v6h-6zM34 16h6v6h-6zM4 34h6v6H4zM16 34h6v6h-6zM28 34h6v6h-6zM40 34h6v6h-6zM52 34h6v6h-6zM64 34h4v6h-4zM34 46h6v6h-6zM46 46h6v6h-6zM58 52h10v6H58zM40 58h6v10h-6zM52 64h6v4h-6zM64 62h4v6h-4z" />
                  </svg>
                </div>
              </div>
            </Rise>

            {[
              {
                title: "Hosted checkout",
                line: "A payment page that carries your name. Send the customer there; the prompt goes to their phone.",
                icon: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></>,
              },
              {
                title: "API & webhooks",
                line: "Create payments from your server. Signed events tell you the moment one succeeds.",
                icon: <path d="m8 7.5-4.2 4.5L8 16.5M16 7.5l4.2 4.5L16 16.5" />,
              },
              {
                title: "Payouts",
                line: "Move money from your balance to mobile money, whenever you choose.",
                icon: <><path d="M12 13V3m0 0L8 7m4-4 4 4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>,
              },
              {
                title: "Settlements & refunds",
                line: "See what settled, what is pending, and refund a payment without the back-and-forth.",
                icon: <><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v5h5" /></>,
              },
              {
                title: "Ledger & exports",
                line: "Every payment recorded to the pesewa. Export to CSV whenever you need it.",
                icon: <><path d="M5 3h14a1 1 0 0 1 1 1v17l-3-2-3 2-3-2-3 2-3-2V4a1 1 0 0 1 1-1Z" /><path d="M9 8h6M9 12h6" /></>,
              },
            ].map((c, i) => (
              <Rise key={c.title} delay={(i % 3) * 0.06}>
                <div className="h-full rounded-3xl border border-[#e5e7eb] bg-white p-6 transition-all hover:-translate-y-1 hover:border-[#D92D20]/40 hover:shadow-[0_22px_45px_-28px_rgba(217,45,32,0.55)] sm:p-7">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FDECEC]">
                    <svg viewBox="0 0 24 24" className="h-6 w-6 text-[#D92D20]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      {c.icon}
                    </svg>
                  </span>
                  <h3 className="type-heading mt-4 text-[1.15rem] text-[#111827]">{c.title}</h3>
                  <p className="mt-1.5 text-[0.95rem] leading-relaxed text-[#4b5563]">{c.line}</p>
                </div>
              </Rise>
            ))}
          </div>
        </div>
      </section>

      {/* ================= DASHBOARD PREVIEW ================= */}
      <section className="overflow-hidden bg-white py-14 sm:py-20">
        <div className={`${wrap} grid items-center gap-10 lg:grid-cols-[0.92fr_1.08fr]`}>
          <div className="min-w-0">
            <Eyebrow>Your dashboard</Eyebrow>
            <h2 className="type-display max-w-[18ch] text-[clamp(1.9rem,5.5vw,3rem)] text-[#111827]">
              Every cedi, where you can see it.
            </h2>
            <p className="mt-4 max-w-[46ch] text-[1rem] leading-relaxed text-[#4b5563]">
              Balance, payments, settlements and payouts in one clean dashboard.
              No mystery money, no end-of-month surprises.
            </p>
            <ul className="mt-6 grid gap-3 text-[0.96rem] font-medium text-[#111827]">
              {[
                "Payments land in your balance at once",
                "Double-entry ledger, reconciled to the pesewa",
                "Automated checks, with a human on the flags",
              ].map((line) => (
                <li key={line} className="flex items-start gap-2.5">
                  <span className="mt-0.5"><Check /></span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8">
              <Button href="/register" size="lg" variant="green" full className="sm:w-auto">
                See it with test keys
              </Button>
            </div>
          </div>

          <Rise className="min-w-0">
            <div className="relative">
              <div className="absolute -inset-3 -rotate-1 rounded-[2rem] bg-[#FDECEC]" aria-hidden="true" />
              <div className="relative overflow-hidden rounded-[1.6rem] border border-[#e5e7eb] bg-white shadow-[0_35px_70px_-32px_rgba(17,24,39,0.45)]">
                <div className="flex items-center gap-2 border-b border-[#e5e7eb] px-5 py-3.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#D92D20]" aria-hidden="true" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#e5e7eb]" aria-hidden="true" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#e5e7eb]" aria-hidden="true" />
                  <span className="type-mono ml-2 truncate text-[0.72rem] tracking-[0.08em] text-[#6b7280]">kevpay dashboard</span>
                  <span className="ml-auto rounded-full bg-[#FDECEC] px-2.5 py-1 text-[0.68rem] font-bold text-[#D92D20]">LIVE</span>
                </div>
                <div className="grid gap-4 p-5 sm:grid-cols-[1fr_1.15fr]">
                  <div className="rounded-2xl bg-[#111827] p-5 text-white">
                    <p className="text-[0.78rem] font-medium text-[#d1d5db]">Available balance</p>
                    <p className="type-display mt-2 text-[1.9rem] leading-none">GH₵ 12,480</p>
                    <p className="mt-2 text-[0.82rem] text-[#9ca3af]">Ready to withdraw</p>
                    <span className="mt-4 inline-block rounded-full bg-[#D92D20] px-4 py-2 text-[0.82rem] font-bold">Withdraw</span>
                  </div>
                  <div className="rounded-2xl border border-[#e5e7eb] p-5">
                    <div className="flex items-center justify-between">
                      <p className="text-[0.82rem] font-bold text-[#111827]">Collections</p>
                      <span className="text-[0.72rem] font-semibold text-[#15803d]">This week</span>
                    </div>
                    <div className="mt-4 flex h-24 items-end gap-2" aria-hidden="true">
                      {[38, 55, 42, 68, 58, 86, 100].map((h, i) => (
                        <span key={i} className={`flex-1 rounded-t-md ${i === 6 ? "bg-[#D92D20]" : "bg-[#F3C6C2]"}`} style={{ height: `${h}%` }} />
                      ))}
                    </div>
                    <div className="mt-2 flex justify-between text-[0.66rem] font-medium text-[#9ca3af]">
                      <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
                    </div>
                  </div>
                </div>
                <div className="grid gap-2 px-5 pb-5">
                  {[
                    ["MTN MoMo · Link", "GH₵ 250.00", "Paid"],
                    ["Telecel · Checkout", "GH₵ 480.00", "Paid"],
                    ["AT Money · QR", "GH₵ 120.00", "Paid"],
                  ].map(([label, amt, st]) => (
                    <div key={label} className="flex items-center gap-3 rounded-xl bg-[#f9fafb] px-4 py-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FDECEC]">
                        <Check />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[0.88rem] font-medium text-[#111827]">{label}</span>
                      <span className="type-mono shrink-0 text-[0.85rem] font-bold text-[#111827]">{amt}</span>
                      <span className="hidden shrink-0 rounded-full bg-[#dcfce7] px-2 py-0.5 text-[0.68rem] font-bold text-[#15803d] sm:inline">{st}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Rise>
        </div>
      </section>

      {/* ================= TESTIMONIALS ================= */}
      <section id="stories" className="scroll-mt-20 border-t border-[#e5e7eb] bg-gradient-to-b from-[#FFF5F5] to-white py-14 sm:py-20">
        <div className={wrap}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <Eyebrow>Merchant stories</Eyebrow>
              <h2 className="type-display max-w-[22ch] text-[clamp(1.9rem,5.5vw,3rem)] text-[#111827]">
                Businesses getting paid the easy way.
              </h2>
            </div>
            <p className="hidden items-center gap-2 text-[0.88rem] font-semibold text-[#4b5563] sm:flex">
              Illustrative merchant stories
            </p>
          </div>

          <div className="kp-snap -mx-5 mt-10 flex gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
            {TESTIMONIALS.map((t, i) => (
              <Rise key={t.name} delay={i * 0.06} className="w-[84%] shrink-0 sm:w-auto">
                <figure className="flex h-full flex-col rounded-3xl border border-[#e5e7eb] bg-white p-6 shadow-[0_20px_45px_-30px_rgba(17,24,39,0.4)] transition-all hover:-translate-y-1 hover:border-[#D92D20]/40">
                  <Stars />
                  <blockquote className="mt-4 flex-1 text-[0.96rem] leading-relaxed text-[#374151]">
                    “{t.quote}”
                  </blockquote>
                  <figcaption className="mt-6 flex items-center gap-3 border-t border-[#f3f4f6] pt-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={t.img} alt={`Portrait of ${t.name}`} width={96} height={96} loading="lazy" className="h-12 w-12 rounded-full object-cover ring-2 ring-[#FDECEC]" />
                    <span className="min-w-0">
                      <span className="block truncate text-[0.95rem] font-bold text-[#111827]">{t.name}</span>
                      <span className="block truncate text-[0.82rem] text-[#6b7280]">{t.role}</span>
                    </span>
                  </figcaption>
                </figure>
              </Rise>
            ))}
          </div>
          <p className="mt-3 text-center text-[0.8rem] font-medium text-[#9ca3af] sm:hidden">Swipe for more stories</p>
        </div>
      </section>

      {/* ================= DEVELOPERS ================= */}
      <section id="developers" className="scroll-mt-20 overflow-hidden bg-[#111827] py-14 text-white sm:py-20">
        <div className={`${wrap} grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr]`}>
          <div className="min-w-0">
            <Eyebrow light>Developers</Eyebrow>
            <h2 className="type-display max-w-[18ch] text-[clamp(1.9rem,5.5vw,3rem)]">
              One call to take a payment.
            </h2>
            <p className="mt-4 max-w-[44ch] text-[1rem] leading-relaxed text-[#d1d5db]">
              Amounts in pesewas, idempotent by key, signed webhooks for the answer.
              Test keys work before approval.
            </p>
            <div className="relative mt-7 hidden overflow-hidden rounded-3xl lg:block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/developer.jpg" alt="Developer building with the kevPay API in an Accra office" width={1280} height={640} loading="lazy" className="aspect-[16/8] w-full object-cover" />
              <span className="absolute bottom-3 left-3 rounded-full bg-white/95 px-3 py-1.5 text-[0.76rem] font-bold text-[#111827]">
                Built in Accra · live in Ghana
              </span>
            </div>
            <ul className="mt-6 grid gap-3 text-[0.95rem] text-[#f9fafb]">
              {[
                "Idempotency-Key on every create — no double charges",
                "Signed webhook events, retried on failure",
                "A status you can ask for at any time",
              ].map((line) => (
                <li key={line} className="flex items-start gap-2.5">
                  <span className="mt-0.5"><Check /></span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Button href="/docs" size="lg" variant="green" full className="sm:w-auto">
                Read the docs
              </Button>
              <Button href="/register" size="lg" variant="white" full className="sm:w-auto">
                Get test keys
              </Button>
            </div>
          </div>

          <Rise className="min-w-0">
            <div className="overflow-hidden rounded-3xl border border-white/10 bg-[#0b1220] shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)]">
              <div className="flex items-center gap-2 border-b border-white/10 px-5 py-3.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#D92D20]" aria-hidden="true" />
                <span className="h-2.5 w-2.5 rounded-full bg-white/25" aria-hidden="true" />
                <span className="h-2.5 w-2.5 rounded-full bg-white/25" aria-hidden="true" />
                <span className="type-mono ml-2 truncate text-[0.72rem] tracking-[0.1em] text-[#9ca3af]">
                  POST /v1/payment_intents
                </span>
                <span className="ml-auto shrink-0 rounded-full bg-[#dcfce7] px-2 py-0.5 text-[0.66rem] font-bold text-[#15803d]">200 OK</span>
              </div>
              <pre className="type-mono max-w-full overflow-x-auto p-5 text-[0.78rem] leading-relaxed text-[#e5e7eb] sm:text-[0.82rem]">
                {CODE_SAMPLE}
              </pre>
              <p className="border-t border-white/10 px-5 py-3.5 text-[0.85rem] text-[#9ca3af]">
                GH₵250.00 is <span className="type-mono text-[#f9fafb]">25000</span> — pesewas, always integers. Set <span className="type-mono text-[#f9fafb]">$KEVPAY_API_URL</span> to your API host.
              </p>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3 text-center">
              {[
                ["REST", "Simple JSON API"],
                ["Webhooks", "Signed events"],
                ["Test mode", "From sign-up"],
              ].map(([a, b]) => (
                <div key={a} className="rounded-2xl border border-white/10 bg-white/5 px-3 py-4">
                  <p className="type-heading text-[0.98rem] text-white">{a}</p>
                  <p className="mt-0.5 text-[0.76rem] text-[#9ca3af]">{b}</p>
                </div>
              ))}
            </div>
          </Rise>
        </div>
      </section>

      {/* ================= PRICING ================= */}
      <section id="pricing" className="scroll-mt-20 bg-white py-14 sm:py-20">
        <div className={wrap}>
          <Eyebrow>Pricing</Eyebrow>
          <h2 className="type-display max-w-[22ch] text-[clamp(1.9rem,5.5vw,3rem)] text-[#111827]">
            What it costs, in plain cedis.
          </h2>

          <div className="mt-10 grid gap-4 md:grid-cols-3">
            <Rise>
              <div className="h-full rounded-3xl border border-[#e5e7eb] p-6 transition-all hover:-translate-y-1 hover:shadow-[0_22px_45px_-30px_rgba(17,24,39,0.4)] sm:p-7">
                <p className="type-display text-[2.6rem] leading-none text-[#111827]">GH₵ 0</p>
                <h3 className="type-heading mt-3 text-[1.05rem] text-[#111827]">To set up</h3>
                <p className="mt-1.5 text-[0.94rem] leading-relaxed text-[#4b5563]">No upfront cost. No monthly minimum.</p>
              </div>
            </Rise>
            <Rise delay={0.06}>
              <div className="relative h-full overflow-hidden rounded-3xl border-2 border-[#D92D20] bg-[#FFF5F5] p-6 shadow-[0_24px_50px_-30px_rgba(217,45,32,0.6)] sm:p-7">
                <span className="absolute right-4 top-4 rounded-full bg-[#D92D20] px-2.5 py-1 text-[0.66rem] font-bold tracking-wide text-white">SIMPLE</span>
                <p className="type-display text-[2.6rem] leading-none text-[#D92D20]">1%</p>
                <h3 className="type-heading mt-3 text-[1.05rem] text-[#111827]">At settlement</h3>
                <p className="mt-1.5 text-[0.94rem] leading-relaxed text-[#4b5563]">Collect GH₵1,000 and GH₵990 lands in your balance.</p>
              </div>
            </Rise>
            <Rise delay={0.12}>
              <div className="h-full rounded-3xl border border-[#e5e7eb] p-6 transition-all hover:-translate-y-1 hover:shadow-[0_22px_45px_-30px_rgba(17,24,39,0.4)] sm:p-7">
                <p className="type-display text-[2.6rem] leading-none text-[#111827]">5%</p>
                <h3 className="type-heading mt-3 text-[1.05rem] text-[#111827]">On withdrawals</h3>
                <p className="mt-1.5 text-[0.94rem] leading-relaxed text-[#4b5563]">Charged only when you withdraw to mobile money.</p>
              </div>
            </Rise>
          </div>

          <Rise>
            <div className="relative mt-4 grid items-center gap-4 overflow-hidden rounded-3xl bg-[#111827] p-6 text-white sm:p-7 lg:grid-cols-[auto_1fr_auto]">
              <p className="type-heading text-[1.05rem]">One sale, start to finish</p>
              <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.95rem] text-[#d1d5db]">
                <li>Collect <strong className="type-display text-white">GH₵1,000</strong></li>
                <li aria-hidden="true" className="text-[#D92D20]">→</li>
                <li><strong className="type-display text-white">GH₵990</strong> in your balance</li>
                <li aria-hidden="true" className="text-[#D92D20]">→</li>
                <li>Withdraw, receive <strong className="type-display text-[#7ee2a8]">GH₵940.50</strong></li>
              </ol>
              <Button href="/register" size="md" variant="green" full className="lg:w-auto">
                Create free account
              </Button>
            </div>
          </Rise>
        </div>
      </section>

      {/* ================= FAQ ================= */}
      <section id="faq" className="scroll-mt-20 border-t border-[#e5e7eb] bg-[#f9fafb] py-14 sm:py-20">
        <div className={`${wrap} grid gap-10 lg:grid-cols-[0.8fr_1.2fr]`}>
          <div>
            <Eyebrow>Questions</Eyebrow>
            <h2 className="type-display text-[clamp(1.9rem,5.5vw,3rem)] text-[#111827]">Questions, answered.</h2>
            <p className="mt-4 max-w-[40ch] text-[0.98rem] leading-relaxed text-[#4b5563]">
              Still unsure? Open an account — test keys work from sign-up, and a person
              reviews every application with you.
            </p>
            <div className="mt-6 hidden overflow-hidden rounded-3xl lg:block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/shop-owner.jpg" alt="Mini-mart owner handing a bag to a happy customer" width={900} height={640} loading="lazy" className="aspect-[16/11] w-full object-cover" />
            </div>
          </div>
          <div>
            {FAQ.map((f) => (
              <details key={f.q} className="group rounded-2xl border border-[#e5e7eb] bg-white px-5 transition-colors open:border-[#D92D20]/40 [&+&]:mt-3">
                <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 py-4 [&::-webkit-details-marker]:hidden">
                  <span className="type-heading text-[1.02rem] text-[#111827]">{f.q}</span>
                  <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FDECEC] text-[1.15rem] font-bold leading-none text-[#D92D20] transition-transform duration-300 group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="max-w-[62ch] pb-5 text-[0.95rem] leading-relaxed text-[#4b5563]">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ================= CLOSING CTA ================= */}
      <section className="relative overflow-hidden bg-[#D92D20] py-16 text-center text-white sm:py-20">
        <div className="bg-dotgrid pointer-events-none absolute inset-0 opacity-70" aria-hidden="true" />
        <div className={`${wrap} relative`}>
          <Rise>
            <div className="mx-auto mb-6 flex w-fit items-center gap-2.5 rounded-full bg-white/15 py-2 pl-3 pr-4">
              <span className="flex -space-x-2">
                {TESTIMONIALS.slice(0, 3).map((t) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={t.name} src={t.img} alt="" width={28} height={28} loading="lazy" className="h-7 w-7 rounded-full border-2 border-[#D92D20] object-cover" />
                ))}
              </span>
              <span className="text-[0.84rem] font-semibold">Get paid by MoMo, the easy way</span>
            </div>
            <h2 className="type-display mx-auto max-w-[16ch] text-[clamp(2rem,6vw,3.2rem)]">
              Open your account today.
            </h2>
            <p className="mx-auto mt-4 max-w-[42ch] text-[1rem] text-[#FDECEC]">
              Short application, reviewed in person. Test keys work from the moment you sign up.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row sm:flex-wrap">
              <Button href="/register" size="lg" variant="white" full className="sm:w-auto">
                Create free account
              </Button>
              <Button href="/docs" size="lg" variant="dark" full className="border-white/40 sm:w-auto">
                Read the docs
              </Button>
            </div>
          </Rise>
        </div>
      </section>

      {/* ================= FOOTER ================= */}
      <footer className="bg-[#111827] pb-8 pt-12 text-[#9ca3af]">
        <div className={wrap}>
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.5fr_repeat(4,1fr)]">
            <div>
              <Wordmark size={30} tone="light" />
              <p className="mt-4 max-w-[28ch] text-[0.9rem] leading-relaxed">
                Money that moves in cedis. Built in Accra, for Ghanaian business.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {NETWORKS.map((n) => (
                  <span key={n.name} className="inline-flex items-center rounded-full bg-white px-3 py-1.5">
                    <NetworkLogo network={n.logo} className="h-4 w-auto" />
                  </span>
                ))}
              </div>
            </div>
            {(
              [
                ["Product", [["Payment links & QR", "#products"], ["How it works", "#how"], ["Merchant stories", "#stories"], ["Pricing", "#pricing"]]],
                ["Developers", [["Documentation", "/docs"], ["Authentication", "/docs/authentication"], ["Payments API", "/docs/payments"], ["Webhooks", "/docs/webhooks"]]],
                ["Company", [["Open an account", "/register"], ["Sign in", "/login"], ["Questions", "#faq"]]],
                ["Legal", [["Privacy", "/privacy"], ["Terms", "/terms"], ["Acceptable use", "/acceptable-use"]]],
              ] as [string, [string, string][]][]
            ).map(([heading, links]) => (
              <div key={heading}>
                <h4 className="type-label mb-4 text-[0.85rem] text-white">{heading}</h4>
                <ul className="grid gap-2.5 text-[0.9rem]">
                  {links.map(([label, href]) => (
                    <li key={label}>
                      {href === "#" ? (
                        <span className="text-[#6b7280]">{label}</span>
                      ) : href.startsWith("/") ? (
                        <Link href={href} className="inline-block py-0.5 transition-colors hover:text-white">{label}</Link>
                      ) : (
                        <a href={href} className="inline-block py-0.5 transition-colors hover:text-white">{label}</a>
                      )}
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
