"use client";

import { useEffect, useState, useCallback, createContext, useContext } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Mark } from "@/components/ui/Mark";
import { LiveMark } from "@/components/dashboard/bits";
import { KevAvatar, useKevAvatar } from "@/components/dashboard/KevAvatar";
import { PageTransition } from "@/components/PageTransition";
import { api, ApiError } from "@/lib/api";
import { DEMO_ME } from "@/lib/demo";

export interface Me {
  merchant: {
    id: string; name: string; status: string;
    tradingName?: string | null; country?: string | null;
    reserveBps: number; settlementDays: number;
    rejectReason: string | null; suspendedReason: string | null;
  } | null;
  user?: { email: string; fullName: string | null; phone: string | null; role: string } | null;
  application?: { public_id: string; status: string; review_due_at: string | null; more_info_request?: string | null; decision_note?: string | null } | null;
  balances: { payableMinor: string; reserveMinor: string; payoutMinor?: string };
  balancesByCurrency?: Record<string, { payableMinor: string; reserveMinor: string; payoutMinor?: string }>;
  counts: { succeeded: number; failed: number; unresolved: number; total: number };
}

const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext);

/**
 * Demo mode: sample data ONLY when explicitly requested with
 * ?demo=1 in the URL (labelled by the banner below). A failed
 * /me in real mode is an honest error with a retry — never
 * silently swapped for demo numbers, which would mask a broken
 * backend behind a dashboard that looks alive.
 */
const DemoContext = createContext(false);
export const useDemo = () => useContext(DemoContext);

function TabIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const NAV = [
  {
    label: "Overview",
    href: "/dashboard",
    icon: (
      <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
      </>
    ),
  },
  {
    label: "Payments",
    href: "/dashboard/payments",
    icon: (
      <>
        <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
        <path d="M3 10h18" />
        <path d="M6.5 14.8h4" />
      </>
    ),
  },
  {
    label: "Payment Links",
    href: "/dashboard/payment-links",
    icon: (
      <>
        <path d="M10.5 13.5a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 1 0-6-6l-1.5 1.5" />
        <path d="M13.5 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 1 0 6 6l1.5-1.5" />
      </>
    ),
  },
  {
    label: "Settlements",
    href: "/dashboard/settlements",
    icon: (
      <>
        <path d="M4 9.2 12 4l8 5.2" />
        <path d="M6 9.2V17M10 9.2V17M14 9.2V17M18 9.2V17" />
        <path d="M4.5 17h15" />
        <path d="M4.5 20.2h15" />
      </>
    ),
  },
  {
    label: "Developers",
    href: "/dashboard/developers",
    icon: (
      <>
        <path d="M8 7.5 3.8 12l4.2 4.5" />
        <path d="m16 7.5 4.2 4.5-4.2 4.5" />
        <path d="m13.4 4.5-2.8 15" />
      </>
    ),
  },
];

/**
 * The sidebar groups the nav: everything about money first,
 * then the build tools. The same list renders in the desktop
 * rail and in the mobile drawer — there is no bottom nav.
 */
const NAV_GROUPS = [
  { label: "Money", items: NAV.slice(0, 4) },
  { label: "Build", items: NAV.slice(4) },
];

/** The nav list, shared by the desktop rail and the mobile
    drawer: grouped links, then Account pinned at the bottom. */
function NavList({
  pathname,
  avatarSeed,
  merchantName,
  onNavigate,
}: {
  pathname: string;
  avatarSeed: number;
  merchantName: string | null | undefined;
  onNavigate?: () => void;
}) {
  const linkCls = (active: boolean) =>
    `relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.9rem] transition-colors ${
      active
        ? "bg-[#FEF3F2] text-[#B42318] font-semibold"
        : "text-gray-600 hover:bg-[#FEF3F2] hover:text-gray-900"
    }`;
  return (
    <>
      {NAV_GROUPS.map((group) => (
        <div key={group.label} className="mb-4 last:mb-0">
          <p className="type-mono text-[0.6rem] tracking-[0.14em] uppercase text-gray-500 px-3 mb-2">{group.label}</p>
          <nav aria-label={group.label} className="grid gap-0.5">
            {group.items.map(({ label, href, icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={linkCls(active)}
                >
                  {active && (
                    <span aria-hidden="true" className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-full bg-[#D92D20]" />
                  )}
                  <span className={active ? "text-[#D92D20]" : "text-gray-500"}>
                    <TabIcon>{icon}</TabIcon>
                  </span>
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>
      ))}
      <div className="mt-auto pt-4 border-t border-gray-200">
        <Link
          href="/dashboard/account"
          onClick={onNavigate}
          aria-current={pathname === "/dashboard/account" ? "page" : undefined}
          className={linkCls(pathname === "/dashboard/account")}
        >
          {pathname === "/dashboard/account" && (
            <span aria-hidden="true" className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-full bg-[#D92D20]" />
          )}
          <span className={pathname === "/dashboard/account" ? "text-[#D92D20]" : "text-gray-500"}>
            <KevAvatar seed={avatarSeed} size={21} name={merchantName} />
          </span>
          Account
        </Link>
        {/* Visible sign-out, same plain form POST as the avatar menu:
            the browser asks for a page, so the API answers 303 to /login. */}
        <form action="/api/v1/auth/logout" method="post" className="mt-0.5">
          <button className="w-full text-left flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.9rem] text-[#C62F35] hover:bg-[#FDECEC] active:bg-[#FBEED3] transition-colors cursor-pointer">
            <span className="text-[#C62F35]">
              <TabIcon>
                <path d="M14 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H14" />
                <path d="M10 12h10" />
                <path d="m16.5 8.5 3.5 3.5-3.5 3.5" />
              </TabIcon>
            </span>
            Sign out
          </button>
        </form>
        <p className="type-mono text-[0.62rem] text-gray-500 px-3 mt-3 truncate">
          {merchantName ?? "kevPay"}
        </p>
      </div>
    </>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  /* The account load, retryable. Explicit ?demo=1 serves the
     labelled sample account; anything else must answer for
     real — a /me failure shows the error panel below, not demo
     data. A real /me answer always wins over demo. */
  const loadMe = useCallback(() => {
    setError(null);
    if (new URLSearchParams(window.location.search).get("demo") === "1") {
      setMe(DEMO_ME);
      setDemo(true);
      return;
    }
    api<Me>("/me")
      .then((m) => {
        // Strict registration gate (owner order, 2026-12-13): the
        // dashboard is for live merchants only. Anyone not active
        // — no merchant yet, card under review, more info needed,
        // rejected — waits on /pending. `me` stays null so no
        // dashboard surface flashes before the redirect lands.
        // Explicit demo mode never reaches here.
        if (!m.merchant || m.merchant.status !== "active") {
          router.replace("/pending");
          return;
        }
        setMe(m);
        setDemo(false);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) router.replace("/login");
        else {
          setDemo(false);
          setError(e instanceof ApiError ? e.message : "Could not reach the kevPay backend.");
        }
      });
  }, [router]);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  useEffect(() => { setMenuOpen(false); setDrawerOpen(false); }, [pathname]);

  useEffect(() => {
    if (!drawerOpen && !menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setDrawerOpen(false); setMenuOpen(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, menuOpen]);

  const live = me?.merchant?.status === "active";
  /** The merchant's avatar: id-derived, or their shuffled
      override from the account page (see KevAvatar). */
  const { seed: avatarSeed } = useKevAvatar(me?.merchant?.id ?? null);

  const otherCurrencies = me?.balancesByCurrency
    ? Object.entries(me.balancesByCurrency).filter(
        ([code, bal]) => code !== "GHS" && (BigInt(bal.payableMinor) !== 0n || BigInt(bal.reserveMinor) !== 0n)
      )
    : [];

  return (
    <MeContext.Provider value={me}>
    <DemoContext.Provider value={demo}>
      <div className="min-h-[100dvh] bg-[#FAFAF9] text-gray-900 pt-[65px]">
        {/* Fixed, not sticky: the overflow-x guard on html/body
            breaks position:sticky here, so the header is fixed
            and the page carries 65px of top padding instead. */}
        <header className="fixed top-0 inset-x-0 z-50 bg-white/95 backdrop-blur border-b border-gray-200 shadow-[0_1px_12px_rgba(17,24,39,0.05)]">
          <div className="px-4 sm:px-6 h-[64px] flex items-center gap-3">
            {/* Mobile only: the sidebar lives behind this button —
                a slide-in drawer, not a bottom nav. */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              aria-expanded={drawerOpen}
              className="lg:hidden flex items-center justify-center w-10 h-10 -ml-2 rounded-xl text-gray-900 hover:bg-gray-100 active:scale-95 transition cursor-pointer shrink-0"
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <Link href="/dashboard" className="flex items-center gap-2.5 shrink-0 min-w-0">
              <Mark size={36} />
              <span className="flex flex-col min-w-0">
                <span className="font-extrabold text-[0.98rem] sm:text-[1.16rem] leading-none tracking-tight text-gray-900">kev<span className="text-[#D92D20]">Pay</span></span>
                <span className="flex items-center gap-1.5 mt-[5px] whitespace-nowrap">
                  <LiveMark variant={live && !demo ? "live" : "test"} size="sm" />
                  <span className="type-mono text-[0.58rem] tracking-[0.08em] uppercase text-gray-500">mode</span>
                  {otherCurrencies.length > 0 && (
                    <span className="type-mono text-[0.58rem] tracking-[0.08em] uppercase text-gray-500">· +{otherCurrencies.map(([c]) => c).join(", ")}</span>
                  )}
                </span>
              </span>
            </Link>

            <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
              <span className="type-mono text-[0.76rem] text-gray-500 hidden lg:inline-block truncate max-w-[220px] mr-1">
                {me?.merchant?.id ?? ""}
              </span>

              {/* ── Account menu ─────────────────────────────────────── */}
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="Account menu"
                  aria-expanded={menuOpen}
                  className="relative flex items-center justify-center w-10 h-10 rounded-full overflow-hidden ring-2 ring-gray-200 hover:ring-[#FECDCA] active:scale-95 transition cursor-pointer"
                >
                  <KevAvatar seed={avatarSeed} size={40} name={me?.merchant?.name} />
                </button>
                {menuOpen && (
                  <div className="fixed inset-x-4 top-[76px] w-auto sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[264px] bg-white border border-gray-200 rounded-2xl shadow-[0_12px_32px_rgba(17,24,39,0.12)] z-50 overflow-hidden">
                    <div className="px-4 py-3.5 border-b border-gray-200">
                      <div className="flex items-center gap-3">
                        <span className="rounded-full overflow-hidden ring-1 ring-white/15 shrink-0">
                          <KevAvatar seed={avatarSeed} size={36} name={me?.merchant?.name} />
                        </span>
                        <span className="min-w-0">
                          <p className="font-extrabold text-[0.95rem] text-gray-900 truncate">{me?.merchant?.name ?? "Account"}</p>
                          <p className="type-mono text-[0.68rem] text-gray-500 mt-0.5 truncate">{me?.merchant?.id ?? ""}</p>
                        </span>
                      </div>
                      <p className="flex items-center gap-1.5 mt-2">
                        <LiveMark variant={live && !demo ? "live" : "test"} size="sm" />
                        <span className="type-mono text-[0.6rem] tracking-[0.08em] uppercase text-gray-600">mode</span>
                        {otherCurrencies.length > 0 && (
                          <span className="type-mono text-[0.6rem] tracking-[0.08em] uppercase text-gray-500">· also holding {otherCurrencies.map(([c]) => c).join(", ")}</span>
                        )}
                      </p>
                    </div>
                    <div className="p-1.5">
                      <Link
                        href="/dashboard/account"
                        onClick={() => setMenuOpen(false)}
                        className="block px-3 py-2.5 rounded-xl text-[0.85rem] text-gray-900 hover:bg-gray-100 active:bg-gray-100 transition-colors"
                      >
                        Account
                      </Link>
                      <form action="/api/v1/auth/logout" method="post">
                        <button className="w-full text-left px-3 py-2.5 rounded-xl text-[0.85rem] text-[#C62F35] hover:bg-[#FDECEC] active:bg-[#FBEED3] transition-colors cursor-pointer">
                          Sign out
                        </button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* ── Sidebar (lg and up): a FIXED rail — position:fixed
            under the pinned header, so it never scrolls away; the
            banners and the page sit in the column beside it
            (pl-248 offsets the content). Below lg the rail hides
            and the same nav opens as a drawer from the header
            hamburger — there is no bottom nav. ──────── */}
        <div className="flex items-start lg:pl-[248px]">
          <aside className="hidden lg:flex flex-col w-[248px] shrink-0 fixed left-0 top-[65px] bottom-0 z-40 bg-white border-r border-gray-200 px-3 py-5">
            <NavList pathname={pathname} avatarSeed={avatarSeed} merchantName={me?.merchant?.name} />
          </aside>

          {/* ── Mobile drawer (below lg) ─────────────────────────── */}
          {drawerOpen && (
            <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="Dashboard menu">
              <div className="absolute inset-0 bg-gray-900/40" onClick={() => setDrawerOpen(false)} aria-hidden />
              <div className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] bg-white border-r border-gray-200 shadow-[8px_0_32px_rgba(17,24,39,0.12)] px-3 py-5 flex flex-col overflow-y-auto">
                <div className="flex items-center justify-between px-1 mb-5">
                  <span className="flex items-center gap-2.5">
                    <Mark size={32} />
                    <span className="font-extrabold text-[1rem] tracking-tight text-gray-900">kev<span className="text-[#D92D20]">Pay</span></span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Close menu"
                    className="flex items-center justify-center w-10 h-10 rounded-xl text-gray-900 hover:bg-gray-100 active:scale-95 transition cursor-pointer shrink-0"
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
                <NavList pathname={pathname} avatarSeed={avatarSeed} merchantName={me?.merchant?.name} onNavigate={() => setDrawerOpen(false)} />
              </div>
            </div>
          )}

          <div className="flex-1 min-w-0">

        {/* Demo mode: every number on this dashboard is sample
            data until the backend is live. Said once, up top, in
            plain words — so nobody mistakes it for real money.
            The strip renders (invisible) while /me is still
            resolving, so it appearing in demo mode doesn't shove
            the page down — that was the dashboard's CLS culprit
            on mobile (0.124). */}
        {(demo || (me === null && !error)) && (
          <div className="bg-[#FEF3F2] border-b border-[#FECDCA]" aria-hidden={me === null || undefined}>
            <div className="px-4 sm:px-8 py-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p className={`text-[0.84rem] sm:text-[0.87rem] text-[#7A271A] leading-relaxed flex-1 min-w-[200px] ${me === null ? "invisible" : ""}`}>
                <span className="font-semibold">Demo data</span> — you asked for the sample dashboard
                (?demo=1), so these are sample numbers for Ama&apos;s Mart. No real money here.
              </p>
              <button
                onClick={loadMe}
                tabIndex={me === null ? -1 : undefined}
                className={`font-semibold text-[0.8rem] px-4 py-2 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition cursor-pointer shrink-0 ${me === null ? "invisible" : ""}`}
              >
                Load my real account
              </button>
            </div>
          </div>
        )}

        {me?.merchant && me.merchant.status !== "active" && (
          <div className="bg-[#FBEED3] border-b border-[#E8D9A8]">
            <div className="px-4 sm:px-8 py-3 text-[0.84rem] sm:text-[0.87rem] text-[#7A5510] leading-relaxed">
              {me.merchant.status === "kyb_rejected" ? (
                <>Verification was not accepted: {me.merchant.rejectReason ?? "no reason recorded"}. Resubmit your documents.</>
              ) : me.merchant.status === "suspended" ? (
                <>This account is suspended: {me.merchant.suspendedReason ?? "contact support"}.</>
              ) : (
                <>Verification in progress. Test keys work now; live keys are issued on approval.</>
              )}
              {(me.merchant.status === "kyb_rejected" || me.merchant.status === "pending_kyb") && (
                <Link href="/register" className="font-semibold underline ml-2">
                  {me.merchant.status === "kyb_rejected" ? "Resubmit" : "View application"}
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Click outside to close the account menu */}
        {menuOpen && (
          <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} aria-hidden />
        )}

        <main className="max-w-[1060px] px-4 sm:px-8 pt-6 sm:pt-8 pb-12">
          <PageTransition>
          {me && !me.merchant && pathname !== "/dashboard" ? (
            <div className="max-w-[560px] bg-white border border-gray-200 rounded-2xl p-6 sm:p-8">
              <h1 className="font-bold text-[1.3rem] sm:text-[1.5rem] text-gray-900 mb-2">
                Not available yet
              </h1>
              <p className="text-[0.9rem] sm:text-[0.95rem] text-gray-600 mb-6 leading-relaxed">
                This opens once your business is verified. Applying takes about fifteen minutes and
                we aim to decide within seven days. Your test keys work throughout.
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <Link
                  href="/register"
                  className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] transition-colors"
                >
                  Become a merchant
                </Link>
                <Link
                  href="/dashboard"
                  className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full border-2 border-gray-200 text-gray-900 hover:border-gray-900 transition-colors"
                >
                  Back to overview
                </Link>
              </div>
            </div>
          ) : error ? (
            /* /me failed in real mode: say so plainly and offer a
               retry. Never demo data in its place — a broken
               backend must look broken, not like sample numbers. */
            <div className="max-w-[560px] bg-white border border-gray-200 rounded-2xl p-6 sm:p-8">
              <h1 className="font-bold text-[1.3rem] sm:text-[1.5rem] text-gray-900 mb-2">
                Couldn&apos;t load your account
              </h1>
              <p className="text-[0.9rem] sm:text-[0.95rem] text-gray-600 mb-2 leading-relaxed">
                The kevPay backend didn&apos;t answer, so your real numbers can&apos;t be shown.
                Nothing was lost — try again in a moment.
              </p>
              <p className="type-mono text-[0.7rem] text-gray-500 mb-6">{error}</p>
              <button
                onClick={loadMe}
                className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition cursor-pointer"
              >
                Try again
              </button>
            </div>
          ) : (
            <>{children}</>
          )}
          </PageTransition>
        </main>
          </div>
        </div>
      </div>
    </DemoContext.Provider>
    </MeContext.Provider>
  );
}
